import asyncio
import logging
import os
import random
import re
import time
from typing import Tuple

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse
from opentelemetry import trace
from opentelemetry.trace import Status, StatusCode

from .metrics import get_instruments
from .telemetry import configure_telemetry

logger = logging.getLogger('pricing-fastapi')
SKU_PATTERN = r'^[A-Z0-9-]{3,32}$'
FAILURE_RATE = float(os.getenv('PRICING_FAILURE_RATE', '0.1'))

app = FastAPI(title='pricing-fastapi', version=os.getenv('SERVICE_VERSION', '1.0.0'))
configure_telemetry(app)


@app.get('/healthz')
async def healthz():
    return {'status': 'ok', 'service': 'pricing-fastapi'}


@app.get('/api/v1/price')
async def get_price(sku: str = Query(..., min_length=3, max_length=32)):
    normalized = sku.strip().upper()
    if not _is_valid(normalized):
        raise HTTPException(status_code=400, detail='Invalid SKU provided')

    tracer_span = trace.get_current_span()
    tracer_span.set_attribute('sku', normalized)

    price_requests, latency_histogram = get_instruments()
    price_requests.add(1, {'sku': normalized})

    start = time.perf_counter()

    try:
        price, currency = await _compute_price(normalized)
    except HTTPException as exc:
        tracer_span.set_status(Status(StatusCode.ERROR, exc.detail))
        logger.warning('Transient pricing error for %s: %s', normalized, exc.detail)
        raise

    duration_ms = (time.perf_counter() - start) * 1000
    latency_histogram.record(duration_ms, {'sku': normalized})

    tracer_span.set_status(Status(StatusCode.OK))

    logger.info('price_calculated sku=%s price=%.2f latency_ms=%.2f', normalized, price, duration_ms)

    return JSONResponse({'sku': normalized, 'price': round(price, 2), 'currency': currency})


async def _compute_price(sku: str) -> Tuple[float, str]:
    # deterministic base derived from SKU characters for repeatability
    char_sum = sum(ord(char) for char in sku)
    base_price = 10 + (char_sum % 500) / 10

    simulated_latency = random.uniform(0.05, 0.35) + (char_sum % 40) / 1000
    await asyncio.sleep(simulated_latency)

    if random.random() < FAILURE_RATE:
        raise HTTPException(status_code=503, detail='Price cache warming up')

    jitter = random.uniform(-1.25, 1.25)
    final_price = max(1.0, base_price + jitter)
    currency = os.getenv('DEFAULT_CURRENCY', 'USD')

    return round(final_price, 2), currency


def _is_valid(value: str) -> bool:
    if not value:
        return False
    return re.match(SKU_PATTERN, value) is not None

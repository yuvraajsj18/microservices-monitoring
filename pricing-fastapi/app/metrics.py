from functools import lru_cache

from opentelemetry import metrics


@lru_cache(maxsize=1)
def get_instruments():
    meter = metrics.get_meter('pricing-fastapi')

    price_requests = meter.create_counter(
        name='price_requests',
        description='Number of price lookups',
        unit='1',
    )

    price_compute_ms = meter.create_histogram(
        name='price_compute_ms',
        description='Latency distribution for price calculation',
        unit='ms',
    )

    return price_requests, price_compute_ms

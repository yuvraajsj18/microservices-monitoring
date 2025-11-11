# Microservices Monitoring with OpenTelemetry + SigNoz

This repo contains a two-service demo that shows how to instrument polyglot services with OpenTelemetry, export telemetry through the OpenTelemetry Collector, and visualize everything inside SigNoz Cloud.

- **catalog-node** – Node.js/Express public API that validates SKUs and calls pricing.
- **pricing-fastapi** – FastAPI microservice that calculates prices, emits custom metrics, and simulates flaky behavior.
- **otel-collector** – Local collector that forwards OTLP traces/metrics/logs to SigNoz Cloud.

> _Goal_: follow the steps below to recreate the same setup without digging through source files.

---

## 1. Prerequisites

| Tool | Version Tested | Notes |
| --- | --- | --- |
| Docker Desktop | 4.34+ | compose v2 enabled |
| Node.js | 18+ | only needed if you want to run catalog-node locally without Docker |
| Python | 3.11 | only needed if you want to run pricing-fastapi locally without Docker |
| SigNoz Cloud tenant | Existing workspace | Use the provided ingestion endpoint + key |

Create a `.env` file at the repo root by copying `.env.example` and filling in the SigNoz endpoint + ingestion key:

```bash
cp .env.example .env
# edit with your values
SIGNOZ_OTLP_ENDPOINT=https://ingest.<region>.signoz.cloud:443
SIGNOZ_INGESTION_KEY=your_ingestion_key
DEPLOYMENT_ENVIRONMENT=demo
```

> The deployment environment label automatically flows into both services and the collector.

---

## 2. Build & Run the Stack

1. **Install npm deps (optional).** If you plan to run catalog-node directly: `npm install` inside `catalog-node/`.
2. **Build containers.** From repo root run:
   ```bash
   docker compose build
   ```
3. **Start services + collector:**
   ```bash
   docker compose up -d
   ```
   - `catalog-node` listens on `http://localhost:3000`.
   - `pricing-fastapi` stays internal on Docker network (accessible from catalog service).
   - `otel-collector` exposes OTLP inside the compose network only to avoid local port conflicts.

4. **Check container health:** `docker compose ps`

---

## 3. Generate Traffic (so traces & metrics exist)

We ship a helper script that hammers the catalog API with random SKUs.

```bash
./scripts/generate-traffic.sh
```

To keep requests flowing while you capture dashboards, run it in a loop:
```bash
while true; do ./scripts/generate-traffic.sh; sleep 2; done
```

This loop purposely exercises: input validation, enrichment span, outbound HTTP call, randomized latency + sporadic 503s. That ensures SigNoz shows golden signals and the pricing metrics.

---

## 4. What Each Service Emits (and how)

### catalog-node (Node.js)
1. **Traces** – `src/telemetry.js` starts `NodeSDK` with auto-instrumentations; `src/index.js` waits for telemetry before binding the HTTP server. Resource labels come from `SERVICE_NAME`, `SERVICE_VERSION`, `DEPLOYMENT_ENVIRONMENT`.
2. **Custom spans** – the handler tags `catalog.sku`; the helper `simulateServerWork` adds a nested `catalog.enrichment` span; the outbound Axios call sets `peer.service=pricing-fastapi` and injects W3C trace headers.
3. **Logs** – `src/logger.js` wires `pino` → `pino-opentelemetry-transport`, so every request/response/error log is exported via OTLP to the collector. Middleware records latency + status for each request; the error handler logs with `trace_id` to make hop-to-trace possible in SigNoz.
4. **Config knobs** – to run outside Docker, set the OTLP endpoints then execute the app directly:
   ```bash
   export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318/v1/traces
   export OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=http://localhost:4318/v1/logs
   node src/index.js
   ```

### pricing-fastapi (Python)
1. **Traces** – `app/telemetry.py` creates a `TracerProvider` + `OTLPSpanExporter` (`/v1/traces`) and instruments FastAPI via `FastAPIInstrumentor`.
2. **Metrics** – the same module wires a `MeterProvider` with a periodic OTLP metric reader (`/v1/metrics`). `get_instruments()` exposes:
   - Counter `price_requests{sku}` for traffic volume (ideal for rate charts).
   - Histogram `price_compute_ms{sku}` for latency spread; buckets enable P95/P99, while `sum/count` yields mean.
3. **Logs** – a `LoggerProvider` plus `OTLPLogExporter` (`/v1/logs`) funnels Python logging to SigNoz. `LoggingInstrumentor` sets a format that includes `trace_id`/`span_id` so you can click from logs → trace → span.
4. **Fault/latency simulation** – `_compute_price` adds jitter and configurable 503 blasts via `PRICING_FAILURE_RATE` so Service Map edges, metrics, and logs stay interesting.
5. **Running locally** – activate a venv, `pip install -r requirements.txt`, set `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`, then `uvicorn app.main:app --reload` (without Docker). Everything still reports through the collector.

---

## 5. Instrumentation Recipes (copy/paste friendly)

### Node.js (catalog-node)
1. **Install deps**
   ```bash
   npm install express axios dotenv
   npm install @opentelemetry/sdk-node @opentelemetry/auto-instrumentations-node @opentelemetry/exporter-trace-otlp-http
   npm install pino pino-opentelemetry-transport
   ```
2. **Create `src/telemetry.js`**
   ```js
   const { NodeSDK } = require('@opentelemetry/sdk-node')
   const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node')
   const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http')
   const sdk = new NodeSDK({
     traceExporter: new OTLPTraceExporter({ url: process.env.OTEL_EXPORTER_OTLP_ENDPOINT }),
     instrumentations: [getNodeAutoInstrumentations()],
   })
   module.exports = sdk
   ```
3. **Bootstrap telemetry before app code** – in `src/index.js` call `await sdk.start()` before `app.listen`. Set env vars:
   ```bash
   export OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318/v1/traces
   export OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=http://otel-collector:4318/v1/logs
   ```
4. **Logging** – create `src/logger.js` with `pino-opentelemetry-transport`, then log from middleware + error handler (see repo for sample). All logs automatically include OTLP headers and show up under `service.name=catalog-node` in SigNoz.
5. **Run with Docker** – add those env vars to the container and ensure the OTLP collector exposes `/v1/logs` & `/v1/traces` (already handled in `docker-compose.yml`).

### FastAPI (pricing-fastapi)
1. **Install deps**
   ```bash
   pip install fastapi uvicorn
   pip install opentelemetry-distro==0.43b0 opentelemetry-exporter-otlp==1.25.0
   pip install opentelemetry-instrumentation-fastapi opentelemetry-instrumentation-logging
   ```
2. **Telemetry bootstrap (`app/telemetry.py`)** – create `TracerProvider`, `MeterProvider`, and `LoggerProvider`, each with OTLP HTTP exporters pointing to `/v1/traces`, `/v1/metrics`, `/v1/logs`. Instantiate once via `lru_cache` and call from `main.py` before app routes.
3. **Instrument FastAPI** – `FastAPIInstrumentor.instrument_app(app)` and `LoggingInstrumentor().instrument(set_logging_format=True, log_format='...trace info...')` so logs include correlation IDs.
4. **Define metrics** – use `metrics.get_meter('pricing-fastapi')` to create `Counter` (`price_requests`) and `Histogram` (`price_compute_ms`). Record them in your route handler.
5. **Run**
   ```bash
   export OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
   The env var works for traces/metrics/logs because the OTLP exporters append `/v1/*` paths.

These recipes mirror the code in this repo so you can port them into other services quickly.

---

## 6. Inspect Telemetry in SigNoz

1. **Services Page** – confirm both services show up with their golden signals.
   ![SigNoz Services](screenshots/signoz-services.png)

2. **Service Map** – auto-drawn edge from catalog-node → pricing-fastapi via shared traces.
   ![SigNoz Service Map](screenshots/signoz-service-map.png)

3. **Unified Trace** – open any trace and view both services in the flame graph and Gantt views. Key attributes such as `catalog.sku`, `http.status_code`, and the FastAPI resource labels are visible.
   - Flame graph: ![SigNoz Trace Flamegraph](screenshots/signoz-trace-flame.png)
   - Gantt view: ![SigNoz Trace Timeline](screenshots/signoz-trace-gantt.png)

4. **Metrics Explorer** – run two queries in the same panel:
   - `price_requests` → change “Aggregate within time series” to **Rate** to watch RPS.
   - `price_compute_ms.bucket` → switch chart to **Heatmap** or apply percentile math (P95/P99) for latency. Alternatively, use `price_compute_ms.sum / price_compute_ms.count` via a formula to trend average compute time.
   > _Screenshot placeholder_: insert Metrics Explorer capture showing price_requests and price_compute_ms curves.

5. **Logs Explorer** – filter by `service.name=catalog-node` or `service.name=pricing-fastapi`, add `trace_id` to the table, and click through to traces when you spot `event="catalog_error"` or `status_code=503` alarms.
   ![SigNoz Logs Explorer](screenshots/signoz-logs-explorer.png)
   > _Screenshot placeholder_: capture showing correlated `catalog_response` and `price_calculated` events with trace IDs.

6. **Filters to try**
   - `service.name = catalog-node AND http.route = /api/v1/catalog/:sku`
   - `service.name = pricing-fastapi AND status_code = 503`
   - `deployment.environment = demo` (helps isolate this sandbox from other tenants)

---

## 7. Troubleshooting: Logs Not Showing Up

The stack ships with log exporters enabled in both services, so any missing data in SigNoz usually points to either misconfigured endpoints or an OTLP pipeline issue. Follow the steps below to validate end-to-end delivery.

1. **Double-check service env vars.** In `docker-compose.yml`, make sure `catalog-node` has both `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=http://otel-collector:4318/v1/logs` and `OTEL_EXPORTER_OTLP_LOGS_PROTOCOL=http/protobuf`. `pricing-fastapi` only needs `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318` because the Python exporters append `/v1/logs` automatically.
2. **Temporarily tee logs to stdout.** Add the snippets below to `otel-collector/config.yaml` (already committed in this repo) so every received log is echoed locally while still being forwarded to SigNoz:

   ```yaml
   exporters:
     logging/logs:
       loglevel: debug

   service:
     telemetry:
       logs:
         level: "debug"
     pipelines:
       logs:
         receivers: [otlp]
         processors: [batch, resource/demo]
         exporters: [logging/logs, otlphttp/signoz]
   ```

   The `logging/logs` exporter is purely for troubleshooting; remove it later if you want a quieter collector.

3. **Restart the collector.** Apply config changes with `docker compose restart otel-collector`.
4. **Tail the collector output.** Run `docker compose logs -f otel-collector | grep -A15 "logging/logs"` and you should see interleaved `catalog-node` and `pricing-fastapi` log records (including attributes such as `trace_id`, `sku`, and `deployment.environment`). This confirms OTLP ingestion and is the same configuration we used to validate the fix.
5. **Verify in SigNoz.** Refresh the Logs Explorer and take a snapshot for your records.

   ![Collector Log Tee](screenshots/collector-log-tee.png)
   > _Screenshot placeholder_: collector terminal output showing `logging/logs` exporter entries with catalog + pricing attributes.

Once SigNoz shows the expected entries, you can revert the temporary stdout exporter to reduce noise.

---

## 8. Useful Commands & Troubleshooting

| Scenario | Command / Tip |
| --- | --- |
| Tail pricing errors | `docker compose logs -f pricing-fastapi` |
| Tail catalog service | `docker compose logs -f catalog-node` |
| Restart a single service | `docker compose up -d pricing-fastapi` |
| Stop everything | `docker compose down` |
| Reset collector cache | remove/recreate `.env` or restart stack |
| npm peer deps conflict during build | Already handled in Dockerfile via `npm config set legacy-peer-deps true` |

If traces don’t show up:
1. Verify traffic is still being generated.
2. Check collector logs for OTLP export errors.
3. Ensure the `.env` values exactly match the SigNoz ingestion endpoint and key (typos are common).

---

## 9. Extending the Demo

- Add structured logging to catalog-node (e.g., Pino + OTLP logs) and hook into SigNoz logs pipeline.
- Wire up alerts in SigNoz using the custom metric `price_requests` (threshold on 503 rate or latency).
- Containerize with Kubernetes or Nomad by reusing the same OTel SDK configs and pointing to a cluster-side collector.

---

## 10. Repo Map (for reference)

```
.
├── catalog-node/          # Express app, tracing bootstrap, Dockerfile
├── pricing-fastapi/       # FastAPI app with metrics + tracing, Dockerfile
├── otel-collector/config.yaml
├── docker-compose.yml
├── scripts/generate-traffic.sh
├── screenshots/*.png      # Captured SigNoz UI evidence
└── README.md
```

> For detailed code, open the respective service directories; this README purposely keeps instructions high-level and actionable.

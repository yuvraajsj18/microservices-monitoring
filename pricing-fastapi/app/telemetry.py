import logging
import os
from functools import lru_cache

from opentelemetry import _logs, metrics, trace
from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.instrumentation.logging import LoggingInstrumentor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor
from opentelemetry.semconv.resource import ResourceAttributes


def _parse_headers():
  header_str = os.getenv('OTEL_EXPORTER_OTLP_HEADERS')
  if not header_str:
    return None
  headers = {}
  for pair in header_str.split(','):
    if '=' not in pair:
      continue
    key, value = pair.split('=', 1)
    headers[key.strip()] = value.strip()
  return headers or None


@lru_cache(maxsize=1)
def _telemetry_clients():
  resource = Resource.create({
      ResourceAttributes.SERVICE_NAME: os.getenv('SERVICE_NAME', 'pricing-fastapi'),
      ResourceAttributes.SERVICE_VERSION: os.getenv('SERVICE_VERSION', '1.0.0'),
      'deployment.environment': os.getenv('DEPLOYMENT_ENVIRONMENT', 'development'),
  })

  headers = _parse_headers()
  endpoint = os.getenv('OTEL_EXPORTER_OTLP_ENDPOINT', 'http://otel-collector:4318')

  span_exporter = OTLPSpanExporter(endpoint=f"{endpoint}/v1/traces", headers=headers)
  metric_exporter = OTLPMetricExporter(endpoint=f"{endpoint}/v1/metrics", headers=headers)
  log_exporter = OTLPLogExporter(endpoint=f"{endpoint}/v1/logs", headers=headers)

  tracer_provider = TracerProvider(resource=resource)
  tracer_provider.add_span_processor(BatchSpanProcessor(span_exporter))

  metric_reader = PeriodicExportingMetricReader(metric_exporter)
  meter_provider = MeterProvider(resource=resource, metric_readers=[metric_reader])

  logger_provider = LoggerProvider(resource=resource)
  logger_provider.add_log_record_processor(BatchLogRecordProcessor(log_exporter))

  return tracer_provider, meter_provider, logger_provider


def configure_telemetry(app):
  tracer_provider, meter_provider, logger_provider = _telemetry_clients()

  trace.set_tracer_provider(tracer_provider)
  metrics.set_meter_provider(meter_provider)
  _logs.set_logger_provider(logger_provider)

  FastAPIInstrumentor.instrument_app(app)
  LoggingInstrumentor().instrument(
      set_logging_format=True,
      log_format='%(asctime)s %(levelname)s [trace_id=%(otelTraceID)s span_id=%(otelSpanID)s service=%(otelServiceName)s] %(message)s'
  )

  root_logger = logging.getLogger()
  root_logger.setLevel(logging.INFO)
  handler = LoggingHandler(level=logging.NOTSET, logger_provider=logger_provider)
  root_logger.addHandler(handler)

  return tracer_provider, meter_provider, logger_provider


def get_tracer():
  return trace.get_tracer('pricing-fastapi')


def get_meter():
  return metrics.get_meter('pricing-fastapi')

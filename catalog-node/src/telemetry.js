const { NodeSDK } = require('@opentelemetry/sdk-node')
const { getNodeAutoInstrumentations } = require('@opentelemetry/auto-instrumentations-node')
const { Resource } = require('@opentelemetry/resources')
const { SemanticResourceAttributes } = require('@opentelemetry/semantic-conventions')
const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http')

const defaultHeaders = () => {
  const headerConfig = process.env.OTEL_EXPORTER_OTLP_HEADERS
  if (!headerConfig) {
    return undefined
  }

  return headerConfig.split(',').reduce((acc, pair) => {
    const [key, value] = pair.split('=')
    if (key && value) {
      acc[key.trim()] = value.trim()
    }
    return acc
  }, {})
}

function resolveTraceEndpoint () {
  const base = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  if (!base) return process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || 'http://otel-collector:4318/v1/traces'
  if (base.endsWith('/v1/traces')) return base
  return `${base.replace(/\/$/, '')}/v1/traces`
}

const exporter = new OTLPTraceExporter({
  url: resolveTraceEndpoint(),
  headers: defaultHeaders(),
})

const resource = new Resource({
  [SemanticResourceAttributes.SERVICE_NAME]: process.env.SERVICE_NAME || 'catalog-node',
  [SemanticResourceAttributes.SERVICE_VERSION]: process.env.SERVICE_VERSION || '1.0.0',
  'deployment.environment': process.env.DEPLOYMENT_ENVIRONMENT || 'development',
})

const sdk = new NodeSDK({
  traceExporter: exporter,
  instrumentations: [getNodeAutoInstrumentations()],
  resource,
})

async function startTelemetry () {
  await sdk.start()
  return sdk
}

module.exports = { startTelemetry, sdk }

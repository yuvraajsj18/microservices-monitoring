const axios = require('axios').default || require('axios')
const { context, propagation, trace, SpanStatusCode, SpanKind } = require('@opentelemetry/api')

const tracer = trace.getTracer('catalog.pricing-client')
const PRICING_BASE_URL = process.env.PRICING_BASE_URL || 'http://pricing-fastapi:8000'

async function fetchPricing ({ sku }) {
  const controller = new AbortController()
  const timeoutMs = Number(process.env.PRICING_HTTP_TIMEOUT_MS || 1500)
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  const url = `${PRICING_BASE_URL}/api/v1/price`

  return tracer.startActiveSpan('pricing-fastapi GET /api/v1/price', {
    kind: SpanKind.CLIENT,
    attributes: {
      'peer.service': 'pricing-fastapi',
      'http.method': 'GET',
      'http.url': url,
    },
  }, async span => {
    try {
      const headers = {}
      propagation.inject(trace.setSpan(context.active(), span), headers)

      const response = await axios.get(url, {
        params: { sku },
        headers,
        signal: controller.signal,
      })

      span.setAttribute('http.status_code', response.status)
      span.setStatus({ code: SpanStatusCode.OK })

      return response.data
    } catch (error) {
      const status = error.response?.status || 500
      span.setAttribute('http.status_code', status)
      span.recordException(error)
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message })
      throw error
    } finally {
      clearTimeout(timeout)
      span.end()
    }
  })
}

module.exports = { fetchPricing }

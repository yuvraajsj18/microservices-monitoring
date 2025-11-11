require('dotenv').config()
const express = require('express')
const { trace, context } = require('@opentelemetry/api')
const { fetchPricing } = require('./utils/pricingClient')
const { validateSku } = require('./utils/sku')
const { logger } = require('./logger')

const tracer = trace.getTracer('catalog-node')

function createServer () {
  const app = express()

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', service: 'catalog-node' })
  })

  app.use((req, res, next) => {
    const start = process.hrtime.bigint()
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6
      logger.info({
        event: 'http_request',
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        duration_ms: Number(durationMs.toFixed(2)),
      })
    })
    next()
  })

  app.get('/api/v1/catalog/:sku', async (req, res, next) => {
    const { sku, valid } = validateSku(req.params.sku)
    const span = trace.getSpan(context.active())
    span?.setAttribute('catalog.sku', sku)

    if (!valid) {
      logger.warn({ event: 'invalid_sku', sku }, 'Rejected catalog lookup')
      return res.status(400).json({ error: 'SKU must contain 3-32 characters A-Z, 0-9 or -' })
    }

    try {
      await simulateServerWork(sku)
      const pricing = await fetchPricing({ sku })
      const payload = {
        sku,
        price: pricing.price,
        currency: pricing.currency || process.env.DEFAULT_CURRENCY || 'USD',
      }
      logger.info({ event: 'catalog_response', ...payload })
      res.json(payload)
    } catch (error) {
      next(error)
    }
  })

  app.use((err, _req, res, _next) => {
    const status = err.response?.status || err.status || 500
    const activeSpan = trace.getSpan(context.active())
    if (activeSpan) {
      const { traceId } = activeSpan.spanContext()
      logger.error({ event: 'catalog_error', trace_id: traceId, status }, err.message)
    } else {
      logger.error({ event: 'catalog_error', status }, err.message)
    }
    res.status(status).json({ error: err.message || 'unexpected error' })
  })

  return app
}

async function simulateServerWork (sku) {
  return tracer.startActiveSpan('catalog.enrichment', async span => {
    try {
      span.setAttribute('catalog.sku', sku)
      span.setAttribute('workload.type', 'cpu-bound')
      const delay = (sku.charCodeAt(0) % 30) + 10
      await new Promise(resolve => setTimeout(resolve, delay))
    } finally {
      span.end()
    }
  })
}

module.exports = { createServer }

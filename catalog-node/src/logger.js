const pino = require('pino')

const transport = pino.transport({
  target: 'pino-opentelemetry-transport',
})

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: {
    service: process.env.SERVICE_NAME || 'catalog-node',
    'service.version': process.env.SERVICE_VERSION || '1.0.0',
    'deployment.environment': process.env.DEPLOYMENT_ENVIRONMENT || 'development',
  },
}, transport)

module.exports = { logger }

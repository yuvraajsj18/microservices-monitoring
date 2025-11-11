const http = require('http')
const { startTelemetry, sdk } = require('./telemetry')
const { createServer } = require('./server')

async function bootstrap () {
  await startTelemetry()

  const app = createServer()
  const port = Number(process.env.PORT || 3000)
  const server = http.createServer(app)

  server.listen(port, () => {
    console.log(`catalog-node listening on :${port}`)
  })

  const shutdown = async () => {
    console.log('Shutting down catalog-node...')
    server.close(async () => {
      await sdk.shutdown()
      process.exit(0)
    })
  }

  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

bootstrap().catch(err => {
  console.error('Failed to start catalog-node', err)
  process.exit(1)
})

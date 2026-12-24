import { createServer } from 'node:http'
import { ZodError } from 'zod'
import { createApp } from './app.js'
import { mountRoutes } from './routes.js'
import { connections } from './store.js'
import { attachRealtime } from './realtime.js'

const env = process.env
if (!env.DATABASE_URL || !env.REDIS_URL || Buffer.byteLength(env.JWT_SECRET || '') < 32) {
  throw new Error('Set DATABASE_URL, REDIS_URL, and a JWT_SECRET of at least 32 bytes.')
}
const { pool, redis } = connections(env)
pool.on('error', error => console.error('PostgreSQL:', error.message))
redis.on('error', () => {})
const app = createApp()
const trustedHops = Number(env.TRUST_PROXY_HOPS || 0)
if (!Number.isInteger(trustedHops) || trustedHops < 0 || trustedHops > 2) {
  throw new Error('TRUST_PROXY_HOPS must be between zero and two.')
}
if (trustedHops) app.set('trust proxy', trustedHops)
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
mountRoutes(app, { pool, redis, env })
app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }))
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof ZodError) return res.status(400).json({
    error: 'Invalid request.', details: error.issues.map(({ path, message }) => ({ path, message })),
  })
  if (error.status === 400) return res.status(400).json({ error: 'Malformed request.' })
  if (error.status === 413) return res.status(413).json({ error: 'Request is too large.' })
  console.error('API error:', error.code || error.name)
  res.status(500).json({ error: 'Something went wrong. Try again shortly.' })
})

const server = createServer(app)
const closeRealtime = attachRealtime(server, { pool, redis, origin: env.PUBLIC_ORIGIN })
const port = Number(env.PORT || 3000)
server.listen(port, env.HOST || '127.0.0.1', () => console.log(`API listening on :${port}`))
function shutdown() {
  closeRealtime()
  server.close(() => {
    redis.disconnect()
    pool.end().catch(error => console.error(error.message))
  })
}
process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)

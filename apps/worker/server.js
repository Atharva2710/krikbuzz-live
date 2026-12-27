import webpush from 'web-push'
import { CHANNEL, connections, createDelivery, transaction } from '../api/store.js'
import { readVapidDetails } from '../api/push-config.js'
import { startAI } from './index.js'

const env = process.env
if (!env.DATABASE_URL || !env.REDIS_URL) throw new Error('Set DATABASE_URL and REDIS_URL.')
const { pool, redis } = connections(env)
pool.on('error', error => console.error('PostgreSQL:', error.message))
redis.on('error', () => {})
const publisher = redis.duplicate({ commandTimeout: 1500 })
publisher.on('error', () => {})
const ai = startAI({ pool, redis, env })
ai.ready?.catch(error => console.error('AI startup:', error.message))
const vapid = readVapidDetails(env)

async function alerts(matchId, seq) {
  const result = await pool.query('SELECT endpoint,subscription FROM push_subscriptions WHERE match_id=$1 LIMIT 500', [matchId])
  for (let index = 0; index < result.rows.length; index += 20) {
    await Promise.all(result.rows.slice(index, index + 20).map(async row => {
      try {
        await webpush.sendNotification(row.subscription, JSON.stringify({
          title: 'Wicket!', body: 'A wicket fell in the live match.', seq,
        }), { TTL: 60, timeout: 3000, topic: `wicket-${seq}`, vapidDetails: vapid })
      } catch (error) {
        if (error.statusCode === 404 || error.statusCode === 410) {
          await pool.query('DELETE FROM push_subscriptions WHERE endpoint=$1', [row.endpoint])
        }
      }
    }))
  }
}

async function dispatch() {
  if (publisher.status !== 'ready') return
  const notifications = await transaction(pool, async client => {
    const lock = await client.query('SELECT pg_try_advisory_xact_lock(40201) AS leader')
    if (!lock.rows[0].leader) return []
    const result = await client.query(
      'SELECT id,match_id,event FROM outbox ORDER BY id LIMIT 50 FOR UPDATE',
    )
    if (!result.rowCount) return []
    for (const row of result.rows) {
      await publisher.publish(CHANNEL, JSON.stringify({ matchId: row.match_id, event: row.event }))
    }
    await client.query('DELETE FROM outbox WHERE id=ANY($1::bigint[])', [result.rows.map(row => row.id)])
    return result.rows
  })
  if (vapid) {
    for (const { match_id: id, event } of notifications) {
      if (event.type === 'ball' && event.wicket) alerts(id, event.seq).catch(error => console.error('Push:', error.message))
    }
  }
}

const active = new Set()
function repeat(task, interval) {
  let running = false
  const tick = () => {
    if (running) return
    running = true
    const operation = task().catch(error => console.error(task.name, error.code || error.message))
      .finally(() => {
        running = false
        active.delete(operation)
      })
    active.add(operation)
  }
  const timer = setInterval(tick, interval)
  tick()
  return timer
}

async function simulate() {
  const ball = await createDelivery(pool, 'demo', { advance: ai.advance })
  if (ball && ai.advance) ai.advance.committed(ball).catch(() => console.warn('Advance commentary preparation failed.'))
}
const timers = [repeat(simulate, 100), repeat(dispatch, 100)]
async function shutdown() {
  for (const timer of timers) clearInterval(timer)
  await Promise.allSettled([...active])
  await ai.close?.()
  publisher.disconnect()
  redis.disconnect()
  await pool.end()
}
process.once('SIGINT', shutdown)
process.once('SIGTERM', shutdown)

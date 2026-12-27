import express from 'express'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { authRoutes } from './auth.js'
import { initialState } from './cricket.js'
import { historyCycle, historyOver, historyPage } from './history.js'
import { ballFromRow, createDelivery, publishLater, readBalls, transaction } from './store.js'
import { createAI } from './ai.js'
import { validSpeechClip, VoiceLimit } from './voice.js'
import { readVapidDetails } from './push-config.js'

const sequence = z.coerce.number().int().min(0)
const queryCycle = z.coerce.number().int().min(1)
const prediction = z.object({
  cycle: z.number().int().positive().optional(),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().positive(),
  bucket: z.enum(['0-5', '6-10', '11+']),
})
const question = z.string().trim().min(1).max(350)
const chatText = z.string().trim().min(1).max(350)
const pushHosts = new Set(['fcm.googleapis.com', 'updates.push.services.mozilla.com',
  'push.services.mozilla.com', 'web.push.apple.com'])
const pushEndpoint = z.url().max(2048).refine(value => {
  const url = new URL(value)
  return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
    (pushHosts.has(url.hostname) || url.hostname.endsWith('.notify.windows.com'))
}, 'Unsupported push service')
const pushSubscription = z.object({
  endpoint: pushEndpoint,
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{87}$/),
    auth: z.string().regex(/^[\w-]{22}$/),
  }),
})

const slidingWindow = `
  local at = redis.call('TIME')
  local now = tonumber(at[1]) * 1000 + math.floor(tonumber(at[2]) / 1000)
  local window = tonumber(ARGV[1])
  redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
  if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], window)
  return 1
`

function rateLimit(redis, key, window, limit) {
  return async (req, res, next) => {
    let allowed
    try {
      allowed = await redis.eval(slidingWindow, 1, `krikbuzz:limit:${key(req)}`, window, limit, randomUUID())
    } catch {
      return res.status(503).json({ error: 'Rate limiting is temporarily unavailable.' })
    }
    if (!allowed) {
      res.set('Retry-After', String(Math.ceil(window / 1000)))
      return res.status(429).json({ error: 'Too many requests. Try again shortly.' })
    }
    next()
  }
}

function receipt(row) {
  return {
    id: Number(row.id), cycle: row.cycle, innings: row.innings, over: row.over, bucket: row.bucket,
    createdAt: row.created_at, lockedSeq: row.locked_seq === null ? null : Number(row.locked_seq),
    settledSeq: row.settled_seq === null ? null : Number(row.settled_seq),
    actualRuns: row.actual_runs, points: row.points,
    voidedSeq: row.voided_seq === null ? null : Number(row.voided_seq),
  }
}

async function* ballHistory(pool, id, since, through) {
  yield '{"balls":['
  let cursor = since
  while (cursor < through) {
    const balls = await readBalls(pool, id, cursor, through)
    if (!balls.length) break
    for (const ball of balls) {
      yield (cursor === since ? '' : ',') + JSON.stringify(ball)
      cursor = ball.seq
    }
  }
  yield ']}'
}

export function mountRoutes(app, { pool, redis, env }) {
  let longReplays = 0
  const ai = createAI({ pool, redis, env })
  const vapid = readVapidDetails(env)
  const auth = authRoutes(app, pool, env.JWT_SECRET, rateLimit(redis, req => `auth:${req.ip}`, 60_000, 20))
  app.get('/api/admin/ai/usage', auth, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' })
    res.json(await ai.budgetUsage())
  })
  const router = express.Router()
  app.use('/api/matches', router)
  router.get('/', async (_req, res) => {
    const result = await pool.query('SELECT id,last_seq,state FROM matches ORDER BY id')
    res.json({ matches: result.rows.map(row => ({
      id: row.id, lastSeq: Number(row.last_seq), state: row.state || initialState(),
    })) })
  })

  router.param('id', (req, res, next, id) => {
    if (id !== 'demo') return res.status(404).json({ error: 'Match not found.' })
    req.matchId = id
    next()
  })

  router.get('/:id/balls', async (req, res, next) => {
    const since = sequence.parse(req.query.since ?? 0)
    const result = await pool.query('SELECT last_seq FROM matches WHERE id=$1', [req.matchId])
    const through = Number(result.rows[0].last_seq)
    const longReplay = through - since > 4096
    if (longReplay && longReplays >= 4) {
      res.set('Retry-After', '15')
      return res.status(429).json({ error: 'Historical replay is busy. Try again shortly.' })
    }
    if (longReplay) longReplays++
    res.type('json')
    try {
      await pipeline(Readable.from(ballHistory(pool, req.matchId, since, through)), res)
    } catch (error) {
      if (!res.destroyed) next(error)
    } finally {
      if (longReplay) longReplays--
    }
  })

  const historyCycleNumber = queryCycle.max(2147483647)
  router.get('/:id/history', async (req, res) => {
    const before = historyCycleNumber.optional().parse(req.query.before)
    const limit = z.coerce.number().int().min(1).max(50).parse(req.query.limit ?? 20)
    res.json(await historyPage(pool, req.matchId, before, limit))
  })

  router.get('/:id/history/:cycle', async (req, res) => {
    const cycle = historyCycleNumber.parse(req.params.cycle)
    const history = await historyCycle(pool, req.matchId, cycle)
    if (!history) return res.status(404).json({ error: 'Match history not found.' })
    res.json(history)
  })

  router.get('/:id/history/:cycle/innings/:innings/overs/:over', async (req, res) => {
    const cycle = historyCycleNumber.parse(req.params.cycle)
    const innings = z.coerce.number().int().min(1).max(2).parse(req.params.innings)
    const over = historyCycleNumber.parse(req.params.over)
    const after = sequence.parse(req.query.after ?? 0)
    const limit = z.coerce.number().int().min(1).max(100).parse(req.query.limit ?? 40)
    const history = await historyOver(pool, req.matchId, cycle, innings, over, after, limit)
    if (!history) return res.status(404).json({ error: 'Over not found.' })
    res.json(history)
  })

  router.get('/:id/snapshot', async (req, res) => {
    const seq = sequence.parse(req.query.seq)
    const result = await pool.query('SELECT * FROM balls WHERE match_id=$1 AND seq=$2', [req.matchId, seq])
    if (!result.rowCount) return res.status(404).json({ error: 'Delivery not found.' })
    res.json({ ball: ballFromRow(result.rows[0]) })
  })

  router.post('/:id/simulate', auth, async (req, res) => {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' })
    res.json({ ball: await createDelivery(pool, req.matchId, { force: true }) })
  })

  router.post('/:id/predictions', auth, async (req, res) => {
    const input = prediction.parse(req.body)
    const placed = await transaction(pool, async client => {
      const result = await client.query('SELECT state FROM matches WHERE id=$1 FOR UPDATE', [req.matchId])
      const state = result.rows[0].state || initialState()
      const window = state.nextOver
      if (!window || window.innings !== input.innings || window.over !== input.over ||
        (input.cycle !== undefined && window.cycle !== input.cycle)) return null
      const inserted = await client.query(
        `INSERT INTO predictions(match_id,user_id,cycle,innings,over,bucket)
         VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING *`,
        [req.matchId, req.user.id, window.cycle, window.innings, window.over, input.bucket],
      )
      return inserted.rows[0]
    })
    if (!placed) return res.status(409).json({ error: 'This prediction is already submitted or the over has locked.' })
    res.status(201).json({ prediction: receipt(placed) })
  })

  router.get('/:id/predictions', auth, async (req, res) => {
    const result = await pool.query(
      'SELECT * FROM predictions WHERE match_id=$1 AND user_id=$2 ORDER BY id DESC LIMIT 100',
      [req.matchId, req.user.id],
    )
    res.json({ predictions: result.rows.map(receipt) })
  })

  router.get('/:id/leaderboard', async (req, res) => {
    const result = await pool.query(
      `SELECT u.name, SUM(p.points)::int AS points, COUNT(*)::int AS predictions
       FROM predictions p JOIN users u ON u.id=p.user_id WHERE p.match_id=$1 AND p.points IS NOT NULL
       GROUP BY u.id ORDER BY points DESC,predictions DESC,u.name,u.id LIMIT 50`, [req.matchId],
    )
    res.json({ leaderboard: result.rows })
  })

  router.get('/:id/chat', async (req, res) => {
    const result = await pool.query(
      `SELECT c.id::text,u.name,c.text,c.created_at AS "createdAt" FROM chat_messages c
       JOIN users u ON u.id=c.user_id WHERE match_id=$1 ORDER BY c.id DESC LIMIT 60`, [req.matchId],
    )
    res.json({ messages: result.rows.reverse() })
  })

  router.post('/:id/chat', auth, rateLimit(redis, req => `chat:${req.user.id}`, 10_000, 5), async (req, res) => {
    const text = chatText.parse(req.body?.text)
    let allowed
    try {
      allowed = await ai.moderate(text)
    } catch {
      return res.status(503).json({ error: 'Moderation is temporarily unavailable. Try again later.' })
    }
    if (!allowed) return res.status(422).json({ error: 'This message was blocked by moderation.' })
    const message = await transaction(pool, async client => {
      const result = await client.query(
        `INSERT INTO chat_messages(match_id,user_id,text) VALUES($1,$2,$3)
         RETURNING id::text,text,created_at AS "createdAt"`, [req.matchId, req.user.id, text],
      )
      const saved = { ...result.rows[0], name: req.user.name }
      await publishLater(client, req.matchId, { type: 'chat', message: saved })
      return saved
    })
    res.status(201).json({ message })
  })

  router.get('/:id/ai/features', async (_req, res) => {
    const budget = await Promise.resolve().then(ai.budgetStatus).catch(() => 'unavailable')
    res.json({
      ...ai.features,
      ...(budget === 'rates_expired' ? { budget: 'unavailable', budgetReason: 'rates_expired' } : { budget }),
    })
  })
  router.post('/:id/ai/commentary', rateLimit(redis, req => `commentary:${req.ip}`, 60_000, 2), async (_req, res) => {
    const accepted = await ai.requestCommentary().catch(() => false)
    if (!accepted) return res.status(503).json({ error: 'AI commentary is temporarily unavailable.' })
    res.status(202).json({ accepted })
  })
  router.post('/:id/balls/:seq/voice', rateLimit(redis, req => `voice:${req.ip}`, 60_000, 4), async (req, res) => {
    const seq = sequence.parse(req.params.seq)
    try {
      const audio = await ai.voiceDelivery(req.matchId, seq)
      if (audio) return res.json({ audio })
    } catch (error) {
      if (error instanceof VoiceLimit) return res.status(429).json({ error: error.message })
    }
    res.status(503).json({ error: 'Voice commentary is temporarily unavailable.' })
  })

  router.post('/:id/voice/question', rateLimit(redis, req => `speech:${req.ip}`, 60_000, 3),
    express.raw({ type: 'audio/wav', limit: 160044 }), async (req, res) => {
      if (!validSpeechClip(req.body)) return res.status(400).json({ error: 'Use a mono 16 kHz WAV clip up to five seconds.' })
      const transcript = await ai.transcribe(req.body).catch(() => null)
      if (!transcript) return res.status(503).json({ error: 'Voice transcription is unavailable. You can type your question.' })
      res.json({ transcript })
    })

  router.post('/:id/ask', rateLimit(redis, req => `ask:${req.ip}`, 60_000, 20), async (req, res) => {
    res.json(await ai.ask(req.matchId, question.parse(req.body?.question)))
  })
  router.get('/:id/catchup', rateLimit(redis, req => `catchup:${req.ip}`, 60_000, 20), async (req, res) => {
    const since = sequence.parse(req.query.since ?? 0)
    const to = sequence.parse(req.query.to)
    if (to < since) return res.status(400).json({ error: 'The end sequence must follow the start.' })
    res.json(await ai.catchup(req.matchId, since, to))
  })
  router.get('/:id/summaries', async (req, res) => {
    res.json(await ai.summaries(req.matchId, queryCycle.parse(req.query.cycle)))
  })

  router.get('/:id/reliability', async (req, res) => {
    const result = await pool.query(
      `SELECT last_seq, (SELECT COUNT(*) FROM outbox WHERE match_id=$1) pending,
        last_ball_at FROM matches WHERE id=$1`, [req.matchId],
    )
    const { last_seq, pending, last_ball_at } = result.rows[0]
    res.json({
      lastSeq: Number(last_seq), outboxPending: Number(pending), redis: redis.status === 'ready',
      lastBallAt: last_ball_at,
    })
  })

  router.get('/:id/push/key', (_req, res) => res.json({ publicKey: vapid?.publicKey ?? null }))
  router.post('/:id/push', auth, rateLimit(redis, req => `push:${req.user.id}`, 60_000, 10), async (req, res) => {
    if (!vapid) return res.status(503).json({ error: 'Wicket alerts are unavailable.' })
    const subscription = pushSubscription.parse(req.body)
    const result = await pool.query(
      `INSERT INTO push_subscriptions(endpoint,user_id,match_id,subscription) VALUES($1,$2,$3,$4)
       ON CONFLICT(endpoint) DO UPDATE SET subscription=EXCLUDED.subscription
       WHERE push_subscriptions.user_id=EXCLUDED.user_id`,
      [subscription.endpoint, req.user.id, req.matchId, subscription],
    )
    if (!result.rowCount) return res.status(409).json({ error: 'This browser subscription belongs to another account.' })
    res.status(201).json({ subscribed: true })
  })

  router.delete('/:id/push', auth, async (req, res) => {
    await pool.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2 AND match_id=$3',
      [pushEndpoint.parse(req.body?.endpoint), req.user.id, req.matchId])
    res.status(204).end()
  })
}

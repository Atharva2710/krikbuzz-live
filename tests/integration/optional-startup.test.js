import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { Pool } from 'pg'
import webpush from 'web-push'
import { afterEach, describe, expect, it } from 'vitest'
import { readBalls, readMatch, subscribe } from '../load/client.js'
import { startProviderFixture } from './provider-fixture.js'

const database = process.env.QA_STARTUP_DATABASE_URL
const redis = process.env.QA_STARTUP_REDIS_URL

async function availablePort() {
  const listener = createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
  return port
}

function start(script, env) {
  const child = spawn(process.execPath, [script], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-3500) })
  const closed = once(child, 'close')
  closed.catch(() => {})
  return {
    async complete() {
      const [code] = await closed
      if (code !== 0) throw new Error(`${script} exited with status ${code}: ${stderr}`)
    },
    check() {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`${script} exited before verification: ${stderr}`)
      }
    },
    async stop() {
      if (child.exitCode === null && child.signalCode === null) child.kill()
      const force = setTimeout(() => child.kill('SIGKILL'), 3000).unref()
      try { await closed } finally { clearTimeout(force) }
    },
  }
}

async function waitForHealth(origin, processes) {
  for (let attempt = 0; attempt < 50; attempt++) {
    for (const process of processes) process.check()
    const response = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(1000) }).catch(() => null)
    if (response?.ok) {
      expect(await response.json()).toEqual({ status: 'ok' })
      return
    }
    await sleep(100)
  }
  throw new Error('The API health endpoint did not become ready')
}

describe.runIf(Boolean(database && redis))('optional integrations at API and simulator startup', () => {
  const cleanups = []

  afterEach(async () => {
    const results = []
    while (cleanups.length) {
      try { await cleanups.pop()() } catch (error) { results.push(error) }
    }
    if (results.length) throw new AggregateError(results, 'Startup fixture cleanup failed')
  }, 15000)

  async function boot(settings) {
    const schema = 'startup_qa_' + randomUUID().replaceAll('-', '')
    const maintenance = new Pool({ connectionString: database, connectionTimeoutMillis: 3000 })
    cleanups.push(() => maintenance.end())
    await maintenance.query(`CREATE SCHEMA "${schema}"`)
    cleanups.push(() => maintenance.query(`DROP SCHEMA "${schema}" CASCADE`))

    const isolatedDatabase = new URL(database)
    isolatedDatabase.searchParams.set('options', `-c search_path=${schema}`)
    const port = await availablePort()
    const origin = `http://127.0.0.1:${port}`
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: isolatedDatabase.href,
      REDIS_URL: redis,
      HOST: '127.0.0.1',
      PORT: String(port),
      JWT_SECRET: randomBytes(32).toString('hex'),
      PUBLIC_ORIGIN: origin,
      AI_PROVIDER: '',
      AI_API_KEY: '',
      GROQ_API_KEY: '',
      GEMINI_API_KEY: '',
      SARVAM_API_KEY: '',
      AI_COMMENTARY_MODE: 'continuous',
      AI_BASE_URL: '',
      AI_MODEL: schema,
      AI_QUEUE_PREFIX: schema,
      VAPID_PUBLIC_KEY: '',
      VAPID_PRIVATE_KEY: '',
      VAPID_SUBJECT: '',
      ...settings,
    }

    await start('database/migrate.js', env).complete()
    const api = start('apps/api/server.js', env)
    const worker = start('apps/worker/server.js', env)
    cleanups.push(() => worker.stop(), () => api.stop())
    await waitForHealth(origin, [api, worker])
    return { origin, api, worker }
  }

  async function assertScoring({ origin, api, worker }) {
    const { lastSeq } = await readMatch(origin)
    const feed = subscribe(origin, lastSeq)
    cleanups.push(feed.close)
    await feed.ready
    try {
      await feed.waitForSeq(lastSeq + 2, 9000)
    } catch (error) {
      api.check()
      worker.check()
      throw error
    }
    const balls = await readBalls(origin, lastSeq)
    const sequences = balls.slice(0, 2).map(ball => ball.seq)
    expect(sequences).toEqual([lastSeq + 1, lastSeq + 2])
    expect(feed.frames.slice(0, 2).map(({ frame }) => frame.seq)).toEqual(sequences)
    api.check()
    worker.check()
  }

  async function post(origin, path, body, token) {
    return fetch(origin + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
  }

  async function signup(origin) {
    const response = await post(origin, '/api/auth/signup', {
      email: 'startup-qa@example.com',
      password: 'Test startup password',
      name: 'Startup QA',
    })
    expect(response.status).toBe(201)
    return (await response.json()).token
  }

  async function pushKey(origin) {
    const response = await fetch(origin + '/api/matches/demo/push/key', { signal: AbortSignal.timeout(3000) })
    expect(response.status).toBe(200)
    return (await response.json()).publicKey
  }

  it('keeps scoring and fails chat closed with a malformed optional AI URL', async () => {
    const state = await boot({
      AI_PROVIDER: 'groq',
      AI_API_KEY: 'startup-fixture-key',
      AI_BASE_URL: 'malformed-optional-ai-url',
    })
    await assertScoring(state)
    const ask = await post(state.origin, '/api/matches/demo/ask', { question: 'What is the score?' })
    expect(ask.status).toBe(200)
    expect(await ask.json()).toMatchObject({ source: 'verified' })
    const token = await signup(state.origin)
    const chat = await post(state.origin, '/api/matches/demo/chat', { text: 'Go team!' }, token)
    expect(chat.status).toBe(503)
  }, 20000)

  it.each([
    ['invalid private key', () => ({ VAPID_PRIVATE_KEY: 'malformed-private-key', VAPID_SUBJECT: 'mailto:qa@example.com' })],
    ['partial', () => ({})],
    ['mismatched keys', () => ({ VAPID_PRIVATE_KEY: webpush.generateVAPIDKeys().privateKey, VAPID_SUBJECT: 'mailto:qa@example.com' })],
    ['invalid contact', ({ privateKey }) => ({ VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: 'mailto:invalid-contact' })],
  ])('keeps scoring and hides %s VAPID configuration from subscribers', async (_case, settings) => {
    const keys = webpush.generateVAPIDKeys()
    const state = await boot({ VAPID_PUBLIC_KEY: keys.publicKey, ...settings(keys) })
    await assertScoring(state)
    expect(await pushKey(state.origin)).toBeNull()
    const token = await signup(state.origin)
    const response = await post(state.origin, '/api/matches/demo/push', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/startup-test-placeholder',
      keys: { p256dh: 'A'.repeat(87), auth: 'A'.repeat(22) },
    }, token)
    expect(response.status).toBe(503)
  }, 20000)

  it('preserves scoring, real provider calls to a fixture, and the configured push key', async () => {
    const provider = await startProviderFixture()
    cleanups.push(provider.close)
    const vapid = webpush.generateVAPIDKeys()
    const state = await boot({
      AI_PROVIDER: 'groq',
      AI_API_KEY: 'startup-fixture-key',
      AI_BASE_URL: provider.baseUrl,
      AI_BATCH_INTERVAL_MS: '1000',
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: 'mailto:qa@example.com',
    })
    await assertScoring(state)
    await expect.poll(async () => {
      const balls = await readBalls(state.origin, 0)
      return balls.some(ball => ball.commentarySource === 'ai')
    }, { timeout: 6000 }).toBe(true)
    expect(provider.requests.some(({ data }) => Array.isArray(data.balls))).toBe(true)
    expect(await pushKey(state.origin)).toBe(vapid.publicKey)
  }, 25000)
})

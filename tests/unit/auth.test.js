import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { expect, test } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { createApp } from '../../apps/api/app.js'
import { authRoutes } from '../../apps/api/auth.js'
import { mountRoutes } from '../../apps/api/routes.js'

test('a valid login upgrades a legacy salted hash and preserves future authentication', async () => {
  const password = 'local-test-password'
  const salt = randomBytes(16).toString('hex')
  const user = {
    id: randomUUID(), role: 'fan', name: 'Test Fan', email: 'fan@example.test',
    password_hash: salt + ':' + scryptSync(password, salt, 64).toString('hex'),
  }
  const originalHash = user.password_hash
  const pool = {
    async query(sql, values) {
      if (sql.startsWith('SELECT')) return { rows: [{ ...user }] }
      expect(values[1]).toBe(user.id)
      expect(values[2]).toBe(originalHash)
      user.password_hash = values[0]
    },
  }
  const app = createApp()
  authRoutes(app, pool, randomBytes(32), (_req, _res, next) => next())
  const login = value => request(app).post('/api/auth/login').send({ email: user.email, password: value })
  await login('wrong-password').expect(401)
  expect(user.password_hash).toBe(originalHash)
  await login(password).expect(200)
  expect(user.password_hash).toMatch(/^scrypt-v2:/)
  await login(password).expect(200)
})

test('rejects expired and invalid sessions and reads the latest database role', async () => {
  const id = randomUUID()
  const secret = randomBytes(32)
  let role = 'fan'
  let lookups = 0
  const pool = {
    async query(_sql, values) {
      expect(values).toEqual([id])
      lookups++
      return role ? { rowCount: 1, rows: [{ id, role }] } : { rowCount: 0, rows: [] }
    },
  }
  const app = createApp()
  const auth = authRoutes(app, pool, secret, (_req, _res, next) => next())
  app.get('/session', auth, (req, res) => res.json(req.user))
  const access = token => request(app).get('/session').auth(token, { type: 'bearer' })
  const mint = (options = {}, key = secret, subject = id) =>
    jwt.sign({ sub: subject, role: 'admin' }, key, { issuer: 'krikbuzz-live', expiresIn: 60, ...options })
  for (const rejected of [
    'malformed',
    mint({ expiresIn: -1 }),
    mint({ issuer: 'fixture-other-app' }),
    mint({}, randomBytes(32)),
    mint({}, secret, 'not-a-uuid'),
  ]) await access(rejected).expect(401)
  expect(lookups).toBe(0)
  const token = mint()
  await access(token).expect(200, { id, role: 'fan' })
  role = 'admin'
  await access(token).expect(200, { id, role: 'admin' })
  role = 'fan'
  await access(token).expect(200, { id, role: 'fan' })
  role = null
  await access(token).expect(401)
})


test('AI ledger reporting requires the current database admin role and exposes no credentials', async () => {
  const id = randomUUID()
  const JWT_SECRET = randomBytes(32).toString('hex')
  let role = 'fan'
  let ledgerReads = 0
  const pool = {
    async query(sql) {
      if (sql.includes('FROM users')) return { rowCount: 1, rows: [{ id, role }] }
      expect(sql.trimStart()).toMatch(/^(WITH|SELECT) /)
      ledgerReads++
      return { rows: [{
        spent: '31000', operation: 'tts', requests: '2', input_units: '12', output_units: '0',
        estimated_microrupees: '31000', unreconciled_requests: '1', unreconciled_microrupees: '16000',
        expired: false, rates_expired: true,
      }] }
    },
  }
  const app = createApp()
  mountRoutes(app, { pool, redis: {}, env: {
    JWT_SECRET, SARVAM_API_KEY: 'fixture-provider-secret', AI_BUDGET_SCOPE: 'fixture',
    AI_BUDGET_RUPEES: '800', AI_BUDGET_WARNING_RUPEES: '500',
    AI_BUDGET_RATES_VALID_UNTIL: '2027-01-01T00:00:00+05:30',
  } })
  const token = jwt.sign({ sub: id, role: 'admin' }, JWT_SECRET, { issuer: 'krikbuzz-live' })
  await request(app).get('/api/admin/ai/usage').expect(401)
  await request(app).get('/api/admin/ai/usage').auth(token, { type: 'bearer' }).expect(403)
  expect(ledgerReads).toBe(0)
  role = 'admin'
  const result = await request(app).get('/api/admin/ai/usage').auth(token, { type: 'bearer' }).expect(200)
  expect(result.body).toMatchObject({
    status: 'rates_expired', warningMicrorupees: 500000000,
    operations: [{ operation: 'tts', requests: 2, unreconciledMicrorupees: 16000 }],
  })
  expect(result.text).not.toContain('fixture-provider-secret')
  expect(result.text).not.toContain(JWT_SECRET)
  const publicFeatures = await request(app).get('/api/matches/demo/ai/features').expect(200)
  expect(publicFeatures.body).toMatchObject({ budget: 'unavailable', budgetReason: 'rates_expired' })
  expect(publicFeatures.body).not.toHaveProperty('operations')
  role = 'fan'
  await request(app).get('/api/admin/ai/usage').auth(token, { type: 'bearer' }).expect(403)
  expect(ledgerReads).toBe(2)
})

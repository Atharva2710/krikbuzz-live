import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { expect, test } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { createApp } from '../../apps/api/app.js'
import { authRoutes } from '../../apps/api/auth.js'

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

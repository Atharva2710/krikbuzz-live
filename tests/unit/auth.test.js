import { randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { expect, test } from 'vitest'
import request from 'supertest'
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

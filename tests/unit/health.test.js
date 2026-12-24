import { expect, test } from 'vitest'
import request from 'supertest'
import { createApp } from '../../apps/api/app.js'

test('GET /api/health returns ok JSON', async () => {
  await request(createApp()).get('/api/health').expect(200, { status: 'ok' })
})

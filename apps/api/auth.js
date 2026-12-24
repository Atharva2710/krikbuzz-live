import { promisify } from 'node:util'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { z } from 'zod'

const derive = promisify(scrypt)
const password = z.string().min(8).max(128)
const email = z.string().trim().max(254).email().toLowerCase()
const credentials = z.object({ email, password })
const registration = credentials.extend({ name: z.string().trim().min(2).max(48) })
const issuer = 'krikbuzz-live'
const currentFormat = 'scrypt-v2:'
const workFactor = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 }
const dummyHash = currentFormat + '0'.repeat(32) + ':' + '0'.repeat(128)

export async function hashPassword(value) {
  const salt = randomBytes(16).toString('hex')
  const key = await derive(value, salt, 64, workFactor)
  return `${currentFormat}${salt}:${key.toString('hex')}`
}

async function checkPassword(value, encoded = dummyHash) {
  const current = encoded.startsWith(currentFormat)
  const [salt, hex] = (current ? encoded.slice(currentFormat.length) : encoded).split(':')
  const expected = Buffer.from(hex, 'hex')
  const derived = await derive(value, salt, expected.length, current ? workFactor : {})
  return timingSafeEqual(derived, expected)
}

export function authRoutes(app, pool, secret, throttle) {
  const session = ({ id, email, name, role }) => ({
    token: jwt.sign({ sub: id }, secret, { algorithm: 'HS256', expiresIn: '7d', issuer }),
    user: { id, email, name, role },
  })

  app.post('/api/auth/signup', throttle, async (req, res) => {
    const input = registration.parse(req.body)
    try {
      const result = await pool.query(
        'INSERT INTO users(email,name,password_hash) VALUES($1,$2,$3) RETURNING id,email,name,role',
        [input.email, input.name, await hashPassword(input.password)],
      )
      res.status(201).json(session(result.rows[0]))
    } catch (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'Email is already registered.' })
      throw error
    }
  })

  app.post('/api/auth/login', throttle, async (req, res) => {
    const input = credentials.parse(req.body)
    const result = await pool.query('SELECT * FROM users WHERE email=$1', [input.email])
    const user = result.rows[0]
    const valid = await checkPassword(input.password, user?.password_hash)
    if (!user || !valid) return res.status(401).json({ error: 'Invalid email or password.' })
    if (!user.password_hash.startsWith(currentFormat)) {
      await pool.query('UPDATE users SET password_hash=$1 WHERE id=$2 AND password_hash=$3',
        [await hashPassword(input.password), user.id, user.password_hash])
    }
    res.json(session(user))
  })

  return async (req, res, next) => {
    const token = req.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
    let id
    try {
      id = token && jwt.verify(token, secret, { algorithms: ['HS256'], issuer }).sub
    } catch {
      return res.status(401).json({ error: 'Sign in again.' })
    }
    if (!z.uuid().safeParse(id).success) return res.status(401).json({ error: 'Sign in required.' })
    const result = await pool.query('SELECT id,email,name,role FROM users WHERE id=$1', [id])
    if (!result.rowCount) return res.status(401).json({ error: 'Sign in required.' })
    req.user = result.rows[0]
    next()
  }
}

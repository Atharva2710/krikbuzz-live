import pg from 'pg'

const email = process.argv[2]?.trim().toLowerCase()
if (!email) throw new Error('Usage: npm run admin -- registered@example.com')
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })
try {
  const result = await pool.query("UPDATE users SET role='admin' WHERE email=$1 RETURNING id", [email])
  if (!result.rowCount) throw new Error('Register this account before assigning the admin role.')
  console.log('Admin role assigned.')
} finally {
  await pool.end()
}

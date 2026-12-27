import pg from 'pg'
import Redis from 'ioredis'
import { deliveryFact } from '../worker/facts.js'
import { applyDelivery, initialState, randomOutcome, bucketFor } from './cricket.js'

export const CHANNEL = 'krikbuzz:events'

export function connections(env = process.env) {
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 2500 })
  const redis = new Redis(env.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1 })
  return { pool, redis }
}

export async function transaction(pool, operation) {
  const client = await pool.connect()
  let connectionError
  const captureError = error => { connectionError = error }
  // pg-pool handles errors on idle clients. Checked-out clients need their own listener.
  client.on('error', captureError)
  try {
    await client.query('BEGIN')
    const result = await operation(client)
    if (connectionError) throw connectionError
    await client.query('COMMIT')
    return result
  } catch (error) {
    if (!connectionError) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        connectionError = rollbackError
      }
    }
    throw error
  } finally {
    client.removeListener('error', captureError)
    client.release(connectionError)
  }
}

export async function publishLater(client, matchId, event) {
  await client.query('INSERT INTO outbox(match_id,event) VALUES ($1,$2)', [matchId, event])
}

export function ballFromRow(row) {
  return {
    ...row.data, seq: Number(row.seq), createdAt: row.created_at,
    commentary: row.commentary || deliveryFact(row.data), commentarySource: row.commentary_source || 'verified',
    ...(!row.commentary && Number(row.ai_attempts) >= 3 ? { commentaryFailed: true } : {}),
  }
}

export async function readBalls(pool, matchId, since, through = Number.MAX_SAFE_INTEGER, limit = 128) {
  const result = await pool.query(
    `SELECT seq,data,created_at,commentary,commentary_source,ai_attempts FROM balls
     WHERE match_id=$1 AND seq>$2 AND seq<=$3 ORDER BY seq LIMIT $4`,
    [matchId, since, through, limit],
  )
  return result.rows.map(ballFromRow)
}

export async function createDelivery(pool, matchId, { force = false, advance } = {}) {
  return transaction(pool, async client => {
    const result = await client.query(
      `SELECT last_seq,state,last_ball_at IS NULL OR
       last_ball_at <= clock_timestamp() - interval '2.90 seconds' AS due
       FROM matches WHERE id=$1 FOR UPDATE`, [matchId],
    )
    const match = result.rows[0]
    if (!match || (!force && !match.due)) return null
    const seq = Number(match.last_seq) + 1
    const previous = match.state || initialState()
    const score = previous.scorecards[previous.innings - 1]
    if (score && score.lastWicket === undefined) {
      score.lastWicket = null
      if (score.wickets && !previous.result) {
        const { rows: [last] } = await client.query(`
          SELECT data FROM balls WHERE match_id=$1 AND data @> $2::jsonb
          ORDER BY seq DESC LIMIT 1
        `, [matchId, { cycle: previous.cycle, innings: previous.innings, wicket: true }])
        if (last) {
          const atWicket = last.data.state.scorecards[previous.innings - 1]
          score.lastWicket = { name: last.data.striker, runs: atWicket.runs, wickets: atWicket.wickets, legal: atWicket.legal }
        }
      }
    }
    const prepared = advance?.next(seq)
    const data = applyDelivery(previous, prepared?.outcome ?? randomOutcome())
    const commentary = prepared?.commentary(data) ?? null
    const saved = await client.query(
      `INSERT INTO balls(match_id,seq,data,commentary,commentary_source,ai_retry_after)
       VALUES($1,$2,$3,$4,$5,CASE WHEN $6::boolean THEN clock_timestamp() END)
       RETURNING seq,data,created_at,commentary,commentary_source`,
      [matchId, seq, data, commentary, commentary ? 'ai' : null, Boolean(commentary && data.inningsEnded)],
    )
    await client.query('UPDATE matches SET last_seq=$2,state=$3,last_ball_at=$4 WHERE id=$1',
      [matchId, seq, data.state, saved.rows[0].created_at])
    const over = [matchId, data.cycle, data.innings, data.over, seq]
    if (data.firstInOver) {
      await client.query(
        `UPDATE predictions SET locked_seq=$5 WHERE match_id=$1 AND cycle=$2 AND innings=$3
         AND over=$4 AND locked_seq IS NULL`, over,
      )
    }
    if (data.settledRuns !== null) {
      const buckets = { '0-5': 1, '6-10': 2, '11+': 3 }
      const settled = await client.query(
        `UPDATE predictions SET settled_seq=$5,actual_runs=$6,
           points=CASE ABS(CASE bucket WHEN '0-5' THEN 1 WHEN '6-10' THEN 2 ELSE 3 END - $7::int)
             WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END
         WHERE match_id=$1 AND cycle=$2 AND innings=$3 AND over=$4 AND settled_seq IS NULL`,
        [...over, data.settledRuns, buckets[bucketFor(data.settledRuns)]],
      )
      if (settled.rowCount) await publishLater(client, matchId, { type: 'leaderboard', seq })
    }
    if (data.inningsEnded) {
      await client.query(
        `UPDATE predictions SET voided_seq=$5 WHERE match_id=$1 AND cycle=$2 AND innings=$3
         AND over>$4 AND locked_seq IS NULL AND voided_seq IS NULL`,
        over,
      )
    }
    await publishLater(client, matchId, { type: 'ball', seq, wicket: data.wicket, label: data.label })
    return ballFromRow(saved.rows[0])
  })
}

const cycleSnapshots = `
  JOIN LATERAL (
    SELECT seq, created_at FROM balls
    WHERE match_id=$1 AND (data->>'cycle')::int=page.cycle
    ORDER BY (data->>'innings')::int, seq LIMIT 1
  ) first_ball ON true
  JOIN LATERAL (
    SELECT seq, created_at, data->'state' AS state FROM balls
    WHERE match_id=$1 AND (data->>'cycle')::int=page.cycle
    ORDER BY (data->>'innings')::int DESC, seq DESC LIMIT 1
  ) last_ball ON true
`

const cycleColumns = `
  page.cycle, first_ball.seq AS first_seq, first_ball.created_at AS started_at,
  last_ball.seq AS last_seq, last_ball.created_at AS last_at, last_ball.state
`

function teamsFrom(state) {
  return Array.isArray(state?.teams) ? state.teams : []
}

function cycleSummary(row) {
  const result = row.state?.result ?? null
  return {
    cycle: row.cycle,
    startedAt: row.started_at,
    endedAt: result === null ? null : row.last_at,
    status: result === null ? 'in_progress' : 'completed',
    result,
    teams: teamsFrom(row.state).map(({ name, short }) => ({ name, short })),
    firstSeq: Number(row.first_seq),
    lastSeq: Number(row.last_seq),
    oversLimit: row.state?.oversLimit ?? null,
  }
}

export async function historyPage(pool, matchId, before, limit) {
  // Step through indexed cycle keys. A page never needs to group the full ball ledger.
  const { rows } = await pool.query(`
    WITH RECURSIVE page(cycle, depth) AS (
      SELECT latest.cycle, 1 FROM (
        SELECT (data->>'cycle')::int AS cycle FROM balls
        WHERE match_id=$1 AND (data->>'cycle')::int < $2::bigint
        ORDER BY cycle DESC LIMIT 1
      ) latest
      UNION ALL
      SELECT older.cycle, page.depth+1 FROM page
      JOIN LATERAL (
        SELECT (data->>'cycle')::int AS cycle FROM balls
        WHERE match_id=$1 AND (data->>'cycle')::int < page.cycle
        ORDER BY cycle DESC LIMIT 1
      ) older ON page.depth < $3
    )
    SELECT ${cycleColumns} FROM page ${cycleSnapshots}
    ORDER BY page.cycle DESC
  `, [matchId, before ?? 2147483648, limit + 1])
  const cycles = rows.slice(0, limit).map(cycleSummary)
  return { cycles, nextBefore: rows.length > limit ? cycles.at(-1).cycle : null }
}

export async function historyCycle(pool, matchId, cycle) {
  const { rows: [row] } = await pool.query(`
    SELECT ${cycleColumns} FROM (SELECT $2::int AS cycle) page ${cycleSnapshots}
  `, [matchId, cycle])
  if (!row) return null

  const match = cycleSummary(row)
  const { rows } = await pool.query(`
    WITH spans AS (
      SELECT (data->>'innings')::int AS innings, (data->>'over')::int AS over,
             min(seq) AS first_seq, max(seq) AS last_seq, count(*) AS delivery_count
      FROM balls
      WHERE match_id=$1 AND (data->>'cycle')::int=$2 AND seq<=$3
      GROUP BY (data->>'innings')::int, (data->>'over')::int
    )
    SELECT spans.*, closing.data->'overEnded' AS over_ended,
           closing.data->'inningsEnded' AS innings_ended
    FROM spans JOIN balls closing ON closing.match_id=$1 AND closing.seq=spans.last_seq
    ORDER BY spans.innings, spans.over
  `, [matchId, cycle, match.lastSeq])
  const innings = new Map()
  for (const item of rows) {
    if (!innings.has(item.innings)) innings.set(item.innings, { innings: item.innings, overs: [] })
    innings.get(item.innings).overs.push({
      over: item.over, firstSeq: Number(item.first_seq), lastSeq: Number(item.last_seq),
      deliveryCount: Number(item.delivery_count), overEnded: item.over_ended === true,
      inningsEnded: item.innings_ended === true,
    })
  }
  return {
    match,
    innings: [...innings.values()],
    matchInfo: {
      simulated: true,
      oversPerInnings: match.oversLimit,
      teams: teamsFrom(row.state).map(({ name, short, players }) => ({ name, short, players: players ?? [] })),
    },
  }
}

function ballInOver(data) {
  if (Number.isInteger(data.ballInOver)) return data.ballInOver
  const legal = data.state?.scorecards?.[data.innings - 1]?.legal
  if (!Number.isInteger(legal) || legal < Number(data.legal === true)) return null
  return (legal - Number(data.legal === true)) % 6 + 1
}

const overScope = `
  match_id=$1 AND (data->>'cycle')::int=$2 AND (data->>'innings')::int=$3
  AND (data->>'over')::int=$4
`

export async function historyOver(pool, matchId, cycle, innings, over, after, limit) {
  const scope = [matchId, cycle, innings, over]
  const { rows } = await pool.query(`
    SELECT seq, created_at, data FROM balls WHERE ${overScope} AND seq>$5
    ORDER BY seq LIMIT $6
  `, [...scope, after, limit + 1])
  if (!rows.length) {
    if (!after) return null
    const { rowCount } = await pool.query(`SELECT 1 FROM balls WHERE ${overScope} LIMIT 1`, scope)
    if (!rowCount) return null
  }
  const deliveries = rows.slice(0, limit).map(({ seq, created_at, data }) => ({
    seq: Number(seq), createdAt: created_at, ballInOver: ballInOver(data),
    legal: data.legal, extra: data.extra ?? null, label: data.label,
    runs: data.runs, wicket: data.wicket, striker: data.striker, bowler: data.bowler,
  }))
  return { deliveries, nextAfter: rows.length > limit ? deliveries.at(-1).seq : null }
}

import { Queue, Worker } from 'bullmq';
import { boundedInteger, createProvider, InvalidAIOutput } from './provider.js';
import { commentaryMode, commentaryDemandKey } from './commentary-mode.js';
import { deliveryFact, metricCandidates, outcomeOf, reactions, tallySQL } from './facts.js';

const commentaryPolicy = `
You are a short-form cricket commentator. Compose a grounded highlight line per supplied delivery
by picking one of the three approved reactions for its outcome. Prioritize variety in the sequence.
Ball entries are [outcome, runs, extra]. Indexes 0 to 2 map to the reactions for that outcome.
For each innings candidate list choose three different indexes in priority order.
Return a single JSON object {"reactions":[0,1,...],"highlights":[[0,1,2],...]}.
Provide one reaction index in order per ball and one highlight list per innings.
No free text, new facts, omitted deliveries, or extra indexes.
`.trim();

export function selectCommentary(ball, choice) {
  const choices = reactions[outcomeOf(ball)];
  if (!Number.isInteger(choice) || !Object.hasOwn(choices, choice)) return null;
  return `${choices[choice]} ${deliveryFact(ball)}`;
}

export function selectHighlights(candidates, indexes) {
  if (!Array.isArray(indexes) || indexes.length !== 3 || new Set(indexes).size !== 3) return null;
  if (!indexes.every(index => Number.isInteger(index) && Object.hasOwn(candidates, index))) return null;
  return indexes.map(index => candidates[index]);
}

async function factsForInnings(pool, { match_id: matchId, seq, data }) {
  const coordinates = [matchId, data.cycle, data.innings, seq];
  const where = "WHERE match_id = $1 AND (data->>'cycle')::int = $2 AND (data->>'innings')::int = $3 AND seq <= $4";
  const [totals, best] = await Promise.all([
    pool.query(`${tallySQL} ${where}`, coordinates),
    pool.query(`
      SELECT (data->>'over')::int AS over, sum((data->>'runs')::int)::int AS runs,
             min(seq) AS "firstSeq", max(seq) AS "lastSeq"
      FROM balls ${where} GROUP BY 1 ORDER BY runs DESC, over LIMIT 1
    `, coordinates),
  ]);
  return metricCandidates({ totals: totals.rows[0], bestOver: best.rows[0], lastSeq: seq });
}

async function storeBatch(pool, updates, summaries, deferred, retryDelayMs) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`
      WITH changed AS (
        UPDATE balls AS b
        SET commentary = batch.commentary, commentary_source = 'ai', ai_retry_after = NULL
        FROM jsonb_to_recordset($1::jsonb) AS batch(match_id text, seq bigint, commentary text)
        WHERE b.match_id = batch.match_id AND b.seq = batch.seq AND b.commentary IS NULL
        RETURNING b.match_id, b.seq, b.commentary
      )
      INSERT INTO outbox (match_id,event)
      SELECT match_id, jsonb_build_object(
        'type', 'commentary', 'seq', seq, 'commentary', commentary, 'commentarySource', 'ai'
      ) FROM changed
    `, [JSON.stringify(updates)]);
    await client.query(`
      WITH inserted AS (
        INSERT INTO innings_summaries (match_id, cycle, inning, end_seq, highlights, source)
        SELECT match_id, cycle, inning, end_seq, highlights, 'ai'
        FROM jsonb_to_recordset($1::jsonb) AS batch(
          match_id text, cycle int, inning int, end_seq bigint, highlights jsonb
        )
        ON CONFLICT DO NOTHING
        RETURNING match_id, cycle, inning, end_seq, highlights
      )
      INSERT INTO outbox (match_id,event)
      SELECT match_id, jsonb_build_object(
        'type', 'summary', 'cycle', cycle, 'innings', inning, 'seq', end_seq, 'highlights', highlights, 'source', 'ai'
      ) FROM inserted
    `, [JSON.stringify(summaries)]);
    if (deferred.length) await client.query(`
      UPDATE balls AS b SET ai_retry_after = clock_timestamp() + $2::int * interval '1 millisecond'
      FROM jsonb_to_recordset($1::jsonb) AS batch(match_id text, seq bigint)
      WHERE b.match_id = batch.match_id AND b.seq = batch.seq AND b.commentary IS NULL
    `, [JSON.stringify(deferred), retryDelayMs]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function fixedArray(length, items) {
  return { type: 'array', minItems: length, maxItems: length, items };
}

function enrichmentSchema(ballCount, candidates) {
  const candidateIndexes = Array.from({ length: Math.max(3, ...candidates.map(items => items.length)) }, (_, index) => index);
  return {
    type: 'object',
    required: ['reactions', 'highlights'],
    additionalProperties: false,
    properties: {
      reactions: fixedArray(ballCount, { type: 'integer', enum: [0, 1, 2] }),
      highlights: fixedArray(candidates.length, fixedArray(3, { type: 'integer', enum: candidateIndexes })),
    },
  };
}

const minimumRetryDelay = 30_000;

export async function enrichBatch(pool, provider, size, retryDelayMs = minimumRetryDelay, recentSince = null) {
  const { rows } = recentSince === null ? await pool.query(`
    SELECT match_id, seq, data FROM balls
    WHERE commentary IS NULL AND COALESCE(ai_retry_after, created_at) <= statement_timestamp()
    ORDER BY COALESCE(ai_retry_after, created_at), seq, match_id LIMIT $1
  `, [size]) : await pool.query(`
    WITH archived_ending AS (
      SELECT match_id, seq, data FROM balls
      WHERE commentary IS NULL AND data @> '{"inningsEnded":true}'::jsonb AND created_at < $2
        AND COALESCE(ai_retry_after, created_at) <= statement_timestamp()
      ORDER BY COALESCE(ai_retry_after, created_at), seq, match_id LIMIT 1
    ), recent AS (
      SELECT match_id, seq, data FROM balls
      WHERE commentary IS NULL AND created_at >= $2
        AND COALESCE(ai_retry_after, created_at) BETWEEN $2 AND statement_timestamp()
      ORDER BY COALESCE(ai_retry_after, created_at), seq, match_id LIMIT ($1 - (SELECT count(*) FROM archived_ending))
    )
    SELECT * FROM recent UNION ALL SELECT * FROM archived_ending
  `, [size, recentSince]);
  if (!rows.length) return 0;
  const endings = rows.filter(ball => ball.data.inningsEnded);
  const candidates = await Promise.all(endings.map(row => factsForInnings(pool, row)));
  let response;
  try {
    response = await provider.json(commentaryPolicy, {
      reactions,
      balls: rows.map(({ data }) => [outcomeOf(data), data.runs, data.extra]),
      innings: candidates,
    }, { maxTokens: 80 + rows.length * 6 + endings.length * 20, schema: enrichmentSchema(rows.length, candidates) });
  } catch (error) {
    if (!(error instanceof InvalidAIOutput)) throw error;
  }
  const reactionsAlign = Array.isArray(response?.reactions) && response.reactions.length === rows.length;
  const highlightsAlign = Array.isArray(response?.highlights) && response.highlights.length === endings.length;
  const highlightsByDelivery = new Map();
  if (highlightsAlign) {
    endings.forEach((row, index) => {
      highlightsByDelivery.set(row, selectHighlights(candidates[index], response.highlights[index]));
    });
  }
  const updates = [];
  const summaries = [];
  const deferred = [];
  for (const [index, row] of rows.entries()) {
    const { match_id, seq, data } = row;
    const commentary = reactionsAlign && selectCommentary(data, response.reactions[index]);
    const highlights = highlightsByDelivery.get(row);
    if (!commentary || (data.inningsEnded && !highlights)) {
      deferred.push({ match_id, seq });
      continue;
    }
    updates.push({ match_id, seq, commentary });
    if (highlights) summaries.push({ match_id, cycle: data.cycle, inning: data.innings, end_seq: seq, highlights });
  }
  await storeBatch(pool, updates, summaries, deferred, retryDelayMs);
  if (deferred.length) console.warn('Invalid AI output deferred for retry; verified scores remain available.');
  return updates.length;
}

const queueName = 'grounded-match-ai';
const scheduleId = 'scan-persisted-deliveries';
const scheduleCheckInterval = 5000;

export function startAI({ pool, redis, env = process.env }) {
  const provider = createProvider({ redis, env });
  const mode = commentaryMode(env, provider.name);
  if (!provider.enabled || !['demand', 'continuous'].includes(mode)) return { enabled: false, ready: Promise.resolve(), close: async () => {} };

  const interval = boundedInteger(env.AI_BATCH_INTERVAL_MS, 90000, 1000, 900000);
  const every = mode === 'demand' ? Math.min(interval, 60000) : interval;
  const size = boundedInteger(env.AI_BATCH_SIZE, 40, 1, 100);
  const queueConnection = redis.duplicate();
  const workerConnection = redis.duplicate({ maxRetriesPerRequest: null });
  const prefix = env.AI_QUEUE_PREFIX || 'bull';
  const queue = new Queue(queueName, { connection: queueConnection, prefix });
  const retryDelayMs = Math.max(minimumRetryDelay, 2 * every);
  const worker = new Worker(queueName, async () => {
    if (mode === 'continuous') return enrichBatch(pool, provider, size, retryDelayMs);
    if (!await redis.get(commentaryDemandKey(env))) return 0;
    return enrichBatch(pool, provider, Math.max(2, size), retryDelayMs, new Date(Date.now() - 300000));
  }, {
    connection: workerConnection, prefix, concurrency: 1, stalledInterval: 30000,
  });
  const logError = () => console.warn('AI enrichment temporarily unavailable; verified scores continue.');
  worker.on('failed', logError);
  worker.on('error', logError);
  queue.on('error', logError);

  let closed = false;
  let configured = false;
  let checking = false;

  async function reconcileSchedule() {
    if (closed || checking) return;
    checking = true;
    try {
      // Redis can come back empty while PostgreSQL still has work to enrich.
      if (configured && await queue.getJobScheduler(scheduleId)) return;
      if (closed) return;
      await queue.setGlobalConcurrency(1);
      if (closed) return;
      await queue.upsertJobScheduler(scheduleId, { every }, {
        name: 'enrich-persisted-deliveries',
        opts: {
          attempts: 2, backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: { count: 10 }, removeOnFail: { count: 25 },
        },
      });
      configured = true;
    } catch {
      if (!closed) logError();
    } finally {
      checking = false;
    }
  }

  const ready = reconcileSchedule();
  const timer = setInterval(reconcileSchedule, scheduleCheckInterval);
  timer.unref();

  return {
    enabled: true,
    ready,
    async close() {
      closed = true;
      clearInterval(timer);
      await worker.close();
      await queue.close();
      workerConnection.disconnect();
      queueConnection.disconnect();
    },
  };
}

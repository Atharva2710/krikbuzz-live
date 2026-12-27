import { createAdvanceBuffer } from './advance.js';
import { transaction } from '../api/store.js';
import { BudgetExhausted, createBudget } from './budget.js';
import { Queue, Worker } from 'bullmq';
import { boundedInteger, createProvider, InvalidAIOutput, ProviderUnavailable } from './provider.js';
import { commentaryMode, commentaryDemandKey } from './commentary-mode.js';
import { selectCommentary, metricCandidates, outcomeOf, reactions, tallySQL } from './facts.js';

const commentaryPolicy = `
You are a short-form cricket commentator. Compose a grounded highlight line per supplied delivery
by picking one of the three approved reactions for its outcome. Prioritize variety in the sequence.
Ball entries contain outcome, runs, extra, score and optional chase details.
Use this context when selecting an approved reaction. Indexes 0 to 2 map to the reactions for that outcome.
For each innings candidate list choose three different indexes in priority order.
Return a single JSON object {"reactions":[0,1,...],"highlights":[[0,1,2],...]}.
Provide one reaction index in order per ball and one highlight list per innings.
No free text, new facts, omitted deliveries, or extra indexes.
`.trim();

export { selectCommentary } from './facts.js';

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
  await transaction(pool, async client => {
    if (updates.length) await client.query(`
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
    if (summaries.length) await client.query(`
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
    if (summaries.length) await client.query(`
      UPDATE balls AS b SET ai_retry_after = NULL
      FROM jsonb_to_recordset($1::jsonb) AS batch(match_id text, end_seq bigint)
      WHERE b.match_id = batch.match_id AND b.seq = batch.end_seq AND b.ai_retry_after IS NOT NULL
    `, [JSON.stringify(summaries)]);
    if (deferred.length) await client.query(`
      WITH retried AS (
        UPDATE balls AS b SET ai_attempts = ai_attempts + 1, ai_retry_after = clock_timestamp() + $2::int * interval '1 millisecond'
        FROM jsonb_to_recordset($1::jsonb) AS batch(match_id text, seq bigint)
        WHERE b.match_id = batch.match_id AND b.seq = batch.seq
          AND (b.commentary IS NULL OR b.ai_retry_after IS NOT NULL)
        RETURNING b.match_id, b.seq, b.ai_attempts, b.commentary
      )
      INSERT INTO outbox(match_id,event)
      SELECT match_id, jsonb_build_object('type','commentary','seq',seq,'commentaryFailed',true)
      FROM retried WHERE ai_attempts >= 3 AND commentary IS NULL
    `, [JSON.stringify(deferred), retryDelayMs]);
  });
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

export async function enrichBatch(pool, provider, size, retryDelayMs = minimumRetryDelay, recentSince = null, continuousSince = null) {
  const { rows } = recentSince === null ? await pool.query(`
    WITH pending AS (
      SELECT match_id, seq, data, COALESCE(ai_retry_after, created_at) AS due, false AS summary_only FROM balls
      WHERE commentary IS NULL AND ai_attempts < 3 AND ($2::timestamptz IS NULL OR created_at >= $2)
        AND COALESCE(ai_retry_after, created_at) <= statement_timestamp()
      ORDER BY due, seq, match_id LIMIT $1
    ), endings AS (
      SELECT match_id, seq, data, ai_retry_after AS due, true AS summary_only FROM balls
      WHERE commentary IS NOT NULL AND ai_attempts < 3 AND ($2::timestamptz IS NULL OR created_at >= $2)
        AND ai_retry_after <= statement_timestamp() AND data @> '{"inningsEnded":true}'::jsonb
      ORDER BY due, seq, match_id LIMIT $1
    )
    SELECT * FROM pending UNION ALL SELECT * FROM endings ORDER BY due, seq, match_id LIMIT $1
  `, [size, continuousSince]) : await pool.query(`
    WITH archived_ending AS (
      SELECT match_id, seq, data, COALESCE(ai_retry_after, created_at) AS due, false AS summary_only
      FROM balls
      WHERE commentary IS NULL AND ai_attempts < 3 AND data @> '{"inningsEnded":true}'::jsonb AND created_at < $2
        AND COALESCE(ai_retry_after, created_at) <= statement_timestamp()
      ORDER BY due, seq, match_id LIMIT 1
    ), prepared_ending AS (
      SELECT match_id, seq, data, ai_retry_after AS due, true AS summary_only FROM balls
      WHERE commentary IS NOT NULL AND ai_attempts < 3 AND ai_retry_after <= statement_timestamp()
        AND data @> '{"inningsEnded":true}'::jsonb
      ORDER BY due, seq, match_id LIMIT 1
    ), ending AS (
      SELECT * FROM archived_ending UNION ALL SELECT * FROM prepared_ending
      ORDER BY due, seq, match_id LIMIT 1
    ), recent AS (
      SELECT match_id, seq, data, COALESCE(ai_retry_after, created_at) AS due, false AS summary_only FROM balls
      WHERE commentary IS NULL AND ai_attempts < 3 AND created_at >= $2
        AND COALESCE(ai_retry_after, created_at) BETWEEN $2 AND statement_timestamp()
      ORDER BY created_at DESC, seq DESC, match_id LIMIT ($1 - (SELECT count(*) FROM ending))
    )
    SELECT * FROM recent UNION ALL SELECT * FROM ending
  `, [size, recentSince]);
  if (!rows.length) return 0;
  const deliveries = rows.filter(row => !row.summary_only);
  const endings = rows.filter(ball => ball.data.inningsEnded);
  const candidates = await Promise.all(endings.map(row => factsForInnings(pool, row)));
  let response;
  try {
    const summaryOnly = deliveries.length === 0;
    const policy = summaryOnly
      ? 'Pick three distinct zero-based highlight indexes per innings. Return reactions as an empty array and highlights as one array of three indexes per innings.'
      : commentaryPolicy;
    response = await provider.json(policy, {
      ...(summaryOnly ? {} : { reactions }),
      balls: deliveries.map(({ data }) => {
        const card = data.state?.scorecards?.[data.innings - 1];
        return [outcomeOf(data), data.runs, data.extra, card?.runs, card?.wickets, data.state?.target];
      }),
      innings: candidates,
    }, {
      maxTokens: 80 + deliveries.length * 6 + endings.length * 20,
      schema: enrichmentSchema(deliveries.length, candidates),
      operation: summaryOnly ? 'summary' : endings.length ? 'commentary_with_summary' : 'commentary',
    });
  } catch (error) {
    if (!(error instanceof InvalidAIOutput)) throw error;
  }
  const reactionsAlign = Array.isArray(response?.reactions) && response.reactions.length === deliveries.length;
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
  let index = 0;
  for (const row of rows) {
    const { match_id, seq, data } = row;
    const commentary = !row.summary_only && reactionsAlign && selectCommentary(data, response.reactions[index++]);
    const highlights = highlightsByDelivery.get(row);
    if ((!row.summary_only && !commentary) || (data.inningsEnded && !highlights)) {
      deferred.push({ match_id, seq });
      continue;
    }
    if (commentary) updates.push({ match_id, seq, commentary });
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
  const budget = createBudget(pool, env);
  const provider = createProvider({ redis, env, budget });
  const mode = commentaryMode(env, provider.name);
  if (!provider.enabled || !['demand', 'continuous'].includes(mode)) return { enabled: false, ready: Promise.resolve(), close: async () => {} };

  const continuousSince = env.AI_CONTINUOUS_SINCE;
  if (mode === 'continuous' && provider.name === 'sarvam' &&
      (!budget || !continuousSince || !Number.isFinite(Date.parse(continuousSince)))) {
    console.warn('Continuous Sarvam commentary is paused: configure a budget and a fixed release timestamp.');
    return { enabled: false, ready: Promise.resolve(), close: async () => {} };
  }

  const advance = mode === 'continuous' && env.AI_PREPARE_AHEAD === 'true'
    ? createAdvanceBuffer(provider, continuousSince) : null;
  const interval = boundedInteger(env.AI_BATCH_INTERVAL_MS, 90000, 1000, 900000);
  const every = mode === 'demand' ? Math.min(interval, 60000) : interval;
  const size = boundedInteger(env.AI_BATCH_SIZE, 40, 1, 100);
  const queueConnection = redis.duplicate();
  const workerConnection = redis.duplicate({ maxRetriesPerRequest: null });
  const prefix = env.AI_QUEUE_PREFIX || 'bull';
  const queue = new Queue(queueName, { connection: queueConnection, prefix });
  const retryDelayMs = Math.max(minimumRetryDelay, 2 * every);
  const worker = new Worker(queueName, async () => {
    if (mode === 'continuous') return enrichBatch(pool, provider, size, retryDelayMs, null, continuousSince || null);
    if (!await redis.get(commentaryDemandKey(env))) return 0;
    return enrichBatch(pool, provider, Math.max(2, size), retryDelayMs, new Date(Date.now() - 300000));
  }, {
    connection: workerConnection, prefix, concurrency: 1, stalledInterval: 30000,
  });
  const logError = () => console.warn('AI enrichment temporarily unavailable; verified scores continue.');
  worker.on('failed', (_job, error) => {
    if (error instanceof ProviderUnavailable || error instanceof BudgetExhausted) {
      console.warn('AI enrichment deferred:', error.message);
    } else logError();
  });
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
    advance,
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

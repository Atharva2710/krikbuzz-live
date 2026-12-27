import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProvider } from '../../apps/worker/provider.js';
import { commentaryDemandKey } from '../../apps/worker/commentary-mode.js';
import { applyDelivery, initialState } from '../../apps/api/cricket.js';
import { createVoice } from '../../apps/api/voice.js';
import { createBudget } from '../../apps/worker/budget.js';
import { enrichBatch, startAI } from '../../apps/worker/index.js';

const database = process.env.AI_TEST_DATABASE_URL;
const redisURL = process.env.AI_TEST_REDIS_URL;

describe.runIf(Boolean(database && redisURL))('AI worker with PostgreSQL and Redis', () => {
  const suffix = randomUUID().replaceAll('-', '');
  const schema = 'ai_test_' + suffix;
  const prefix = 'ai_test_' + suffix;
  let maintenance;
  let pool;
  let redis;
  let fixture;
  let fixtureReply;
  let worker;

  beforeAll(async () => {
    maintenance = new Pool({ connectionString: database });
    await maintenance.query(`CREATE SCHEMA "${schema}"`);
    pool = new Pool({ connectionString: database, options: `-c search_path=${schema}` });
    for (const filename of ['001_core.sql', '002_ai.sql', '004_ai_retry.sql', '005_ai_ready_queue.sql', '006_ai_pending_endings.sql', '007_ai_usage.sql', '008_ai_usage_reservations.sql', '009_prepared_innings.sql']) {
      const sql = await readFile(new URL(`../../database/migrations/${filename}`, import.meta.url), 'utf8');
      await pool.query(sql);
    }
    redis = new Redis(redisURL, { maxRetriesPerRequest: 2 });
    fixture = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(JSON.parse(body).messages[1].content);
      if (fixtureReply) return fixtureReply(res);
      const result = {
        reactions: payload.balls.map(() => 0),
        highlights: payload.innings.map(() => [0, 1, 2]),
      };
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }],
        usage: { total_tokens: 120 },
      }));
    });
    await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  }, 15000);

  afterAll(async () => {
    await worker?.close();
    if (fixture?.listening) await new Promise(resolve => fixture.close(resolve));
    if (redis) {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', prefix + ':*', 'COUNT', 100);
        cursor = next;
        if (keys.length) await redis.del(...keys);
      } while (cursor !== '0');
      redis.disconnect();
    }
    await pool?.end();
    if (maintenance) {
      await maintenance.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await maintenance.end();
    }
  }, 15000);

  function startWorker() {
    worker ??= startAI({ pool, redis, env: {
      AI_PROVIDER: 'groq',
      AI_API_KEY: 'local-fixture',
      AI_BASE_URL: `http://127.0.0.1:${fixture.address().port}/v1`,
      AI_MODEL: 'fixture-' + suffix,
      AI_QUEUE_PREFIX: prefix,
      AI_BATCH_INTERVAL_MS: '1000',
    } });
    return worker.ready;
  }

  it('recovers stored work and atomically persists one commentary plus an innings summary', async () => {
    const ball = {
      cycle: 1, innings: 1, inningsEnded: true, over: 1, legal: true, runs: 4, batRuns: 4,
      extra: null, wicket: false, striker: 'Aarav More', bowler: 'Arjun Jadhav',
    };
    await pool.query("INSERT INTO balls(match_id, seq, data) VALUES ('demo', 1, $1)", [ball]);

    await startWorker();
    await vi.waitFor(async () => {
      const { rows } = await pool.query('SELECT commentary, commentary_source FROM balls');
      expect(rows[0]).toMatchObject({ commentary: 'Four runs! Arjun Jadhav to Aarav More — 4 runs.', commentary_source: 'ai' });
    }, { timeout: 8000 });

    const { rows: [stored] } = await pool.query('SELECT highlights FROM innings_summaries');
    expect(stored.highlights).toHaveLength(3);
    const { rows } = await pool.query('SELECT event FROM outbox ORDER BY id');
    expect(rows.map(row => row.event.type)).toEqual(['commentary', 'summary']);
    expect(rows.every(row => row.event.seq === 1)).toBe(true);
  }, 12000);

  it('restores a lost Redis schedule and enriches persisted work without restarting the worker', async () => {
    await startWorker();
    const schedule = 'scan-persisted-deliveries';
    const queue = new Queue('grounded-match-ai', { connection: redis, prefix });
    try {
      expect(await queue.getJobScheduler(schedule)).toBeTruthy();
      await queue.removeGlobalConcurrency();
      expect(await queue.removeJobScheduler(schedule)).toBe(true);
      const pending = {
        cycle: 1, innings: 1, over: 1, legal: true, runs: 2, batRuns: 2,
        extra: null, wicket: false, striker: 'Aarav More', bowler: 'Arjun Jadhav',
      };
      await pool.query("INSERT INTO balls(match_id, seq, data) VALUES ('demo', 2, $1)", [pending]);
      await vi.waitFor(async () => {
        const { rows: [ball] } = await pool.query("SELECT commentary_source FROM balls WHERE match_id='demo' AND seq=2");
        expect(ball.commentary_source).toBe('ai');
      }, { timeout: 10000 });
      expect(await queue.getJobScheduler(schedule)).toBeTruthy();
      expect(await queue.getGlobalConcurrency()).toBe(1);
      const { rows: [event] } = await pool.query("SELECT COUNT(*)::int AS count FROM outbox WHERE event->>'type'='commentary' AND event->>'seq'='2'");
      expect(event.count).toBe(1);
    } finally {
      await queue.close();
    }
  }, 14000);

  it('defers an invalid delivery while persisting valid work and later retries the deferred innings', async () => {
    await worker?.close();
    worker = null;
    const ball = {
      cycle: 2, innings: 1, over: 1, legal: true, runs: 4, batRuns: 4,
      extra: null, wicket: false, striker: 'Aarav More', bowler: 'Arjun Jadhav',
    };
    await pool.query("INSERT INTO balls(match_id, seq, data) VALUES ('demo', 3, $1), ('demo', 4, $2)",
      [{ ...ball, inningsEnded: true }, { ...ball, innings: 2 }]);

    const mixed = { json: async () => ({ reactions: [99, 0], highlights: [[0, 1, 2]] }) };
    await expect(enrichBatch(pool, mixed, 10)).resolves.toBe(1);

    const readSaved = async () => (await pool.query(`
      SELECT seq::int, commentary_source, ai_retry_after > clock_timestamp() AS deferred
      FROM balls WHERE seq >= 3 ORDER BY seq
    `)).rows;
    expect(await readSaved()).toEqual([
      { seq: 3, commentary_source: null, deferred: true },
      { seq: 4, commentary_source: 'ai', deferred: null },
    ]);
    const emptyProvider = { json: vi.fn() };
    await expect(enrichBatch(pool, emptyProvider, 10)).resolves.toBe(0);
    expect(emptyProvider.json).not.toHaveBeenCalled();

    await pool.query("UPDATE balls SET ai_retry_after = clock_timestamp() - interval '1 second' WHERE seq=3");
    const valid = { json: async () => ({ reactions: [0], highlights: [[0, 1, 2]] }) };
    await expect(enrichBatch(pool, valid, 10)).resolves.toBe(1);
    expect(await readSaved()).toEqual([
      { seq: 3, commentary_source: 'ai', deferred: null },
      { seq: 4, commentary_source: 'ai', deferred: null },
    ]);
    const { rows } = await pool.query("SELECT event->>'type' AS type FROM outbox WHERE event->>'seq'='3' ORDER BY id");
    expect(rows).toEqual([{ type: 'commentary' }, { type: 'summary' }]);
  });

  it('defers a response with missing positions and keeps verified commentary available', async () => {
    const ball = {
      cycle: 3, innings: 1, over: 1, legal: true, runs: 1, batRuns: 1,
      extra: null, wicket: false, striker: 'Aarav More', bowler: 'Arjun Jadhav',
    };
    await pool.query("INSERT INTO balls(match_id, seq, data) VALUES ('demo', 5, $1)", [ball]);
    const incomplete = { json: async () => ({ reactions: [], highlights: [] }) };
    await expect(enrichBatch(pool, incomplete, 10)).resolves.toBe(0);
    const { rows: [stored] } = await pool.query("SELECT commentary, ai_retry_after FROM balls WHERE seq=5");
    expect(stored.commentary).toBeNull();
    expect(stored.ai_retry_after).toBeInstanceOf(Date);
    const { rows: [event] } = await pool.query("SELECT COUNT(*)::int AS count FROM outbox WHERE event->>'seq'='5'");
    expect(event.count).toBe(0);
  });

  it('defers non-JSON model content and retries a provider 429 without deferring the delivery', async () => {
    const ball = {
      cycle: 4, innings: 1, over: 1, legal: true, runs: 1, batRuns: 1,
      extra: null, wicket: false, striker: 'Aarav More', bowler: 'Arjun Jadhav',
    };
    const model = 'retry-fixture-' + suffix;
    const provider = createProvider({ redis, env: {
      AI_PROVIDER: 'groq',
      AI_API_KEY: 'local-fixture',
      AI_BASE_URL: `http://127.0.0.1:${fixture.address().port}/v1`,
      AI_MODEL: model,
    } });
    await pool.query("INSERT INTO balls(match_id, seq, data) VALUES ('demo', 6, $1)", [ball]);
    try {
      fixtureReply = res => res.end(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { content: 'not json' } }],
      }));
      await expect(enrichBatch(pool, provider, 10)).resolves.toBe(0);
      const { rows: [invalid] } = await pool.query("SELECT ai_retry_after FROM balls WHERE seq=6");
      expect(invalid.ai_retry_after).toBeInstanceOf(Date);

      await pool.query("INSERT INTO balls(match_id, seq, data) VALUES ('demo', 7, $1)", [ball]);
      fixtureReply = res => res.writeHead(429, { 'retry-after': '1' }).end();
      await expect(enrichBatch(pool, provider, 10)).rejects.toThrow('HTTP 429');
      const { rows: [paused] } = await pool.query("SELECT ai_retry_after FROM balls WHERE seq=7");
      expect(paused.ai_retry_after).toBeNull();
      await expect(enrichBatch(pool, provider, 10)).rejects.toThrow('temporarily throttled');
      await vi.waitFor(async () => expect(await redis.exists(`ai:groq:${model}:paused`)).toBe(0),
        { timeout: 3000 });

      fixtureReply = undefined;
      await expect(enrichBatch(pool, provider, 10)).resolves.toBe(1);
      const { rows: [completed] } = await pool.query("SELECT commentary_source FROM balls WHERE seq=7");
      expect(completed.commentary_source).toBe('ai');
    } finally {
      fixtureReply = undefined;
    }
  });

  it('keeps ordinary commentary when the innings highlight array is misaligned', async () => {
    const ball = {
      cycle: 5, innings: 1, over: 1, legal: true, runs: 1, batRuns: 1,
      extra: null, wicket: false, striker: 'Aarav More', bowler: 'Arjun Jadhav',
    };
    await pool.query("INSERT INTO balls(match_id, seq, data) VALUES ('demo', 8, $1), ('demo', 9, $2)",
      [{ ...ball, inningsEnded: true }, { ...ball, innings: 2 }]);
    const incompleteHighlights = { json: async () => ({ reactions: [0, 0], highlights: [] }) };
    await expect(enrichBatch(pool, incompleteHighlights, 10)).resolves.toBe(1);
    const { rows } = await pool.query(`
      SELECT seq::int, commentary_source, ai_retry_after IS NOT NULL AS deferred
      FROM balls WHERE seq IN (8, 9) ORDER BY seq
    `);
    expect(rows).toEqual([
      { seq: 8, commentary_source: null, deferred: true },
      { seq: 9, commentary_source: 'ai', deferred: false },
    ]);
  });

  it('gives previously queued work its turn before an older delivery becomes retryable', async () => {
    const ball = {
      cycle: 6, innings: 1, over: 1, legal: true, runs: 1, batRuns: 1,
      extra: null, wicket: false, striker: 'Aarav More', bowler: 'Arjun Jadhav',
    };
    await pool.query(`
      INSERT INTO balls(match_id, seq, data, created_at, ai_retry_after)
      VALUES ('demo', 10, $1, statement_timestamp() - interval '5 seconds', statement_timestamp() - interval '1 second'),
             ('demo', 11, $1, statement_timestamp() - interval '2 seconds', NULL)
    `, [ball]);
    const valid = { json: async () => ({ reactions: [0], highlights: [] }) };
    await expect(enrichBatch(pool, valid, 1)).resolves.toBe(1);
    const readPair = async () => (await pool.query(`
      SELECT seq::int, commentary_source FROM balls WHERE seq IN (10, 11) ORDER BY seq
    `)).rows;
    expect(await readPair()).toEqual([
      { seq: 10, commentary_source: null },
      { seq: 11, commentary_source: 'ai' },
    ]);
    await expect(enrichBatch(pool, valid, 1)).resolves.toBe(1);
    expect(await readPair()).toEqual([
      { seq: 10, commentary_source: 'ai' },
      { seq: 11, commentary_source: 'ai' },
    ]);
  });
  it('waits for demand, then enriches recent balls and delayed innings endings only', async () => {
    await worker?.close();
    fixtureReply = null;
    const demandEnv = {
      AI_PROVIDER: 'groq',
      AI_API_KEY: 'fixture',
      AI_BASE_URL: `http://127.0.0.1:${fixture.address().port}/v1`,
      AI_MODEL: 'demand-' + suffix,
      AI_QUEUE_PREFIX: prefix,
      AI_COMMENTARY_MODE: 'demand',
      AI_BATCH_SIZE: '1',
      AI_BATCH_INTERVAL_MS: '1000',
    };
    const ball = { cycle: 9, innings: 1, over: 1, legal: 1, runs: 4, batRuns: 4, striker: 'Aarav More', bowler: 'Arjun Jadhav' };
    await pool.query(`
      INSERT INTO balls(match_id, seq, data, created_at)
      VALUES ('demo', 100, $1, now() - interval '6 minutes'),
             ('demo', 101, $2, now() - interval '6 minutes'),
             ('demo', 102, $1, now())
    `, [ball, { ...ball, inningsEnded: true }]);
    await pool.query(`
      INSERT INTO balls(match_id,seq,data,commentary,commentary_source,ai_retry_after)
      VALUES ('demo',103,$1,'Prepared','ai',now() - interval '7 minutes')
    `, [{ ...ball, cycle: 10, inningsEnded: true }]);
    const firstBatch = { json: vi.fn(async () => ({ reactions: [0], highlights: [[0, 1, 2]] })) };
    await enrichBatch(pool, firstBatch, 2, 30000, new Date(Date.now() - 300000));
    expect(firstBatch.json.mock.calls[0][1].balls).toHaveLength(1);
    const { rows: [recent] } = await pool.query('SELECT commentary_source FROM balls WHERE seq=102');
    expect(recent.commentary_source).toBe('ai');
    const { rows: [archive] } = await pool.query('SELECT commentary_source FROM balls WHERE seq=101');
    expect(archive.commentary_source).toBeNull();
    await pool.query('UPDATE balls SET commentary=NULL, commentary_source=NULL WHERE seq=102');
    worker = startAI({ pool, redis, env: demandEnv });
    await worker.ready;
    const read = async () => (await pool.query(
      'SELECT seq::int, commentary_source FROM balls WHERE seq BETWEEN 100 AND 102 ORDER BY seq',
    )).rows.map(ball => ball.commentary_source);
    await new Promise(resolve => setTimeout(resolve, 1300));
    expect(await read()).toEqual([null, null, null]);
    await redis.set(commentaryDemandKey(demandEnv), '1', 'EX', 10, 'NX');
    await vi.waitFor(async () => expect(await read()).toEqual([null, 'ai', 'ai']), { timeout: 7000 });
    const { rows } = await pool.query('SELECT highlights FROM innings_summaries WHERE cycle = 9');
    expect(rows[0].highlights).toHaveLength(3);
  }, 12000);


  it('enriches both innings from a fixed cutover without a demand key or historical backfill', async () => {
    await worker?.close();
    worker = null;
    const localPrefix = prefix + ':continuous';
    const cutover = new Date();
    let state = initialState(50);
    let seq = 200;
    await pool.query("INSERT INTO balls(match_id,seq,data,created_at) VALUES ('demo',199,$1,$2)",
      [applyDelivery(state, { batRuns: 1 }), new Date(cutover.getTime() - 10000)]);
    do {
      const ball = applyDelivery(state, { batRuns: state.innings === 1 ? 1 : 0 });
      state = ball.state;
      await pool.query("INSERT INTO balls(match_id,seq,data,created_at) VALUES ('demo',$1,$2,$3)", [seq++, ball, cutover]);
    } while (!state.result);

    const continuous = startAI({ pool, redis, env: {
      AI_PROVIDER: 'groq', AI_API_KEY: 'fixture', AI_MODEL: 'cutover-' + suffix,
      AI_BASE_URL: `http://127.0.0.1:${fixture.address().port}/v1`,
      AI_QUEUE_PREFIX: localPrefix, AI_COMMENTARY_MODE: 'continuous', AI_CONTINUOUS_SINCE: cutover.toISOString(),
      AI_BATCH_SIZE: '25', AI_BATCH_INTERVAL_MS: '1000', AI_TOKENS_PER_MINUTE: '60000',
    } });
    try {
      await continuous.ready;
      expect(await redis.get(commentaryDemandKey({ AI_QUEUE_PREFIX: localPrefix }))).toBeNull();
      await vi.waitFor(async () => {
        const { rows: [result] } = await pool.query(`
          SELECT count(*) FILTER (WHERE commentary_source='ai')::int AS enriched,
            count(*) FILTER (WHERE seq=199 AND commentary IS NULL)::int AS historical
          FROM balls WHERE seq BETWEEN 199 AND $1
        `, [seq - 1]);
        expect(result).toEqual({ enriched: seq - 200, historical: 1 });
        const summaries = await pool.query('SELECT inning FROM innings_summaries WHERE cycle=50 ORDER BY inning');
        expect(summaries.rows.map(item => item.inning)).toEqual([1, 2]);
      }, { timeout: 10000 });
    } finally {
      await continuous.close();
    }
  }, 15000);

  it('shares a persistent hard cost limit across processes and reconciles actual token counts', async () => {
    const env = { AI_BUDGET_SCOPE: 'fixture', AI_BUDGET_RUPEES: '1' };
    const first = createBudget(pool, env);
    const second = createBudget(pool, env);
    const reservations = await Promise.allSettled([
      first.reserve('commentary', 650000),
      second.reserve('tts', 650000),
    ]);
    expect(reservations.map(item => item.status).sort()).toEqual(['fulfilled', 'rejected']);
    const record = reservations.find(item => item.status === 'fulfilled').value;
    // Two acknowledgements for one request may race. Exactly one can adjust the cost and units.
    await Promise.all([record(10, 5, 200000), record(10, 5, 200000)]);
    await second.reserve('moderation', 740000);
    await expect(first.reserve('ask', 61000)).rejects.toThrow('spending limit');
    const { rows: [total] } = await pool.query("SELECT reserved_microrupees::int AS spent FROM ai_usage_budget WHERE scope='fixture'");
    expect(total.spent).toBe(940000);
    const overage = await first.reserve('ask', 10000);
    await overage(10, 5, 63000);
    expect(await second.status()).toBe('exhausted');
    await expect(second.reserve('ask', 1)).rejects.toThrow('spending limit');
    const usage = await second.usage();
    expect(usage).toMatchObject({ status: 'exhausted', estimatedMicrorupees: 1003000 });
    expect(usage.operations).toContainEqual({
      operation: 'moderation', requests: 1, inputUnits: 0, outputUnits: 0,
      estimatedMicrorupees: 740000, unreconciledRequests: 1, unreconciledMicrorupees: 740000,
    });
    expect(usage.operations).toContainEqual(expect.objectContaining({
      inputUnits: 10, outputUnits: 5, estimatedMicrorupees: 200000, unreconciledRequests: 0,
    }));
  });

  it('logs one configured warning across processes and preserves the charge across campaign or rate expiry', async () => {
    const env = { AI_BUDGET_SCOPE: 'expiry-fixture', AI_BUDGET_RUPEES: '1000', AI_BUDGET_WARNING_RUPEES: '500' };
    const first = createBudget(pool, env);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const record = await first.reserve('ask', 100000000);
      await record(10, 5, 600000000);
      const restart = createBudget(pool, env);
      const refunded = await restart.reserve('commentary', 100000000);
      await refunded(10, 5, 0);
      expect(warn.mock.calls.flat().filter(message => message.includes('configured INR 500'))).toHaveLength(1);
      expect(await restart.usage()).toMatchObject({
        estimatedMicrorupees: 600000000, warningMicrorupees: 500000000, warnedAt: expect.any(Date),
      });

      const cutoff = '2020-01-31T23:59:00+05:30';
      const expired = createBudget(pool, { ...env, AI_BUDGET_EXPIRES_AT: cutoff });
      await expect(expired.reserve('ask', 1)).rejects.toThrow('window expired');
      expect(await expired.usage()).toMatchObject({ expired: true, estimatedMicrorupees: 600000000 });
      const ratesExpired = createBudget(pool, { ...env, AI_BUDGET_RATES_VALID_UNTIL: cutoff });
      await expect(ratesExpired.reserve('ask', 1)).rejects.toThrow('rates require verification');
      expect(await ratesExpired.status()).toBe('rates_expired');
      expect(await ratesExpired.usage()).toMatchObject({
        ratesExpired: true, ratesValidUntil: '2020-01-31T18:29:00.000Z', expired: false,
        status: 'rates_expired', estimatedMicrorupees: 600000000,
      });
      const malformed = createBudget(pool, { ...env, AI_BUDGET_RATES_VALID_UNTIL: '2027-01-01T00:00:00' });
      expect(await malformed.status()).toBe('unavailable');
      await expect(malformed.reserve('ask', 1)).rejects.toThrow('configuration is invalid');
    } finally {
      warn.mockRestore();
    }
  });

  it('keeps full holds when text metering is missing or speech fails and reconciles successful speech', async () => {
    const env = {
      SARVAM_API_KEY: 'fixture', SARVAM_VOICE_ENABLED: 'true',
      AI_BUDGET_SCOPE: 'provider-outcomes', AI_BUDGET_RUPEES: '1',
      AI_BUDGET_TEXT_INPUT_PER_MILLION: '10', AI_BUDGET_TEXT_OUTPUT_PER_MILLION: '25',
      AI_BUDGET_TTS_PER_THOUSAND: '3',
    };
    const budget = createBudget(pool, env);
    const fixtureRedis = { get: vi.fn().mockResolvedValue(null), eval: vi.fn().mockResolvedValueOnce(0).mockResolvedValue(1),
      set: vi.fn().mockResolvedValue('OK') };
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"allowed":true}' } }] }))
      .mockRejectedValueOnce(new Error('network failure'))
      .mockResolvedValueOnce(Response.json({ audios: [Buffer.from('fixture MP3 response').toString('base64')] }));
    const provider = createProvider({ redis: fixtureRedis, env, request, budget });
    const voice = createVoice({ redis: fixtureRedis, env, request, budget });
    await expect(provider.json('Return JSON.', {})).resolves.toEqual({ allowed: true });
    await expect(voice.speak('Four runs.')).rejects.toThrow('network failure');
    expect(await voice.speak('Wide ball.')).toEqual(expect.any(String));
    const { operations } = await budget.usage();
    expect(operations).toContainEqual(expect.objectContaining({
      operation: 'ask', requests: 1, unreconciledRequests: 1, unreconciledMicrorupees: expect.any(Number),
    }));
    expect(operations).toContainEqual({
      operation: 'tts', requests: 2, inputUnits: 10, outputUnits: 0,
      estimatedMicrorupees: 60000, unreconciledRequests: 1, unreconciledMicrorupees: 30000,
    });
  });


  it('serves concurrent delivery audio callers from one shared provider response', async () => {
    const clip = Buffer.from('fixture MP3 response').toString('base64');
    const request = vi.fn().mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 150));
      return Response.json({ audios: [clip] });
    });
    const voiceEnv = { SARVAM_API_KEY: 'fixture', SARVAM_VOICE_ENABLED: 'true' };
    const first = createVoice({ redis, env: voiceEnv, request });
    const peer = createVoice({ redis, env: voiceEnv, request });
    const key = [suffix, 1];
    const result = await Promise.all([first.speak('Four runs.', key), peer.speak('Four runs.', key)]);
    expect(result).toEqual([clip, clip]);
    expect(await peer.speak('Four runs.', key)).toBe(clip);
    expect(request).toHaveBeenCalledTimes(1);
  });

});

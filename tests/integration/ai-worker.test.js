import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { Queue } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startAI } from '../../apps/worker/index.js';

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
  let worker;

  beforeAll(async () => {
    maintenance = new Pool({ connectionString: database });
    await maintenance.query(`CREATE SCHEMA "${schema}"`);
    pool = new Pool({ connectionString: database, options: `-c search_path=${schema}` });
    for (const filename of ['001_core.sql', '002_ai.sql']) {
      const sql = await readFile(new URL(`../../database/migrations/${filename}`, import.meta.url), 'utf8');
      await pool.query(sql);
    }
    redis = new Redis(redisURL, { maxRetriesPerRequest: 2 });
    fixture = createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(JSON.parse(body).messages[1].content);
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
});

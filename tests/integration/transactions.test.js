import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../apps/api/app.js';
import { mountRoutes } from '../../apps/api/routes.js';
import { applyDelivery, initialState } from '../../apps/api/cricket.js';
import { createAdvanceBuffer } from '../../apps/worker/advance.js';
import { enrichBatch } from '../../apps/worker/index.js';
import { createDelivery, readBalls } from '../../apps/api/store.js';

const database = process.env.QA_TRANSACTION_DATABASE_URL;

describe.runIf(Boolean(database))('persistent cricket transaction boundaries', () => {
  let schema;
  let owner;
  let pool;

  beforeEach(async () => {
    schema = 'qa_tx_' + randomUUID().replaceAll('-', '');
    owner = new Pool({ connectionString: database });
    await owner.query(`CREATE SCHEMA "${schema}"`);
    pool = new Pool({ connectionString: database, options: '-c search_path=' + schema });
    const directory = new URL('../../database/migrations/', import.meta.url);
    for (const filename of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
      await pool.query(await readFile(new URL(filename, directory), 'utf8'));
    }
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    try {
      await pool?.end();
      await owner?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await owner?.end();
    }
  });

  it('allows one scheduled writer per cadence and serializes competing forced deliveries', async () => {
    const secondWriter = new Pool({ connectionString: database, options: '-c search_path=' + schema });
    try {
      const scheduled = await Promise.all([createDelivery(pool, 'demo'), createDelivery(secondWriter, 'demo')]);
      expect(scheduled.filter(Boolean).map(ball => ball.seq)).toEqual([1]);
      const forced = await Promise.all(Array.from({ length: 6 }, (_, index) =>
        createDelivery(index % 2 ? secondWriter : pool, 'demo', { force: true }),
      ));
      expect(forced.map(ball => ball.seq).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7]);
      const persisted = await readBalls(secondWriter, 'demo', 0);
      expect(persisted.map(ball => ball.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      const { rows } = await pool.query("SELECT (event->>'seq')::int AS seq FROM outbox WHERE event->>'type'='ball' ORDER BY id");
      expect(rows.map(event => event.seq)).toEqual(persisted.map(ball => ball.seq));
      const { rows: [head] } = await pool.query("SELECT last_seq::int, state FROM matches WHERE id='demo'");
      expect(head).toEqual({ last_seq: 7, state: persisted.at(-1).state });
    } finally {
      await secondWriter.end();
    }
  });

  it('rolls back an illegal chase opener, then settles, voids and starts the next cycle exactly once', async () => {
    let state = initialState();
    for (let i = 0; i < 30; i++) state = applyDelivery(state, { batRuns: 0 }).state;
    await pool.query("UPDATE matches SET state=$1, last_seq=30 WHERE id='demo'", [state]);
    const { rows: [fan] } = await pool.query("INSERT INTO users(email,name,password_hash) VALUES ('fixture@example.test','Fan','unused') RETURNING id");
    await pool.query(`
      INSERT INTO predictions(match_id,user_id,cycle,innings,over,bucket)
      VALUES ('demo',$1,1,2,1,'0-5'), ('demo',$1,1,2,2,'6-10'), ('demo',$1,2,1,1,'11+')
    `, [fan.id]);
    await pool.query("ALTER TABLE outbox ADD CONSTRAINT injected_outbox_failure CHECK (event->>'type' <> 'ball')");
    vi.spyOn(Math, 'random').mockReturnValue(0.01);

    await expect(createDelivery(pool, 'demo', { force: true })).rejects.toMatchObject({ code: '23514' });
    const { rows: [before] } = await pool.query(`
      SELECT last_seq::int, state, (SELECT count(*)::int FROM balls) AS balls,
        (SELECT count(*)::int FROM outbox) AS events,
        (SELECT count(*)::int FROM predictions WHERE locked_seq IS NOT NULL OR settled_seq IS NOT NULL
          OR voided_seq IS NOT NULL) AS changed
      FROM matches WHERE id='demo'
    `);
    expect(before).toEqual({ last_seq: 30, state, balls: 0, events: 0, changed: 0 });

    await pool.query('ALTER TABLE outbox DROP CONSTRAINT injected_outbox_failure');
    const winner = await createDelivery(pool, 'demo', { force: true });
    expect(winner).toMatchObject({ seq: 31, legal: false, extra: 'wide', inningsEnded: true, settledRuns: 1 });
    expect(winner.state.result).toMatch(/won by 10 wickets/);
    const next = await createDelivery(pool, 'demo', { force: true });
    expect(next).toMatchObject({ seq: 32, cycle: 2, innings: 1, over: 1 });
    const { rows } = await pool.query(`
      SELECT locked_seq::int, settled_seq::int, voided_seq::int, actual_runs, points FROM predictions ORDER BY id
    `);
    expect(rows).toEqual([
      { locked_seq: 31, settled_seq: 31, voided_seq: null, actual_runs: 1, points: 10 },
      { locked_seq: null, settled_seq: null, voided_seq: 31, actual_runs: null, points: null },
      { locked_seq: 32, settled_seq: null, voided_seq: null, actual_runs: null, points: null },
    ]);
    const { rows: events } = await pool.query("SELECT event->>'type' AS type, (event->>'seq')::int AS seq FROM outbox ORDER BY id");
    expect(events).toEqual([{ type: 'leaderboard', seq: 31 }, { type: 'ball', seq: 31 }, { type: 'ball', seq: 32 }]);
  });

  it('does not prepare commentary before the configured cutover', async () => {
    const provider = { json: vi.fn(async () => ({ reactions: Array(12).fill(1) })) };
    const advance = createAdvanceBuffer(provider, '2026-12-27T05:00:00Z');
    const state = initialState();
    await advance.committed({ seq: 1, state, createdAt: '2026-12-27T04:59:59Z' });
    expect(provider.json).not.toHaveBeenCalled();
    expect(advance.next(2)).toBeNull();
    await advance.committed({ seq: 2, state, createdAt: '2026-12-27T05:00:00Z' });
    expect(provider.json).toHaveBeenCalledTimes(1);
    expect(advance.next(3)).toBeTruthy();
  });

  it('prepares twelve deliveries privately and publishes commentary with each committed score', async () => {
    const provider = { json: vi.fn(async () => ({ reactions: Array(12).fill(1) })) };
    const advance = createAdvanceBuffer(provider);
    const first = await createDelivery(pool, 'demo', { force: true });
    await advance.committed(first);
    expect(provider.json.mock.calls[0][1].balls).toHaveLength(12);
    expect(await readBalls(pool, 'demo', 0)).toHaveLength(1);
    const { rows: [before] } = await pool.query('SELECT count(*)::int AS count FROM outbox');
    expect(before.count).toBe(1);
    for (let i = 0; i < 12; i++) {
      const ball = await createDelivery(pool, 'demo', { force: true, advance });
      expect(ball.commentarySource).toBe('ai');
      expect(ball.commentary).toContain(ball.striker);
      expect(ball.commentary).toContain(ball.bowler);
      await advance.committed(ball);
    }
    expect(provider.json).toHaveBeenCalledTimes(2);
    const replay = await readBalls(pool, 'demo', 1);
    expect(replay).toHaveLength(12);
    expect(replay.every(ball => ball.commentarySource === 'ai')).toBe(true);
    const forced = await createDelivery(pool, 'demo', { force: true });
    const after = await createDelivery(pool, 'demo', { force: true, advance });
    expect(after.seq).toBe(forced.seq + 1);
    expect(after.commentarySource).toBe('verified');
  });

  it('keeps prepared commentary on an innings ending and recovers its summary once', async () => {
    let state = initialState();
    for (let i = 0; i < 29; i++) state = applyDelivery(state, { batRuns: 1 }).state;
    await pool.query("UPDATE matches SET state=$1,last_seq=29 WHERE id='demo'", [state]);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const advance = createAdvanceBuffer({ json: async () => ({ reactions: Array(12).fill(0) }) });
    await advance.committed({ seq: 29, state });
    const end = await createDelivery(pool, 'demo', { force: true, advance });
    expect(end).toMatchObject({ inningsEnded: true, commentarySource: 'ai' });
    const provider = { json: vi.fn(async () => ({ reactions: [], highlights: [[0, 1, 2]] })) };
    await enrichBatch(pool, provider, 12, 30000, new Date(Date.now() - 300000));
    await enrichBatch(pool, provider, 12);
    expect(provider.json).toHaveBeenCalledTimes(1);
    expect(provider.json.mock.calls[0][1].balls).toEqual([]);
    const { rows } = await pool.query("SELECT event->>'type' AS type FROM outbox ORDER BY id");
    expect(rows.map(row => row.type)).toEqual(['ball', 'summary']);
    expect((await readBalls(pool, 'demo', 29))[0].commentary).toBe(end.commentary);
  });

  it('does not wait for the provider to commit a score', async () => {
    let complete;
    const response = new Promise(resolve => { complete = resolve; });
    const advance = createAdvanceBuffer({ json: () => response });
    const first = await createDelivery(pool, 'demo', { force: true });
    const preparing = advance.committed(first);
    const next = await createDelivery(pool, 'demo', { force: true, advance });
    expect(next.commentarySource).toBe('verified');
    await advance.committed(next);
    complete({ reactions: Array(12).fill(1) });
    await preparing;
    const third = await createDelivery(pool, 'demo', { force: true, advance });
    expect(third.commentarySource).toBe('ai');
  });

  it('falls back to scorebook text when advance commentary is invalid or unavailable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const json of [async () => ({ reactions: Array(11).fill(1) }), async () => { throw new Error('offline'); }]) {
      const advance = createAdvanceBuffer({ json });
      const first = await createDelivery(pool, 'demo', { force: true });
      await advance.committed(first);
      const next = await createDelivery(pool, 'demo', { force: true, advance });
      expect(next.commentarySource).toBe('verified');
      expect(next.seq).toBe(first.seq + 1);
    }
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('pages historical cycles and distinguishes full overs, partial innings endings and repeated ball numbers', async () => {
    let state = initialState();
    const rows = [];
    const add = (outcome, legacy = false) => {
      const data = applyDelivery(state, outcome);
      state = data.state;
      if (legacy) delete data.ballInOver;
      const seq = rows.length + 1;
      rows.push({ seq, data, created_at: new Date(Date.UTC(2026, 11, 27, 9, 0, seq)).toISOString() });
    };
    add({ extra: 'wide', extraRuns: 1 }, true);
    add({ batRuns: 0 }, true);
    for (let i = 1; i < 30; i++) add({ batRuns: 0 });
    add({ extra: 'no-ball', extraRuns: 2 });
    add({ batRuns: 4 });
    await pool.query(`
      INSERT INTO balls(match_id,seq,data,created_at)
      SELECT 'demo', seq, data, created_at
      FROM jsonb_to_recordset($1::jsonb) AS delivery(seq bigint,data jsonb,created_at timestamptz)
    `, [JSON.stringify(rows)]);

    const app = createApp();
    mountRoutes(app, { pool, redis: {}, env: {} });
    const api = request(app);
    const path = '/api/matches/demo/history';
    const newest = await api.get(path).query({ limit: 1 }).expect(200);
    expect(newest.body).toMatchObject({
      cycles: [{ cycle: 2, status: 'in_progress', startedAt: rows[32].created_at, endedAt: null, firstSeq: 33, lastSeq: 33 }],
      nextBefore: 2,
    });
    const older = await api.get(path).query({ before: newest.body.nextBefore, limit: 1 }).expect(200);
    expect(older.body).toMatchObject({
      cycles: [{
        cycle: 1, status: 'completed', startedAt: rows[0].created_at, endedAt: rows[31].created_at,
        firstSeq: 1, lastSeq: 32, result: 'Royal Challengers Bengaluru won by 10 wickets', oversLimit: 5,
        teams: [{ name: 'Mumbai Indians', short: 'MI' }, { name: 'Royal Challengers Bengaluru', short: 'RCB' }],
      }],
      nextBefore: null,
    });
    await api.get(path).query({ before: 1 }).expect(200, { cycles: [], nextBefore: null });
    const detail = await api.get(path + '/1').expect(200);
    expect(detail.body.match).toEqual(older.body.cycles[0]);
    expect(detail.body.matchInfo).toMatchObject({ simulated: true, oversPerInnings: 5 });
    expect(detail.body.matchInfo.teams[0].players).toHaveLength(11);
    expect(detail.body.matchInfo).not.toHaveProperty('venue');
    expect(detail.body.matchInfo).not.toHaveProperty('toss');
    expect(detail.body.innings[0].overs[0]).toEqual({
      over: 1, firstSeq: 1, lastSeq: 7, deliveryCount: 7, overEnded: true, inningsEnded: false,
    });
    expect(detail.body.innings[1].overs[0]).toEqual({
      over: 1, firstSeq: 32, lastSeq: 32, deliveryCount: 1, overEnded: false, inningsEnded: true,
    });

    const over = path + '/1/innings/1/overs/1';
    const deliveries = await api.get(over).query({ limit: 2 }).expect(200);
    expect(deliveries.body).toMatchObject({
      deliveries: [
        { seq: 1, ballInOver: 1, legal: false, extra: 'wide', label: 'Wd' },
        { seq: 2, ballInOver: 1, legal: true, extra: null },
      ],
      nextAfter: 2,
    });
    const remaining = await api.get(over).query({ after: 2 }).expect(200);
    expect(remaining.body.deliveries.map(ball => ball.seq)).toEqual([3, 4, 5, 6, 7]);
    expect(remaining.body.nextAfter).toBeNull();
    await api.get(over).query({ after: 7 }).expect(200, { deliveries: [], nextAfter: null });
    await api.get(path + '/1/innings/2/overs/2').expect(404);
    await api.get(path + '/99').expect(404);
    const snapshot = await api.get('/api/matches/demo/snapshot').query({ seq: 32 }).expect(200);
    expect(snapshot.body.ball).toMatchObject({ seq: 32, extra: 'no-ball', inningsEnded: true });
  });

});

import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyDelivery, initialState } from '../../apps/api/cricket.js';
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
});

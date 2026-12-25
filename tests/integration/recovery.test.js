import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createConnection, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import Redis from 'ioredis';
import { expect, it } from 'vitest';
import { readBalls, readMatch, subscribe } from '../load/client.js';
import { startProviderFixture } from './provider-fixture.js';

const database = process.env.QA_RECOVERY_DATABASE_URL;
const redis = process.env.QA_RECOVERY_REDIS_URL;

async function closeServer(server) {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

async function tcpGate(connectionString, defaultPort) {
  const target = new URL(connectionString);
  const sockets = new Set();
  let available = true;
  const server = createServer((incoming) => {
    incoming.on('error', () => {});
    if (!available) {
      incoming.destroy();
      return;
    }

    const outgoing = createConnection({
      host: target.hostname,
      port: Number(target.port || defaultPort),
    });
    sockets.add(incoming);
    sockets.add(outgoing);
    outgoing.on('error', () => incoming.destroy());
    outgoing.on('close', () => {
      sockets.delete(outgoing);
      incoming.destroy();
    });
    incoming.on('close', () => {
      sockets.delete(incoming);
      outgoing.destroy();
    });
    incoming.pipe(outgoing);
    outgoing.pipe(incoming);
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const proxied = new URL(target);
  proxied.hostname = '127.0.0.1';
  proxied.port = server.address().port;

  function setAvailable(value) {
    available = value;
    if (!value) sockets.forEach((socket) => socket.destroy());
  }

  return {
    url: proxied.toString(),
    setAvailable,
    async close() {
      setAvailable(false);
      await closeServer(server);
    },
  };
}

async function ephemeralPort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await closeServer(server);
  return port;
}

function start(script, env) {
  const child = spawn(process.execPath, [script], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = once(child, 'exit');
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-3000);
  });
  exited.catch(() => {});

  return {
    child,
    diagnostics: () => ({ script, code: child.exitCode, signal: child.signalCode, stderr }),
    async complete() {
      const [code] = await exited;
      if (code !== 0) throw new Error(`${script} exited with status ${code}: ${stderr}`);
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      child.kill();
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000).unref();
      try {
        await exited;
      } finally {
        clearTimeout(kill);
      }
    },
  };
}

async function eventually(check, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error('The service did not recover within the allotted time', { cause: lastError });
}

it.skipIf(!database || !redis)('recovers Redis fan-out, PostgreSQL and worker processing', async () => {
  const schemaName = `qa_${randomBytes(8).toString('hex')}`;
  const target = new URL(database);
  target.searchParams.set('options', `-c search_path=${schemaName}`);
  const owner = new Pool({ connectionString: database, connectionTimeoutMillis: 5000 });
  const processes = [];
  const cleanup = [];
  let schemaCreated = false;
  let phase = 'fixture setup';
  try {
    await owner.query(`CREATE SCHEMA "${schemaName}"`);
    schemaCreated = true;
    const pgGate = await tcpGate(target, 5432);
    cleanup.push(pgGate.close);
    const redisGate = await tcpGate(redis, 6379);
    cleanup.push(redisGate.close);
    const provider = await startProviderFixture();
    cleanup.push(provider.close);
    const port = await ephemeralPort();
    const origin = `http://127.0.0.1:${port}`;
    const env = {
      ...process.env,
      NODE_ENV: 'test',
      DATABASE_URL: pgGate.url,
      REDIS_URL: redisGate.url,
      PORT: String(port),
      JWT_SECRET: randomBytes(32).toString('hex'),
      PUBLIC_ORIGIN: origin,
      AI_PROVIDER: '',
      AI_API_KEY: '',
      GROQ_API_KEY: '',
      GEMINI_API_KEY: '',
      SARVAM_API_KEY: '',
      AI_BASE_URL: '',
      AI_COMMENTARY_MODE: 'continuous',
      AI_QUEUE_PREFIX: schemaName,
    };

    await start('database/migrate.js', env).complete();
    const api = start('apps/api/server.js', env);
    const worker = start('apps/worker/server.js', env);
    processes.push(api, worker);

    phase = 'baseline delivery';
    const initial = await eventually(async () => {
      const match = await readMatch(origin);
      return match.lastSeq >= 1 && match.lastSeq;
    });
    const feed = subscribe(origin, initial);
    cleanup.push(feed.close);
    await feed.ready;

    phase = 'Redis connectivity loss';
    redisGate.setAvailable(false);
    try {
      await feed.waitForSeq(initial + 2, 15000);
      const persisted = await readBalls(origin, initial);
      expect(feed.frames.map(({ frame }) => frame.seq).slice(0, 2)).toEqual(
        persisted.map(({ seq }) => seq).slice(0, 2),
      );
    } finally {
      redisGate.setAvailable(true);
    }

    // PostgreSQL remains reachable to the test so it can observe the authoritative
    // watermark while both application processes have lost their database access.
    phase = 'PostgreSQL connectivity loss';
    pgGate.setAvailable(false);
    let persistedWhileDown;
    try {
      await sleep(500);
      const readWatermark = async () => {
        const { rows } = await owner.query(`SELECT last_seq FROM "${schemaName}".matches WHERE id = 'demo'`);
        return Number(rows[0].last_seq);
      };
      persistedWhileDown = await readWatermark();
      await sleep(3400);
      expect(await readWatermark()).toBe(persistedWhileDown);
    } finally {
      pgGate.setAvailable(true);
    }

    phase = 'PostgreSQL reconnect';
    await feed.waitForSeq(persistedWhileDown + 1, 15000);
    const recovered = feed.frames.at(-1).frame.seq;
    expect(feed.frames.map(({ frame }) => frame.seq)).toEqual(
      Array.from({ length: recovered - initial }, (_, index) => initial + index + 1),
    );
    expect(api.child.exitCode).toBeNull();
    expect(worker.child.exitCode).toBeNull();

    phase = 'worker shutdown';
    await worker.stop();
    const stored = await readMatch(origin);
    await sleep(3400);
    expect((await readMatch(origin)).lastSeq).toBe(stored.lastSeq);
    phase = 'worker restart';
    const restartedWorker = start('apps/worker/server.js', {
      ...env,
      AI_PROVIDER: 'groq',
      AI_MODEL: 'recovery-' + schemaName,
      AI_API_KEY: 'qa-test-fixture',
      AI_BASE_URL: provider.baseUrl,
      AI_BATCH_SIZE: '10',
      AI_BATCH_INTERVAL_MS: '1500',
    });
    processes.push(restartedWorker);
    await feed.waitForSeq(stored.lastSeq + 1, 15000);
    phase = 'persisted AI backlog recovery';
    const enriched = await eventually(async () => {
      const [ball] = await readBalls(origin, stored.lastSeq - 1);
      return ball?.commentarySource === 'ai' && ball;
    }, 24000);
    expect(enriched.seq).toBe(stored.lastSeq);
    expect(enriched.commentary).toEqual(expect.any(String));
    expect(provider.requests.length).toBeGreaterThan(0);
  } catch (error) {
    const diagnostics = processes.map((process) => process.diagnostics());
    throw new Error(`Recovery failed during ${phase}: ${JSON.stringify(diagnostics)}`, { cause: error });
  } finally {
    await Promise.allSettled(processes.reverse().map((process) => process.stop()));
    await Promise.allSettled(cleanup.reverse().map((dispose) => dispose()));
    const cache = new Redis(redis, { maxRetriesPerRequest: 1, connectTimeout: 2000 });
    try {
      let cursor = '0';
      do {
        const [next, keys] = await cache.scan(cursor, 'MATCH', schemaName + ':*', 'COUNT', 100);
        cursor = next;
        if (keys.length) await cache.del(...keys);
      } while (cursor !== '0');
    } finally {
      cache.disconnect();
      try {
        if (schemaCreated) await owner.query(`DROP SCHEMA "${schemaName}" CASCADE`);
      } finally {
        await owner.end();
      }
    }
  }
}, 100000);

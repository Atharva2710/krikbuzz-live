import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { createDelivery, readBalls } from '../../apps/api/store.js';
import { deliveryFact } from '../../apps/worker/facts.js';
import { createProvider } from '../../apps/worker/provider.js';
import { enrichBatch, selectCommentary } from '../../apps/worker/index.js';

assert.equal(process.env.SARVAM_BENCHMARK, '1', 'Explicitly enable the metered benchmark.');
assert(process.env.SARVAM_API_KEY?.trim(), 'Configure SARVAM_API_KEY privately.');
const database = new URL(process.env.QA_TRANSACTION_DATABASE_URL);
assert(['postgres:', 'postgresql:'].includes(database.protocol) && !database.search && !database.hash,
  'Use a PostgreSQL URI without options.');
assert(['localhost', '127.0.0.1', '[::1]'].includes(database.hostname), 'Use an isolated local test database.');
const connection = {
  host: database.hostname.replace(/^\[|\]$/g, ''),
  port: Number(database.port || 5432),
  database: decodeURIComponent(database.pathname.slice(1)),
  user: decodeURIComponent(database.username),
  password: decodeURIComponent(database.password),
  ssl: false,
  connectionTimeoutMillis: 3000,
};
assert(connection.database && connection.user, 'Specify the disposable database and its user.');
const root = new URL('../../', import.meta.url);
const schema = 'benchmark_' + randomUUID().replaceAll('-', '');
const owner = new pg.Pool(connection);
const pool = new pg.Pool({ ...connection, options: '-c search_path=' + schema });
const requests = [];
let attempts = 0;
const cache = new Map();
const redis = { get: async key => cache.get(key) ?? null, set: async (key, value) => cache.set(key, value), eval: async () => 0 };
const provider = createProvider({
  redis, env: { AI_PROVIDER: 'sarvam', SARVAM_API_KEY: process.env.SARVAM_API_KEY },
  async request(url, options) {
    assert.equal(url, 'https://api.sarvam.ai/v2/chat/completions');
    const body = JSON.parse(options.body);
    assert(body.model === 'sarvam-105b-conversations' && body.max_tokens <= 1120 && attempts < 3);
    assert(Buffer.byteLength(options.body) < 16000);
    attempts++;
    const batch = JSON.parse(body.messages[1].content);
    const start = performance.now();
    const response = await fetch(url, options);
    const result = await response.clone().json();
    const stats = { deliveries: batch.balls.length, endings: batch.innings.length, ms: Math.round(performance.now() - start), http: response.status };
    if (!response.ok || !Number.isSafeInteger(result?.usage?.prompt_tokens) || !Number.isSafeInteger(result?.usage?.completion_tokens)) {
      console.log(JSON.stringify(stats));
      throw new Error('Benchmark halted after provider or usage error');
    }
    const choice = result.choices?.[0];
    let shape;
    try {
      const value = JSON.parse(choice?.message?.content ?? '');
      shape = { reactionCount: value.reactions?.length, invalidReactions: value.reactions?.filter(i => ![0,1,2].includes(i)).length, highlightLengths: value.highlights?.map(items => new Set(items).size) };
    } catch {
      shape = null;
    }
    requests.push({ ...stats, finish: choice?.finish_reason, shape, input: result.usage.prompt_tokens, output: result.usage.completion_tokens });
    console.log(JSON.stringify(requests.at(-1)));
    return response;
  },
});

try {
  await owner.query(`CREATE SCHEMA "${schema}"`);
  const dir = new URL('database/migrations/', root);
  for (const name of (await readdir(dir)).filter(file => file.endsWith('.sql')).sort()) {
    await pool.query(await readFile(new URL(name, dir), 'utf8'));
  }
  let seed = 72631;
  const random = Math.random;
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  try {
    for (let i = 0; i < 100; i++) await createDelivery(pool, 'demo', { force: true });
  } finally {
    Math.random = random;
  }
  for (const desired of [40, 40, 20]) assert.equal(await enrichBatch(pool, provider, 40), desired);
  const balls = await readBalls(pool, 'demo', 0);
  const enriched = balls.filter(ball => ball.commentarySource === 'ai');
  const accurate = enriched.filter(ball => [0, 1, 2].some(choice => selectCommentary(ball, choice) === ball.commentary));
  const prefixes = new Set(enriched.map(ball => ball.commentary.split(deliveryFact(ball), 1)[0].trim()));
  const { rows: summaries } = await pool.query('SELECT highlights,source,end_seq FROM innings_summaries ORDER BY end_seq');
  assert.equal(enriched.length, 100);
  assert.equal(accurate.length, 100);
  assert.equal(summaries.length, balls.filter(ball => ball.inningsEnded).length);
  assert(summaries.every(item => item.source === 'ai' && item.highlights.length === 3 && new Set(item.highlights.map(h => JSON.stringify(h))).size === 3));
  const noDuplicate = await enrichBatch(pool, provider, 40);
  assert.equal(noDuplicate, 0);
  const estimatedINR = requests.reduce((sum, row) => sum + row.input * 10 + row.output * 25, 0) / 1e6;
  console.log(JSON.stringify({
    estimatedINR, attempts, deliveryCount: balls.length, accurateCount: accurate.length, distinctReactions: prefixes.size,
    inningsSummaries: summaries.length, noDuplicate,
    inputTokens: requests.reduce((n, r) => n + r.input, 0), outputTokens: requests.reduce((n, r) => n + r.output, 0),
  }));
} catch (error) {
  console.log(JSON.stringify({ benchmarkFailed: true, attempts, kind: error.name, cause: error.code ?? null }));
  process.exitCode = 1;
} finally {
  await pool.end();
  try { await owner.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
  finally { await owner.end(); }
}

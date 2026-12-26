import { setTimeout as sleep } from 'node:timers/promises';
import { analyzeFrames, readBalls, readMatch, subscribe } from './client.js';

function integerEnv(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseUrl(value, name) {
  if (!value) throw new Error(`Set ${name} to the API origin.`);
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be an HTTP(S) origin with no credentials.`);
  }
  return url.origin;
}

function percentiles(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const at = (percentile) => sorted[Math.ceil(percentile * sorted.length) - 1] ?? null;
  return {
    samples: values.length,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    max: sorted.at(-1) ?? null,
    above1000: values.filter((value) => value > 1000).length,
    negative: values.filter((value) => value < 0).length,
  };
}

async function run() {
  const publicRun = process.env.QA_PUBLIC_ONLY === '1';
  const origins = [parseUrl(process.env.QA_URL, 'QA_URL')];
  if (publicRun) {
    if (process.env.QA_URL_2) throw new Error('Omit QA_URL_2 for the public proxy run.');
  } else {
    const second = parseUrl(process.env.QA_URL_2, 'QA_URL_2');
    if (second === origins[0]) throw new Error('Provide origins for two different API instances.');
    origins.push(second);
  }
  const clientCount = integerEnv('QA_CLIENTS', 50, 2, 500);
  const durationMs = integerEnv('QA_DURATION_MS', 30000, 10000, 300000);
  const expectRealtime = process.env.QA_REQUIRE_UNDER_SECOND === '1';
  const heads = await Promise.all(origins.map(readMatch));
  const since = Math.min(...heads.map(match => match.lastSeq));
  const connections = [];

  try {
    for (let index = 0; index < clientCount; index += 1) {
      const group = index % origins.length;
      connections.push({ group, ...subscribe(origins[group], since) });
    }
    await Promise.all(connections.map(({ ready }) => ready));
    const allConnectedAt = new Date().toISOString();
    await sleep(durationMs);

    const authoritative = await readBalls(origins[0], since);
    const through = authoritative.at(-1)?.seq ?? since;
    const queue = await Promise.allSettled(
      connections.map(({ waitForSeq }) => waitForSeq(through, 2000)),
    );
    const possibleDuplicatesGraceMs = 500;
    await sleep(possibleDuplicatesGraceMs);

    const expected = authoritative.map(({ seq }) => seq);
    const referenceSequenceViolations = expected.filter((seq, index) => seq !== since + index + 1).length;
    const stats = origins.map((origin, group) => {
      const clients = connections.filter((connection) => connection.group === group);
      const wireErrors = clients.flatMap(({ errors }) => errors);
      const analyses = clients.map(({ frames }) => analyzeFrames(frames, since, through));
      return {
        origin,
        clients: clients.length,
        missingDeliveries: analyses.reduce((sum, { observed }) => (
          sum + expected.filter((seq) => !observed.has(seq)).length
        ), 0),
        duplicateDeliveries: analyses.reduce((sum, result) => sum + result.duplicates, 0),
        sequenceViolations: analyses.reduce((sum, result) => sum + result.sequenceViolations, 0),
        socketErrors: wireErrors.length,
        socketErrorExamples: [...new Set(wireErrors)].slice(0, 5),
        latencyMs: percentiles(analyses.flatMap(({ latencies }) => latencies)),
      };
    });
    const incompleteClients = queue.filter(({ status }) => status === 'rejected').length;

    console.log(JSON.stringify({
      allConnectedAt,
      mode: publicRun ? 'public-proxy' : 'direct-replicas',
      durationMs,
      clientCount,
      since,
      through,
      persistedDeliveries: expected.length,
      referenceSequenceViolations,
      incompleteClients,
      measurement: 'Receipt time minus persisted createdAt. This includes initial replay and requires synchronized clocks.',
      instances: stats,
    }, null, 2));

    const badConnections = stats.some((instance) => (
      instance.missingDeliveries || instance.duplicateDeliveries || instance.sequenceViolations ||
      instance.socketErrors || instance.latencyMs.samples !== instance.clients * expected.length ||
      instance.latencyMs.negative || (expectRealtime && instance.latencyMs.above1000)
    ));
    if (expected.length === 0 || referenceSequenceViolations || incompleteClients || badConnections) {
      process.exitCode = 1;
    }
  } finally {
    connections.forEach(({ close }) => close());
  }
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

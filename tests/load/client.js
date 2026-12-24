import { EventEmitter, once } from 'node:events';
import WebSocket from 'ws';

const matchId = 'demo';

export function endpoint(baseUrl, path) {
  return new URL(path, baseUrl);
}

export async function readMatch(baseUrl) {
  const response = await fetch(endpoint(baseUrl, '/api/matches'), {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`GET /api/matches returned ${response.status}`);
  const { matches } = await response.json();
  const match = matches.find(({ id }) => id === matchId);
  if (!match) throw new Error('The demo match is missing');
  return match;
}

export async function readBalls(baseUrl, since) {
  const url = endpoint(baseUrl, `/api/matches/${matchId}/balls`);
  url.searchParams.set('since', String(since));
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`GET ${url.pathname} returned ${response.status}`);
  const { balls } = await response.json();
  if (!Array.isArray(balls)) throw new Error('The replay response is missing its balls array');
  return balls;
}

export function subscribe(baseUrl, since, eventTypes = []) {
  const url = endpoint(baseUrl, '/ws');
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('matchId', matchId);
  url.searchParams.set('since', String(since));

  const socket = new WebSocket(url, { handshakeTimeout: 8000 });
  const frames = [];
  const events = [];
  const errors = [];
  const changes = new EventEmitter();
  const handshake = AbortSignal.timeout(8500);
  const ready = once(socket, 'open', { signal: handshake });
  // A caller may check the connection after another concurrent connection rejects.
  ready.catch(() => {});

  socket.on('error', (error) => {
    errors.push(error.message);
    changes.emit('update');
  });
  socket.on('close', (code) => {
    if (code !== 1000 && code !== 1005) errors.push(`WebSocket closed with code ${code}`);
    changes.emit('update');
  });
  socket.on('message', (data) => {
    let frame;
    try {
      frame = JSON.parse(data.toString());
    } catch (error) {
      errors.push(`Invalid JSON frame: ${error.message}`);
      changes.emit('update');
      return;
    }

    if (frame.type === 'ball') {
      frames.push({ frame, receivedAt: Date.now() });
      changes.emit('update');
    } else if (eventTypes.includes(frame.type)) {
      events.push(frame);
      changes.emit('update');
    }
  });

  async function waitFor(check, description, timeoutMs) {
    const signal = AbortSignal.timeout(timeoutMs);
    let match = check();
    while (!match) {
      if (socket.readyState === WebSocket.CLOSED) {
        throw new Error(`Socket closed while waiting for ${description}: ${errors.join(', ')}`);
      }
      try {
        await once(changes, 'update', { signal });
      } catch (error) {
        throw new Error(`No matching WebSocket frame arrived for ${description} in ${timeoutMs}ms`, { cause: error });
      }
      match = check();
    }
    return match;
  }

  function waitForSeq(seq, timeoutMs = 12000) {
    return waitFor(() => frames.find(({ frame }) => frame.seq >= seq), `sequence ${seq}`, timeoutMs);
  }

  function waitForEvent(predicate, timeoutMs = 8000) {
    return waitFor(() => events.find(predicate), 'a matching realtime event', timeoutMs);
  }

  function close() {
    if (socket.readyState === WebSocket.CONNECTING) {
      socket.terminate();
    } else if (socket.readyState === WebSocket.OPEN) {
      socket.close(1000);
      const timer = setTimeout(() => socket.terminate(), 1000);
      timer.unref();
      socket.once('close', () => clearTimeout(timer));
    }
  }

  return { socket, ready, frames, errors, waitForSeq, waitForEvent, close };
}

export function analyzeFrames(records, since, through) {
  let duplicates = 0;
  let sequenceViolations = 0;
  let previous = since;
  const observed = new Set();
  const latencies = [];

  for (const { frame, receivedAt } of records) {
    const { seq } = frame;
    if (!Number.isSafeInteger(seq) || seq <= since) {
      sequenceViolations += 1;
      if (observed.has(seq)) duplicates += 1;
      observed.add(seq);
      continue;
    }
    if (seq > through) continue;
    if (observed.has(seq)) duplicates += 1;
    if (seq !== previous + 1) sequenceViolations += 1;
    previous = seq;

    if (!observed.has(seq)) {
      const latency = receivedAt - Date.parse(frame.createdAt);
      if (Number.isFinite(latency)) latencies.push(latency);
    }
    observed.add(seq);
  }

  return { observed, duplicates, sequenceViolations, latencies };
}

import { useEffect, useState } from 'react';
import { matchPath, readStorage, request, writeStorage } from './api.js';

const cacheKey = 'krikbuzz-score-v1';
const retained = 72;

export function useMatch() {
  const [initial] = useState(() => readStorage(cacheKey, null));
  const [match, setMatch] = useState(initial?.match ?? null);
  const [balls, setBalls] = useState(initial?.balls ?? []);
  const [status, setStatus] = useState('connecting');
  const [lastEvent, setLastEvent] = useState(null);
  const [catchup, setCatchup] = useState(null);
  const [summary, setSummary] = useState(null);
  const [metrics, setMetrics] = useState({ reconnects: 0, gaps: 0, latency: null, recovered: 0, lastSync: initial?.lastSync ?? null });

  useEffect(() => {
    let disposed = false;
    let connection;
    let timer;
    let cursor = initial?.match?.lastSeq ?? 0;
    let attempt = 0;
    let hadConnection = false;
    let recapSince = null;
    let started = false;
    let bootstrapRequest;

    function retry() {
      if (disposed) return;
      setStatus(navigator.onLine ? 'reconnecting' : 'offline');
      if (!navigator.onLine || timer) return;
      const delay = Math.min(15_000, 750 * 2 ** Math.min(attempt++, 5));
      timer = setTimeout(() => {
        timer = undefined;
        if (started) connect();
        else bootstrap();
      }, delay + Math.random() * 250);
    }

    function owns(current) {
      return !disposed && connection === current;
    }

    function release(current) {
      connection = undefined;
      clearTimeout(current.feedTimeout);
      if (hadConnection) recapSince ??= cursor;
    }

    function watchFeed(current) {
      clearTimeout(current.feedTimeout);
      current.feedTimeout = setTimeout(() => {
        if (owns(current)) setStatus('stale');
      }, 12_000);
    }

    function finishReplay(current) {
      const to = current.replayHead;
      if (recapSince === null || to === null || cursor < to) return;
      if (to > recapSince) {
        const count = to - recapSince;
        setCatchup({ from: recapSince + 1, to, count });
        setMetrics(previous => ({ ...previous, recovered: previous.recovered + count }));
      }
      recapSince = null;
    }

    function accept(current, data) {
      const { type, ...ball } = data;
      if (!Number.isSafeInteger(ball.seq) || ball.seq <= cursor) return;
      if (ball.seq !== cursor + 1) {
        setMetrics(previous => ({ ...previous, gaps: previous.gaps + 1 }));
        current.socket.close(4000, 'Sequence gap');
        return;
      }

      if (current.replayHead === null) {
        // An older server can send scores without a replay boundary.
        current.replayHead = cursor;
        recapSince = null;
      }
      cursor = ball.seq;
      setStatus('live');
      watchFeed(current);
      setMatch(previous => ({
        ...previous,
        id: 'demo',
        lastSeq: ball.seq,
        state: ball.state ?? previous?.state,
      }));
      setBalls(previous => [...previous, ball].slice(-retained));
      const timestamp = new Date(ball.createdAt ?? '').getTime();
      const receivedAt = Date.now();
      setMetrics(previous => ({
        ...previous,
        latency: Number.isFinite(timestamp) ? Math.max(0, receivedAt - timestamp) : null,
        lastSync: receivedAt,
      }));
      finishReplay(current);
    }

    function connect() {
      if (disposed || !navigator.onLine) return retry();
      if (connection) return;

      const url = new URL('/ws', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      url.search = new URLSearchParams({ matchId: 'demo', since: String(cursor), replayHead: '1', commentarySync: '1' }).toString();
      const socket = new WebSocket(url);
      const current = { socket, replayHead: null, feedTimeout: undefined };
      connection = current;
      socket.addEventListener('open', () => {
        if (!owns(current)) return;
        attempt = 0;
        setStatus('live');
        watchFeed(current);
        if (hadConnection) setMetrics(previous => ({ ...previous, reconnects: previous.reconnects + 1 }));
        hadConnection = true;
        setLastEvent({ type: 'connected' });
      });
      socket.addEventListener('message', ({ data }) => {
        if (!owns(current)) return;
        try {
          const event = JSON.parse(data);
          if (event.type === 'replay-head') {
            if (current.replayHead === null && Number.isSafeInteger(event.seq) && event.seq >= 0) {
              current.replayHead = event.seq;
              finishReplay(current);
            }
          } else if (event.type === 'ball') {
            accept(current, event);
          } else if (event.type === 'commentary' || event.type === 'commentary-sync') {
            const updates = new Map((event.updates ?? [event]).map(item => [item.seq, item]));
            setBalls(previous => previous.map(ball => {
              const update = updates.get(ball.seq);
              if (!update || (ball.commentarySource === 'ai' && !update.commentary)) return ball;
              return update.commentary
                ? { ...ball, commentary: update.commentary, commentarySource: update.commentarySource }
                : { ...ball, commentaryFailed: update.commentaryFailed };
            }));
          } else if (event.type === 'summary') {
            setSummary(event);
          } else {
            setLastEvent(event);
          }
        } catch {
          // Ignore malformed messages and wait for the next verified sequence.
        }
      });
      socket.addEventListener('close', () => {
        if (!owns(current)) return;
        release(current);
        retry();
      });
      socket.addEventListener('error', () => {
        if (owns(current)) socket.close();
      });
    }

    function cancelBootstrap() {
      const pending = bootstrapRequest;
      bootstrapRequest = undefined;
      pending?.abort();
    }

    async function bootstrap() {
      if (disposed || !navigator.onLine) return retry();
      if (bootstrapRequest || started) return;
      const controller = new AbortController();
      bootstrapRequest = controller;
      try {
        const data = await request('/api/matches', { signal: controller.signal });
        if (bootstrapRequest !== controller) return;
        const head = data.matches?.find(item => item.id === 'demo');
        if (!head) throw new Error('The demo match is unavailable.');
        if (!navigator.onLine) return retry();
        if (initial?.match?.id === head.id && initial.match.state &&
            Number.isSafeInteger(cursor) && cursor > 0 && cursor <= head.lastSeq) {
          // Preserve the cached cursor so the socket actually replays every missed delivery.
          recapSince = cursor;
          started = true;
          connect();
          return;
        }
        const history = await request(matchPath + '/balls?since=' + Math.max(0, head.lastSeq - 36), { signal: controller.signal });
        if (bootstrapRequest !== controller) return;
        if (!navigator.onLine) return retry();
        const recent = history.balls ?? [];
        const latest = recent.at(-1);
        cursor = latest?.seq ?? head.lastSeq;
        setMatch({ ...head, lastSeq: cursor, state: latest?.state ?? head.state });
        setBalls(recent.slice(-retained));
        setMetrics(previous => ({ ...previous, lastSync: Date.now() }));
        started = true;
        connect();
      } catch {
        if (bootstrapRequest === controller) retry();
      } finally {
        if (bootstrapRequest === controller) bootstrapRequest = undefined;
      }
    }

    function online() {
      clearTimeout(timer);
      timer = undefined;
      if (started) connect();
      else bootstrap();
    }

    function offline() {
      cancelBootstrap();
      clearTimeout(timer);
      timer = undefined;
      setStatus('offline');
      const current = connection;
      if (current) {
        release(current);
        current.socket.close();
      }
    }

    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    bootstrap();

    return () => {
      disposed = true;
      cancelBootstrap();
      clearTimeout(timer);
      const current = connection;
      if (current) {
        release(current);
        current.socket.close();
      }
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [initial]);

  useEffect(() => {
    if (match) writeStorage(cacheKey, { match, balls, lastSync: metrics.lastSync });
  }, [match, balls, metrics.lastSync]);

  return { match, balls, status, lastEvent, catchup, setCatchup, summary, metrics };
}

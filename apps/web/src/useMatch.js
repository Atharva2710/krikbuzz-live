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
  const [metrics, setMetrics] = useState({ reconnects: 0, gaps: 0, latency: null });

  useEffect(() => {
    let disposed = false;
    let socket;
    let timer;
    let feedTimeout;
    let cursor = initial?.match?.lastSeq ?? 0;
    let attempt = 0;
    let hadConnection = false;
    let sentReplayStart = 0;
    let highestKnown = cursor;
    let started = false;
    const abort = new AbortController();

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

    function watchFeed() {
      clearTimeout(feedTimeout);
      feedTimeout = setTimeout(() => setStatus('stale'), 12_000);
    }

    function accept(data) {
      const { type, ...ball } = data;
      if (!Number.isSafeInteger(ball.seq) || ball.seq <= cursor) return;
      if (ball.seq !== cursor + 1) {
        setMetrics(previous => ({ ...previous, gaps: previous.gaps + 1 }));
        socket?.close(4000, 'Sequence gap');
        return;
      }

      cursor = ball.seq;
      setStatus('live');
      watchFeed();
      setMatch(previous => ({
        ...previous,
        id: 'demo',
        lastSeq: ball.seq,
        state: ball.state ?? previous?.state,
      }));
      setBalls(previous => [...previous, ball].slice(-retained));
      const timestamp = new Date(ball.createdAt ?? '').getTime();
      if (Number.isFinite(timestamp)) {
        setMetrics(previous => ({ ...previous, latency: Math.max(0, Date.now() - timestamp) }));
      }
      if (hadConnection && highestKnown > sentReplayStart && cursor <= highestKnown) {
        const from = sentReplayStart + 1;
        const to = highestKnown;
        if (cursor === to) setCatchup({ from, to, count: to - sentReplayStart });
      }
    }

    async function connect() {
      if (disposed || !navigator.onLine) return retry();
      if (socket && socket.readyState < WebSocket.CLOSING) return;
      sentReplayStart = cursor;
      highestKnown = cursor;

      if (hadConnection) {
        try {
          const data = await request('/api/matches', { signal: abort.signal });
          highestKnown = data.matches?.find(item => item.id === 'demo')?.lastSeq ?? cursor;
        } catch {
          // The socket can replay directly if the head lookup is unavailable.
        }
      }
      if (disposed || (socket && socket.readyState < WebSocket.CLOSING)) return;

      const url = new URL('/ws', location.href);
      url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
      url.search = new URLSearchParams({ matchId: 'demo', since: String(cursor) }).toString();
      socket = new WebSocket(url);
      socket.addEventListener('open', () => {
        if (disposed) return;
        attempt = 0;
        setStatus('live');
        watchFeed();
        if (hadConnection) setMetrics(previous => ({ ...previous, reconnects: previous.reconnects + 1 }));
        hadConnection = true;
        setLastEvent({ type: 'connected' });
      });
      socket.addEventListener('message', ({ data }) => {
        if (disposed) return;
        try {
          const event = JSON.parse(data);
          if (event.type === 'ball') {
            accept(event);
          } else if (event.type === 'commentary') {
            setBalls(previous => previous.map(ball => ball.seq === event.seq
              ? { ...ball, commentary: event.commentary, commentarySource: event.commentarySource }
              : ball));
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
        clearTimeout(feedTimeout);
        retry();
      });
      socket.addEventListener('error', () => socket?.close());
    }

    async function bootstrap() {
      if (disposed || !navigator.onLine) return retry();
      try {
        const data = await request('/api/matches', { signal: abort.signal });
        const head = data.matches?.find(item => item.id === 'demo');
        if (!head) throw new Error('The demo match is unavailable.');
        const history = await request(matchPath + '/balls?since=' + Math.max(0, head.lastSeq - 36), { signal: abort.signal });
        if (disposed) return;
        const recent = history.balls ?? [];
        const latest = recent.at(-1);
        cursor = latest?.seq ?? head.lastSeq;
        setMatch({ ...head, lastSeq: cursor, state: latest?.state ?? head.state });
        setBalls(recent.slice(-retained));
        if (initial?.match && cursor > initial.match.lastSeq) {
          setCatchup({ from: initial.match.lastSeq + 1, to: cursor, count: cursor - initial.match.lastSeq });
        }
        started = true;
        connect();
      } catch {
        retry();
      }
    }

    function online() {
      clearTimeout(timer);
      timer = undefined;
      if (started) connect();
      else bootstrap();
    }

    function offline() {
      clearTimeout(feedTimeout);
      setStatus('offline');
      socket?.close();
    }

    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    bootstrap();

    return () => {
      disposed = true;
      abort.abort();
      clearTimeout(timer);
      clearTimeout(feedTimeout);
      socket?.close();
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [initial]);

  useEffect(() => {
    if (match) writeStorage(cacheKey, { match, balls });
  }, [match, balls]);

  return { match, balls, status, lastEvent, catchup, setCatchup, summary, metrics };
}

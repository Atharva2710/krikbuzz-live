export const matchPath = '/api/matches/demo';

export async function request(path, { token, body, method, signal } = {}) {
  const response = await fetch(path, {
    signal,
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'Request failed (' + response.status + ').');
  }
  return data;
}

export async function loadSnapshot(seq, signal) {
  const { ball } = await request(matchPath + '/snapshot?seq=' + encodeURIComponent(seq), { signal });
  if (!ball?.state) throw new Error('No scorecard is available for that delivery.');
  return ball;
}

export function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Live mode remains available if storage is disabled or full.
  }
}

export function inningsName(value) {
  return value === 2 ? '2nd innings' : '1st innings';
}

export function overs(legal = 0) {
  return Math.floor(legal / 6) + '.' + legal % 6;
}

export function valueFor(value, fallback = '—') {
  return value ?? fallback;
}

export function ballMark(ball) {
  if (ball.wicket) return 'W';
  if (ball.extra) {
    const kind = typeof ball.extra === 'string' ? ball.extra.toLowerCase() : ball.extra.type?.toLowerCase();
    if (kind === 'wide' || kind === 'wd') return 'Wd';
    if (kind === 'no-ball' || kind === 'noball' || kind === 'no ball' || kind === 'nb') return 'Nb';
    if (kind === 'bye' || kind === 'b') return 'B';
    if (kind === 'leg-bye' || kind === 'lb') return 'Lb';
  }
  return String(ball.runs ?? ball.batRuns ?? 0);
}

export function ballColor(ball) {
  const mark = ballMark(ball);
  if (mark === 'W') return 'wicket';
  if (mark === '4') return 'boundary';
  if (mark === '6') return 'maximum';
  if (mark === 'Wd') return 'wide';
  if (mark === 'Nb') return 'no-ball';
  if (ball.extra) return 'extra';
  return mark === '0' ? 'dot' : 'regular';
}


export function ballNotation(ball) {
  const legalBalls = ball.state?.scorecards?.[ball.innings - 1]?.legal;
  const inferred = Number.isInteger(legalBalls) ? (ball.legal ? (legalBalls - 1) % 6 + 1 : legalBalls % 6 + 1) : null;
  const position = ball.ballInOver ?? inferred;
  return position === null ? 'Over ' + ball.over : `${ball.over - 1}.${position}${ball.legal ? '' : ball.extra === 'wide' ? 'wd' : 'nb'}`;
}

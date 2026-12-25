import { expect, test } from '@playwright/test'
import WebSocket from 'ws'

test.use({ serviceWorkers: 'block' })

const matchPath = '/api/matches/demo'

async function persistedHead(request) {
  const response = await request.get('/api/matches')
  expect(response.ok()).toBe(true)
  const { matches } = await response.json()
  return matches.find(match => match.id === 'demo').lastSeq
}

function observeMatchSockets(page) {
  const streams = []
  page.on('websocket', socket => {
    const url = new URL(socket.url())
    if (url.pathname !== '/ws') return
    const frames = []
    socket.on('framereceived', ({ payload }) => frames.push(JSON.parse(String(payload))))
    streams.push({ socket, url, frames })
  })
  return streams
}

function ballSequences(stream) {
  return stream.frames.filter(frame => frame.type === 'ball').map(frame => frame.seq)
}

test('replays the saved gap and shows its exact recap without an HTTP head lookup', async ({ page, context, request }) => {
  await page.addInitScript(() => {
    window.addEventListener('online', () => {
      // Deliver several retry signals together, before a new socket can open.
      for (let attempt = 0; attempt < 4; attempt++) window.dispatchEvent(new Event('online'))
    }, { once: true })
  })
  const streams = observeMatchSockets(page)

  await page.goto('/')
  const scoreboard = page.getByRole('region', { name: 'Match scoreboard' })
  await expect(scoreboard.getByText('Live now', { exact: true })).toBeVisible()
  expect(streams).toHaveLength(1)
  const original = streams[0]
  await expect.poll(() => ballSequences(original).length).toBeGreaterThan(0)

  await context.setOffline(true)
  await expect(scoreboard.getByText('Offline', { exact: true })).toBeVisible()
  await expect.poll(() => original.socket.isClosed()).toBe(true)
  const disconnectedAt = ballSequences(original).at(-1)

  // The separate API request context can observe commits while this page is offline.
  await expect.poll(() => persistedHead(request), { timeout: 12000 })
    .toBeGreaterThanOrEqual(disconnectedAt + 2)
  const knownMissedThrough = await persistedHead(request)

  let blockedHeadLookups = 0
  await page.route(url => url.pathname === '/api/matches', route => {
    blockedHeadLookups++
    return route.abort()
  })
  await context.setOffline(false)

  await expect.poll(() => streams.length).toBeGreaterThanOrEqual(2)
  const resumed = streams[1]
  expect(Number(resumed.url.searchParams.get('since'))).toBe(disconnectedAt)
  await expect.poll(() => ballSequences(resumed).at(-1) ?? 0)
    .toBeGreaterThanOrEqual(knownMissedThrough)
  expect(ballSequences(resumed).filter(seq => seq <= knownMissedThrough)).toEqual(
    Array.from({ length: knownMissedThrough - disconnectedAt }, (_, index) => disconnectedAt + index + 1),
  )
  expect(streams).toHaveLength(2)

  const recap = page.getByRole('status').filter({ hasText: 'Match catch-up' })
  await expect(recap, 'The recovered deliveries should have a recap even if the head lookup fails').toBeVisible()
  expect(blockedHeadLookups).toBe(0)
  expect(resumed.url.searchParams.get('replayHead')).toBe('1')
  const headers = resumed.frames.filter(frame => frame.type === 'replay-head')
  expect(headers).toHaveLength(1)
  expect(resumed.frames.find(frame => ['replay-head', 'ball'].includes(frame.type))).toEqual(headers[0])
  const { seq: replayThrough } = headers[0]
  expect(replayThrough).toBeGreaterThanOrEqual(knownMissedThrough)

  const response = await request.get(`${matchPath}/balls?since=${disconnectedAt}`)
  expect(response.ok()).toBe(true)
  const { balls } = await response.json()
  const persisted = balls.filter(ball => ball.seq <= replayThrough)
  const sequences = persisted.map(ball => ball.seq)
  expect(sequences).toEqual(
    Array.from({ length: replayThrough - disconnectedAt }, (_, index) => disconnectedAt + index + 1),
  )
  expect(ballSequences(resumed).filter(seq => seq <= replayThrough)).toEqual(sequences)
  const expectedRange = `${persisted.length} missed deliveries replayed, #${sequences[0]}–#${replayThrough}.`
  await expect(recap).toContainText(expectedRange)
  const runs = persisted.reduce((total, ball) => total + ball.runs, 0)
  const wickets = persisted.filter(ball => ball.wicket).length
  const fours = persisted.filter(ball => ball.batRuns === 4).length
  const sixes = persisted.filter(ball => ball.batRuns === 6).length
  const quantities = [[runs, 'run'], [wickets, 'wicket'], [fours, 'four'], [sixes, 'six']]
  const [scored, lost, boundaries, maximums] = quantities.map(([count, name]) => (
    `${count} ${name}${count === 1 ? '' : (name === 'six' ? 'es' : 's')}`
  ))
  await expect(recap).toContainText(
    `Across ${persisted.length} deliveries, the batting sides scored ${scored} and lost ${lost}, with ${boundaries} and ${maximums}.`,
  )

  // A live ball must arrive once and must not be counted in the missed range.
  await expect.poll(() => ballSequences(resumed).at(-1) ?? 0).toBeGreaterThan(replayThrough)
  expect(ballSequences(resumed).filter(seq => seq > replayThrough).slice(0, 1)).toEqual([replayThrough + 1])
  await expect(recap).toContainText(expectedRange)
  await expect(scoreboard.getByText('Live now', { exact: true })).toBeVisible()
  expect(streams).toHaveLength(2)
})

test('keeps replay-head frames opt-in for existing WebSocket clients', async ({ baseURL, request }) => {
  await expect.poll(() => persistedHead(request)).toBeGreaterThan(0)
  const head = await persistedHead(request)
  const url = new URL('/ws', baseURL)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.search = new URLSearchParams({ matchId: 'demo', since: String(head - 1) }).toString()
  const legacy = new WebSocket(url, { handshakeTimeout: 8000 })
  const frames = []
  const errors = []
  legacy.on('message', payload => frames.push(JSON.parse(payload.toString())))
  legacy.on('error', error => errors.push(error.message))
  try {
    await expect.poll(() => frames.filter(frame => frame.type === 'ball').length).toBeGreaterThanOrEqual(2)
    expect(frames.filter(frame => frame.type === 'ball').slice(0, 2)).toMatchObject([
      { type: 'ball', seq: head },
      { type: 'ball', seq: head + 1 },
    ])
    expect(frames.every(frame => frame.type !== 'replay-head')).toBe(true)
    expect(errors).toEqual([])
  } finally {
    legacy.terminate()
  }
})

test('retires a held initial request so the next online attempt can bootstrap', async ({ page, context }) => {
  let count = 0
  let release
  const hold = new Promise(resolve => { release = resolve })
  await page.route(url => url.pathname === '/api/matches', async route => {
    count++
    if (count > 1) return route.continue()
    await hold
    await route.abort().catch(() => {})
  })
  try {
    await page.goto('/', { waitUntil: 'domcontentloaded' })
    await expect.poll(() => count).toBe(1)
    await context.setOffline(true)
    const scoreboard = page.getByRole('region', { name: 'Match scoreboard' })
    await expect(scoreboard.getByText('Offline', { exact: true })).toBeVisible()
    await context.setOffline(false)
    await expect.poll(() => count).toBe(2)
    await expect(scoreboard.getByText('Live now', { exact: true })).toBeVisible()
  } finally {
    release()
  }
})

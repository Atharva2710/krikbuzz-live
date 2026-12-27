import { WebSocket, WebSocketServer } from 'ws'
import { CHANNEL, readBalls } from './store.js'

const MAX_BUFFER_BYTES = 512 * 1024
const POLL_MS = 650

export function attachRealtime(server, { pool, redis, origin }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const subscriber = redis.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null })
  const viewers = new Set()
  let checking = false

  subscriber.on('error', () => {})
  subscriber.subscribe(CHANNEL).catch(error => console.error('Subscription:', error.message))
  subscriber.on('message', (_channel, raw) => {
    let notice
    try { notice = JSON.parse(raw) } catch { return }
    for (const viewer of viewers) {
      if (viewer.matchId !== notice.matchId) continue
      if (notice.event.type === 'ball' || (notice.event.type === 'commentary' && notice.event.seq > viewer.cursor)) drain(viewer)
      else send(viewer.socket, notice.event)
    }
  })

  function send(socket, payload) {
    if (socket.readyState !== WebSocket.OPEN) return false
    const message = JSON.stringify(payload)
    if (socket.bufferedAmount + Buffer.byteLength(message) > MAX_BUFFER_BYTES) {
      socket.terminate()
      return false
    }
    socket.send(message, error => { if (error) socket.terminate() })
    return true
  }

  async function drain(viewer) {
    viewer.dirty = true
    if (viewer.running) return
    viewer.running = true
    try {
      while (viewer.dirty && viewer.socket.readyState === WebSocket.OPEN) {
        viewer.dirty = false
        if (viewer.replayHeadPending) {
          const result = await pool.query('SELECT last_seq FROM matches WHERE id=$1', [viewer.matchId])
          const seq = Number(result.rows[0]?.last_seq ?? 0)
          if (!send(viewer.socket, { type: 'replay-head', seq })) return
          viewer.replayHeadPending = false
        }
        if (viewer.commentaryPending) {
          const { rows } = await pool.query(`
            SELECT seq,commentary,commentary_source,ai_attempts FROM balls
            WHERE match_id=$1 AND seq BETWEEN $2 AND $3 AND (commentary IS NOT NULL OR ai_attempts >= 3)
            ORDER BY seq
          `, [viewer.matchId, Math.max(1, viewer.cursor - 71), viewer.cursor])
          if (!send(viewer.socket, {
            type: 'commentary-sync',
            updates: rows.map(row => ({
              seq: Number(row.seq), commentary: row.commentary,
              commentarySource: row.commentary_source, commentaryFailed: !row.commentary && row.ai_attempts >= 3,
            })),
          })) return
          viewer.commentaryPending = false
        }
        const balls = await readBalls(pool, viewer.matchId, viewer.cursor)
        for (const ball of balls) {
          if (ball.seq !== viewer.cursor + 1 || !send(viewer.socket, { ...ball, type: 'ball' })) {
            viewer.socket.terminate()
            return
          }
          viewer.cursor = ball.seq
        }
        if (balls.length === 128) {
          viewer.dirty = true
          await new Promise(resolve => setImmediate(resolve))
        }
      }
    } catch {
      // A later notification or PostgreSQL poll retries from the last sent cursor.
    } finally {
      viewer.running = false
    }
  }

  server.on('upgrade', (request, socket, head) => {
    const url = URL.parse(request.url, 'http://localhost')
    const matchId = url?.searchParams.get('matchId')
    const since = url?.searchParams.get('since') ?? '0'
    const clientOrigin = request.headers.origin
    if (url?.pathname !== '/ws' || matchId !== 'demo' || !/^\d+$/.test(since) ||
        !Number.isSafeInteger(Number(since)) || (clientOrigin && origin && clientOrigin !== origin)) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    if (viewers.size >= 500) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(request, socket, head, ws => {
      const viewer = {
        socket: ws, matchId, cursor: Number(since), alive: true,
        replayHeadPending: url.searchParams.get('replayHead') === '1',
        commentaryPending: url.searchParams.get('commentarySync') === '1',
      }
      viewers.add(viewer)
      ws.on('pong', () => { viewer.alive = true })
      ws.on('error', () => ws.terminate())
      ws.on('close', () => viewers.delete(viewer))
      drain(viewer)
    })
  })

  const poll = setInterval(async () => {
    if (checking || !viewers.size) return
    checking = true
    try {
      const result = await pool.query("SELECT last_seq FROM matches WHERE id='demo'")
      const known = Number(result.rows[0]?.last_seq ?? 0)
      for (const viewer of viewers) {
        if (viewer.replayHeadPending || viewer.commentaryPending || viewer.cursor < known) drain(viewer)
      }
    } catch {
      // The next poll resumes when PostgreSQL is available.
    } finally {
      checking = false
    }
  }, POLL_MS)
  const heartbeat = setInterval(() => {
    for (const viewer of viewers) {
      if (!viewer.alive) viewer.socket.terminate()
      else {
        viewer.alive = false
        viewer.socket.ping()
      }
    }
  }, 25_000)
  return () => {
    clearInterval(poll)
    clearInterval(heartbeat)
    for (const viewer of viewers) viewer.socket.terminate()
    subscriber.disconnect()
    wss.close()
  }
}

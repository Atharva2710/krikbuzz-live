# Krikbuzz Live codebase guide

Krikbuzz Live is a JavaScript cricket simulator with a browser match centre, two API replicas, one background worker, PostgreSQL, Redis and an Nginx proxy.

| Area | Start here | Responsibility |
| --- | --- | --- |
| Cricket rules | [cricket.js](apps/api/cricket.js) | `applyDelivery` derives the over, scorecard, strike, innings completion and next match cycle from the previous state and one outcome. |
| Durable writes | [store.js](apps/api/store.js) | `createDelivery` takes a PostgreSQL match-row lock, checks cadence, assigns the sequence, saves the delivery and scorecard, updates predictions and inserts outbox events in one transaction. |
| REST, auth and predictions | [routes.js](apps/api/routes.js), [auth.js](apps/api/auth.js) | Public reads expose the persisted score. Protected writes check the token and database role. Predictions use the same match-row lock as scoring and a database uniqueness constraint. |
| WebSocket delivery | [realtime.js](apps/api/realtime.js), [useMatch.js](apps/web/src/useMatch.js) | Each connection has a sequence cursor. The server drains ordered PostgreSQL rows after that cursor. The captured head sets the catch-up boundary while later commits can still arrive. The browser deduplicates by sequence and resumes from its last accepted delivery. |
| Simulator and dispatcher | [worker/server.js](apps/worker/server.js) | Independent loops schedule deliveries and publish committed outbox rows to Redis. A PostgreSQL advisory transaction lock prevents concurrent dispatchers from publishing the same locked batch. |
| AI | [advance.js](apps/worker/advance.js), [worker/index.js](apps/worker/index.js), [provider.js](apps/worker/provider.js), [ai.js](apps/api/ai.js) | The simulator buffers 12 future deliveries in memory and stages approved reactions. BullMQ handles persisted recovery and innings highlights. Ask interprets supported questions and lets the model choose an answer format. The application renders actual numbers and evidence from PostgreSQL. |
| Fan experience | [main.jsx](apps/web/src/main.jsx), [components.jsx](apps/web/src/components.jsx) | The Time Machine displays a frozen stored snapshot alongside a continuing live subscription. The activity panels render prediction receipts, chat, evidence and connection health. |
| Bonus paths | [sw.js](apps/web/public/sw.js), [voice.js](apps/api/voice.js), [push-config.js](apps/api/push-config.js) | The service worker caches public shell assets. Clips use opt-in synthesis and transcription. Wicket alerts use scoped subscriptions and remove expired endpoints. |

## Recovery and grounding

Redis messages wake replicas. PostgreSQL rows determine what each fan receives. Missed Redis messages can therefore be recovered by reading the durable sequence. If a publish succeeds and its outbox deletion fails, a retry can repeat the notification. WebSocket delivery remains sequence-deduplicated. Reconnect uses a captured head to mark replay completion while subsequent committed deliveries continue to arrive.

Delivery creation has no dependency on Sarvam. Invalid AI choices are rejected, retry eligibility is persisted, and the feed uses verified delivery text until successful enrichment. Completed AI rows are persisted and skipped by later scans. Moderation fails closed, and unsupported Ask questions receive a list of supported topics. Demand and continuous modes have separate operational trade-offs. [Sarvam evidence](docs/SARVAM_AI.md)

A database disconnect can interrupt a write. PostgreSQL rolls back the uncommitted work, the client pool evicts a failed checked-out connection, and the next simulator tick continues from the committed state. A single host still shares its failure domains and cannot serve while the entire host is unavailable. [Local rehearsal](docs/RELEASE_REHEARSAL.md)

## Capacity trade-offs

The two-API arrangement is process redundancy on one machine. The measured public load was 50 simultaneous clients with 800 frames delivered, p95 310 ms and maximum 690 ms. Each API replica caps WebSocket viewers at 500 and declines further upgrades with HTTP 503. After an architecture change to support 100,000 fans, likely bottlenecks include proxy/socket limits and egress, process heap and socket buffers, and concurrent PostgreSQL replay queries after a regional disconnect. At 2 KB per delivery every three seconds, ball frames alone would approach 67 MB/s before protocol overhead. This is an estimate. A larger deployment would need measured load, fan-out workers or broker-backed edge delivery, a shared short replay buffer, bounded reconnect admission, and read capacity. The single match-row writer deliberately serializes scoring to preserve replay order.

[Current production and browser verification](docs/TEST_REPORT.md#submission-release-verification) · [Three evaluation questions](docs/WALKTHROUGH_GUIDE.md)

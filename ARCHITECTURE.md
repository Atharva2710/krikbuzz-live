# Architecture

```mermaid
flowchart LR
  Browser <-->|HTTPS and WSS| TLS[Caddy]
  TLS --> Edge[Nginx]
  Edge --> API1[API 1]
  Edge --> API2[API 2]
  API1 --> PG[(PostgreSQL)]
  API2 --> PG
  Worker --> PG
  Worker --> Redis[(Redis and BullMQ)]
  Redis --> API1
  Redis --> API2
  Worker --> AI[Configured AI provider]
```

A match-row lock serializes simulator ticks and prediction submission. Per-match delivery sequence numbers are assigned in the transaction and survive cycle and process boundaries. Scores, delivery facts, receipts and outbox events commit together. A transactional advisory lock serializes outbox publishing across worker instances. A crash after publish and before commit can duplicate notifications. Clients deduplicate deliveries by sequence and chat by message ID.

The ball feed uses Redis as a wake-up signal. Each socket drains from its own PostgreSQL cursor in ascending order. A periodic shared head query wakes lagging sockets even through Redis loss. Heartbeats close dead connections. Buffered data has a per-connection limit, so a slow client reconnects with its last applied sequence. Presence and instantaneous chat/AI events rely on Redis fan-out, with persisted history available by HTTP.

The simulator plays five-over exhibition innings with fictional lineups for Mumbai Indians and Royal Challengers Bengaluru. Prediction windows open during the preceding over and lock on the predicted over’s first delivery, including extras. When an innings ends early, receipts mark later overs in that innings as void. An innings-ending partial over settles on actual runs. Leaderboard points span cycles.

Long HTTP replays stream bounded PostgreSQL pages through a captured head sequence, with four concurrent long replays allowed per API process. The complete replay contract may transfer gigabytes near the end of the event; normal clients open on the latest score and request a short tail. Redis publishes have a deadline so an unresponsive publisher releases the advisory transaction.

## Audit boundaries

Match-row locking serializes competing simulator writers. The outbox treats Redis publication as an attempt and a publisher can succeed with no listening replicas. PostgreSQL replay reconciles ball delivery; chat, leaderboard and enrichment recovery across lost pub/sub notifications needs direct tests. The scheduler lives in Redis while pending delivery records live in PostgreSQL. The worker reconciles missing BullMQ scheduler metadata so persisted pending work survives a Redis restart. [Review findings](docs/REVIEW_LOG.md)

Optional AI and push wiring validate configuration without stopping core API and simulator startup. Invalid AI settings leave deterministic Ask available and preserve the fail-closed moderation policy. The API advertises wicket notification support only when the worker can use the validated VAPID credentials. This check establishes configuration validity; device delivery remains best-effort.

A browser can opt into a PostgreSQL replay watermark with `replayHead=1`. Its socket receives the watermark before ball frames. The browser applies contiguous sequences and finishes its missed-delivery recap when it reaches that boundary. A connection owns its own handlers and timers. Bootstrap cancellation prevents earlier responses from replacing a newer attempt. Older clients keep the existing ball stream, and a newer client can still accept balls from an older API during rollout.

The AI worker reconciles its Redis schedule every five seconds. It leaves a healthy schedule alone and recreates missing metadata with the same BullMQ scheduler ID. PostgreSQL remains the source of pending enrichment. The process prevents concurrent local checks and cancels future checks on shutdown.

## AWS release topology

The Mumbai release runs two API replicas, PostgreSQL, Redis, the simulator/dispatcher/AI worker, and Nginx on a single EC2 t3.small with encrypted gp3. Both API replicas share the same state and Redis channel. Caddy publishes 80/443 for the canonical hostname with automatic public TLS and HTTP redirection. SSH remains restricted to the operator address. PostgreSQL, Redis, and the direct API ports have no host mappings. The web diagnostic port binds to loopback.

A daily systemd timer creates bounded on-host logical PostgreSQL backups. Another timer checks committed score freshness, Redis, outbox backlog and disk pressure. The two replicas cover process failure. Single-host loss and loss of its encrypted disk remain shared failure modes. [Deployment and restore evidence](docs/TEST_REPORT.md)


## Durable AI controls

The production release gates production Sarvam calls through a shared Postgres cost ledger. The worker uses a fixed continuous-mode cutover timestamp, durable delivery coordinates and transactional outbox events. The browser can recover enriched commentary for its already cached delivery window on reconnect. Redis holds bounded on-demand MP3 cache entries and coordinates identical requests between replica processes. The score transaction records each wicket's score and legal-ball watermark so player cards and partnerships follow the authoritative match state. [Release and spending controls](docs/SARVAM_AI.md#final-release-cutover)


## Deployed history and AI

The application image tag `09fe1c5` has the same source tree as reviewed main `2a5307b`. The earlier cutover applied migrations 007 and 008. The API replicas and worker share the PostgreSQL budget ledger. A ₹500 warning and ₹600 application-estimated ceiling apply to the production Sarvam scope. New paid reservations pause at midnight IST on January 1 unless verified January prices are configured. The spending authorization ends at midnight IST on February 1. The Sarvam dashboard remains the billing authority.

Production uses continuous commentary with `AI_PREPARE_AHEAD=true`. The single simulator prepares a private memory buffer of 12 outcomes and asks Sarvam for one allowed reaction index per outcome. It refills at five remaining deliveries. During the score transaction, it combines a ready reaction with the ball's verified facts and stores commentary on the same committed row. Future outcomes never reach the API, Redis or public scorebook before the ball commits. Scoring and delivery publication keep running during a model delay, restart or outage. A BullMQ recovery sweep revisits eligible persisted rows and innings endings. The 90-second default is a recovery interval, while the normal path serves commentary at ball commit. The recovery path also produces three innings highlights from stored facts.

Read-only match history walks persisted cycle keys with cursors. Each selectable cricket coordinate resolves to the original global delivery sequence and stored scorecard. A snapshot changes only the displayed view. Predictions, WebSocket cursor, and simulator state continue to use the live match. Over summaries use the closing ball's scorecard and stored delivery outcomes. Match Info displays stored lineups and calls out missing venue and toss data. [Production evidence](docs/TEST_REPORT.md#submission-release-verification)

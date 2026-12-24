# Architecture

```mermaid
flowchart LR
  Browser <-->|HTTPS and WSS| Edge[Nginx]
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

The simulator plays five-over exhibition innings with fictional teams. Prediction windows open for the next over between overs and lock at its first delivery, including extras. An innings-ending partial over settles on actual runs. Leaderboard points span cycles.

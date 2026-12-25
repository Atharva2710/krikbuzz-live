# Local production Compose rehearsal

December 26, 2026 IST. Ran a separate loopback-only Compose project from transaction-fix commit `3c0d88a`. The packaged frontend and reverse proxy, two API replicas, simulator/dispatcher worker, PostgreSQL persistent storage, Redis and one-shot database migrations came up. PostgreSQL and Redis health checks passed. Direct API and proxy responses and committed simulator deliveries verified application readiness with fixture-only environment settings. Live Sarvam evidence was collected separately by the capped benchmark. [Sarvam benchmark](SARVAM_AI.md)

## Local WebSocket measurements

The 50-client run used 25 clients on each direct API replica for 30 seconds. Latency is Node WebSocket harness receipt time minus stored delivery creation time on the same local host, including initial replay. Ten committed deliveries yielded 500 expected frames. Missing frames, duplicate frames, sequence violations, socket errors and latencies above one second were all zero.

| Replica | Frames | p50 | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: | ---: |
| API 1 | 250 | 113 ms | 124 ms | 126 ms | 127 ms |
| API 2 | 250 | 114 ms | 125 ms | 129 ms | 129 ms |

Optional 15-second local load steps also passed. Each delivered five committed deliveries to every client. Each run had zero missing frames, duplicates, ordering failures, socket errors and samples above one second.

| Clients | Frames | API 1 p50 / p95 / p99 / max | API 2 p50 / p95 / p99 / max |
| --- | ---: | --- | --- |
| 100 | 500 | 116 / 133 / 135 / 135 ms | 114 / 126 / 127 / 127 ms |
| 250 | 1,250 | 123 / 148 / 150 / 150 ms | 123 / 153 / 155 / 156 ms |
| 500 | 2,500 | 125 / 145 / 146 / 147 ms | 126 / 155 / 158 / 159 ms |

## Fault and backup evidence

- Stopped API 1 after a known delivery, then subscribed via Nginx from that sequence. Deliveries 40 and 41 arrived once and in order from the surviving API. The reconnect-and-delivery probe took 5,651 ms, including simulator cadence. Restarted API 1 and observed a healthy response.
- Published four duplicate and out-of-order notification fixtures to the isolated Redis channel. The proxied client received persisted sequences 399 and 400 in order with no duplicates.
- The gated recovery suite cuts Redis, then PostgreSQL connections, and restarts the worker. The repository test verifies persisted sequence continuity and fixture-backed AI backlog recovery. Its first CI run found a real crash on an idle interval inside a transaction. PR #10 fixed the checked-out-client error handling.
- A custom-format PostgreSQL dump was restored into a separate disposable database. The restored match watermark and max sequence were both 67, with exactly 67 delivery rows from sequence 1.
- The production browser build passed offline and mocked speech/playback tests on desktop and Pixel 7 profiles. External push receipt, physical microphone access and public TLS remain separate release checks.

## Rehearse or roll back

Use an isolated Compose project and unique loopback ports. Start from `.env.example`, set a generated temporary JWT secret and local origin, and leave real provider keys unset. Run the packaged Compose build with `--wait`. Verify healthy services and a successful migration exit, then use `tests/load/websocket.js` with two distinct API origins in `QA_URL` and `QA_URL_2`. Set `QA_CLIENTS=50`, `QA_DURATION_MS=30000` and `QA_REQUIRE_UNDER_SECOND=1` to reproduce the baseline.

Before a production change, keep the previous release SHA and app images and take a PostgreSQL backup. If migrations are backward compatible, redeploy the previous app images against the existing volumes. If they are incompatible, stop writers and verify a separate restore before switching the app to it. Restoring a pre-release backup can lose writes committed after that backup, so preserve the failed deployment database for reconciliation. Keep secrets in the private host environment file and transfer backups through an authorized channel.

AWS access, owner provisioning approval, the public hostname, cost verification, public HTTPS/WSS, real push receipt, physical microphone checks and the public 50-client run remain open.

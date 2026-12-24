# Test report

Local verification on December 25, 2026 IST used Node 26, Docker 28, PostgreSQL 17 and Redis 7. The packaged app used Node 24 and Nginx. Production and live provider evidence are pending.

| Check | Result |
| --- | --- |
| Foundation | Supertest health passed. Compose validated, both services became healthy and migration 001 applied. |
| Unit tests | 14 passed across health, cricket scoring/predictions and grounding. |
| HTTP and WebSocket contracts | 11 passed across two local API processes with the moderation fixture. The unconfigured-provider case was skipped in this run and passed separately against the packaged app. |
| AI worker | Eight grounding unit checks included in the unit total. One BullMQ/real PostgreSQL/Redis integration check passed with an HTTP model fixture. |
| Redis, PostgreSQL, worker recovery | Two clean isolated runs passed in 14.21s and 14.11s. One earlier attempt timed out. The checks exercised Redis loss, database interruption, simulator restart and durable AI backlog recovery. |
| Independent simulation check | 30,000 deterministic deliveries across 502 match cycles reconciled runs, wickets, legal balls and per-over state, with 194 illegal opening deliveries. |
| Production-shaped build | Docker built both APIs, worker and Nginx web image. All services started and migrations completed. |
| Browser | Desktop and Pixel 7 Chromium verified scoring, keyboard signup, Ask evidence, historical snapshots and offline scorecards. Initial build exposed a missing React import, and axe exposed a mismatch between the visible brand name and its accessible name. Both fixes are in the release branch. |
| Dependency advisories | npm audit reported zero production vulnerabilities at the local check. |

## WebSocket load

Two local API processes, 25 clients each, ran for 30 seconds. Ten deliveries spanned sequence 32–41, with 500 received frames. There were no missing or duplicate deliveries, sequence violations, socket errors or incomplete clients. Latency measures browser-equivalent client receipt time minus PostgreSQL created_at on the same machine, including replay.

| Instance | p50 | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: |
| 1 | 70 ms | 131 ms | 134 ms | 134 ms |
| 2 | 66 ms | 131 ms | 134 ms | 134 ms |

The test used a local network and shared host clock. The production test must include actual network conditions and separate origins for both API replicas.

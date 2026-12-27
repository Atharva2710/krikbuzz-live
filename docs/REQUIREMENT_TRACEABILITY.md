# Requirement-to-test traceability

Baseline `8648126`. Status refers to the named behavior and scope of evidence. **Locally verified** includes CI and isolated local infrastructure, with fixtures identified below. **Implemented but untested** indicates the real outcome lacks a direct check. **Partial** indicates that a required part of the outcome remains open. The baseline table is historical. See the production evidence added below for public verification status.

Test names below refer to files under [tests](../tests). Existing results are identified in the [test report](TEST_REPORT.md). Fresh audit executions are listed in the [engineering audit](ENGINEERING_AUDIT.md).

| Requirement | Implementation | Existing evidence and status | Remaining acceptance check |
| --- | --- | --- | --- |
| M1 signup, login, salted password hashes | [auth](../apps/api/auth.js), [schema](../database/migrations/001_core.sql) | **Locally verified.** `api.test.js` verifies credentials and `auth.test.js` verifies scrypt upgrade. `match.spec.js` exercises keyboard signup and login. | Table-driven expired and malformed bearer tokens, and role changes against existing sessions. |
| M1 bearer JWT, fan/admin authorization, privilege escalation prevention | [auth](../apps/api/auth.js), [routes](../apps/api/routes.js), [admin utility](../apps/api/admin.js) | **Locally verified.** Contract suite rejects missing tokens and admin assignment from signup and grants simulate only to admin. Role is read from PostgreSQL. | Verify the production proxy and auth throttling. |
| M2 ongoing demo cadence, persisted runs, wickets, extras, legal balls, strike, overs, rates and results | [cricket engine](../apps/api/cricket.js), [store](../apps/api/store.js), [worker entry](../apps/worker/server.js) | **Locally verified.** Five cricket unit tests, recorded independent 30,000-delivery simulation, local feed and recovery. The engine models a five-over exhibition with a limited dismissal model. | Add directed scoring cases for byes and leg-byes, all-out and tie. Measure sustained cadence under normal operation and run two simulators against one stream. |
| M2 contiguous sequence, cycle rollover and restart history | [store](../apps/api/store.js), [core schema](../database/migrations/001_core.sql) | **Locally verified.** Existing contract and recovery tests verify exclusive replay and worker restart. A composite primary key and match-row lock guard sequence writes. | Assert concurrent writers leave one contiguous stream and preserve replay before and after rollover. |
| M3 delivery within one second | [worker outbox](../apps/worker/server.js), [realtime](../apps/api/realtime.js) | **Locally verified.** Recorded 50-client run across two processes delivered 500 of 500 frames at a 134 ms maximum. | Repeat across deployed instances and report percentile and maximum latency plus losses and ordering. |
| M3 PostgreSQL replay, replay/live race, deduplication, reconnect | [realtime](../apps/api/realtime.js), [browser stream](../apps/web/src/useMatch.js) | **Partial.** Peer reconnect and ordered server replay passed. Browser reconnect attempts share mutable session state and an asynchronous head lookup. | Deterministically overlap reconnect attempts and assert socket ownership, contiguous delivery, and the exact catch-up boundary. |
| M3 heartbeat and bounded slow-client buffering | [realtime](../apps/api/realtime.js) | **Implemented but untested.** Heartbeat and a 512 KiB limit are present. | Exercise a dead peer and a slow reader during a long replay. Verify healthy peers continue and a reconnect resumes in sequence. |
| M4 upcoming-over pick, buckets, first delivery lock including illegal balls, concurrency | [routes](../apps/api/routes.js), [store](../apps/api/store.js), [schema](../database/migrations/001_core.sql) | **Locally verified.** Existing contract covers concurrent duplicate submission, stale pick rejection and lock sequence. Unit test covers an opening wide. | Use a controlled illegal first delivery and test lock and submit interleavings at the transaction boundary. |
| M4 scoring, idempotent settlement, transitions, live leaderboard | [store](../apps/api/store.js), [routes](../apps/api/routes.js), [void migration](../database/migrations/003_prediction_voids.sql) | **Locally verified.** Tests assert bucket boundaries, receipt scoring stability, partial-over settlement and leaderboard totals. | Assert voided over in PostgreSQL, replayed settlement, and browser leaderboard refresh after a missed Redis notification. |
| M5 persistent match chat, peer broadcast and 5/10s shared limit | [routes](../apps/api/routes.js), [core schema](../database/migrations/001_core.sql) | **Locally verified.** Fixture-backed contracts exercised stored chat, peer fan-out, five accepted posts and a sixth `429` across both instances. | Verify expiry boundary and simultaneous sends. Demonstrate accepted chat with production provider. |
| M5 actual AI moderation and fail-closed policy | [AI adapter](../apps/api/ai.js), [provider](../apps/worker/provider.js), [routes](../apps/api/routes.js) | **Partial.** Fixture rejected abuse with `422`; a separate no-provider run verified `503` and no persistence. Actual moderation quality remains unverified. | Run authorized provider against ordinary banter, abuse and benign instruction-like inputs. Check block/allow verdicts, timeout and provider quota behavior. |
| M6 grounded commentary for every delivery, async batching, retry, outage and quota recovery | [AI worker](../apps/worker/index.js), [provider](../apps/worker/provider.js), [AI schema](../database/migrations/002_ai.sql) | **Partial.** Grounding tests plus fixture-backed BullMQ persistence and worker restart passed. Empty Redis after an established schedule and persistent invalid model responses lack recovery proof. Full-volume commentary is unverified. | Restore an erased scheduler without process restart. Exercise quota expiry, provider `429` then recovery, validated output failure, and measured provider throughput at replayable scope. |
| M6 Ask using verified statistics, constrained phrasing, unsupported requests and grounding | [AI adapter](../apps/api/ai.js), [facts](../apps/worker/facts.js) | **Locally verified.** Unit and API tests check deterministic facts, no-provider fallback, prompt-like rejection and discarded unvalidated model output. | Verify real provider compatibility and exact citations under several innings states. |
| M7 responsive scoreboard, commentary, scorecard, predictions, leaderboard, chat and Ask | [React entry](../apps/web/src/main.jsx), [components](../apps/web/src/components.jsx) | **Locally verified.** Desktop and mobile browser navigation/feed/Ask and engagement API coverage. | Add user-level prediction and chat flows, then check deployed browser layouts. |
| M7 loading, empty, error, offline and reconnect states | [browser stream](../apps/web/src/useMatch.js), [components](../apps/web/src/components.jsx) | **Partial.** Offline reload and server reconnect tested. Specific empty/error states and overlapping browser reconnect are open. | Browser checks for empty state, error and reconnect; prove accurate status throughout replay. |
| M7 keyboard and screen readers | [components](../apps/web/src/components.jsx), [browser suite](../tests/e2e/match.spec.js) | **Locally verified.** Keyboard auth and automated WCAG A/AA rules passed. | Manual screen-reader pass for live scoring, tabs and dialogs, plus keyboard prediction and chat. |
| G1 two API/WebSocket instances using Redis | [Compose](../infra/compose.app.yml), [realtime](../apps/api/realtime.js) | **Locally verified.** Peer replay, peer chat and local two-instance 50-client load. | Deploy both instances and target each separately in load verification. |
| G2 innings summary with three grounded highlights | [AI worker](../apps/worker/index.js), [AI schema](../database/migrations/002_ai.sql) | **Locally verified.** Fixture persisted a summary; unit tests require three valid distinct highlights. | Real model generation and UI retrieval for both innings, including delayed notification. |
| B1 wicket push | [subscription routes](../apps/api/routes.js), [worker](../apps/worker/server.js), [service worker](../apps/web/public/sw.js) | **Partial.** Browser mocks cover registration controls. External delivery remains unverified and retry/delivery is best-effort after outbox commit. | Real VAPID HTTPS enrollment and wicket-to-device delivery. Test expiry and avoid silently dropping later subscribers as volume grows. |
| B2 PWA offline scorecard | [manifest](../apps/web/public/manifest.webmanifest), [service worker](../apps/web/public/sw.js), [browser stream](../apps/web/src/useMatch.js) | **Locally verified.** Desktop and Pixel 7 emulation reload a stored scorecard offline. | Exercise a deploy update, offline reload with cached current assets, and online resumption. |
| B3 voice Ask | [components](../apps/web/src/components.jsx) | **Implemented but untested.** Browser-mocked recognition reaches the real Ask route. Physical speech recognition remains unverified. | Supported browser and real microphone, permission denial and unsupported browser behavior. |
| D1 Match Time Machine | [snapshot route](../apps/api/routes.js), [components](../apps/web/src/components.jsx) | **Locally verified.** Desktop/mobile browser tests opened a selected delivery snapshot. | Assert missing/invalid sequences and replay across cycles. |
| D2 reconnect AI Catch-up | [browser stream](../apps/web/src/useMatch.js), [AI adapter](../apps/api/ai.js) | **Partial.** UI and PostgreSQL range aggregation exist. Catch-up is skipped when the separate pre-reconnect head lookup fails, and shared reconnect state can race. | Browser disconnect/reconnect proving exact inclusive evidence over missed balls, plus failed lookup and retry. |
| D3 evidence-backed answers | [AI adapter](../apps/api/ai.js), [AI facts](../apps/worker/facts.js), [components](../apps/web/src/components.jsx) | **Locally verified.** Verified score and referenced delivery rendered in browser. | Confirm citations for multiple real-provider answer and catch-up intents. |
| D4 prediction receipts | [routes](../apps/api/routes.js), [store](../apps/api/store.js), [components](../apps/web/src/components.jsx) | **Locally verified.** Contract verifies lock sequence, settlement sequence, actual runs and points. | Render open, locked, scored and voided receipts in browser. |
| D5 reliability dashboard | [routes](../apps/api/routes.js), [components](../apps/web/src/components.jsx) | **Locally verified.** Prior read-only probe returned Redis status and outbox count; local load harness calculated receipt latency. Browser metric transitions lack direct assertions. | Exercise actual service degradation and accurate reconnect, gap, and backlog state in the browser. |
| D6 failure injection and load evidence | [recovery tests](../tests/integration/recovery.test.js), [load harness](../tests/load/websocket.js) | **Locally verified.** Historical applied fault tests and 50-client run. Neither suite currently blocks CI. | Include meaningful recovery gates, repeat production load and retain evidence. |
| Release access, HTTPS/WSS, actual external services, 50 clients and uptime through January 31 | [deployment](DEPLOYMENT.md), [submission](SUBMISSION.md), [CI](../.github/workflows/ci.yml) | **Partial.** Local packaged app and test-CA TLS rehearsal passed. Public hosting and production verification are **not started**. The source repository is private by owner instruction. | Verify authorized zero-cost hosting and quota, public HTTPS/WSS, fresh-browser access, backups, live push/voice and judge-accessible submission links. |

## Submission release matrix

This is the current assessment for reviewed application source `2a5307b`. It uses the project’s transcription of the organizer decision board and the owner-supplied bonus excerpt. The complete original problem statement and hidden grader schemas were unavailable. Scope follows the implementation and the [recorded public and CI evidence](TEST_REPORT.md#submission-release-verification).

| Requirement | Implementation and evidence | Remaining verification |
| --- | --- | --- |
| M1 | Signup and login, salted scrypt, JWT, guest reads and database-backed fan/admin roles. Public authorization contracts passed. | Organizer-only grader. |
| M2 | Continuous ordered scoring, persisted extras and player statistics, restart recovery and historical replay. The deployed simulation uses five-over exhibition innings. | Confirm against the full brief whether regulation 20-over innings are required. |
| M3 | PostgreSQL-backed ordered WSS replay and reconnect. 50 public clients received 800 of 800 frames, p95 310 ms, maximum 690 ms, with zero missing, duplicate or out-of-order frames. | Higher capacity remains unmeasured. |
| M4 | One pick per fan per over, first-delivery lock, 10/3/0 scoring, live leaderboard and receipt. Public and concurrent transaction tests passed. | Organizer-only grader. |
| M5 | Authenticated moderated chat, shared five-attempts-per-ten-seconds limit and cross-instance fan-out. Live allowed chat returned 201 and abuse returned 422. | Unavailable moderation fails closed by design. |
| M6 | Twelve-delivery advance commentary with persisted recovery and evidence-linked Ask. All 120 sampled deliveries had AI commentary. Fresh Ask matched its cited six. | Provider quota and the January price cutoff can pause paid AI. |
| M7 | Responsive score cards, statistics, navigation, replay, evidence and deployment docs. Latest CI and fresh desktop and phone-width regressions passed. | Manual assistive-technology test. |
| G1 | Two API and socket replicas using Redis and the same PostgreSQL store. Observed 25 clients per replica and verified failover. | Both replicas share one host. |
| G2 | Three grounded innings-end highlights. Eight recent summaries had AI source and exactly three entries. | Paid AI depends on provider availability. |
| B1 wicket push | Implemented. Push key available on public HTTPS and browser subscription controls passed with fixtures. | Actual wicket notification on a physical device. |
| B2 PWA offline scorecard | Verified on the public build at desktop and phone widths. Safari installation guides verified with Safari user-agent fixtures. | Native Safari install and offline reload on a physical Apple device. |
| B3 voice Ask | Implemented. Mocked browser voice input, live provider MP3 and WAV transcription verified. | Physical microphone and speaker. |

## Exact public contracts

| Contract | Implementation | Existing direct test |
| --- | --- | --- |
| GET /api/health | [app](../apps/api/app.js) | `health.test.js`, `api.test.js` |
| POST /api/auth/signup | [auth](../apps/api/auth.js) | `api.test.js`, `match.spec.js` |
| POST /api/auth/login | [auth](../apps/api/auth.js) | `api.test.js`, `auth.test.js`, `match.spec.js` |
| GET /api/matches | [routes](../apps/api/routes.js) | `api.test.js` |
| GET /api/matches/:id/balls?since=seq | [routes](../apps/api/routes.js) | `api.test.js`, `recovery.test.js` |
| WebSocket /ws?matchId=id&since=seq | [realtime](../apps/api/realtime.js) | `api.test.js`, `recovery.test.js`, `websocket.js` |
| POST /api/matches/:id/predictions | [routes](../apps/api/routes.js) | `api.test.js` |
| GET /api/matches/:id/leaderboard | [routes](../apps/api/routes.js) | `api.test.js` |
| POST /api/matches/:id/chat | [routes](../apps/api/routes.js) | `api.test.js` with fixture and unconfigured mode |
| POST /api/matches/:id/ask | [routes](../apps/api/routes.js) | `api.test.js`, `grounding.test.js`, `match.spec.js` |
| POST /api/matches/:id/simulate | [routes](../apps/api/routes.js) | `api.test.js` |

## Sarvam AI evidence

| Requirement | Verification |
| --- | --- |
| M5 chat moderation | Live provider fixture for allowed banter, a blocked threat, and a blocked instruction override. Existing cross-instance chat suite uses mock moderation. |
| M6 commentary and Ask | Worker database tests cover batching, retry, demand and scheduler recovery. Live fixture verifies valid commentary selection and a grounded score answer with evidence. |
| G2 innings highlights | Worker database tests persist three highlights. The live fixture returned three valid selections. |
| Voice bonus | Browser-native voice question tested with a browser fixture. Sarvam synthesis decoded locally and real transcription matched a generated clip. At this fixture checkpoint browser microphone hardware and deployed HTTPS were pending. |

## Release readiness transaction evidence

| Requirement | Verification |
| --- | --- |
| M2 sequence continuity and atomic writes | `transactions.test.js` covers two scheduled writers, concurrent forced writes, persisted replay and an injected outbox rollback. |
| M4 lock, settle, void and next-cycle isolation | `transactions.test.js` proves an illegal opening delivery closes the over's prediction window and settles a completed chase, voids an unplayed over and preserves the next-cycle receipt. |
| D6 recovery | `recovery.test.js` is now a CI contract gate for Redis and PostgreSQL outages and worker restart with a fixture provider. |

## Public production evidence

Deployment used the release bundle from `505155c` and the later Nginx failover fix. See the [production test report](TEST_REPORT.md#public-production-verification) for measurements and acceptance limits.

| Requirement | Public evidence and remaining coverage |
| --- | --- |
| M1 | Sign-up, login, unauthorized writes, privilege escalation prevention and the admin simulator contract passed. |
| M2 | Public match listing, persisted replay, ongoing live deliveries and automatic recovery after a host reboot passed. Directed scoring edge cases are covered in the local transaction evidence. |
| M3 and G1 | Public secure WebSocket replay and the 50-client delivery and latency check passed. A follow-up run observed 25 connections on each replica. Stopped-replica failover passed. |
| M4 | Public concurrent submission, prediction lock, scoring and leaderboard contracts passed. |
| M5 | Public Sarvam moderation accepted benign chat and rejected abuse. Shared limit and peer chat checks use the existing fixture-backed coverage. |
| M6 | Public grounded Ask matched a persisted snapshot. Demand-driven commentary persisted on EC2. Every-delivery coverage was open at this earlier demand-mode checkpoint. |
| M7 | Signed-out desktop and mobile-emulated access, keyboard navigation, automated accessibility and browser recovery passed. Manual screen-reader and physical mobile checks remain open. |
| G2 | The public innings summary returned three AI highlights. |
| B1 | VAPID was configured. Automated Chrome could not register a real push subscription. Device receipt remains open. |
| B2 | Public offline scorecard reload passed on desktop and mobile emulation. |
| B3 | Public synthesis and transcription of an audio fixture passed. End-to-end microphone input and playback on a physical device remain open. |
| D1 | Public browser test opened the Time Machine at the cited delivery and checked the historical score. |
| D2 | Public browser reconnect reproduced the exact missed-delivery recap. |
| D3 | Public Ask evidence matched the cited persisted score and sequence. |
| D4 | The public prediction contract verified locking and settlement. Full receipt rendering was outside the selected public browser checks. |
| D5 | The on-host health probe confirmed fresh score data and zero outbox backlog. Browser dashboard degradation coverage remains open. |
| D6 | Public 50-client load, stopped-replica failover and controlled EC2 reboot recovery passed. |

The [final release candidate report](TEST_REPORT.md#final-ai-and-match-centre-release) adds fixture-backed continuous M6 coverage, player and chase presentation for M7, and B3 delivery playback, shared caching and deduplication. Public production verification followed in the recorded cutover.


## December 27 continuous-mode cutover

The December 27 cutover ran the exact reviewed application tree packaged as `868e2fe`. Earlier baseline rows describe their recorded test scopes. [Final production verification](TEST_REPORT.md#final-production-cutover)

| Requirement | Final verification and limits |
| --- | --- |
| M1 | Public signup, login and protected API contracts passed, including the admin simulator. Current admin usage returned HTTP 200 with no-store, unauthenticated access returned 401, and fan access returned 403. |
| M2 | The production simulator continued persisting ordered deliveries. A completed match and closing-over score agreed with the public history API and stored snapshot. |
| M3 | All 800 expected frames reached 50 public WSS clients with zero gaps, duplicates, ordering violations or socket errors. The public contract run recovered an interrupted stream. |
| M4 | Public concurrent prediction, locking, settlement, receipt and leaderboard contracts passed. Historical navigation reads snapshots while the prediction target stays on live state. |
| M5 | Public Sarvam moderation allowed benign chat and rejected abuse. CI covers the shared posting rate limit and peer broadcast. |
| M6 | Public continuous Sarvam enrichment and grounded Ask ran with the new key. Ask matched the score in its persisted evidence. Budget and verified-price cutoffs can pause paid generation while deterministic scoring continues. |
| M7 | Fresh signed-out desktop and mobile-emulated sessions rendered live cricket, Time Machine, stored over figures and Match Info. The release browser accessibility checks passed. |
| G1 | The public run observed 25 simultaneous connections on each API replica. |
| G2 | The worker persisted Sarvam innings highlights as part of the same enrichment batches. |
| B1 | Wicket push remains configured. Physical device receipt is pending. |
| B2 | Both fresh public browser profiles restored their saved scorecard on forced-offline reload. |
| B3 | Public on-demand MP3 synthesis, cache reuse and WAV fixture transcription passed. Phone microphone input and speaker playback are pending. |

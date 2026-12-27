# Test report

## Packaged release rehearsal

The two-replica local load, replica shutdown and backup restore measurements are recorded in [Release rehearsal](RELEASE_REHEARSAL.md).

Local verification on December 25, 2026 IST used Node 26, Docker 28, PostgreSQL 17 and Redis 7. The packaged app used Node 24 and Nginx. Production and live provider results appear in the [public verification section](#public-production-verification).

| Check | Result |
| --- | --- |
| Foundation | Supertest health passed. Compose validated, both services became healthy and migration 001 applied. |
| Unit tests | 15 passed across health, legacy hash upgrade, cricket scoring/predictions and grounding. |
| HTTP and WebSocket contracts | 11 passed across two local API processes with the moderation fixture. The unconfigured-provider case was skipped in this run and passed separately against the packaged app. |
| AI worker | Eight grounding unit checks included in the unit total. One BullMQ/real PostgreSQL/Redis integration check passed with an HTTP model fixture. |
| Redis, PostgreSQL, worker recovery | Two clean isolated runs passed in 14.21s and 14.11s. One earlier attempt timed out. The checks exercised Redis loss, database interruption, simulator restart and durable AI backlog recovery. |
| Independent simulation check | 30,000 deterministic deliveries across 502 match cycles reconciled runs, wickets, legal balls and per-over state, with 194 illegal opening deliveries. |
| Production-shaped build | Docker built both APIs, worker and Nginx web image. All services started and migrations completed. Using a test-only CA, Caddy returned HTTPS health and forwarded WSS replay through Nginx. |
| Browser | Ten desktop and Pixel 7 Chromium tests passed for scoring, keyboard signup, Ask evidence, historical snapshots, WCAG A/AA axe scans and offline scorecards. Four additional tests passed with mocked browser speech and push interfaces. Initial React startup and accessible-name defects were fixed before these passing runs. |
| Dependency advisories | npm audit reported zero production vulnerabilities at the local check. |

## WebSocket load

Two local API processes, 25 clients each, ran for 30 seconds. Ten deliveries spanned sequence 32–41, with 500 received frames. There were no missing or duplicate deliveries, sequence violations, socket errors or incomplete clients. Latency measures browser-equivalent client receipt time minus PostgreSQL created_at on the same machine, including replay.

| Instance | p50 | p95 | p99 | Max |
| --- | ---: | ---: | ---: | ---: |
| 1 | 70 ms | 131 ms | 134 ms | 134 ms |
| 2 | 66 ms | 131 ms | 134 ms | 134 ms |

The test used a local network and shared host clock. The production test must include actual network conditions and separate origins for both API replicas.

The Git history scan found no tracked .env files or matches for the current local secret values. Browser-mocked voice and push tests exercise interface behavior and HTTP wiring. Physical microphone recognition and delivery through a real push service still require deployment verification.

## Independent audit

Baseline `8648126`. Independent QA reran the four unit files and all 15 tests passed. The orchestrator reran the socket-free cricket and grounding subset (13 passed). Independent architecture review checked a separate 40,000-delivery seeded scoring run. The fresh disposable integration rerun was blocked by automatic approval's usage limit. Results from earlier integration, load and packaged browser runs remain historical evidence. [Audit evidence and regressions](ENGINEERING_AUDIT.md)

## Optional integration startup correction

Independent QA observed five failing scenarios on baseline, four in the initial matrix and one in the separate malformed-contact rerun, while the valid control passed. After the correction, six integration cases and fifteen existing unit tests passed across five files in 39.10 seconds. Actual API/worker processes, PostgreSQL, Redis, and WebSockets were used. Provider output came from a local HTTP fixture. Push only exercised configuration and API availability. [Review log](REVIEW_LOG.md)

## Browser reconnect correction

The desktop baseline replayed persisted deliveries but failed to show a recap when the reconnect HTTP head lookup was blocked. The corrected packaged stack passed six browser checks in 17.5 seconds. Desktop and Pixel 7 profiles each verified a persisted, contiguous reconnect and recap with exact statistics, legacy WebSocket frames, and recovery from a held initial request. The independent reviewer also exercised a transient head lookup failure and stale socket callbacks with controlled fixtures. Public-network measurements followed in the [public verification run](#public-production-verification).

## AI scheduler recovery correction

The baseline integration left commentary pending after scheduler removal (one control passed, one regression failed). The fixed revision passed 17 unit and disposable PostgreSQL/Redis integration tests. The regression asserts enrichment without worker restart, restored Redis scheduler and global concurrency, and exactly one commentary outbox record. Provider data is fixture-backed. CI now runs this regression explicitly.

## Sarvam integration

The capped live fixture smoke passed commentary selection, three innings highlights, three moderation verdicts, an evidence-backed Ask response, synthesis with local MP3 decode, and transcription of the generated voice fixture. [Provider usage, timing and cost evidence](SARVAM_AI.md)

The focused suites cover key routing, quota pauses, grounding, voice caching and the shared daily budget, WAV validation, and isolated PostgreSQL/Redis commentary scheduling. CI also exercises the production-shaped frontend with mocked voice playback controls.

## Release readiness transaction gates

Four targeted suites passed 14 tests on disposable PostgreSQL and Redis. Two database pools contended for the same scheduled delivery, six forced deliveries committed with contiguous sequences, and an injected outbox failure rolled back the match head, delivery, prediction locks, settlement and voiding. The successful retry settled the illegal chase opener and the next delivery started a new cycle. The recovery suite verified Redis and PostgreSQL interruption and worker restart. Startup and recovery fixtures ran with a dummy inherited Sarvam key and commentary mode disabled in the parent environment to verify fixture isolation.

The first CI run exposed an uncaught checked-out PostgreSQL connection error in the simulator during reconnect. The transaction helper now captures disconnects while it owns the client and evicts failed connections. A failed rollback preserves the original error. Two deterministic unit cases cover these paths. The existing outage scenario remains the end-to-end regression.

## Evidence navigation and Time Machine

Two focused Playwright tests passed against the packaged frontend with desktop and Pixel 7 profiles. The test opens an Ask citation and verifies the referenced runs, wickets and overs against the historical batting score. It waits for the live head to advance, checks that the replay score remains fixed, navigates to adjacent deliveries, and holds a snapshot response while testing Return to live and focus restoration.

## Cached restart catch-up and connection health

The packaged baseline showed a 41-delivery recap after a reload even though the socket began at sequence 42, skipping the missing deliveries in the stream. The fix resumed from the saved sequence 1, replayed 2 through 42 and counted only those deliveries. The next live delivery, 43, remained outside the recap. The cached-reload fixture and the real WebSocket unplug/reconnect test passed in desktop and mobile profiles. Connection health now shows recovered delivery count and the time of the last applied score.

## AWS release bundle rehearsal

Built the tracked source at `505155c` into Linux/amd64 app and web images. The release overlay validated private data-service ports, expected image tags, bounded logs, and Caddy's hostname-only environment. The initial build from a privately extracted archive made package files unreadable to the image's non-root user. Rebuilding with tracked permissions preserved fixed migration startup.

The isolated Compose stack used the prebuilt images, completed migrations and served HTTPS with a local CA. Fifty WebSocket clients connected to one proxied WSS origin and received all 150 expected frames from three committed deliveries. There were zero missing, duplicate or out-of-order frames and zero socket errors. Latencies were 126 ms p50, 134 ms p95, 138 ms p99 and 139 ms maximum. These measurements are from a local rehearsal, with a local CA. Public TLS, AWS deployment and the deployed load run were pending at the time of this rehearsal. [AWS deployment packet](AWS_DEPLOYMENT.md)

## AWS production deployment before public cutover

At the pre-cutover checkpoint the release bundle from `505155c` was running on an Ubuntu 24.04 `t3.small` in Mumbai. AWS confirmed the launched root volume is encrypted 40 GiB gp3 and IMDSv2 is required. Artifact checksums passed on-host. Migrations exited successfully, the loopback reverse proxy returned healthy, and PostgreSQL, Redis, two APIs and the combined simulator/dispatcher/AI worker were running.

The private 50-client hosted test split 25/25 between the EC2 API replicas through SSH tunnels for 30 seconds. All 550 expected frames arrived from 11 committed deliveries. There were no missing or duplicate frames, ordering or socket errors, incomplete clients, or samples over one second. Replica 1 measured p50/p95/p99/max 232/378/432/433 ms; replica 2 measured 232/360/433/433 ms. Public HTTPS and WSS measurements came after this pre-cutover run.

An initial stopped-primary probe exposed a WebSocket opening-handshake timeout while HTTP health still passed. A scoped Nginx connect deadline and peer retry fixed the stopped-replica case. The EC2 retest replayed deliveries 4290 and 4291 over the surviving replica with no duplicates in 3.7 seconds, and the stopped replica was restarted.

The hosted HTTP/WebSocket contract suite passed 9 cases via the private proxy and peer replica. Three cases requiring a temporary admin or a different provider fixture were skipped.

Production Sarvam accepted the allowed chat message (201), rejected an abusive message (422), returned an AI Ask response with delivery evidence, and enriched a persisted delivery after a demand request (202). The innings summary returned three AI highlights. Speech synthesis returned an audio clip. Live physical-microphone and wicket-push receipt remain unverified.

The daily backup timer ran and produced a PostgreSQL dump. An on-host restore into a separate database matched the snapshot's watermark 2 and contained both delivery rows. Off-host transfer remains pending explicit approval of the destination and payload. The five-minute health timer recorded a two-second delivery age, zero pending outbox events, and 11% disk usage. These are point-in-time measurements.

The DNS cutover, public certificate issuance, canonical load run and signed-out browser access are recorded below.

## Public production verification

December 26, 2026. DuckDNS matched the EC2 IPv4 on authoritative and public resolvers. HTTP redirected to HTTPS with status 308. The public endpoint returned 200 on the health route. The trusted Let's Encrypt certificate covers `krikbuzz-live1.duckdns.org` and is valid through March 26, 2027 UTC. WSS reused the public TLS endpoint.

| Public check | Observed outcome |
| --- | --- |
| M1 authentication and authorization | Public API suite passed 10 cases, including scoped admin simulation. A temporary test administrator was demoted afterward. Two fixture-only moderation cases were skipped and actual Sarvam moderation was tested separately. |
| M2 scoring and persistence | Continued to commit ordered deliveries on the public endpoint. After reboot the head advanced from 4605 to 4609, and the reconnect received all four intervening deliveries. |
| M3 and G1 realtime | The 30-second public 50-client run received all 550 expected frames, with zero missing or duplicate frames, ordering violations or socket errors. p50/p95/p99/max were 137/216/279/669 ms. A second 15-second sample confirmed 25 simultaneous upstream connections in each replica and all 250 expected frames. |
| M4 predictions and leaderboard | Public contracts covered concurrent submission, lock, settlement and leaderboard agreement. |
| M5 chat moderation | Live Sarvam returned HTTP 201 for allowed banter and 422 for an abusive test message. |
| M6 and G2 AI | Ask returned an AI answer whose score and cited sequence matched the fetched persisted snapshot. Demand-driven commentary persisted on EC2, and the public innings summary returned three AI highlights. Continuous every-delivery commentary was not exercised. The system was in demand mode for this historical test. |
| M7 responsive and accessible UI | Eight targeted public Playwright checks passed across desktop and Pixel 7 emulation, including automated accessibility. Independent fresh signed-out desktop and mobile-emulated sessions rendered live scores with no JavaScript errors or horizontal overflow. |
| B2 offline PWA | Public browser reload displayed the saved scorecard offline on both viewport profiles. |
| B3 voice Ask | Public synthesis produced a 56,842-byte clip. Public Sarvam transcription matched a generated WAV fixture. Physical microphone and speaker checks remain open. |
| B1 wicket push | VAPID is configured. The real automated Chrome subscription attempt failed before receipt because push registration was unavailable in that environment. Test a physical device separately. |

Public WSS failover with API 1 stopped replayed sequences 4595 and 4596 through the surviving replica with zero duplicates, in 3.16 seconds after the stop. API 1 restarted and both replicas recovered. A controlled EC2 reboot caused transient startup connection errors and HTTP 502s. Public HTTPS/WSS, Docker services and both scheduled jobs recovered without manual restarts.

After reboot, root disk usage was 3.9 GiB of 38 GiB (11%), and Ubuntu reported 1,264 MiB of available memory. A point-in-time Docker sample showed approximately 295 MiB summed container memory and approximately 5% summed CPU, outside the load test. The health probe recorded zero pending outbox events and a one-second-old delivery. Backups ran before and after reboot, with private mode 0600 and a seven-day retention policy. The production runtime file is also mode 0600. No database content was exported off-host.

The AWS API reported an active Free Plan and $100 displayed credits after launch. Charges may post later. The budget estimate through January 31 remains $32.63 baseline or $38.09 with 50 GB of billable egress, below the $70 ceiling under the documented assumptions. [AWS estimate and assumptions](AWS_DEPLOYMENT.md)

Manual acceptance remains for actual wicket push receipt, physical microphone and playback, evaluator access to the private repository, and approval of any off-host backup transfer. The later release superseded this demand-mode configuration.

## Final AI and match centre release

Read-only production inspection confirmed demand acknowledgements followed by batches processing older rows first. The 19:25 UTC request was followed by three 40-delivery batches over roughly two minutes. Production had reached its configured two daily voice syntheses. A contemporaneous sequence of 503 voice responses had no evidence of a provider outage. The previous client only offered audio for the newest delivery and did not refresh corrected commentary on already cached deliveries after reconnect.

The local worker integration run passed 11 cases. A full two-innings simulated match enriched all 60 post-cutover deliveries without a demand key and left the pre-cutover delivery unchanged. Tests also covered three distinct highlights per innings, shared spending reservations, budget reconciliation, and simultaneous audio requests across two service objects sharing Redis. The audio test returned one provider fixture response to both callers and served the next playback from cache. This is fixture evidence.

Twenty-three targeted unit tests passed, including strike changes, legal and illegal extras, bowler figures, last-wicket score, partnership boundaries, moderation and voice. Ten impacted browser cases passed across desktop and mobile, covering live navigation, snapshot evidence, reconnect recap, offline restoration and delivery audio controls. The two initial accessibility failures identified a scrollable commentary list that needed keyboard focus. The focused rerun passed on desktop and mobile after correction.

The revised UI produced no horizontal overflow in desktop, tablet and Pixel 7 browser profiles. Playback of a previously generated Sarvam MP3 fixture advanced the media element in all three profiles. The test selected a delivery other than the latest. This verifies browser playback and per-delivery selection with a fixture response. Candidate key verification, new live provider metering, public continuous commentary coverage and the follow-up 50-client test remain pending.

Screenshots pair the existing public deployment with the isolated release candidate. [Desktop before](evidence/final-release/before-desktop.jpg) · [Desktop after](evidence/final-release/after-desktop.jpg) · [Mobile before](evidence/final-release/before-mobile.jpg) · [Mobile after](evidence/final-release/after-mobile.jpg) · [Tablet after](evidence/final-release/after-tablet.jpg)

Two additional browser regressions passed after disconnect. The browser requested commentary refresh, updated an already rendered delivery with the fixture AI line, and did not replay that ball or move its score cursor.

## Durable AI spending ledger

Local verification passed 19 targeted auth, Sarvam, grounding and transaction unit tests and all 13 AI worker integration tests against disposable PostgreSQL and Redis. Cases covered concurrent reservation and reconciliation, overage accounting, retention of uncertain holds, one persisted warning, campaign and verified-price cutoffs, and admin authorization based on the current database role. A successful voice response records estimated units, while an unsuccessful request retains its full hold. Provider calls used fixtures throughout this test run.

The administrator report marks calls with unsettled telemetry as unreconciled, which includes in-flight calls. It displays application-estimated costs. Existing aggregated usage remains part of the ceiling and does not gain fabricated historical reservation records.

Production Sarvam requires a campaign end and a verified pricing cutoff before admitting paid calls. The focused unit regression removes each setting in turn and verifies that the ledger rejects the call before reaching PostgreSQL.

## Final production cutover

December 27, 2026. The released Linux images use source `868e2fe`, whose tree matches merged `62d2048` from PR #23. Independent architecture review approved the history fix. Local QA compared a completed over's delivery totals with its snapshot. Both focused browser profiles passed completed-match selection and separately labelled wide/no-ball navigation. All three CI jobs passed on the PR and merge main.

The on-host backup succeeded before additive migrations 007 and 008. Both API replicas were rolled individually, then the web and worker containers were recreated. PostgreSQL, Redis and Caddy remained on their existing containers and volumes. The canonical health endpoint returned HTTPS 200 with certificate validation successful. Docker and both scheduled jobs were enabled and active. The post-start host sample showed 4.1 GiB of 38 GiB used, 1,112 MiB available RAM, and four recent private mode-0600 backups. Database dumps stayed on the host.

| Production check | Result |
| --- | --- |
| Fifty-client public WSS run | 45 seconds at 05:24:22 UTC. Both replicas showed 25 active connections. All 800 expected frames arrived for sequences 23376–23391. Zero missing, duplicate, out-of-order or socket-error frames. p50 151 ms, p95 310 ms, p99 633 ms, maximum 690 ms. |
| Public API contracts | 10 passed and two fixture-only cases skipped. Covered temporary admin simulation, interrupted-stream replay, prediction locking, receipts and settlement. The temporary admin role was revoked. |
| History, scorecards and Match Info | Independent signed-out desktop and 390×844 mobile Chrome opened cycle 392 at delivery 23354. Mumbai's 10/0 after 1.0 overs matched the snapshot API. Historical status was in progress, both lineups showed 22 total players, and neither profile overflowed horizontally. Both restored the saved scorecard offline. |
| Actual Sarvam commentary | Continuous cutoff 05:22:59 UTC. Already enriched seven new deliveries in a sample with zero established API connections across the two processes. The first complete post-cutover match, cycle 392, had AI commentary on all 58 deliveries and three persisted AI highlights per innings. A public WSS commentary event for delivery 23418 matched the stored snapshot exactly. |
| Grounded Ask, moderation and voice | Ask's answer matched its cited persisted score. Benign chat received 201 and abuse received 422. Two concurrent requests and a subsequent cached read returned the same 40,542-byte MP3. The ledger recorded one billable TTS request. A WAV fixture transcribed successfully. |
| Admin spending controls | Public usage route returned 401 unauthenticated, 403 for a fan, and 200 with no-store for the temporary admin. The API reported the ₹600 ceiling, ₹500 warning and December 31 18:30 UTC verified-price cutoff. |

Eight pre-cutover canary calls cost an estimated ₹0.11038 at published rates. The first production usage sample recorded eight calls beyond that canary: two Ask, two moderation, two combined commentary/summary batches, one 35-character TTS and one two-second rounded STT. Text usage was 1,807 input and 128 output tokens. Published-rate cost for those eight production calls is approximately ₹0.14260 before GST, or about ₹0.253 including the canary. The PostgreSQL ledger's same-sample conservative estimate was ₹0.321124, including the ₹0.15 canary allowance, with no uncertain reservations at that point. Provider dashboard reconciliation and ongoing worker requests are independent of this sample. [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing)

Through January 31 the measured-token scenarios remain roughly ₹393–₹522 before GST if December prices continue, with two or ten average daily voice cache misses respectively. Sarvam had published December's introductory chat prices only. Paid calls pause at midnight IST on January 1 until verified rates are configured, and scores continue from the simulator. Existing AWS estimates remain $32.63 baseline or $38.09 with 50 GB of billable egress. [AWS assumptions](AWS_DEPLOYMENT.md)

Manual acceptance remains for actual wicket push receipt, phone microphone and speaker, and evaluator access to the private repository. [Submission checklist](SUBMISSION.md)

## Scoreboard layout

Desktop and mobile Chromium each passed the focused scoreboard regression against the locally built web app with fixture match data. The check covers 320, 679, 680 and 1440 CSS pixel viewports, both official crest images and square badge dimensions, full team names, a three-digit score, the yet-to-bat state, the layout breakpoint and horizontal overflow.

The Safari install guide passed in desktop and mobile Chromium with Safari user-agent fixtures, including at 320 CSS pixels. Checks covered the Mac Dock path, the iPhone Home Screen path, icon metadata, keyboard dismissal and return of focus. The system-level install remains a device check.


## Submission release verification

December 27, 2026 IST. Both APIs, web and worker run image source `09fe1c5`. Its Git tree equals reviewed main `2a5307b`. [PR #28](https://github.com/Atharva2710/krikbuzz-live/pull/28) was independently reviewed, all 34 browser tests passed, and [main CI](https://github.com/Atharva2710/krikbuzz-live/actions/runs/52095258909) passed. This submission update adds handover documentation and a public frontend license notice. Scoring, API, worker and browser behavior use the same reviewed source.

| Check | Result |
| --- | --- |
| Public TLS and WebSocket | Public HTTPS health returned 200. The trusted Let's Encrypt certificate expires March 26, 2027 UTC. A new WSS client resumed from the public head and received deliveries 31177 and 31178 in order. The earlier reviewed 50-client production run remains the load evidence. |
| Scoreboard, install and offline | Fresh signed-out Chromium contexts at 1280 and 390 CSS px loaded both official crests, fit the viewport, showed the appropriate Mac Dock or iPhone Home Screen instructions with Safari user agents, and reloaded both teams' saved scorecards offline. OS-level Safari installation remains a physical-device check. |
| Continuous AI and grounding | `AI_PREPARE_AHEAD=true` and continuous Sarvam mode confirmed on the worker. All 120 sampled recent deliveries had AI commentary. The latest eight sample innings summaries each had AI source and exactly three highlights. One bounded public Ask returned AI source and correctly cited the stored six at sequence 31190 in match 522. |
| Moderation, voice and wicket push | Reused the prior live allow/block moderation and synthesis/transcription measurements. Current public API responses advertise voice and a push public key. CI exercised mocked notification controls and mocked browser voice input. Actual wicket delivery, physical microphone and speaker, and native Safari install are pending device checks. |
| Hosting and recovery | Mumbai Free Plan active with $99.51 remaining at observation, and plan expiry after January 31. EC2 system and instance checks passed. 40 GiB encrypted gp3, 34 GiB free on the root filesystem, and 1,074 MiB available RAM. Docker and both systemd timers were enabled. Backup and health services last exited successfully. Four private mode-0600 dumps were present and the latest archive listed 51 restore entries on-host. The existing seven-day retention and prior controlled reboot and restore remain the recovery evidence. |

The shared production AI ledger recorded ₹4.9966 in estimated reservations or charges before the additional Ask probe, with no unreconciled requests at that observation. This is cumulative application telemetry and does not establish actual Sarvam debits. The ₹500 warning and ₹600 ceiling were confirmed. Published Sarvam text prices are introductory through December 2026. Verify January model and voice tariffs in the provider documentation and dashboard before extending the price cutoff. The current paid-call cutoff is January 1 at 00:00 IST. [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing)

The AWS forecast through January 31 remains $32.63 baseline or $38.09 with 50 GB billable egress, against the $70 authorized ceiling. The historic ₹393–₹522 before-GST AI forecast was based on pre-advance token samples and assumed unchanged tariffs. It remains a planning scenario. Re-estimate from the actual 12-delivery traffic mix when January rates are available. AWS availability through January 31 is supported by present credit headroom and monitored operation and depends on continued service and credit availability. [AWS cost assumptions](AWS_DEPLOYMENT.md#estimated-aws-credit-usage)

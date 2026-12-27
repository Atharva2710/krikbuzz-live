# Review log

## Historical delivery through main 8648126

The role files exist under [.codex/agents](../.codex/agents). Session records show native agent invocations with the task names below. The record does not establish that those invocations loaded the named project TOML profiles. The orchestrator used the primary session.

| Participant | Actual assignment | Findings, corrections and evidence |
| --- | --- | --- |
| Frontend implementation agent | Own the React match centre in a separate worktree. | Implemented the match centre and reported desktop/mobile fixture smoke. Reworked the sign-in dialog reset and receipt updates. The final frontend branch head is `318ca31`. |
| AI implementation agent | Own provider, grounding and worker modules in a separate worktree. | Implemented fixture-backed enrichment and identified the short prediction window, the shared proxy rate-limit identity, and the need to guard upgrade URL parsing. The orchestrator extended prediction availability, added void receipts, preserved the forwarded client chain for the intended proxy topology, and used nullable URL parsing. AI worktree head `f6a6e32`. |
| QA agent | Own contracts, recovery, load harness and Playwright in a separate worktree. | Found sparse batter arrays, a missing packaged React runtime import, and a visible/accessibility brand-name mismatch. Corrections populated batter entries, added explicit imports, and aligned the brand text. The initial recovery timeout was recorded. Retests passed. QA worktree head `9ce87bc`. |
| Independent reviewer | Inspect persistence, replay and deployment code. | Flagged stale upstream DNS, missing Redis publish deadline, large replay cost, and receipt refresh gaps. Corrections added Docker DNS resolution, a dedicated publisher deadline, a long HTTP replay concurrency limit, and refresh triggers. The reviewer ran deterministic scoring assertions over 30,000 deliveries. |

Historical changes were integrated in [PR #2](https://github.com/Atharva2710/krikbuzz-live/pull/2) and passed [merged-main CI](https://github.com/Atharva2710/krikbuzz-live/actions/runs/51655399539). Evidence from the implementation stage is distinguished from this audit's new findings below.

## Audit of 8648126

| ID | Severity | Source and finding | Resolution and required verification |
| --- | --- | --- | --- |
| AUD-01 | High | Independent reviewer identified that a successfully installed BullMQ schedule can disappear after total Redis data loss. Scheduler setup retries only after initialization failures. The current fault test interrupts transport and restores the original Redis state. [Scheduler](../apps/worker/index.js#L133) | Open. Reconcile the scheduler after a Redis reconnect or periodically, keeping it idempotent. Replace the isolated cache state while the worker stays alive and assert backlog enrichment resumes. |
| AUD-02 | Medium | Independent reviewer identified overlapping browser reconnect attempts sharing the replay origin, head watermark, timer, and socket handlers. Old callbacks can mutate the active attempt. A failed head lookup also leaves no catch-up watermark. [Browser stream](../apps/web/src/useMatch.js#L77) | Open. Establish one active connection generation, guard callbacks by ownership and test delayed/out-of-order head responses and offline-to-online replay with an exact recap. |
| AUD-03 | High | Orchestrator inspection found that the AI worker processes the same oldest batch after an invalid response, with no smaller retry path. A recurring invalid reaction or highlight can block later deliveries. Redis quota denials, provider pauses and unavailable configurations need distinct evidence. [AI worker](../apps/worker/index.js#L82) | Open. Prove bounded recovery from invalid output and `429`, preserve verified fallback during recovery, and measure backlog movement. Actual daily throughput requires an authorized account. |
| AUD-04 | High | The independent reviewer found that PostgreSQL replay protects ball delivery through missed Redis notices. Chat, leaderboard and enrichment events have different recovery behavior. The client fetches chat and leaderboard on connect, so a subscriber outage during a still-open browser session can leave stale state. [Realtime](../apps/api/realtime.js#L16) · [Client updates](../apps/web/src/main.jsx#L115) | Open. Test what gets lost under subscriber-only interruption and reconcile persisted state where needed. Keep at-least-once outbox semantics explicit. |
| AUD-05 | Medium | WebSocket backlog reads run per viewer, with a batch of 128 rows. The 50-client run mainly exercises live tail delivery and provides limited evidence for concurrent long replay, dead peers or slow clients. [Socket draining](../apps/api/realtime.js#L38) | Open. Measure concurrent replay and healthy live clients under the same load before changing data structures or limits. |
| AUD-06 | Medium | Outbox persistence and publication are atomic with domain state and retryable across transaction failure respectively. A publish before database commit can repeat. Wicket alerts run after dispatch and can be skipped on interruption. [Worker dispatch](../apps/worker/server.js#L34) | Open. Keep push best-effort documented, test representative delivery and expiry, and verify which consumers can tolerate duplicate or missed notification without losing persisted state. |
| AUD-07 | Medium | Indexes exist for ball replay, pending commentary, innings scans, prediction uniqueness, board and chat history. Current evidence covers small data. Void receipts still meet the open index predicate because its condition only checks settlement. Catch-up can scan long sequence ranges. [Core schema](../database/migrations/001_core.sql) · [AI schema](../database/migrations/002_ai.sql) | Open. Run representative PostgreSQL plans and latency checks close to expected retention. Add or revise indexes only where measured, using a new migration. |
| AUD-08 | Medium | `/api/health` is a liveness contract. Compose waits for dependencies at startup, but the HTTP health response cannot show Redis, PostgreSQL, or simulator readiness. [Health route](../apps/api/app.js#L4) | Open. Keep the required response stable. Verify operational readiness from match age and dependent services and document probes used for release. |
| AUD-09 | Medium | Critical fault recovery, AI-worker integration, no-provider chat, and 50-client load evidence came from separate executions. The required CI checks do not run all of these paths by default. [CI](../.github/workflows/ci.yml) | Open. Add deterministic isolated recovery and failure-mode gates. Keep public load verification as a separately recorded deployment test. |
| AUD-10 | Release gate | Hosted HTTPS/WSS, real AI capacity, voice, push, session/device accessibility, and source access for judges have no production evidence. | Open. Follow the deployment checklist, with the repository still private under owner instruction. |

The audit's independent review is read-only. Findings identified by the orchestrator are marked separately. A code-based finding is distinct from a reproduced failing regression. Corrective PRs must include the originating finding, the regression result, independent QA and review, and merged-main CI.

### Additional findings and reproductions

- **AUD-03 reproduction.** Independent QA ran three malformed-response attempts against `enrichBatch()` with two eligible fixture deliveries. All attempts selected the same two sequence IDs and opened zero write transactions. This confirms batch-level lack of progress while rejection persists.
- **AUD-11 · High · Optional integration startup.** Independent architecture review confirmed benign isolated initializer failures for malformed AI endpoint configuration and invalid VAPID values. Both API route setup and worker setup call the provider synchronously. Optional initialization occurs before the score worker starts. A partial VAPID configuration can also advertise a key while the worker sends nothing. Keep score service available, validate optional integrations, and verify disabled capabilities and valid fixture paths with packaged tests. [Provider](../apps/worker/provider.js#L47) · [Worker entry](../apps/worker/server.js#L8) · [Push key route](../apps/api/routes.js#L228)
- **AUD-12 · Medium · Delayed innings highlights.** Independent architecture review found that the worker's default 90-second cadence can finish a previous cycle's summaries after rollover. The frontend selects summaries only for its current cycle and hides them during historical viewing. Preserve completed-cycle highlights and verify a deliberately delayed enrichment after rollover. [Worker scheduling](../apps/worker/index.js#L115) · [Summary lookup](../apps/web/src/main.jsx#L137)
- **AUD-13 · Medium · Web boundary hardening.** The independent reviewer noted that API Helmet policies do not cover the static frontend and that the seven-day bearer token is retained in browser storage. This is a defense-in-depth finding. Add a compatible static CSP and verify it across the deployed response path. Verify trusted proxy headers on the chosen hosting topology. [Static serving](../infra/nginx.conf#L35) · [Session issuance](../apps/api/auth.js#L30)
- **AUD-14 · Medium · Offline shell refresh.** The independent reviewer identified a stable service-worker source and an install-time cached shell. Deploying hashed assets can leave offline navigation on an older shell. Existing offline tests check headings and the saved-score notice. Add a deployment-upgrade test and assert the exact cached numeric score and resumption. [Service worker](../apps/web/public/sw.js#L1) · [Offline test](../tests/e2e/match.spec.js#L114)

## Corrective milestone 1 · Optional integration startup

- **Implementer** used a separate worktree to keep malformed AI provider configuration and unusable VAPID settings from aborting core startup. The patch leaves existing API response shapes in place and uses the same VAPID validation in the API and worker.
- **Independent QA** wrote the process-level startup regressions in its own worktree. The baseline failed on malformed AI and invalid private push keys, and incorrectly advertised partial and mismatched push settings. The valid fixture control passed.
- **Independent reviewer** found that malformed mailto contacts could still pass the first version. The implementer added address validation. The reviewer then verified seven rejected push configurations, three valid signed Web Push request constructions, four rejected AI endpoint overrides, four valid provider fixture requests, and sanitized startup warnings. This used generated keys and fixture requests.
- **Evidence scope** covers startup isolation and configured capability checks. Actual device delivery, production provider operation, Redis scheduler recovery and commentary throughput remain open.

Independent QA ran the fixed API and worker against disposable PostgreSQL schemas and Redis. All six startup cases and 15 unit tests passed (21 tests across five files, 39.10 seconds). Two contiguous delivery frames agreed with persisted replay in each case. The invalid-contact regression also failed on baseline. The CI contracts job now explicitly runs the startup regression against isolated CI services.

## Corrective milestone 2 · Browser reconnect

The main agent finished the preserved implementation and regression work. The independent reviewer verified replay-head retry after a transient database error, continuity through a new commit after the captured head, old-socket callback isolation, interrupted replay and legacy client compatibility. The reviewer identified the held initial request and a test assertion that treated unrelated notifications as ball frames. The bootstrap controller now cancels stale work. The test asserts watermark ordering relative to ball frames. Real local Compose browser verification passed on desktop and mobile.

## Corrective milestone 3 · AI scheduler recovery

The main agent reproduced missing enrichment after removing the BullMQ schedule and global-concurrency metadata while the worker and PostgreSQL remained live. The corrective worker checks for missing scheduler metadata, preserves healthy cadence, and restores the single global consumer limit on recovery. Independent review verified unchanged healthy cadence, a transient Redis read failure, non-overlapping checks and a shutdown guard before scheduler upsert. The final disposable PostgreSQL, Redis and unit run passed all 17 tests. The test uses targeted Redis metadata removal and a local HTTP provider fixture.

## Sarvam integration milestone

QA identified the existing regression suites and bounded the live smoke using the documented 32K chat model, output caps, character limits and clip length. Independent review found that an inherited provider override could route the Sarvam key to a different host and that demand scans could miss delayed innings or let archived work crowd out new balls. The adapter pins Sarvam to its official origin. Demand scheduling now uses indexed paths and reserves at most one slot for an archived ending. A database regression uses a configured batch size of one and verifies demand mode still enriches both a recent delivery and a delayed innings ending. [Live evidence](SARVAM_AI.md)

## Release readiness transaction gates

Independent review found inherited provider configuration could activate billable requests in local fixtures, and Redis cleanup failure could skip PostgreSQL teardown. Fixture processes now clear named provider keys, use explicit fixture commentary settings and isolate their job and model scopes. PostgreSQL cleanup runs even if Redis cleanup fails. The reviewer approved the revised CI, transaction tests and fixture isolation.

After the first CI failure, independent re-review verified the checked-out PostgreSQL client's error listener, connection eviction, and original-error preservation. Both deterministic regression cases passed.

## Offline shell refresh

Independent review identified that a successful maintenance page could replace the previous usable offline shell. Promotion now requires the packaged module entry and cached release assets. A VM regression proves that missing assets or non-app HTTP 200 responses preserve the previous shell. The reviewer approved the implementation and the authenticated cache exclusion test.

## Evidence navigation and Time Machine

Independent review found that a delayed snapshot could reopen historical mode after Return to live, or steal navigation after a tab change. The app now owns and cancels pending snapshot requests and restores focus when leaving replay. The reviewer approved the final code and the held-response browser regression.

## Cached restart catch-up

Independent review confirmed the saved cursor and replay boundary behavior. The reviewer requested a fixture startup poll and validation of stored synchronization timestamps. Both are in the approved diff.

## Public production verification

Independent QA used fresh signed-out desktop and mobile-emulated browser sessions over public HTTPS. Both received contiguous WSS deliveries and rendered the match centre without JavaScript errors. The evidence review found outdated pre-cutover status in the feature matrix, traceability and AWS runbook. The release documentation now dates the prior evidence and links the public results. It identifies actual push receipt and physical voice checks as pending device acceptance.

## Final AI and match centre release

Independent review found three cutover blockers. Reservations excluded the output schema, provider usage above the reservation was omitted from the ledger, and missing settings left some production Sarvam routes uncapped. The revision accounts for schema bytes, reconciles metered overages in PostgreSQL, and requires the ledger on paid production Sarvam paths. Enrichment also adopted the disconnect-safe transaction helper. Independent re-review approved the estimated application cap and identified account-wide provider billing as the reconciliation source.

## Cricket history and production cutover

Independent architecture review approved the bounded history API and immutable score snapshots after the UI was corrected to hide later match results during earlier replay and to stabilize paginated browsing across live rollover. Independent QA verified a locally stored over and signed-out public desktop and mobile replay, Match Info and offline restoration. The production rollout and contract checks used the exact reviewed tree from PR #23. [Measured production results](TEST_REPORT.md#final-production-cutover)

## Submission review

An independent read-only review verified that the stadium and fictional portrait images match the original ImageGen outputs. The official IPL crest source was identified and the owner confirmed public distribution permission. The release notes now link the provenance, the vendored skill attribution and the Lucide and Feather license notices. The public organizer rules corroborate the repository, live URL and three-line description fields. The signed-in form and complete challenge brief remain an owner check.

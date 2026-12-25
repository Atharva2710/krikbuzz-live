# Engineering audit

Baseline `8648126`, the merged match-centre SHA. The source repository is private by owner instruction. The public demo and real provider validation remain outstanding. See [the full traceability matrix](REQUIREMENT_TRACEABILITY.md) for requirements, source files, existing checks, evidence status and missing tests. [Review log](REVIEW_LOG.md)

## Evidence

| Evidence | Result and boundary |
| --- | --- |
| Fresh independent QA rerun | Four test files and all 15 unit tests passed, including Supertest health, hash upgrade, cricket and grounding. |
| Fresh orchestrator reproducibility check | The cricket and grounding subset passed 13 tests in the normal sandbox. |
| Fresh independent architecture check | Seeded scoring simulation checked 40,000 deliveries, 235 illegal opening deliveries, 1,346 innings ends, 673 cycles, 25 ties and 303 early finishes. Verified runs, extras, wickets, legal ball and bowling totals, overs and integer settlement output. This is an engine-level check. |
| Fresh code-based reproductions | Architecture reviewer confirmed malformed optional AI and VAPID configuration can throw during startup initialization. QA confirmed repeated malformed AI output starves later eligible deliveries in the selected batch. |
| Recorded merged-main CI | `verify`, `contracts` and `browser` passed. 15 unit checks, 11 fixture-backed contract checks and 14 desktop/mobile Chromium checks passed. The no-provider moderation test passed separately. |
| Recorded fault and load runs | Recovery passed after an initial timeout, including a final 14.11-second test. The 50-client, 30-second local run received 500 frames with no losses, duplicates or sequence violations and a 134 ms maximum. Cache transport interruption used the same Redis state after recovery. |
| Verification constraints | The initial approval attempt for loopback testing hit a usage limit. Unit tests were later rerun successfully. The separate independent disposable PostgreSQL/Redis/load rerun was blocked at automatic approval and produced no fresh integration evidence. |

The browser coverage includes four mocked push and voice checks. The AI worker and moderation integrations use a deterministic HTTP fixture. Neither provides evidence of an external service, actual device behavior or production availability. [Merged main CI](https://github.com/Atharva2710/krikbuzz-live/actions/runs/51655399539) · [Existing test report](TEST_REPORT.md)

## Architecture assessment

- PostgreSQL is authoritative. The match-row lock, delivery primary key and transaction keep sequence assignment, score state, prediction mutations and outbox insertion together. Each simulator contender checks the persisted last delivery time under the same lock. There is no separate long-held simulator lease. The documented tests restart one worker, so concurrent workers and survivor cadence need direct verification.
- The outbox dispatcher uses a PostgreSQL advisory transaction lock, deletes only after publish, and can retry after failure. Delivery notices wake per-socket ordered database reads. Ball replay is idempotent by sequence. Socket heartbeat and buffer limits exist. Non-ball notification loss and browser reconnect ownership need independent recovery tests.
- Prediction placement and simulation use the same match-row lock. Scoring is guarded by a null settlement sequence and duplicate submission by the unique constraint. Check the data boundary for opening illegal balls and voided unplayed overs. The source contains the needed indexes, with representative-size query plans still open.
- The signed JWT fixes the algorithm and issuer, reloads role from PostgreSQL, and protects writes. The local tests show server-side authorization. Review the deployed proxy and static browser headers before accepting public traffic. Redis provides distributed throttling and moderation fails closed.
- AI enrichment leaves the verified score path independent during steady-state provider errors. Startup config failures can defeat that isolation. After a cache reset, pending PostgreSQL work survives while the Redis scheduler can disappear. The documented default capacity of 100 requests/day and batch maximum of 100 cap throughput at 10,000 deliveries/day before other traffic, below about 28,800 deliveries/day. Provider verification and a measured sustainable capacity plan are release gates.

## Corrective milestones in priority order

| Order | Scope | Acceptance criteria |
| --- | --- | --- |
| 1 | Protect core startup from optional integration configuration (AUD-11) | Normal API/worker boot and continued scoring with malformed AI or incomplete/invalid push settings. Valid configurations still work, invalid push is reported unavailable, existing health/API contracts are preserved, and independent regression checks run. |
| 2 | Recover ordered browser stream and non-ball state (AUD-02/04/05) | Controlled reconnect race, failed head lookup, bounded replay and dead/slow peer tests. Exactly ordered score playback, accurate missed sequence range, and chat/leaderboard reconciliation when Redis notifications are missed. |
| 3 | Recover AI jobs and protect quality/capacity (AUD-01/03/12) | Recreate Redis schedule after empty cache reconnect, continue healthy batches after invalid provider output, prove pause and recovery after quota responses, and display delayed prior-cycle highlights. Confirm real-provider capacity after authorized access becomes available. |
| 4 | Gate transaction and recovery invariants in CI (AUD-07/09) | Two simulators and restart, deterministic illegal-opening lock race, voided and cross-cycle receipts, outbox failure boundary, no-provider chat and opt-in fixture suites run against isolated infrastructure. Record representative query plans and load evidence. |
| 5 | Browser and release hardening (AUD-06/08/13/14) | Exact offline score data across asset upgrades, keyboard and screen-reader checks, compatible static headers, useful deployment readiness probes, production device push and voice checks. Provider/host-dependent verification stays open until authorized access exists. |
| 6 | Public release verification (AUD-10) | Approved host and provider, public incognito HTTPS/WSS and API smoke, real moderation and AI, 50 clients across both deployed instances, backup restore, uptime/cost plan, judge-accessible source and evidence recorded. |

Each corrective milestone requires its own branch and PR, documented acceptance checks, independent QA and review, and merged-main CI evidence. The audit itself introduces no application behavior changes.

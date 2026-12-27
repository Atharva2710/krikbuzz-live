# Feature status baseline

This table records the pre-deployment baseline. See the [current production status by requirement](REQUIREMENT_TRACEABILITY.md#public-production-evidence).

| Requirement | Evidence and current status |
| --- | --- |
| M1 authentication and roles | Implemented. Local contracts passed for auth, role restrictions and the admin-only simulator endpoint. |
| M2 continuous scoring | Implemented. Local persisted replay, match cycles and worker restart verified. |
| M3 dual-instance real-time | Implemented. Local 50-client load and ordered Redis/PostgreSQL recovery verified. Public load verification remains open. |
| M4 predictions and leaderboard | Implemented. Local concurrent insertion, locking, receipt and idempotent scoring contracts passed. |
| M5 chat | Implemented. Local HTTP fixture verified moderation rejection, cross-instance broadcast and rate limits. Packaged stack returned 503 with no provider. The capped live Sarvam smoke passed three moderation examples. Public chat verification remains pending. |
| M6 grounded AI | Implemented. Local worker fixture and grounding tests passed. Live Sarvam smoke selected valid commentary and a grounded Ask response. Sustained quota and public verification remain pending. |
| M7 match centre | Implemented. Desktop and mobile scoring, keyboard auth, Ask evidence, Time Machine and the offline scorecard passed locally. Axe WCAG A/AA scans passed on desktop and mobile. |
| Dual nodes and innings highlights | Two Compose API instances served the same match and fan-out. Three AI-ranked innings highlights exercised locally and during the capped provider smoke. |
| PWA, push and voice | PWA offline scorecard tested in desktop and mobile Chromium. Wicket push and browser speech input implemented and verified with mocked browser interfaces. Sarvam synthesis and transcription passed live fixture checks. Real push receipt and browser microphone hardware remain unverified. |
| Differentiators | Historical snapshots, reconnect catch-up, evidence links, receipts and health data implemented. Local fault and latency measurements recorded. |

Local integration evidence uses project-owned containers and fixtures. The source repository is private by owner instruction. [Sarvam smoke evidence](SARVAM_AI.md) records the authorized provider calls. Public verification followed this baseline.

See [the audit traceability matrix](REQUIREMENT_TRACEABILITY.md) for individual status, code and test references, and the boundary between verified runtime behavior and fixture coverage. The [public test report](TEST_REPORT.md#public-production-verification) records the deployed results.


## Final release candidate

Continuous Sarvam cutoff, reconnect commentary sync, bounded estimated AI spending, per-delivery voice and redesigned live cricket panels are in the release candidate. Consult the [final release verification](TEST_REPORT.md#final-ai-and-match-centre-release) for production status.

## AI spending controls

Configured Sarvam budgets now persist each new reservation until reported usage can be reconciled. Unreconciled holds remain fully charged against the application estimate, including when an API call fails or usage is missing. An admin can read aggregate usage at `GET /api/admin/ai/usage`. Production Sarvam requires both campaign and price-verification cutoffs. Reaching either cutoff blocks new reservations. Coverage is local and fixture-backed. [Budget verification](TEST_REPORT.md#durable-ai-spending-ledger)

## Final deployed release

Paginated Time Machine, deterministic over summaries, and Match Info are live with continuous Sarvam on the approved EC2 stack. The first complete post-cutover match had commentary on all 58 deliveries and three AI highlights per innings. Feature development is frozen. [Final public verification](TEST_REPORT.md#final-production-cutover)

The match scoreboard now groups each official crest with its full team name and score, using paired cards on wider screens and stacked rows on phones. [Layout verification](TEST_REPORT.md#scoreboard-layout)

# Krikbuzz Live contributor instructions

Read PROJECT_CONTEXT.md and docs/PROGRESS.md before resuming. Keep API contracts stable. Use JavaScript, explicit parameterized SQL and PostgreSQL transactions. Keep credentials out of committed files and evidence.

Use isolated worktrees for parallel tasks and agree file ownership before editing. Treat reproducible test results as the verification record. Keep migration files immutable after they ship. Update docs/FEATURE_STATUS.md and docs/TEST_REPORT.md with each verified milestone.

## Corrective milestone gate

Before work starts, the orchestrator announces scope, acceptance criteria, and agent assignments. Use a separate branch and PR for each meaningful correction. The implementation agent owns the patch. Independent QA owns regression design and execution; an independent reviewer examines architecture, correctness and security. The implementer resolves blocking findings, QA and review reverify, then the orchestrator verifies PR CI and checks merged main. Changes cannot rely solely on the author's review. If native agents are unavailable, disclose that and document separate implementation, QA and review passes.

Record genuine assignments, findings, resolutions and measured evidence in docs/REVIEW_LOG.md and map criteria in docs/REQUIREMENT_TRACEABILITY.md. Announce each milestone outcome and next milestone, with local, fixture-backed and production evidence distinctly labeled. Keep existing commits and merged PRs intact.

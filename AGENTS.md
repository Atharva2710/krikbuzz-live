# Krikbuzz Live contributor instructions

Read PROJECT_CONTEXT.md and docs/PROGRESS.md before resuming. Keep API contracts stable. Use JavaScript, explicit parameterized SQL and PostgreSQL transactions. Keep credentials out of committed files and evidence.

Use isolated worktrees for parallel tasks and agree file ownership before editing. Treat reproducible test results as the verification record. Keep migration files immutable after they ship. Update docs/FEATURE_STATUS.md and docs/TEST_REPORT.md with each verified milestone.

## Corrective milestone gate

Before work starts, the main agent announces scope and acceptance criteria. Use a separate branch and PR for each meaningful correction. The main agent plans, implements, tests, debugs, and owns GitHub and release verification. For a critical milestone, assign one independent, preferably read-only reviewer. Resolve blocking findings, obtain independent re-review, then verify PR CI before merging and verify merged main. Use a separate QA agent only for complex or unresolved failures, and only after the reviewer has finished. Keep at most one subagent active. If independent approval is unavailable, leave the critical PR open and disclose the missing gate.

Record genuine assignments, findings, resolutions and measured evidence in docs/REVIEW_LOG.md and map criteria in docs/REQUIREMENT_TRACEABILITY.md. Announce each milestone outcome and next milestone, with local, fixture-backed and production evidence distinctly labeled. Keep existing commits and merged PRs intact.

## AWS release boundary

Use temporary AWS project credentials. Keep the project in ap-south-1 and the Free Plan. Obtain explicit owner approval of the configuration and cost estimate before creating AWS resources. Keep deployment secrets local or on the approved host and exclude them from Git and test output.

<!-- BEGIN AWS Agent Toolkit rules -->
For the new AWS experience, select the existing project and its assigned Region in AWS Settings. Follow the official [AWS Agent Toolkit project guidance](https://github.com/aws/agent-toolkit-for-aws/blob/main/rules/aws-starter-rules.md). Use AWS documentation and matching Toolkit skills when available. The Krikbuzz deployment restrictions above govern all account mutations.
<!-- END AWS Agent Toolkit rules -->

# Krikbuzz Live project context

Build a solo India AI Hackathon Round 2 entry for an always-live simulated cricket match. The deadline is December 27, 2026 at 11:59 PM IST. The public demo should remain online through January 31, 2027, at zero out-of-pocket cost. The technical walkthrough accounts for 50% of the final score. The brief names M1–M7, good-to-have features and three bonuses. Individual feature weights were not supplied.

- M1 authentication and fan/admin authorization.
- M2 continuous persisted cricket scoring and looping match cycles.
- M3 ordered real-time fan-out, replay, reconnect and recovery.
- M4 prediction windows, points and leaderboard.
- M5 persistent moderated fan chat with distributed rate limiting.
- M6 grounded commentary and Ask the match.
- M7 mobile-first accessible match centre.
- Good-to-have and bonuses include dual API instances, innings summaries, offline PWA, wicket push alerts and voice questions.
- Differentiators include historical replay, reconnect catch-up, verified evidence, prediction receipts and a reliability dashboard.

## Stack and architecture

JavaScript, React, Vite, Tailwind, Express, PostgreSQL via pg and explicit SQL, Redis, ws, BullMQ, Zod, JWT, scrypt, Docker Compose, Nginx, Vitest, Supertest, Playwright and GitHub Actions.

The demo match has a stable ID and a contiguous sequence through all cycles. PostgreSQL is authoritative. Each scoring transaction locks the match row, persists the delivery and state, locks or settles predictions, and inserts outbox events. Redis accelerates fan-out. WebSocket recovery reads PostgreSQL by sequence. AI processing is asynchronous.

## Required contracts

- GET /api/health returns `{status:"ok"}`.
- POST /api/auth/signup accepts `{email,password,name}`, POST /api/auth/login accepts `{email,password}`. Both return token and user. Protected actions use bearer JWT.
- GET /api/matches returns the demo match. GET /api/matches/:id/balls?since=seq returns `{balls}` with all newer deliveries through its request snapshot.
- WebSocket /ws?matchId=id&since=seq emits JSON balls with `type:"ball"` and increasing integer `seq`.
- POST /api/matches/:id/predictions accepts innings, over and bucket. Buckets are 0-5, 6-10, 11+. An optional cycle disambiguates a prediction across loops.
- GET /api/matches/:id/leaderboard returns the points table.
- POST /api/matches/:id/chat accepts text. POST /api/matches/:id/ask accepts question and returns answer.
- POST /api/matches/:id/simulate is admin only.

## Current milestone

Foundation and match-centre integration have local verification. The current milestone is engineering audit and corrective hardening. New features are paused. See docs/ENGINEERING_AUDIT.md and docs/REQUIREMENT_TRACEABILITY.md for the evidence and acceptance gates. Production depends on a verified no-out-of-pocket hosting account, DNS/TLS provisioning and an authorized AI provider quota. See docs/PROGRESS.md and docs/TEST_REPORT.md for the branch, evidence and continuation steps.

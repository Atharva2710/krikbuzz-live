# Krikbuzz Live

Follow a continuous cricket exhibition with a live scorecard, ordered commentary and an over-by-over prediction game. Ask questions grounded in the score, compare the fan leaderboard, and revisit completed matches by innings, over, and ball. The live feed includes stored over summaries and on-demand delivery audio.

## Deployment

The release is live on EC2 in Mumbai. Open the [public match centre](https://krikbuzz-live1.duckdns.org/). Caddy serves HTTPS and forwards secure WebSockets. The deployed worker prepares Sarvam reactions 12 simulated deliveries ahead and publishes them with each committed delivery when ready. Background jobs recover missing commentary and generate innings highlights. Voice synthesis runs on demand. The demo uses Mumbai Indians and Royal Challengers Bengaluru identities with fictional player lineups and five-over exhibition innings. See the [AWS runbook](docs/AWS_DEPLOYMENT.md), [current production evidence](docs/TEST_REPORT.md#submission-release-verification) and [Sarvam cutover procedure](docs/SARVAM_AI.md#final-release-cutover).

## Run locally

Use Node 24 or newer and Docker Compose v2. Copy .env.example to .env and fill JWT_SECRET using a value from `openssl rand -hex 32`. The example passwords are for loopback development.

```sh
npm ci
docker compose -f docker-compose.yml -f infra/compose.app.yml up -d --build --wait
```

Open [the local match centre](http://127.0.0.1:8080). The Compose stack runs PostgreSQL, Redis, two API instances, a simulator/AI worker and Nginx. Migrations run before the application services. For Vite development, use the database services alone, then run the API, worker and web scripts in separate terminals. Set PUBLIC_ORIGIN to the Vite origin for the API process.

Configure an authorized AI provider for model commentary and moderated chat. The score, predictions, history and verified match answers can run before the provider is configured. See [AI usage](docs/AI_USAGE.md) for model settings and quota requirements.

## Verify

```sh
npm test
npm run build
bash tests/integration/run-local.sh
E2E_URL=http://127.0.0.1:8080 E2E_VERIFY_OFFLINE=1 npm run test:e2e
```

The integration script expects the local PostgreSQL and Redis containers. Install Chromium with `npx playwright install chromium` before browser tests. Set QA_WITH_LOAD=1 and QA_REQUIRE_UNDER_SECOND=1 on the integration script to exercise 50 clients across two API processes. The moderation provider used in this script is a local fixture.

## Project notes

- [Requirement status](docs/REQUIREMENT_TRACEABILITY.md#submission-release-matrix) and [asset attribution](docs/SUBMISSION.md#attribution-and-publication)

- [Architecture](ARCHITECTURE.md) and [project context/API](PROJECT_CONTEXT.md)
- [Feature status](docs/FEATURE_STATUS.md) and [test evidence](docs/TEST_REPORT.md)
- [Deployment](docs/DEPLOYMENT.md) and [submission checklist](docs/SUBMISSION.md)
- [Walkthrough guide](docs/WALKTHROUGH_GUIDE.md) and [AI attribution](docs/AI_USAGE.md)

[Codebase guide](CODEBASE_GUIDE.md) · [Local production rehearsal](docs/RELEASE_REHEARSAL.md) · [Release checklist](docs/SUBMISSION.md)

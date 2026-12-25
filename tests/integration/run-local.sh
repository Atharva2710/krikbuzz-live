#!/usr/bin/env bash
set -euo pipefail

export DATABASE_URL="${DATABASE_URL:-postgres://krikbuzz:krikbuzz@127.0.0.1:55432/krikbuzz}"
export REDIS_URL="${REDIS_URL:-redis://127.0.0.1:56379}"
export JWT_SECRET="$(openssl rand -hex 32)"
export SARVAM_API_KEY= GEMINI_API_KEY= GROQ_API_KEY=
export AI_PROVIDER=groq AI_API_KEY=qa-test-fixture AI_BASE_URL=http://127.0.0.1:9000/v1
export AI_MODERATION_REQUESTS_PER_MINUTE=60 AI_MODERATION_TOKENS_PER_MINUTE=60000
export QA_URL=http://127.0.0.1:4300 QA_URL_2=http://127.0.0.1:4301 QA_MODERATION=stub
export QA_ADMIN_EMAIL="qa-admin-$(date +%s)-$$@krikbuzz.test"
export QA_ADMIN_PASSWORD="$(openssl rand -hex 16)"

node database/migrate.js
pids=()
trap 'for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done' EXIT
node tests/integration/provider-fixture.js & pids+=("$!")
PORT=4300 node apps/api/server.js & pids+=("$!")
PORT=4301 node apps/api/server.js & pids+=("$!")
AI_PROVIDER= AI_API_KEY= node apps/worker/server.js & pids+=("$!")

for origin in "$QA_URL" "$QA_URL_2"; do
  for attempt in {1..20}; do
    if curl -fsS "$origin/api/health" >/dev/null 2>&1; then break; fi
    sleep 0.25
  done
  curl -fsS "$origin/api/health" >/dev/null
done
curl -fsS -H 'Content-Type: application/json' \
  --data "$(node -p 'JSON.stringify({name:"QA Admin",email:process.env.QA_ADMIN_EMAIL,password:process.env.QA_ADMIN_PASSWORD})')" \
  "$QA_URL/api/auth/signup" >/dev/null
node apps/api/admin.js "$QA_ADMIN_EMAIL"
npm test -- tests/integration/api.test.js
if [[ "${QA_WITH_LOAD:-0}" == 1 ]]; then
  npm run test:load
fi

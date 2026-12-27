# AI usage and operating budget

Codex assisted with project design, implementation, tests and documentation. The product uses a separately configured text-model API for commentary, Ask, catch-up, innings highlights and moderation. Simulator decisions, score updates and prediction points come from application code and PostgreSQL.

## Current production

Sarvam powers continuous commentary, Ask, moderation and innings highlights, with on-demand voice. With `AI_PREPARE_AHEAD=true`, a private 12-delivery simulator buffer supplies model reaction choices for future balls. The commit path renders ready choices with actual facts. A BullMQ job recovers persisted gaps and processes innings highlights. Read the [current architecture](../ARCHITECTURE.md#deployed-history-and-ai) and [production budget evidence](TEST_REPORT.md#submission-release-verification). The design and estimates below record the earlier provider preflight.

## Historical grounding and moderation design

- The simulator commits the delivery before enrichment. The worker sends a batch of committed outcomes to the model and checks the reaction selected for each delivery against an allowed vocabulary for that outcome. The server assembles the commentary line with the recorded bowler, striker and delivery facts.
- At the innings-ending delivery, PostgreSQL supplies completed-innings scores, legal deliveries, boundaries, extras and the highest scoring over. The model selects and orders three distinct facts for that innings. The verified numbers and delivery citations are rendered by the server.
- Ask the match recognizes a defined set of questions about the current score, wickets, boundaries, extras, run rates, target, most recent delivery, leading batters and results. Numeric facts come from the stored match snapshot. Catch-up uses committed rows in the requested sequence range. The model chooses an allowed phrasing style for the resulting fact. The request question never enters the model context. Evidence includes the verified delivery sequence or range. Responses expose the source as `ai`, `verified` or `unsupported`.
- Fan chat posts pass through an actual text-model classification before publication. Direct threats, harassment, hate and attempts to override moderation are blocked. A blocked verdict produces HTTP 422. An unavailable provider, exhausted quota or invalid verdict produces HTTP 503. Cached verdicts are retained in Redis for 15 minutes under a digest of the message and the selected model. Only trusted operators can configure the provider.
- Commentary and summaries use one BullMQ scheduler across workers, with bounded retries and batches. PostgreSQL stores pending delivery work and durable commentary, summaries and outbox events. A restarted worker resumes the earliest pending deliveries. The transaction writes each enrichment and its notification together. A crash after the provider call may repeat that call, while a committed enrichment stays idempotent.

The configured moderation provider receives fan chat text. Groq and Gemini use their own account-specific retention and free-tier data policies. Review the applicable terms before public launch. [Groq data controls](https://console.groq.com/docs/your-data) · [Gemini API terms](https://ai.google.dev/gemini-api/terms)

## Provider settings

- `AI_PROVIDER` accepts `groq` and `gemini`. Use the corresponding `GROQ_API_KEY` or `GEMINI_API_KEY`, or set `AI_API_KEY` with the provider name. The standard models are `openai/gpt-oss-20b` and `gemini-3.1-flash-lite`. Groq moderation defaults to `openai/gpt-oss-safeguard-20b`. Set `AI_MODEL` and `AI_MODERATION_MODEL` after checking model availability and account limits.
- `AI_REQUESTS_PER_MINUTE`, `AI_REQUESTS_PER_DAY`, `AI_TOKENS_PER_MINUTE` and `AI_TOKENS_PER_DAY` configure application caps. A distinct moderation model uses matching `AI_MODERATION_*` caps. Redis atomically reserves the request and a conservative token estimate, then reconciles against the reported usage when available. The application uses UTC day windows. The provider's own quota/reset rules determine actual availability.
- `AI_BATCH_SIZE` defaults to 40 pending deliveries per job. `AI_BATCH_INTERVAL_MS` defaults to 90 seconds. The database remains the record of deliveries when the model lags.
- `AI_BASE_URL` can point at a loopback fixture or a trusted HTTPS OpenAI-compatible endpoint. Leave it empty when using the public provider directly. Keep provider keys in environment secrets and leave billing disabled unless a separate spending decision is approved.

## Capacity through January 31, 2027

At one delivery every three seconds, 38 days produce up to **1,094,400 deliveries**. At the default 90-second cadence, the worker makes about **960 successful commentary batch requests per day** at steady state or **36,480 over 38 days**, before retries, moderation or Ask. A 40-delivery batch provides 33% nominal headroom against the simulator's 30 deliveries per interval. Exact model usage must come from provider telemetry. For planning, 400–1,200 input and 150–650 output tokens per successful batch imply roughly **14.6–43.8 million input tokens** and **5.5–23.7 million output tokens** before traffic from fans. These token figures are estimates.

| Option | Official published terms checked December 25, 2026 | Delivery impact |
| --- | --- | --- |
| Groq free | GPT-OSS 20B lists 100 requests/day and 200,000 tokens/day. Safeguard has its own 100 requests/day, 3 requests/minute and 2,000 tokens/minute. [Limits](https://console.groq.com/docs/rate-limits) | The free text quota cannot sustain the default 960 commentary batches/day. Moderation quota also bounds new chat messages. |
| Gemini developer free | Flash-Lite has a free tier. Active request and token caps depend on the project and model. AI Studio shows the effective quotas. [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Limits](https://ai.google.dev/gemini-api/docs/rate-limits) | Check at least 960 daily batch calls plus interactive traffic and test the available token limits before assigning full commentary coverage. |
| Sarvam trial | The published signup balance is ₹100, with introductory Sarvam 105B rates of ₹10 per million input tokens and ₹25 per million output tokens. [Pricing](https://www.sarvam.ai/api-pricing) | At the planning range, commentary alone would consume about ₹283–₹1,031 before other features. Sarvam has no native adapter configured. |

No live provider credentials were available for this milestone. A local HTTP fixture exercises the protocol and writes. Provider quality, coverage and availability through January 31 remain pending a live test with the authorized account. With an absent or limited provider, verified scores and evidence-backed fallback answers continue, AI enrichment may accumulate a backlog, and new chat posts require a cached passing verdict or an available moderator.

## Sarvam deployment preflight

Sarvam is the intended next provider. The current runtime supports Groq and Gemini. Its configurable base URL still uses the provider's existing request options, so an endpoint change alone does not establish Sarvam compatibility. Keep the provider boundary in `apps/worker/provider.js`. Validate the Sarvam v2 chat-completions endpoint, its subscription-key header, supported model and token fields, structured JSON response, finish reasons and usage reporting. Continue grounding commentary, summaries and Ask in committed delivery data. The moderation prompt needs a real accepted/blocked/invalid-verdict check before chat is enabled.

The owner has a key and available credits. Store the key in the approved runtime secret file once the Sarvam adapter is ready. Confirm the plan's request and token limits, balance and expiry, then measure one representative batch before scheduling around 960 daily calls at the existing cadence. Keep scores and verified fallback available until that check passes. [Sarvam chat reference](https://docs.sarvam.ai/api-reference/chat/chat-completions-v2) · [Sarvam authentication](https://docs.sarvam.ai/api-reference/authentication) · [Sarvam rate limits](https://docs.sarvam.ai/api/getting-started/rate-limits)

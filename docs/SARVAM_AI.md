# Sarvam AI setup and verification

Set `AI_PROVIDER=sarvam` and `SARVAM_API_KEY` in the ignored project `.env`. Rotate the key there and restart the API replicas and worker. `AI_MODEL` and `AI_MODERATION_MODEL` can override the default `sarvam-105b-conversations`. Clear stale model overrides when switching providers. Sarvam requests use the fixed official endpoints and the subscription-key header. The chat model has a 32K context and no reasoning tokens. Published pay-as-you-go limits are 60 chat requests/minute and 150 speech REST requests/minute per API. Confirm the account's effective limits in the dashboard. [Chat API](https://docs.sarvam.ai/api/token-factory/chat-completions) · [Model](https://docs.sarvam.ai/api/token-factory/models/sarvam-105b) · [Limits](https://docs.sarvam.ai/api/getting-started/rate-limits)

Sarvam defaults to `AI_COMMENTARY_MODE=demand`. The feed's request button renews an expired three-minute shared demand window. While demand is active, the worker scans recent deliveries and reserves at most one batch slot for a delayed innings ending. Continuous mode is an explicit configuration choice and retains shared request/token limits. Use `off` to disable commentary and highlights generation while testing Ask or chat separately. Keep production mode undecided until the credit envelope is agreed.

Set `SARVAM_VOICE_ENABLED=true` for on-demand Bulbul playback of a stored commentary line or verified delivery text. Clips are cached for an hour. Set `SARVAM_STT_ENABLED=true` to send an explicitly requested recording of at most five seconds to Saaras. Review or edit its transcript before sending an Ask question. Browser speech recognition remains available when Sarvam transcription is disabled or fails. Both flags default to false. The current global daily defaults are 10 TTS clips and 20 transcriptions, even with two API replicas. [TTS](https://docs.sarvam.ai/api-reference/text-to-speech/convert) · [STT](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe)

## Controlled live smoke on December 25, 2026

The one-shot smoke allowed six chat attempts at most, one TTS clip of at most 200 characters, and one STT clip of at most five seconds. It issued five chat requests and one request to each voice API. No retries. The published-rate upper bound was under ₹3 before tax. The chat model returned 554 input and 40 output tokens across five HTTP 200 responses. The 20-character spoken clip decoded as MP3 and was 1.25 seconds long. Saaras transcribed that generated clip as expected.

| Check | Result | Response time |
| --- | --- | ---: |
| Grounded commentary selection and three distinct highlight selections | Pass | 357 ms |
| Clean banter, explicit threat, moderation-instruction injection | All three expected verdicts | 89, 175, 104 ms |
| Grounded score and delivery evidence from a fixture snapshot | Pass | 92 ms |
| Bulbul synthesis and local MP3 decode | Pass | 735 ms |
| Saaras transcription of the generated fixture clip | Pass | 232 ms |

Metered-price estimate was about ₹0.08 before tax. The provider returned token usage. Voice cost is derived from character count and audio length. Actual account-credit debit needs the Sarvam billing dashboard. The live checks exercised provider calls and app validation with fixtures. They did not verify a public deployment or microphone hardware.

## Operating estimate through January 31

Illustrative daily mix assumes 500 input and 60 output tokens per completed chat request, two TTS clips of 80 characters, and five STT clips of five seconds each. Starts December 25, counts 38 inclusive days, and excludes taxes. Chat rates of ₹10 input and ₹25 output per million expire December 31. January values project the same rates for comparison and must be recalculated when January pricing is confirmed. Voice costs use the published pay-as-you-go rates of ₹3 per 1,000 Bulbul v3 characters and ₹0.49 per minute of Saaras audio. [Pricing](https://docs.sarvam.ai/api/getting-started/pricing)

| Scenario | Daily chat calls | Daily | January (31 days) | Dec 25–Jan 31 |
| --- | ---: | ---: | ---: | ---: |
| Demand example | 30 | ₹0.88 | ₹27.25 | ₹33.41 |
| Higher usage at the default shared chat request ceiling | 100 | ₹1.33 | ₹41.36 | ₹50.70 |

These are usage scenarios. With ten daily TTS misses at the 240-character cap, TTS alone could cost ₹7.20/day. Tune the voice cap or leave voice disabled if it is outside the approved demo allocation.

## Release benchmark on December 26

The original 40-item request returned HTTP 200 but the worker deferred invalid content. That attempt used 642 input and 98 output tokens (₹0.00887). The worker then requested a strict JSON schema from Sarvam with one reaction per delivery and three choices per innings ending. It still validates every selection before writing to PostgreSQL.

A seeded run committed 100 deliveries through the application store and enriched them using the actual worker on disposable PostgreSQL. Three requests covered **40, 40 and 20 deliveries**, including three innings endings. All 100 commentary lines retained the exact text derived from the persisted deliveries, with 14 distinct reactions. All three innings summaries had three distinct facts. A repeat worker scan generated no new provider requests. Response times were 1,049, 291 and 311 ms. These provider timings cover a sample of three.

The successful run used **1,799 input and 242 output tokens** (17.99 and 2.42 per delivery on average, including prompt overhead and summaries) and cost **₹0.02404 per 100 deliveries** at published rates, or **₹0.2404 per 1,000** at the same sample mix. Including the initially rejected batch brings the additional benchmark estimate to **₹0.03291** before tax. The exact additional dashboard debit is pending. The prior ₹0.08 smoke debit and 99.92 remaining credits were confirmed by the project owner before this benchmark.

The published-rate upper bound for the four actual attempts was below ₹1.43 before tax, assuming 32,768 input tokens and up to 1,120 output tokens per request. There were zero automatic live retries. Provider throttling and malformed-output recovery remain covered in fixture tests. [Sarvam structured outputs](https://docs.sarvam.ai/api/token-factory/chat-completions#structured-outputs-json)

The simulator's 2.9-second minimum plus its 100 ms polling cadence yields roughly **28,800–29,800 deliveries per day** in steady state. At a 90-second AI scan, continuous mode needs around 960 batches per day. The 20- and 40-delivery samples imply about 580 input and 76 output tokens for an illustrative 31-delivery batch. The scenarios below use that typical batch, a 2% extra paid-attempt allowance, and ₹0.88/day for 30 interactive chat calls plus sample TTS/STT usage as above. They assume 37 calendar days from Dec 26 through Jan 31 and keep December chat rates for comparison.

| Use through Jan 31 | Batches/day | Estimated daily | January | Dec 26–Jan 31 |
| --- | ---: | ---: | ---: | ---: |
| Continuous coverage | 960 | ₹8.42 | ₹261 | ₹312 |
| Demand example | 30 | ₹1.11 | ₹34.6 | ₹41.3 |

The default application request allowance of 100 per day is shared with interactive chat and cannot sustain continuous coverage. Even with a higher configured allowance, the modeled continuous cost exceeds the remaining credits. Keep demand mode for the current credit envelope and label verified fallback deliveries clearly. Under demand mode, AI commentary coverage depends on fan requests and available quota, so full every-delivery M6 coverage remains open. January tariffs and actual traffic could change either estimate. [Current Sarvam prices](https://docs.sarvam.ai/api/getting-started/pricing)

The metered harness is `tests/load/sarvam-benchmark.js`. It requires an explicitly isolated loopback PostgreSQL database, the private key in the process environment and `SARVAM_BENCHMARK=1`. It allows three calls with no retries. Check current model pricing and obtain a fresh budget before running it again.

## Final release cutover

The existing production release served demand mode. On December 26, the 19:25:20 UTC request returned 202, and scheduled jobs at roughly 19:25:35, 19:26:35 and 19:27:35 enriched 40 deliveries each. The old demand scheduler selected older eligible rows first. The acknowledgement confirmed a demand window, and newly displayed balls could still show verified commentary while that backlog drained. Cached browsers also lacked a way to recover commentary added to deliveries already under their replay cursor. For voice, the daily Redis tally had reached the configured two clips. Nginx recorded a successful voice response earlier and five subsequent 503 responses.

The revised release prefers recent rows in demand mode. Continuous mode requires a fixed UTC `AI_CONTINUOUS_SINCE` and valid shared PostgreSQL spending settings. Set the cutoff once at release and retain it across restarts. The worker selects only new or eligible deferred deliveries, independently of fan connections. Sarvam selects structured reactions and innings highlights. The application renders the result with authoritative score, chase and partnership context. The model receives no freedom to invent shots or milestones. Invalid outputs defer up to three times before the app retains its verified fallback. Reconnecting browsers request the commentary state of up to 72 recent cached deliveries.

The voice endpoint uses shared Redis daily admissions and caches generated MP3 for an hour by match, delivery, text version, language, speaker and model. A duplicate waits for the first request's cache result. Each clip has a size cap, and daily misses have a configured ceiling. Ask answers use the browser's on-demand speech synthesis, with no additional Sarvam TTS request.

### Credit model and controls

At the current December price of ₹10 input and ₹25 output per million chat tokens, an illustrative 29,800 deliveries/day at 26 input and 2.42 output tokens each costs about ₹9.55/day for commentary and batched innings summaries. This uses an assumed input increase over the earlier 17.99-token live sample for the extra structured context. Adding 2% for shortfall and retries, 30 interactive calls at 500 input and 60 output tokens each, two 150-character Bulbul v3 clips, and five five-second Saaras recordings gives approximately ₹11.04/day, ₹342 for 31 days and ₹397 for the 36 inclusive days from December 27 through January 31. With ten such audio cache misses daily the same scenario is about ₹14.64/day or ₹527 through January 31. Prices are before tax. December's chat tariffs are introductory and the published table gives no January rate. These are scenarios, and the expanded payload still needs a real candidate-key measurement. [Sarvam pricing](https://docs.sarvam.ai/api/getting-started/pricing)

Production Sarvam requires the same `AI_BUDGET_SCOPE`, `AI_BUDGET_RUPEES` and conservative model prices on both APIs and the worker. PostgreSQL serializes reservations and records estimated charges by operation, with warnings at 70%, 85% and 95%. Text calls reconcile returned token counts. TTS character counts and STT clip seconds are app estimates. Tokens for innings summaries generated in a commentary batch share that response's usage and are identified as a combined category. Missing usage keeps the conservative reservation. The application cap governs its own requests. Sarvam's dashboard is authoritative for account debits, taxes, current quota, credit expiry and other projects using the same balance. [Billing](https://docs.sarvam.ai/api/platform/billing) · [Rate limits](https://docs.sarvam.ai/api/getting-started/rate-limits)

### Candidate key and rollback

1. Put the candidate key in the protected local terminal file supplied to the operator, outside the repository. Confirm available credits, expiry and the authorized spend ceiling in Sarvam's dashboard. Keep the current production key in the existing protected runtime file until the candidate passes one bounded text check, one synthesis check and one transcription check.
2. Build and test the release images in isolation. Take the normal on-host database backup before applying additive migration 007. Record the old image tags. Keep a mode-0600 copy of the current host runtime file under restricted operator control. Keep all dumps on the host.
3. Transfer the credential through the existing SSH session without command-line arguments or echo. Set a fixed UTC cutoff, shared ledger scope and budget. A 90-second batch interval requires about 960 worker scans/day. Reconcile chat request and token limits with the account and reserve headroom for interactive calls. Configure TTS and STT daily maxima separately.
4. Smoke-test API, browser and AI while rolling each API replica and then the worker and web image. Observe a complete simulated match, provider usage, pending count and lag after the cutoff. Repeat the public 50-client run before declaring production ready. For rollback, restore the old image tags and protected runtime file and recreate the affected services. Retain the additive migration and ledger so spent budget and score data survive rollback.

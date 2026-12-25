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

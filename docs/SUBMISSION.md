# Hackathon submission

## Three-line description

Krikbuzz Live is an always-running cricket match centre with live scores, ordered reconnect replay and fan predictions.<br>
Fans can explore any past delivery, compete on the leaderboard and read answers grounded in match evidence.<br>
PostgreSQL preserves the score, receipts and replay across match cycles, while background AI adds commentary and moderation.

## Checklist

- [ ] Judge-accessible source repository under Atharva2710. The repository is currently private by owner instruction; the original brief requires public source.
- [x] Architecture, API contract, AI attribution and walkthrough documentation.
- [x] Local packaged stack, 50-client test, replica failover and backup restore. See [rehearsal results](RELEASE_REHEARSAL.md).
- [x] [Public HTTPS URL](https://krikbuzz-live1.duckdns.org/) opened in fresh signed-out desktop and mobile-emulated browser contexts.
- [x] Public API contracts and reconnect/replay verified, including temporary admin simulation.
- [x] Capped live Sarvam benchmarks for commentary, Ask, moderation, innings highlights and speech.
- [ ] Verify candidate Sarvam credentials and available credits, set the approved spending cap, and measure continuous-mode public coverage and load after cutover. Confirm January pricing.
- [ ] Actual wicket push receipt and physical-microphone test. Public Sarvam synthesis and fixture transcription passed.
- [x] Fifty simultaneous WebSocket clients measured across both EC2 API instances through SSH tunnels.
- [x] Fifty simultaneous public WSS clients measured through the canonical hostname, with both replicas observed.
- [x] Free Plan status, credit estimate, volume headroom, and on-host backup schedule checked. Actual accumulated charges require billing reconciliation.
- [ ] Authorize an off-host backup destination before exporting production data.
- [ ] Submit the form after the owner reviews the links.

[Public deployment evidence and remaining manual checks](TEST_REPORT.md#public-production-verification)

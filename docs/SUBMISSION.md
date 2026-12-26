# Hackathon submission

## Three-line description

Krikbuzz Live is an always-running cricket match centre with live scores, ordered reconnect replay and fan predictions.<br>
Fans can explore any past delivery, compete on the leaderboard and read answers grounded in match evidence.<br>
PostgreSQL preserves the score, receipts and replay across match cycles, while background AI adds commentary and moderation.

## Checklist

- [ ] Judge-accessible source repository under Atharva2710. The repository is currently private by owner instruction; the original brief requires public source.
- [x] Architecture, API contract, AI attribution and walkthrough documentation.
- [x] Local packaged stack, 50-client test, replica failover and backup restore. See [rehearsal results](RELEASE_REHEARSAL.md).
- [ ] Public HTTPS URL opens in an incognito window.
- [ ] Exact routes and reconnect behavior verified at the public URL.
- [x] Capped live Sarvam benchmarks for commentary, Ask, moderation, innings highlights and speech.
- [ ] Approve the production commentary mode and recheck January provider pricing and quota.
- [ ] Live wicket push and supported-browser voice verified.
- [x] Fifty simultaneous WebSocket clients measured across both EC2 API instances through SSH tunnels.
- [ ] Fifty simultaneous public WSS clients measured through the canonical hostname.
- [ ] Production deployment cost, retention and expiration verified.
- [ ] Submit the form after the owner reviews the links.

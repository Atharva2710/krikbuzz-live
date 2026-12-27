# Hackathon submission

## Form handover

The public organizer rules specify a GitHub repository link, a deployed link and a three-line description. The signed-in form and the full original problem statement need checking in the organizer portal. The project record and event homepage indicate December 27. The public rules page lists December 26. Follow the cutoff shown on the signed-in submission page. [Organizer portal](https://indiaaiopen.acciojob.com/) · [Official rules](https://acciojob.com/aiopen/rules) · [Event homepage](https://acciojob.com/aiopen)

| Field | Value |
| --- | --- |
| Project | Krikbuzz Live |
| Source | [github.com/Atharva2710/krikbuzz-live](https://github.com/Atharva2710/krikbuzz-live) |
| Live app | [krikbuzz-live1.duckdns.org](https://krikbuzz-live1.duckdns.org/) |
| Application source | Reviewed application snapshot `2a5307b`, originally packaged as `09fe1c5`. |
| Description | Use the three lines below. |

Krikbuzz Live is an always-running simulated cricket match centre with live scores, ordered reconnect replay and over-by-over fan predictions.<br>
Fans can replay past matches, compete on the leaderboard and ask questions whose answers link to the recorded deliveries.<br>
Sarvam adds asynchronous commentary, moderation, innings highlights and voice while PostgreSQL preserves the scorebook and prediction receipts.

## Submission checklist

- [x] CI and reviewed source checked against production. [Current production verification](TEST_REPORT.md#submission-release-verification)
- [x] Public HTTPS/WSS, signed-out desktop and phone-width browser checks, 50 public clients across both replicas, replay, failover and previous reboot recovery.
- [x] Continuous ahead-of-time commentary, evidence-linked Ask, moderation, highlights and service-side voice evidence recorded. [Requirement matrix](REQUIREMENT_TRACEABILITY.md#submission-release-matrix)
- [x] Offline scorecard reload verified on the latest public build.
- [x] AWS Free Plan, credit headroom, encrypted disk, backup timer, health timer and restart settings verified.
- [x] The owner authorized repository publication and confirmed permission for the official team crests.
- [ ] Confirm native Safari web app install, actual wicket notification receipt, and physical microphone and speaker.
- [ ] Check the signed-in organizer form, confirm the required match format and exact deadline, and submit after owner review.
- [ ] Check January Sarvam prices and available credits before renewing the verified-price cutoff. Paid calls will pause at January 1, 00:00 IST under the current cutoff.
- [ ] Obtain approval for any future off-host backup transfer. Existing verified backups are kept on-host.

## Attribution and publication

- Mumbai Indians and Royal Challengers Bengaluru crests are official team assets sourced from IPL. The project owner confirmed permission for public use and repository distribution. The teams are shown in an unofficial simulation using fictional lineups. [Mumbai Indians](https://www.iplt20.com/teams/mumbai-indians) · [Royal Challengers Bengaluru](https://www.iplt20.com/teams/royal-challengers-bengaluru)
- The generic stadium background and fictional player portrait illustrations were created with OpenAI ImageGen. The Krikbuzz app mark and launch icons were created for this project.
- Codex assisted implementation and verification. Sarvam provides runtime text and voice generation. [AI attribution](AI_USAGE.md) · [Sarvam output licensing](https://docs.sarvam.ai/api/getting-started/commercial-licensing)
- Lucide and Feather copyright and permission notices are included in the [frontend notices](../apps/web/public/third-party-notices.txt). Vendored [skills and their notices](../.agents/skills) retain upstream attribution, including the [Forrest Chang guidelines based on Andrej Karpathy’s observations](https://github.com/multica-ai/andrej-karpathy-skills). Dependency versions are pinned in [package-lock.json](../package-lock.json).

[Technical walkthrough](WALKTHROUGH_GUIDE.md) · [Architecture](../ARCHITECTURE.md)

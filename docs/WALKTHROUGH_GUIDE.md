# Technical walkthrough

The project decision record allocates 20 minutes for the walkthrough. Use the [live match centre](https://krikbuzz-live1.duckdns.org/) and the cited production records. Keep live fault injection out of the public demo.

## How does a reconnecting fan receive missed deliveries?

The simulator increments the match cursor under the same PostgreSQL row lock that stores the ball, prediction updates and outbox event. The worker dispatches after commit. Redis wakes each subscribed API replica so it drains durable rows in ascending sequence from each socket’s cursor. A shared database head poll also wakes lagging sockets when pub/sub events are missed. [Score transaction](../apps/api/store.js) · [Outbox dispatcher](../apps/worker/server.js) · [WebSocket drain](../apps/api/realtime.js)

The browser reconnects with its last applied sequence, including after a cached reload. It requests an optional replay watermark. It applies contiguous deliveries through that captured head, deduplicates by sequence, and returns to live as subsequent balls arrive. Heartbeats and a 512 KiB per-socket buffer limit bound dead or slow connections. Demonstrate by going offline for a few deliveries and comparing the catch-up range with the linked stored snapshots. [Browser cursor and replay](../apps/web/src/useMatch.js)

## How do we prevent AI from inventing statistics?

The cricket engine and SQL calculate the numbers. Ask matches documented intents, reads committed statistics, and associates the answer with exact delivery evidence. Sarvam chooses an allowed answer format. The server renders the actual facts. Ambiguous and unsupported questions offer supported alternatives. [Ask implementation](../apps/api/ai.js) · [Grounding tests](../tests/unit/grounding.test.js)

The worker privately simulates 12 outcomes ahead and asks Sarvam to select a bounded reaction index for each. At commit it renders that choice against the authoritative ball. Missing or invalid reactions fall back to verified text with recovery eligibility. Innings highlights use three distinct indexes into a database-derived candidate list. Demonstrate with “Who hit the latest six?” and open the cited ball. [Advance buffer](../apps/worker/advance.js) · [Fact renderer](../apps/worker/facts.js) · [Innings and recovery worker](../apps/worker/index.js)

## What breaks first at 100,000 simultaneous fans?

The first explicit gate is 500 WebSockets per API replica, so the two replicas start rejecting new upgrades at roughly 1,000 balanced viewers, potentially earlier on one replica. Under a higher cap, this single host would be constrained by connection memory, CPU, proxy and network capacity, and per-socket PostgreSQL replay reads, particularly during reconnect surges. At 2 KB every three seconds, 100,000 fans imply about 67 MB/s of ball payload before overhead. This is a sizing estimate. [Upgrade and buffer limits](../apps/api/realtime.js) · [Deployment topology](../ARCHITECTURE.md)

Keep one serialized writer per match and a durable sequence. At larger scale, fan out each committed ball once per gateway or region, add a bounded recent replay buffer with durable history behind it, and rate-limit and stagger reconnects. Scale gateways separately from the write path across hosts and availability zones. Measure steady fan-out, restart storms, replay queries and egress before claiming capacity. Observed production capacity was 50 simultaneous clients, 25 per replica, 800 delivered frames, p95 310 ms and 690 ms maximum. [Measured production results](TEST_REPORT.md#final-production-cutover)

## Suggested demo order

1. Open live and place an over prediction. Show the locked and settled sequences in its receipt.
2. Disconnect and reconnect the browser. Compare the recovered sequence range with Match Time Machine.
3. Ask a grounded question and open the cited ball. Show the advance commentary path and the verified fallback.
4. Open the saved scorecard offline. Use the browser and device verification evidence for push and voice.
5. Show the measured load results, current operating budget and single-host failure boundary.

[Current release evidence](TEST_REPORT.md#submission-release-verification) · [Requirement matrix](REQUIREMENT_TRACEABILITY.md#submission-release-matrix) · [Submission handover](SUBMISSION.md)

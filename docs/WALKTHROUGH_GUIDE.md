# Walkthrough guide

Follow one delivery from a state transition through the SQL transaction, the outbox, Redis and the WebSocket browser cursor. Disconnect a browser and explain the replay boundary. Open the prediction receipt for the same over and identify the locking and settlement sequences. Trace an Ask response to its statistics and delivery references. Demonstrate a provider outage with score delivery still running.

Bring the latest test report, public links, AI attribution, storage and token estimates, and known limitations. Expect questions on row lock order, Redis outages, prediction races, idempotency, partial overs and what the AI provider can see.

For the audit walkthrough, distinguish SQL commit guarantees from Redis notification delivery. Explain that browser and API tests use two local instances, show the fixture-backed provider lifecycle and cite the recorded load report. Show the startup isolation, reconnect and scheduler recovery evidence. Open the bounded Sarvam benchmark and explain why continuous coverage exceeds the current credit envelope. [Requirement traceability](REQUIREMENT_TRACEABILITY.md)

## Rehearsal sequence

1. Open the live match and make a prediction for the next over. When the first delivery lands, point to the receipt's locked sequence.
2. Disconnect a browser while the simulator keeps playing, then restore connectivity. Compare the reported missed range with persisted deliveries and inspect its score facts.
3. In the disposable Compose project, stop one API replica after a known ball. Reconnect through Nginx using the last accepted sequence. Restart the stopped replica and check its health.
4. Use the CI recovery fixture to show Redis and PostgreSQL interruption and worker restart. Use the AI fixture for quota and malformed results. Read the persisted score while commentary falls back to verified facts.
5. Show the 50-client report and the optional larger samples. Explain that these loopback measurements precede the required deployed 50-client run. End with a restore into a separate database and compare its head and row count.

[Measured local rehearsal](RELEASE_REHEARSAL.md) · [Sarvam benchmark](SARVAM_AI.md) · [Submission checklist](SUBMISSION.md)

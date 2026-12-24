# Decisions

- Keep the project JavaScript-only with a small single-repository topology.
- Use a single row lock per match to serialize writes that affect prediction eligibility and scoring. Bound the demo to one authoritative stream.
- Store a score state per delivery to provide directly addressable historical snapshots.
- Keep chat closed when the moderation provider or distributed rate limit is unavailable.
- Bind local containers to ports 55432 and 56379 to avoid interfering with the existing PostgreSQL on 5432.

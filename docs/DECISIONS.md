# Decisions

- Keep the project JavaScript-only with a small single-repository topology.
- Use a single row lock per match to serialize writes that affect prediction eligibility and scoring. Bound the demo to one authoritative stream.
- Store a score state per delivery to provide directly addressable historical snapshots.
- Keep chat closed when the moderation provider or distributed rate limit is unavailable.
- Bind local containers to ports 55432 and 56379 to avoid interfering with the existing PostgreSQL on 5432.

New password records use scrypt with N=32768, r=8 and p=3. Existing development password records are upgraded after a successful login. The version marker lets both representations remain readable during a rollout. [OWASP scrypt work-factor guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt)

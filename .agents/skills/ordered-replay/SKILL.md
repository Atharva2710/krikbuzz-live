---
name: ordered-replay
description: PostgreSQL-backed ordered live delivery and reconnects.
---

Read ARCHITECTURE.md. Exercise reconnect while balls commit, Redis loss, and slow sockets; advance the cursor only after sending each contiguous row.

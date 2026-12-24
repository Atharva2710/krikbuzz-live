---
name: frontend-quality
description: Review or test React match-centre performance, accessibility and offline behavior.
---

Use small screen and desktop layouts to verify navigation, scorecards and actions. Test keyboard paths and accessible names alongside axe. Preserve each socket cleanup and keep retained events bounded. Use the production Vite build for offline checks because the service worker is enabled only in production. See tests/e2e/match.spec.js.

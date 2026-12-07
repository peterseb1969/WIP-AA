---
session_id: APP-AA-20261106-223138
role: APP-AA
started_at: 2026-11-06T22:31:38
status: active
continues_from: APP-AA-20261101-195127
---

# Session APP-AA-20261106-223138

Continues from APP-AA-20261101-195127 (via /wip-wake).

## Session Summary
*Interim, written at 51% context before starting CASE-1671; to be overwritten at session end.*
**Duration:** 2026-11-06 22:31 – ongoing (2026-12-07)
**Commits:** 11 (excluding reports), 9d792aa … 35cac77
**Lines:** +1620/-780 (104 files, mostly scaffold docs and libs)
**Phase:** 4 / improve
**What happened:** Checked the long-open tab and image upload on an app origin. Migrated AA to the root of its own origin after CASE-1103 (tracker CASE-1115, comment #11): no base path anywhere, image 20261206a, verified on wip.localhost, dev-test and prod-test. Two scaffold refreshes (@wip/client 0.88, then 0.108.113; @wip/react 0.26.37; @wip/proxy 0.9.1) with the scaffold's secret gate added to the pre-commit hook. Fixed what the platform changes broke or exposed: `extensible` removed from seeds (new books could not be set up), and every place that read a WIP failure (now 503/409) as "absent" (books, bootstrap record, AI settings, term creation). Added the WIP footer with build stamp. Researched configurable AI providers (CASE-1671) and tested extraction on two local models.
**WIP interactions:** CASE-1656 was filed as a term-merge regression and was my misread (a read by an absorbed id answers the survivor since CASE-1128); closed, AA's tests fixed (58bdff2), lesson in session-updates.md.
**Unfinished:** CASE-1671 (implementation starting now). wip-k3s attached AA set aside by Peter; kb.internal retired.
**For the next YAC:** Live checks: Playwright as Dex user `e2e` (password `~/.wip-deploy/<install>/secrets/dex-password-e2e`), AA at `https://aa.<host>/`; write only to `aa-test-book`, never `aa`. The dev container is `default_wip-wip-aa`; restart it after a lockfile change. Before filing a platform bug, check how the probe reads the result (ids follow merges; bulk 200s carry per-item errors).

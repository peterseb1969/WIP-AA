---
session_id: APP-AA-20261106-223138
role: APP-AA
started_at: 2026-11-06T22:31:38
status: closed
ended_at: 2026-12-07T22:11:00
continues_from: APP-AA-20261101-195127
---

# Session APP-AA-20261106-223138

Continues from APP-AA-20261101-195127 (via /wip-wake).

## Session Summary
**Duration:** 2026-11-06 22:31 – 2026-12-07 22:11 (one context window, about a month of calendar time)
**Commits:** 13 (excluding report commits), 9d792aa … 2c0823e, all pushed to gitea and GitHub
**Lines:** +2753/-1395 (129 files, many of them scaffold docs and libs)
**Phase:** 4 / improve

**What happened:**
- **App origins, then the root.** Checked a long-open tab and an image upload on an app origin. Then moved AA to the root of its own origin after CASE-1103 (tracker CASE-1115, comment #11): no base path anywhere. Images `20261108b` and `20261206a`; verified on `wip.localhost`, `dev-test` and `prod-test`.
- **Two scaffold refreshes:** `@wip/client` 0.88, then 0.108.113; `@wip/react` 0.26.37; `@wip/proxy` 0.9.1. The scaffold's secret gate now runs first in the pre-commit hook.
- **Fixed what the platform changes broke or exposed:**
  - `extensible` removed from the seeds; new books could not be set up;
  - WIP failures, now 503/409, were read as "absent" in book listing, the bootstrap record, the AI settings and term creation;
  - the namespace status filter.
- **Added the WIP footer** with build stamp.
- **CASE-1671, configurable AI providers:**
  - researched, and AA's extraction tested on two local models;
  - implemented: one interface over the Anthropic and OpenAI-compatible APIs (from WIP-KB), settings in a file on the volume (`aa-settings` retired), generous token limits, failed extractions shown per chapter, the settings form's double-load race fixed.

**WIP interactions:**
- **Filed:**
  - CASE-1656, a term-merge "regression" that was my misread. A read by an absorbed id returns the survivor since CASE-1128. Closed; AA's tests fixed in `58bdff2`.
  - CASE-1671, implemented.
  - CASE-1674: the manifest should set `AI_SETTINGS_FILE` and `AI_KEYS_DIR` and drop `aa-settings`.
- **Commented:** CASE-1104 #12, CASE-1115 #11, CASE-1656 #4.
- **Platform facts learnt:**
  - the release notes are now one fragment per change, in `docs/releases/unreleased/`;
  - container names carry the install name (`default_wip-wip-aa`);
  - the canonical KB is `kb.prod.internal`, and `kb.internal` is retired.

**Dead ends:**
- **The CASE-1656 repro:** never check a merge by reading the absorbed id. List the terminology with `status=deprecated`, and read bulk items' `status`/`error_code`, not the HTTP code.
- **A "60-minute hang" that never happened:** I misread UTC log timestamps as local time and killed a healthy run.
- **Probe scripts that eval TypeScript source:** strip type annotations, and don't cut a function at the first `}` line inside a template literal.
- **Field names in probe scripts:** a parsed scene's text is `prose`, not `content`. Guard the input size before calling a model.

**Downstream impact:**
- **The `wip-aa` image tag needs a bump** beyond `20261206a` for CASE-1671 to reach the deployed installs; CASE-1674 covers the manifest.
- **Deployed AI settings and typed keys last until a restart** until CASE-1674 lands.

**Unfinished:**
- CASE-1674 (WIP repo).
- **Question in CASE-1671#3:** the default model is the date-pinned `claude-haiku-4-5-20251001`.
- **Lows:** the Ask bar on a local model is untested with real questions; `@anthropic-ai/sdk` ^0.39 is old; the server still ignores `WIP_API_KEY_FILE`.
- `dev-test` / `prod-test` have a book now (Peter); the wip-k3s attached AA is set aside (test stack).

**For the next YAC:**
- **Read first:** DESIGN.md "AI models" (rewritten 2026-12-07) and ROADMAP's "Serve at the root" and "AI models" items.
- **Live checks:** Playwright as the Dex user `e2e` (password in `~/.wip-deploy/<install>/secrets/dex-password-e2e`), with AA at `https://aa.<host>/`. Write only to `aa-test-book`, never `aa`.
- **Local models:** oMLX on `:8092` (both APIs, `/v1` for OpenAI) and LM Studio on `:1234`. From the container they are `host.containers.internal`.
- **After a lockfile change,** restart `default_wip-wip-aa`.
- **Image builds** are manual (`gh workflow run build.yaml -f tag=<free tag>`); check GHCR for taken tags first.

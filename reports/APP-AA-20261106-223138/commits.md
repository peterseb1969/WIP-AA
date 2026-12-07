# Commits — APP-AA-20261106-223138

## 9d792aa — docs(roadmap): long-open tab and image upload checked on an app origin
**Time:** 2026-11-07 00:37
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 1 changed, +1/-1
**Tests:** not recorded
**Why:** On wip.localhost in aa-test-book: a scene tab idle 17 minutes renewed its
app session three times without a reload and then saved; an image upload
showed from the app origin, became the portrait and deleted permanently.

Tests: not run (docs only; live checks by Playwright script)
Discovered: aa-test-book's reservation was lost with the re-install of the local install; re-added by Peter with wip-deploy app-namespace add

## b93ae25 — chore: scaffold refresh — @wip/client 0.88.0; apps served at the root of their origin
**Time:** 2026-11-08 02:03
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 18 changed, +211/-212
**Tests:** not recorded
**Why:** From create-app-project.sh at WIP 283d70b7 (develop), after CASE-1103:
every app is served at https://<label>.<host>/ with no base path. The
bundled contract, guide and cards now teach that; CLAUDE.md's generic
lines (contract summary, TLS hostname, @wip/client baseUrl) merged from
the fresh render, the rest of CLAUDE.md.refresh not merged (template
placeholders and the generic dev-namespace text). @wip/react 0.26.1 and
@wip/proxy 0.7.0 rewritten byte-identical; wip-toolkit 0.26.0 and
wip-archive 0.30.0 wheels. AA itself still builds at /apps/aa: the
migration (CASE-1115) follows in its own commit.

Tests: type-check, 197 unit passed

## f084fa4 — fix: a Registry outage no longer makes a book look absent
**Time:** 2026-11-08 02:33
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 3 changed, +59/-19
**Tests:** not recorded
**Why:** Since CASE-1103's release WIP answers 503 registry_unavailable (and 409
for an identifier naming several entities) where it used to answer 404
or an empty list. hasTemplate() and hasBootstrapRecord() read any error
as "absent": during an outage every book dropped off the book list and
its requests were refused as unknown_book, and the gate showed a book in
use as resume_blocked. Only a 404 means absent now; anything else
propagates and is answered as wip_unreachable (503).

Tests: type-check, 199 unit passed (the two new books tests failed on the old code); integration 24 passed
Discovered: the brief in CASE-1115#3 asked apps to check 404-as-absent; these were AA's two

## 9b47592 — feat: serve at the root of AA's own origin (CASE-1103, tracker CASE-1115)
**Time:** 2026-11-08 02:33
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 18 changed, +52/-126
**Tests:** not recorded
**Why:** Every app is served at https://<label>.<host>/ since CASE-1103, with no
path prefix, no APP_BASE_PATH / VITE_BASE_PATH and no redirect for old
links; an image built for /apps/aa cannot be served after the cut.
Vite keeps its default base and proxies /api, /server-api and /wip; the
server mounts its router at the root; CI and the Dockerfile pass no
base path, and the healthcheck probes /api/health. Client code still
prefixes every request with BASE_URL, which is now '/'. Comments and
docs (CLAUDE.md, WIP_DEPLOY.md from the real manifest, README,
ARCHITECTURE, ROADMAP) describe the root; the per-author backlog item
loses its base-path half.

Checked on wip.localhost at https://aa.wip.localhost:8443/ (Playwright
as e2e, aa-test-book): login lands on /, book list, pages without
alerts, /wip proxy, an image upload shown from /wip/files and deleted
permanently, a scene saved after a session renewal; wip.localhost/apps/aa/
answers 404. Production build: index.html loads /assets/…, no /apps/
anywhere; production server answers /api/health, deep links and 404
JSON for unknown API paths at the root.

Tests: type-check, 199 unit, 24 integration passed; e2e 76 passed, 1 failed (ai-settings key-variable refusal, flaky: passed on rerun; KNOWN_ISSUES)
Discovered: the AI settings form can lose a typed value to a refetch before Save (KNOWN_ISSUES); WIP's apps/wip-aa/wip-app.yaml already declares aa-settings

## 3e5c3eb — chore: scaffold refresh — @wip/client 0.108.113, @wip/react 0.26.37, @wip/proxy 0.9.1; secret gate
**Time:** 2026-12-06 21:20
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 40 changed, +1134/-394
**Tests:** not recorded
**Why:** From create-app-project.sh at WIP 60fe6f8a (develop). Libraries,
toolkit 0.28.26 and archive 0.40.7 wheels, bundled docs, playbooks,
slash commands and agent scripts. CLAUDE.md: the generic lines merged
from the fresh render (verify-before-asserting covers inherited caveats,
claim a case before working on it, rebase before testing and pushing,
the bootstrap template's gate states, the query preset's model, the
toolkit example host); the rest of CLAUDE.md.refresh not merged (template
placeholders, the generic namespace and key text AA overrides).

AA's pre-commit hook predates the scaffold's gate against committed
local config and secrets, so the refresh kept it and warned. The gate is
now .githooks/pre-commit-local-config.sh, a verbatim copy, run first;
the unit tests and type-check follow as before. Checked: a staged
.mcp.json is refused, an ordinary file passes.

Tests: type-check, 199 unit passed on the new libraries

## 8e0293f — fix: seeds no longer send a terminology's extensible, which WIP now refuses
**Time:** 2026-12-06 21:24
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 31 changed, +2/-32
**Tests:** not recorded
**Why:** WIP removed the field (it was never read: every terminology accepts
terms), and its terminology create answers 422 extra_forbidden when a
request carries it. All 15 AA terminology seeds (14 book, 1 settings)
declared it and the bootstrap forwarded it, so setting up any new book
or the settings namespace failed at the terminologies step. Removed from
server/seed and data-model (each file checked to parse and to differ by
that key alone) and from the bootstrap's payload. Existing books are not
affected: def-store dropped the stored field at startup.

Tests: type-check, 199 unit; integration 21 passed, 3 failed (term merge, a WIP regression filed as CASE-1656; the fresh bootstraps now succeed)
Discovered: term merge reports "updated" but leaves the absorbed term active (CASE-1656)

## 71f43d1 — feat: WIP footer with the build stamp, so a running image says which build it is
**Time:** 2026-12-06 21:26
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 3 changed, +28/-8
**Tests:** not recorded
**Why:** <WipFooter> from @wip/react, below the page content in the layout:
"AuthorAssist · Built on WIP", plus the build stamp and commit that CI
already bakes (VITE_BUILD_STAMP / VITE_BUILD_SHA); both hidden in local
dev, where they are unset or 'dev'. The content area scrolls above the
footer, so the full-height scene editor fills the space above it and is
not pushed down. Tailwind now scans @wip/react's dist so the footer's
own classes compile; vite-env.d.ts declares the two variables.

Checked: dashboard, scene list and an open scene at 1280×800 (footer at
the bottom, the editor's scroll height equals its client height, no page
scroll); a build with a stamp carries it into the bundle.

Tests: type-check, 199 unit; e2e 76 passed, 1 failed (merge spec: CASE-1656, WIP's term merge no longer deprecates)

## 111a460 — fix: WIP failing to answer is no longer read as "absent" in settings and term creation
**Time:** 2026-12-06 22:29
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 10 changed, +144/-27
**Tests:** not recorded
**Why:** Since WIP answers 503 registry_unavailable (and 409 for an identifier
naming several entities) where it used to answer 404, three more places
read any failure as "absent":
- AI settings: settingsTemplate() returned null on every error, so during
  an outage the defaults passed for the stored settings without an error,
  and a save said the settings namespace "is not set up yet". Only a 404
  means not set up now; anything else is reported (load) or thrown with
  WIP's reason (save).
- Term creation in the import (characters, locations, plot threads) and
  in the entity dialog swallowed every createTerm failure as "may already
  exist". A refused name or a 503 then left the next document naming a
  term that was never made. createTermUnlessExists() (src/lib/terms.ts)
  accepts only error_code already_exists, which an integration test now
  pins against WIP.
- The book list filtered out namespaces with status 'inactive', which WIP
  does not have; an archived namespace, or one locked while it is being
  deleted, was listed as a book. Only active namespaces are books now.

KNOWN_ISSUES records that AA's write routes are open to every user the
gateway admits, as AA's own decision now that WIP says authorization is
the app's job.

Tests: type-check, 206 unit (the 8 new ones failed on the old code); integration 22 passed, 3 failed (term merge, CASE-1656)

## 58bdff2 — test: read a merged-away term from the deprecated list, not by its id
**Time:** 2026-12-07 00:02
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 4 changed, +36/-8
**Tests:** not recorded
**Why:** WIP's term merge works as documented: the absorbed term is deprecated
with replaced_by_term_id = survivor. But a read by its id cannot show
that, because WIP resolves ids through the Registry, which follows the
merge, so GET /terms/<absorbed id> answers the survivor. The merge tests
read it that way and saw the survivor (active, no replaced_by). They now
read the absorbed term from its terminology's status=deprecated list,
and check the other half of the contract: its id resolves to the
survivor. A second merge of the pair is refused with invalid_request
("into itself"), inside a 200; the test checks the item's error code.

Correction: earlier commit messages today (8e0293f, 71f43d1, 111a460)
call the merge failures a WIP regression, CASE-1656. They were not; the
case is closed as a misread repro (BE-YAC's analysis, CASE-1656#1).
AA's Merge itself needs no change: its term lists ask for active terms,
so the absorbed term drops out, and a re-run skips the merge because the
absorbed name already resolves to the survivor's term.

Tests: integration 26 passed; e2e merge spec passed
Discovered: since CASE-1128 a read by a merged-away id returns the survivor; read absorbed records from a status=deprecated listing

## 35cac77 — docs(roadmap): served at the root on dev-test and prod-test; kb.internal retired; wip-k3s set aside
**Time:** 2026-12-07 07:52
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 1 changed, +1/-1
**Tests:** not recorded
**Why:** not recorded

## a4815d8 — feat: one interface over the Anthropic and OpenAI-compatible APIs (CASE-1671)
**Time:** 2026-12-07 21:51
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 15 changed, +637/-103
**Tests:** not recorded
**Why:** server/lib/llm.ts and agent-loop.ts, ported from WIP-KB (c8b863e,
CASE-1655): neutral messages and tool calls, an adapter for the
Anthropic Messages API and one for OpenAI-compatible chat completions
(oMLX, LM Studio, Ollama, vLLM), and one tool loop. AA's additions:
- a completion says when it stopped at its limit (truncated), so the
  import can report a cut-off answer instead of parsing it;
- a call without tools sends no tools field;
- a generous default limit, 16 000 output tokens: a ceiling only stops a
  runaway answer, and one too low cuts a good answer short (a reasoning
  model's thinking counts toward it); 16 000 keeps a non-streaming
  request within the SDKs' timeouts.
The SDK clients are passed in, so the module and its tests need neither
SDK. openai ^7.71.0 added; not used yet.

Tests: type-check; the KB's 15 tests ported to Vitest plus 3 new (truncated on both APIs, no empty tools)

## 313842d — feat: AI providers speak Anthropic or an OpenAI-compatible API; settings in a file on the volume (CASE-1671)
**Time:** 2026-12-07 21:51
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 28 changed, +511/-548
**Tests:** not recorded
**Why:** Peter's decisions (CASE-1671#1): the settings live in a file on the
app's volume, every configurable model is assumed to give reliable JSON,
and two APIs are enough. Tested on two local models first (#2).

- A provider names its API: anthropic (absent means this, so earlier
  settings keep their meaning) or openai-compatible. providerFor() is
  the only place either SDK client is built; the Ask bar runs on the
  shared tool loop with neutral sessions, analysis and extraction are
  one call each; the model list and Test work for both APIs.
- The settings are AI_SETTINGS_FILE (deployed: /data/ai-settings.json),
  versioned and written atomically; without the variable a save lasts
  until restart and Settings says so. The app now checks what the WIP
  template did (id, name, address, API, key variable). The Anthropic key
  still goes only to api.anthropic.com, and only over the Anthropic API.
- The WIP store is retired: the aa-settings seeds and bootstrap kind,
  the settings-namespace book-name check, settings_namespace in
  app-config. No install held stored settings (checked: wip.localhost,
  dev-test, prod-test).
- Extraction: a cut-off answer or one that is not JSON is an error, no
  longer an empty result that looked like a chapter without characters.
- Settings → AI models: an API choice per provider, an address hint for
  it (with or without /v1; host.containers.internal) linked as a
  description, not part of the field's name; no set-up step. Only the
  effect's last run applies the loaded settings: React's double effect
  in development let a late answer overwrite typing (the flaky e2e in
  KNOWN_ISSUES).
- e2e: each app instance gets a fresh settings file per run.
- Docs: DESIGN.md "AI models", README, ARCHITECTURE, ROADMAP,
  KNOWN_ISSUES; WIP_DEPLOY.md names the manifest lines wanted
  (AI_SETTINGS_FILE, AI_KEYS_DIR, drop aa-settings).

Tests: type-check, 228 unit, 26 integration, 77 e2e passed; live: both adapters against oMLX (tool test, plain answer), LM Studio, real extractions on Qwen4 (12 s) and Gemma (22 s)

## 2c0823e — feat: the import shows which chapters' extraction failed, and why (CASE-1671)
**Time:** 2026-12-07 21:51
**Author:** Peter S <189785956+peterseb1969@users.noreply.github.com>
**Files:** 1 changed, +24/-0
**Tests:** not recorded
**Why:** The page ignored a failed extraction: a non-OK answer and a network
error both left the chapter out of the lists without a word. The review
step now lists each failed chapter with its reason (the server's error,
such as an answer cut off at its length limit or not valid JSON), so
the writer can extract again or add the missing entities by hand.

Tests: type-check, 228 unit; e2e import spec passed (in the full run)

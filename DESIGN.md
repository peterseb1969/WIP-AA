# AuthorAssist — Design Document

## What This App Does

AuthorAssist is a novel-writing tool that helps authors develop plots, characters, events, timelines, and world-building. It provides equal NL and structured UI interfaces backed by WIP. The Scene Editor is the primary workspace — a contextual writing environment where every piece of information the author needs is at their fingertips without getting in the way.

## Namespace

`aa` — deletion_mode: full, isolation_mode: open

### Several books in one app (decided 2026-11-01, Peter; CASE-913, CASE-1014)

One app instance, several books. **A book is one namespace**, exactly as before: the same templates and vocabularies, bootstrapped from `server/seed/`, holding one novel. There is no data-model change and no new template. Several instances for different authors (each with its own route and its own key) come later and stay in CASE-913.

- **Which namespaces are books.** The server lists the namespaces its key can see and keeps those holding the `AA_BOOTSTRAP_RECORD` template (complete or not). `wip` and namespaces of other apps fall out by that test. Under the app's own key that is exactly the books it owns; under the master key used in development and tests it also shows scratch copies (`aa-e2e-*`), which is acceptable there. The list is cached briefly and re-read when a request names a book it does not know.
- **Adding a book.** An operator reserves the name for the app: `wip-deploy app-namespace add wip-aa <book> --setting deletion_mode=full`. In the app, **Books → Add book** takes that name and runs the bootstrap on it, which creates the namespace with the reserved settings under the app's own key. A name that is not reserved is refused by WIP (403), and the app shows that refusal with the operator command. CASE-1014 asks for reservations by prefix, so that the app can create books without the operator.
- **Book names.** Lowercase letters, digits and hyphens, starting with a letter; never `wip`. The server checks the syntax before any WIP call.
- **Choosing a book (browser).** The book is part of the URL: `<base>/book/<ns>/scenes`. `main.tsx` reads it before the first render, sets `NAMESPACE` (the one value every WIP call already passes) and gives React Router the basename `<base>/book/<ns>`, so every page and link stays as it is. Switching books is a full page load of the other book's URL, so no cached query of one book can show in another. `<base>/books` is the book list. A URL without a book (`<base>/`, and old links such as `<base>/scenes`) goes to the last book used in this browser (kept in `localStorage`, a per-viewer convenience), else to the server's default book (`WIP_NAMESPACE`), else to the book list.
- **Choosing a book (server).** Every book-scoped route (bootstrap status and run, demo status and load, the import's extraction, Ask, export, book contents, Delete book) takes the book from a `book` query parameter, which works the same for `fetch`, streamed responses and download links. A route refuses a missing or malformed name (400) and a name that is not one of its books (404, `unknown_book`); only the bootstrap routes accept a name that is not a book yet, because that is how a book is added. `WIP_NAMESPACE` remains the default book, nothing more. Routes that are not about a book are unchanged: `/api/health`, `/api/app-config`, the Anthropic key settings, splitting a manuscript into chapters, the scene analysis (the browser sends the whole prompt), and the `/wip` proxy, where the client already passes the namespace on every call.
- **Ask.** The agent already forces `namespace` into every MCP tool call; it now forces the request's book instead of `WIP_NAMESPACE`.
- **Deleting.** "Delete book" keeps meaning *empty this book*: the namespace stays, and is offered the demo or an import again. Removing a book entirely is an operator action (`app-namespace remove`, then deleting the namespace).
- **Settings shared by all books.** The Anthropic key and the UI language are per app or per browser, not per book.

### AI models: providers and their uses (decided 2026-11-02, Peter; built 2026-11-02; two APIs and a settings file 2026-12-07, CASE-1671; keys by provider ID and a simpler form 2026-12-31)

The writer chooses which model serves which AI use, for the whole app (every book alike). Before 2026-11-02 every use took `CLAUDE_MODEL` from Anthropic with one key.

- **Providers.** A provider is a place that serves models: Anthropic itself, a model on the writer's machine or network (oMLX, LM Studio, Ollama, vLLM), or a hosted service. It speaks one of two **APIs** (`api`): `anthropic`, the Messages API (`/v1/messages`; a provider without `api` is this one, as every provider was before 2026-12-07), or `openai-compatible`, chat completions with tool calls (`/v1/chat/completions`). A provider has an id, a label, a base URL as the *server* sees it, and whether it needs a key. The address differs by API: the Anthropic SDK adds `/v1` itself (`https://api.anthropic.com`), an OpenAI-compatible address includes it (`http://host.containers.internal:8092/v1`); from the app's container, a model on the Mac is `host.containers.internal`, never `localhost`. The Settings page reads a provider's models from its `/v1/models` and offers a **Test** that sends one small request (for Ask, one with a tool).
- **One interface for both APIs** (`server/lib/llm.ts`, `server/lib/agent-loop.ts`, ported from WIP-KB `c8b863e`, CASE-1655): neutral messages and tool calls, an adapter per API, one tool loop for the Ask bar. Analysis and extraction are one call each without tools. `providerFor()` in `server/lib/ai-settings.ts` is the only place either SDK client is built.
- **Token limits are generous** (Peter, 2026-12-07): every call allows 16,000 output tokens (`DEFAULT_MAX_TOKENS`), the most a non-streaming request takes within the SDKs' timeouts. A ceiling only stops a runaway answer; one set too low cuts a good answer short, as Qwen4 showed at 2,048 (its reasoning counts toward the limit; CASE-1671#2). A cut-off extraction is an error the import shows, never an empty result.
- **Uses.** `ASK` (the Ask bar; needs tool calling, which its Test checks), `ANALYSE` (scene analysis), `IMPORT_EXTRACT` (the import's entity extraction). Each use is assigned a provider and a model. Every configurable model is assumed to give reliable JSON (Peter, 2026-12-07); a model that does not cannot serve extraction, and the import says which chapters failed and why.
- **Where the settings live: a file on the app's volume** (Peter, 2026-12-07, CASE-1671#1; before that they were one `AA_AI_SETTINGS` document in a WIP namespace `aa-settings`, which never held data on any install and is retired). `AI_SETTINGS_FILE` (deployed: `/data/ai-settings.json` on the manifest's `settings` volume) holds `{version, saved_at, providers, assignments}`; every save writes the next version, beside the file and renamed over it. Without the variable a save lasts until the next restart, and the Settings page says so. The app checks what the template used to (id, label, address, API, key variable) before it saves.
- **Keys never go into the settings** (decided with Peter 2026-11-02), **and AA finds them by the provider's ID** (Peter, 2026-12-31: the "key variable" field is gone; the manifest never declared `AI_KEY_*` variables, CASE-1674, so naming one helped no deployed install). A provider's key is, in order: one typed into the Settings page and saved with it (a file per provider in `AI_KEYS_DIR`, deployed `/data/ai-keys`; without it, until restart), then the **deployment's keys file** `AI_PROVIDER_KEYS_FILE` (one `<provider_id>=<key>` line per provider, `#` comments; supplied by the operator as a secret file, read on every call so a rotation needs no restart), then the environment variable `AI_KEY_<PROVIDER_ID>` (hyphens as underscores), or the `AI_KEY_` variable an older settings file names in `key_env`. Removing a typed key lets the deployment's key apply again. A provider on `api.anthropic.com` over the Anthropic API gets the Anthropic key, from its own field on the Settings page, and no other provider ever gets it; no setting can send `WIP_API_KEY` or another server secret anywhere. A typed key belongs to the address it was typed for: a save that gives the provider another address or API, or removes it, drops the key. A key typed but not yet saved goes only with that card's Connect or Test; a stored key only to the provider's stored address. The page shows where a key comes from and its last 4 characters. A provider without a key is called without one; only Anthropic is reported as unavailable for want of a key.
- **The Settings form** (Peter, 2026-12-31, after setting up oMLX by hand). One card per provider: name, API, address and an optional API key; the ID is made from the name when the provider is added and stays fixed once saved. **Connect** checks the address and loads the models, and the card says why it failed in words (an untrusted certificate, `localhost` being AA's own container, a refused connection, an unknown host, a refused key, no model list at that path), with the underlying error below; stored providers connect when the page opens (Anthropic only once its key is set). Each use picks its provider and then a model from that provider's list (a real choice; a typed name only while the list is not loaded). Save stores the settings and the typed keys in one step. Addresses are trimmed everywhere. **Claude is a provider like any other** (Peter, 2026-12-31): its card takes the Anthropic key in the same API key field (checked with Anthropic on Save, kept in `ANTHROPIC_API_KEY_FILE`; Remove key falls back to `ANTHROPIC_API_KEY`), and it can be removed; while no Anthropic provider is listed, **Add Claude (Anthropic)** puts it back in one click and says whether a key is already set. There is no separate Anthropic key section any more. Each use has **Use for all**, which gives every use its provider and model. A certificate AA's server does not trust is an operator matter on a deployed install: `NODE_EXTRA_CA_CERTS`, supplied as a secret file (Peter added it to prod-test on 2026-12-31; the manifest line is in WIP_DEPLOY.md). The local dev server does not check certificates at all (`NODE_TLS_REJECT_UNAUTHORIZED=0` in `npm run dev:server`, for WIP's self-signed one), so a certificate problem shows only on a deployed image.
- **Without settings.** While nothing is saved (or the file cannot be read, which the page reports), every use runs as before: the built-in Claude provider, `CLAUDE_MODEL`, the existing key.
- **Who may change them.** Every user the gateway admits (KNOWN_ISSUES "Who may write").
- **Out of scope:** APIs beyond these two (Peter, 2026-12-07). Per-book choices (a book that may only use the local model) were considered and left out.

## Terminologies (12)

### Controlled Vocabularies (9)

| Value | ID (prefix) | Terms |
|-------|-------------|-------|
| AA_CHARACTER_ROLE | 019d44bd-aa82 | PROTAGONIST, DEUTERAGONIST, ANTAGONIST, SUPPORTING, MINOR, MENTIONED |
| AA_LOCATION_TYPE | 019d44bd-aaab | CITY, TOWN, BUILDING, ROOM, OUTDOOR, VEHICLE, REALM, VIRTUAL, OTHER |
| AA_EVENT_TYPE | 019d44bd-aac3 | SCENE, BACKSTORY, FLASHBACK, FLASH_FORWARD, DREAM, PROLOGUE, EPILOGUE, INTERLUDE |
| AA_CHAPTER_STATUS | 019d44bd-aad8 | OUTLINE, DRAFT, REVISED, FINAL |
| AA_PLOT_THREAD_STATUS | 019d44bd-aaea | OPEN, DEVELOPING, CLIMAX, RESOLVED, ABANDONED |
| AA_RELATIONSHIP_TYPE | 019d44bd-aafe | CHILD_OF, PARENT_OF, SIBLING_OF, MARRIED_TO, ALLY, RIVAL, ENEMY, FRIEND, ROMANTIC, MENTOR, PROTEGE, COLLEAGUE, MEMBER_OF |
| AA_NOTE_TYPE | 019d44bd-ab13 | IDEA, RESEARCH, VOICE, THEME, REVISION, BRAINSTORM |
| AA_TIME_SYSTEM | 019d44bd-ab2a | CALENDAR, RELATIVE, NAMED, ORDINAL |
| AA_GENRE | 019d44bd-ab3c | FANTASY, SCI_FI, THRILLER, MYSTERY, ROMANCE, HISTORICAL, LITERARY, HORROR, ADVENTURE, DYSTOPIAN, MEMOIR, OTHER |

### Index Terminologies (3) — grow as author writes, with alias resolution

| Value | ID (prefix) | Purpose | Ontology |
|-------|-------------|---------|----------|
| AA_CHARACTERS | 019d44bd-ab4f | Character name registry + aliases | — |
| AA_LOCATIONS | 019d44bd-ab61 | Location name registry + aliases | part_of (containment) |
| AA_PLOT_THREADS | 019d44bd-ab79 | Plot thread title registry | part_of (sub-threads) |

## Templates (9)

| Value | ID (prefix) | Ver | Identity Fields | Key Fields |
|-------|-------------|-----|-----------------|------------|
| AA_PROJECT | 019d44bf-8ddf | 1 | title | title, author, genre→AA_GENRE, time_system→AA_TIME_SYSTEM, description, setting_summary |
| AA_CHARACTER | 019d44bf-fd49 | 1 | name | name→AA_CHARACTERS, role→AA_CHARACTER_ROLE, age, description, personality, backstory, goals, flaws, voice_notes, arc_summary, relationships[](→AA_CHAR_REL) |
| AA_CHAR_REL | 019d44bf-e5da | 1 | — | character→AA_CHARACTERS, relationship_type→AA_RELATIONSHIP_TYPE, start_time, end_time, description |
| AA_LOCATION | 019d44bf-8de0 | 1 | name | name→AA_LOCATIONS, type→AA_LOCATION_TYPE, description, atmosphere, rules, significance |
| AA_CHAPTER | 019d44bf-8de1 | 1 | number | number, title, summary, themes[], status→AA_CHAPTER_STATUS, pov_character→AA_CHARACTERS, notes |
| AA_EVENT | 019d44bf-8de2-7742 | 1 | title | title, event_type→AA_EVENT_TYPE, chapter_number, scene_order, story_time_raw, story_time_sort, location→AA_LOCATIONS, characters[]→AA_CHARACTERS, summary, prose, plot_threads[]→AA_PLOT_THREADS, emotional_beat, notes |
| AA_PLOT_THREAD | 019d44bf-8de2-7e98 | 1 | title | title→AA_PLOT_THREADS, status→AA_PLOT_THREAD_STATUS, description, opened_chapter, resolved_chapter, characters[]→AA_CHARACTERS, notes |
| AA_NOTE | 019d44bf-8de3-7afd | 1 | title | title, note_type→AA_NOTE_TYPE, content, tags[], linked_characters[]→AA_CHARACTERS, linked_events[], linked_locations[]→AA_LOCATIONS |
| AA_WORLD_RULE | 019d44bf-8de3-7bd0 | 1 | name | name, domain, rule, implications, exceptions, related_characters[]→AA_CHARACTERS, related_locations[]→AA_LOCATIONS |

## Key Design Decisions

1. **Index terminologies with aliases** — AA_CHARACTERS, AA_LOCATIONS, AA_PLOT_THREADS. Author writes "Ali", WIP resolves to Alice Ashworth. Sync pattern: create term + create document together.
2. **Embedded relationships on AA_CHARACTER** — temporal array (start_time/end_time), bidirectional writes, covers both family and dynamic relationships.
3. **Ontology only for locations (part_of containment) and plot threads (part_of sub-threads)** — hierarchy traversal via get_term_hierarchy.
4. **story_time_sort integer** — universal timeline key regardless of time system.
5. **AA_EVENT is the hub** — links characters, locations, chapters, and plot threads.
6. **NL and structured UI are equal peers** — same data, two lenses. NL for queries/quick edits, structured UI for browsing/bulk organization.
7. **One namespace per book** — multi-book later via cross-namespace references.
8. **Scene Editor is the primary workspace** — not a form, but a contextual writing environment with progressive disclosure.

## Ontology Relationships

- AA_LOCATIONS: `part_of` (e.g., THE_TAVERN part_of CAPITAL_CITY)
- AA_PLOT_THREADS: `part_of` (e.g., MISSING_ARTIFACT part_of THE_MAIN_QUEST)

## Test Data (kept)

- Project: "The Shattered Crown" (fantasy, named time system)
- Characters: Alice Ashworth (protagonist, v2), Bob Thorne (supporting)
- Location: The Tavern (part_of Capital City)
- Chapter 1: "The Stranger at the Bar"
- Event: "The Meeting at Old Pete's" (alias resolution verified)
- Plot Thread: "The Missing Artifact" (open)

---

## UI Design

### Design Philosophy

**Information at the author's fingertips — without getting in the way.**

The app serves two modes of work: *creating* (writing scenes, building characters, plotting) and *reviewing* (reading what's written, checking consistency, exploring the story structure). Every page supports both, with progressive disclosure ensuring the common case is clean and the power is one click away.

The NL interface (AskBar) is always present and context-aware — it knows which page you're on, which scene you're editing, which characters are in play. It is an equal peer to the structured UI, not a sidebar feature.

### Pages (10)

#### 1. Scene Editor ★ (primary workspace)

The heart of AuthorAssist. Where the author writes, reviews, and refines scenes.

**Prose entry — three paths:**
- **Write** directly in the editor (primary path — the context panels are the point)
- **Paste** from external editor (Word, Scrivener, Google Docs)
- **Import & split** — paste a full chapter, mark scene breaks (or auto-detect on `***` / `---`), creates individual AA_EVENT documents

**Editor:** TipTap/ProseMirror-based. Lightweight formatting:
- Paragraphs, italic, bold, scene break markers
- Not a word processor — a contextual writing space
- Word count per scene (bottom bar)
- Markdown storage internally, rendered display

**Layout — progressive disclosure:**

| Zone | Default | Expanded |
|------|---------|----------|
| **Prose** (center, 60-70%) | Clean editor, word count at bottom | Full-width in Composition mode |
| **Scene metadata** (top strip) | Compact: chapter, scene order, location, time, event type | Full metadata form with all fields |
| **Characters present** (right panel) | Avatars/initials of characters in this scene | Click → point-in-time view: role, what they know so far (events witnessed), active relationships, last appearance, emotional state |
| **Context** (right panel, tabs) | Collapsed tabs | Location (atmosphere, rules), Plot Threads (active at this point), World Rules (applicable), Notes (research tagged to this scene's entities) |
| **Continuity** (bottom or left) | Previous scene summary, next scene summary | Full previous/next prose |

**Modes:**
- **Full context** — all panels visible (default)
- **Composition mode** — distraction-free, prose only, full screen. One toggle.
- **Flow view** — select a chapter and read all its scenes as continuous prose with faint dividers between scenes. For reviewing narrative flow without scene boundaries getting in the way.

**Scene operations:**
- **Split** at cursor position → author chooses which half keeps the metadata (upper, lower, or both). Creates a new AA_EVENT document.
- **Merge** with previous or next scene → choose which context to keep, which to discard. Characters and locations auto-detected from combined text.
- **Previous/Next** navigation buttons + jump-to-chapter
- **Version history** — view all versions of this scene (WIP document versioning), visual diff between drafts, rollback to any version

**AI assistance (scene-aware AskBar):**
When editing a scene, the AskBar has implicit context: this scene, these characters, this location, this point in the timeline. The author can ask:
- "Does Bob know about the artifact yet?" → checks events where Bob is present before this scene's story_time_sort
- "Is this consistent with the tavern description?" → checks location + world rules
- "How does Alice feel about Bob right now?" → traces relationship history to this point
- "Read this scene — anything contradicts the plot?" → AI has prose + all structured data
- "What loose threads should this scene address?" → checks open plot threads for characters present

#### 2. Corkboard

Visual overview of the story structure. Scenes as draggable index cards.

- **Card display:** Title + synopsis (from summary field) + word count
- **Color coding:** By chapter status, POV character, or event type (user toggle)
- **Drag-to-reorder:** Updates scene_order and chapter_number in AA_EVENT
- **Grouping:** By chapter (default), by plot thread, by character, ungrouped
- **Card actions:** Click to open in Scene Editor, quick-edit synopsis inline
- **Freeform mode:** Cards can be placed anywhere on canvas (for brainstorming/plotting)
- **Filters:** By chapter, character, location, plot thread, event type

#### 3. Dashboard

Project overview and orientation. Landing page.

- **Project card:** Title, author, genre, time system, description
- **Stats:** Character count, chapter count, scene count, total word count, words today
- **Word count targets:** Project target with progress bar, daily target with session tracker
- **Recent activity:** Last 5 scenes edited (with timestamps from WIP versioning)
- **Open plot threads:** List of OPEN/DEVELOPING threads with linked characters
- **Chapter progress:** Visual bar showing chapter statuses (outline/draft/revised/final)
- **Quick links:** Jump to Scene Editor, Corkboard, Characters

#### 4. Characters

Character bible — the complete reference for every person in the story.

- **List view:** Card grid showing name, role (color-coded badge), age, one-line description
- **Detail view:** Full character bible:
  - Identity: name, role, age, description
  - Inner life: personality, goals, flaws, arc summary
  - History: backstory, voice notes
  - **Relationships timeline:** Visual display of relationships with temporal data (start_time/end_time). Shows how relationships evolve through the story.
  - **Appearances:** List of scenes where this character is present, ordered by story_time_sort
  - **Knowledge tracker:** What this character knows at any point — derived from events they've witnessed
- **Form:** Create/edit character. Name field auto-creates AA_CHARACTERS term. Relationship editor with character search (alias-aware), type dropdown, temporal fields.

#### 5. Chapters

Chapter management with nested scene structure.

- **List view:** Ordered by chapter number. Each chapter shows: number, title, status badge, POV character, word count (sum of scenes), scene count
- **Detail view:** Chapter metadata + ordered list of scenes (title, summary, word count). Click scene to open in Scene Editor.
- **Flow view entry:** "Read chapter" button opens Flow view in Scene Editor — all scenes as continuous prose
- **Status workflow:** Visual status progression (outline → draft → revised → final)
- **Reorder:** Drag chapters to reorder (updates chapter numbers)

#### 6. Timeline

Visual chronological view of the story.

- **Horizontal timeline:** Events plotted by story_time_sort, grouped by chapter
- **Event cards:** Title, characters present (avatars), location, emotional beat
- **Filters:** By character, location, plot thread, event type, chapter range
- **Parallel tracks:** Show concurrent events (same story_time_sort, different locations/characters)
- **Click to open:** Any event opens in Scene Editor
- **Zoom levels:** Full story, act, chapter

#### 7. Locations

Place management with containment hierarchy.

- **Card grid:** Location name, type badge, one-line description
- **Containment breadcrumbs:** The Tavern → Capital City (from AA_LOCATIONS ontology part_of)
- **Detail view:** Full location profile — description, atmosphere, rules, significance
- **Scene list:** All scenes set in this location, ordered by story_time_sort
- **Hierarchy view:** Tree visualization of location containment

#### 8. Plot Threads

Track narrative arcs through the story.

- **Status cards:** Thread title, status badge (open/developing/climax/resolved/abandoned), description
- **Chapter span:** Opened in chapter X, resolved in chapter Y (or still open)
- **Linked characters:** Who's involved in this thread
- **Scene appearances:** Which scenes touch this thread, in order
- **Sub-threads:** Hierarchy from AA_PLOT_THREADS ontology part_of
- **Dangling thread alert:** Threads that are OPEN but haven't appeared in recent chapters

#### 9. Notes

Freeform scratchpad for ideas, research, and meta-thoughts.

- **Filterable list:** By note type (idea/research/voice/theme/revision/brainstorm), by tags, by linked entities
- **Quick create:** Capture an idea in seconds — title + content, everything else optional
- **Linked entities:** Connect notes to characters, events, locations
- **Tags:** Freeform tags for cross-cutting concerns

#### 10. World Rules

The laws of the story's universe.

- **Card list:** Rule name, domain, one-line rule statement
- **Detail view:** Full rule — implications, exceptions, related characters, related locations
- **Domain grouping:** Group rules by domain (magic, politics, geography, technology, etc.)

### Navigation

- **Sidebar (left):** All 10 sections, collapsible on mobile. Icons + labels. Active page highlighted.
  - Scene Editor ★
  - Corkboard
  - Dashboard
  - Characters
  - Chapters
  - Timeline
  - Locations
  - Plot Threads
  - Notes
  - World Rules
- **Top bar:** "AuthorAssist" wordmark + project title + settings gear
- **AskBar (floating, bottom-right):** NL interface, always present, context-aware based on current page/scene

### Cross-Cutting Features

#### Word Count System
- Per-scene count (in editor, on cards)
- Per-chapter count (sum of scenes)
- Project total
- Daily session count
- Optional targets with progress bars (stored on AA_PROJECT and AA_CHAPTER)

#### Version History
- Every save creates a WIP document version
- View version list for any document (scene, character, chapter, etc.)
- Visual diff between any two versions
- Rollback to any previous version

#### Point-in-Time Queries
- "What does Character X know at scene Y?" — derived from events where X is present with story_time_sort ≤ Y
- "What are the active relationships at chapter Z?" — filter relationship arrays by start_time/end_time
- "Which plot threads are open at this point?" — check thread status against chapter progression
- Powered by WIP reporting layer (SQL queries on story_time_sort)

#### Scene-Aware AI (AskBar)
- Knows current page context
- In Scene Editor: knows the scene, characters, location, timeline position
- Can check consistency, voice, continuity, plot threads
- Can suggest what should happen next
- Can compare scene prose against established facts
- Uses MCP tools to query WIP directly

### Existing Scaffold

- React 19, Express 5, Vite, Tailwind already configured
- NL interface scaffolded (AskBar + Express backend + MCP integration)
- Backend at port 3001, frontend at port 5173, proxy configured
- Not yet installed: @wip/client, @wip/react, @wip/proxy, shadcn/ui, TipTap

### Build Order

1. **Scaffold:** deps (@wip/client, @wip/react, shadcn/ui, TipTap), design tokens, layout shell (sidebar + top bar + router), WipProvider setup
2. **Scene Editor:** Prose editor + metadata strip + context panels + Flow view + Composition mode
3. **Corkboard:** Index cards, drag-to-reorder, color coding, grouping
4. **Characters:** Card grid + detail bible + relationship editor
5. **Chapters:** Ordered list + status workflow + Flow view entry point
6. **Dashboard:** Stats, word counts, recent activity, open threads
7. **Remaining pages:** Locations, Plot Threads, Notes, World Rules, Timeline
8. **NL prompt tuning:** Domain-specific instructions for scene-aware AI
9. **Tests + Dockerfile**

## Tech Stack

- React 19 + React Router 7 + TypeScript
- Vite, Tailwind CSS, shadcn/ui, Lucide React
- TipTap (prose editor, ProseMirror-based)
- @wip/client, @wip/react (install from libs/*.tgz)
- @wip/proxy for API proxying
- TanStack Query (via @wip/react)
- Express 5 backend (NL interface)
- Design tokens: primary #2B579A, accent #ED7D31, success #2E8B57, danger #DC3545, bg #F8FAFC, text #333333
- Font: Inter

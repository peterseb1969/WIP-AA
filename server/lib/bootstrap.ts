/**
 * Server-side bootstrap library — the offer-on-empty / use-on-exists pattern.
 *
 * Adapted from templates/bootstrap/bootstrap.server.ts.template. APP-AA
 * additions to the gene-pool body:
 *   - Every function takes the book's namespace: one app serves several
 *     books, one namespace each (server/lib/books.ts).
 *   - checkStatus() also accepts the legacy unprefixed BOOTSTRAP_RECORD
 *     as proof of a finished bootstrap: copies of the book bootstrapped
 *     before the record template became namespace-prefixed carry only that
 *     one, and without this they would read as `incomplete`. (The
 *     template has the same fallback since WIP 8aa39958.)
 *   - mapField() forwards `array_template_ref` and derives
 *     `array_item_type` when the seed omits it (AA's data-model seeds
 *     predate the explicit array_item_type convention): term when a
 *     terminology ref is present, object when a template ref is, else
 *     string.
 *
 * Three rules (per CLAUDE.md "Namespace Bootstrap on Launch"):
 *   1. If the namespace does NOT exist on launch, the app shows the user
 *      an explicit bootstrap offer. We do NOT auto-bootstrap silently.
 *   2. If the namespace DOES exist, the app uses it as-is. No schema
 *      reconciliation, no "templates differ" check. Rolling redeploys
 *      against an existing namespace must come up clean. The one
 *      exception: a namespace with no bootstrap record never finished
 *      bootstrapping (the record is written last) — reported as
 *      `incomplete`, and the gate OFFERS a resume, but only while the
 *      namespace holds no documents (`resume_blocked` otherwise). A
 *      resume re-runs every step: namespace and terminology creates are
 *      no-ops when unchanged, but template create is an upsert, so a seed
 *      template that differs from the live one becomes its new version.
 *      Harmless on a namespace nobody uses yet, wrong on one in use.
 *   3. On user-initiated bootstrap, write one AA_BOOTSTRAP_RECORD audit
 *      doc capturing app version, timestamp, what was created, and the
 *      current commit SHA. The value is namespace-prefixed so merging
 *      another app's namespace into this one never collides on it.
 *
 * Restore is NOT an app concern. The bootstrap UI just MENTIONS restore
 * as an alternative the user may prefer; it does not provide UI for it.
 *
 * SEED FILE CONVENTION:
 *   server/seed/terminologies/<VALUE>.json
 *   server/seed/templates/<NN>_<VALUE>.json  (numeric prefix orders deps)
 * server/seed/ mirrors data-model/ (the /export-model target) plus the
 * AA_BOOTSTRAP_RECORD template — keep the two in sync when the model evolves.
 */

import { wipGet, wipPost, wipPut, WipHttpError } from './wip-api.js'
import { readFileSync, readdirSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SEED_DIR = join(__dirname, '..', 'seed')

const DEFAULT_NAMESPACE = 'aa'

// Derived from the authored namespace, not the runtime one, so it always
// matches the seed file (server/seed/templates/00_AA_BOOTSTRAP_RECORD.json).
const BOOTSTRAP_RECORD_VALUE = `${DEFAULT_NAMESPACE.toUpperCase().replace(/-/g, '_')}_BOOTSTRAP_RECORD`
// Written by bootstraps that ran before the value was prefixed.
const LEGACY_BOOTSTRAP_RECORD_VALUE = 'BOOTSTRAP_RECORD'

/**
 * What kind of namespace a bootstrap sets up: its seed directory, the record
 * that marks it finished, and the settings a create sends. The app owns two
 * kinds (DESIGN.md): books, and its settings namespace.
 */
export interface BootstrapKind {
  seedDir: string
  recordValue: string
  /** Older record values that also count as finished. */
  legacyRecordValues: string[]
  description: string
  /** Sent on create only; must match the operator's reservation. */
  deletionMode?: 'full'
  /** The reservation command a refused create points to. */
  reserveHint: (ns: string) => string
}

// A new book is created with deletion_mode `full`, so "Delete book" can
// remove it for good (soft-deleted documents plus re-created names block a
// later import or demo load in WIP, see server/lib/book-space.ts). Every
// other delete in the app stays soft.
export const BOOK: BootstrapKind = {
  seedDir: SEED_DIR,
  recordValue: BOOTSTRAP_RECORD_VALUE,
  legacyRecordValues: [LEGACY_BOOTSTRAP_RECORD_VALUE],
  description: 'AuthorAssist app data (bootstrap created)',
  deletionMode: 'full',
  reserveHint: (ns) =>
    `this app may only create a book whose name is reserved for the app's API key, with deletion mode full. ` +
    `If wip-deploy installed the app: wip-deploy app-namespace add wip-aa ${ns} --setting deletion_mode=full. ` +
    `If the key was made in the console: widen the app's key to '${ns}' with a reservation (deletion_mode full).`,
}

// The app's AI settings (server/lib/ai-settings.ts): never a book, so its own
// seeds and its own record.
export const SETTINGS: BootstrapKind = {
  seedDir: join(SEED_DIR, 'settings'),
  recordValue: 'AA_SETTINGS_BOOTSTRAP_RECORD',
  legacyRecordValues: [],
  description: 'AuthorAssist app settings (bootstrap created)',
  reserveHint: (ns) =>
    `this app may only create its settings namespace once it is reserved for the app's API key. ` +
    `If wip-deploy installed the app: wip-deploy app-namespace add wip-aa ${ns}. ` +
    `If the key was made in the console: widen the app's key to '${ns}' with a reservation.`,
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyObj = Record<string, any>

interface BulkItemResult {
  index?: number
  status?: string
  id?: string
  error?: string
  error_code?: string
}

/**
 * Assert that a WIP bulk-write response contains zero per-item errors.
 *
 * WIP's bulk APIs always return HTTP 200 (PoNIF #4 — Bulk-First). Per-item
 * failures are inside `results[i].status === 'error'`. Without this check
 * the namespace ends up partially seeded and BootstrapGate transitions to
 * `ready` anyway.
 */
function assertBulkSuccess(response: unknown, context: string): void {
  const r = response as { results?: BulkItemResult[] } | BulkItemResult[]
  const items = Array.isArray(r) ? r : r.results || []
  const errors = items.filter((i) => i.status === 'error')
  if (errors.length) {
    const summary = errors
      .map((e) =>
        `[${e.index ?? '?'}] ${e.error_code || ''} ${e.error || 'unknown'}`.trim(),
      )
      .join('; ')
    throw new Error(
      `${context}: ${errors.length}/${items.length} items failed — ${summary}`,
    )
  }
}

export type BootstrapStatus = 'unknown' | 'wip_unreachable' | 'needs_bootstrap' | 'incomplete' | 'resume_blocked' | 'ready'

/** The status plus, for 'resume_blocked', the sentence the gate shows. */
export interface BootstrapStatusDetail {
  status: BootstrapStatus
  message?: string
}

export interface BootstrapProgress {
  step: string
  detail: string
  done: boolean
  error?: string
}

/**
 * Check if WIP is reachable, whether the namespace exists, and whether its
 * bootstrap finished.
 *
 * - namespace missing                                → 'needs_bootstrap'
 * - namespace with a bootstrap record                → 'ready'
 * - no record, but the namespace holds documents     → 'resume_blocked'
 * - no record, no documents                          → 'incomplete'
 *
 * No "and has expected templates" check: that's schema reconciliation, a
 * YAC/migration concern, not a startup gate. The bootstrap writes no
 * documents before its record, so documents without a record mean the
 * namespace is in use (a lost record, a restore, data written by tooling),
 * not half-built; a resume there would re-post the seed templates over live
 * data, so it is refused instead of offered.
 */
export async function checkStatus(ns: string, kind: BootstrapKind = BOOK): Promise<BootstrapStatus> {
  return (await checkStatusDetail(ns, kind)).status
}

/** checkStatus() plus the message the gate shows for 'resume_blocked'. */
export async function checkStatusDetail(ns: string, kind: BootstrapKind = BOOK): Promise<BootstrapStatusDetail> {
  let namespaces: Array<{ prefix: string }>
  try {
    namespaces = (await wipGet('/api/registry/namespaces')) as Array<{ prefix: string }>
  } catch {
    return { status: 'wip_unreachable' }
  }

  if (!namespaces.some((n) => n.prefix === ns)) return { status: 'needs_bootstrap' }
  try {
    for (const value of [kind.recordValue, ...kind.legacyRecordValues]) {
      if (await hasBootstrapRecord(ns, value)) return { status: 'ready' }
    }
  } catch {
    return { status: 'wip_unreachable' }
  }

  const n = await countDocuments(ns)
  if (n === null) {
    // Fail closed: a resume is only offered when emptiness is confirmed.
    return {
      status: 'resume_blocked',
      message: `Cannot resume bootstrap: could not check whether '${ns}' already holds documents (the document listing failed). Check that WIP is healthy and reload.`,
    }
  }
  if (n > 0) {
    return {
      status: 'resume_blocked',
      message:
        `Cannot resume bootstrap: '${ns}' (${n} document${n === 1 ? '' : 's'}) already holds data but no bootstrap record, ` +
        `so this namespace is in use, not half-built. Resuming would re-post the app's templates over that data. ` +
        `Delete all documents first, or repair the namespace from the console (restore a backup, or write the missing bootstrap record).`,
    }
  }
  return { status: 'incomplete' }
}

/** Number of documents in the namespace, or null when the listing fails. */
async function countDocuments(ns: string): Promise<number | null> {
  try {
    const docs = (await wipGet(`/api/document-store/documents?namespace=${ns}&page_size=1`)) as { total?: number; items?: unknown[] }
    return docs.total ?? docs.items?.length ?? 0
  } catch {
    return null
  }
}

/**
 * True when the namespace holds at least one document of the given
 * bootstrap-record template; false when the template does not exist (404).
 * Any other failure is thrown: while the Registry is down WIP answers 503
 * registry_unavailable, which says nothing about the record, and reading it
 * as "no record" would show a book in use as half-built.
 */
async function hasBootstrapRecord(ns: string, templateValue: string): Promise<boolean> {
  try {
    const tmpl = (await wipGet(
      `/api/template-store/templates/by-value/${templateValue}?namespace=${ns}`,
    )) as { template_id: string }
    const docs = (await wipGet(
      `/api/document-store/documents?namespace=${ns}&template_id=${tmpl.template_id}&page_size=1`,
    )) as { total?: number; items?: unknown[] }
    return (docs.total ?? docs.items?.length ?? 0) > 0
  } catch (err) {
    if (err instanceof WipHttpError && err.status === 404) return false
    throw err
  }
}

/**
 * Run the full bootstrap. Calls onProgress for each step.
 *
 * Order: namespace → terminologies (terms inline) → ontology term-relations
 * → templates (filename-sorted for dependency order) → AA_BOOTSTRAP_RECORD.
 * The record is written last on purpose: its absence is what marks a run
 * that never finished. The same function serves a fresh bootstrap and a
 * resume, which checkStatusDetail() only allows on an empty namespace.
 */
export async function runBootstrap(
  ns: string,
  onProgress: (p: BootstrapProgress) => void,
  kind: BootstrapKind = BOOK,
): Promise<void> {
  const progress = (step: string, detail: string) =>
    onProgress({ step, detail, done: false })

  // The gate only offers a run for 'needs_bootstrap' and 'incomplete'; refuse
  // the rest here too, so a direct POST cannot re-post the seed templates over
  // a namespace that is in use.
  const current = await checkStatusDetail(ns, kind)
  if (current.status === 'resume_blocked') throw new Error(current.message)
  if (current.status === 'ready') {
    throw new Error(`Bootstrap already complete: '${ns}' holds its bootstrap record. Nothing to run; re-bootstrapping a namespace in use is a console action.`)
  }

  const startedAt = new Date().toISOString()
  const templatesCreated: string[] = []
  const edgeTypesCreated: string[] = []
  const terminologiesCreated: string[] = []

  try {
    // Step 1: Create namespace (idempotent upsert via PUT)
    progress('namespace', `Creating ${ns} namespace...`)
    // An existing namespace (a resumed bootstrap) keeps its mode: switching
    // retain → full needs an explicit confirmation and is the operator's
    // decision.
    const existing = ((await wipGet('/api/registry/namespaces')) as Array<{ prefix: string }>).some((n) => n.prefix === ns)
    try {
      await wipPut(`/api/registry/namespaces/${ns}`, {
        description: kind.description,
        ...(existing || !kind.deletionMode ? {} : { deletion_mode: kind.deletionMode }),
      })
    } catch (err) {
      // The app's own key may create only the namespaces the install reserved
      // for it, with the reserved settings; anything else is a 403.
      if (err instanceof WipHttpError && err.status === 403) {
        throw new Error(
          `WIP refused to create '${ns}': ${kind.reserveHint(ns)} ` +
          `(WIP said: ${err.body.slice(0, 300) || err.message})`,
        )
      }
      throw err
    }

    // Step 2: Load and create terminologies
    progress('terminologies', 'Loading seed data...')
    const termFiles = readdirSync(join(kind.seedDir, 'terminologies'))
      .filter((f) => f.endsWith('.json') && !f.startsWith('_'))
      .sort()

    const terminologies: AnyObj[] = []
    for (const file of termFiles) {
      const data = JSON.parse(readFileSync(join(kind.seedDir, 'terminologies', file), 'utf-8'))
      terminologies.push(data)
    }

    progress('terminologies', `Creating ${terminologies.length} terminologies...`)
    // Forward every behavioural flag the seed declares, preserving an
    // explicit false — a whitelist or truthy spread silently drops what the
    // seed file says. WIP refuses a field it does not know (422), so only
    // the flags WIP still has: a terminology's `extensible` is gone.
    const termBulk = terminologies.map((t) => ({
      value: t.value,
      label: t.label,
      description: t.description || '',
      namespace: ns,
      ...(t.mutable !== undefined ? { mutable: t.mutable } : {}),
      ...(t.case_sensitive !== undefined ? { case_sensitive: t.case_sensitive } : {}),
      ...(t.allow_multiple !== undefined ? { allow_multiple: t.allow_multiple } : {}),
    }))
    // on_conflict=validate: an identical terminology from an earlier run
    // comes back 'unchanged' with its id (a resume); a different one fails
    // loudly with incompatible_config.
    const termResult = (await wipPost(
      '/api/def-store/terminologies?on_conflict=validate',
      termBulk,
    )) as {
      results: Array<{ status: string; id: string; error?: string }>
    }
    assertBulkSuccess(termResult, 'terminologies create')

    const termIdMap = new Map<string, string>()
    termResult.results.forEach((r, i) => {
      const seed = terminologies[i]
      if (r?.id && seed) {
        termIdMap.set(seed.value, r.id)
        terminologiesCreated.push(seed.value)
      }
    })

    // Step 3: Create terms for each terminology
    let totalTerms = 0
    for (const termData of terminologies) {
      const terms = termData.terms || []
      if (!terms.length) continue

      const termId = termIdMap.get(termData.value)
      if (!termId) continue

      progress('terms', `Creating ${terms.length} terms for ${termData.value}...`)
      const termsResult = await wipPost(
        `/api/def-store/terminologies/${termId}/terms?on_conflict=validate`,
        terms,
      )
      assertBulkSuccess(termsResult, `terms create for ${termData.value}`)
      totalTerms += terms.length
    }
    progress('terms', `Created ${totalTerms} terms across ${terminologies.length} terminologies`)

    // Step 4: Create ontology term-relations.
    // AA's registry seeds carry `ontology: "part_of"` as a string HINT
    // (runtime relations are user-created); only an
    // `ontology.relationships[]` array produces bootstrap-time relations.
    const allRelations: AnyObj[] = []
    for (const termData of terminologies) {
      const rels = termData.ontology?.relationships || []
      for (const rel of rels) {
        allRelations.push({
          source_term_id: rel.source,
          target_term_id: rel.target,
          relation_type: rel.type,
        })
      }
    }

    if (allRelations.length) {
      progress('term-relations', `Creating ${allRelations.length} ontology term-relations...`)
      const relsResult = await wipPost(
        `/api/def-store/ontology/term-relations?namespace=${ns}`,
        allRelations,
      )
      assertBulkSuccess(relsResult, 'ontology term-relations create')
    }

    // Step 5: Create templates (sorted by filename prefix for dependency order)
    const templateFiles = readdirSync(join(kind.seedDir, 'templates'))
      .filter((f) => f.endsWith('.json'))
      .sort()

    progress('templates', `Creating ${templateFiles.length} templates...`)
    // Version each template has after this run. A nested template ref must
    // pin a version (CASE-493 provenance); it pins the one created here, so the
    // same seeds work for a fresh namespace (AA_CHAPTER_SLOT is v1) and for one
    // upgraded in place (the upsert made it v2). Seed files are ordered so a
    // referenced template comes first.
    const versions = new Map<string, number>()
    for (const file of templateFiles) {
      const data = JSON.parse(readFileSync(join(kind.seedDir, 'templates', file), 'utf-8'))
      progress('templates', `Creating ${data.value}...`)

      const template: AnyObj = {
        value: data.value,
        label: data.label,
        description: data.description || '',
        namespace: ns,
        identity_fields: data.identity_fields || [],
        fields: data.fields.map((f: AnyObj) => mapField(f, versions)),
      }

      if (data.usage && data.usage !== 'entity') template.usage = data.usage
      if (data.source_templates) template.source_templates = data.source_templates
      if (data.target_templates) template.target_templates = data.target_templates
      if (data.versioned === false) template.versioned = false
      if (data.header_fields) template.header_fields = data.header_fields
      if (data.reporting) template.reporting = data.reporting

      const tplResult = await wipPost(
        '/api/template-store/templates?on_conflict=validate',
        [template],
      )
      assertBulkSuccess(tplResult, `template create ${data.value}`)
      const version = (tplResult as { results?: Array<{ version?: number }> }).results?.[0]?.version
      if (version != null) versions.set(data.value, version)

      if (data.usage === 'relationship') edgeTypesCreated.push(data.value)
      else templatesCreated.push(data.value)
    }

    // Wait for template cache to refresh (PoNIF #6). Without this, the
    // bootstrap-record write below races the just-created template.
    progress('cache', 'Waiting for template cache to refresh...')
    await new Promise((resolve) => setTimeout(resolve, 6000))

    // Step 6: Write the bootstrap-record audit doc — last, see above.
    progress('audit', `Writing ${kind.recordValue} audit doc...`)
    await writeBootstrapRecord(ns, kind.recordValue, {
      startedAt,
      templatesCreated,
      edgeTypesCreated,
      terminologiesCreated,
    })

    onProgress({ step: 'done', detail: 'Bootstrap complete', done: true })
  } catch (err) {
    onProgress({
      step: 'error',
      detail: (err as Error).message,
      done: true,
      error: (err as Error).message,
    })
    throw err
  }
}

/**
 * Write the AA_BOOTSTRAP_RECORD audit doc.
 *
 * Canonical fields: bootstrap_id, app_version, bootstrapped_at, commit_sha,
 * templates_created, edge_types_created, terminologies_created.
 *
 * Resolve the record template's template_id first — the document-store endpoint
 * requires `template_id` (template_value is rejected, CASE-299). Explicit
 * template_version avoids the 5s "latest" cache (PoNIF #6).
 */
async function writeBootstrapRecord(ns: string, recordValue: string, meta: {
  startedAt: string
  templatesCreated: string[]
  edgeTypesCreated: string[]
  terminologiesCreated: string[]
}): Promise<void> {
  const tmpl = (await wipGet(
    `/api/template-store/templates/by-value/${recordValue}?namespace=${ns}`,
  )) as { template_id: string; version: number }

  const bootstrapId = `bootstrap-${meta.startedAt.replace(/[:.]/g, '-')}`
  const doc = {
    template_id: tmpl.template_id,
    template_version: tmpl.version,
    namespace: ns,
    data: {
      bootstrap_id: bootstrapId,
      app_version: process.env.APP_VERSION || 'unknown',
      bootstrapped_at: meta.startedAt,
      commit_sha: process.env.GIT_COMMIT_SHA || 'unknown',
      templates_created: meta.templatesCreated,
      edge_types_created: meta.edgeTypesCreated,
      terminologies_created: meta.terminologiesCreated,
    },
  }
  const result = await wipPost('/api/document-store/documents', [doc])
  assertBulkSuccess(result, `${recordValue} write`)
}

/**
 * Map a seed field definition to WIP template field format.
 *
 * AA addition over the gene-pool template: forwards `array_template_ref`
 * and derives `array_item_type` when the seed omits it — AA's data-model
 * seeds predate the explicit array_item_type convention. CASE-493: nested
 * template refs carry a mandatory pinned version: the version of the
 * referenced template created in this run (`versions`), else the seed's
 * `array_template_ref_version` / `template_ref_version`.
 */
function mapField(f: AnyObj, versions: Map<string, number>): AnyObj {
  const field: AnyObj = {
    name: f.name,
    label: f.label,
    type: f.type,
  }

  if (f.mandatory) field.mandatory = true
  if (f.terminology_ref) field.terminology_ref = f.terminology_ref
  if (f.semantic_type) field.semantic_type = f.semantic_type
  if (f.full_text_indexed) field.full_text_indexed = f.full_text_indexed
  if (f.default_value !== undefined) field.default_value = f.default_value
  if (f.file_config) field.file_config = f.file_config

  // Reference fields
  if (f.reference_type) field.reference_type = f.reference_type
  if (f.target_templates) field.target_templates = f.target_templates
  // CASE-493: object template_ref carries a mandatory pinned version.
  if (f.template_ref) field.template_ref = f.template_ref
  if (f.template_ref) field.template_ref_version = versions.get(f.template_ref) ?? f.template_ref_version

  // Array fields
  if (f.type === 'array') {
    const terminologyRef = f.items?.terminology_ref || f.array_terminology_ref
    const templateRef = f.items?.template_ref || f.array_template_ref
    field.array_item_type =
      f.items?.type || f.array_item_type ||
      (terminologyRef ? 'term' : templateRef ? 'object' : 'string')
    if (terminologyRef) field.array_terminology_ref = terminologyRef
    if (templateRef) {
      field.array_template_ref = templateRef
      // CASE-493: mandatory pinned version for the nested array template.
      field.array_template_ref_version =
        versions.get(templateRef) ?? f.items?.template_ref_version ?? f.array_template_ref_version ?? 1
    }
  }

  // Validation
  if (f.validation) field.validation = f.validation
  if (f.enum) field.validation = { ...field.validation, enum: f.enum }

  return field
}

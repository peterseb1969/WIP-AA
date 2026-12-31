/**
 * Which AI provider and model serve each use (DESIGN.md "AI models:
 * providers and their uses").
 *
 * The settings are a JSON file, AI_SETTINGS_FILE, on the app's writable
 * volume (deployed: /data). Without that variable a change made in Settings
 * lasts until the next restart. While nothing is stored, or the file cannot
 * be read, every use runs on the built-in defaults: the Claude provider,
 * CLAUDE_MODEL (ANALYSE_MODEL / IMPORT_MODEL), the Anthropic key as before.
 *
 * A provider speaks one of two APIs: `anthropic` (the Messages API: Claude,
 * or a local server offering it, such as oMLX) or `openai-compatible` (chat
 * completions: oMLX, LM Studio, Ollama, vLLM, hosted services). A provider
 * without `api` is `anthropic`, as every provider was before. The calls go
 * through one interface (lib/llm.ts).
 *
 * Keys never go into the settings file, and the writer never names a key
 * variable: AA finds a provider's key by the provider's ID. In order:
 *   1. a key typed into the Settings page (AI_KEYS_DIR/<provider_id> when that
 *      mount is set, else until restart);
 *   2. the deployment's keys file, AI_PROVIDER_KEYS_FILE: one `<provider_id>=<key>`
 *      line per provider, supplied by the operator as a secret;
 *   3. the environment variable AI_KEY_<PROVIDER_ID> (hyphens as underscores),
 *      or the AI_KEY_ variable an older settings file names in `key_env`.
 * A provider on api.anthropic.com over the Anthropic API gets the Anthropic
 * key instead, with its own resolution (lib/anthropic-key.ts); no other
 * provider ever gets it. A typed key belongs to the address it was typed for:
 * saving the provider under another address or API drops it.
 */
import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { anthropicKey, getKeyStatus as anthropicKeyStatus } from './anthropic-key.js'
import { anthropicProvider, openAICompatibleProvider, type Provider } from './llm.js'
import { describeAiError, type AiFailure } from './ai-errors.js'

export type AiUse = 'ASK' | 'ANALYSE' | 'IMPORT_EXTRACT'
export const AI_USES: AiUse[] = ['ASK', 'ANALYSE', 'IMPORT_EXTRACT']

export type AiApi = 'anthropic' | 'openai-compatible'
export const AI_APIS: AiApi[] = ['anthropic', 'openai-compatible']

export interface AiProvider {
  provider_id: string
  label: string
  /** The API's base address: Anthropic's without /v1 (https://api.anthropic.com), an OpenAI-compatible one with it (http://…:8092/v1). */
  base_url: string
  /** Absent: anthropic. */
  api?: AiApi
  /**
   * Older settings files only: the AI_KEY_ variable holding the key. New
   * providers leave it out, and AA looks for AI_KEY_<PROVIDER_ID> instead.
   */
  key_env?: string
}

export const apiOf = (p: AiProvider): AiApi => p.api ?? 'anthropic'

export interface AiAssignment {
  use: AiUse
  provider_id: string
  model: string
}

export interface AiSettings {
  providers: AiProvider[]
  assignments: AiAssignment[]
}

const DEFAULT_MODEL = 'claude-haiku-4-5-20251001'
const CLAUDE_ID = 'claude'

/** The settings in effect while none are stored: exactly the behaviour before settings existed. */
export function defaultSettings(): AiSettings {
  const claude = process.env.CLAUDE_MODEL || DEFAULT_MODEL
  return {
    providers: [{ provider_id: CLAUDE_ID, label: 'Claude (Anthropic)', base_url: 'https://api.anthropic.com', api: 'anthropic' }],
    assignments: [
      { use: 'ASK', provider_id: CLAUDE_ID, model: claude },
      { use: 'ANALYSE', provider_id: CLAUDE_ID, model: process.env.ANALYSE_MODEL || claude },
      { use: 'IMPORT_EXTRACT', provider_id: CLAUDE_ID, model: process.env.IMPORT_MODEL || claude },
    ],
  }
}

// ---------- Reading and writing the settings file ----------

export interface LoadedSettings extends AiSettings {
  /** 'file': AI_SETTINGS_FILE; 'memory': saved without a file, until restart; 'default': nothing stored (or unreadable). */
  source: 'file' | 'memory' | 'default'
  /** Counts the saves, starting at 1. */
  version?: number
  saved_at?: string
  /** Whether a save survives a restart (AI_SETTINGS_FILE set). */
  persistable: boolean
  /** Why the defaults are in effect, when the file could not be read. */
  error?: string
}

interface StoredSettings extends AiSettings {
  version: number
  saved_at: string
}

const settingsFile = (): string | undefined => process.env.AI_SETTINGS_FILE || undefined

// Saved while AI_SETTINGS_FILE is unset: kept until the next restart.
let inMemory: StoredSettings | null = null

/** Forget settings saved without a file (tests). */
export function forgetSettings(): void {
  inMemory = null
}

function readStored(): { stored: StoredSettings | null; error?: string } {
  const f = settingsFile()
  if (!f) return { stored: inMemory }
  let text: string
  try {
    text = readFileSync(f, 'utf-8')
  } catch (err) {
    // No file yet is the normal start: nothing stored.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { stored: null }
    return { stored: null, error: `cannot read ${f}: ${(err as Error).message}` }
  }
  try {
    const data = JSON.parse(text) as Partial<StoredSettings>
    if (!Array.isArray(data.providers) || !Array.isArray(data.assignments)) throw new Error('providers and assignments are missing')
    return { stored: { version: data.version ?? 1, saved_at: data.saved_at ?? '', providers: data.providers, assignments: data.assignments } }
  } catch (err) {
    return { stored: null, error: `${f} is not valid settings: ${(err as Error).message}` }
  }
}

/** The settings in effect: the stored ones, else the defaults. */
export async function loadSettings(): Promise<LoadedSettings> {
  const persistable = !!settingsFile()
  const { stored, error } = readStored()
  if (!stored) return { source: 'default', persistable, ...defaultSettings(), ...(error ? { error } : {}) }
  return {
    source: persistable ? 'file' : 'memory',
    persistable,
    version: stored.version,
    saved_at: stored.saved_at,
    providers: stored.providers,
    assignments: stored.assignments,
  }
}

// A provider may name only these variables for its key, so the settings can
// never send another server secret (WIP_API_KEY, …) to a provider's URL. The
// Anthropic key goes to Anthropic only.
const KEY_ENV = /^(ANTHROPIC_API_KEY|AI_KEY_[A-Z0-9_]{1,56})$/
const PROVIDER_ID = /^[a-z][a-z0-9-]{0,39}$/
const BASE_URL = /^https?:\/\/\S+$/
const ANTHROPIC_HOST = 'api.anthropic.com'

function hostOf(url: string): string {
  try { return new URL(url).host } catch { return '' }
}

/** Problems that make a settings payload unusable; a save refuses them all. */
export function checkSettings(s: AiSettings): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  for (const p of s.providers) {
    const name = `provider '${p.provider_id}'`
    if (!PROVIDER_ID.test(p.provider_id ?? '')) problems.push(`${name}: the ID must start with a lowercase letter and hold only lowercase letters, digits and hyphens (at most 40)`)
    if (!p.label?.trim()) problems.push(`${name}: a name is required`)
    if (!BASE_URL.test((p.base_url ?? '').trim())) problems.push(`${name}: the address must start with http:// or https://`)
    if (p.api !== undefined && !AI_APIS.includes(p.api)) problems.push(`${name}: the API must be anthropic or openai-compatible`)
    if (p.key_env && !KEY_ENV.test(p.key_env)) problems.push(`${name}: the key variable must be ANTHROPIC_API_KEY or start with AI_KEY_`)
    if (p.key_env === 'ANTHROPIC_API_KEY' && (hostOf(p.base_url) !== ANTHROPIC_HOST || apiOf(p) !== 'anthropic')) problems.push(`${name}: ANTHROPIC_API_KEY is only sent to ${ANTHROPIC_HOST}, over the Anthropic API`)
    if (ids.has(p.provider_id)) problems.push(`${name} is listed twice`)
    ids.add(p.provider_id)
  }
  const uses = new Set<string>()
  for (const a of s.assignments) {
    if (!AI_USES.includes(a.use)) problems.push(`'${a.use}' is not a use`)
    if (uses.has(a.use)) problems.push(`use ${a.use} is assigned twice`)
    uses.add(a.use)
    if (!ids.has(a.provider_id)) problems.push(`use ${a.use} names provider '${a.provider_id}', which is not in the list`)
    if (!a.model?.trim()) problems.push(`use ${a.use} has no model`)
  }
  return problems
}

/**
 * Store the settings as the next version: in AI_SETTINGS_FILE when set, else
 * until restart. `keys` holds keys typed with this save, by provider ID; they
 * are kept as typed keys once the settings are stored. A typed key whose
 * provider is gone, or now has another address or API, is dropped: a key
 * belongs to the server it was typed for.
 */
export async function saveSettings(s: AiSettings, keys: Record<string, string> = {}): Promise<LoadedSettings> {
  const problems = checkSettings(s)
  const typed = Object.entries(keys).map(([id, k]) => [id, typeof k === 'string' ? k.trim() : ''] as const).filter(([, k]) => k)
  for (const [id] of typed) {
    const p = s.providers.find((x) => x.provider_id === id)
    if (!p) problems.push(`a key was given for '${id}', which is not in the list`)
    else if (isAnthropicHosted(p)) problems.push(`provider '${id}': set the Anthropic key in its own field`)
  }
  if (problems.length) throw new Error(problems.join('; '))
  const clean = (p: AiProvider): AiProvider => ({
    provider_id: p.provider_id,
    label: p.label.trim(),
    base_url: p.base_url.trim().replace(/\/+$/, ''),
    api: apiOf(p),
    ...(p.key_env ? { key_env: p.key_env } : {}),
  })
  const { stored } = readStored()
  const next: StoredSettings = {
    version: (stored?.version ?? 0) + 1,
    saved_at: new Date().toISOString(),
    providers: s.providers.map(clean),
    assignments: s.assignments.map((a) => ({ use: a.use, provider_id: a.provider_id, model: a.model.trim() })),
  }
  const f = settingsFile()
  if (f) {
    // Written beside the file and renamed over it, so a crash mid-write
    // never leaves half a file behind.
    mkdirSync(dirname(f), { recursive: true })
    const tmp = `${f}.${process.pid}.tmp`
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n')
    renameSync(tmp, f)
  } else {
    inMemory = next
  }
  for (const before of stored?.providers ?? []) {
    const after = next.providers.find((p) => p.provider_id === before.provider_id)
    if (!after || after.base_url !== before.base_url.replace(/\/+$/, '') || apiOf(after) !== apiOf(before)) removeTypedKey(before.provider_id)
  }
  for (const [id, k] of typed) setTypedKey(id, k)
  return loadSettings()
}

// ---------- Keys ----------

const typedKeys = new Map<string, string>()

function keyFile(providerId: string): string | null {
  const dir = process.env.AI_KEYS_DIR
  return dir ? join(dir, providerId) : null
}

function keyFromFile(providerId: string): string {
  const f = keyFile(providerId)
  if (!f) return ''
  try { return readFileSync(f, 'utf-8').trim() } catch { return '' }
}

/** Whether a provider is Anthropic itself: the only one that gets the Anthropic key. */
export const isAnthropicHosted = (p: AiProvider): boolean =>
  hostOf(p.base_url) === ANTHROPIC_HOST && apiOf(p) === 'anthropic'

/** The environment variable AA reads a provider's key from: an older file's key_env, else AI_KEY_<ID>. */
export function keyEnvFor(p: AiProvider): string {
  if (p.key_env && p.key_env !== 'ANTHROPIC_API_KEY' && KEY_ENV.test(p.key_env)) return p.key_env
  return `AI_KEY_${p.provider_id.toUpperCase().replace(/-/g, '_')}`
}

/**
 * The operator's keys, from AI_PROVIDER_KEYS_FILE: `<provider_id>=<key>` per
 * line; blank lines and lines starting with # are skipped. Read on every
 * call, so a rotated secret applies without a restart.
 */
export function deploymentKeys(): Map<string, string> {
  const keys = new Map<string, string>()
  const f = process.env.AI_PROVIDER_KEYS_FILE
  if (!f) return keys
  let text = ''
  try { text = readFileSync(f, 'utf-8') } catch { return keys }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue
    const id = line.slice(0, eq).trim()
    const key = line.slice(eq + 1).trim()
    if (PROVIDER_ID.test(id) && key) keys.set(id, key)
  }
  return keys
}

export type KeySource = 'settings' | 'deployment' | 'environment' | 'none'

function resolveKey(p: AiProvider): { key: string; source: KeySource } {
  const typed = typedKeys.get(p.provider_id) || keyFromFile(p.provider_id)
  if (typed) return { key: typed, source: 'settings' }
  const deployed = deploymentKeys().get(p.provider_id)
  if (deployed) return { key: deployed, source: 'deployment' }
  const env = process.env[keyEnvFor(p)]
  if (env) return { key: env, source: 'environment' }
  return { key: '', source: 'none' }
}

/** The key for a provider, or '' when none is set. */
export function providerKey(p: AiProvider): string {
  if (isAnthropicHosted(p)) return anthropicKey()
  // A provider still naming another server secret (or the Anthropic key
  // away from Anthropic) gets nothing; checkSettings refuses such a file.
  if (p.key_env && !KEY_ENV.test(p.key_env)) return ''
  if (p.key_env === 'ANTHROPIC_API_KEY') return ''
  return resolveKey(p).key
}

export interface KeyState {
  configured: boolean
  /** Last 4 characters, never the key. */
  last4: string | null
  source: KeySource
  /** The Anthropic key, set in its own field on the Settings page. */
  anthropic: boolean
  /** Whether a key typed now survives a restart. */
  persistable: boolean
  /** The variable AA would also read the key from (not for Anthropic). */
  env: string | null
}

export function keyState(p: AiProvider): KeyState {
  if (isAnthropicHosted(p)) {
    const s = anthropicKeyStatus()
    const source: KeySource = s.source === 'override' || s.source === 'file' ? 'settings' : s.source === 'env' ? 'environment' : 'none'
    return { configured: s.configured, last4: s.last4, source, anthropic: true, persistable: s.persistable, env: null }
  }
  const key = providerKey(p)
  const { source } = key ? resolveKey(p) : { source: 'none' as const }
  return { configured: !!key, last4: key ? key.slice(-4) : null, source, anthropic: false, persistable: !!process.env.AI_KEYS_DIR, env: keyEnvFor(p) }
}

/** Keep a key typed into Settings: in AI_KEYS_DIR when set, else until restart. */
export function setTypedKey(providerId: string, key: string): { persisted: boolean } {
  typedKeys.set(providerId, key)
  const f = keyFile(providerId)
  if (!f) return { persisted: false }
  mkdirSync(process.env.AI_KEYS_DIR!, { recursive: true })
  writeFileSync(f, key, { mode: 0o600 })
  return { persisted: true }
}

/** Forget a key typed into Settings; the deployment's key, if any, applies again. */
export function removeTypedKey(providerId: string): void {
  typedKeys.delete(providerId)
  const f = keyFile(providerId)
  if (f) rmSync(f, { force: true })
}

// ---------- Clients ----------

// A provider without a key gets a placeholder its server ignores. `key`
// given (a trial with a key typed but not yet saved, or '' for none)
// replaces the stored one.
const sdkKey = (p: AiProvider, key?: string) => (key !== undefined ? key : providerKey(p)) || 'not-needed'

/** The model interface for a provider and model: the only place either SDK client is built. */
export function providerFor(p: AiProvider, model: string, key?: string): Provider {
  return apiOf(p) === 'openai-compatible'
    ? openAICompatibleProvider(new OpenAI({ apiKey: sdkKey(p, key), baseURL: p.base_url }), model)
    : anthropicProvider(new Anthropic({ apiKey: sdkKey(p, key), baseURL: p.base_url }), model)
}

export interface UseTarget {
  provider: Provider
  model: string
  config: AiProvider
}

/** The provider and model for one use, or the reason there is none. */
export async function targetFor(use: AiUse): Promise<UseTarget | { unavailable: string }> {
  const s = await loadSettings()
  const a = s.assignments.find((x) => x.use === use)
  if (!a) return { unavailable: `No AI model is assigned to ${use} — choose one in Settings.` }
  const p = s.providers.find((x) => x.provider_id === a.provider_id)
  if (!p) return { unavailable: `The provider '${a.provider_id}' chosen for ${use} is not in the settings.` }
  // Only Anthropic is known to need a key; another provider without one is
  // tried as it is, and its own refusal is reported.
  if (isAnthropicHosted(p) && !providerKey(p)) return { unavailable: 'No Anthropic API key — set one in Settings.' }
  return { provider: providerFor(p, a.model), model: a.model, config: p }
}

/** targetFor, throwing the reason instead of returning it. */
export async function requireTarget(use: AiUse): Promise<UseTarget> {
  const t = await targetFor(use)
  if ('unavailable' in t) throw new Error(t.unavailable)
  return t
}

// ---------- Model list and Test ----------

/** The models a provider offers (its /v1/models), sorted. */
export async function listModels(p: AiProvider, key?: string): Promise<string[]> {
  if (apiOf(p) === 'openai-compatible') {
    const page = await new OpenAI({ apiKey: sdkKey(p, key), baseURL: p.base_url }).models.list()
    return page.data.map((m) => m.id).sort()
  }
  const page = await new Anthropic({ apiKey: sdkKey(p, key), baseURL: p.base_url }).models.list({ limit: 1000 })
  return page.data.map((m) => m.id).sort()
}

export interface TestResult {
  ok: boolean
  ms: number
  /** For a tool test: whether the model answered with a tool call. */
  toolCall?: boolean
  error?: string
  /** Why it failed, for the page to explain (lib/ai-errors.ts). */
  reason?: AiFailure
}

/**
 * Send one small request. With `tools`, ask a question only a tool can answer
 * and report whether the model called it: the Ask bar works only with models
 * that call tools.
 */
export async function testModel(p: AiProvider, model: string, tools = false, key?: string): Promise<TestResult> {
  const started = Date.now()
  try {
    const res = await providerFor(p, model, key).complete({
      system: tools ? 'Answer with the tools you are given.' : 'Reply with the single word OK.',
      messages: [{ role: 'user', content: tools ? 'How many chapters does the book have? Use the tool.' : 'Reply with OK.' }],
      tools: tools ? [{ name: 'count_chapters', description: 'Returns the number of chapters in the book', parameters: { type: 'object', properties: {} } }] : [],
    })
    const toolCall = res.toolCalls.length > 0
    return { ok: !tools || toolCall, ms: Date.now() - started, ...(tools ? { toolCall } : {}) }
  } catch (err) {
    const d = describeAiError(err, p.base_url)
    return { ok: false, ms: Date.now() - started, error: d.detail, reason: d.reason }
  }
}

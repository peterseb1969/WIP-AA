/**
 * Settings → AI models: the providers the app may use and which provider and
 * model serve each use (DESIGN.md "AI models: providers and their uses";
 * server/lib/ai-settings.ts, server/config.routes.ts).
 *
 * One card per provider: name, API, address and an optional key. Connect
 * checks the address and loads the provider's models, and says on the card
 * why it failed when it does. Stored providers connect on their own when the
 * page opens. The writer never sees a provider ID or a key variable: a new
 * provider's ID comes from its name, and the server finds keys by ID.
 *
 * The form edits a draft; Save stores it, and the keys typed with it, as the
 * next version of the settings. A key typed but not saved is sent only with
 * that card's Connect or Test, never stored.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, Cpu, Loader2, Plug, Plus, Trash2, XCircle } from 'lucide-react'
import { idFromName } from '../lib/providerId'

const API = `${import.meta.env.BASE_URL}server-api/config/ai`

type Use = 'ASK' | 'ANALYSE' | 'IMPORT_EXTRACT'
type Api = 'anthropic' | 'openai-compatible'
type Failure =
  | 'certificate' | 'localhost' | 'refused' | 'unknown_host' | 'timeout'
  | 'key_refused' | 'forbidden' | 'not_found' | 'http' | 'other'

interface Provider {
  provider_id: string
  label: string
  base_url: string
  api?: Api
  /** Older settings files only; kept as it is, never edited here. */
  key_env?: string
}

/** A provider as the form holds it: `uid` is stable while the ID of a new one follows its name. */
interface Draft extends Provider {
  uid: string
  isNew: boolean
}

const apiOf = (p: Provider): Api => p.api ?? 'anthropic'

interface KeyState {
  configured: boolean
  last4: string | null
  source: 'settings' | 'deployment' | 'environment' | 'none'
  anthropic: boolean
  persistable: boolean
  env: string | null
}

interface Assignment {
  use: Use
  provider_id: string
  model: string
}

interface AiState {
  source: 'file' | 'memory' | 'default'
  version: number | null
  persistable: boolean
  error: string | null
  uses: Use[]
  apis: Api[]
  providers: Array<Provider & { key: KeyState }>
  assignments: Assignment[]
  /** The Anthropic key, whether or not a Claude provider is listed. */
  anthropicKey: KeyState
  agentReady: boolean
}

interface TestResult {
  ok: boolean
  ms: number
  toolCall?: boolean
  error?: string
  reason?: Failure
}

type Connection =
  | { status: 'connecting' }
  | { status: 'ok'; models: string[] }
  | { status: 'failed'; reason: Failure; detail: string }

class CallError extends Error {
  constructor(message: string, readonly reason: Failure) { super(message) }
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({})) as { error?: string; reason?: Failure }
  if (!res.ok) throw new CallError(data.error || `HTTP ${res.status}`, data.reason ?? 'other')
  return data as T
}

const ANTHROPIC_HOST = 'api.anthropic.com'
const cleanUrl = (u: string) => u.trim().replace(/\/+$/, '')
const hostOf = (u: string) => { try { return new URL(cleanUrl(u)).host } catch { return u.trim() } }
const isAnthropicHosted = (p: Provider) => hostOf(p.base_url) === ANTHROPIC_HOST && apiOf(p) === 'anthropic'
const CLAUDE: Provider = { provider_id: 'claude', label: 'Claude (Anthropic)', base_url: 'https://api.anthropic.com', api: 'anthropic' }

const strip = ({ uid: _uid, isNew: _isNew, ...p }: Draft): Provider => ({ ...p, base_url: cleanUrl(p.base_url), label: p.label.trim() })

const input = 'w-full px-2 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary'
const smallButton = 'inline-flex items-center gap-1 px-2 py-1 text-xs rounded-md border border-gray-300 hover:bg-gray-50 disabled:opacity-50'

let uidCounter = 0
const nextUid = () => `p${++uidCounter}`

export default function AiModelsSection() {
  const { t } = useTranslation()
  const [state, setState] = useState<AiState | null>(null)
  const [providers, setProviders] = useState<Draft[]>([])
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [connections, setConnections] = useState<Record<string, Connection>>({})
  const [tests, setTests] = useState<Partial<Record<Use, TestResult | 'running'>>>({})
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  // Answers to an earlier Connect of the same card are dropped.
  const connectRun = useRef<Record<string, number>>({})

  const connect = useCallback(async (d: Draft, key?: string) => {
    const run = (connectRun.current[d.uid] ?? 0) + 1
    connectRun.current[d.uid] = run
    setConnections((c) => ({ ...c, [d.uid]: { status: 'connecting' } }))
    let next: Connection
    try {
      const { models } = await call<{ models: string[] }>('/models', 'POST', { provider: strip(d), ...(key?.trim() ? { key: key.trim() } : {}) })
      next = { status: 'ok', models }
    } catch (err) {
      next = { status: 'failed', reason: err instanceof CallError ? err.reason : 'other', detail: (err as Error).message }
    }
    if (connectRun.current[d.uid] === run) setConnections((c) => ({ ...c, [d.uid]: next }))
  }, [])

  const adopt = useCallback((s: AiState) => {
    setState(s)
    const drafts = s.providers.map(({ key: _key, ...p }) => ({ ...p, uid: nextUid(), isNew: false }))
    setProviders(drafts)
    setAssignments(s.uses.map((use) => s.assignments.find((a) => a.use === use) ?? { use, provider_id: '', model: '' }))
    setConnections({})
    // Stored providers connect on their own, so their models are there to
    // choose from; Anthropic not before its key is set, as it would refuse.
    for (const d of drafts) {
      const keyless = isAnthropicHosted(d) && !s.anthropicKey.configured
      if (d.base_url && !keyless) void connect(d)
    }
  }, [connect])

  // Only the effect's last run applies its answer: in development React runs
  // an effect twice, and the first run's late answer used to overwrite what
  // the writer had started typing.
  useEffect(() => {
    let current = true
    call<AiState>('').then((s) => { if (current) adopt(s) }).catch((err: Error) => { if (current) setLoadError(err.message) })
    return () => { current = false }
  }, [adopt])

  if (!state) {
    return (
      <section className="bg-white border border-gray-200 rounded-lg p-5 mt-6">
        <p className="text-sm text-text-muted">{loadError ?? t('common.loading')}</p>
      </section>
    )
  }

  const storedKey = (d: Draft): KeyState | undefined => {
    // There is one Anthropic key, whichever card shows it.
    if (isAnthropicHosted(d)) return state.anthropicKey
    const s = state.providers.find((x) => x.provider_id === d.provider_id)
    return s && !d.isNew && s.base_url === cleanUrl(d.base_url) && apiOf(s) === apiOf(d) ? s.key : undefined
  }

  const setProvider = (uid: string, patch: Partial<Provider>) => {
    const old = providers.find((p) => p.uid === uid)
    if (!old) return
    let next: Draft = { ...old, ...patch }
    // A new provider's ID follows its name until it is saved; the uses that chose it follow too.
    if (old.isNew && patch.label !== undefined) {
      const taken = new Set(providers.filter((p) => p.uid !== uid).map((p) => p.provider_id))
      next = { ...next, provider_id: idFromName(patch.label, taken) }
      if (old.provider_id && next.provider_id !== old.provider_id) {
        setAssignments((as) => as.map((a) => (a.provider_id === old.provider_id ? { ...a, provider_id: next.provider_id } : a)))
      }
    }
    setProviders((ps) => ps.map((p) => (p.uid === uid ? next : p)))
    // An answer about the old address no longer applies.
    if (patch.base_url !== undefined || patch.api !== undefined) setConnections((c) => { const { [uid]: _gone, ...rest } = c; return rest })
  }

  const draftOf = (id: string) => providers.find((p) => p.provider_id === id)
  const modelsOf = (id: string): string[] | undefined => {
    const d = draftOf(id)
    const c = d && connections[d.uid]
    return c?.status === 'ok' ? c.models : undefined
  }

  const setAssignment = (use: Use, patch: Partial<Assignment>) =>
    setAssignments((as) => as.map((a) => (a.use === use ? { ...a, ...patch } : a)))

  const chooseProvider = (use: Use, providerId: string) => {
    const list = modelsOf(providerId)
    setAssignment(use, { provider_id: providerId, model: list?.[0] ?? '' })
    setTests((r) => ({ ...r, [use]: undefined }))
  }

  const test = async (a: Assignment) => {
    const d = draftOf(a.provider_id)
    if (!d || !a.model) return
    setTests((r) => ({ ...r, [a.use]: 'running' }))
    try {
      const key = keys[d.uid]?.trim()
      const result = await call<TestResult>('/test', 'POST', { provider: strip(d), model: a.model, tools: a.use === 'ASK', ...(key ? { key } : {}) })
      setTests((r) => ({ ...r, [a.use]: result }))
    } catch (err) {
      setTests((r) => ({ ...r, [a.use]: { ok: false, ms: 0, error: (err as Error).message, reason: err instanceof CallError ? err.reason : 'other' } }))
    }
  }

  const save = async () => {
    setBusy(true)
    setSaveError(null)
    setSaved(false)
    try {
      const typed = Object.fromEntries(providers.flatMap((d) => {
        const k = keys[d.uid]?.trim()
        return k ? [[d.provider_id, k]] : []
      }))
      const body = {
        providers: providers.map(strip),
        assignments: assignments.filter((a) => a.provider_id && a.model.trim()),
        keys: typed,
      }
      adopt(await call<AiState>('', 'PUT', body))
      setKeys({})
      setTests({})
      setSaved(true)
    } catch (err) {
      setSaveError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const removeKey = async (d: Draft) => {
    setBusy(true)
    try {
      adopt(await call<AiState>(`/key/${encodeURIComponent(d.provider_id)}`, 'DELETE'))
    } catch (err) {
      setSaveError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const failure = (reason: Failure, url: string, detail?: string) => {
    const host = hostOf(url)
    const hint = t(`settings.ai.hint_${reason}`, { host, defaultValue: '' })
    return (
      <div className="text-xs text-danger space-y-0.5">
        <p className="inline-flex items-start gap-1"><XCircle className="w-3 h-3 mt-0.5 flex-shrink-0" /> {t(`settings.ai.fail_${reason}`, { host })}</p>
        {hint && <p className="text-text-muted">{hint}</p>}
        {detail && <p className="text-text-muted break-all">{detail}</p>}
      </div>
    )
  }

  const keyLine = (d: Draft) => {
    const k = storedKey(d)
    if (!k || !k.configured) return isAnthropicHosted(d) ? <span className="text-danger">{t('settings.ai.key_anthropic_missing')}</span> : t('settings.ai.key_none')
    return (
      <span className="inline-flex items-center gap-2">
        <span className="text-success">{t(`settings.ai.key_source_${k.source}`, { last4: k.last4, env: k.env ?? 'ANTHROPIC_API_KEY' })}</span>
        {k.source === 'settings' && !d.isNew && (
          <button className={smallButton} disabled={busy} onClick={() => removeKey(d)}>{t('settings.ai.remove_key')}</button>
        )}
        {!k.persistable && k.source === 'settings' && <span className="text-text-muted">{t('settings.ai.key_until_restart')}</span>}
      </span>
    )
  }

  const addClaude = () => {
    const d: Draft = { ...CLAUDE, uid: nextUid(), isNew: true, provider_id: idFromName('claude', new Set(providers.map((p) => p.provider_id))) }
    setProviders((ps) => [...ps, d])
    if (state.anthropicKey.configured) void connect(d)
  }

  const useForAll = (a: Assignment) => {
    setAssignments((as) => as.map((x) => ({ ...x, provider_id: a.provider_id, model: a.model })))
    setTests({})
  }

  const hasClaude = providers.some(isAnthropicHosted)

  return (
    <section className="bg-white border border-gray-200 rounded-lg p-5 mt-6 space-y-5" aria-labelledby="ai-models-title">
      <div>
        <div className="flex items-center gap-2">
          <Cpu className="w-5 h-5 text-primary" />
          <h2 id="ai-models-title" className="text-lg font-semibold text-text">{t('settings.ai.title')}</h2>
        </div>
        <p className="text-sm text-text-muted mt-1">{t('settings.ai.description')}</p>
      </div>

      {state.source === 'default' && <p className="text-sm text-text-muted">{t('settings.ai.source_default')}</p>}
      {state.error && <p role="alert" className="text-sm text-danger">{state.error}</p>}

      <div>
        <h3 className="text-sm font-semibold text-text mb-2">{t('settings.ai.providers')}</h3>
        <ul className="space-y-3" aria-label={t('settings.ai.providers')}>
          {providers.map((d) => {
            const c = connections[d.uid]
            const anthropic = isAnthropicHosted(d)
            const k = storedKey(d)
            return (
              <li key={d.uid} className="border border-gray-200 rounded-md p-3 space-y-2" aria-label={d.label || t('settings.ai.new_provider')}>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="text-xs text-text-muted">
                    {t('settings.ai.provider_label')}
                    <input className={input} value={d.label} onChange={(e) => setProvider(d.uid, { label: e.target.value })} />
                  </label>
                  <label className="text-xs text-text-muted">
                    {t('settings.ai.api')}
                    <select className={input} value={apiOf(d)} onChange={(e) => setProvider(d.uid, { api: e.target.value as Api })}>
                      {state.apis.map((a) => <option key={a} value={a}>{t(`settings.ai.api_${a}`)}</option>)}
                    </select>
                  </label>
                  <div className="text-xs text-text-muted sm:col-span-2">
                    <label>
                      {t('settings.ai.base_url')}
                      <input
                        className={input}
                        value={d.base_url}
                        placeholder={apiOf(d) === 'openai-compatible' ? 'http://host.containers.internal:8092/v1' : 'https://api.anthropic.com'}
                        aria-describedby={`base-url-hint-${d.uid}`}
                        onChange={(e) => setProvider(d.uid, { base_url: e.target.value })}
                      />
                    </label>
                    {/* A description, not part of the field's name. */}
                    <p id={`base-url-hint-${d.uid}`} className="mt-1">{t(`settings.ai.base_url_hint_${apiOf(d)}`)}</p>
                  </div>
                  <label className="text-xs text-text-muted sm:col-span-2">
                    {t('settings.ai.api_key')}
                    <input
                      type="password"
                      autoComplete="off"
                      className={input}
                      value={keys[d.uid] ?? ''}
                      placeholder={k?.configured ? t('settings.ai.api_key_replace') : anthropic ? 'sk-ant-…' : t('settings.ai.api_key_optional')}
                      onChange={(e) => setKeys((ks) => ({ ...ks, [d.uid]: e.target.value }))}
                    />
                  </label>
                  <div className="text-xs text-text-muted sm:col-span-2">{keyLine(d)}</div>
                </div>
                <div className="flex gap-2 items-start">
                  <button className={smallButton} disabled={!d.base_url.trim() || c?.status === 'connecting'} onClick={() => connect(d, keys[d.uid])}>
                    {c?.status === 'connecting' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plug className="w-3 h-3" />}
                    {t('settings.ai.connect')}
                  </button>
                  <div role="status" className="flex-1 self-center">
                    {c?.status === 'connecting' && <span className="text-xs text-text-muted">{t('settings.ai.connecting')}</span>}
                    {c?.status === 'ok' && (
                      <span className="inline-flex items-center gap-1 text-xs text-success">
                        <CheckCircle2 className="w-3 h-3" />
                        {c.models.length ? t('settings.ai.connected', { count: c.models.length }) : t('settings.ai.connected_none')}
                      </span>
                    )}
                    {c?.status === 'failed' && failure(c.reason, d.base_url, c.detail)}
                  </div>
                  <button className={smallButton} aria-label={t('settings.ai.remove', { label: d.label || d.provider_id })} onClick={() => setProviders((ps) => ps.filter((p) => p.uid !== d.uid))}>
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
        <button
          className={`${smallButton} mt-2`}
          onClick={() => setProviders((ps) => [...ps, { uid: nextUid(), isNew: true, provider_id: '', label: '', base_url: '', api: 'openai-compatible' }])}
        >
          <Plus className="w-3 h-3" /> {t('settings.ai.add_provider')}
        </button>
        {!hasClaude && (
          <button className={`${smallButton} mt-2 ml-2`} onClick={addClaude}>
            <Plus className="w-3 h-3" /> {t('settings.ai.add_claude')}
            {state.anthropicKey.configured && <span className="text-text-muted">{t('settings.ai.add_claude_key', { last4: state.anthropicKey.last4 })}</span>}
          </button>
        )}
      </div>

      <div>
        <h3 className="text-sm font-semibold text-text mb-2">{t('settings.ai.uses')}</h3>
        <div className="space-y-3">
          {assignments.map((a) => {
            const result = tests[a.use]
            const list = a.provider_id ? modelsOf(a.provider_id) : undefined
            const d = a.provider_id ? draftOf(a.provider_id) : undefined
            return (
              <fieldset key={a.use} className="border border-gray-200 rounded-md p-3">
                <legend className="text-sm font-medium text-text px-1">{t(`settings.ai.use_${a.use}`)}</legend>
                {a.use === 'ASK' && !state.agentReady && <p className="text-xs text-text-muted mb-2">{t('settings.ai.agent_not_ready')}</p>}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="text-xs text-text-muted">
                    {t('settings.ai.provider')}
                    <select className={input} value={a.provider_id} onChange={(e) => chooseProvider(a.use, e.target.value)}>
                      <option value="">—</option>
                      {providers.filter((p) => p.provider_id).map((p) => <option key={p.uid} value={p.provider_id}>{p.label || p.provider_id}</option>)}
                    </select>
                  </label>
                  <div className="text-xs text-text-muted">
                    <label>
                      {t('settings.ai.model')}
                      {list ? (
                        <select className={input} value={a.model} onChange={(e) => setAssignment(a.use, { model: e.target.value })}>
                          {!a.model && <option value="">{t('settings.ai.model_choose')}</option>}
                          {a.model && !list.includes(a.model) && <option value={a.model}>{t('settings.ai.model_not_offered', { model: a.model })}</option>}
                          {list.map((m) => <option key={m} value={m}>{m}</option>)}
                        </select>
                      ) : (
                        <input className={input} value={a.model} aria-describedby={`model-hint-${a.use}`} onChange={(e) => setAssignment(a.use, { model: e.target.value })} />
                      )}
                    </label>
                    {!list && a.provider_id && <p id={`model-hint-${a.use}`} className="mt-1">{t('settings.ai.model_connect_first')}</p>}
                  </div>
                </div>
                <div className="flex items-start gap-2 mt-2">
                  <button className={smallButton} disabled={!a.provider_id || !a.model || result === 'running'} onClick={() => test(a)}>
                    {result === 'running' && <Loader2 className="w-3 h-3 animate-spin" />}
                    {a.use === 'ASK' ? t('settings.ai.test_tools') : t('settings.ai.test')}
                  </button>
                  <button className={smallButton} disabled={!a.provider_id || !a.model} onClick={() => useForAll(a)}>{t('settings.ai.use_for_all')}</button>
                  {result && result !== 'running' && (
                    <div role="status" className="self-center">
                      {result.ok
                        ? <span className="inline-flex items-center gap-1 text-xs text-success"><CheckCircle2 className="w-3 h-3" /> {t('settings.ai.test_ok', { seconds: (result.ms / 1000).toFixed(1) })}</span>
                        : result.reason
                          ? failure(result.reason, d?.base_url ?? '', result.error)
                          : <span className="inline-flex items-center gap-1 text-xs text-danger"><XCircle className="w-3 h-3" /> {result.error ?? t('settings.ai.test_no_tools')}</span>}
                    </div>
                  )}
                </div>
              </fieldset>
            )
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <button onClick={save} disabled={busy} className="inline-flex items-center gap-2 px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-dark disabled:opacity-50 text-sm font-medium">
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {t('settings.ai.save')}
          </button>
          {state.version != null && <span className="text-xs text-text-muted">{t('settings.ai.version', { version: state.version })}</span>}
          {saved && <span className="inline-flex items-center gap-1 text-sm text-success"><CheckCircle2 className="w-4 h-4" /> {t('settings.ai.saved')}</span>}
          {state.source === 'memory' && !state.persistable && <span className="text-xs text-text-muted">{t('settings.ai.not_persistent')}</span>}
        </div>
        {saveError && (
          <div role="alert" className="flex items-start gap-2 text-sm text-danger bg-danger/5 border border-danger/20 rounded-lg p-3">
            <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{saveError}</span>
          </div>
        )}
      </div>
    </section>
  )
}

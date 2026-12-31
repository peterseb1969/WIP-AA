/**
 * Runtime configuration endpoints for Settings → AI models, so providers,
 * models and keys change without a redeploy. The Anthropic key is the Claude
 * provider's key, set on its card (lib/anthropic-key.ts keeps it).
 *
 * AI models (DESIGN.md "AI models: providers and their uses", lib/ai-settings.ts):
 *   GET  /server-api/config/ai         → settings in effect, where they are kept, key states
 *   PUT  /server-api/config/ai         → { providers, assignments, keys? }: store a new version (AI_SETTINGS_FILE), and the keys typed with it
 *                                        (Anthropic's checked with Anthropic first, then kept as the Anthropic key)
 *   POST /server-api/config/ai/models  → { provider, key? }: the provider's model list, or { error, reason }
 *   POST /server-api/config/ai/test    → { provider, model, tools?, key? }: one small request
 *   DELETE /server-api/config/ai/key/:id → forget the key typed for a provider (for Anthropic: the Anthropic key set in Settings)
 *
 * No app-level auth gate: AuthorAssist has no auth layer, and behind the
 * wip-deploy gateway the whole app is already auth-gated (wip-app.yaml
 * `/ auth_required: true`), so this endpoint is no more exposed than
 * /api/ask. If finer control is ever needed, gate on X-WIP-Groups here.
 */

import { Router } from 'express'
import { clearKey, validateKey, setKey } from './lib/anthropic-key.js'
import { isAgentReady } from './agent.js'
import {
  AI_APIS, AI_USES, apiOf, isAnthropicHosted, keyState, listModels, loadSettings, removeTypedKey,
  saveSettings, testModel, type AiProvider, type AiSettings,
} from './lib/ai-settings.js'
import { describeAiError } from './lib/ai-errors.js'

const router = Router()

// ---------- AI models ----------

async function aiState() {
  const settings = await loadSettings()
  return {
    source: settings.source,
    version: settings.version ?? null,
    savedAt: settings.saved_at ?? null,
    persistable: settings.persistable,
    error: settings.error ?? null,
    uses: AI_USES,
    apis: AI_APIS,
    providers: settings.providers.map((p) => ({ ...p, key: keyState(p) })),
    assignments: settings.assignments,
    // For the offer to add Claude back while no Anthropic provider is listed.
    anthropicKey: keyState({ provider_id: 'claude', label: 'Claude', base_url: 'https://api.anthropic.com', api: 'anthropic' }),
    agentReady: isAgentReady(),
  }
}

router.get('/config/ai', async (_req, res) => {
  res.json(await aiState())
})

router.put('/config/ai', async (req, res) => {
  const body = req.body as Partial<AiSettings> & { keys?: unknown }
  if (!Array.isArray(body?.providers) || !Array.isArray(body?.assignments)) {
    res.status(400).json({ error: 'providers and assignments are required' })
    return
  }
  const keys: Record<string, string> = {}
  if (body.keys && typeof body.keys === 'object') {
    for (const [id, k] of Object.entries(body.keys as Record<string, unknown>)) if (typeof k === 'string' && k.trim()) keys[id] = k.trim()
  }
  // The Anthropic key is the app's one Anthropic key, not a per-provider
  // file: checked with Anthropic before anything is stored, kept after.
  const anthropicIds = body.providers.filter((p) => p && typeof p.base_url === 'string' && isAnthropicHosted({ ...p, base_url: p.base_url.trim() })).map((p) => p.provider_id)
  const anthropicTyped = anthropicIds.map((id) => keys[id]).find((k) => k)
  for (const id of anthropicIds) delete keys[id]
  if (anthropicTyped) {
    const v = await validateKey(anthropicTyped)
    if (!v.ok) { res.status(400).json({ error: `Anthropic refused the key: ${v.error ?? 'validation failed'}` }); return }
  }
  try {
    await saveSettings({ providers: body.providers, assignments: body.assignments }, keys)
  } catch (err) {
    res.status(400).json({ error: (err as Error).message })
    return
  }
  if (anthropicTyped) {
    try {
      setKey(anthropicTyped, true)
    } catch (err) {
      res.status(500).json({ error: `the settings are saved, but the Anthropic key could not be kept: ${(err as Error).message}` })
      return
    }
  }
  res.json(await aiState())
})

/**
 * The provider and key a model list or Test is for. A key typed in the form
 * and sent with the request is used for that one call and never stored. A
 * provider as stored is used with its own key. One being edited (not stored
 * yet, or stored with another address or API) gets no stored key, so an
 * unsaved address never receives one. The stored Anthropic key goes only
 * to api.anthropic.com over the Anthropic API.
 */
async function providerForTrial(body: { provider?: AiProvider; key?: unknown } | undefined): Promise<{ p: AiProvider; key?: string } | string> {
  const sent = body?.provider
  const base = typeof sent?.base_url === 'string' ? sent.base_url.trim().replace(/\/+$/, '') : ''
  if (!sent || !/^https?:\/\/\S+$/.test(base)) return 'a provider with an address (http:// or https://) is required'
  const p: AiProvider = { ...sent, base_url: base }
  const typed = typeof body?.key === 'string' ? body.key.trim() : ''
  // Safe for Anthropic too: isAnthropicHosted means the address is api.anthropic.com.
  if (typed) return { p, key: typed }
  const stored = (await loadSettings()).providers.find((x) => x.provider_id === p.provider_id)
  const same = stored && stored.base_url === base && apiOf(stored) === apiOf(p)
  if (same) return { p: stored }
  if (isAnthropicHosted(p)) return { p }
  return { p, key: '' }
}

router.post('/config/ai/models', async (req, res) => {
  const t = await providerForTrial(req.body)
  if (typeof t === 'string') { res.status(400).json({ error: t, reason: 'other' }); return }
  try {
    res.json({ models: await listModels(t.p, t.key) })
  } catch (err) {
    const d = describeAiError(err, t.p.base_url)
    res.status(502).json({ error: d.detail, reason: d.reason, status: d.status ?? null })
  }
})

router.post('/config/ai/test', async (req, res) => {
  const t = await providerForTrial(req.body)
  if (typeof t === 'string') { res.status(400).json({ error: t }); return }
  const model = req.body?.model
  if (typeof model !== 'string' || !model.trim()) { res.status(400).json({ error: 'model is required' }); return }
  res.json(await testModel(t.p, model.trim(), !!req.body?.tools, t.key))
})

router.delete('/config/ai/key/:id', async (req, res) => {
  const p = (await loadSettings()).providers.find((x) => x.provider_id === req.params.id)
  if (p && isAnthropicHosted(p)) clearKey()
  else removeTypedKey(req.params.id)
  res.json(await aiState())
})

export default router

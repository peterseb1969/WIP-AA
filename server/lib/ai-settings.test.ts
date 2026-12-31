import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const anthropic = vi.hoisted(() => ({ key: '' }))
vi.mock('./anthropic-key.js', () => ({
  anthropicKey: () => anthropic.key,
  getKeyStatus: () => ({ configured: !!anthropic.key, source: anthropic.key ? 'env' : 'none', last4: anthropic.key ? anthropic.key.slice(-4) : null, persistable: false }),
}))

const { checkSettings, defaultSettings, deploymentKeys, forgetSettings, keyState, loadSettings, providerFor, providerKey, removeTypedKey, saveSettings, setTypedKey, targetFor } = await import('./ai-settings')

const omlx = { provider_id: 'omlx', label: 'oMLX', base_url: 'http://host.containers.internal:8092' }
const claude = { provider_id: 'claude', label: 'Claude', base_url: 'https://api.anthropic.com', key_env: 'ANTHROPIC_API_KEY' }

beforeEach(() => {
  anthropic.key = ''
  delete process.env.AI_SETTINGS_FILE
  forgetSettings()
  delete process.env.CLAUDE_MODEL
  delete process.env.ANALYSE_MODEL
  delete process.env.IMPORT_MODEL
  process.env.WIP_API_KEY = 'wip-secret'
  process.env.AI_KEY_OPENROUTER = 'or-secret-1234'
  delete process.env.AI_KEYS_DIR
  delete process.env.AI_PROVIDER_KEYS_FILE
  for (const id of ['omlx', 'typed-one', 'local', 'qwen', 'openrouter']) removeTypedKey(id)
})

describe('which key a provider gets', () => {
  let dir = ''
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'aa-ai-keys-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('none when nothing is set for its ID', () => {
    expect(providerKey(omlx)).toBe('')
    expect(keyState(omlx)).toMatchObject({ configured: false, source: 'none', env: 'AI_KEY_OMLX' })
  })

  it('AI_KEY_<ID> from the environment, found by the ID alone', () => {
    const openrouter = { provider_id: 'openrouter', label: 'OpenRouter', base_url: 'https://openrouter.ai/api/v1', api: 'openai-compatible' as const }
    expect(providerKey(openrouter)).toBe('or-secret-1234')
    expect(keyState(openrouter)).toMatchObject({ configured: true, last4: '1234', source: 'environment' })
    process.env.AI_KEY_LOCAL_QWEN = 'hyphen-key'
    expect(providerKey({ ...omlx, provider_id: 'local-qwen' })).toBe('hyphen-key')
  })

  it('the variable an older settings file names, too', () => {
    expect(providerKey({ ...omlx, key_env: 'AI_KEY_OPENROUTER' })).toBe('or-secret-1234')
  })

  it("the deployment's keys file, by ID: comments, blanks and malformed lines skipped", () => {
    process.env.AI_PROVIDER_KEYS_FILE = join(dir, 'ai-provider-keys')
    writeFileSync(process.env.AI_PROVIDER_KEYS_FILE, '# keys for this install\n\nomlx = sk-local-abcd\nBad ID=x\n=nothing\nqwen=\n')
    expect([...deploymentKeys()]).toEqual([['omlx', 'sk-local-abcd']])
    expect(keyState(omlx)).toMatchObject({ configured: true, last4: 'abcd', source: 'deployment' })
    // read on every call: a rotated secret applies without a restart
    writeFileSync(process.env.AI_PROVIDER_KEYS_FILE, 'omlx=sk-local-efgh\n')
    expect(providerKey(omlx)).toBe('sk-local-efgh')
  })

  it('a key typed in Settings first, then the deployment, then the environment', () => {
    process.env.AI_KEY_OMLX = 'from-env'
    expect(keyState(omlx).source).toBe('environment')
    process.env.AI_PROVIDER_KEYS_FILE = join(dir, 'ai-provider-keys')
    writeFileSync(process.env.AI_PROVIDER_KEYS_FILE, 'omlx=from-deployment\n')
    expect(providerKey(omlx)).toBe('from-deployment')
    setTypedKey('omlx', 'typed-here')
    expect(keyState(omlx)).toMatchObject({ source: 'settings', last4: 'here' })
    removeTypedKey('omlx')
    expect(providerKey(omlx)).toBe('from-deployment')
    delete process.env.AI_KEY_OMLX
  })

  it('a typed key is kept in AI_KEYS_DIR, readable by the owner only', () => {
    process.env.AI_KEYS_DIR = join(dir, 'ai-keys')
    expect(setTypedKey('omlx', 'kept-key')).toEqual({ persisted: true })
    expect(readFileSync(join(dir, 'ai-keys', 'omlx'), 'utf-8')).toBe('kept-key')
  })

  it('never another server secret, whatever an older file names', () => {
    expect(providerKey({ ...omlx, key_env: 'WIP_API_KEY' })).toBe('')
  })

  it('the Anthropic key only on Anthropic, over its own API', () => {
    anthropic.key = 'sk-ant-xyz'
    expect(providerKey(claude)).toBe('sk-ant-xyz')
    expect(providerKey({ ...claude, key_env: undefined })).toBe('sk-ant-xyz')
    expect(keyState(claude)).toMatchObject({ anthropic: true, configured: true, env: null })
    expect(providerKey({ ...omlx, key_env: 'ANTHROPIC_API_KEY' })).toBe('')
    expect(providerKey({ ...claude, api: 'openai-compatible' })).toBe('')
    // a typed key or a variable for the ID "claude" never replaces it
    process.env.AI_KEY_CLAUDE = 'other'
    expect(providerKey(claude)).toBe('sk-ant-xyz')
    delete process.env.AI_KEY_CLAUDE
  })
})

describe('keys saved with the settings', () => {
  const local = { provider_id: 'local', label: 'Local', base_url: 'https://macstudio.internal/omlx/v1', api: 'openai-compatible' as const }
  const set = { providers: [claude, local], assignments: [{ use: 'ASK' as const, provider_id: 'local', model: 'Qwen4' }] }

  it('a key typed for a new provider is kept by the same save', async () => {
    await saveSettings(set, { local: ' sk-local-1234 ' })
    expect(keyState(local)).toMatchObject({ configured: true, source: 'settings', last4: '1234' })
  })

  it('refuses a key for a provider not in the list, or for Anthropic, and stores nothing', async () => {
    await expect(saveSettings(set, { nowhere: 'x' })).rejects.toThrow(/'nowhere', which is not in the list/)
    await expect(saveSettings(set, { claude: 'sk-ant-1' })).rejects.toThrow(/set the Anthropic key in its own field/)
    expect((await loadSettings()).source).toBe('default')
  })

  it('drops a typed key when its provider moves to another address or API', async () => {
    await saveSettings(set, { local: 'sk-local-1234' })
    await saveSettings({ ...set, providers: [claude, { ...local, base_url: 'https://macstudio.internal/omlx/v1/' }] })
    expect(providerKey(local)).toBe('sk-local-1234') // a trailing slash is the same address
    const moved = { ...local, base_url: 'https://elsewhere.example/v1' }
    await saveSettings({ ...set, providers: [claude, moved] })
    expect(providerKey(moved)).toBe('')
  })

  it('drops a typed key when its provider is removed', async () => {
    await saveSettings(set, { local: 'sk-local-1234' })
    await saveSettings({ providers: [claude], assignments: [] })
    expect(providerKey(local)).toBe('')
  })

  it('a new key given with a move is kept', async () => {
    await saveSettings(set, { local: 'old-key' })
    const moved = { ...local, base_url: 'https://elsewhere.example/v1' }
    await saveSettings({ ...set, providers: [claude, moved] }, { local: 'new-key' })
    expect(providerKey(moved)).toBe('new-key')
  })
})

describe('a use whose provider has no key', () => {
  it('is tried as it is, unless the provider is Anthropic', async () => {
    const local = { provider_id: 'local', label: 'Local', base_url: 'http://host.containers.internal:8092/v1', api: 'openai-compatible' as const }
    await saveSettings({ providers: [claude, local], assignments: [{ use: 'ASK', provider_id: 'local', model: 'm' }, { use: 'ANALYSE', provider_id: 'claude', model: 'c' }] })
    expect('unavailable' in await targetFor('ASK')).toBe(false)
    expect(await targetFor('ANALYSE')).toEqual({ unavailable: 'No Anthropic API key — set one in Settings.' })
  })
})

describe('checking settings before they are stored', () => {
  const ok = { providers: [claude, omlx], assignments: [{ use: 'ASK' as const, provider_id: 'omlx', model: 'Qwen3.8' }] }

  it('accepts a consistent set', () => {
    expect(checkSettings(ok)).toEqual([])
  })

  it('refuses a key variable that could name a server secret', () => {
    expect(checkSettings({ ...ok, providers: [{ ...omlx, key_env: 'WIP_API_KEY' }] }).join()).toMatch(/must be ANTHROPIC_API_KEY or start with AI_KEY_/)
  })

  it('refuses sending the Anthropic key elsewhere', () => {
    expect(checkSettings({ ...ok, providers: [{ ...omlx, key_env: 'ANTHROPIC_API_KEY' }] }).join()).toMatch(/only sent to api.anthropic.com/)
  })

  it('refuses duplicates, unknown providers and empty models', () => {
    const problems = checkSettings({
      providers: [omlx, omlx],
      assignments: [
        { use: 'ASK', provider_id: 'nowhere', model: 'x' },
        { use: 'ASK', provider_id: 'omlx', model: ' ' },
      ],
    }).join(' | ')
    expect(problems).toMatch(/'omlx' is listed twice/)
    expect(problems).toMatch(/names provider 'nowhere'/)
    expect(problems).toMatch(/ASK is assigned twice/)
    expect(problems).toMatch(/has no model/)
  })
})

describe('without stored settings', () => {
  it('runs every use on Claude with the models from the environment, as before', () => {
    process.env.CLAUDE_MODEL = 'claude-a'
    process.env.IMPORT_MODEL = 'claude-b'
    expect(defaultSettings().assignments).toEqual([
      { use: 'ASK', provider_id: 'claude', model: 'claude-a' },
      { use: 'ANALYSE', provider_id: 'claude', model: 'claude-a' },
      { use: 'IMPORT_EXTRACT', provider_id: 'claude', model: 'claude-b' },
    ])
  })

  it('says the Anthropic key is missing, as before', async () => {
    expect(await targetFor('ASK')).toEqual({ unavailable: 'No Anthropic API key — set one in Settings.' })
  })

  it('serves a use once the key is there', async () => {
    anthropic.key = 'sk-ant-xyz'
    const t = await targetFor('ANALYSE')
    expect('unavailable' in t).toBe(false)
    if (!('unavailable' in t)) expect(t.config.provider_id).toBe('claude')
  })
})

describe('the settings file', () => {
  let dir = ''
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'aa-ai-settings-')) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
  const local = { provider_id: 'local', label: 'Local Qwen', base_url: ' http://host.containers.internal:8092/v1/ ', api: 'openai-compatible' as const }
  const mine = { providers: [claude, local], assignments: [{ use: 'IMPORT_EXTRACT' as const, provider_id: 'local', model: ' Qwen4 ' }] }

  it('is written on save, versioned, and read back', async () => {
    process.env.AI_SETTINGS_FILE = join(dir, 'nested', 'ai-settings.json')
    expect((await loadSettings()).source).toBe('default')
    const first = await saveSettings(mine)
    expect(first).toMatchObject({ source: 'file', persistable: true, version: 1 })
    const second = await saveSettings(mine)
    expect(second.version).toBe(2)
    const onDisk = JSON.parse(readFileSync(process.env.AI_SETTINGS_FILE, 'utf-8'))
    // Cleaned on the way in: no spaces or trailing slash, trimmed model, api always written.
    expect(onDisk.providers[1]).toEqual({ provider_id: 'local', label: 'Local Qwen', base_url: 'http://host.containers.internal:8092/v1', api: 'openai-compatible' })
    expect(onDisk.providers[0].api).toBe('anthropic')
    expect(onDisk.assignments).toEqual([{ use: 'IMPORT_EXTRACT', provider_id: 'local', model: 'Qwen4' }])
    // No key ever goes into the file.
    expect(JSON.stringify(onDisk)).not.toMatch(/secret|sk-ant/)
  })

  it('without AI_SETTINGS_FILE, a save lasts until restart and says so', async () => {
    const saved = await saveSettings(mine)
    expect(saved).toMatchObject({ source: 'memory', persistable: false, version: 1 })
    forgetSettings()
    expect((await loadSettings()).source).toBe('default')
  })

  it('an unreadable file runs on the defaults and says why', async () => {
    process.env.AI_SETTINGS_FILE = join(dir, 'ai-settings.json')
    writeFileSync(process.env.AI_SETTINGS_FILE, '{ not json')
    const s = await loadSettings()
    expect(s.source).toBe('default')
    expect(s.error).toMatch(/is not valid settings/)
  })

  it('reads a provider without api as anthropic, as every provider was before', async () => {
    process.env.AI_SETTINGS_FILE = join(dir, 'ai-settings.json')
    writeFileSync(process.env.AI_SETTINGS_FILE, JSON.stringify({ version: 3, providers: [omlx], assignments: [{ use: 'ASK', provider_id: 'omlx', model: 'm' }] }))
    const t = await targetFor('ASK')
    expect('unavailable' in t ? t.unavailable : t.provider.name).toBe('anthropic')
  })
})

describe('the two APIs', () => {
  it('each provider gets its own adapter', () => {
    expect(providerFor(claude, 'm').name).toBe('anthropic')
    expect(providerFor({ ...omlx, api: 'openai-compatible' }, 'm').name).toBe('openai-compatible')
  })

  it('refuses an unknown API, and the Anthropic key over the OpenAI API', () => {
    const problems = checkSettings({
      providers: [{ ...omlx, api: 'gemini' as never }, { ...claude, provider_id: 'claude2', api: 'openai-compatible' }],
      assignments: [],
    }).join(' | ')
    expect(problems).toMatch(/the API must be anthropic or openai-compatible/)
    expect(problems).toMatch(/ANTHROPIC_API_KEY is only sent to api.anthropic.com, over the Anthropic API/)
  })

  it('checks what the settings template used to: ID, name, address', () => {
    const problems = checkSettings({ providers: [{ provider_id: 'Bad ID', label: ' ', base_url: 'ftp://x' }], assignments: [] }).join(' | ')
    expect(problems).toMatch(/the ID must start with a lowercase letter/)
    expect(problems).toMatch(/a name is required/)
    expect(problems).toMatch(/the address must start with http/)
  })
})

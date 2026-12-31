import { existsSync, readFileSync, rmSync } from 'fs'
import { expect, test, type Page } from '@playwright/test'
import { watch } from './support/page'

// Settings → AI models (DESIGN.md "AI models: providers and their uses"):
// add a provider with a key, connect it, give it the Ask bar from its model
// list, save; the settings file (AI_SETTINGS_FILE, a fresh one per run,
// playwright.config.ts) is checked for what was stored. Model lists and Tests
// reach real providers on the server, so they are stubbed here: the UI around
// them is under test, not oMLX or Anthropic. The key and failure rules
// themselves are unit-tested (server/lib/ai-settings.test.ts, ai-errors.test.ts).
const file = process.env.AA_E2E_AI_SETTINGS_FILE!

interface Stored {
  version: number
  providers: Array<Record<string, string>>
  assignments: Array<{ use: string; provider_id: string; model: string }>
}
const stored = (): Stored | null => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) as Stored : null)

const section = (page: Page) => page.getByRole('region', { name: 'AI models' })
const cards = (page: Page) => section(page).getByRole('list', { name: 'Providers' }).getByRole('listitem')

test.describe.configure({ mode: 'serial' })

// Leave no settings behind: the specs after this one open Settings, which
// connects every stored provider, and this one stores real-looking addresses.
test.afterAll(() => rmSync(file, { force: true }))

test('nothing saved yet: every use runs on Claude, and no file exists', async ({ page }) => {
  const seen = watch(page)
  await page.route(/\/server-api\/config\/ai\/models$/, (route) => route.fulfill({ json: { models: ['claude-haiku-4-5-20251001'] } }))
  await page.goto('/settings')
  const ai = section(page)
  await expect(ai.getByText('Nothing saved yet: every AI feature runs on Claude.')).toBeVisible()
  await expect(cards(page)).toHaveCount(1)
  const claude = cards(page).first()
  await expect(claude.getByRole('combobox', { name: /^API/ })).toHaveValue('anthropic')
  // Claude is a card like any other, its key on the card: no Anthropic section, no ID or key variable.
  await expect(page.getByText(/Set or rotate key|Current key/)).toHaveCount(0)
  await expect(claude.getByLabel('API key')).toBeVisible()
  await expect(claude.getByText(/No key yet: Anthropic needs one\.|Key …/)).toBeVisible()
  await expect(ai.getByLabel(/^ID|Key variable/)).toHaveCount(0)
  expect(stored()).toBeNull()
  expect(seen.problems).toEqual([])
})

test('add a provider with a key, connect it, and give it the Ask bar from its models', async ({ page }) => {
  const seen = watch(page)
  const modelCalls: Array<{ provider: Record<string, string>; key?: string }> = []
  await page.route(/\/server-api\/config\/ai\/models$/, async (route) => {
    const body = route.request().postDataJSON()
    modelCalls.push(body)
    await route.fulfill({ json: { models: body.provider.provider_id === 'claude' ? ['claude-haiku-4-5-20251001'] : ['Qwen4-35B-A3B', 'Other-Model'] } })
  })
  await page.route(/\/server-api\/config\/ai\/test$/, (route) => route.fulfill({ json: { ok: true, ms: 1234, toolCall: true } }))
  await page.goto('/settings')
  const ai = section(page)
  await expect(ai.getByText('Nothing saved yet', { exact: false })).toBeVisible()

  await ai.getByRole('button', { name: 'Add provider' }).click()
  const card = cards(page).last()
  // A new provider starts as OpenAI-compatible, with the matching address hint.
  await expect(card.getByRole('combobox', { name: /^API/ })).toHaveValue('openai-compatible')
  await expect(card.getByText('With /v1', { exact: false })).toBeVisible()
  await card.getByLabel('Name').fill('Local Qwen')
  // Pasted with spaces around it, as addresses often are.
  await card.getByLabel('Address (as the server reaches it)').fill('  https://macstudio.internal/omlx/v1  ')
  await card.getByLabel('API key').fill('sk-local-1234')
  await card.getByRole('button', { name: 'Connect' }).click()
  await expect(card.getByText('Connected: 2 models')).toBeVisible()
  // The unsaved key went with that one call, the address trimmed.
  const local = modelCalls.find((c) => c.provider.provider_id === 'local-qwen')!
  expect(local).toMatchObject({ key: 'sk-local-1234', provider: { base_url: 'https://macstudio.internal/omlx/v1' } })

  const ask = ai.getByRole('group', { name: 'Ask bar' })
  await ask.getByLabel('Provider').selectOption({ label: 'Local Qwen' })
  // A real choice of the provider's models, the first one picked.
  const model = ask.getByLabel('Model')
  await expect(model).toHaveValue('Qwen4-35B-A3B')
  await expect(model.getByRole('option')).toHaveText(['Qwen4-35B-A3B', 'Other-Model'])
  await ask.getByRole('button', { name: 'Test (with a tool)' }).click()
  await expect(ask.getByRole('status')).toHaveText('Works (1.2 s)')
  // One choice for every use.
  await ask.getByRole('button', { name: 'Use for all' }).click()
  for (const use of ['Scene analysis', 'Import extraction']) {
    const group = ai.getByRole('group', { name: use })
    await expect(group.getByLabel('Provider')).toHaveValue('local-qwen')
    await expect(group.getByLabel('Model')).toHaveValue('Qwen4-35B-A3B')
  }

  await ai.getByRole('button', { name: 'Save' }).click()
  await expect(ai.getByText('Saved', { exact: true })).toBeVisible()
  await expect(ai.getByText('Version 1')).toBeVisible()
  // Saved with the settings, in one step; only its last four characters come back.
  await expect(cards(page).last().getByText('Key …1234, entered here')).toBeVisible()

  const s = stored()!
  expect(s.version).toBe(1)
  expect(s.providers.find((p) => p.provider_id === 'local-qwen')).toEqual({ provider_id: 'local-qwen', label: 'Local Qwen', base_url: 'https://macstudio.internal/omlx/v1', api: 'openai-compatible' })
  expect(s.providers.find((p) => p.provider_id === 'claude')).toMatchObject({ api: 'anthropic' })
  expect(s.assignments.find((a) => a.use === 'ASK')).toMatchObject({ provider_id: 'local-qwen', model: 'Qwen4-35B-A3B' })
  expect(s.assignments.map((a) => a.provider_id)).toEqual(['local-qwen', 'local-qwen', 'local-qwen'])
  // No key ever goes into the settings file.
  expect(readFileSync(file, 'utf-8')).not.toContain('sk-local')
  expect(seen.problems).toEqual([])
})

test('a provider that cannot be reached says why, on its own card', async ({ page }) => {
  const seen = watch(page)
  await page.route(/\/server-api\/config\/ai\/models$/, (route) => route.fulfill({
    status: 502,
    json: { error: 'Connection error. — fetch failed — UNABLE_TO_VERIFY_LEAF_SIGNATURE', reason: 'certificate', status: null },
  }))
  await page.goto('/settings')
  await expect(section(page).getByText('Version 1')).toBeVisible()
  // The stored provider connected on its own when the page opened.
  // Cards are in stored order: Claude, then the local provider.
  const card = cards(page).nth(1)
  await expect(card.getByLabel('Name')).toHaveValue('Local Qwen')
  await expect(card.getByText("AA's server does not trust the certificate of macstudio.internal.")).toBeVisible()
  await expect(card.getByText('NODE_EXTRA_CA_CERTS', { exact: false })).toBeVisible()
  await expect(card.getByText('UNABLE_TO_VERIFY_LEAF_SIGNATURE', { exact: false })).toBeVisible()
  // Without a model list, the Ask bar keeps its model as a name to type.
  await expect(section(page).getByRole('group', { name: 'Ask bar' }).getByLabel('Model')).toHaveValue('Qwen4-35B-A3B')
  // The stubbed 502 (and the browser's console line for it); nothing else may fail.
  expect(seen.problems.filter((p) => !/ai\/models|status of 502/.test(p))).toEqual([])
})

test('a key typed in Settings can be removed again', async ({ page }) => {
  const seen = watch(page)
  await page.route(/\/server-api\/config\/ai\/models$/, (route) => route.fulfill({ json: { models: ['Qwen4-35B-A3B'] } }))
  await page.goto('/settings')
  const card = cards(page).nth(1)
  await expect(card.getByLabel('Name')).toHaveValue('Local Qwen')
  await expect(card.getByText('Key …1234, entered here')).toBeVisible()
  await card.getByRole('button', { name: 'Remove key' }).click()
  await expect(card.getByText('No key: AA calls the server without one.')).toBeVisible()
  expect(seen.problems).toEqual([])
})

test('Claude can be removed like any provider, and added back in one click', async ({ page }) => {
  const seen = watch(page)
  await page.route(/\/server-api\/config\/ai\/models$/, async (route) => {
    const body = route.request().postDataJSON()
    await route.fulfill({ json: { models: body.provider.provider_id === 'claude' ? ['claude-haiku-4-5-20251001'] : ['Qwen4-35B-A3B'] } })
  })
  await page.goto('/settings')
  const ai = section(page)
  await expect(cards(page)).toHaveCount(2)
  await cards(page).first().getByRole('button', { name: /^Remove Claude/ }).click()
  await expect(cards(page)).toHaveCount(1)
  await ai.getByRole('button', { name: 'Save' }).click()
  await expect(ai.getByText('Version 2')).toBeVisible()
  expect(stored()!.providers.map((p) => p.provider_id)).toEqual(['local-qwen'])

  // Without an Anthropic provider, the page offers it back, with its address.
  await ai.getByRole('button', { name: /^Add Claude \(Anthropic\)/ }).click()
  const claude = cards(page).last()
  await expect(claude.getByLabel('Name')).toHaveValue('Claude (Anthropic)')
  await expect(claude.getByLabel('Address (as the server reaches it)')).toHaveValue('https://api.anthropic.com')
  await expect(ai.getByRole('button', { name: /^Add Claude/ })).toHaveCount(0)
  // and the uses can choose it before it is saved
  await expect(ai.getByRole('group', { name: 'Ask bar' }).getByLabel('Provider').getByRole('option')).toHaveText(['—', 'Local Qwen', 'Claude (Anthropic)'])
  await ai.getByRole('button', { name: 'Save' }).click()
  await expect(ai.getByText('Version 3')).toBeVisible()
  expect(stored()!.providers.map((p) => p.provider_id)).toEqual(['local-qwen', 'claude'])
  expect(seen.problems).toEqual([])
})

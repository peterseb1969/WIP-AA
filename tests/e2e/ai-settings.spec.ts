import { existsSync, readFileSync } from 'fs'
import { expect, test, type Page } from '@playwright/test'
import { watch } from './support/page'

// Settings → AI models (DESIGN.md "AI models: providers and their uses"):
// add a provider, choose its API, assign it to the Ask bar, save; the
// settings file (AI_SETTINGS_FILE, a fresh one per run, playwright.config.ts)
// is checked for what was stored. Model lists and Tests reach real providers
// on the server, so they are stubbed here: the UI around them is under test,
// not oMLX or Anthropic.
const file = process.env.AA_E2E_AI_SETTINGS_FILE!

interface Stored {
  version: number
  providers: Array<Record<string, string>>
  assignments: Array<{ use: string; provider_id: string; model: string }>
}
const stored = (): Stored | null => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf-8')) as Stored : null)

const section = (page: Page) => page.getByRole('region', { name: 'AI models' })

test.describe.configure({ mode: 'serial' })

test('nothing saved yet: every use runs on Claude, and no file exists', async ({ page }) => {
  const seen = watch(page)
  await page.goto('/settings')
  const ai = section(page)
  await expect(ai.getByText('Nothing saved yet: every AI feature runs on Claude.')).toBeVisible()
  const providers = ai.getByRole('list', { name: 'Providers' }).getByRole('listitem')
  await expect(providers).toHaveCount(1)
  await expect(providers.first().getByLabel('API')).toHaveValue('anthropic')
  expect(stored()).toBeNull()
  expect(seen.problems).toEqual([])
})

test('add a local OpenAI-compatible provider and give it the Ask bar', async ({ page }) => {
  const seen = watch(page)
  await page.route(/\/server-api\/config\/ai\/models$/, (route) => route.fulfill({ json: { models: ['Qwen4-35B-A3B', 'Other-Model'] } }))
  await page.route(/\/server-api\/config\/ai\/test$/, (route) => route.fulfill({ json: { ok: true, ms: 1234, toolCall: true } }))
  await page.goto('/settings')
  const ai = section(page)
  await expect(ai.getByText('Nothing saved yet', { exact: false })).toBeVisible()

  await ai.getByRole('button', { name: 'Add provider' }).click()
  const row = ai.getByRole('list', { name: 'Providers' }).getByRole('listitem').last()
  // A new provider starts as OpenAI-compatible, with the matching address hint.
  await expect(row.getByLabel('API')).toHaveValue('openai-compatible')
  await expect(row.getByText('With /v1', { exact: false })).toBeVisible()
  await row.getByLabel('Name').fill('Local Qwen')
  await row.getByLabel('ID (lowercase, no spaces)').fill('local')
  await row.getByLabel('Address (as the server reaches it)').fill('http://host.containers.internal:8092/v1')
  await expect(row.getByText('No key needed')).toBeVisible()
  await row.getByRole('button', { name: 'Load models' }).click()
  await expect(row.getByText('2 models')).toBeVisible()

  const ask = ai.getByRole('group', { name: 'Ask bar' })
  await ask.getByLabel('Provider').selectOption({ label: 'Local Qwen' })
  await ask.getByLabel('Model').fill('Qwen4-35B-A3B')
  await ask.getByRole('button', { name: 'Test (with a tool)' }).click()
  await expect(ask.getByRole('status')).toHaveText('Works (1.2 s)')

  await ai.getByRole('button', { name: 'Save' }).click()
  await expect(ai.getByText('Saved')).toBeVisible()
  await expect(ai.getByText('Version 1')).toBeVisible()

  const s = stored()!
  expect(s.version).toBe(1)
  expect(s.providers.find((p) => p.provider_id === 'local')).toEqual({ provider_id: 'local', label: 'Local Qwen', base_url: 'http://host.containers.internal:8092/v1', api: 'openai-compatible' })
  expect(s.providers.find((p) => p.provider_id === 'claude')).toMatchObject({ api: 'anthropic', key_env: 'ANTHROPIC_API_KEY' })
  expect(s.assignments.find((a) => a.use === 'ASK')).toMatchObject({ provider_id: 'local', model: 'Qwen4-35B-A3B' })
  expect(s.assignments.find((a) => a.use === 'ANALYSE')).toMatchObject({ provider_id: 'claude' })
  expect(seen.problems).toEqual([])
})

test('a key variable that could name a server secret is refused', async ({ page }) => {
  const seen = watch(page)
  await page.goto('/settings')
  const ai = section(page)
  await expect(ai.getByText('Version 1')).toBeVisible()
  // Rows are in stored order: Claude, then the local provider.
  const local = ai.getByRole('list', { name: 'Providers' }).getByRole('listitem').nth(1)
  await expect(local.getByLabel('ID (lowercase, no spaces)')).toHaveValue('local')
  await local.getByLabel('Key variable (empty: no key)').fill('WIP_API_KEY')
  await ai.getByRole('button', { name: 'Save' }).click()
  await expect(ai.getByRole('alert')).toContainText('the key variable must be ANTHROPIC_API_KEY or start with AI_KEY_')

  // Nothing stored: still version 1, still without a key variable.
  const s = stored()!
  expect(s.version).toBe(1)
  expect(s.providers.find((p) => p.provider_id === 'local')?.key_env).toBeUndefined()
  // The refusal is the expected 400 (and the browser's console line for it); nothing else may fail.
  expect(seen.problems).toEqual([
    expect.stringMatching(/^http 400: PUT .*\/server-api\/config\/ai$/),
    'console: Failed to load resource: the server responded with a status of 400 (Bad Request)',
  ])
})

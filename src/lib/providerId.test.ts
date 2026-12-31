import { describe, expect, it } from 'vitest'
import { idFromName } from './providerId'

const SERVER_RULE = /^[a-z][a-z0-9-]{0,39}$/

describe('a provider ID made from its name', () => {
  it('lowercase words joined by hyphens', () => {
    expect(idFromName('Local Qwen', new Set())).toBe('local-qwen')
    expect(idFromName('qwen4.0', new Set())).toBe('qwen4-0')
  })

  it('accents dropped, a letter first, never empty', () => {
    expect(idFromName('Modèle Café', new Set())).toBe('modele-cafe')
    expect(idFromName('4o mini', new Set())).toBe('p-4o-mini')
    expect(idFromName('  ', new Set())).toBe('provider')
  })

  it('unique among the others', () => {
    expect(idFromName('Qwen', new Set(['qwen', 'qwen-2']))).toBe('qwen-3')
  })

  it('always one the server accepts, even long', () => {
    for (const name of ['A'.repeat(80), `${'x'.repeat(35)}-----y`, 'ü', '!!!', 'Qwen'])
      expect(idFromName(name, new Set(['qwen']))).toMatch(SERVER_RULE)
    expect(idFromName('B'.repeat(80), new Set(['b'.repeat(36)]))).toMatch(SERVER_RULE)
  })
})

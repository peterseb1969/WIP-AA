import { describe, expect, it } from 'vitest'
import { WipBulkItemError } from '@wip/client'
import { createTermUnlessExists } from './terms'

// A term create that WIP refuses: the item error the client throws.
const refused = (code: string) => new WipBulkItemError(`refused: ${code}`, 0, 'error', code)

function client(fail?: unknown) {
  const calls: unknown[] = []
  return {
    calls,
    defStore: {
      createTerm: async (...args: unknown[]) => {
        calls.push(args)
        if (fail) throw fail
        return { status: 'created' }
      },
    },
  }
}

describe('creating a term that may already exist', () => {
  it('creates it and says so', async () => {
    const c = client()
    expect(await createTermUnlessExists(c as never, 'AA_CHARACTERS', { value: 'MIRA', label: 'Mira' }, { namespace: 'aa' })).toBe(true)
    expect(c.calls).toEqual([['AA_CHARACTERS', { value: 'MIRA', label: 'Mira' }, { namespace: 'aa' }]])
  })

  it('accepts a term that already exists', async () => {
    expect(await createTermUnlessExists(client(refused('already_exists')) as never, 'AA_CHARACTERS', { value: 'MIRA' }, { namespace: 'aa' })).toBe(false)
  })

  it('throws every other refusal: a refused name is not an existing term', async () => {
    await expect(createTermUnlessExists(client(refused('invalid_names')) as never, 'AA_CHARACTERS', { value: 'MIRA' }, { namespace: 'aa' })).rejects.toThrow(/invalid_names/)
  })

  it('throws when WIP cannot answer, rather than pretending the term exists', async () => {
    await expect(createTermUnlessExists(client(new Error('503 registry_unavailable')) as never, 'AA_CHARACTERS', { value: 'MIRA' }, { namespace: 'aa' })).rejects.toThrow(/503/)
  })
})

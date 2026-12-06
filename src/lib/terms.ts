import { wipErrorCode, type WipClient } from '@wip/client'

type CreateTermArgs = Parameters<WipClient['defStore']['createTerm']>

/**
 * Create a term that may already exist. A refusal with `already_exists` is
 * the expected case (the name is in use, and the caller then uses that
 * term); every other failure is thrown. Swallowing them all hid a refused
 * name (`invalid_names`) or a WIP that could not answer (503) behind
 * "already exists", and the document written next then named a term that
 * was never made. Returns whether the term was created.
 */
export async function createTermUnlessExists(
  wip: Pick<WipClient, 'defStore'>,
  terminology: CreateTermArgs[0],
  term: CreateTermArgs[1],
  options: CreateTermArgs[2],
): Promise<boolean> {
  try {
    await wip.defStore.createTerm(terminology, term, options)
    return true
  } catch (err) {
    if (wipErrorCode(err) === 'already_exists') return false
    throw err
  }
}

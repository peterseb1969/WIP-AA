import { describe, expect, it } from 'vitest'
import { describeAiError } from './ai-errors'

// What the SDKs throw: a connection error wrapping fetch's TypeError, which
// wraps Node's error with its code.
function connectionError(code: string, name = 'APIConnectionError') {
  const node = Object.assign(new Error(`connect failed: ${code}`), { code })
  const fetchErr = Object.assign(new TypeError('fetch failed'), { cause: node })
  return Object.assign(new Error('Connection error.'), { name, cause: fetchErr })
}
const httpError = (status: number) => Object.assign(new Error(`${status} status code (no body)`), { status })

describe('why a call to a provider failed', () => {
  it('an untrusted certificate, found two causes down', () => {
    const d = describeAiError(connectionError('UNABLE_TO_VERIFY_LEAF_SIGNATURE'), 'https://macstudio.internal/omlx/v1')
    expect(d.reason).toBe('certificate')
    expect(d.detail).toMatch(/Connection error\. — fetch failed — connect failed: UNABLE_TO_VERIFY_LEAF_SIGNATURE/)
  })

  it('localhost refused: the address points at AA itself', () => {
    expect(describeAiError(connectionError('ECONNREFUSED'), 'http://localhost:1234/v1').reason).toBe('localhost')
    expect(describeAiError(connectionError('ECONNREFUSED'), 'http://127.0.0.1:1234/v1').reason).toBe('localhost')
    expect(describeAiError(connectionError('ECONNREFUSED'), 'http://host.containers.internal:1234/v1').reason).toBe('refused')
  })

  it('a host that does not resolve, and a timeout', () => {
    expect(describeAiError(connectionError('ENOTFOUND'), 'http://nowhere.internal/v1').reason).toBe('unknown_host')
    expect(describeAiError(connectionError('ETIMEDOUT')).reason).toBe('timeout')
    expect(describeAiError(Object.assign(new Error('Request timed out.'), { name: 'APIConnectionTimeoutError' })).reason).toBe('timeout')
  })

  it('answers from the server by status', () => {
    expect(describeAiError(httpError(401))).toMatchObject({ reason: 'key_refused', status: 401 })
    expect(describeAiError(httpError(403)).reason).toBe('forbidden')
    expect(describeAiError(httpError(404)).reason).toBe('not_found')
    expect(describeAiError(httpError(500)).reason).toBe('http')
  })

  it('anything else keeps its message', () => {
    expect(describeAiError(new Error('boom'))).toEqual({ reason: 'other', detail: 'boom' })
  })
})

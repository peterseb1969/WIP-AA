/**
 * Why a call to an AI provider failed, in terms the Settings page can explain.
 *
 * Both SDKs wrap a network failure as "Connection error." and keep the real
 * cause (Node's error code, e.g. UNABLE_TO_VERIFY_LEAF_SIGNATURE) a level or
 * two down in `cause`; an answer from the server carries its HTTP `status`.
 * The page translates the reason and shows `detail` below it.
 */

export type AiFailure =
  | 'certificate'   // the server's TLS certificate is not trusted by AA's server
  | 'localhost'     // nothing listens on localhost: that is AA's own server
  | 'refused'       // nothing listens at that address and port
  | 'unknown_host'  // the host name does not resolve
  | 'timeout'
  | 'key_refused'   // 401
  | 'forbidden'     // 403
  | 'not_found'     // 404: usually a wrong path (/v1 missing or extra)
  | 'http'          // another error status
  | 'other'

export interface AiErrorDescription {
  reason: AiFailure
  /** The underlying message and code, for the reader who wants it. */
  detail: string
  status?: number
}

const CERTIFICATE_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_UNTRUSTED', 'CERT_SIGNATURE_FAILURE',
])
const TIMEOUT_CODES = new Set(['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'])
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

interface Wrapped { message?: string; code?: string; status?: number; name?: string; cause?: unknown; address?: string; hostname?: string }

function chain(err: unknown): Wrapped[] {
  const out: Wrapped[] = []
  let e: unknown = err
  for (let i = 0; i < 5 && e && typeof e === 'object'; i++) {
    out.push(e as Wrapped)
    e = (e as Wrapped).cause
  }
  return out
}

function hostOf(url: string | undefined): string {
  if (!url) return ''
  try { return new URL(url).hostname } catch { return '' }
}

export function describeAiError(err: unknown, baseUrl?: string): AiErrorDescription {
  const links = chain(err)
  const code = links.map((l) => l.code).find((c): c is string => typeof c === 'string')
  const status = links.map((l) => l.status).find((s): s is number => typeof s === 'number')
  const messages = links.map((l) => l.message).filter((m): m is string => !!m)
  const detail = [...new Set(messages)].join(' — ') + (code && !messages.some((m) => m.includes(code)) ? ` (${code})` : '') || String(err)
  const timedOut = links.some((l) => l.name === 'APIConnectionTimeoutError')

  let reason: AiFailure = 'other'
  if (code && CERTIFICATE_CODES.has(code)) reason = 'certificate'
  else if (code === 'ECONNREFUSED') reason = LOCAL_HOSTS.has(hostOf(baseUrl)) ? 'localhost' : 'refused'
  else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') reason = 'unknown_host'
  else if (timedOut || (code && TIMEOUT_CODES.has(code))) reason = 'timeout'
  else if (status === 401) reason = 'key_refused'
  else if (status === 403) reason = 'forbidden'
  else if (status === 404) reason = 'not_found'
  else if (status !== undefined) reason = 'http'
  return { reason, detail, ...(status !== undefined ? { status } : {}) }
}

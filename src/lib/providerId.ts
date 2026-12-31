/**
 * A new AI provider's ID, made from its name (Settings → AI models). The
 * server requires a lowercase letter first, then lowercase letters, digits
 * and hyphens, at most 40 (server/lib/ai-settings.ts); the server also finds
 * the provider's key by this ID (AI_KEY_<ID>, the deployment's keys file).
 * Unique among `taken` by a numeric suffix.
 */
export function idFromName(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'provider'
  const start = /^[a-z]/.test(base) ? base : `p-${base}`
  const trimmed = start.slice(0, 36).replace(/-+$/, '')
  let id = trimmed
  for (let n = 2; taken.has(id); n++) id = `${trimmed}-${n}`
  return id
}

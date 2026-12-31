/** Where to go after signing in. Only allows paths on this site, so a crafted link can't send people elsewhere. */
export function safeNext(next: unknown, fallback = '/dashboard'): string {
  if (typeof next !== 'string' || !next.startsWith('/')) return fallback
  try {
    const base = 'http://internal.invalid'
    const url = new URL(next, base)
    if (url.origin !== base) return fallback
    const path = url.pathname + url.search + url.hash
    return path.startsWith('//') ? fallback : path
  } catch {
    return fallback
  }
}

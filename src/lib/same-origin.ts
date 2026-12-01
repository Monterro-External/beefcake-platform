/**
 * Cross-site request check for route handlers that write. Server actions get
 * this from Next; a route handler does not, so a page on another site could
 * post a form there with a staff user's cookies.
 *
 * The rule is Next's own for server actions: refuse when the browser marks the
 * request cross-site, or when its Origin is not the host it was sent to. A
 * request with no Origin passes, as there: no browser posts cross-site without
 * one, and tools and older browsers send none.
 */
export function isCrossSite(headers: Headers): boolean {
  if (headers.get('sec-fetch-site') === 'cross-site') return true;
  const origin = headers.get('origin');
  if (origin === null) return false;
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  try {
    return new URL(origin).host !== host;
  } catch {
    // "null" from a sandboxed page or a file, or anything else unparseable.
    return true;
  }
}

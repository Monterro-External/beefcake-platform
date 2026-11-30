/**
 * The id the page sends with every request of one sitting, so the log can show
 * a sentence as it was typed. Anything that is not a plain id is dropped: it
 * ends up as a label in the log.
 */
export function readSessionId(body: unknown): string | null {
  if (typeof body !== 'object' || body === null || !('session' in body)) return null;
  const { session } = body;
  return typeof session === 'string' && /^[a-z0-9-]{8,64}$/.test(session) ? session : null;
}

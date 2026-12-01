/**
 * The intent box's usage events: a confirmed or a dismissed intent card,
 * measured in the browser, recorded in the tenant's `events` stream.
 *
 * A route handler, not a server action, though it writes: the box sends these
 * as beacons, so a dismissal still arrives when staff leave the page with an
 * intent card open, which a server action cannot do. Nothing here changes what
 * a page shows, so nothing is revalidated.
 *
 * Whose event it is comes from the session alone; the body is checked in
 * `recordUsage()`. Confirming an intent card is still the page's own server
 * action, which records its own event as before.
 */

import { NextResponse } from 'next/server';
import { isIntentRole } from '@/domain/intents';
import { clock } from '@/lib/clock';
import { getSession, tenantScopeFor } from '@/lib/session';
import { recordUsage } from '../../_intent/usage';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  // Tenant staff only, as the ask: impersonating Beefcake staff get no intent box.
  if (session.isBeefcakeStaff || session.tenant === null || !isIntentRole(session.user.role)) {
    return NextResponse.json({ error: 'The intent box is for tenant staff' }, { status: 403, headers: NO_STORE });
  }

  const outcome = recordUsage(tenantScopeFor(session), {
    role: session.user.role,
    body: await request.json().catch(() => null),
    at: clock().now.toISOString(),
  });

  if (outcome.ok) return new NextResponse(null, { status: 204, headers: NO_STORE });
  if (outcome.reason === 'malformed') {
    return NextResponse.json(
      {
        error: 'Malformed usage event',
        hint: 'Send { event: "confirmed", intentId, msToConfirm, pauses, fieldsCorrected } or { event: "dismissed", intentId, msShown } as JSON, with whole numbers.',
      },
      { status: 400, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    { error: outcome.reason === 'off' ? 'The intent box is off for this tenant' : 'No such intent for this role' },
    { status: 403, headers: NO_STORE },
  );
}

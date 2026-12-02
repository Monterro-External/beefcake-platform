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
 *
 * When the event names its ask's trace, the intent card's outcome is added to
 * that trace as a Langfuse score after the response (`sendScore()`). With
 * Langfuse off it goes to the in-memory fake; a failed write is dropped.
 * Wrong? on a view link and a missed ask (BCPLA-117) only add a score.
 */

import { NextResponse, after } from 'next/server';
import { createIntegrations } from '@/integrations';
import { clock } from '@/lib/clock';
import { isCrossSite } from '@/lib/same-origin';
import { can, getSession, tenantScopeFor } from '@/lib/session';
import { sendScore } from '../../_intent/log';
import { recordUsage } from '../../_intent/usage';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

export async function POST(request: Request): Promise<NextResponse> {
  if (isCrossSite(request.headers)) {
    return NextResponse.json({ error: 'Cross-site request refused' }, { status: 403, headers: NO_STORE });
  }
  const session = await getSession();
  // Tenant staff only, as the ask: impersonating Beefcake staff get no intent box.
  if (session.isBeefcakeStaff || session.tenant === null || !can(session, 'intent_box.use')) {
    return NextResponse.json({ error: 'The intent box is for tenant staff' }, { status: 403, headers: NO_STORE });
  }

  const outcome = recordUsage(tenantScopeFor(session), {
    role: session.user.role,
    body: await request.json().catch(() => null),
    at: clock().now.toISOString(),
  });

  if (outcome.ok) {
    // The intent card's outcome on its ask's trace, after the response; a failed write is dropped (BCPLA-106).
    const score = outcome.score;
    if (score !== undefined) {
      const { traceLog } = createIntegrations({ salt: 'beefcake' });
      after(() => sendScore(traceLog, score));
    }
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }
  if (outcome.reason === 'malformed') {
    return NextResponse.json(
      {
        error: 'Malformed usage event',
        hint: 'Send { event: "confirmed", intentId, msToConfirm, pauses, fieldsCorrected } or { event: "dismissed", intentId, msShown } as JSON, with whole numbers; or { event: "view-reported" | "missed", viewId, traceId }.',
      },
      { status: 400, headers: NO_STORE },
    );
  }
  return NextResponse.json(
    { error: outcome.reason === 'off' ? 'The intent box is off for this tenant' : 'No such intent or view for this role' },
    { status: 403, headers: NO_STORE },
  );
}

/**
 * The intent box's ask: typed text in, ranked intent cards out (ADR-0010).
 *
 * A route handler, not a server action: the box asks on every pause in typing,
 * keeps only the newest answer and aborts the request it replaces, which server
 * actions cannot do. The request's abort signal is passed on to the vendor.
 *
 * Whose members are looked up comes from the session alone, and so does whether
 * the staff user has acknowledged the first-use notice: until then nothing is
 * looked up or sent, whatever the client does. Nothing is saved here:
 * confirming an intent card is the page's own server action.
 */

import { cookies } from 'next/headers';
import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import { isIntentRole } from '@/domain/intents';
import { createIntegrations } from '@/integrations';
import { timezoneForCountry } from '@/jobs/runner';
import { clock } from '@/lib/clock';
import { getSession, tenantScopeFor } from '@/lib/session';
import { recordAsk } from '../../_intent/log';
import { askAfterNotice } from '../../_intent/opt-in';
import { FAKE_SCRIPT_COOKIE, fakeScriptFrom } from '../../_intent/fake-script';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

const bodySchema = z.object({
  text: z.string().max(2000),
  pinned: z.record(z.string(), z.record(z.string(), z.string().max(200))).optional(),
  shown: z.array(z.string().max(100)).max(10).optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  const session = await getSession();
  const tenant = session.tenant;
  // Tenant staff only. Impersonating Beefcake staff look; they do not do.
  if (session.isBeefcakeStaff || tenant === null || !isIntentRole(session.user.role)) {
    return NextResponse.json({ error: 'The intent box is for tenant staff' }, { status: 403, headers: NO_STORE });
  }

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json(
      { error: 'Malformed ask', hint: 'Send { text, pinned?, shown? } as JSON.' },
      { status: 400, headers: NO_STORE },
    );
  }

  const jar = await cookies();
  const now = clock();
  const scope = tenantScopeFor(session);
  // Collects while the ask is answered; sends nothing until `after()` below.
  const recorder = recordAsk();
  const integrations = createIntegrations({
    salt: 'beefcake',
    intentScript: fakeScriptFrom(jar.get(FAKE_SCRIPT_COOKIE)?.value),
    onIntentCall: recorder.onIntentCall,
  });
  const outcome = await askAfterNotice(
    scope,
    {
      text: body.data.text,
      role: session.user.role,
      // The same day the server actions use, so the intent card and Confirm agree.
      today: now.today(timezoneForCountry(tenant.country)),
      // Counts the ask towards the tenant's daily cap; `today` is the day it counts on.
      now: now.now,
      pinned: body.data.pinned,
      shown: body.data.shown,
      signal: request.signal,
      onLookup: recorder.onLookup,
    },
    integrations,
  );

  // Before the first-use notice is acknowledged nothing is sent to a vendor; the box shows the notice.
  if ('notice' in outcome) {
    return NextResponse.json(
      { error: 'Acknowledge the first-use notice first', notice: outcome.notice },
      { status: 409, headers: NO_STORE },
    );
  }
  // Replaced by a newer ask: the client is no longer listening.
  if ('aborted' in outcome) return new NextResponse(null, { status: 499, headers: NO_STORE });
  // The ask is logged, masked, after the response and never before it. A log that fails or is
  // slow is dropped (`_intent/log.ts`); a replaced ask, above, is not logged at all.
  after(() =>
    recorder.log({
      scope,
      text: body.data.text,
      at: now.now,
      outcome,
      versions: integrations.intent.versions,
      traceLog: integrations.traceLog,
    }),
  );
  return NextResponse.json(outcome, { headers: NO_STORE });
}

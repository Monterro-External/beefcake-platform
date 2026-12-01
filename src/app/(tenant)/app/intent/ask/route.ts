/**
 * The intent box's ask: typed text in, ranked intent cards out (ADR-0010).
 *
 * A route handler, not a server action: the box asks on every pause in typing,
 * keeps only the newest answer and aborts the request it replaces, which server
 * actions cannot do. The request's abort signal is passed on to the vendor.
 *
 * An ask with a new winner, or that reads typed details, answers in lines, one
 * JSON object each: the intent cards on step 1's answer, at once, anything else
 * to show meanwhile, and then the cards as answered in full (`answer-stream.ts`).
 * Every other ask is one JSON body.
 *
 * Whose members are looked up comes from the session alone, and so does whether
 * the staff user has acknowledged the first-use notice: until then nothing is
 * looked up or sent, whatever the client does. Nothing is saved here:
 * confirming an intent card is the page's own server action.
 */

import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import type { AskAnswer } from '@/domain/intents';
import { createIntegrations } from '@/integrations';
import { timezoneForCountry } from '@/jobs/runner';
import { clock } from '@/lib/clock';
import { isCrossSite } from '@/lib/same-origin';
import { can, getSession, tenantScopeFor } from '@/lib/session';
import { ANSWER_STREAM_TYPE, type MeanwhileAnswers, answerLine, meanwhileAnswers } from '../../_intent/answer-stream';
import type { AskOutcome } from '../../_intent/ask';
import { recordAsk } from '../../_intent/log';
import { type NoticeUnacknowledged, askAfterNotice } from '../../_intent/opt-in';
import { FAKE_SCRIPT_COOKIE, fakeScriptFrom } from '../../_intent/fake-script';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' } as const;

const bodySchema = z.object({
  text: z.string().max(2000),
  pinned: z.record(z.string(), z.record(z.string(), z.string().max(200))).optional(),
  shown: z.array(z.string().max(100)).max(10).optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  // A page on another site must not spend the tenant's daily cap with a staff user's cookies.
  if (isCrossSite(request.headers)) {
    return NextResponse.json({ error: 'Cross-site request refused' }, { status: 403, headers: NO_STORE });
  }
  const session = await getSession();
  const tenant = session.tenant;
  // Tenant staff only. Impersonating Beefcake staff look; they do not do.
  if (session.isBeefcakeStaff || tenant === null || !can(session, 'intent_box.use')) {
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
  // The ask's trace, named now so the answer can carry it: the usage event brings it back for the outcome score.
  const traceId = randomUUID();
  const integrations = createIntegrations({
    salt: 'beefcake',
    intentScript: fakeScriptFrom(jar.get(FAKE_SCRIPT_COOKIE)?.value),
    onIntentCall: recorder.onIntentCall,
  });
  const meanwhile = meanwhileAnswers();
  const timezone = timezoneForCountry(tenant.country);
  const asking = askAfterNotice(
    scope,
    {
      text: body.data.text,
      role: session.user.role,
      // The same day the server actions use, so the intent card and Confirm agree.
      today: now.today(timezone),
      // Counts the ask towards the tenant's daily cap; `today` is the day it counts on.
      now: now.now,
      // Above the cap the box is told to wait until midnight where the tenant is.
      timezone,
      pinned: body.data.pinned,
      shown: body.data.shown,
      signal: request.signal,
      onOpen: meanwhile.hand,
      onLookup: recorder.onLookup,
    },
    integrations,
  );

  // The ask is logged, masked, after the response and never before it: the last answer, with the
  // typed details read, when the cards opened on an earlier one. A log that fails or is slow is
  // dropped (`_intent/log.ts`); the notice and a replaced ask are not logged at all.
  after(async () => {
    const outcome = await asking.catch(() => null);
    if (outcome === null) return;
    await recorder.log({
      scope,
      text: body.data.text,
      at: now.now,
      outcome,
      versions: integrations.intent.versions,
      traceLog: integrations.traceLog,
      id: traceId,
    });
  });

  const opened = await meanwhile.next(asking);
  if (opened !== null) return answeredInLines(opened, meanwhile, asking, traceId);
  const outcome = await asking;

  // Before the first-use notice is acknowledged nothing is sent to a vendor; the box shows the notice.
  if ('notice' in outcome) {
    return NextResponse.json(
      { error: 'Acknowledge the first-use notice first', notice: outcome.notice },
      { status: 409, headers: NO_STORE },
    );
  }
  // Replaced by a newer ask: the client is no longer listening.
  if ('aborted' in outcome) return new NextResponse(null, { status: 499, headers: NO_STORE });
  // Only an answer with intent cards can have an outcome, so only it carries the trace id.
  return NextResponse.json(outcome.available ? { ...outcome, traceId } : outcome, { headers: NO_STORE });
}

/** The intent cards now, each answer to show meanwhile as it comes, and the answer when the ask is done. */
function answeredInLines(
  opened: AskAnswer,
  meanwhile: MeanwhileAnswers,
  asking: Promise<AskOutcome | NoticeUnacknowledged>,
  traceId: string,
): NextResponse {
  const encoder = new TextEncoder();
  const lines = new ReadableStream<Uint8Array>({
    async start(controller) {
      const line = (answer: AskAnswer): Uint8Array =>
        encoder.encode(answerLine(answer, answer.available ? traceId : undefined));
      controller.enqueue(line(opened));
      try {
        for (let next = await meanwhile.next(asking); next !== null; next = await meanwhile.next(asking)) {
          controller.enqueue(line(next));
        }
        const outcome = await asking;
        // Replaced by a newer ask: nobody reads the rest. (The notice is settled before anything opens.)
        if ('available' in outcome) controller.enqueue(line(outcome));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
  return new NextResponse(lines, { headers: { ...NO_STORE, 'content-type': ANSWER_STREAM_TYPE } });
}

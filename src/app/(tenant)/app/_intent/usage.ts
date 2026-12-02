/**
 * Recording the intent box's usage events: `intent.confirmed` and
 * `intent.dismissed` in the tenant's `events` stream.
 *
 * The counts are measured in the browser (`src/domain/intent-usage.ts`), so
 * nothing in the body is trusted: it must be one of the two events with whole
 * numbers within bounds, and its intent must be one the asking role may do.
 * Whose event it is (tenant, actor, role) comes from the scope alone.
 *
 * With the ask's trace id in the body, a recorded event also answers the score
 * that puts the intent card's outcome on that trace (`outcomeScore()`). The
 * event's payload is the same either way. The route handler next door calls
 * this with the session's scope and role, and sends the score after the
 * response. It is the seam the unit tests use.
 *
 * Wrong? on an intent card is a dismissal marked `reported` (BCPLA-116): it is
 * recorded as `intent.dismissed`, payload unchanged, so it counts as dismissed,
 * and its one score on the trace is the outcome `reported`.
 *
 * Wrong? on a view link (BCPLA-112) records no event: a view link is not an
 * intent card. It is `view-reported`, with the view and the ask's trace id, and
 * its only effect is the score `reported` on that trace.
 *
 * A missed ask (BCPLA-117) records no event either: `missed`, with the view
 * staff opened by hand and the ask's trace id, adds the score `missed` valued
 * with that view id. The browser applies the rule (`missedAsk()`); this checks
 * that the view is one the role may open.
 */

import { z } from 'zod';
import * as observabilityRepo from '@/db/repositories/observability';
import type { TenantScope } from '@/db/repositories/scope';
import * as tenantsRepo from '@/db/repositories/tenants';
import { type ViewEntry, viewById } from '@/domain/intent-catalogue';
import { TRACE_ID, type TraceScore, outcomeOf, outcomeScore } from '@/domain/intent-log';
import { missedScore } from '@/domain/intent-missed';
import { MAX_USAGE_COUNT, MAX_USAGE_MS } from '@/domain/intent-usage';
import { intentsFor } from '@/domain/intents';
import type { Role } from '@/lib/session';
import { mayOpenAs } from './ask';

const ms = z.number().int().min(0).max(MAX_USAGE_MS);
const count = z.number().int().min(0).max(MAX_USAGE_COUNT);
const intentId = z.string().min(1).max(100);

/** The ask's trace id, for the outcome score. One in any other shape is ignored, never a reason to lose the event. */
const traceId = z.string().regex(TRACE_ID).optional().catch(undefined);

/** Wrong? was pressed: the outcome on the trace is reported. Any other value is a plain dismissal. */
const reported = z.literal(true).optional().catch(undefined);

const usageSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('confirmed'),
    intentId,
    msToConfirm: ms,
    pauses: count,
    fieldsCorrected: count,
    traceId,
  }),
  z.object({ event: z.literal('dismissed'), intentId, msShown: ms, reported, traceId }),
  // Wrong? on a view link: no event, only the outcome on the trace, so the trace is required.
  z.object({ event: z.literal('view-reported'), viewId: z.string().min(1).max(100), traceId: z.string().regex(TRACE_ID) }),
  // A missed ask: no event, only the score on the trace, so the trace is required.
  z.object({ event: z.literal('missed'), viewId: z.string().min(1).max(100), traceId: z.string().regex(TRACE_ID) }),
]);

/** A view in the view map that this role may open: the rule the box offers a view link under (`mayOpenAs`). */
function mayOpenView(view: ViewEntry | undefined, role: Role): view is ViewEntry {
  return view !== undefined && (view.permission === null || mayOpenAs(role)(view.permission));
}

export interface UsageInput {
  /** The role of the user whose box measured it. */
  readonly role: Role;
  /** What the browser sent, unparsed. */
  readonly body: unknown;
  readonly at: string;
}

export type UsageOutcome =
  | { readonly ok: true; readonly score?: TraceScore }
  | { readonly ok: false; readonly reason: 'malformed' | 'not_for_role' | 'off' };

export function recordUsage(scope: TenantScope, input: UsageInput): UsageOutcome {
  const parsed = usageSchema.safeParse(input.body);
  if (!parsed.success) return { ok: false, reason: 'malformed' };
  const usage = parsed.data;

  if (usage.event === 'view-reported' || usage.event === 'missed') {
    // Only a view this role could have been offered a view link to, or could have opened.
    if (!mayOpenView(viewById(usage.viewId), input.role)) return { ok: false, reason: 'not_for_role' };
    if (!tenantsRepo.getSettings(scope).flags.intent_box) return { ok: false, reason: 'off' };
    return {
      ok: true,
      score: usage.event === 'missed' ? missedScore(usage.traceId, usage.viewId) : outcomeScore(usage.traceId, 'reported'),
    };
  }

  if (!intentsFor(input.role).some((intent) => intent.id === usage.intentId)) return { ok: false, reason: 'not_for_role' };
  // Off for this tenant: no box is shown, so nothing was measured.
  if (!tenantsRepo.getSettings(scope).flags.intent_box) return { ok: false, reason: 'off' };

  if (usage.event === 'confirmed') {
    observabilityRepo.recordEvent(scope, {
      action: 'intent.confirmed',
      subjectType: 'intent',
      subjectId: usage.intentId,
      payload: {
        intent_id: usage.intentId,
        ms_to_confirm: usage.msToConfirm,
        pauses: usage.pauses,
        fields_corrected: usage.fieldsCorrected,
      },
      at: input.at,
    });
  } else {
    observabilityRepo.recordEvent(scope, {
      action: 'intent.dismissed',
      subjectType: 'intent',
      subjectId: usage.intentId,
      payload: { intent_id: usage.intentId, ms_shown: usage.msShown },
      at: input.at,
    });
  }
  // The outcome on the ask's trace: the route sends it after the response (BCPLA-106).
  return usage.traceId === undefined ? { ok: true } : { ok: true, score: outcomeScore(usage.traceId, outcomeOf(usage)) };
}

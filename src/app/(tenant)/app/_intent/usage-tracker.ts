/**
 * The intent box's usage tracker: it keeps what `src/domain/intent-usage.ts`
 * measures while a task is typed, reads the clock for it, and sends each
 * usage event to the route handler (`intent/usage/route.ts`).
 *
 * Events go as beacons: the browser queues them and delivers them on its own,
 * so nothing waits for an answer and a dismissal caused by leaving the page
 * (a link out, a reload, a closed tab) is still sent, without holding the
 * navigation up. Not recorded: a browser that is killed or crashes, a device
 * that goes offline before the beacon leaves, and a background tab the
 * browser discards. A failed send is dropped and never shows in the box.
 *
 * Each event carries the trace id of the ask whose intent card it was, when the
 * answer had one, so the server can put the outcome on that trace (BCPLA-106).
 *
 * Like the box's memory, it lives and dies with the box.
 */

import { type IntentUsage, NO_USAGE, type UsageEvent, confirmed, left, shown, typed } from '@/domain/intent-usage';

const USAGE_PATH = '/app/intent/usage';

/** A usage event as the box sends it: with the trace id of the ask whose intent card it was, when there is one. */
export type SentUsage = UsageEvent & { readonly traceId?: string };

export interface UsageTracker {
  /** A keystroke in the box left this text in it. */
  typed(text: string): void;
  /**
   * The intent of the top intent card on screen now, or null when none is shown,
   * and the trace id of the answer that put it there.
   */
  shown(topIntentId: string | null, traceId?: string): void;
  /** Confirm went through on this intent's card, from the answer with this trace id, with this many fields set by hand. */
  confirmed(intentId: string, fieldsCorrected: number, traceId?: string): void;
  /** Staff pressed Wrong? on this intent's card: the intent cards close, reported. */
  reported(intentId: string): void;
  /** The page, or the box, is going away. */
  left(): void;
}

function sendUsage(event: SentUsage): void {
  const body = JSON.stringify(event);
  try {
    if (navigator.sendBeacon(USAGE_PATH, new Blob([body], { type: 'application/json' }))) return;
  } catch {
    // No beacons in this browser: try an ordinary request.
  }
  void fetch(USAGE_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    keepalive: true,
  }).catch(() => undefined);
}

export function createUsageTracker(
  send: (event: SentUsage) => void = sendUsage,
  now: () => number = () => performance.now(),
): UsageTracker {
  let usage: IntentUsage = NO_USAGE;
  /** The trace of the last answer that showed intent cards: a dismissal is that ask's outcome, not the empty one after it. */
  let shownTrace: string | undefined;
  const traced = (event: UsageEvent, traceId: string | undefined): SentUsage =>
    traceId === undefined ? event : { ...event, traceId };
  function closing(result: ReturnType<typeof shown>): void {
    usage = result.usage;
    if (result.dismissed !== null) send(traced(result.dismissed, shownTrace));
    if (usage.topIntentId === null) shownTrace = undefined;
  }
  return {
    typed(text) {
      usage = typed(usage, text, now());
    },
    shown(topIntentId, traceId) {
      if (topIntentId !== null) shownTrace = traceId;
      closing(shown(usage, topIntentId, now()));
    },
    confirmed(intentId, fieldsCorrected, traceId) {
      const result = confirmed(usage, intentId, fieldsCorrected, now());
      usage = result.usage;
      send(traced(result.confirmed, traceId));
    },
    reported() {
      throw new Error('not implemented');
    },
    left: () => closing(left(usage, now())),
  };
}

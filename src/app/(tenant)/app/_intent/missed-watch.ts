/**
 * Watches for a missed ask in the intent box (BCPLA-117): it keeps the last
 * answer shown, with when it came in, and when a page is opened applies
 * `missedAsk()`. A missed ask is handed to `onMissed` with the view id and the
 * ask's trace id; the box sends it through the usage tracker. Only the first
 * page opened after an answer counts. It reads the clock here, so the rule in
 * the domain does not.
 */

import { type AnsweredAsk, missedAsk } from '@/domain/intent-missed';
import type { TracedAnswer } from './answer-stream';

export interface MissedWatch {
  /** This answer is on screen now, for this staff user. One with no trace id can't be marked. */
  answered(answer: TracedAnswer | undefined, userId: string): void;
  /** This staff user opened the page at this path. */
  opened(path: string, userId: string): void;
}

export function createMissedWatch(
  onMissed: (viewId: string, traceId: string) => void,
  now: () => number = () => performance.now(),
): MissedWatch {
  let last: { readonly ask: AnsweredAsk; readonly traceId: string } | null = null;
  return {
    answered(answer, userId) {
      last = answer?.traceId === undefined ? null : { ask: { at: now(), userId, answer }, traceId: answer.traceId };
    },
    opened(path, userId) {
      const ask = last;
      last = null;
      if (ask === null) return;
      const viewId = missedAsk(ask.ask, { at: now(), userId, path });
      if (viewId !== null) onMissed(viewId, ask.traceId);
    },
  };
}

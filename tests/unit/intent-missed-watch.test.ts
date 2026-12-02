/**
 * The intent box's watch for a missed ask (BCPLA-117): which page opened after
 * an answer is handed on as missed. The rule itself is `missedAsk()`; this is
 * the state around it, with the clock injected.
 */

import { describe, expect, it } from 'vitest';
import type { TracedAnswer } from '@/app/(tenant)/app/_intent/answer-stream';
import { createMissedWatch } from '@/app/(tenant)/app/_intent/missed-watch';

const TRACE = '0b5c8f9e-3a1d-4c2b-9e7f-6d5a4b3c2d1e';
const USER = 'usr_frontdesk';
const NOTHING: TracedAnswer = { available: true, cards: [], onTopic: true, traceId: TRACE };

function watched() {
  let clock = 0;
  const missed: [string, string][] = [];
  const watch = createMissedWatch(
    (viewId, traceId) => missed.push([viewId, traceId]),
    () => clock,
  );
  return { watch, missed, at: (ms: number) => (clock = ms) };
}

describe('the missed-ask watch', () => {
  it('hands on the first page opened after an answer that showed nothing, with the view and the ask’s trace', () => {
    const { watch, missed, at } = watched();
    at(1_000);
    watch.answered(NOTHING, USER);
    at(4_000);
    watch.opened('/app/classes', USER);
    expect(missed).toEqual([['classes', TRACE]]);
  });

  it('counts only the first page opened after an answer', () => {
    const { watch, missed, at } = watched();
    watch.answered(NOTHING, USER);
    at(2_000);
    watch.opened('/app/classes', USER);
    at(3_000);
    watch.opened('/app/members', USER);
    expect(missed).toEqual([['classes', TRACE]]);
  });

  it('hands on nothing for an answer with no trace id, and forgets the answer before it', () => {
    const { watch, missed, at } = watched();
    watch.answered(NOTHING, USER);
    watch.answered({ available: true, cards: [], onTopic: true }, USER);
    at(2_000);
    watch.opened('/app/classes', USER);
    expect(missed).toEqual([]);
  });

  it('hands on nothing when no answer is shown, or the box was emptied', () => {
    const { watch, missed, at } = watched();
    watch.opened('/app/classes', USER);
    watch.answered(NOTHING, USER);
    watch.answered(undefined, USER);
    at(2_000);
    watch.opened('/app/classes', USER);
    expect(missed).toEqual([]);
  });

  it('hands on nothing for a page opened more than ten seconds after, and then waits for the next answer', () => {
    const { watch, missed, at } = watched();
    watch.answered(NOTHING, USER);
    at(11_000);
    watch.opened('/app/classes', USER);
    at(12_000);
    watch.opened('/app/classes', USER);
    expect(missed).toEqual([]);
  });
});

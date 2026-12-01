/**
 * The intent box's two pieces of client state: what each text was answered
 * with, and the usage tracker that turns what staff do into usage events. The
 * measuring itself is tested in intent-usage.test.ts; this is the wiring.
 */

import { describe, expect, it } from 'vitest';
import { createAnswerMemory } from '@/app/(tenant)/app/_intent/answer-memory';
import { createUsageTracker } from '@/app/(tenant)/app/_intent/usage-tracker';
import type { UsageEvent } from '@/domain/intent-usage';
import type { IntentCard } from '@/domain/intents';

const cards = (name: string): readonly IntentCard[] => [{ intentId: name } as unknown as IntentCard];

describe('the intent box remembering its answers', () => {
  it('recalls the intent cards a text was answered with', () => {
    const memory = createAnswerMemory();
    memory.remember('freeze sara', {}, cards('a'));
    expect(memory.recall('freeze sara', {})).toEqual(cards('a'));
    expect(memory.recall('freeze sar', {})).toBeNull();
  });

  it('keeps answers apart when values set by hand differ, since they change the answer', () => {
    const memory = createAnswerMemory();
    memory.remember('freeze sara', {}, cards('typed'));
    memory.remember('freeze sara', { 'freeze-subscription': { months: '2' } }, cards('pinned'));
    expect(memory.recall('freeze sara', {})).toEqual(cards('typed'));
    expect(memory.recall('freeze sara', { 'freeze-subscription': { months: '2' } })).toEqual(cards('pinned'));
  });

  it('lets the oldest answer go past its limit, and keeps one recalled again as recent', () => {
    const memory = createAnswerMemory(2);
    memory.remember('a', {}, cards('a'));
    memory.remember('b', {}, cards('b'));
    memory.remember('a', {}, cards('a')); // a is the most recent again
    memory.remember('c', {}, cards('c'));
    expect(memory.recall('b', {})).toBeNull();
    expect(memory.recall('a', {})).toEqual(cards('a'));
    expect(memory.recall('c', {})).toEqual(cards('c'));
  });

  it('forgets everything at once', () => {
    const memory = createAnswerMemory();
    memory.remember('a', {}, cards('a'));
    memory.forget();
    expect(memory.recall('a', {})).toBeNull();
  });
});

describe('the usage tracker', () => {
  function tracker() {
    const sent: UsageEvent[] = [];
    let at = 0;
    const usage = createUsageTracker((event) => sent.push(event), () => at);
    return { usage, sent, advance: (ms: number) => (at += ms) };
  }

  it('sends a confirmed event when Confirm goes through', () => {
    const { usage, sent, advance } = tracker();
    usage.typed('f');
    usage.shown('freeze-subscription');
    advance(1500);
    usage.confirmed('freeze-subscription', 1);
    expect(sent).toEqual([expect.objectContaining({ event: 'confirmed', intentId: 'freeze-subscription', fieldsCorrected: 1 })]);
  });

  it('sends a dismissed event when the intent cards close without Confirm', () => {
    const { usage, sent, advance } = tracker();
    usage.typed('f');
    usage.shown('freeze-subscription');
    advance(800);
    usage.shown(null);
    expect(sent).toEqual([{ event: 'dismissed', intentId: 'freeze-subscription', msShown: 800 }]);
  });

  it('sends a dismissed event when staff leave the page with an intent card open, and only once', () => {
    const { usage, sent, advance } = tracker();
    usage.typed('f');
    usage.shown('find-member');
    advance(300);
    usage.left();
    usage.left();
    expect(sent).toEqual([{ event: 'dismissed', intentId: 'find-member', msShown: 300 }]);
  });

  it('sends nothing when no intent card was ever shown', () => {
    const { usage, sent } = tracker();
    usage.typed('hello');
    usage.left();
    expect(sent).toEqual([]);
  });
});

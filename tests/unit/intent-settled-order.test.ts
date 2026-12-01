import { describe, expect, it } from 'vitest';
import { withSettled } from '@/app/(tenant)/app/_intent/settled';

// AC4 keeps the intent cards most probable first. A confirmed intent card stays
// on screen with its result until the text changes, where it was: it never
// jumps ahead of the cards the next answer ranks.

const card = (intentId: string, note = '') => ({ intentId, note });

describe('a confirmed intent card among the next answer', () => {
  it('keeps its place when the next answer no longer has it', () => {
    const shown = withSettled([card('show'), card('find')], { freeze: { card: card('freeze', 'done'), at: 1 } });
    expect(shown.map((c) => c.intentId)).toEqual(['show', 'freeze', 'find']);
  });

  it('stays first when it was first', () => {
    const shown = withSettled([card('show')], { freeze: { card: card('freeze', 'done'), at: 0 } });
    expect(shown.map((c) => c.intentId)).toEqual(['freeze', 'show']);
  });

  it('goes last when the next answer has fewer cards than its place', () => {
    const shown = withSettled([card('show')], { freeze: { card: card('freeze', 'done'), at: 2 } });
    expect(shown.map((c) => c.intentId)).toEqual(['show', 'freeze']);
  });

  it('is shown as it was at Confirm, in its place, when the next answer ranks it elsewhere', () => {
    const shown = withSettled([card('find'), card('freeze', 'new')], { freeze: { card: card('freeze', 'done'), at: 0 } });
    expect(shown).toEqual([card('freeze', 'done'), card('find')]);
  });

  it('is the next answer alone when nothing was confirmed', () => {
    expect(withSettled([card('find'), card('show')], {})).toEqual([card('find'), card('show')]);
  });
});

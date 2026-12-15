import { describe, expect, it } from 'vitest';
import { confirmAnswered, withSettled } from '@/app/(tenant)/app/_intent/settled';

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

// AC13: deleting text closes the intent card. A Confirm still on its way when
// the text is deleted or changed saves, but its card does not come back. Every
// change to the text is a new task: `task` counts them.

const freeze = card('freeze', 'sara lind');
const saved = { ok: true, message: 'Frozen' };
const refused = { ok: false, message: 'Over the yearly limit' };

describe('the answer to a Confirm', () => {
  it('shows its result and settles the card in its place when the text did not change', () => {
    expect(confirmAnswered({ card: freeze, at: 1, task: 4 }, saved, 4)).toEqual({
      result: saved,
      settled: { card: freeze, at: 1 },
    });
  });

  it('shows its result and settles nothing when the action refused', () => {
    expect(confirmAnswered({ card: freeze, at: 0, task: 4 }, refused, 4)).toEqual({ result: refused, settled: null });
  });

  it('brings nothing back once the text was deleted', () => {
    // Deleting the text is one change.
    expect(confirmAnswered({ card: freeze, at: 0, task: 4 }, saved, 5)).toBeNull();
  });

  it('brings nothing back once other text was typed', () => {
    expect(confirmAnswered({ card: freeze, at: 0, task: 4 }, saved, 9)).toBeNull();
  });

  it('brings nothing back when the same text was typed again after deleting it', () => {
    // "freeze anna 2 months", Confirm, cleared, the same 20 characters typed again: 21 changes later.
    expect(confirmAnswered({ card: freeze, at: 0, task: 4 }, saved, 25)).toBeNull();
  });

  it('brings no refusal back once the text changed', () => {
    expect(confirmAnswered({ card: freeze, at: 0, task: 4 }, refused, 5)).toBeNull();
  });
});

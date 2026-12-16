import { describe, expect, it } from 'vitest';
import { type StaffPhrase, reaction } from '@/intent-demo/reaction';

const trace = '0123456789abcdef0123456789abcdef';
const phrase = (wanted: StaffPhrase['wanted']): StaffPhrase => ({ role: 'front_desk', text: 'x', wanted });

describe('what simulated staff do with an intent box answer', () => {
  it('confirms a right first card, and corrects a field by hand every third time', () => {
    const wanted = phrase({ intent: 'freeze-subscription' });
    const answer = { available: true, traceId: trace, cards: [{ intentId: 'freeze-subscription' }] };
    expect(reaction(wanted, answer, 0)).toMatchObject({ verdict: 'confirmed', event: { event: 'confirmed', fieldsCorrected: 1, traceId: trace } });
    expect(reaction(wanted, answer, 1).event).toMatchObject({ fieldsCorrected: 0 });
  });

  it('reports a wrong card, and closes one when staff wanted only a page every other time', () => {
    const card = { available: true, traceId: trace, cards: [{ intentId: 'change-setting' }] };
    expect(reaction(phrase({ intent: 'end-freeze' }), card, 0)).toMatchObject({ verdict: 'reported', event: { reported: true } });
    expect(reaction(phrase({ view: 'payments' }), card, 0)).toMatchObject({ verdict: 'dismissed', event: { event: 'dismissed' } });
    expect(reaction(phrase({ view: 'payments' }), card, 1).verdict).toBe('reported');
  });

  it('follows a view link to the wanted view, or to the list a detail view sits under', () => {
    expect(reaction(phrase({ view: 'payments' }), { available: true, traceId: trace, view: { viewId: 'payments' } }, 0)).toEqual({ verdict: 'view followed' });
    expect(reaction(phrase({ view: 'payment-run' }), { available: true, traceId: trace, view: { viewId: 'payments' } }, 0)).toEqual({ verdict: 'view followed' });
  });

  it('never scores a missed ask when the answer had a view link or was off topic, as missedAsk() rules', () => {
    expect(reaction(phrase({ view: 'payments' }), { available: true, traceId: trace, view: { viewId: 'members' } }, 0)).toEqual({ verdict: 'other view shown' });
    expect(reaction(phrase({ view: 'payments' }), { available: true, traceId: trace, cards: [] }, 0)).toEqual({ verdict: 'nothing, off topic' });
  });

  it('scores a missed ask for an on-topic answer with nothing useful, with the view staff open by hand', () => {
    expect(reaction(phrase({ view: 'payments' }), { available: true, traceId: trace, cards: [], onTopic: true }, 0)).toEqual({
      verdict: 'missed',
      event: { event: 'missed', viewId: 'payments', traceId: trace },
    });
  });

  it("scores a missed ask for a wanted intent with the intent's own page, the one staff open by hand", () => {
    expect(reaction(phrase({ intent: 'change-setting' }), { available: true, traceId: trace, cards: [], onTopic: true }, 0)).toEqual({
      verdict: 'missed',
      event: { event: 'missed', viewId: 'settings', traceId: trace },
    });
    expect(reaction(phrase({ intent: 'no-such-intent' }), { available: true, traceId: trace, cards: [], onTopic: true }, 0)).toEqual({ verdict: 'nothing, as wanted' });
  });

  it('leaves alone an answer with nothing when nothing was wanted, and counts a refused ask as unanswered', () => {
    expect(reaction(phrase({ nothing: true }), { available: true, traceId: trace, cards: [], onTopic: true }, 0)).toEqual({ verdict: 'nothing, as wanted' });
    expect(reaction(phrase({ intent: 'end-freeze' }), { available: false }, 0)).toEqual({ verdict: 'unanswered' });
  });
});

import { describe, expect, it } from 'vitest';
import { type PlainDate, plainDate } from '@/domain/dates';
import {
  FREEZE_REMOVAL_REFUSAL_TEXTS,
  type FreezeRemovalFacts,
  freezeRemovalConsequence,
  freezeRemovalRefusalText,
  freezeToEnd,
  previewFreezeRemoval,
} from '@/domain/freezes';

function facts(today: PlainDate, over: Partial<FreezeRemovalFacts> = {}): FreezeRemovalFacts {
  return { bindingUntil: null, noticeEndsOn: null, endsOn: null, billToEndOfPeriod: true, today, ...over };
}

describe('the End a freeze preview an intent card shows before Confirm', () => {
  it('ends a current freeze today and moves the binding date back by the days not used, across the leap day', () => {
    const today = plainDate(2028, 2, 28);
    const freeze = { startsOn: plainDate(2028, 2, 18), endsOn: plainDate(2028, 4, 17) };
    const preview = previewFreezeRemoval(freeze, facts(today, { bindingUntil: plainDate(2028, 9, 30) }));
    // 29 February, 31 days of March and 17 of April are no longer frozen: 49 days.
    expect(preview).toEqual({
      ok: true,
      freeze,
      kept: { startsOn: '2028-02-18', endsOn: '2028-02-28' },
      binding: { from: '2028-09-30', to: '2028-08-12' },
      endsOn: null,
    });
  });

  it('removes an upcoming freeze whole, starting the day after a month end', () => {
    const today = plainDate(2026, 1, 31);
    const freeze = { startsOn: plainDate(2026, 2, 1), endsOn: plainDate(2026, 2, 28) };
    const preview = previewFreezeRemoval(freeze, facts(today, { bindingUntil: plainDate(2026, 6, 30) }));
    expect(preview).toMatchObject({ ok: true, kept: null, binding: { from: '2026-06-30', to: '2026-06-02' } });
  });

  it('refuses a freeze on its last day, as the member page does', () => {
    const today = plainDate(2026, 2, 28);
    const preview = previewFreezeRemoval({ startsOn: plainDate(2026, 2, 1), endsOn: today }, facts(today));
    expect(preview).toEqual({ ok: false, reason: 'ends_today' });
    if (preview.ok) throw new Error('expected a refusal');
    expect(freezeRemovalRefusalText(preview)).toBe('That freeze ends today. The card works again tonight.');
  });

  it('refuses a freeze that has finished, as the member page does', () => {
    const today = plainDate(2026, 3, 1);
    const preview = previewFreezeRemoval({ startsOn: plainDate(2026, 2, 1), endsOn: plainDate(2026, 2, 28) }, facts(today));
    expect(preview).toEqual({ ok: false, reason: 'already_finished' });
    expect(FREEZE_REMOVAL_REFUSAL_TEXTS.already_finished).toBe('That freeze has already finished.');
  });

  it('moves the last day of membership back with the binding date when notice has been given', () => {
    const today = plainDate(2026, 3, 10);
    const freeze = { startsOn: plainDate(2026, 3, 1), endsOn: plainDate(2026, 4, 30) };
    const given = { bindingUntil: plainDate(2026, 12, 31), noticeEndsOn: plainDate(2026, 5, 1), endsOn: plainDate(2026, 12, 31) };
    // 11 March to 30 April is 51 days: the binding date moves to 10 November.
    expect(previewFreezeRemoval(freeze, facts(today, given))).toMatchObject({
      ok: true,
      binding: { from: '2026-12-31', to: '2026-11-10' },
      endsOn: { from: '2026-12-31', to: '2026-11-30' },
    });
    expect(previewFreezeRemoval(freeze, facts(today, { ...given, billToEndOfPeriod: false }))).toMatchObject({
      endsOn: { from: '2026-12-31', to: '2026-11-10' },
    });
  });

  it('leaves the binding date alone when the subscription has none', () => {
    const today = plainDate(2026, 3, 10);
    const preview = previewFreezeRemoval({ startsOn: plainDate(2026, 3, 1), endsOn: plainDate(2026, 4, 30) }, facts(today));
    expect(preview).toMatchObject({ ok: true, binding: null, endsOn: null });
  });

  it('states what ending the freeze does as the consequence', () => {
    const today = plainDate(2026, 3, 10);
    const started = previewFreezeRemoval(
      { startsOn: plainDate(2026, 3, 1), endsOn: plainDate(2026, 4, 30) },
      facts(today, { bindingUntil: plainDate(2026, 12, 31), noticeEndsOn: plainDate(2026, 5, 1), endsOn: plainDate(2026, 12, 31) }),
    );
    const upcoming = previewFreezeRemoval({ startsOn: plainDate(2026, 4, 1), endsOn: plainDate(2026, 4, 30) }, facts(today));
    if (!started.ok || !upcoming.ok) throw new Error('expected previews');
    expect(freezeRemovalConsequence('Sara Lind', started, (day) => day)).toBe(
      "Sara Lind's freeze from 2026-03-01 to 2026-04-30 ends today, 2026-03-10. The card works again tonight, once access syncs. " +
        'The binding period moves back from 2026-12-31 to 2026-11-10. The last day of membership moves from 2026-12-31 to 2026-11-30.',
    );
    expect(freezeRemovalConsequence('Sara Lind', upcoming, (day) => day)).toBe(
      "Sara Lind's freeze from 2026-04-01 to 2026-04-30 has not started and is removed.",
    );
  });
});

describe('which freeze the End a freeze card ends', () => {
  const finished = { id: 'a', startsOn: plainDate(2026, 1, 1), endsOn: plainDate(2026, 1, 31) };
  const current = { id: 'b', startsOn: plainDate(2026, 3, 1), endsOn: plainDate(2026, 3, 31) };
  const next = { id: 'c', startsOn: plainDate(2026, 5, 1), endsOn: plainDate(2026, 5, 31) };
  const later = { id: 'd', startsOn: plainDate(2026, 8, 1), endsOn: plainDate(2026, 8, 31) };

  it('is the current freeze, also on its last day', () => {
    expect(freezeToEnd([finished, current, next], plainDate(2026, 3, 10))?.id).toBe('b');
    expect(freezeToEnd([finished, current, next], plainDate(2026, 3, 31))?.id).toBe('b');
  });

  it('is the next upcoming freeze when none is current', () => {
    expect(freezeToEnd([later, finished, next], plainDate(2026, 4, 1))?.id).toBe('c');
  });

  it('is the last finished freeze when none is current or upcoming, so the card can say it has finished', () => {
    expect(freezeToEnd([finished, current], plainDate(2026, 4, 1))?.id).toBe('b');
  });

  it('is none when the subscription was never frozen', () => {
    expect(freezeToEnd([], plainDate(2026, 4, 1))).toBeNull();
  });
});

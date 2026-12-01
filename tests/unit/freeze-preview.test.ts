import { describe, expect, it } from 'vitest';
import { plainDate } from '@/domain/dates';
import { type FreezeFacts, freezeConsequence, previewFreeze } from '@/domain/freezes';

function facts(over: Partial<FreezeFacts> = {}): FreezeFacts {
  return {
    existing: [],
    bindingUntil: null,
    rules: { maxFreezeMonths: 3, maxFreezeMonthsPerYear: 6 },
    today: plainDate(2026, 1, 31),
    ...over,
  };
}

describe('the freeze preview an intent card shows before Confirm', () => {
  it('ends a one-month freeze from 31 January on 27 February and resumes on the 28th', () => {
    const preview = previewFreeze({ startsOn: plainDate(2026, 1, 31), months: 1 }, facts());
    expect(preview).toMatchObject({
      ok: true,
      period: { startsOn: '2026-01-31', endsOn: '2026-02-27', resumesOn: '2026-02-28' },
      binding: null,
    });
  });

  it('ends a one-month freeze from 31 January in a leap year on 28 February and resumes on the 29th', () => {
    const preview = previewFreeze(
      { startsOn: plainDate(2028, 1, 31), months: 1 },
      facts({ today: plainDate(2028, 1, 31) }),
    );
    expect(preview).toMatchObject({
      ok: true,
      period: { startsOn: '2028-01-31', endsOn: '2028-02-28', resumesOn: '2028-02-29', days: 29 },
    });
  });

  it('moves the binding date out by the frozen days, across the leap day', () => {
    const preview = previewFreeze(
      { startsOn: plainDate(2028, 2, 1), months: 1 },
      facts({ today: plainDate(2028, 1, 31), bindingUntil: plainDate(2028, 6, 30) }),
    );
    // February 2028 has 29 days: 30 June plus 29 days is 29 July.
    expect(preview).toMatchObject({ ok: true, binding: { from: '2028-06-30', to: '2028-07-29' } });
  });

  it('refuses for the same reason the freeze action does', () => {
    const preview = previewFreeze(
      { startsOn: plainDate(2026, 3, 1), months: 2 },
      facts({ existing: [{ startsOn: plainDate(2026, 3, 15), endsOn: plainDate(2026, 4, 14) }] }),
    );
    expect(preview).toEqual({ ok: false, reason: 'overlaps_existing' });
    expect(previewFreeze({ startsOn: plainDate(2026, 1, 30), months: 1 }, facts())).toEqual({
      ok: false,
      reason: 'starts_in_past',
    });
  });

  it('states the period and the new binding date as the consequence', () => {
    const preview = previewFreeze(
      { startsOn: plainDate(2026, 1, 31), months: 1 },
      facts({ bindingUntil: plainDate(2026, 6, 30) }),
    );
    if (!preview.ok) throw new Error('expected a freeze');
    expect(freezeConsequence('Sara Lind', preview, (day) => day)).toBe(
      "Sara Lind's subscription is frozen from 2026-01-31 to 2026-02-27, and runs again from 2026-02-28. " +
        'The binding period moves from 2026-06-30 to 2026-07-28.',
    );
  });
});

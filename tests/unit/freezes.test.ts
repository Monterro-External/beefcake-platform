import { describe, expect, it } from 'vitest';
import { plainDate } from '@/domain/dates';
import {
  type StoredFreeze,
  activeFreezeOn,
  bindingFrom,
  freezeAfterRemoval,
  decideFreeze,
  extendBinding,
  freezePeriod,
  freezeRefusalText,
  frozenDaysInPeriod,
  isFrozenOn,
  releaseBinding,
} from '@/domain/freezes';

describe('freezePeriod inside a month', () => {
  it('a one-month freeze from the 15th resumes on the 15th', () => {
    expect(freezePeriod(plainDate(2026, 3, 15), 1)).toMatchObject({
      startsOn: '2026-03-15',
      endsOn: '2026-04-14',
      resumesOn: '2026-04-15',
      days: 31,
    });
  });

  it('a three-month freeze from the 10th resumes three months later', () => {
    expect(freezePeriod(plainDate(2026, 6, 10), 3)).toMatchObject({
      endsOn: '2026-09-09',
      resumesOn: '2026-09-10',
    });
  });

  it('resumesOn is always the day after endsOn', () => {
    for (let day = 1; day <= 28; day += 1) {
      const period = freezePeriod(plainDate(2026, 1, day), 1);
      expect(period.resumesOn).toBe(plainDate(2026, 2, day));
    }
  });
});

describe('freezePeriod across a month boundary', () => {
  it('clamps to the length of the target month', () => {
    expect(freezePeriod(plainDate(2026, 1, 31), 1)).toMatchObject({
      startsOn: '2026-01-31',
      resumesOn: '2026-02-28',
    });
  });

  it('a freeze over the new year lands in the right year', () => {
    expect(freezePeriod(plainDate(2026, 12, 15), 1)).toMatchObject({
      endsOn: '2027-01-14',
      resumesOn: '2027-01-15',
    });
  });
});

describe('freezePeriod validation', () => {
  it('refuses part months', () => {
    expect(() => freezePeriod(plainDate(2026, 3, 1), 0)).toThrow(RangeError);
    expect(() => freezePeriod(plainDate(2026, 3, 1), 1.5)).toThrow(RangeError);
  });
});

describe('is the member frozen', () => {
  const freezes: StoredFreeze[] = [
    { startsOn: plainDate(2026, 1, 31), endsOn: plainDate(2026, 2, 28) },
    { startsOn: plainDate(2026, 7, 1), endsOn: plainDate(2026, 8, 31) },
  ];

  it('is inclusive of both ends', () => {
    expect(isFrozenOn(freezes, plainDate(2026, 1, 31))).toBe(true);
    expect(isFrozenOn(freezes, plainDate(2026, 2, 28))).toBe(true);
    expect(isFrozenOn(freezes, plainDate(2026, 3, 1))).toBe(false);
    expect(isFrozenOn(freezes, plainDate(2026, 1, 30))).toBe(false);
  });

  it('finds which freeze applies', () => {
    expect(activeFreezeOn(freezes, plainDate(2026, 7, 15))?.startsOn).toBe('2026-07-01');
    expect(activeFreezeOn(freezes, plainDate(2026, 6, 15))).toBeUndefined();
  });
});

describe('frozen days inside a billing period', () => {
  it('counts only the overlap', () => {
    const freezes: StoredFreeze[] = [{ startsOn: plainDate(2026, 1, 31), endsOn: plainDate(2026, 2, 28) }];
    expect(frozenDaysInPeriod(freezes, { from: plainDate(2026, 1, 1), to: plainDate(2026, 1, 31) })).toBe(1);
    expect(frozenDaysInPeriod(freezes, { from: plainDate(2026, 2, 1), to: plainDate(2026, 2, 28) })).toBe(28);
    expect(frozenDaysInPeriod(freezes, { from: plainDate(2026, 3, 1), to: plainDate(2026, 3, 31) })).toBe(0);
  });

  it('counts an overlapping pair of freezes once', () => {
    const freezes: StoredFreeze[] = [
      { startsOn: plainDate(2026, 3, 1), endsOn: plainDate(2026, 3, 20) },
      { startsOn: plainDate(2026, 3, 10), endsOn: plainDate(2026, 3, 25) },
    ];
    expect(frozenDaysInPeriod(freezes, { from: plainDate(2026, 3, 1), to: plainDate(2026, 3, 31) })).toBe(25);
  });
});

describe('binding periods', () => {
  it('a freeze pushes the binding end out by its own length', () => {
    const period = freezePeriod(plainDate(2026, 3, 15), 1);
    expect(extendBinding(plainDate(2026, 10, 1), period)).toBe('2026-11-01');
  });

  it('leaves an unbound subscription alone', () => {
    expect(extendBinding(null, freezePeriod(plainDate(2026, 3, 15), 1))).toBeNull();
  });

  it('a freeze removed before it starts gives the whole extension back', () => {
    const bound = plainDate(2026, 10, 1);
    const period = freezePeriod(plainDate(2026, 3, 15), 1);
    const extended = extendBinding(bound, period);
    expect(releaseBinding(extended, period, plainDate(2026, 3, 1))).toBe(bound);
  });

  it('a freeze removed part-way keeps the days already frozen, the day of removal included', () => {
    const period = freezePeriod(plainDate(2026, 3, 15), 3);
    const extended = extendBinding(plainDate(2026, 10, 1), period);
    // Frozen 15 and 16 March, removed on the 16th: two days stay on the binding period.
    expect(releaseBinding(extended, period, plainDate(2026, 3, 16))).toBe('2026-10-03');
  });

  it('a freeze removed on its last day gives nothing back', () => {
    const period = freezePeriod(plainDate(2026, 3, 15), 1);
    const extended = extendBinding(plainDate(2026, 10, 1), period);
    expect(releaseBinding(extended, period, period.endsOn)).toBe(extended);
  });

  it('a month-end freeze in a leap year gives back exactly what it took', () => {
    const bound = plainDate(2028, 12, 31);
    const period = freezePeriod(plainDate(2028, 1, 31), 1);
    expect(period).toMatchObject({ endsOn: '2028-02-28', days: 29 });
    const extended = extendBinding(bound, period);
    expect(releaseBinding(extended, period, plainDate(2028, 1, 30))).toBe(bound);
    // Removed on 29 February, a day after it ended anyway: nothing to give back.
    expect(releaseBinding(extended, period, plainDate(2028, 2, 29))).toBe(extended);
  });

  it('a binding period that starts during a freeze is pushed out by the frozen days left', () => {
    const freeze = freezePeriod(plainDate(2026, 3, 15), 1);
    // Six months from 20 March is 20 September; 20 March to 14 April is 26 frozen days.
    expect(bindingFrom(plainDate(2026, 3, 20), 6, [freeze])).toBe('2026-10-16');
  });

  it('a binding period is pushed out by a freeze booked ahead, and not by one already over', () => {
    const over = freezePeriod(plainDate(2025, 11, 1), 1);
    const ahead = freezePeriod(plainDate(2026, 3, 15), 1);
    expect(bindingFrom(plainDate(2026, 3, 1), 6, [over, ahead])).toBe('2026-10-02');
    expect(bindingFrom(plainDate(2026, 3, 1), 6, [over])).toBe('2026-09-01');
    expect(bindingFrom(plainDate(2026, 3, 1), 6, [])).toBe('2026-09-01');
  });

  it('upgrading while frozen and then removing the freeze leaves the new binding period whole', () => {
    const freeze = freezePeriod(plainDate(2026, 3, 15), 1);
    const changedOn = plainDate(2026, 3, 20);
    const bound = bindingFrom(changedOn, 6, [freeze]);
    // Removed the same day: that day stays frozen, so one day past 20 September.
    expect(releaseBinding(bound, freeze, changedOn)).toBe('2026-09-21');
  });

  it('a plan change before a booked freeze, then removing it, gives the plain binding period', () => {
    const ahead = freezePeriod(plainDate(2026, 3, 15), 1);
    const bound = bindingFrom(plainDate(2026, 3, 1), 6, [ahead]);
    expect(releaseBinding(bound, ahead, plainDate(2026, 3, 2))).toBe('2026-09-01');
  });

  it('a freeze removed part-way is cut short at the day of removal, not deleted', () => {
    const period = freezePeriod(plainDate(2026, 3, 15), 3);
    expect(freezeAfterRemoval(period, plainDate(2026, 3, 16))).toEqual({
      startsOn: '2026-03-15',
      endsOn: '2026-03-16',
    });
  });

  it('a freeze removed before it starts leaves nothing behind', () => {
    const period = freezePeriod(plainDate(2026, 3, 15), 1);
    expect(freezeAfterRemoval(period, plainDate(2026, 3, 14))).toBeNull();
  });

  it('the days a cut-short freeze keeps are the days the binding period keeps', () => {
    const bound = plainDate(2028, 12, 31);
    const period = freezePeriod(plainDate(2028, 2, 1), 2);
    const removedOn = plainDate(2028, 2, 29);
    const kept = freezeAfterRemoval(period, removedOn);
    const released = releaseBinding(extendBinding(bound, period), period, removedOn);
    // 1 to 29 February in a leap year: 29 days frozen, 29 days on the binding period.
    expect(kept).toEqual({ startsOn: '2028-02-01', endsOn: '2028-02-29' });
    expect(released).toBe('2029-01-29');
  });

  it('removing a freeze leaves an unbound subscription alone', () => {
    const period = freezePeriod(plainDate(2026, 3, 15), 1);
    expect(releaseBinding(null, period, plainDate(2026, 3, 16))).toBeNull();
  });
});

describe('decideFreeze', () => {
  const rules = { maxFreezeMonths: 3, maxFreezeMonthsPerYear: 6 };
  const today = plainDate(2026, 8, 26);

  it('accepts a freeze within the limits', () => {
    const decision = decideFreeze({ startsOn: plainDate(2026, 9, 1), months: 2 }, [], rules, today);
    expect(decision.ok).toBe(true);
  });

  it('rejects a backdated freeze', () => {
    const decision = decideFreeze({ startsOn: plainDate(2026, 8, 1), months: 1 }, [], rules, today);
    expect(decision).toMatchObject({ ok: false, reason: 'starts_in_past' });
  });

  it('rejects a freeze longer than the tenant allows', () => {
    const decision = decideFreeze({ startsOn: plainDate(2026, 9, 1), months: 4 }, [], rules, today);
    expect(decision).toMatchObject({ ok: false, reason: 'too_long', limitMonths: 3 });
  });

  it('rejects a freeze that overlaps an existing one', () => {
    const existing = [{ startsOn: plainDate(2026, 9, 15), endsOn: plainDate(2026, 10, 14) }];
    const decision = decideFreeze({ startsOn: plainDate(2026, 9, 1), months: 1 }, existing, rules, today);
    expect(decision).toMatchObject({ ok: false, reason: 'overlaps_existing' });
  });

  it('allows a freeze that starts the day the previous one ends', () => {
    const existing = [{ startsOn: plainDate(2026, 8, 1), endsOn: plainDate(2026, 8, 31) }];
    const decision = decideFreeze({ startsOn: plainDate(2026, 9, 1), months: 1 }, existing, rules, today);
    expect(decision.ok).toBe(true);
  });

  it('rejects a freeze that would break the annual limit', () => {
    const existing = [
      { startsOn: plainDate(2026, 1, 1), endsOn: plainDate(2026, 3, 31) },
      { startsOn: plainDate(2026, 5, 1), endsOn: plainDate(2026, 7, 31) },
    ];
    const decision = decideFreeze({ startsOn: plainDate(2026, 9, 1), months: 2 }, existing, rules, today);
    expect(decision).toMatchObject({ ok: false, reason: 'annual_limit' });
  });
});

describe('freezeRefusalText', () => {
  const rules = { maxFreezeMonths: 3, maxFreezeMonthsPerYear: 6 };
  const today = plainDate(2026, 8, 26);
  const refusal = (startsOn: ReturnType<typeof plainDate>, months: number, existing = [] as { startsOn: ReturnType<typeof plainDate>; endsOn: ReturnType<typeof plainDate> }[]) => {
    const decision = decideFreeze({ startsOn, months }, existing, rules, today);
    if (decision.ok) throw new Error('expected a refusal');
    return freezeRefusalText(decision);
  };

  it('says a backdated freeze cannot start in the past', () => {
    expect(refusal(plainDate(2026, 8, 1), 1)).toBe('A freeze cannot start in the past.');
  });

  it('says a freeze over the single-freeze limit is longer than the operator allows', () => {
    expect(refusal(plainDate(2026, 9, 1), 4)).toBe('That is longer than this operator allows.');
  });

  it('says an overlapping freeze is already covered', () => {
    const existing = [{ startsOn: plainDate(2026, 9, 15), endsOn: plainDate(2026, 10, 14) }];
    expect(refusal(plainDate(2026, 9, 1), 1, existing)).toBe(
      'The member already has a freeze covering those dates.',
    );
  });

  it('says a freeze over the yearly allowance would break the annual limit', () => {
    const existing = [
      { startsOn: plainDate(2026, 2, 1), endsOn: plainDate(2026, 4, 30) },
      { startsOn: plainDate(2026, 5, 1), endsOn: plainDate(2026, 6, 30) },
    ];
    expect(refusal(plainDate(2026, 9, 1), 2, existing)).toBe(
      'That would break the annual freeze limit.',
    );
  });
});

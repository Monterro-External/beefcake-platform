/**
 * Registering a new member: the rules the registration page's action and the
 * Register a new member intent card share (Spec BCPLA-85, AC9).
 */

import { describe, expect, it } from 'vitest';
import type { PlainDate } from '@/domain/dates';
import {
  REGISTRATION_REFUSAL_TEXTS,
  firstCharge,
  normaliseRegistration,
  previewRegistration,
  registrationConsequence,
  registrationDetailsRefusal,
} from '@/domain/registration';

const ALLA_GYM = { id: 'pln_alla', name: 'Alla Gym', priceMinor: 54_900, currency: 'SEK' } as const;
const SOLNA = { id: 'sit_solna', name: 'Solna' } as const;

function preview(over: { name?: string; email?: string; site?: typeof SOLNA | null; plan?: typeof ALLA_GYM | null; today?: string }) {
  return previewRegistration(
    { name: over.name ?? 'Erik Holm', email: over.email ?? 'erik.holm@example.se' },
    {
      site: over.site === undefined ? SOLNA : over.site,
      plan: over.plan === undefined ? ALLA_GYM : over.plan,
      today: (over.today ?? '2026-08-26') as PlainDate,
    },
  );
}

describe('the first charge of a registration', () => {
  it('is the plan’s price for the days left of the month, today included', () => {
    // 26 to 31 August is 6 of 31 days: 549.00 * 6 / 31 = 106.258..., half up.
    const charge = firstCharge(ALLA_GYM, '2026-08-26' as PlainDate);
    expect(charge.net).toEqual({ minor: 10_626, currency: 'SEK' });
    expect(charge.remainingDays).toBe(6);
  });

  it('is the whole price on the first of the month and one day’s share on the last', () => {
    expect(firstCharge(ALLA_GYM, '2026-09-01' as PlainDate).net.minor).toBe(54_900);
    // 30 September: 1 of 30 days.
    expect(firstCharge(ALLA_GYM, '2026-09-30' as PlainDate).net.minor).toBe(1_830);
  });

  it('counts 29 days in a leap year’s February', () => {
    // 29 February 2028: 1 of 29 days, 549.00 / 29 = 18.931...
    const leap = firstCharge(ALLA_GYM, '2028-02-29' as PlainDate);
    expect(leap).toMatchObject({ remainingDays: 1, periodDays: 29 });
    expect(leap.net.minor).toBe(1_893);
    // 28 February 2027: 1 of 28 days.
    expect(firstCharge(ALLA_GYM, '2027-02-28' as PlainDate).net.minor).toBe(1_961);
  });
});

describe('the registration preview', () => {
  it('gives the plan, the site, today as the start and the first charge', () => {
    expect(preview({})).toEqual({
      ok: true,
      name: 'Erik Holm',
      email: 'erik.holm@example.se',
      siteName: 'Solna',
      planName: 'Alla Gym',
      startsOn: '2026-08-26',
      firstCharge: { minor: 10_626, currency: 'SEK' },
      remainingDays: 6,
    });
  });

  it('trims the name and lower-cases the email, as the registration page’s action saves them', () => {
    expect(normaliseRegistration({ name: '  Erik Holm ', email: ' Erik.Holm@Example.SE ' })).toEqual({
      name: 'Erik Holm',
      email: 'erik.holm@example.se',
    });
    expect(preview({ name: ' Erik Holm ', email: 'Erik.Holm@Example.se' })).toMatchObject({
      name: 'Erik Holm',
      email: 'erik.holm@example.se',
    });
  });

  it('refuses a name under 2 characters, an address that is no email, a missing site and a missing plan', () => {
    expect(preview({ name: ' E ' })).toEqual({ ok: false, reason: 'name_required' });
    expect(preview({ email: 'erik.holm' })).toEqual({ ok: false, reason: 'email_invalid' });
    expect(preview({ email: 'erik holm@example.se' })).toEqual({ ok: false, reason: 'email_invalid' });
    expect(preview({ site: null })).toEqual({ ok: false, reason: 'no_site' });
    expect(preview({ plan: null })).toEqual({ ok: false, reason: 'no_plan' });
  });

  it('refuses in the order the registration page does: the name before the email', () => {
    expect(registrationDetailsRefusal({ name: 'E', email: 'nope' })).toBe('name_required');
    expect(registrationDetailsRefusal({ name: 'Erik', email: 'nope' })).toBe('email_invalid');
    expect(registrationDetailsRefusal({ name: 'Erik', email: 'erik@example.se' })).toBeNull();
  });

  it('says each refusal in the registration page’s words', () => {
    expect(REGISTRATION_REFUSAL_TEXTS).toEqual({
      name_required: 'A name is required.',
      email_invalid: 'That does not look like an email address.',
      no_site: 'No such site.',
      no_plan: 'No such plan.',
      email_in_use: 'Somebody at this gym already uses that email address.',
    });
  });

  it('states the consequence as one sentence about joining and one about the first charge', () => {
    const ok = preview({});
    if (!ok.ok) throw new Error('expected a preview');
    const sentence = (p: typeof ok) =>
      registrationConsequence(
        p,
        (day) => `<${day}>`,
        (charge) => `${charge.minor / 100} ${charge.currency}`,
      );
    expect(sentence(ok)).toBe(
      'Erik Holm joins Solna on Alla Gym from <2026-08-26>. Take 106.26 SEK now for the 6 remaining days of this period.',
    );
    const lastDay = preview({ today: '2026-09-30' });
    if (!lastDay.ok) throw new Error('expected a preview');
    expect(sentence(lastDay)).toContain('Take 18.3 SEK now for the 1 remaining day of this period.');
  });
});

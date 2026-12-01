/**
 * Registering a new member at the front desk: what is refused, in which words,
 * and what the member pays first.
 *
 * The registration page's action and the Register a new member intent card both
 * decide from here, so the card says before Confirm what the action will do and
 * refuses in the same words.
 *
 * Pure: the site, the plan and today are passed in.
 */

import { type PlainDate, firstDayOfMonth, lastDayOfMonth } from './dates';
import type { Money } from './money';
import { type PlanSnapshot, type ProrationResult, prorateFirstPeriod } from './proration';

export const REGISTRATION_REFUSALS = ['name_required', 'email_invalid', 'no_site', 'no_plan', 'email_in_use'] as const;
export type RegistrationRefusal = (typeof REGISTRATION_REFUSALS)[number];

/**
 * What staff read when a registration is refused. One text per reason, here and
 * nowhere else, so the registration page and the intent card say the same words.
 */
export const REGISTRATION_REFUSAL_TEXTS: Record<RegistrationRefusal, string> = {
  name_required: 'A name is required.',
  email_invalid: 'That does not look like an email address.',
  no_site: 'No such site.',
  no_plan: 'No such plan.',
  email_in_use: 'Somebody at this gym already uses that email address.',
};

export function registrationRefusalText(reason: RegistrationRefusal): string {
  return REGISTRATION_REFUSAL_TEXTS[reason];
}

const MIN_NAME_LENGTH = 2;
const EMAIL_SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export interface RegistrationDetails {
  readonly name: string;
  readonly email: string;
}

/** The name and email as they are saved: the name trimmed, the email trimmed and lower-cased. */
export function normaliseRegistration(details: RegistrationDetails): RegistrationDetails {
  return { name: details.name.trim(), email: details.email.trim().toLowerCase() };
}

/** Why these details cannot be registered whatever the site and plan, or null. The name is judged first. */
export function registrationDetailsRefusal(details: RegistrationDetails): 'name_required' | 'email_invalid' | null {
  const { name, email } = normaliseRegistration(details);
  if (name.length < MIN_NAME_LENGTH) return 'name_required';
  if (!EMAIL_SHAPE.test(email)) return 'email_invalid';
  return null;
}

/**
 * What a member who joins today pays first: the plan's price for the days left
 * of the calendar month, today included.
 */
export function firstCharge(plan: PlanSnapshot, today: PlainDate): ProrationResult {
  return prorateFirstPeriod({
    period: { from: firstDayOfMonth(today), to: lastDayOfMonth(today) },
    startsOn: today,
    plan,
  });
}

/** What the tenant has for a registration: the chosen site and plan, when they exist, and today. */
export interface RegistrationFacts {
  readonly site: { readonly name: string } | null;
  readonly plan: PlanSnapshot | null;
  readonly today: PlainDate;
}

export type RegistrationPreview =
  | {
      readonly ok: true;
      readonly name: string;
      readonly email: string;
      readonly siteName: string;
      readonly planName: string;
      /** The subscription starts the day the member is registered. */
      readonly startsOn: PlainDate;
      readonly firstCharge: Money;
      readonly remainingDays: number;
    }
  | { readonly ok: false; readonly reason: Exclude<RegistrationRefusal, 'email_in_use'> };

/**
 * What registering would do, without doing it. Whether somebody already uses
 * the email is not judged here: that is found when the member is saved, and the
 * action refuses it then.
 */
export function previewRegistration(details: RegistrationDetails, facts: RegistrationFacts): RegistrationPreview {
  const refusal = registrationDetailsRefusal(details);
  if (refusal !== null) return { ok: false, reason: refusal };
  if (facts.site === null) return { ok: false, reason: 'no_site' };
  if (facts.plan === null) return { ok: false, reason: 'no_plan' };
  const charge = firstCharge(facts.plan, facts.today);
  return {
    ok: true,
    ...normaliseRegistration(details),
    siteName: facts.site.name,
    planName: facts.plan.name,
    startsOn: facts.today,
    firstCharge: charge.net,
    remainingDays: charge.remainingDays,
  };
}

/**
 * The consequence of a registration, as the sentences an intent card shows
 * before Confirm. The formatters are the caller's, so the date and the amount
 * read in the tenant's locale.
 */
export function registrationConsequence(
  preview: Extract<RegistrationPreview, { ok: true }>,
  formatDate: (day: PlainDate) => string,
  formatAmount: (amount: Money) => string,
): string {
  const days = preview.remainingDays === 1 ? '1 remaining day' : `${preview.remainingDays} remaining days`;
  return (
    `${preview.name} joins ${preview.siteName} on ${preview.planName} from ${formatDate(preview.startsOn)}. ` +
    `Take ${formatAmount(preview.firstCharge)} now for the ${days} of this period.`
  );
}

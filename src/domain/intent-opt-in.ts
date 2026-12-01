/**
 * Switching the intent box on.
 *
 * What staff type in the intent box leaves for two model vendors, so a tenant
 * gets the box only when its owner has accepted both as sub-processors, and a
 * staff user sends nothing before they have acknowledged a first-use notice
 * naming them. The owner's switch is not offered to key accounts: they get the
 * intent box last, through their CSM.
 *
 * See docs/domain-glossary.md, "Intent box".
 */

import { FEATURE_FLAGS, type FeatureFlag } from './tenant-settings';

export interface SubProcessor {
  readonly name: string;
  /** Where the vendor processes what staff type. */
  readonly country: string;
  /** The country as it reads in a sentence: "in the United States", "in Sweden". */
  readonly located: string;
}

/** The decision model's vendor and the generative model's vendor (ADR-0010). */
export const INTENT_SUB_PROCESSORS = [
  { name: 'TypeSafe', country: 'United States', located: 'in the United States' },
  { name: 'Grunden', country: 'Sweden', located: 'in Sweden' },
] as const satisfies readonly SubProcessor[];

/** Both vendors with where each processes, for a sentence: "TypeSafe in the United States and Grunden in Sweden". */
export function subProcessorsWithCountries(): string {
  return INTENT_SUB_PROCESSORS.map((vendor) => `${vendor.name} ${vendor.located}`).join(' and ');
}

/** The intent card's notice when the typed text holds personal data (user story 33). */
export const PERSONAL_DATA_NOTICE = `The text you typed contains personal data and goes to ${INTENT_SUB_PROCESSORS.map(
  (vendor) => `${vendor.name} (${vendor.country})`,
).join(' and ')}.`;

export function subProcessorNames(): string[] {
  return INTENT_SUB_PROCESSORS.map((vendor) => vendor.name);
}

/**
 * Flags with a switch of their own. A plain "Turn on" would skip what the
 * switch asks for, so the generic flag lists and actions leave these out.
 */
const FLAGS_WITH_OWN_SWITCH: readonly FeatureFlag[] = ['intent_box'];

export function hasOwnSwitch(flag: string): boolean {
  return (FLAGS_WITH_OWN_SWITCH as readonly string[]).includes(flag);
}

/** The flags a generic flag list may turn on and off. */
export function flagsInGenericList(): FeatureFlag[] {
  return FEATURE_FLAGS.filter((flag) => !hasOwnSwitch(flag));
}

/** The segment whose owners are not offered the switch: key accounts get the box through their CSM. */
export const KEY_ACCOUNT_SEGMENT = 'key_account';

/** Whether Settings shows this user the intent box switch at all. */
export function offersIntentBoxSwitch(role: string | null, segment: string): boolean {
  return role === 'owner' && segment !== KEY_ACCOUNT_SEGMENT;
}

export interface IntentBoxSwitchRequest {
  readonly role: string | null;
  readonly segment: string;
  readonly enabled: boolean;
  /** The names of the sub-processors the owner was shown and accepted. */
  readonly accepted: readonly string[];
}

export type IntentBoxSwitchDecision =
  | { readonly ok: true; readonly acceptance: readonly SubProcessor[] | null }
  | { readonly ok: false; readonly reason: 'not_offered' | 'not_accepted' };

export const INTENT_BOX_SWITCH_REFUSALS = {
  not_offered: 'The intent box cannot be turned on or off from here.',
  not_accepted: `Accept ${subProcessorNames().join(' and ')} as sub-processors to turn the intent box on.`,
} as const satisfies Record<Extract<IntentBoxSwitchDecision, { ok: false }>['reason'], string>;

/**
 * Turning on needs exactly the sub-processors named today to be accepted: a
 * screen that showed an older list has not asked the right question. Turning
 * off needs nothing, and records no acceptance.
 */
export function decideIntentBoxSwitch(request: IntentBoxSwitchRequest): IntentBoxSwitchDecision {
  if (!offersIntentBoxSwitch(request.role, request.segment)) return { ok: false, reason: 'not_offered' };
  if (!request.enabled) return { ok: true, acceptance: null };
  const accepted = new Set(request.accepted);
  const names = subProcessorNames();
  if (accepted.size !== names.length || !names.every((name) => accepted.has(name))) {
    return { ok: false, reason: 'not_accepted' };
  }
  return { ok: true, acceptance: INTENT_SUB_PROCESSORS };
}

/** A staff user may ask the intent engine once they have acknowledged the first-use notice. */
export function hasAcknowledgedIntentNotice(acknowledgedAt: string | null | undefined): boolean {
  return typeof acknowledgedAt === 'string' && acknowledgedAt !== '';
}

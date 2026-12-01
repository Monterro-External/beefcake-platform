/**
 * The server half of the intent registry: per intent, what Confirm would do.
 *
 * Each entry reads what the intent's server action reads, through the same
 * repositories, and asks the domain's pure preview: the same rule functions the
 * action uses, so the intent card and the action agree. It returns the
 * consequence and the arguments the action is called with, or the refusal in
 * the action's own words. The action stays the authority and checks again.
 *
 * The other half, which action Confirm calls, is `confirm.ts`.
 */

import * as membersRepo from '@/db/repositories/members';
import type { TenantScope } from '@/db/repositories/scope';
import * as subscriptionsRepo from '@/db/repositories/subscriptions';
import { type PlainDate, isPlainDate } from '@/domain/dates';
import { freezeConsequence, freezeRefusalText, previewFreeze } from '@/domain/freezes';
import type { ConfirmArguments, IntentId } from '@/domain/intents';
import type { TenantSettings } from '@/domain/tenant-settings';
import { type Locale, date as formatDate } from '@/lib/format';

export interface PreviewContext {
  readonly scope: TenantScope;
  readonly settings: TenantSettings;
  /** Today where the tenant is, the same day the server actions use. */
  readonly today: PlainDate;
  readonly locale: Locale;
}

export type IntentPreview =
  | { readonly ok: true; readonly consequence: string; readonly confirm: ConfirmArguments }
  | { readonly ok: false; readonly refusal: string };

/** Called once every required field is filled, with the values by field id. */
export type PreviewFunction = (context: PreviewContext, values: Readonly<Record<string, string>>) => IntentPreview;

function previewFreezeSubscription(context: PreviewContext, values: Readonly<Record<string, string>>): IntentPreview {
  const { scope, settings, today, locale } = context;
  const member = membersRepo.getMember(scope, values.member ?? '');
  if (member === null) return { ok: false, refusal: 'No such member.' };
  const subscription = subscriptionsRepo.currentSubscription(scope, member.id);
  if (subscription === null) return { ok: false, refusal: `${member.name} has no subscription to freeze.` };

  const startsOn = values.startsOn ?? '';
  const months = Number(values.months);
  if (!isPlainDate(startsOn) || !Number.isInteger(months) || months < 1) {
    return { ok: false, refusal: 'A freeze needs a start date and a whole number of months.' };
  }

  const preview = previewFreeze(
    { startsOn, months },
    {
      existing: subscriptionsRepo
        .listFreezes(scope, subscription.id)
        .map((freeze) => ({ startsOn: freeze.startsOn as PlainDate, endsOn: freeze.endsOn as PlainDate })),
      bindingUntil: (subscription.bindingUntil as PlainDate | null) ?? null,
      rules: {
        maxFreezeMonths: settings.maxFreezeMonths,
        maxFreezeMonthsPerYear: settings.maxFreezeMonthsPerYear,
      },
      today,
    },
  );
  if (!preview.ok) return { ok: false, refusal: freezeRefusalText(preview) };

  return {
    ok: true,
    consequence: freezeConsequence(member.name, preview, (day) => formatDate(day, locale)),
    confirm: { subscriptionId: subscription.id, startsOn, months, reason: values.reason ?? 'other' },
  };
}

export const INTENT_PREVIEWS: Readonly<Record<IntentId, PreviewFunction>> = {
  'freeze-subscription': previewFreezeSubscription,
};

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
import * as tenantsRepo from '@/db/repositories/tenants';
import { type PlainDate, isPlainDate } from '@/domain/dates';
import { freezeConsequence, freezeRefusalText, previewFreeze } from '@/domain/freezes';
import { type CardComparison, type ConfirmArguments, type IntentId, isOn } from '@/domain/intents';
import { previewRegistration, registrationConsequence, registrationRefusalText } from '@/domain/registration';
import { previewSettingChange, settingChangeConsequence, settingChangeRefusalText } from '@/domain/setting-change';
import type { TenantSettings } from '@/domain/tenant-settings';
import { type Locale, amountOf, date as formatDate, integer } from '@/lib/format';

export interface PreviewContext {
  readonly scope: TenantScope;
  readonly settings: TenantSettings;
  /** Today where the tenant is, the same day the server actions use. */
  readonly today: PlainDate;
  readonly locale: Locale;
  readonly tenantName: string;
}

export type IntentPreview =
  | {
      readonly ok: true;
      readonly consequence: string;
      readonly confirm: ConfirmArguments;
      /** A change intent's old value and new one. */
      readonly comparison?: CardComparison;
    }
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

function previewChangeSetting(context: PreviewContext, values: Readonly<Record<string, string>>): IntentPreview {
  const { scope, settings, locale, tenantName } = context;
  const preview = previewSettingChange(
    { key: values.setting ?? '', value: Number(values.value) },
    // The existing member count, as the Members list counts its Active filter.
    { settings, activeMembers: membersRepo.countMembers(scope, { status: 'active' }), tenantName },
  );
  if (!preview.ok) return { ok: false, refusal: settingChangeRefusalText(preview) };

  return {
    ok: true,
    consequence: settingChangeConsequence(preview, (count) => integer(count, locale)),
    comparison: { label: preview.label, from: preview.fromLabel, to: preview.toLabel },
    confirm: { key: preview.key, value: preview.to },
  };
}

function previewRegisterMember(context: PreviewContext, values: Readonly<Record<string, string>>): IntentPreview {
  const { scope, today, locale } = context;
  const site = tenantsRepo.getSite(scope, values.site ?? '');
  const plan = subscriptionsRepo.getPlan(scope, values.plan ?? '');
  const preview = previewRegistration(
    { name: values.name ?? '', email: values.email ?? '' },
    {
      site,
      // The same snapshot the registration action prorates from.
      plan: plan === null ? null : { id: plan.id, name: plan.name, priceMinor: plan.priceMinor, currency: plan.currency },
      today,
    },
  );
  if (!preview.ok || site === null || plan === null) {
    return { ok: false, refusal: registrationRefusalText(preview.ok ? 'no_site' : preview.reason) };
  }

  return {
    ok: true,
    consequence: registrationConsequence(
      preview,
      (day) => formatDate(day, locale),
      (charge) => amountOf(charge, locale),
    ),
    confirm: {
      name: preview.name,
      email: preview.email,
      phone: values.phone ?? '',
      birthYear: Number(values.birthYear),
      siteId: site.id,
      planId: plan.id,
      issueCard: isOn(values.issueCard),
    },
  };
}

export const INTENT_PREVIEWS: Readonly<Record<IntentId, PreviewFunction>> = {
  'freeze-subscription': previewFreezeSubscription,
  'change-setting': previewChangeSetting,
  'register-member': previewRegisterMember,
};

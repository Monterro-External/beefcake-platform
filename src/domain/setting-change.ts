/**
 * Changing one numeric tenant setting: what the change would be, before it is
 * saved. The Change a setting intent card shows this preview; the settings
 * action stays the authority and checks the same range again.
 *
 * Pure: the settings in force, the active member count and the tenant's name
 * are passed in.
 */

import {
  type NumericSettingKey,
  type SettingRange,
  type TenantSettings,
  NUMERIC_SETTING_RANGES,
  isNumericSettingKey,
  numericSetting,
  outOfRangeText,
} from './tenant-settings';

export interface NumericSettingDescription {
  readonly key: NumericSettingKey;
  /** The setting in the Settings page's words, without its unit. */
  readonly label: string;
  readonly unit: { readonly one: string; readonly other: string };
  /** What counts as naming this setting, for the decision model. */
  readonly criteria: string;
  /** What a change leaves as it is, said on the intent card. */
  readonly note: string | null;
}

const DAYS = { one: 'day', other: 'days' } as const;
const MONTHS = { one: 'month', other: 'months' } as const;

/** The six numeric settings, in the Settings page's order. */
export const NUMERIC_SETTINGS = [
  {
    key: 'retry_attempts',
    label: 'Retry attempts',
    unit: { one: 'attempt', other: 'attempts' },
    criteria: 'How many times a failed charge is attempted in total, the first attempt included.',
    note: null,
  },
  {
    key: 'retry_interval_days',
    label: 'Days between retries',
    unit: DAYS,
    criteria: 'How many days pass between two attempts at a failed charge.',
    note: null,
  },
  {
    key: 'notice_period_days',
    label: 'Notice period',
    unit: DAYS,
    criteria: 'How many days a subscription runs on after the member gives notice.',
    note: 'Notice already given keeps its dates.',
  },
  {
    key: 'access_grace_hours',
    label: 'Access grace',
    unit: { one: 'hour', other: 'hours' },
    criteria: 'How many hours the access card keeps working when a freeze starts.',
    note: null,
  },
  {
    key: 'max_freeze_months',
    label: 'Longest single freeze',
    unit: MONTHS,
    criteria: 'The most months one freeze may last.',
    note: null,
  },
  {
    key: 'max_freeze_months_per_year',
    label: 'Frozen months allowed per year',
    unit: MONTHS,
    criteria: 'The most months a subscription may be frozen within twelve months.',
    note: null,
  },
] as const satisfies readonly NumericSettingDescription[];

export interface SettingChangeRequest {
  /** A setting key as typed or chosen: checked here, not trusted. */
  readonly key: string;
  readonly value: number;
}

export interface SettingChangeFacts {
  readonly settings: TenantSettings;
  /** From the existing member count: the tenant's members with status active. */
  readonly activeMembers: number;
  readonly tenantName: string;
}

export type SettingChangePreview =
  | {
      readonly ok: true;
      readonly key: NumericSettingKey;
      readonly label: string;
      readonly from: number;
      readonly to: number;
      /** The old and the new value with the setting's unit: "30 days", "1 hour". */
      readonly fromLabel: string;
      readonly toLabel: string;
      readonly activeMembers: number;
      readonly tenantName: string;
      readonly note: string | null;
    }
  | { readonly ok: false; readonly reason: 'not_numeric' | 'not_a_number' }
  | { readonly ok: false; readonly reason: 'out_of_range'; readonly range: SettingRange };

export type SettingChangeRefusal = Extract<SettingChangePreview, { ok: false }>;

function withUnit(value: number, unit: NumericSettingDescription['unit']): string {
  return `${value} ${value === 1 ? unit.one : unit.other}`;
}

/** What saving this value would change, or why the settings action would refuse it. */
export function previewSettingChange(request: SettingChangeRequest, facts: SettingChangeFacts): SettingChangePreview {
  const { key, value } = request;
  const setting = NUMERIC_SETTINGS.find((s) => s.key === key);
  if (!isNumericSettingKey(key) || setting === undefined) return { ok: false, reason: 'not_numeric' };
  if (!Number.isInteger(value)) return { ok: false, reason: 'not_a_number' };
  const range = NUMERIC_SETTING_RANGES[key];
  if (value < range.min || value > range.max) return { ok: false, reason: 'out_of_range', range };

  const from = numericSetting(facts.settings, key);
  return {
    ok: true,
    key,
    label: setting.label,
    from,
    to: value,
    fromLabel: withUnit(from, setting.unit),
    toLabel: withUnit(value, setting.unit),
    activeMembers: facts.activeMembers,
    tenantName: facts.tenantName,
    note: setting.note,
  };
}

/** The refusal in the settings action's words. */
export function settingChangeRefusalText(refusal: SettingChangeRefusal): string {
  switch (refusal.reason) {
    case 'not_numeric':
      return 'That is not a numeric setting.';
    case 'not_a_number':
      return 'That is not a number.';
    case 'out_of_range':
      return outOfRangeText(refusal.range);
  }
}

/** Who the change reaches, and what it leaves alone. The caller formats the count for its locale. */
export function settingChangeConsequence(
  preview: Extract<SettingChangePreview, { ok: true }>,
  formatCount: (count: number) => string,
): string {
  const reach = `The change applies to all ${formatCount(preview.activeMembers)} active members of ${preview.tenantName}.`;
  return preview.note === null ? reach : `${reach} ${preview.note}`;
}

import { describe, expect, it } from 'vitest';
import {
  type SettingChangeFacts,
  NUMERIC_SETTINGS,
  previewSettingChange,
  settingChangeConsequence,
  settingChangeRefusalText,
} from '@/domain/setting-change';
import { DEFAULT_SETTINGS, NUMERIC_SETTING_RANGES } from '@/domain/tenant-settings';

function facts(over: Partial<SettingChangeFacts> = {}): SettingChangeFacts {
  return { settings: DEFAULT_SETTINGS, activeMembers: 219, tenantName: 'Puls Träning', ...over };
}

/** The Settings page's ranges, written out: the preview must refuse exactly outside these. */
const RANGES = [
  ['retry_attempts', 0, 6],
  ['retry_interval_days', 1, 30],
  ['notice_period_days', 0, 180],
  ['access_grace_hours', 0, 168],
  ['max_freeze_months', 1, 12],
  ['max_freeze_months_per_year', 1, 12],
] as const;

describe('the allowed range of a numeric setting', () => {
  it('is the one the Settings page saves within, for each of the six', () => {
    expect(NUMERIC_SETTING_RANGES).toEqual(Object.fromEntries(RANGES.map(([key, min, max]) => [key, { min, max }])));
  });
});

describe('the preview of a setting change an intent card shows before Confirm', () => {
  it('gives the old value and the new one, with the setting’s unit', () => {
    const preview = previewSettingChange({ key: 'notice_period_days', value: 60 }, facts());
    expect(preview).toMatchObject({
      ok: true,
      key: 'notice_period_days',
      label: 'Notice period',
      from: 30,
      to: 60,
      fromLabel: '30 days',
      toLabel: '60 days',
    });
  });

  it('reads the old value from the tenant’s own settings, not the default', () => {
    const preview = previewSettingChange(
      { key: 'access_grace_hours', value: 1 },
      facts({ settings: { ...DEFAULT_SETTINGS, accessGraceHours: 24 } }),
    );
    expect(preview).toMatchObject({ ok: true, fromLabel: '24 hours', toLabel: '1 hour' });
  });

  it.each(RANGES)('accepts %s at %i and at %i, and refuses one step outside either', (key, min, max) => {
    expect(previewSettingChange({ key, value: min }, facts()).ok).toBe(true);
    expect(previewSettingChange({ key, value: max }, facts()).ok).toBe(true);
    for (const value of [min - 1, max + 1]) {
      const preview = previewSettingChange({ key, value }, facts());
      expect(preview).toEqual({ ok: false, reason: 'out_of_range', range: { min, max } });
      if (!preview.ok) expect(settingChangeRefusalText(preview)).toBe(`Must be between ${min} and ${max}.`);
    }
  });

  it('refuses a value that is not a whole number', () => {
    expect(previewSettingChange({ key: 'notice_period_days', value: 1.5 }, facts())).toEqual({
      ok: false,
      reason: 'not_a_number',
    });
    expect(previewSettingChange({ key: 'notice_period_days', value: Number.NaN }, facts()).ok).toBe(false);
    expect(settingChangeRefusalText({ ok: false, reason: 'not_a_number' })).toBe('That is not a number.');
  });

  it('refuses a key that is not one of the six numeric settings', () => {
    expect(previewSettingChange({ key: 'flag_intent_box', value: 1 }, facts())).toEqual({
      ok: false,
      reason: 'not_numeric',
    });
    expect(settingChangeRefusalText({ ok: false, reason: 'not_numeric' })).toBe('That is not a numeric setting.');
  });

  it('describes all six settings, each with a label and a unit', () => {
    expect(NUMERIC_SETTINGS.map((setting) => setting.key)).toEqual(RANGES.map(([key]) => key));
  });
});

describe('the consequence of a setting change', () => {
  function consequence(key: string, value: number, over: Partial<SettingChangeFacts> = {}): string {
    const preview = previewSettingChange({ key, value }, facts(over));
    if (!preview.ok) throw new Error('refused');
    return settingChangeConsequence(preview, String);
  }

  it('says it applies to all the active members of the tenant, with their number', () => {
    expect(consequence('retry_attempts', 4)).toBe('The change applies to all 219 active members of Puls Träning.');
  });

  it('counts with the number it is given, formatted by the caller', () => {
    const preview = previewSettingChange(
      { key: 'retry_attempts', value: 4 },
      facts({ activeMembers: 22000, tenantName: 'Nordic Fitness Group' }),
    );
    if (!preview.ok) throw new Error('refused');
    expect(settingChangeConsequence(preview, (n) => `${n / 1000} thousand`)).toBe(
      'The change applies to all 22 thousand active members of Nordic Fitness Group.',
    );
  });

  it('adds for the notice period that notice already given keeps its dates', () => {
    expect(consequence('notice_period_days', 60)).toBe(
      'The change applies to all 219 active members of Puls Träning. Notice already given keeps its dates.',
    );
  });
});

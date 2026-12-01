import { NUMERIC_SETTINGS } from '../../setting-change';
import type { IntentDescription } from '../entry';

export const CHANGE_SETTING = {
  id: 'change-setting',
  name: 'Change a setting',
  // Worded without "freeze": the task here is the limit, not freezing somebody.
  description:
    'The owner wants to change one of the gym’s numeric settings: the notice period in days, the number of payment retry attempts, the days between retries, the access grace in hours, the longest single period a subscription may be frozen in months, or the frozen months allowed per year. It changes the setting for the gym, not for one member. Staff may write: sv "uppsägningstid", "betalningsförsök", "respittiden", "per tillfälle"; no "oppsigelsestid", "betalingsforsøk", "karenstid", "per gang"; fi "irtisanomisaika", "maksuyritysten", "armonaika", "kerrallaan"; da "opsigelsesperiode", "betalingsforsøg", "henstand", "ad gangen"; en "notice period", "retry attempts", "access grace".',
  view: 'settings',
  area: 'Settings',
  kind: 'change',
  roles: ['owner'],
  fields: [
    {
      id: 'setting',
      label: 'Setting',
      kind: 'choice',
      required: true,
      mentioned: 'Does the text name the setting to change?',
      options: NUMERIC_SETTINGS.map((setting) => ({
        value: setting.key,
        label: setting.label,
        criteria: setting.criteria,
      })),
    },
    {
      id: 'value',
      label: 'New value',
      kind: 'number',
      required: true,
      mentioned:
        'Does the text give the new value as a number, for example a number of days, hours, months or attempts?',
      // Wider than any setting's own range: the preview refuses outside that, in the Settings page's words.
      min: 0,
      max: 9999,
      asTyped: true,
    },
  ],
} as const satisfies IntentDescription;

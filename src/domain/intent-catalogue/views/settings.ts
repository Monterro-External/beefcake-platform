import type { ViewEntry } from '../entry';

export const SETTINGS_VIEW = {
  id: 'settings',
  name: 'Settings',
  description:
    'The gym’s settings: payments and memberships, feature flags, the intent box, sites, plans, staff and integrations. Staff may write: "öppna inställningarna", "åpne innstillingene", "avaa asetukset", "åbn indstillingerne", "open settings", "go to settings".',
  path: '/app/settings',
  area: 'Settings',
  permission: 'settings.read',
} as const satisfies ViewEntry;

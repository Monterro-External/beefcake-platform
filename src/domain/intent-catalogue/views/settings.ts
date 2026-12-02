import type { ViewEntry } from '../entry';

export const SETTINGS_VIEW = {
  id: 'settings',
  name: 'Settings',
  description:
    'The gym’s settings: payments and memberships, feature flags, the intent box, sites, plans, staff and integrations. They hold what the gym has set up, not one member’s data. Staff may write: sv "inställningarna", "inställningar"; no "innstillingene", "innstillinger"; fi "asetukset", "asetuksiin"; da "indstillingerne", "indstillinger"; en "settings".',
  path: '/app/settings',
  area: 'Settings',
  permission: 'settings.read',
} as const satisfies ViewEntry;

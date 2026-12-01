import type { ViewEntry } from '../entry';

export const REPORTS_VIEW = {
  id: 'reports',
  name: 'Reports',
  description:
    'Reports on the gym: cancellations and churn after a failed payment, by week, and the health score.',
  path: '/app/reports',
  area: 'Reports',
  permission: 'reports.read',
} as const satisfies ViewEntry;

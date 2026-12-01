import type { ViewEntry } from '../entry';

export const REPORTS_VIEW = {
  id: 'reports',
  name: 'Reports',
  description:
    'Reports on the gym: cancellations and churn after a failed payment, by week, and the health score. Staff may write: "öppna churnrapporten", "åpne churn-rapporten", "avaa churn-raportti", "åbn churn-rapporten", "open the churn report", "show the reports".',
  path: '/app/reports',
  area: 'Reports',
  permission: 'reports.read',
} as const satisfies ViewEntry;

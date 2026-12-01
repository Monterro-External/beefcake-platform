import type { ViewEntry } from '../entry';

export const REPORTS_VIEW = {
  id: 'reports',
  name: 'Reports',
  description:
    'Reports on the gym: cancellations and churn after a failed payment, by week, and the health score. Reading them changes nothing. Staff may write: sv "rapporterna", "churnrapporten"; no "rapportene", "churn-rapporten"; fi "raportit", "churn-raportti"; da "rapporterne", "churn-rapporten"; en "reports", "churn report".',
  path: '/app/reports',
  area: 'Reports',
  permission: 'reports.read',
} as const satisfies ViewEntry;

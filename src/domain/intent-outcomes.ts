import type { PlainDate } from '@/domain/dates';

/** One tenant's intent cards of one intent on one site-local day. Not yet implemented (BCPLA-105). */
export interface IntentOutcomeRow {
  readonly tenantId: string;
  readonly day: PlainDate;
  readonly intentId: string;
  readonly cards: number;
  readonly confirmed: number;
  readonly corrected: number;
  readonly dismissed: number;
  readonly confirmedShare: number;
  readonly correctedShare: number;
  readonly dismissedShare: number;
  readonly fieldsCorrected: number;
}

/**
 * The week's counts for the weekly note (BCPLA-107): each mistake label, the
 * missed asks per view and the outcomes, from the scores given in the last
 * `READING_WEEK_DAYS` days.
 */

import type { WeeklyReading } from '@/domain/intent-reading';
import type { ReadingLangfuse } from '@/integrations/langfuse/reading';

export type ReadingOutcome = { readonly ok: true; readonly reading: WeeklyReading } | { readonly ok: false; readonly message: string };

export async function readWeek(langfuse: ReadingLangfuse, now: Date): Promise<ReadingOutcome> {
  throw new Error(`not implemented: ${typeof langfuse} ${now.toISOString()}`);
}

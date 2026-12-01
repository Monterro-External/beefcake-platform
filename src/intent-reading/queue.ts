/**
 * Fills the week's annotation queue (BCPLA-107): the asks of the last
 * `READING_WEEK_DAYS` days in the order `readingSample()` gives, up to the
 * week's size. Running it again in the same week adds only what is missing.
 */

import type { QueuedAsk } from '@/domain/intent-reading';
import type { ReadingLangfuse } from '@/integrations/langfuse/reading';

export interface FillOptions {
  readonly now: Date;
  /** `READING_SAMPLE.firstWeek` in the pilot's first week, `READING_SAMPLE.weekly` after. */
  readonly size: number;
}

export type FillOutcome =
  | {
      readonly ok: true;
      readonly added: readonly QueuedAsk[];
      /** Asks of the week already in the queue. */
      readonly alreadyQueued: number;
      /** Asks of the week in all. */
      readonly asks: number;
    }
  | { readonly ok: false; readonly message: string };

export async function fillReadingQueue(langfuse: ReadingLangfuse, options: FillOptions): Promise<FillOutcome> {
  throw new Error(`not implemented: ${typeof langfuse} ${options.size}`);
}

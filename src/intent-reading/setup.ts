/**
 * Sets up the weekly reading in a Langfuse project (BCPLA-107): one boolean
 * score config per mistake label (`MISTAKE_LABELS`) and the annotation queue
 * `READING_QUEUE` scored with them. Safe to run again: what is there is left
 * as it is, and only what is missing is created.
 */

import { MISTAKE_LABELS, READING_QUEUE } from '@/domain/intent-reading';
import type { ReadingLangfuse } from '@/integrations/langfuse/reading';

export const READING_QUEUE_DESCRIPTION =
  'The weekly reading of intent box asks: reported first, then missed, then dismissed and corrected, then a random sample. See docs/runbooks/intent-box-weekly-reading.md.';

export type SetupOutcome =
  | {
      readonly ok: true;
      /** What was created, as `score config <name>` or `queue <name>`. */
      readonly created: readonly string[];
      /** What was already there and left alone. */
      readonly unchanged: readonly string[];
      /** What is there but not as the repo says, left for a person to fix in Langfuse. */
      readonly problems: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

export async function setUpReading(langfuse: ReadingLangfuse): Promise<SetupOutcome> {
  throw new Error(`not implemented: ${typeof langfuse} ${MISTAKE_LABELS.length} ${READING_QUEUE}`);
}

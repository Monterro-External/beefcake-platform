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
  const created: string[] = [];
  const unchanged: string[] = [];
  const problems: string[] = [];

  const listed = await langfuse.scoreConfigs();
  if (!listed.ok) return listed;
  const configIds: string[] = [];
  for (const label of MISTAKE_LABELS) {
    // Langfuse never deletes a score config, it archives it: an archived one is as good as missing.
    const kept = listed.value.find((config) => config.name === label.name && !config.isArchived);
    if (kept === undefined) {
      const made = await langfuse.createScoreConfig({ name: label.name, dataType: 'BOOLEAN', description: label.description });
      if (!made.ok) return made;
      created.push(`score config ${label.name}`);
      configIds.push(made.value.id);
      continue;
    }
    if (kept.dataType !== 'BOOLEAN') {
      problems.push(`score config ${label.name} is ${kept.dataType}, not BOOLEAN: archive it in Langfuse and run this again.`);
    }
    unchanged.push(`score config ${label.name}`);
    configIds.push(kept.id);
  }

  const queues = await langfuse.queues();
  if (!queues.ok) return queues;
  const queue = queues.value.find((kept) => kept.name === READING_QUEUE);
  if (queue === undefined) {
    const made = await langfuse.createQueue({ name: READING_QUEUE, description: READING_QUEUE_DESCRIPTION, scoreConfigIds: configIds });
    if (!made.ok) return made;
    created.push(`queue ${READING_QUEUE}`);
  } else {
    const missing = configIds.filter((id) => !queue.scoreConfigIds.includes(id));
    if (missing.length > 0) {
      problems.push(`queue ${READING_QUEUE} lacks ${missing.length} of the mistake labels: add them to the queue in Langfuse.`);
    }
    unchanged.push(`queue ${READING_QUEUE}`);
  }
  return { ok: true, created, unchanged, problems };
}

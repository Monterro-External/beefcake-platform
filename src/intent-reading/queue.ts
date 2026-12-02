/**
 * Fills the week's annotation queue (BCPLA-107): the asks of last week
 * (`readingWeek()`: the ISO week before, Monday to Sunday in Stockholm) in the
 * order `readingSample()` gives, up to the week's size. Running it again in the
 * same week covers the same days with the same seed, and adds only what is
 * missing.
 */

import { type IntentOutcome, INTENT_ASK_TRACE, OUTCOME_SCORE } from '@/domain/intent-log';
import { type QueuedAsk, type ReadableAsk, MISSED_SCORE, READING_QUEUE, readingSample, readingWeek } from '@/domain/intent-reading';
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

const OUTCOMES: readonly string[] = ['confirmed', 'corrected', 'dismissed', 'reported'] satisfies readonly IntentOutcome[];

export async function fillReadingQueue(langfuse: ReadingLangfuse, options: FillOptions): Promise<FillOutcome> {
  const queues = await langfuse.queues();
  if (!queues.ok) return queues;
  const queue = queues.value.find((kept) => kept.name === READING_QUEUE);
  if (queue === undefined) {
    return { ok: false, message: `Langfuse has no queue ${READING_QUEUE}: run npm run intent:reading -- setup first.` };
  }

  const week = readingWeek(options.now);
  const { from, to } = week;
  const inWeek = (at: string): boolean => Date.parse(at) >= from.getTime() && Date.parse(at) < to.getTime();
  const [traces, outcomes, missed, queued] = await Promise.all([
    langfuse.traces({ name: INTENT_ASK_TRACE, from }),
    langfuse.scores({ name: OUTCOME_SCORE, from }),
    langfuse.scores({ name: MISSED_SCORE, from }),
    langfuse.queueItems(queue.id),
  ]);
  if (!traces.ok) return traces;
  if (!outcomes.ok) return outcomes;
  if (!missed.ok) return missed;
  if (!queued.ok) return queued;

  const outcomeOf = new Map(
    outcomes.value.filter((score) => OUTCOMES.includes(score.value)).map((score) => [score.traceId, score.value as IntentOutcome]),
  );
  const missedIds = new Set(missed.value.map((score) => score.traceId));
  const asks: ReadableAsk[] = traces.value
    .filter((trace) => inWeek(trace.at))
    .map((trace) => ({ traceId: trace.id, at: trace.at, outcome: outcomeOf.get(trace.id) ?? null, missed: missedIds.has(trace.id) }));

  const inQueue = new Set(queued.value);
  const alreadyQueued = asks.filter((ask) => inQueue.has(ask.traceId)).length;
  const sample = readingSample(
    asks.filter((ask) => !inQueue.has(ask.traceId)),
    Math.max(0, options.size - alreadyQueued),
    week.firstDay,
  );

  const added: QueuedAsk[] = [];
  for (const ask of sample) {
    const sent = await langfuse.addQueueItem(queue.id, ask.traceId);
    if (!sent.ok) return { ok: false, message: `${sent.message} ${added.length} of ${sample.length} were added; run it again for the rest.` };
    added.push(ask);
  }
  return { ok: true, added, alreadyQueued, asks: asks.length };
}

/**
 * Fills the week's annotation queue (BCPLA-107): the asks of the last
 * `READING_WEEK_DAYS` days in the order `readingSample()` gives, up to the
 * week's size. Running it again in the same week adds only what is missing.
 */

import { type IntentOutcome, INTENT_ASK_TRACE, OUTCOME_SCORE } from '@/domain/intent-log';
import { type QueuedAsk, type ReadableAsk, MISSED_SCORE, READING_QUEUE, READING_WEEK_DAYS, readingSample } from '@/domain/intent-reading';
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

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The week a reading covers: the `READING_WEEK_DAYS` whole days before `now`'s,
 * in UTC, as Langfuse shows them. The pilot's tenants span several timezones;
 * a reading is a sample, so an ask an hour either side of midnight is no loss.
 */
export function readingWeek(now: Date): { readonly from: Date; readonly to: Date } {
  const midnight = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  return { from: new Date(midnight - READING_WEEK_DAYS * DAY_MS), to: new Date(midnight) };
}

export async function fillReadingQueue(langfuse: ReadingLangfuse, options: FillOptions): Promise<FillOutcome> {
  const queues = await langfuse.queues();
  if (!queues.ok) return queues;
  const queue = queues.value.find((kept) => kept.name === READING_QUEUE);
  if (queue === undefined) {
    return { ok: false, message: `Langfuse has no queue ${READING_QUEUE}: run npm run intent:reading -- setup first.` };
  }

  const { from, to } = readingWeek(options.now);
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
    to.toISOString().slice(0, 10),
  );

  const added: QueuedAsk[] = [];
  for (const ask of sample) {
    const sent = await langfuse.addQueueItem(queue.id, ask.traceId);
    if (!sent.ok) return { ok: false, message: `${sent.message} ${added.length} of ${sample.length} were added; run it again for the rest.` };
    added.push(ask);
  }
  return { ok: true, added, alreadyQueued, asks: asks.length };
}

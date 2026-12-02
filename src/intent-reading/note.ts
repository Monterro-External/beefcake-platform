/**
 * The week's counts for the weekly note (BCPLA-107): each mistake label, the
 * missed asks per view and the outcomes, on the asks of the reading week
 * (`readingWeek()`, the week the queue was filled with). A label counts
 * whenever it was given before the note runs, Friday's included.
 */

import { type IntentOutcome, INTENT_ASK_TRACE, OUTCOME_SCORE } from '@/domain/intent-log';
import {
  type MistakeLabelName,
  type WeeklyReading,
  MISSED_SCORE,
  MISTAKE_LABELS,
  isLabelled,
  readingWeek,
} from '@/domain/intent-reading';
import type { ListedScore, ReadingLangfuse } from '@/integrations/langfuse/reading';

export type ReadingOutcome = { readonly ok: true; readonly reading: WeeklyReading } | { readonly ok: false; readonly message: string };

const OUTCOMES: readonly IntentOutcome[] = ['confirmed', 'corrected', 'dismissed', 'reported'];

/** How many scores of each value: `{ classes: 2 }`. */
function countBy(scores: readonly ListedScore[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const score of scores) counts[score.value] = (counts[score.value] ?? 0) + 1;
  return counts;
}

export async function readWeek(langfuse: ReadingLangfuse, now: Date): Promise<ReadingOutcome> {
  const { from, to, firstDay, lastDay } = readingWeek(now);
  // The week's asks. A label is given days after its ask, up to the note itself, so scores are
  // counted by the ask they are on, not by when they were given.
  const traces = await langfuse.traces({ name: INTENT_ASK_TRACE, from });
  if (!traces.ok) return traces;
  const ofWeek = new Set(
    traces.value.filter((trace) => Date.parse(trace.at) >= from.getTime() && Date.parse(trace.at) < to.getTime()).map((trace) => trace.id),
  );
  const read = async (name: string): Promise<{ ok: true; scores: ListedScore[] } | { ok: false; message: string }> => {
    const listed = await langfuse.scores({ name, from });
    return listed.ok ? { ok: true, scores: listed.value.filter((score) => ofWeek.has(score.traceId)) } : listed;
  };

  const labels: Partial<Record<MistakeLabelName, number>> = {};
  for (const label of MISTAKE_LABELS) {
    const given = await read(label.name);
    if (!given.ok) return given;
    labels[label.name] = new Set(given.scores.filter((score) => isLabelled(score.value)).map((score) => score.traceId)).size;
  }
  const missed = await read(MISSED_SCORE);
  if (!missed.ok) return missed;
  const outcomes = await read(OUTCOME_SCORE);
  if (!outcomes.ok) return outcomes;
  const outcomeCounts = countBy(outcomes.scores);

  return {
    ok: true,
    reading: {
      from: firstDay,
      to: lastDay,
      labels,
      missedByView: countBy(missed.scores),
      outcomes: Object.fromEntries(OUTCOMES.filter((o) => outcomeCounts[o] !== undefined).map((o) => [o, outcomeCounts[o] ?? 0])),
    },
  };
}

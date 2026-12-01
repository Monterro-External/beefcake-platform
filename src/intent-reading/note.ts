/**
 * The week's counts for the weekly note (BCPLA-107): each mistake label, the
 * missed asks per view and the outcomes, from the scores given in the last
 * `READING_WEEK_DAYS` days.
 */

import { addDays, assertPlainDate } from '@/domain/dates';
import { type IntentOutcome, OUTCOME_SCORE } from '@/domain/intent-log';
import { type MistakeLabelName, type WeeklyReading, MISSED_SCORE, MISTAKE_LABELS, isLabelled } from '@/domain/intent-reading';
import type { ListedScore, ReadingLangfuse } from '@/integrations/langfuse/reading';
import { readingWeek } from './queue';

export type ReadingOutcome = { readonly ok: true; readonly reading: WeeklyReading } | { readonly ok: false; readonly message: string };

const OUTCOMES: readonly IntentOutcome[] = ['confirmed', 'corrected', 'dismissed', 'reported'];

/** How many scores of each value: `{ classes: 2 }`. */
function countBy(scores: readonly ListedScore[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const score of scores) counts[score.value] = (counts[score.value] ?? 0) + 1;
  return counts;
}

export async function readWeek(langfuse: ReadingLangfuse, now: Date): Promise<ReadingOutcome> {
  const { from, to } = readingWeek(now);
  const inWeek = (score: ListedScore): boolean => Date.parse(score.at) >= from.getTime() && Date.parse(score.at) < to.getTime();
  const read = async (name: string): Promise<{ ok: true; scores: ListedScore[] } | { ok: false; message: string }> => {
    const listed = await langfuse.scores({ name, from });
    return listed.ok ? { ok: true, scores: listed.value.filter(inWeek) } : listed;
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

  const toDay = assertPlainDate(to.toISOString().slice(0, 10));
  return {
    ok: true,
    reading: {
      from: from.toISOString().slice(0, 10),
      to: addDays(toDay, -1),
      labels,
      missedByView: countBy(missed.scores),
      outcomes: Object.fromEntries(OUTCOMES.filter((o) => outcomeCounts[o] !== undefined).map((o) => [o, outcomeCounts[o] ?? 0])),
    },
  };
}

/**
 * The weekly reading of intent box traces (BCPLA-107, Spec BCPLA-101).
 *
 * The pilot's CSM reads a sample of real asks in a Langfuse annotation queue
 * every week and labels the mistakes from one fixed list, so the labels can be
 * counted week by week. Traces labelled "add to phrase set" become phrases
 * before Langfuse deletes them (`TRACE_RETENTION_DAYS`).
 *
 * Pure: the asks, the scores and the seed are passed in.
 */

import { unitFor } from '@/lib/rng';
import { type PlainDate, type Timezone, addDays, dayOfWeek, localDay, startOfDay } from './dates';
import type { PhraseKind } from './intent-evals';
import type { IntentOutcome } from './intent-log';

/** One mistake label: a boolean score config in Langfuse, named by `name`. */
export interface MistakeLabel {
  readonly name: string;
  /** As the CSM says it. */
  readonly label: string;
  /** Shown beside the score in Langfuse's annotation view. */
  readonly description: string;
}

/** The fixed list of mistake labels, in the order the reader sees them. Kept here so a fresh Langfuse gets the same. */
export const MISTAKE_LABELS = [
  {
    name: 'wrong-intent',
    label: 'Wrong intent',
    description: 'The first intent card was for another task than the one typed.',
  },
  {
    name: 'card-for-no-intent',
    label: 'Card for no intent',
    description: 'An intent card opened for text that should open none: not allowed, no intent, a view, off-topic or nonsense.',
  },
  {
    name: 'no-card-when-wanted',
    label: 'No card when one was wanted',
    description: 'No intent card opened, but the text asked for one of the intents.',
  },
  {
    name: 'wrong-field-value',
    label: 'Wrong field value',
    description: 'A field was filled with a value other than the one the text states.',
  },
  {
    name: 'value-not-in-text',
    label: 'Value filled the text lacked',
    description: 'A field was filled with a value the text does not state.',
  },
  {
    name: 'too-slow',
    label: 'Too slow',
    description: 'The answer came too late to help.',
  },
  {
    name: 'add-to-phrase-set',
    label: 'Add to phrase set',
    description: 'Turn this ask into a phrase before the trace is deleted. Check it whenever the mistake is worth keeping.',
  },
] as const satisfies readonly MistakeLabel[];

export type MistakeLabelName = (typeof MISTAKE_LABELS)[number]['name'];

/** The label whose traces become phrase drafts. */
export const ADD_TO_PHRASE_SET = 'add-to-phrase-set' satisfies MistakeLabelName;

/** The annotation queue the CSM reads every week. */
export const READING_QUEUE = 'intent-box-weekly-reading';

/** Traces in the queue per week: 100 in the pilot's first week, 20 a week after that. */
export const READING_SAMPLE = { firstWeek: 100, weekly: 20 } as const;

/** The days a weekly reading covers. */
export const READING_WEEK_DAYS = 7;

/** Where the reading's weeks begin and end: the pilot's CSM and product owner work in Stockholm. */
export const READING_TIMEZONE: Timezone = 'Europe/Stockholm';

/** The week a reading covers: `from` inclusive, `to` exclusive, and its first and last day. */
export interface ReadingWeek {
  readonly from: Date;
  readonly to: Date;
  readonly firstDay: PlainDate;
  readonly lastDay: PlainDate;
}

/**
 * The ISO week before `now`'s, Monday 00:00 to Monday 00:00 in `timezone`.
 * The same all week, so a queue filled again on Tuesday covers Monday's days
 * and the note on Friday counts the week the queue was filled with.
 */
export function readingWeek(now: Date, timezone: Timezone = READING_TIMEZONE): ReadingWeek {
  const today = localDay(now, timezone);
  // dayOfWeek: 0 = Sunday; days since this week's Monday.
  const thisMonday = addDays(today, -((dayOfWeek(today) + 6) % 7));
  const firstDay = addDays(thisMonday, -READING_WEEK_DAYS);
  return {
    from: startOfDay(firstDay, timezone),
    to: startOfDay(thisMonday, timezone),
    firstDay,
    lastDay: addDays(thisMonday, -1),
  };
}

/** The score BCPLA-117 puts on a missed ask's trace, valued with the view id that was opened by hand. */
export const MISSED_SCORE = 'missed';

/** Whether a boolean score's value, as Langfuse lists it, is true: `1`, `True` or `true`. */
export function isLabelled(value: string): boolean {
  return value === '1' || value.toLowerCase() === 'true';
}

/** One ask of the week as the queue sees it. */
export interface ReadableAsk {
  readonly traceId: string;
  /** The ask's instant, ISO. */
  readonly at: string;
  /** Its intent card's outcome, when one was scored. */
  readonly outcome: IntentOutcome | null;
  /** Marked missed (BCPLA-117). */
  readonly missed: boolean;
}

/** Why an ask is in the queue, in the order the queue takes them. */
export type ReadingReason = 'reported' | 'missed' | 'dismissed-or-corrected' | 'sample';

export interface QueuedAsk {
  readonly traceId: string;
  readonly reason: ReadingReason;
}

/**
 * The week's queue, in the order it is read: reported asks, then missed asks,
 * then dismissed and corrected ones, each oldest first, then a random sample of
 * the rest (drawn from `seed`), `size` in all. Every reported ask goes in, even
 * past `size`: staff asked for it to be read.
 */
export function readingSample(asks: readonly ReadableAsk[], size: number, seed: string): QueuedAsk[] {
  const oldestFirst = [...asks].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.traceId.localeCompare(b.traceId));
  const reasonOf = (ask: ReadableAsk): ReadingReason => {
    if (ask.outcome === 'reported') return 'reported';
    if (ask.missed) return 'missed';
    if (ask.outcome === 'dismissed' || ask.outcome === 'corrected') return 'dismissed-or-corrected';
    return 'sample';
  };
  const ofReason = (reason: ReadingReason): QueuedAsk[] =>
    oldestFirst.filter((ask) => reasonOf(ask) === reason).map((ask) => ({ traceId: ask.traceId, reason }));

  const reported = ofReason('reported');
  const first = [...reported, ...ofReason('missed'), ...ofReason('dismissed-or-corrected')];
  // A stable draw per ask: the same seed gives the same sample, whatever order the asks came in.
  const rest = ofReason('sample').sort(
    (a, b) => unitFor('reading', seed, a.traceId) - unitFor('reading', seed, b.traceId) || a.traceId.localeCompare(b.traceId),
  );
  return [...first, ...rest].slice(0, Math.max(size, reported.length));
}

/** The phrases of the set as the split needs them. */
export interface SplitPhrase {
  readonly lang: string;
  readonly kind: PhraseKind;
  readonly split: 'tuning' | 'held-out';
}

/**
 * The split a new phrase of `lang` and `kind` takes so that about a third of
 * its language and kind stays held out, within one phrase (BCPLA-104):
 * held-out while the cell has fewer held-out phrases than a third of it with
 * the new one, rounded; tuning otherwise.
 */
export function splitFor(phrases: readonly SplitPhrase[], lang: string, kind: PhraseKind): 'tuning' | 'held-out' {
  const cell = phrases.filter((phrase) => phrase.lang === lang && phrase.kind === kind);
  const heldOut = cell.filter((phrase) => phrase.split === 'held-out').length;
  return heldOut < Math.round((cell.length + 1) / 3) ? 'held-out' : 'tuning';
}

/** What the weekly note on the pilot ticket says. */
export interface WeeklyReading {
  readonly from: string;
  readonly to: string;
  /** Traces labelled, per mistake label. Labels with none are listed with 0. */
  readonly labels: Readonly<Partial<Record<MistakeLabelName, number>>>;
  /** Missed asks per view id. */
  readonly missedByView: Readonly<Record<string, number>>;
  /** Outcomes scored in the week, per outcome. */
  readonly outcomes: Readonly<Partial<Record<IntentOutcome, number>>>;
}

/** The weekly note as Markdown, ready to paste on the pilot ticket. The phrases added are listed by `add`. */
export function weeklyNote(reading: WeeklyReading): string {
  const table = (head: string, rows: readonly (readonly [string, number])[]): string[] => [
    `| ${head} | Asks |`,
    '| --- | ---: |',
    ...rows.map(([name, count]) => `| ${name} | ${count} |`),
  ];
  const missed = Object.entries(reading.missedByView).sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const outcomes = (['confirmed', 'corrected', 'dismissed', 'reported'] as const).map(
    (outcome) => [outcome, reading.outcomes[outcome] ?? 0] as const,
  );
  return [
    `## Intent box reading, ${reading.from} to ${reading.to}`,
    '',
    '### Mistakes by label',
    '',
    ...table('Label', MISTAKE_LABELS.map((label) => [label.label, reading.labels[label.name] ?? 0] as const)),
    '',
    '### Missed asks by view',
    '',
    ...(missed.length === 0 ? ['No missed asks.'] : table('View', missed)),
    '',
    '### Outcomes',
    '',
    ...table('Outcome', outcomes),
    '',
  ].join('\n');
}

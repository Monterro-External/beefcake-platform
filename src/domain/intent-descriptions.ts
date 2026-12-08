/**
 * The one template every description in the intent catalogue follows
 * (ADR-0011, BCPLA-113), and the confused pairs a measurement shows.
 *
 * A description is three to five sentences:
 *  1. the task, in the glossary's words (one or more sentences);
 *  2. `Staff may write: sv "…", "…"; no "…"; fi "…"; da "…"; en "…".`: words
 *     staff type for it in each language, each found in a tuning phrase of the
 *     phrase set for this entry and language, never only in a held-out one;
 *  3. only for an entry the last measurement shows confused with another:
 *     `Not this task: <name>.` or `Not this task: <name> or <name>.`, naming
 *     other entries of the catalogue.
 *
 * Pure: no database, no clock, no vendor.
 */

import type { CatalogueEntry } from './intent-catalogue';
import { type Phrase, expectedSignpost } from './intent-evals';

/** The languages a "Staff may write" sentence gives words for: the phrase set's five. */
export const DESCRIPTION_LANGUAGES = ['sv', 'no', 'fi', 'da', 'en'] as const;

export const STAFF_MAY_WRITE = 'Staff may write:';
export const NOT_THIS_TASK = 'Not this task:';

const MIN_SENTENCES = 3;
const MAX_SENTENCES = 5;

export type DescriptionProblemKind = 'sentences' | 'staff-may-write' | 'language' | 'not-from-tuning' | 'not-this-task' | 'order';

export interface DescriptionProblem {
  /** The id of the catalogue entry. */
  readonly entry: string;
  readonly kind: DescriptionProblemKind;
  readonly detail: string;
}

/**
 * The sentences of a description: each ends at `.`, `!` or `?` followed by
 * a space and a capital letter. Quoted words staff may write never end one,
 * whatever they hold ("uppsägn. tid", "1. december").
 */
export function descriptionSentences(description: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < description.length; i++) {
    const char = description[i];
    if (char === '"') quoted = !quoted;
    if (quoted || (char !== '.' && char !== '!' && char !== '?')) continue;
    const next = description.slice(i + 1);
    if (next === '' || /^\s+\p{Lu}/u.test(next)) {
      sentences.push(description.slice(start, i + 1).trim());
      start = i + 1;
    }
  }
  const rest = description.slice(start).trim();
  if (rest !== '') sentences.push(rest);
  return sentences;
}

/**
 * The catalogue entry a phrase asks for in the intent question: the expected
 * intent of a full, unusual or half-typed phrase; the signpost of a no intent
 * phrase, or Something else when it names none; Something else for a view
 * phrase, which asks for neither an intent nor a signpost (the view question
 * then picks its view). None for not allowed, off-topic and nonsense phrases.
 */
export function entryOfPhrase(phrase: Phrase): string | null {
  switch (phrase.kind) {
    case 'full':
    case 'unusual':
    case 'half-typed':
      return phrase.expect;
    case 'no-intent':
      return expectedSignpost(phrase);
    case 'view':
      return 'something-else';
    default:
      return null;
  }
}

/**
 * The view a phrase asks for in the view question: the view of a view phrase,
 * as written (`payment-run`, not the list view its link opens). None for any
 * other phrase kind. Pass it to `descriptionProblems()` to check the view map.
 */
export function viewOfPhrase(phrase: Phrase): string | null {
  return phrase.kind === 'view' ? (phrase.view ?? null) : null;
}

/** The quoted words per language of a "Staff may write" sentence. */
function staffWords(sentence: string): Map<string, string[]> {
  const words = new Map<string, string[]>();
  for (const part of sentence.slice(STAFF_MAY_WRITE.length).replace(/\.$/, '').split(';')) {
    const lang = /^\s*([a-z]{2})\s/.exec(part)?.[1];
    if (lang === undefined) continue;
    words.set(lang, [...part.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? ''));
  }
  return words;
}

/**
 * Everything in the catalogue's descriptions that breaks the template, entry
 * by entry. `Not this task` may name any entry in `entries`; the staff words
 * are checked against the tuning phrases of `phrases` that `entryOf` gives
 * the entry (`entryOfPhrase` for the intent catalogue, `viewOfPhrase` for the
 * view map). Empty when all is well.
 */
export function descriptionProblems(
  entries: readonly CatalogueEntry[],
  phrases: readonly Phrase[],
  entryOf: (phrase: Phrase) => string | null = entryOfPhrase,
): DescriptionProblem[] {
  const names = new Set(entries.map((entry) => entry.name));
  return entries.flatMap((entry) => {
    const problems: DescriptionProblem[] = [];
    const problem = (kind: DescriptionProblemKind, detail: string): void => {
      problems.push({ entry: entry.id, kind, detail });
    };
    const sentences = descriptionSentences(entry.description);
    if (sentences.length < MIN_SENTENCES || sentences.length > MAX_SENTENCES) {
      problem('sentences', `${sentences.length} sentences, not ${MIN_SENTENCES} to ${MAX_SENTENCES}`);
    }

    const staffAt = sentences.findIndex((sentence) => sentence.startsWith(STAFF_MAY_WRITE));
    const notThisAt = sentences.findIndex((sentence) => sentence.startsWith(NOT_THIS_TASK));
    if (staffAt === -1) problem('staff-may-write', `no sentence starts "${STAFF_MAY_WRITE}"`);
    const taskFirst = staffAt !== 0 && notThisAt !== 0;
    const notThisLast = notThisAt === -1 || (notThisAt === sentences.length - 1 && notThisAt > staffAt);
    if (!taskFirst || !notThisLast) problem('order', 'the task first, then Staff may write, then Not this task last');

    const staffSentence = sentences[staffAt];
    if (staffSentence !== undefined) {
      const words = staffWords(staffSentence);
      const tuning = phrases.filter((each) => each.split === 'tuning' && entryOf(each) === entry.id);
      for (const lang of DESCRIPTION_LANGUAGES) {
        const ofLang = words.get(lang) ?? [];
        if (ofLang.length === 0) {
          problem('language', `no words staff may write in ${lang}`);
          continue;
        }
        const texts = tuning.filter((each) => each.lang === lang).map((each) => each.text.toLowerCase());
        for (const word of ofLang) {
          if (!texts.some((text) => text.includes(word.toLowerCase()))) {
            problem('not-from-tuning', `"${word}" (${lang}) is in no tuning phrase for this entry`);
          }
        }
      }
    }

    const notThis = sentences[notThisAt];
    if (notThis !== undefined) {
      const named = notThis.slice(NOT_THIS_TASK.length).replace(/\.$/, '').split(' or ').map((name) => name.trim());
      for (const name of named) {
        if (!names.has(name) || name === entry.name) problem('not-this-task', `"${name}" is not another entry of the catalogue`);
      }
    }
    return problems;
  });
}

/** One ask of a measurement, as much of it as a confused pair needs. `MeasuredResult` is one. */
export interface ConfusableAsk {
  readonly kind: Phrase['kind'];
  readonly expect: string | null;
  /** For a no intent ask: the signpost, or `something-else`, it should rank first. */
  readonly expectSignpost?: string;
  readonly split: Phrase['split'];
  readonly ok: boolean;
  readonly firstCard: string | null;
  readonly signpost?: string | null;
}

/** Asks for the entry `expected` whose first intent card or signpost was the entry `got`. */
export interface ConfusedPair {
  readonly expected: string;
  readonly got: string;
  readonly asks: number;
}

/**
 * The entries the decision model took for one another, from tuning asks only
 * so that no description is tuned on a held-out phrase: an answered full,
 * unusual, half-typed or no intent ask whose first intent card, else its
 * signpost or Something else, is another entry than the one it asks for. An
 * ask that opened nothing is a miss, not a confusion. Most asks first.
 */
export function confusedPairs(asks: readonly ConfusableAsk[]): ConfusedPair[] {
  const counts = new Map<string, ConfusedPair>();
  for (const ask of asks) {
    if (!ask.ok || ask.split !== 'tuning') continue;
    const expected =
      ask.kind === 'no-intent'
        ? (ask.expectSignpost ?? 'something-else')
        : ask.kind === 'full' || ask.kind === 'unusual' || ask.kind === 'half-typed'
          ? ask.expect
          : null;
    const got = ask.firstCard ?? ask.signpost ?? null;
    if (expected === null || got === null || got === expected) continue;
    const key = `${expected}\u0000${got}`;
    const before = counts.get(key);
    counts.set(key, { expected, got, asks: (before?.asks ?? 0) + 1 });
  }
  return [...counts.values()].sort(
    (a, b) => b.asks - a.asks || a.expected.localeCompare(b.expected) || a.got.localeCompare(b.got),
  );
}

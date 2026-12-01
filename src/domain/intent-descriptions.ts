/**
 * The one template every description in the intent catalogue follows
 * (ADR-0011, BCPLA-113), and the confused pairs a measurement shows.
 *
 * Pure: no database, no clock, no vendor.
 */

import type { CatalogueEntry } from './intent-catalogue';
import type { Phrase } from './intent-evals';

/** The languages a "Staff may write" sentence gives words for: the phrase set's five. */
export const DESCRIPTION_LANGUAGES = ['sv', 'no', 'fi', 'da', 'en'] as const;

export const STAFF_MAY_WRITE = 'Staff may write:';
export const NOT_THIS_TASK = 'Not this task:';

export type DescriptionProblemKind = 'sentences' | 'staff-may-write' | 'language' | 'not-from-tuning' | 'not-this-task' | 'order';

export interface DescriptionProblem {
  readonly entry: string;
  readonly kind: DescriptionProblemKind;
  readonly detail: string;
}

export function descriptionSentences(_description: string): string[] {
  throw new Error('not implemented');
}

export function entryOfPhrase(_phrase: Phrase): string | null {
  throw new Error('not implemented');
}

export function descriptionProblems(
  _entries: readonly CatalogueEntry[],
  _phrases: readonly Phrase[],
): DescriptionProblem[] {
  throw new Error('not implemented');
}

export interface ConfusableAsk {
  readonly kind: Phrase['kind'];
  readonly expect: string | null;
  readonly expectSignpost?: string;
  readonly split: Phrase['split'];
  readonly ok: boolean;
  readonly firstCard: string | null;
  readonly signpost?: string | null;
}

export interface ConfusedPair {
  readonly expected: string;
  readonly got: string;
  readonly asks: number;
}

export function confusedPairs(_asks: readonly ConfusableAsk[]): ConfusedPair[] {
  throw new Error('not implemented');
}

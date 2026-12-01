/**
 * Real use into the phrase set (BCPLA-107): a trace labelled "add to phrase
 * set" becomes a phrase draft, with its masks put back as seed values and the
 * trace's day as its source. An engineer completes each draft (language, kind,
 * expected intent, must-pass), and `addDrafts()` appends the completed ones to
 * the phrase set with the split that keeps about a third held out.
 */

import type { PlainDate } from '@/domain/dates';
import type { Phrase, PhraseKind } from '@/domain/intent-evals';
import type { IntentRole } from '@/domain/intents';
import type { ReadTrace, ReadingLangfuse } from '@/integrations/langfuse/reading';

/** The masks `maskPersonalData()` leaves in a trace. */
export const MASK = /\[(?:member|email|phone|card)\]/;

/** A phrase draft: a phrase with what the engineer still has to set left null, and where it came from. */
export interface PhraseDraft {
  /** The trace it came from, to read it in Langfuse while it is kept. */
  readonly traceId: string;
  /** The mistake labels on the trace. */
  readonly labels: readonly string[];
  /** The intent of the first intent card the engine showed, or null. */
  readonly answered: string | null;
  /** The intent card's outcome, when one was scored. */
  readonly outcome: string | null;
  readonly lang: string | null;
  readonly kind: PhraseKind | null;
  /** The text with each mask replaced by a seed value. */
  readonly text: string;
  readonly expect: string | null;
  readonly signpost?: string;
  readonly view?: string;
  readonly role?: IntentRole;
  readonly typed?: Readonly<Record<string, string>>;
  readonly mustPass: boolean | null;
  /** The trace's day (UTC). */
  readonly source: PlainDate;
}

/**
 * The text with every mask replaced by a seed value, drawn from the seed's
 * name pools for the language (Swedish when it is not known, as Puls Träning's
 * are): `[member]` a full name, `[email]` an address, `[phone]` a number,
 * `[card]` a card id. Each mask gets its own person. Deterministic in `seed`.
 */
export function unmask(text: string, seed: string, lang: string | null): string {
  throw new Error(`not implemented: ${text} ${seed} ${String(lang)}`);
}

/** A trace as a phrase draft, or null when it has no text. */
export function phraseDraft(trace: ReadTrace, lang: string | null): PhraseDraft | null {
  throw new Error(`not implemented: ${trace.id} ${String(lang)}`);
}

export type DraftsOutcome =
  | {
      readonly ok: true;
      readonly drafts: readonly PhraseDraft[];
      /** Labelled traces whose draft is already a phrase of the set. */
      readonly alreadyPhrases: number;
    }
  | { readonly ok: false; readonly message: string };

export interface DraftOptions {
  readonly now: Date;
  /** The language of the asks, when known. */
  readonly lang: string | null;
  /** The phrase set now: a draft whose text is already a phrase is left out. */
  readonly phrases: readonly Pick<Phrase, 'text'>[];
}

/** Drafts for every trace labelled "add to phrase set" in the last `TRACE_RETENTION_DAYS` days, oldest first. */
export async function draftsFromLangfuse(langfuse: ReadingLangfuse, options: DraftOptions): Promise<DraftsOutcome> {
  throw new Error(`not implemented: ${typeof langfuse} ${options.now.toISOString()}`);
}

export interface AddOutcome {
  /** The phrase set with the added phrases at the end. */
  readonly phrases: readonly Phrase[];
  readonly added: readonly Phrase[];
  /** Drafts left out, with why. */
  readonly refused: readonly { readonly text: string; readonly reason: string }[];
}

/** Appends each completed draft to the phrase set as a phrase, its split from `splitFor()`. */
export function addDrafts(phrases: readonly Phrase[], drafts: readonly PhraseDraft[]): AddOutcome {
  throw new Error(`not implemented: ${phrases.length} ${drafts.length}`);
}

/** The phrase set file as it is committed: its `about`, then one phrase a line. */
export function phraseSetFile(about: string, phrases: readonly Phrase[]): string {
  throw new Error(`not implemented: ${about.length} ${phrases.length}`);
}

/**
 * Real use into the phrase set (BCPLA-107): a trace labelled "add to phrase
 * set" becomes a phrase draft, with its masks put back as seed values and the
 * trace's day as its source. An engineer completes each draft (language, kind,
 * expected intent, must-pass), and `addDrafts()` appends the completed ones to
 * the phrase set with the split that keeps about a third held out.
 */

import { type NameLocale, personFor } from '@/db/seed/names';
import { type PlainDate, assertPlainDate } from '@/domain/dates';
import { type Phrase, type PhraseKind, NO_CARD_KINDS, PHRASE_KINDS, phraseId } from '@/domain/intent-evals';
import { OUTCOME_SCORE, retentionCutoff } from '@/domain/intent-log';
import { ADD_TO_PHRASE_SET, MISTAKE_LABELS, isLabelled, splitFor } from '@/domain/intent-reading';
import type { IntentRole } from '@/domain/intents';
import { createRng } from '@/lib/rng';
import type { ReadTrace, ReadingLangfuse } from '@/integrations/langfuse/reading';

/** The masks `maskPersonalData()` leaves in a trace. */
export const MASK = /\[(?:member|email|phone|card)\]/;
const MASKS = /\[(member|email|phone|card)\]/g;

/** The seed's name pool per phrase language. English phrases are typed by Puls Träning's staff, so Swedish names. */
const LOCALE: Readonly<Record<string, NameLocale>> = { sv: 'sv-SE', en: 'sv-SE', no: 'nb-NO', da: 'da-DK', fi: 'fi-FI' };
/** The year a seed person is drawn for. Only their birth year depends on it, and a phrase never shows that. */
const SEED_YEAR = 2026;
/** Card ids as the seed writes them: `card_` and seven base-36 digits. */
const CARD_IDS = 36 ** 7 - 1;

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
  const rng = createRng(`phrase-draft:${seed}`);
  const locale = LOCALE[lang ?? 'sv'] ?? 'sv-SE';
  let seq = 0;
  return text.replace(MASKS, (_mask, kind: string) => {
    seq += 1;
    const person = personFor(rng, locale, seq, SEED_YEAR);
    if (kind === 'member') return person.name;
    if (kind === 'email') return person.email;
    if (kind === 'phone') return person.phone;
    return `card_${rng.int(1, CARD_IDS).toString(36).padStart(7, '0')}`;
  });
}

/** A trace as a phrase draft, or null when it has no text. */
export function phraseDraft(trace: ReadTrace, lang: string | null): PhraseDraft | null {
  if (trace.input === null || trace.input.trim() === '') return null;
  const labelNames: readonly string[] = MISTAKE_LABELS.map((label) => label.name);
  return {
    traceId: trace.id,
    labels: trace.scores.filter((score) => labelNames.includes(score.name) && isLabelled(score.value)).map((score) => score.name),
    answered: trace.intent,
    outcome: trace.scores.find((score) => score.name === OUTCOME_SCORE)?.value ?? null,
    lang,
    kind: null,
    text: unmask(trace.input, trace.id, lang),
    expect: null,
    mustPass: null,
    source: assertPlainDate(trace.at.slice(0, 10)),
  };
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
  const cutoff = retentionCutoff(options.now);
  const labelled = await langfuse.scores({ name: ADD_TO_PHRASE_SET, from: cutoff });
  if (!labelled.ok) return labelled;
  const traceIds = [...new Set(labelled.value.filter((score) => isLabelled(score.value)).map((score) => score.traceId))];

  const traces: ReadTrace[] = [];
  for (const id of traceIds) {
    const read = await langfuse.trace(id);
    if (!read.ok) return { ok: false, message: `Trace ${id}: ${read.message}` };
    if (Date.parse(read.value.at) >= cutoff.getTime()) traces.push(read.value);
  }
  traces.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));

  const known = new Set(options.phrases.map((phrase) => phrase.text));
  const drafts: PhraseDraft[] = [];
  let alreadyPhrases = 0;
  for (const trace of traces) {
    const draft = phraseDraft(trace, options.lang);
    if (draft === null) continue;
    if (known.has(draft.text)) alreadyPhrases += 1;
    else drafts.push(draft);
  }
  return { ok: true, drafts, alreadyPhrases };
}

export interface AddOutcome {
  /** The phrase set with each added phrase after the last of its language. */
  readonly phrases: readonly Phrase[];
  readonly added: readonly Phrase[];
  /** Drafts left out, with why. */
  readonly refused: readonly { readonly text: string; readonly reason: string }[];
}

/** Appends each completed draft to the phrase set as a phrase, its split from `splitFor()`. */
const CARD_KINDS: readonly PhraseKind[] = PHRASE_KINDS.filter((kind) => !(NO_CARD_KINDS as readonly PhraseKind[]).includes(kind));

/** Why a draft can't be a phrase yet, or null when it can. Mirrors the phrase set's own invariants. */
function notReady(draft: PhraseDraft, languages: ReadonlySet<string>, ids: ReadonlySet<string>): string | null {
  if (draft.lang === null) return 'Set lang.';
  if (languages.size > 0 && !languages.has(draft.lang)) return `lang ${draft.lang} is not a language of the phrase set.`;
  if (draft.kind === null) return 'Set kind.';
  if (!PHRASE_KINDS.includes(draft.kind)) return `kind ${draft.kind} is not a phrase kind.`;
  if (draft.mustPass === null) return 'Set mustPass.';
  if (MASK.test(draft.text)) return 'The text still has a mask.';
  if (CARD_KINDS.includes(draft.kind) && draft.expect === null) return `A ${draft.kind} phrase expects an intent: set expect.`;
  if (!CARD_KINDS.includes(draft.kind) && draft.expect !== null) return `A ${draft.kind} phrase opens no intent card: expect is null.`;
  if (!draft.mustPass && (!CARD_KINDS.includes(draft.kind) || Object.keys(draft.typed ?? {}).length === 0)) {
    return 'Only a phrase with typed details may be not must-pass.';
  }
  if (draft.kind === 'view' && draft.view === undefined) return 'A view phrase names its view.';
  if (draft.kind === 'not-allowed' && (draft.role === undefined || draft.role === 'owner')) return 'A not-allowed phrase names a role other than owner.';
  if (ids.has(phraseId({ lang: draft.lang, text: draft.text }))) return 'Already in the phrase set.';
  return null;
}

export function addDrafts(phrases: readonly Phrase[], drafts: readonly PhraseDraft[]): AddOutcome {
  const languages = new Set(phrases.map((phrase) => phrase.lang));
  const ids = new Set(phrases.map(phraseId));
  const all: Phrase[] = [...phrases];
  const added: Phrase[] = [];
  const refused: { text: string; reason: string }[] = [];

  for (const draft of drafts) {
    const reason = notReady(draft, languages, ids);
    if (reason !== null || draft.lang === null || draft.kind === null || draft.mustPass === null) {
      refused.push({ text: draft.text, reason: reason ?? 'Not completed.' });
      continue;
    }
    const phrase: Phrase = {
      lang: draft.lang,
      kind: draft.kind,
      text: draft.text,
      expect: draft.expect,
      ...(draft.signpost === undefined ? {} : { signpost: draft.signpost }),
      ...(draft.view === undefined ? {} : { view: draft.view }),
      ...(draft.role === undefined ? {} : { role: draft.role }),
      ...(draft.typed === undefined || Object.keys(draft.typed).length === 0 ? {} : { typed: draft.typed }),
      mustPass: draft.mustPass,
      source: draft.source,
      split: splitFor(all, draft.lang, draft.kind),
    };
    // After the last phrase of its language, so the set stays grouped by language.
    const last = all.map((kept) => kept.lang).lastIndexOf(phrase.lang);
    all.splice(last === -1 ? all.length : last + 1, 0, phrase);
    added.push(phrase);
    ids.add(phraseId(phrase));
  }
  return { phrases: all, added, refused };
}

/** The phrase set file as it is committed: its `about`, then one phrase a line. */
export function phraseSetFile(about: string, phrases: readonly Phrase[]): string {
  const value = (field: unknown): string =>
    typeof field === 'object' && field !== null
      ? `{${Object.entries(field).map(([key, inner]) => `${JSON.stringify(key)}: ${JSON.stringify(inner)}`).join(', ')}}`
      : JSON.stringify(field);
  const line = (phrase: Phrase): string =>
    `    { ${Object.entries(phrase).map(([key, field]) => `${JSON.stringify(key)}: ${value(field)}`).join(', ')} }`;
  // A blank line between languages, as the set is read one language at a time.
  const lines = phrases.map((phrase, index) =>
    index > 0 && phrases[index - 1]?.lang !== phrase.lang ? `\n${line(phrase)}` : line(phrase),
  );
  return `{\n  "about": ${JSON.stringify(about)},\n  "phrases": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

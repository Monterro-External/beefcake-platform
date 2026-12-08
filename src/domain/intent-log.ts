/**
 * The intent box's log: what one ask becomes before it leaves for Langfuse
 * (BCPLA-98, ADR-0010).
 *
 * The log exists to tune the intent engine, not to keep what staff typed about
 * members. So everything that leaves passes `maskPersonalData()` first: a
 * looked-up member name becomes `[member]`, an email address `[email]`, a phone
 * number `[phone]` and a card id `[card]`. A trace is filed under the tenant
 * id, never a person, and is kept `TRACE_RETENTION_DAYS` days.
 *
 * Pure: the instant, the trace id and the looked-up names are passed in.
 */

import type { UsageEvent } from './intent-usage';
import type { AskAnswer, FieldState, IntentCard } from './intents';

// ---------------------------------------------------------------------------
// The mask
// ---------------------------------------------------------------------------

/** What the lookup knows about the people in a text. */
export interface LookedUp {
  /** Full names of the members looked up: the candidates, and anyone picked by hand. */
  readonly names: readonly string[];
  /**
   * The typed words that pointed at members, as `MemberLookup.search` has them.
   * They are masked even when they pointed at too many members to name: "anna".
   */
  readonly words: readonly string[];
}

const EMAIL = /[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]+/g;
const CARD_ID = /card_[a-z0-9_]+/gi;
/**
 * A phone number: digits that start with + or 0, in groups parted by a space
 * or a hyphen, or any run of six digits or more. A plain date (2026-09-01), a
 * year and a length in days are not one. Too much masked is the safe side.
 */
const PHONE = /(?<![\w+-])(?:\+\d|0\d)\d*(?:[ -]?\d{2,})*(?!\w)|(?<![\w-])\d{6,}(?!\w)/g;
const MIN_PHONE_DIGITS = 6;
/** A placeholder, left as it is, or a word, checked against the looked-up names. */
const PLACEHOLDER_OR_WORD = /\[(?:member|email|phone|card)\]|\p{L}+/gu;
const MEMBERS_IN_A_ROW = /\[member\](?:[ -]+\[member\])+/g;
const MIN_NAME_PART = 2;

function nameWords(lookedUp: LookedUp): Set<string> {
  // A typed email address, phone number or card id that found a member is masked as itself, not as a name.
  const typed = lookedUp.words.filter((word) => /^[\p{L}-]+$/u.test(word));
  const words = [...lookedUp.names, ...typed]
    .flatMap((name) => name.toLowerCase().split(/[^\p{L}]+/u))
    .filter((word) => word.length >= MIN_NAME_PART);
  return new Set(words);
}

/**
 * The text with everything personal replaced: `[email]`, `[card]`, `[phone]`,
 * then `[member]` for each word that is part of a looked-up name or one of the
 * typed words that found members, with or without a trailing s. A whole name
 * is one `[member]`.
 */
export function maskPersonalData(text: string, lookedUp: LookedUp): string {
  const names = nameWords(lookedUp);
  const isName = (word: string): boolean => {
    const lower = word.toLowerCase();
    return names.has(lower) || (lower.length > MIN_NAME_PART && lower.endsWith('s') && names.has(lower.slice(0, -1)));
  };
  return text
    .replace(EMAIL, '[email]')
    .replace(CARD_ID, '[card]')
    .replace(PHONE, (digits) => (digits.replace(/\D/g, '').length >= MIN_PHONE_DIGITS ? '[phone]' : digits))
    .replace(PLACEHOLDER_OR_WORD, (word) => (!word.startsWith('[') && isName(word) ? '[member]' : word))
    .replace(MEMBERS_IN_A_ROW, '[member]');
}

// ---------------------------------------------------------------------------
// The trace of one ask
// ---------------------------------------------------------------------------

/** The name every ask's trace carries. The retention job deletes traces of this name only. */
export const INTENT_ASK_TRACE = 'intent.ask';

/** One finished call to a model of the intent engine, without the text it was sent. */
export interface TraceCall {
  readonly model: string;
  readonly version: string;
  readonly engine: string;
  readonly ok: boolean;
  readonly reason?: string;
  readonly status?: number;
  readonly tokens: number | null;
  readonly elapsedMs: number;
}

export interface TraceField {
  readonly id: string;
  readonly state: FieldState;
  /** The value as the intent card shows it, masked. A member is only ever `[member]`. */
  readonly value: string | null;
  readonly candidates: readonly string[];
}

/** An intent card as the log keeps it: how sure, and how far each field got. Never its consequence or answer. */
export interface TraceCard {
  readonly intent: string;
  readonly probability: number;
  readonly fields: readonly TraceField[];
  readonly refused: boolean;
}

export interface IntentTraceMetadata {
  readonly staff_user_id: string | null;
  readonly available: boolean;
  /** The intent of the first intent card, or null when none was shown. */
  readonly intent: string | null;
  /** Intent id, then field id, to the field's state. */
  readonly field_states: Readonly<Record<string, Readonly<Record<string, FieldState>>>>;
  readonly model_versions: Readonly<Record<string, string>>;
}

/** One ask, masked and ready to leave. `userId` is the tenant id. */
export interface IntentTrace {
  readonly id: string;
  readonly name: string;
  /** The instant of the ask. */
  readonly at: string;
  readonly userId: string;
  readonly input: string;
  readonly output: readonly TraceCard[];
  readonly metadata: IntentTraceMetadata;
  readonly calls: readonly TraceCall[];
}

/** A finished model call as the engine's observer reports it (`IntentEngineCall`). */
export interface AskCall {
  readonly model: string;
  readonly engine: string;
  readonly version: string;
  readonly ok: boolean;
  readonly reason?: string;
  readonly status?: number;
  readonly tokens?: number | null;
  readonly elapsedMs: number;
}

/** Everything about one answered ask, unmasked, as the server has it. */
export interface AskToLog {
  readonly id: string;
  readonly at: Date;
  readonly tenantId: string;
  readonly staffUserId: string | null;
  /** What staff typed. */
  readonly text: string;
  readonly lookedUp: LookedUp;
  readonly answer: AskAnswer;
  readonly calls: readonly AskCall[];
  readonly versions: Readonly<Record<string, string>>;
}

/** Every member an intent card names: a member field's value and its candidates. */
function membersOn(cards: readonly IntentCard[]): string[] {
  return cards
    .flatMap((card) => card.fields)
    .filter((field) => field.kind === 'member')
    .flatMap((field) => [field.valueLabel, ...field.candidates.map((candidate) => candidate.label)])
    .filter((name) => name !== null);
}

/** A typed detail that is words only: a name. An email address and a phone number are masked as themselves. */
const WORDS_ONLY = /^[\p{L}\s'.-]+$/u;

/**
 * Every name an intent card holds as a typed detail: read from the text or
 * typed into a text field by hand, as its value or as the one suggested. The
 * person is not a member yet, so no lookup knows the name.
 */
function typedNamesOn(cards: readonly IntentCard[]): string[] {
  return cards
    .flatMap((card) => card.fields)
    .filter((field) => field.kind === 'text')
    .flatMap((field) => [field.valueLabel, ...field.candidates.map((candidate) => candidate.label)])
    .filter((typed) => typed !== null)
    .filter((typed) => WORDS_ONLY.test(typed));
}

/**
 * The trace of one ask. The typed text, each field's value and each candidate
 * pass the mask, with a typed detail that is a name masked like a member's; a
 * member id, a consequence and a know answer are left out altogether, because
 * the engine never produced them.
 */
export function askTrace(ask: AskToLog): IntentTrace {
  const cards = ask.answer.available ? ask.answer.cards : [];
  const lookedUp: LookedUp = {
    names: [...ask.lookedUp.names, ...membersOn(cards), ...typedNamesOn(cards)],
    words: ask.lookedUp.words,
  };
  const mask = (text: string): string => maskPersonalData(text, lookedUp);

  return {
    id: ask.id,
    name: INTENT_ASK_TRACE,
    at: ask.at.toISOString(),
    userId: ask.tenantId,
    input: mask(ask.text),
    output: cards.map((card) => ({
      intent: card.intentId,
      probability: card.probability,
      fields: card.fields.map((field) => ({
        id: field.id,
        state: field.state,
        value: field.valueLabel === null ? null : field.kind === 'member' ? '[member]' : mask(field.valueLabel),
        candidates: field.candidates.map((candidate) => (field.kind === 'member' ? '[member]' : mask(candidate.label))),
      })),
      refused: card.refusal !== null,
    })),
    metadata: {
      staff_user_id: ask.staffUserId,
      available: ask.answer.available,
      intent: cards[0]?.intentId ?? null,
      field_states: Object.fromEntries(
        cards.map((card) => [card.intentId, Object.fromEntries(card.fields.map((field) => [field.id, field.state]))]),
      ),
      model_versions: ask.versions,
    },
    calls: ask.calls.map((call) => ({
      model: call.model,
      version: call.version,
      engine: call.engine,
      ok: call.ok,
      ...(call.ok ? {} : { reason: call.reason, status: call.status }),
      tokens: call.tokens ?? null,
      elapsedMs: call.elapsedMs,
    })),
  };
}

// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

/** How long a trace is kept. */
export const TRACE_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The instant before which a trace is past its days: `now` minus the retention, to the millisecond. */
export function retentionCutoff(now: Date): Date {
  return new Date(now.getTime() - TRACE_RETENTION_DAYS * DAY_MS);
}

/** Whether a trace from `at` (an ISO instant) is older than the retention at `now`. Unreadable is never. */
export function isPastRetention(at: string, now: Date): boolean {
  const instant = Date.parse(at);
  return !Number.isNaN(instant) && instant < retentionCutoff(now).getTime();
}

// ---------------------------------------------------------------------------
// Scores on a trace
// ---------------------------------------------------------------------------

/** What staff did with an intent card (glossary: Outcome). */
export type IntentOutcome = 'confirmed' | 'corrected' | 'dismissed' | 'reported';

/** The name of the score that carries an intent card's outcome. */
export const OUTCOME_SCORE = 'outcome';

/** One score on one trace, as it leaves for Langfuse. A categorical value. */
export interface TraceScore {
  /** Derived from the trace id and the name, so a score sent twice replaces itself. */
  readonly id: string;
  readonly traceId: string;
  readonly name: string;
  readonly value: string;
}

/**
 * A score named `name` on the trace `traceId`. One score of a name per trace:
 * the id is the trace id and the name, so a beacon sent twice writes once.
 * The seam for every score the intent box adds to a trace after the ask.
 */
export function traceScore(traceId: string, name: string, value: string): TraceScore {
  return { id: `${traceId}-${name}`, traceId, name, value };
}

/** An intent card's outcome as the score on its ask's trace. */
export function outcomeScore(traceId: string, outcome: IntentOutcome): TraceScore {
  return traceScore(traceId, OUTCOME_SCORE, outcome);
}

/** The outcome a usage event records: Confirm after a field corrected by hand is corrected; Wrong? is reported. */
export function outcomeOf(event: UsageEvent): IntentOutcome {
  if (event.event === 'dismissed') return event.reported === true ? 'reported' : 'dismissed';
  return event.fieldsCorrected > 0 ? 'corrected' : 'confirmed';
}

/**
 * A trace id as the ask route makes them (`randomUUID()`). One that comes back
 * from the browser in any other shape is not ours, and no score is added.
 */
export const TRACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

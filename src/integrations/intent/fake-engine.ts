/**
 * Stand-in for the intent engine's two models (ADR-0010). Nothing leaves the
 * machine. It shows that an intent card is built correctly from an answer, not
 * that the live models rank well: that is measured on the phrase set.
 *
 * Deterministic, from the words alone:
 *  - a choice is ranked by word overlap between the text and each option's
 *    label (for the intent question and the view question, the description
 *    too). A typed word that
 *    equals a word of the label counts double one that only starts it, so
 *    "sara lind" picks Sara Lind over Sara Lindqvist, and a label typed in full
 *    gets one point more, so "alla gym" picks Alla Gym over Alla Gym 12;
 *  - "did the text mention it" is yes when its choice found any overlap;
 *  - any other yes/no (the on-topic check) is yes when the text shares a word
 *    with the question; the on-topic check also when it shares one with the
 *    name of an intent ("find", "show", "freeze");
 *  - "does the text hold personal data" is yes when it holds an email, a phone
 *    number, a card id, or a word of a looked-up member's name (a member option).
 *    Step 1 of an ask offers no member (ADR-0011): a request without a member
 *    option reads two words in a row that nothing in the request uses as a
 *    name ("sara lind"), the way the live model knows a name when it sees one;
 *  - "does the text give the date" is yes only when a date stands in the text
 *    (`2026-12-15`, `15 december`), as `datesTyped()` reads it;
 *  - typed details are read only where they stand literally in the text: an
 *    email address, a phone number, and as a name the first two capitalised
 *    words in a row ("Erik Holm"). A name typed in lower case is not read.
 *
 * A script overrides any of that for one exact text, and can make either model
 * unavailable or slow. Unlike the other fakes it writes nothing to `outbox`:
 * typed staff text is not a notification. It keeps its calls in memory instead.
 */

import { z } from 'zod';
import {
  type DecisionAnswer,
  type DecisionQuestion,
  INTENT_QUESTION,
  MEMBER_OPTION_CRITERIA,
  ON_TOPIC_QUESTION,
  PERSONAL_DATA_QUESTION,
  VIEW_QUESTION,
  lookupIdentifiers,
  lookupWords,
  wordsMatching,
} from '@/domain/intents';
import { holdsTypedDate } from '@/domain/typed-dates';
import type {
  DecideOutcome,
  DecideRequest,
  IntentEngine,
  IntentEngineFailure,
  IntentModel,
  ReadOutcome,
  ReadRequest,
} from '../types';

const scriptedAnswerSchema = z.object({
  /** The typed text this answer is for, compared ignoring case and surrounding spaces. */
  text: z.string(),
  /**
   * Question name to answer: a probability for a yes/no, or option label to
   * probability for a choice. An option may be named by the start of its label
   * ("Sara Lind" for "Sara Lind, Solna, joined 2024"); options left out share
   * what is left. Questions left out are answered from the words as usual.
   */
  decide: z.record(z.string(), z.union([z.number(), z.record(z.string(), z.number())])).optional(),
  /** Detail to the value the generative model reads out, instead of what the text holds. Null reads nothing. */
  read: z.record(z.string(), z.string().nullable()).optional(),
});

const scriptSchema = z.object({
  unavailable: z.array(z.enum(['decide', 'read'])).optional(),
  /** Milliseconds each call waits before answering. */
  slowMs: z.number().int().min(0).max(60_000).optional(),
  answers: z.array(scriptedAnswerSchema).optional(),
});

export type FakeIntentScript = z.infer<typeof scriptSchema>;
export type ScriptedAnswer = z.infer<typeof scriptedAnswerSchema>;

/** A script from JSON, such as the development cookie. Anything malformed is no script. */
export function parseFakeIntentScript(raw: string | undefined): FakeIntentScript | undefined {
  if (raw === undefined || raw === '') return undefined;
  try {
    const parsed = scriptSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export interface FakeIntentCall {
  readonly model: IntentModel;
  readonly text: string;
  /** The decide call's questions, or the read call's details. */
  readonly asked: DecideRequest['questions'] | ReadRequest['details'];
}

export interface FakeIntentEngine extends IntentEngine {
  /** Every call made on this engine, oldest first. */
  readonly calls: readonly FakeIntentCall[];
}

export interface FakeIntentEngineOptions {
  readonly script?: FakeIntentScript;
}

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'her', 'his', 'in', 'is', 'it', 'its',
  'of', 'on', 'or', 'that', 'the', 'their', 'this', 'to', 'want', 'with',
]);

/** How sharply a better word match wins: each point of overlap is 16 times as probable. */
const SHARPNESS = 16;
const YES = 0.95;
const NO = 0.05;

/** The token use the fake reports for every decision call: fixed, so a measurement of the fake shows a cost. */
export const FAKE_DECIDE_TOKENS = 200;
/** The token use the fake reports for every generative call. */
export const FAKE_READ_TOKENS = 50;

/** Words of letters and digits. An underscore keeps a word whole: "card_00a4" is a card id, not the word "card". */
function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((token) => token.length > 0 && !STOPWORDS.has(token));
}

function normalise(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Two points for a typed word that equals a word of `target`, one for a word of 3+ letters that starts one. */
function overlap(typed: readonly string[], target: string): number {
  const words = tokens(target);
  let score = 0;
  for (const word of new Set(typed)) {
    if (words.includes(word)) score += 2;
    else if (word.length >= 3 && /^\p{L}+$/u.test(word) && words.some((w) => w.startsWith(word))) score += 1;
  }
  return score;
}

/** Every word of `target` was typed: one point more than a label that was only typed in part. */
function typedInFull(typed: readonly string[], target: string): boolean {
  const words = tokens(target);
  return words.length > 0 && words.every((word) => typed.includes(word));
}

const NAME_WORD = '\\p{Lu}\\p{L}+(?:-\\p{Lu}\\p{L}+)*';
const NOT_INSIDE_BEFORE = '(?<![\\p{L}\\p{N}@.+-])';
const NOT_INSIDE_AFTER = '(?![\\p{L}\\p{N}@])';

/** What each typed detail looks like where it stands in a text. The match is the value, untouched. */
const LITERAL_DETAILS: Readonly<Record<string, RegExp>> = {
  email: /[^\s@,;:<>()]+@[^\s@,;:<>()]+\.\p{L}{2,}/u,
  phone: new RegExp(`${NOT_INSIDE_BEFORE}\\+?\\d[\\d -]{5,}\\d${NOT_INSIDE_AFTER}`, 'u'),
  name: new RegExp(`${NOT_INSIDE_BEFORE}${NAME_WORD} ${NAME_WORD}${NOT_INSIDE_AFTER}`, 'u'),
};

/** A typed detail copied out of the text, or null when the text does not hold one. */
function readLiterally(detail: string, text: string): string | null {
  return LITERAL_DETAILS[detail]?.exec(text)?.[0] ?? null;
}

function choiceScores(name: string, question: Extract<DecisionQuestion, { type: 'choice' }>, typed: readonly string[]) {
  return Object.entries(question.options).map(([label, criteria]) => ({
    label,
    score:
      overlap(typed, name === INTENT_QUESTION || name === VIEW_QUESTION ? `${label} ${criteria}` : label) +
      (typedInFull(typed, label) ? 1 : 0),
  }));
}

function answerFromWords(
  name: string,
  questions: DecideRequest['questions'],
  typed: readonly string[],
  typedText: string,
): DecisionAnswer {
  const question = questions[name] as DecisionQuestion;
  if (question.type === 'choice') {
    const scores = choiceScores(name, question, typed);
    const weights = scores.map(({ score }) => SHARPNESS ** score);
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return {
      type: 'choice',
      probabilities: Object.fromEntries(scores.map(({ label }, i) => [label, (weights[i] as number) / total])),
    };
  }
  if (name === PERSONAL_DATA_QUESTION) {
    return { type: 'yes_no', probability: holdsPersonalData(questions, typedText) ? YES : NO };
  }
  const paired = name.endsWith('.mentioned') ? questions[name.slice(0, -'.mentioned'.length)] : undefined;
  // Whether the text gives a date: only when a date stands in it, read as `datesTyped()` reads it.
  if (paired === undefined && name.endsWith('.mentioned') && /\bdate\b/i.test(question.instructions)) {
    return { type: 'yes_no', probability: holdsTypedDate(typedText) ? YES : NO };
  }
  const mentioned =
    paired?.type === 'choice'
      ? choiceScores(name.slice(0, -'.mentioned'.length), paired, typed).some(({ score }) => score > 0)
      : overlap(typed, question.instructions) > 0 ||
        (name === ON_TOPIC_QUESTION && namesAnIntent(questions[INTENT_QUESTION], typed));
  return { type: 'yes_no', probability: mentioned ? YES : NO };
}

/**
 * An email, a phone number or a card id typed, or a word of a member the lookup
 * offered. Without a member option, two unknown words in a row: a name.
 */
function holdsPersonalData(questions: DecideRequest['questions'], text: string): boolean {
  const { emails, phones, cardIds } = lookupIdentifiers(text);
  if (emails.length + phones.length + cardIds.length > 0) return true;
  const words = lookupWords(text);
  const memberOptions = Object.values(questions).flatMap((question) =>
    question.type === 'choice'
      ? Object.entries(question.options).filter(([, criteria]) => criteria === MEMBER_OPTION_CRITERIA)
      : [],
  );
  if (memberOptions.length === 0) return namesSomeone(questions, text);
  // A member option is "Name, Site, joined Year": the name is before the first comma.
  return memberOptions.some(([label]) => wordsMatching(label.split(',')[0] ?? '', words) > 0);
}

/** Two words in a row, of letters only, that no question, option or criteria of the request uses. */
function namesSomeone(questions: DecideRequest['questions'], text: string): boolean {
  const known = new Set(
    Object.values(questions).flatMap((question) => [
      ...tokens(question.instructions),
      ...(question.type === 'choice' ? Object.entries(question.options).flatMap(([l, c]) => tokens(`${l} ${c}`)) : []),
    ]),
  );
  const unknown = (word: string): boolean =>
    /^\p{L}{2,}$/u.test(word) && !STOPWORDS.has(word) && ![...known].some((k) => k === word || (word.length >= 3 && k.startsWith(word)));
  const typed = text.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((word) => word.length > 0);
  return typed.some((word, i) => unknown(word) && unknown(typed[i + 1] ?? ''));
}

/**
 * The text shares a word with the name of an intent it may be: "find sara
 * lind" is on-topic because of "find", which the on-topic question never says.
 * Single letters do not count, so the s of "anna's" names no intent.
 */
function namesAnIntent(intent: DecisionQuestion | undefined, typed: readonly string[]): boolean {
  if (intent?.type !== 'choice') return false;
  const words = typed.filter((word) => word.length >= 2);
  return Object.keys(intent.options).some((intentName) => overlap(words, intentName) > 0);
}

function scriptedAnswer(
  question: DecisionQuestion,
  scripted: number | Readonly<Record<string, number>>,
): DecisionAnswer | undefined {
  if (question.type === 'yes_no') {
    return typeof scripted === 'number' ? { type: 'yes_no', probability: scripted } : undefined;
  }
  if (typeof scripted === 'number') return undefined;
  const labels = Object.keys(question.options);
  const probabilities: Record<string, number> = {};
  for (const [key, probability] of Object.entries(scripted)) {
    const wanted = key.toLowerCase();
    const starting = labels.filter((label) => label.toLowerCase().startsWith(wanted));
    const label = labels.find((l) => l.toLowerCase() === wanted) ?? (starting.length === 1 ? starting[0] : undefined);
    if (label !== undefined) probabilities[label] = probability;
  }
  const rest = labels.filter((label) => probabilities[label] === undefined);
  const left = Math.max(0, 1 - Object.values(probabilities).reduce((sum, p) => sum + p, 0));
  for (const label of rest) probabilities[label] = left / rest.length;
  return { type: 'choice', probabilities };
}

function wait(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (ms <= 0 || signal?.aborted === true) {
      resolve();
      return;
    }
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });
}

export function createFakeIntentEngine(options: FakeIntentEngineOptions = {}): FakeIntentEngine {
  const script = options.script ?? {};
  const calls: FakeIntentCall[] = [];

  async function refusal(model: IntentModel, signal: AbortSignal | undefined): Promise<IntentEngineFailure | null> {
    await wait(script.slowMs ?? 0, signal);
    if (signal?.aborted === true) return { ok: false, reason: 'aborted', message: 'The ask was replaced by a newer one.' };
    if (script.unavailable?.includes(model) === true) {
      return { ok: false, reason: 'unavailable', message: `The fake ${model} model is scripted as unavailable.` };
    }
    return null;
  }

  function scriptFor(text: string): ScriptedAnswer | undefined {
    return script.answers?.find((answer) => normalise(answer.text) === normalise(text));
  }

  return {
    name: 'fake-intent-engine',
    versions: { decide: 'fake', read: 'fake' },
    calls,

    async decide(request: DecideRequest, signal?: AbortSignal): Promise<DecideOutcome> {
      calls.push({ model: 'decide', text: request.text, asked: request.questions });
      const refused = await refusal('decide', signal);
      if (refused !== null) return refused;

      const typed = tokens(request.text);
      const scripted = scriptFor(request.text)?.decide ?? {};
      const answers: Record<string, DecisionAnswer> = {};
      for (const [name, question] of Object.entries(request.questions)) {
        const override = scripted[name] === undefined ? undefined : scriptedAnswer(question, scripted[name]);
        answers[name] = override ?? answerFromWords(name, request.questions, typed, request.text);
      }
      return { ok: true, answers, tokens: FAKE_DECIDE_TOKENS };
    },

    async read(request: ReadRequest, signal?: AbortSignal): Promise<ReadOutcome> {
      calls.push({ model: 'read', text: request.text, asked: request.details });
      const refused = await refusal('read', signal);
      if (refused !== null) return refused;

      const scripted = scriptFor(request.text)?.read ?? {};
      return {
        ok: true,
        values: Object.fromEntries(
          Object.keys(request.details).map((id) => [
            id,
            scripted[id] === undefined ? readLiterally(id, request.text) : scripted[id],
          ]),
        ),
        tokens: FAKE_READ_TOKENS,
      };
    },
  };
}

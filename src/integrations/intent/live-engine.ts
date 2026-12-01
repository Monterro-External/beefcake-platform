/**
 * The live intent engine (ADR-0010): TypeSafe's Jev as the decision model and
 * Grunden's model as the generative one. The first integration that sends
 * anything outside the machine, and only when `INTENT_ENGINE=live` is set and
 * both keys are present (`liveIntentKeys()` in `select.ts`).
 *
 * Neither call throws: an outage, a 429, a timeout and a reply nobody can read
 * are all `unavailable`, and a request the caller aborted is `aborted`. What
 * the vendor said goes no further than the HTTP status; a key is never part of
 * an outcome.
 *
 * The model versions are pinned here and nowhere else. The thresholds in
 * `src/domain/intents.ts` are tuned against these versions, so changing one is
 * a pull request with a fresh run of the phrase set, never a setting. A
 * candidate version is asked for only by the measurement, through
 * `createCandidateIntentEngine()`.
 */

import { type Candidate, candidateVersions } from '@/domain/intent-candidate';
import type { ModelVersions } from '@/domain/intent-evals';
import type { ModelPrice, ModelPrices } from '@/domain/intent-speed-cost';
import type { DecisionAnswer, DecisionQuestion } from '@/domain/intents';
import type {
  DecideOutcome,
  DecideRequest,
  IntentEngine,
  IntentEngineFailure,
  IntentModel,
  ReadOutcome,
  ReadRequest,
} from '../types';

export const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
export const JEV_MODEL = 'jev-1.14.0';
export const GRUNDEN_ENDPOINT = 'https://api.grunden.ai/v1/chat/completions';
export const GRUNDEN_MODEL = 'deepseek-v4.1-flash-1017';

/**
 * What each pinned version costs per million of the tokens its vendor reports
 * (Jev: input tokens; Grunden: total tokens), for the measurement's cost per
 * 1,000 asks (BCPLA-103). Like the versions, no environment overrides them.
 *
 * PLACEHOLDERS: neither vendor's price is in the repo or the ticket. These are
 * round guesses, marked `placeholder`, and the summary says so. Replace each
 * with the vendor's price for its version and set `placeholder: false`.
 * `fake` is the fake engine's version, priced so a run against it shows a cost.
 */
export const INTENT_MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  [JEV_MODEL]: { currency: 'USD', perMillionTokens: 0.2, placeholder: true },
  [GRUNDEN_MODEL]: { currency: 'USD', perMillionTokens: 0.3, placeholder: true },
  fake: { currency: 'USD', perMillionTokens: 1, placeholder: true },
};

/** The price of each model's version, null for a version with no price here. */
export function intentModelPrices(versions: ModelVersions): ModelPrices {
  return { decide: INTENT_MODEL_PRICES[versions.decide] ?? null, read: INTENT_MODEL_PRICES[versions.read] ?? null };
}

/** Past this a model counts as not answering: the intent card has given up by then. */
export const INTENT_MODEL_TIMEOUT_MS = 10_000;

export type IntentFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface LiveIntentEngineOptions {
  readonly typesafeKey: string;
  readonly grundenKey: string;
  /** Tests hand in a `fetch` that answers in the vendor's shape. Nothing else should. */
  readonly fetch?: IntentFetch;
  readonly timeoutMs?: number;
}

const VENDOR: Record<IntentModel, string> = { decide: 'Jev', read: "Grunden's model" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProbability(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 1;
}

/** Our question in Jev's words: a yes/no is a `noul`, a choice lists its options as `criteria`. */
function jevQuestion(question: DecisionQuestion): Record<string, unknown> {
  return question.type === 'yes_no'
    ? { type: 'noul', instructions: question.instructions }
    : { type: 'choice', instructions: question.instructions, criteria: question.options };
}

/** Jev's answer to one question, or null when it is not the shape that question asks for. */
function jevAnswer(question: DecisionQuestion, raw: unknown): DecisionAnswer | null {
  if (!isRecord(raw)) return null;
  if (question.type === 'yes_no') {
    return raw.type === 'noul' && isProbability(raw.noul) ? { type: 'yes_no', probability: raw.noul } : null;
  }
  if (raw.type !== 'choice' || !isRecord(raw.probabilities)) return null;
  const probabilities: Record<string, number> = {};
  for (const [option, probability] of Object.entries(raw.probabilities)) {
    if (!isProbability(probability)) return null;
    probabilities[option] = probability;
  }
  return { type: 'choice', probabilities };
}

/** The whole prompt for the generative model. It is told to copy, never to infer. */
function readMessages(request: ReadRequest): { role: 'system' | 'user'; content: string }[] {
  const keys = Object.entries(request.details).map(([id, describes]) => `"${id}": ${describes}`);
  return [
    {
      role: 'system',
      content: [
        'You read details out of one short line that a gym’s staff member typed. The line may be unfinished and may be in Swedish, Norwegian, Finnish, Danish or English.',
        'Answer with one JSON object and nothing else. Its keys are:',
        ...keys,
        'Copy each value from the line as written. Use null for anything the line does not state. Never guess, complete or translate a value.',
      ].join('\n'),
    },
    { role: 'user', content: request.text },
  ];
}

/**
 * The reply as a value per detail asked for. Tolerates a code fence or a
 * sentence around the object: the endpoint has no JSON mode to hold it to.
 */
function readValues(reply: string, details: ReadRequest['details']): Record<string, string | null> | null {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const values: Record<string, string | null> = {};
  for (const id of Object.keys(details)) {
    const value = parsed[id];
    values[id] = typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  }
  return values;
}

export function createLiveIntentEngine(options: LiveIntentEngineOptions): IntentEngine {
  return liveEngine(options, 'live-intent-engine', { decide: JEV_MODEL, read: GRUNDEN_MODEL });
}

function liveEngine(options: LiveIntentEngineOptions, name: string, versions: ModelVersions): IntentEngine {
  const send: IntentFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? INTENT_MODEL_TIMEOUT_MS;

  function unavailable(model: IntentModel, what: string, status?: number): IntentEngineFailure {
    const failure = { ok: false, reason: 'unavailable', message: `${VENDOR[model]} ${what}.` } as const;
    return status === undefined ? failure : { ...failure, status };
  }

  /** One POST. The caller's signal is passed on, so a replaced ask stops at the vendor too. */
  async function post(
    model: IntentModel,
    url: string,
    key: string,
    body: unknown,
    signal: AbortSignal | undefined,
  ): Promise<{ readonly ok: true; readonly body: unknown } | IntentEngineFailure> {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await send(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
        cache: 'no-store',
      });
      if (!response.ok) return unavailable(model, `answered ${response.status}`, response.status);
      return { ok: true, body: (await response.json()) as unknown };
    } catch {
      if (signal?.aborted === true) {
        return { ok: false, reason: 'aborted', message: 'The ask was replaced by a newer one.' };
      }
      if (timeout.aborted) return unavailable(model, 'did not answer in time');
      return unavailable(model, 'could not be reached or read');
    }
  }

  return {
    name,
    versions,

    async decide(request: DecideRequest, signal?: AbortSignal): Promise<DecideOutcome> {
      const questions = Object.fromEntries(
        Object.entries(request.questions).map(([name, question]) => [name, jevQuestion(question)]),
      );
      const sent = await post(
        'decide',
        JEV_ENDPOINT,
        options.typesafeKey,
        { model: versions.decide, state: request.text, questions },
        signal,
      );
      if (!sent.ok) return sent;
      const body = sent.body;
      if (!isRecord(body) || !isRecord(body.answers)) return unavailable('decide', 'answered in a shape we do not read');

      const answers: Record<string, DecisionAnswer> = {};
      for (const [name, question] of Object.entries(request.questions)) {
        const answer = jevAnswer(question, body.answers[name]);
        if (answer !== null) answers[name] = answer;
      }
      const tokens = isRecord(body.usage) ? body.usage.input_tokens : undefined;
      return { ok: true, answers, tokens: typeof tokens === 'number' ? tokens : null };
    },

    async read(request: ReadRequest, signal?: AbortSignal): Promise<ReadOutcome> {
      const sent = await post(
        'read',
        GRUNDEN_ENDPOINT,
        options.grundenKey,
        { model: versions.read, messages: readMessages(request), temperature: 0, max_tokens: 300 },
        signal,
      );
      if (!sent.ok) return sent;
      const body = sent.body;
      const first = isRecord(body) && Array.isArray(body.choices) ? (body.choices[0] as unknown) : undefined;
      const message = isRecord(first) ? first.message : undefined;
      const reply = isRecord(message) ? message.content : undefined;
      const values = typeof reply === 'string' ? readValues(reply, request.details) : null;
      if (values === null) return unavailable('read', 'answered in a shape we do not read');

      const tokens = isRecord(body) && isRecord(body.usage) ? body.usage.total_tokens : undefined;
      return { ok: true, values, tokens: typeof tokens === 'number' ? tokens : null };
    },
  };
}

/**
 * The live engine asking the vendors for a candidate version in place of the
 * pinned one, for one measurement (`npm run intent:measure -- --candidate`,
 * BCPLA-114). Only the measurement builds it: `createIntegrations()`, and so
 * the intent box, never does.
 */
export function createCandidateIntentEngine(options: LiveIntentEngineOptions, candidate: Candidate): IntentEngine {
  return liveEngine(options, 'candidate-intent-engine', candidateVersions({ decide: JEV_MODEL, read: GRUNDEN_MODEL }, candidate));
}

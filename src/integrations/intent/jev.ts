/**
 * TypeSafe's Jev, the decision model behind the intent box proof of concept
 * (BCPRO-159).
 *
 * Unlike the other integrations this one is real and has no fake: the whole
 * point of the proof of concept is to see how Jev's probabilities behave, and a
 * deterministic stand-in would answer a different question. It is also the one
 * asynchronous call below a route handler. Both are deliberate for a proof of
 * concept and both need settling before this becomes a feature.
 *
 * One request carries every question; Jev answers them in parallel and returns a
 * probability per option. See https://docs.typesafe.ai/api/system-one.md.
 */

import type { IntentAnswer, IntentQuestion } from '@/domain/intents';

export const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';

/** Pinned, not `jev-latest`: thresholds are tuned against one version. */
export const JEV_DEFAULT_MODEL = 'jev-1.14.0';

/** BCPRO-159: at 10 seconds the card gives up and says so. */
export const JEV_TIMEOUT_MS = 10_000;

export interface JevConfig {
  readonly apiKey: string;
  readonly model: string;
}

/** The key and model from the environment, or null when no key is set. */
export function jevConfig(env: Readonly<Record<string, string | undefined>> = process.env): JevConfig | null {
  const apiKey = env.TYPESAFE_API_KEY;
  if (apiKey === undefined || apiKey === '') return null;
  const model = env.JEV_MODEL;
  return { apiKey, model: model === undefined || model === '' ? JEV_DEFAULT_MODEL : model };
}

export interface JevRequest {
  readonly state: string;
  readonly questions: Readonly<Record<string, IntentQuestion>>;
}

export type JevResult =
  | {
      readonly ok: true;
      /** The versioned model that answered. */
      readonly model: string;
      readonly answers: Readonly<Record<string, IntentAnswer>>;
      readonly inputTokens: number | null;
      readonly elapsedMs: number;
    }
  | { readonly ok: false; readonly status: number | null; readonly message: string; readonly elapsedMs: number };

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProbability(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= 1;
}

/** One answer from the response, or null if it is not a shape we asked for. */
export function parseAnswer(raw: unknown): IntentAnswer | null {
  if (!isRecord(raw)) return null;
  if (raw.type === 'noul') {
    return isProbability(raw.noul) ? { type: 'noul', noul: raw.noul } : null;
  }
  if (raw.type === 'choice') {
    if (typeof raw.choice !== 'string' || !isRecord(raw.probabilities)) return null;
    const probabilities: Record<string, number> = {};
    for (const [option, probability] of Object.entries(raw.probabilities)) {
      if (!isProbability(probability)) return null;
      probabilities[option] = probability;
    }
    return {
      type: 'choice',
      choice: raw.choice,
      confidence: isProbability(raw.confidence) ? raw.confidence : 0,
      probabilities,
    };
  }
  return null;
}

function describeFailure(body: unknown): string {
  if (isRecord(body) && typeof body.detail === 'string') return body.detail;
  if (isRecord(body) && body.detail !== undefined) return JSON.stringify(body.detail);
  return 'No detail given.';
}

/**
 * Ask Jev every question about one piece of text. Never throws for something
 * the network or the vendor can cause: the caller gets a reason to show.
 */
export async function askJev(
  config: JevConfig,
  request: JevRequest,
  options: { readonly fetch?: Fetch; readonly timeoutMs?: number; readonly now?: () => number } = {},
): Promise<JevResult> {
  const send = options.fetch ?? fetch;
  const now = options.now ?? (() => performance.now());
  const started = now();
  const elapsed = (): number => Math.round(now() - started);

  let response: Response;
  try {
    response = await send(JEV_ENDPOINT, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: config.model, state: request.state, questions: request.questions }),
      signal: AbortSignal.timeout(options.timeoutMs ?? JEV_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return {
      ok: false,
      status: null,
      message: timedOut ? 'Jev did not answer in time.' : 'Jev could not be reached.',
      elapsedMs: elapsed(),
    };
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    return { ok: false, status: response.status, message: describeFailure(body), elapsedMs: elapsed() };
  }
  if (!isRecord(body) || !isRecord(body.answers)) {
    return { ok: false, status: response.status, message: 'Jev answered in a shape we do not read.', elapsedMs: elapsed() };
  }

  const answers: Record<string, IntentAnswer> = {};
  for (const [name, raw] of Object.entries(body.answers)) {
    const answer = parseAnswer(raw);
    if (answer !== null) answers[name] = answer;
  }
  const usage = isRecord(body.usage) ? body.usage.input_tokens : undefined;
  return {
    ok: true,
    model: typeof body.model === 'string' ? body.model : config.model,
    answers,
    inputTokens: typeof usage === 'number' ? usage : null,
    elapsedMs: elapsed(),
  };
}

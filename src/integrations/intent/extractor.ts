/**
 * The generative model that reads typed details out of the text for the intent
 * box proof of concept (BCPRO-159): an OpenAI-compatible chat completions
 * endpoint, by default Grunden's (https://grunden.ai/docs).
 *
 * Like the Jev client next to it, this is real, asynchronous and has no fake,
 * for the same reason: the proof of concept exists to see what the models do.
 * The endpoint documents no JSON mode, so the prompt asks for JSON and
 * `parseExtraction()` in the domain decides whether it got any.
 */

import type { ChatMessage } from '@/domain/intents';

export const EXTRACTOR_DEFAULT_BASE_URL = 'https://api.grunden.ai';
export const EXTRACTOR_DEFAULT_MODEL = 'deepseek-v4.1-flash-1017';
export const EXTRACTOR_TIMEOUT_MS = 10_000;

export interface ExtractorConfig {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly model: string;
}

function orDefault(value: string | undefined, fallback: string): string {
  return value === undefined || value === '' ? fallback : value;
}

/** Key, base URL and model from the environment, or null when no key is set. */
export function extractorConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ExtractorConfig | null {
  const apiKey = env.GRUNDEN_API_KEY;
  if (apiKey === undefined || apiKey === '') return null;
  return {
    apiKey,
    baseUrl: orDefault(env.GRUNDEN_BASE_URL, EXTRACTOR_DEFAULT_BASE_URL).replace(/\/+$/, ''),
    model: orDefault(env.GRUNDEN_MODEL, EXTRACTOR_DEFAULT_MODEL),
  };
}

export type ExtractorResult =
  | {
      readonly ok: true;
      readonly model: string;
      /** The assistant's reply, unparsed. */
      readonly reply: string;
      readonly totalTokens: number | null;
      readonly elapsedMs: number;
    }
  | { readonly ok: false; readonly status: number | null; readonly message: string; readonly elapsedMs: number };

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describeFailure(body: unknown): string {
  if (isRecord(body) && isRecord(body.error)) {
    const { code, message } = body.error;
    if (typeof code === 'string' && typeof message === 'string') return `${code}: ${message}`;
    if (typeof message === 'string') return message;
  }
  return 'No detail given.';
}

/** Ask the generative model once. Never throws for what the network or the vendor can cause. */
export async function askExtractor(
  config: ExtractorConfig,
  messages: readonly ChatMessage[],
  options: { readonly fetch?: Fetch; readonly timeoutMs?: number; readonly now?: () => number } = {},
): Promise<ExtractorResult> {
  const send = options.fetch ?? fetch;
  const now = options.now ?? (() => performance.now());
  const started = now();
  const elapsed = (): number => Math.round(now() - started);

  let response: Response;
  try {
    response = await send(`${config.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0,
        max_tokens: 300,
        reasoning_effort: 'low',
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? EXTRACTOR_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    return {
      ok: false,
      status: null,
      message: timedOut ? 'The model did not answer in time.' : 'The model could not be reached.',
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

  const first = isRecord(body) && Array.isArray(body.choices) ? (body.choices[0] as unknown) : undefined;
  const message = isRecord(first) ? first.message : undefined;
  const reply = isRecord(message) ? message.content : undefined;
  if (typeof reply !== 'string') {
    return { ok: false, status: response.status, message: 'The model answered in a shape we do not read.', elapsedMs: elapsed() };
  }
  const usage = isRecord(body) && isRecord(body.usage) ? body.usage.total_tokens : undefined;
  return {
    ok: true,
    model: isRecord(body) && typeof body.model === 'string' ? body.model : config.model,
    reply,
    totalTokens: typeof usage === 'number' ? usage : null,
    elapsedMs: elapsed(),
  };
}

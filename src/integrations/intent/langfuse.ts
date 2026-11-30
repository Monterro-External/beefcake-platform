/**
 * Langfuse: where the intent box proof of concept keeps a log of what the two
 * models were asked and what they answered (BCPRO-159).
 *
 * Sent as OpenTelemetry spans over HTTP/JSON to Langfuse's OTLP endpoint, with
 * plain fetch: Langfuse removed its older batch ingestion API from its cloud on
 * 16 November 2026, and the app's own OpenTelemetry setup speaks gRPC to one
 * collector, which Langfuse does not accept.
 *
 * Timestamps here are the real wall clock, not `clock()`: locally `clock()` is
 * pinned to the seeded day, and a log dated three months ago is a log nobody
 * finds. Same exception as `job_runs.finished_at`.
 *
 * The typed text is stored in Langfuse as written. That is a third place a
 * member's name can end up, after TypeSafe and the generative model.
 */

import { randomBytes } from 'node:crypto';

export const LANGFUSE_DEFAULT_BASE_URL = 'https://cloud.langfuse.com';
export const LANGFUSE_TIMEOUT_MS = 5_000;

export interface LangfuseConfig {
  readonly publicKey: string;
  readonly secretKey: string;
  readonly baseUrl: string;
  readonly environment: string;
}

/** Keys and host from the environment, or null when logging is not set up. */
export function langfuseConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
): LangfuseConfig | null {
  const publicKey = env.LANGFUSE_PUBLIC_KEY;
  const secretKey = env.LANGFUSE_SECRET_KEY;
  if (publicKey === undefined || publicKey === '' || secretKey === undefined || secretKey === '') return null;
  const baseUrl = env.LANGFUSE_BASE_URL ?? env.LANGFUSE_HOST;
  return {
    publicKey,
    secretKey,
    baseUrl: (baseUrl === undefined || baseUrl === '' ? LANGFUSE_DEFAULT_BASE_URL : baseUrl).replace(/\/+$/, ''),
    environment: env.LANGFUSE_TRACING_ENVIRONMENT ?? 'development',
  };
}

/** One call to a model, or one step around such calls. */
export interface LoggedStep {
  readonly name: string;
  /** A generation is a model call; a span is anything else. */
  readonly type: 'generation' | 'span';
  /** Real wall clock, milliseconds since the epoch. */
  readonly startedAtMs: number;
  readonly elapsedMs: number;
  readonly model?: string;
  readonly input: unknown;
  readonly output: unknown;
  readonly inputTokens?: number | null;
  readonly totalTokens?: number | null;
  /** Set when the call failed; the reason shown in Langfuse. */
  readonly error?: string;
}

/** One request to the proof of concept: the typed text and every step it took. */
export interface LoggedTrace {
  readonly name: string;
  /** Groups the requests of one sitting, so a sentence can be read as it was typed. */
  readonly sessionId: string | null;
  readonly startedAtMs: number;
  readonly elapsedMs: number;
  readonly input: unknown;
  readonly output: unknown;
  readonly steps: readonly LoggedStep[];
  readonly tags?: readonly string[];
}

interface OtlpAttribute {
  readonly key: string;
  readonly value: { readonly stringValue: string } | { readonly arrayValue: { readonly values: readonly { readonly stringValue: string }[] } };
}

function text(key: string, value: string): OtlpAttribute {
  return { key, value: { stringValue: value } };
}

function json(key: string, value: unknown): OtlpAttribute {
  return text(key, typeof value === 'string' ? value : JSON.stringify(value));
}

/** OTLP wants nanoseconds since the epoch as a decimal string. */
function nanos(ms: number): string {
  return `${Math.round(ms)}000000`;
}

type Ids = (bytes: number) => string;

const randomHex: Ids = (bytes) => randomBytes(bytes).toString('hex');

/**
 * The OTLP/JSON body for one trace: a root span carrying the trace's name, input
 * and output, and one child span per step. Pure apart from the ids, which a
 * test passes in.
 */
export function buildOtlp(config: Pick<LangfuseConfig, 'environment'>, trace: LoggedTrace, ids: Ids = randomHex): unknown {
  const traceId = ids(16);
  const rootId = ids(8);

  const shared: OtlpAttribute[] = [
    text('langfuse.trace.name', trace.name),
    text('langfuse.environment', config.environment),
    ...(trace.sessionId === null ? [] : [text('langfuse.session.id', trace.sessionId)]),
    ...(trace.tags === undefined || trace.tags.length === 0
      ? []
      : [{ key: 'langfuse.trace.tags', value: { arrayValue: { values: trace.tags.map((tag) => ({ stringValue: tag })) } } }]),
  ];

  const failed = trace.steps.find((step) => step.error !== undefined);
  const root = {
    traceId,
    spanId: rootId,
    name: trace.name,
    kind: 2,
    startTimeUnixNano: nanos(trace.startedAtMs),
    endTimeUnixNano: nanos(trace.startedAtMs + trace.elapsedMs),
    attributes: [
      ...shared,
      text('langfuse.observation.type', 'span'),
      json('langfuse.trace.input', trace.input),
      json('langfuse.trace.output', trace.output),
      json('langfuse.observation.input', trace.input),
      json('langfuse.observation.output', trace.output),
    ],
    status: failed === undefined ? { code: 1 } : { code: 2, message: failed.error },
  };

  const children = trace.steps.map((step) => {
    const usage: Record<string, number> = {};
    if (typeof step.inputTokens === 'number') usage.input = step.inputTokens;
    if (typeof step.totalTokens === 'number') usage.total = step.totalTokens;
    return {
      traceId,
      spanId: ids(8),
      parentSpanId: rootId,
      name: step.name,
      kind: 3,
      startTimeUnixNano: nanos(step.startedAtMs),
      endTimeUnixNano: nanos(step.startedAtMs + step.elapsedMs),
      attributes: [
        ...shared,
        text('langfuse.observation.type', step.type),
        json('langfuse.observation.input', step.input),
        json('langfuse.observation.output', step.output),
        ...(step.model === undefined ? [] : [text('langfuse.observation.model.name', step.model)]),
        ...(Object.keys(usage).length === 0 ? [] : [json('langfuse.observation.usage_details', usage)]),
        ...(step.error === undefined
          ? []
          : [text('langfuse.observation.level', 'ERROR'), text('langfuse.observation.status_message', step.error)]),
      ],
      status: step.error === undefined ? { code: 1 } : { code: 2, message: step.error },
    };
  });

  return {
    resourceSpans: [
      {
        resource: { attributes: [text('service.name', 'beefcake-platform')] },
        scopeSpans: [{ scope: { name: 'intent' }, spans: [root, ...children] }],
      },
    ],
  };
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export type LogResult = { readonly ok: true } | { readonly ok: false; readonly message: string };

/**
 * Send one trace. Never throws and never matters to the request it describes:
 * a log that cannot be written must not take the intent box down with it.
 */
export async function logToLangfuse(
  config: LangfuseConfig,
  trace: LoggedTrace,
  options: { readonly fetch?: Fetch; readonly ids?: Ids } = {},
): Promise<LogResult> {
  const send = options.fetch ?? fetch;
  try {
    const response = await send(`${config.baseUrl}/api/public/otel/v1/traces`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${config.publicKey}:${config.secretKey}`).toString('base64')}`,
        'content-type': 'application/json',
        'x-langfuse-ingestion-version': '4',
      },
      body: JSON.stringify(buildOtlp(config, trace, options.ids)),
      signal: AbortSignal.timeout(LANGFUSE_TIMEOUT_MS),
      cache: 'no-store',
    });
    if (response.ok) return { ok: true };
    return { ok: false, message: `Langfuse answered ${response.status}.` };
  } catch {
    return { ok: false, message: 'Langfuse could not be reached.' };
  }
}

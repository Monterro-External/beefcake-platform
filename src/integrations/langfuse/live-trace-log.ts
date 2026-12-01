/**
 * The live trace log (ADR-0010): Langfuse over its public HTTP API, with plain
 * `fetch` and basic auth, no SDK. Used only when `langfuseKeys()` finds all
 * three settings, with the fake intent engine as well as the live one.
 *
 * No call throws and none waits longer than `TRACE_LOG_TIMEOUT_MS`: Langfuse
 * being down, slow or answering something unreadable is an outcome the caller
 * drops. What Langfuse said goes no further than the HTTP status, and a key is
 * never part of an outcome.
 *
 * Four endpoints: `POST /api/public/ingestion` (one batch: the trace and a
 * generation per model call), `POST /api/public/scores` (a score on a trace,
 * such as an intent card's outcome), `GET /api/public/traces` (by name and
 * `toTimestamp`, or by `userId` for a tenant's traces, paged) and
 * `DELETE /api/public/traces` (`{ traceIds }`).
 * Langfuse deletes asynchronously, so a deleted trace may be listed once more.
 */

import type { IntentTrace } from '@/domain/intent-log';
import type { StoredTrace, TraceEraseOutcome, TraceListOutcome, TraceLog, TraceLogOutcome } from '../types';
import type { LangfuseKeys } from './select';

/** Past this a call to Langfuse is given up. Logging runs after the response and is never waited for longer. */
export const TRACE_LOG_TIMEOUT_MS = 5_000;
/** Traces per page when listing, and ids per delete call. */
export const TRACE_PAGE_SIZE = 100;
/** The most pages one listing reads: 5,000 traces a night; the next night takes the rest. */
export const MAX_TRACE_PAGES = 50;

export type LangfuseFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface LiveTraceLogOptions extends LangfuseKeys {
  /** Tests hand in a `fetch` that answers in Langfuse's shape. Nothing else should. */
  readonly fetch?: LangfuseFetch;
  readonly timeoutMs?: number;
}

export type LangfuseAnswer =
  | { readonly ok: true; readonly status: number; readonly body: unknown }
  | { readonly ok: false; readonly message: string; readonly status?: number };

/** One request to Langfuse's public API: `request('POST', '/api/public/ingestion', body)`. Never throws. */
export type LangfuseRequest = (
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
) => Promise<LangfuseAnswer>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The authenticated request every Langfuse call goes through. Exported so
 * another caller of the same project (the measurement run's datasets and
 * scores) shares the auth, the timeout and the never-throws rule.
 */
export function createLangfuseRequest(options: LiveTraceLogOptions): LangfuseRequest {
  const send: LangfuseFetch = options.fetch ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? TRACE_LOG_TIMEOUT_MS;
  const authorization = `Basic ${Buffer.from(`${options.publicKey}:${options.secretKey}`).toString('base64')}`;

  return async (method, path, body) => {
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      const response = await send(`${options.baseUrl}${path}`, {
        method,
        headers: { authorization, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: timeout,
        cache: 'no-store',
      });
      if (!response.ok) return { ok: false, message: `Langfuse answered ${response.status}.`, status: response.status };
      const text = await response.text();
      return { ok: true, status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
    } catch {
      return {
        ok: false,
        message: timeout.aborted ? 'Langfuse did not answer in time.' : 'Langfuse could not be reached or read.',
      };
    }
  };
}

/** The ingestion batch for one ask: the trace, then one generation per model call. Ids derive from the trace id. */
export function ingestionBatch(trace: IntentTrace): Record<string, unknown>[] {
  const event = (id: string, type: string, body: Record<string, unknown>): Record<string, unknown> => ({
    id,
    timestamp: trace.at,
    type,
    body,
  });
  return [
    event(`${trace.id}-trace`, 'trace-create', {
      id: trace.id,
      timestamp: trace.at,
      name: trace.name,
      userId: trace.userId,
      input: trace.input,
      output: trace.output,
      metadata: trace.metadata,
    }),
    ...trace.calls.map((call, index) => {
      const id = `${trace.id}-${call.model}-${index}`;
      return event(id, 'generation-create', {
        id,
        traceId: trace.id,
        name: call.model,
        startTime: trace.at,
        endTime: new Date(Date.parse(trace.at) + call.elapsedMs).toISOString(),
        model: call.version,
        level: call.ok ? 'DEFAULT' : 'ERROR',
        ...(call.ok
          ? {}
          : { statusMessage: call.status === undefined ? call.reason : `${call.reason} (${call.status})` }),
        ...(call.tokens === null ? {} : { usage: { total: call.tokens } }),
        metadata: { engine: call.engine, elapsed_ms: call.elapsedMs },
      });
    }),
  ];
}

export function createLiveTraceLog(options: LiveTraceLogOptions): TraceLog {
  const request = createLangfuseRequest(options);

  /** Every trace a listing finds, page by page, at most `MAX_TRACE_PAGES`. */
  async function listTraces(filter: Record<string, string>): Promise<TraceListOutcome> {
    const traces: StoredTrace[] = [];
    for (let page = 1; page <= MAX_TRACE_PAGES; page += 1) {
      const search = new URLSearchParams({
        ...filter,
        orderBy: 'timestamp.asc',
        limit: String(TRACE_PAGE_SIZE),
        page: String(page),
      });
      const answer = await request('GET', `/api/public/traces?${search.toString()}`);
      if (!answer.ok) return { ok: false, message: answer.message };
      if (!isRecord(answer.body) || !Array.isArray(answer.body.data)) {
        return { ok: false, message: 'Langfuse listed traces in a shape nobody can read.' };
      }
      const rows: unknown[] = answer.body.data;
      for (const row of rows) {
        if (!isRecord(row) || typeof row.id !== 'string' || typeof row.timestamp !== 'string') continue;
        traces.push({
          id: row.id,
          name: typeof row.name === 'string' ? row.name : '',
          at: row.timestamp,
          ...(typeof row.userId === 'string' ? { userId: row.userId } : {}),
        });
      }
      const meta = answer.body.meta;
      const totalPages = isRecord(meta) && typeof meta.totalPages === 'number' ? meta.totalPages : page;
      if (rows.length === 0 || page >= totalPages) break;
    }
    return { ok: true, traces };
  }

  async function deleteTraces(ids: readonly string[]): Promise<TraceLogOutcome> {
    for (let from = 0; from < ids.length; from += TRACE_PAGE_SIZE) {
      const answer = await request('DELETE', '/api/public/traces', {
        traceIds: ids.slice(from, from + TRACE_PAGE_SIZE),
      });
      if (!answer.ok) return { ok: false, message: answer.message };
    }
    return { ok: true };
  }

  return {
    name: 'langfuse',

    async send(trace): Promise<TraceLogOutcome> {
      const answer = await request('POST', '/api/public/ingestion', { batch: ingestionBatch(trace) });
      if (!answer.ok) return { ok: false, message: answer.message };
      // Ingestion answers 207 with what it took and what it refused, event by event.
      const refused = isRecord(answer.body) && Array.isArray(answer.body.errors) ? answer.body.errors.length : 0;
      return refused === 0 ? { ok: true } : { ok: false, message: `Langfuse refused ${refused} event(s) of the trace.` };
    },

    tracesBefore: (query) => listTraces({ name: query.name, toTimestamp: query.before.toISOString() }),

    deleteTraces,

    // One categorical score through `POST /api/public/scores`. Its id makes a repeat an update, not a second score.
    async score(score): Promise<TraceLogOutcome> {
      const answer = await request('POST', '/api/public/scores', {
        id: score.id,
        traceId: score.traceId,
        name: score.name,
        value: score.value,
        dataType: 'CATEGORICAL',
      });
      return answer.ok ? { ok: true } : { ok: false, message: answer.message };
    },

    // Langfuse has no delete by user: list the tenant's traces, then delete them by id. A tenant with
    // more than a listing's worth is erased by running it again; Langfuse deletes asynchronously.
    async deleteTenantTraces(tenantId): Promise<TraceEraseOutcome> {
      const listed = await listTraces({ userId: tenantId });
      if (!listed.ok) return listed;
      const ids = listed.traces.filter((trace) => trace.userId === undefined || trace.userId === tenantId).map((t) => t.id);
      const deleted = await deleteTraces(ids);
      return deleted.ok ? { ok: true, deleted: ids.length } : deleted;
    },
  };
}

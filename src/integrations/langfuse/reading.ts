/**
 * Langfuse for the weekly reading of intent box traces (BCPLA-107): the score
 * configs that hold the mistake labels, the annotation queue the CSM reads,
 * and the traces and scores the scripts in `src/intent-reading/` read back.
 *
 * Built on the trace log's authenticated request (`createLangfuseRequest()`),
 * so it shares the keys, the timeout and the never-throws rule. Used only by
 * `npm run intent:reading`, run by a person, which takes it from
 * `createIntegrations().reading` (the fake in `fake-reading.ts` without the
 * three LANGFUSE_* settings); never by the site or a test.
 *
 * Endpoints: `GET`/`POST /api/public/score-configs`,
 * `GET`/`POST /api/public/annotation-queues`,
 * `GET`/`POST /api/public/annotation-queues/{id}/items`,
 * `GET /api/public/scores` (by name and `fromTimestamp`),
 * `GET /api/public/traces` (by name and `fromTimestamp`) and
 * `GET /api/public/traces/{id}` (a trace with its scores).
 *
 * UNVERIFIED against a real Langfuse: shapes from Langfuse's public API
 * reference, tested with an injected request only.
 */

import type { LangfuseRequest } from './live-trace-log';

export type Read<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

export type ScoreDataType = 'BOOLEAN' | 'CATEGORICAL' | 'NUMERIC';

export interface ScoreConfig {
  readonly id: string;
  readonly name: string;
  readonly dataType: ScoreDataType;
  readonly description: string | null;
  readonly isArchived: boolean;
}

export interface NewScoreConfig {
  readonly name: string;
  readonly dataType: 'BOOLEAN';
  readonly description: string;
}

export interface AnnotationQueue {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly scoreConfigIds: readonly string[];
}

export interface NewAnnotationQueue {
  readonly name: string;
  readonly description: string;
  readonly scoreConfigIds: readonly string[];
}

/** One score as listed: a boolean's value is `1` or `0`, a categorical one's its category. */
export interface ListedScore {
  readonly traceId: string;
  readonly name: string;
  readonly value: string;
  /** When it was given, ISO. */
  readonly at: string;
}

export interface ListedTrace {
  readonly id: string;
  /** The ask's instant, ISO. */
  readonly at: string;
}

/** A trace as the phrase drafts need it: its masked text, what the engine answered and its scores. */
export interface ReadTrace {
  readonly id: string;
  readonly at: string;
  /** The masked text staff typed, or null when the trace has none. */
  readonly input: string | null;
  /** The intent of the first intent card shown, or null. */
  readonly intent: string | null;
  readonly scores: readonly { readonly name: string; readonly value: string }[];
}

export interface ReadingLangfuse {
  /** `langfuse` for the live client, `fake-reading` for the fake. */
  readonly name: 'langfuse' | 'fake-reading';
  scoreConfigs(): Promise<Read<readonly ScoreConfig[]>>;
  createScoreConfig(config: NewScoreConfig): Promise<Read<ScoreConfig>>;
  queues(): Promise<Read<readonly AnnotationQueue[]>>;
  createQueue(queue: NewAnnotationQueue): Promise<Read<AnnotationQueue>>;
  /** The trace ids in a queue. */
  queueItems(queueId: string): Promise<Read<readonly string[]>>;
  addQueueItem(queueId: string, traceId: string): Promise<Read<null>>;
  /** Scores of a name given since `from`. */
  scores(query: { readonly name: string; readonly from: Date }): Promise<Read<readonly ListedScore[]>>;
  /** Traces of a name since `from`. */
  traces(query: { readonly name: string; readonly from: Date }): Promise<Read<readonly ListedTrace[]>>;
  trace(id: string): Promise<Read<ReadTrace>>;
}

/** Rows per page when listing. */
const PAGE_SIZE = 100;
/** The most pages one listing reads: 5,000 rows, far more than a week of a pilot's asks. */
const MAX_PAGES = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function scoreConfigOf(row: unknown): ScoreConfig | null {
  if (!isRecord(row) || typeof row.id !== 'string' || typeof row.name !== 'string') return null;
  const dataType = row.dataType;
  if (dataType !== 'BOOLEAN' && dataType !== 'CATEGORICAL' && dataType !== 'NUMERIC') return null;
  return { id: row.id, name: row.name, dataType, description: text(row.description), isArchived: row.isArchived === true };
}

function queueOf(row: unknown): AnnotationQueue | null {
  if (!isRecord(row) || typeof row.id !== 'string' || typeof row.name !== 'string') return null;
  const ids = Array.isArray(row.scoreConfigIds) ? row.scoreConfigIds.filter((id) => typeof id === 'string') : [];
  return { id: row.id, name: row.name, description: text(row.description), scoreConfigIds: ids };
}

/** A score's value as text: a categorical one's category, a boolean's or a number's value. */
function scoreValue(row: Record<string, unknown>): string | null {
  if (row.dataType === 'CATEGORICAL' && typeof row.stringValue === 'string') return row.stringValue;
  if (typeof row.value === 'number') return String(row.value);
  return text(row.stringValue) ?? text(row.value);
}

/** The reading client on a Langfuse request. A test hands in a request that answers in Langfuse's shape. */
export function createReadingLangfuse(request: LangfuseRequest): ReadingLangfuse {
  const unreadable = (what: string): { readonly ok: false; readonly message: string } => ({
    ok: false,
    message: `Langfuse answered ${what} in a shape nobody can read.`,
  });

  /** Every row of a paged listing, at most `MAX_PAGES` pages. */
  async function list<T>(path: string, filter: Record<string, string>, read: (row: unknown) => T | null): Promise<Read<T[]>> {
    const rows: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const search = new URLSearchParams({ ...filter, limit: String(PAGE_SIZE), page: String(page) });
      const answer = await request('GET', `${path}?${search.toString()}`);
      if (!answer.ok) return { ok: false, message: answer.message };
      if (!isRecord(answer.body) || !Array.isArray(answer.body.data)) return unreadable(path);
      const data: unknown[] = answer.body.data;
      for (const row of data) {
        const read_ = read(row);
        if (read_ !== null) rows.push(read_);
      }
      const meta = answer.body.meta;
      const totalPages = isRecord(meta) && typeof meta.totalPages === 'number' ? meta.totalPages : page;
      if (data.length === 0 || page >= totalPages) break;
    }
    return { ok: true, value: rows };
  }

  return {
    name: 'langfuse',
    scoreConfigs: () => list('/api/public/score-configs', {}, scoreConfigOf),

    async createScoreConfig(config) {
      const answer = await request('POST', '/api/public/score-configs', { ...config });
      if (!answer.ok) return answer;
      const created = scoreConfigOf(answer.body);
      return created === null ? unreadable('the new score config') : { ok: true, value: created };
    },

    queues: () => list('/api/public/annotation-queues', {}, queueOf),

    async createQueue(queue) {
      const answer = await request('POST', '/api/public/annotation-queues', { ...queue, scoreConfigIds: [...queue.scoreConfigIds] });
      if (!answer.ok) return answer;
      const created = queueOf(answer.body);
      return created === null ? unreadable('the new queue') : { ok: true, value: created };
    },

    queueItems: (queueId) =>
      list(`/api/public/annotation-queues/${encodeURIComponent(queueId)}/items`, {}, (row) =>
        isRecord(row) && typeof row.objectId === 'string' ? row.objectId : null,
      ),

    async addQueueItem(queueId, traceId) {
      const answer = await request('POST', `/api/public/annotation-queues/${encodeURIComponent(queueId)}/items`, {
        objectId: traceId,
        objectType: 'TRACE',
      });
      return answer.ok ? { ok: true, value: null } : answer;
    },

    scores: (query) =>
      list('/api/public/scores', { name: query.name, fromTimestamp: query.from.toISOString() }, (row) => {
        if (!isRecord(row) || typeof row.traceId !== 'string' || typeof row.timestamp !== 'string') return null;
        const value = scoreValue(row);
        return value === null ? null : { traceId: row.traceId, name: query.name, value, at: row.timestamp };
      }),

    traces: (query) =>
      list(
        '/api/public/traces',
        { name: query.name, fromTimestamp: query.from.toISOString(), orderBy: 'timestamp.asc' },
        (row) => (isRecord(row) && typeof row.id === 'string' && typeof row.timestamp === 'string' ? { id: row.id, at: row.timestamp } : null),
      ),

    async trace(id) {
      const answer = await request('GET', `/api/public/traces/${encodeURIComponent(id)}`);
      if (!answer.ok) return answer;
      const body = answer.body;
      if (!isRecord(body) || typeof body.id !== 'string' || typeof body.timestamp !== 'string') return unreadable('the trace');
      const scores = (Array.isArray(body.scores) ? body.scores : []).flatMap((row: unknown) => {
        if (!isRecord(row) || typeof row.name !== 'string') return [];
        const value = scoreValue(row);
        return value === null ? [] : [{ name: row.name, value }];
      });
      return {
        ok: true,
        value: {
          id: body.id,
          at: body.timestamp,
          input: text(body.input),
          intent: isRecord(body.metadata) ? text(body.metadata.intent) : null,
          scores,
        },
      };
    },
  };
}

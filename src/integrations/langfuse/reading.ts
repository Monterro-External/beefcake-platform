/**
 * Langfuse for the weekly reading of intent box traces (BCPLA-107): the score
 * configs that hold the mistake labels, the annotation queue the CSM reads,
 * and the traces and scores the scripts in `src/intent-reading/` read back.
 *
 * Built on the trace log's authenticated request (`createLangfuseRequest()`),
 * so it shares the keys, the timeout and the never-throws rule. Used only by
 * `npm run intent:reading`, run by a person; never by the site or a test.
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

/** The reading client on a Langfuse request. A test hands in a request that answers in Langfuse's shape. */
export function createReadingLangfuse(request: LangfuseRequest): ReadingLangfuse {
  throw new Error(`not implemented: ${typeof request}`);
}

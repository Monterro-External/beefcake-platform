/**
 * The reading client's fake: a Langfuse project in memory, with score configs,
 * annotation queues, traces and their scores. Tests seed it and read back what
 * a script created or added.
 */

import type {
  AnnotationQueue,
  ListedScore,
  Read,
  ReadTrace,
  ReadingLangfuse,
  ScoreConfig,
} from './reading';

/** A trace as the fake keeps it: its name, and the scores on it with when each was given. */
export interface FakeReadingTrace {
  readonly id: string;
  readonly name: string;
  readonly at: string;
  readonly input: string | null;
  readonly intent: string | null;
  readonly scores?: readonly { readonly name: string; readonly value: string; readonly at?: string }[];
}

export interface FakeReadingOptions {
  readonly traces?: readonly FakeReadingTrace[];
  readonly scoreConfigs?: readonly ScoreConfig[];
  readonly queues?: readonly AnnotationQueue[];
  /** Every call fails, like Langfuse being down. */
  readonly unavailable?: boolean;
}

export interface FakeReadingLangfuse extends ReadingLangfuse {
  readonly configsNow: readonly ScoreConfig[];
  readonly queuesNow: readonly AnnotationQueue[];
  /** Queue id to the trace ids in it, in the order added. */
  readonly itemsNow: Readonly<Record<string, readonly string[]>>;
  /** Every call that changed something, in order: `createScoreConfig wrong-intent`, `addQueueItem <id>`. */
  readonly writes: readonly string[];
}

const DOWN = { ok: false, message: 'The fake Langfuse is scripted to be unavailable.' } as const;

export function createFakeReadingLangfuse(options: FakeReadingOptions = {}): FakeReadingLangfuse {
  const traces = [...(options.traces ?? [])];
  const configs: ScoreConfig[] = [...(options.scoreConfigs ?? [])];
  const queues: AnnotationQueue[] = [...(options.queues ?? [])];
  const items: Record<string, string[]> = {};
  const writes: string[] = [];
  let next = 1;
  const id = (prefix: string): string => `${prefix}-${next++}`;
  const ok = <T>(value: T): Read<T> => ({ ok: true, value });
  const down = options.unavailable === true;

  return {
    name: 'fake-reading',
    get configsNow() {
      return configs;
    },
    get queuesNow() {
      return queues;
    },
    get itemsNow() {
      return items;
    },
    get writes() {
      return writes;
    },
    async scoreConfigs() {
      return down ? DOWN : ok([...configs]);
    },
    async createScoreConfig(config) {
      if (down) return DOWN;
      const created: ScoreConfig = { id: id('config'), isArchived: false, ...config };
      configs.push(created);
      writes.push(`createScoreConfig ${config.name}`);
      return ok(created);
    },
    async queues() {
      return down ? DOWN : ok([...queues]);
    },
    async createQueue(queue) {
      if (down) return DOWN;
      const created: AnnotationQueue = { id: id('queue'), ...queue, scoreConfigIds: [...queue.scoreConfigIds] };
      queues.push(created);
      writes.push(`createQueue ${queue.name}`);
      return ok(created);
    },
    async queueItems(queueId) {
      if (down) return DOWN;
      return ok([...(items[queueId] ?? [])]);
    },
    async addQueueItem(queueId, traceId) {
      if (down) return DOWN;
      if (!queues.some((queue) => queue.id === queueId)) return { ok: false, message: `No queue ${queueId}.` };
      (items[queueId] ??= []).push(traceId);
      writes.push(`addQueueItem ${traceId}`);
      return ok(null);
    },
    async scores(query) {
      if (down) return DOWN;
      const from = query.from.getTime();
      const listed: ListedScore[] = traces.flatMap((trace) =>
        (trace.scores ?? [])
          .filter((score) => score.name === query.name)
          .map((score) => ({ traceId: trace.id, name: score.name, value: score.value, at: score.at ?? trace.at }))
          .filter((score) => Date.parse(score.at) >= from),
      );
      return ok(listed);
    },
    async traces(query) {
      if (down) return DOWN;
      const from = query.from.getTime();
      return ok(
        traces
          .filter((trace) => trace.name === query.name && Date.parse(trace.at) >= from)
          .map((trace) => ({ id: trace.id, at: trace.at })),
      );
    },
    async trace(traceId) {
      if (down) return DOWN;
      const found = traces.find((trace) => trace.id === traceId);
      if (found === undefined) return { ok: false, message: `Langfuse answered 404.` };
      const read: ReadTrace = {
        id: found.id,
        at: found.at,
        input: found.input,
        intent: found.intent,
        scores: (found.scores ?? []).map((score) => ({ name: score.name, value: score.value })),
      };
      return ok(read);
    },
  };
}

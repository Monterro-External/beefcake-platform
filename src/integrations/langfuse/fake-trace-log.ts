/**
 * The trace log's fake: Langfuse in memory. It keeps what it was sent so a
 * test can read exactly what would have left the server, lists and deletes
 * like the real one, and can be told to be down or to throw.
 *
 * The default everywhere (`langfuseKeys()`); each `createIntegrations()` gets
 * an empty one, so in development a logged ask goes nowhere.
 */

import type { IntentTrace, TraceScore } from '@/domain/intent-log';
import type { StoredTrace, TraceEraseOutcome, TraceListOutcome, TraceLog, TraceLogOutcome } from '../types';

export interface FakeTraceLogOptions {
  /** Traces already there, as a retention test needs them. */
  readonly traces?: readonly StoredTrace[];
  /** Every call fails, like Langfuse being down. */
  readonly unavailable?: boolean;
  /** Every call rejects, which a real client never should: for testing that callers survive it. */
  readonly throws?: boolean;
}

export interface FakeTraceLog extends TraceLog {
  /** Every trace sent, in order, exactly as it would have left. */
  readonly sent: readonly IntentTrace[];
  /** The traces there now. */
  readonly stored: readonly StoredTrace[];
  /** The ids of each delete call, in order. */
  readonly deletes: readonly (readonly string[])[];
  /** Every score added, in order, exactly as it would have left. */
  readonly scores: readonly TraceScore[];
}

const DOWN = { ok: false, message: 'The fake trace log is scripted to be unavailable.' } as const;

export function createFakeTraceLog(options: FakeTraceLogOptions = {}): FakeTraceLog {
  const sent: IntentTrace[] = [];
  const deletes: string[][] = [];
  const scores: TraceScore[] = [];
  let stored: StoredTrace[] = [...(options.traces ?? [])];

  /** The scripted failure, if any. Inside an async method, so a scripted throw is a rejection. */
  const scripted = (): { readonly ok: false; readonly message: string } | null => {
    if (options.throws === true) throw new Error('The fake trace log is scripted to throw.');
    return options.unavailable === true ? DOWN : null;
  };

  return {
    name: 'fake-trace-log',
    get sent() {
      return sent;
    },
    get stored() {
      return stored;
    },
    get deletes() {
      return deletes;
    },
    get scores() {
      return scores;
    },
    async score(score): Promise<TraceLogOutcome> {
      const down = scripted();
      if (down !== null) return down;
      // Langfuse replaces a score with the same id; so does the fake.
      const index = scores.findIndex((kept) => kept.id === score.id);
      if (index === -1) scores.push(score);
      else scores[index] = score;
      return { ok: true };
    },
    async send(trace): Promise<TraceLogOutcome> {
      const down = scripted();
      if (down !== null) return down;
      sent.push(trace);
      stored.push({ id: trace.id, name: trace.name, at: trace.at, userId: trace.userId });
      return { ok: true };
    },
    async tracesBefore(query): Promise<TraceListOutcome> {
      const down = scripted();
      if (down !== null) return down;
      const before = query.before.getTime();
      return { ok: true, traces: stored.filter((trace) => trace.name === query.name && Date.parse(trace.at) < before) };
    },
    async deleteTraces(ids): Promise<TraceLogOutcome> {
      const down = scripted();
      if (down !== null) return down;
      deletes.push([...ids]);
      stored = stored.filter((trace) => !ids.includes(trace.id));
      return { ok: true };
    },
    async deleteTenantTraces(tenantId): Promise<TraceEraseOutcome> {
      const down = scripted();
      if (down !== null) return down;
      const ids = stored.filter((trace) => trace.userId === tenantId).map((trace) => trace.id);
      if (ids.length > 0) deletes.push(ids);
      stored = stored.filter((trace) => trace.userId !== tenantId);
      return { ok: true, deleted: ids.length };
    },
  };
}

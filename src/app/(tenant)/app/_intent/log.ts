/**
 * Logging an ask of the intent box to the trace log (Langfuse; ADR-0010).
 *
 * Two halves, on purpose. While the ask is answered a recorder only collects:
 * the model calls (`createIntegrations({ onIntentCall })`) and who the lookup
 * found (`AskInput.onLookup`). Nothing is sent. After the response the route
 * calls `log()` inside `after()`, which builds the masked trace (`askTrace()`)
 * and sends it. A log that fails, throws or is slow is dropped: it runs after
 * the answer has left and cannot change it.
 *
 * Logged: every ask the intent engine was called for, answered or not. Not
 * logged: an ask that never reached the engine (flag off, empty text, the
 * daily cap, the first-use notice) and one a newer ask replaced.
 */

import { randomUUID } from 'node:crypto';
import type { TenantScope } from '@/db/repositories/scope';
import { type LookedUp, type TraceScore, askTrace } from '@/domain/intent-log';
import type { IntentEngineCall, TraceLog } from '@/integrations';
import { type AskOutcome, MAX_ASK_TEXT } from './ask';
import type { NoticeUnacknowledged } from './opt-in';

export interface AskToSend {
  /** The scope the ask ran in: its tenant id files the trace, its actor is the staff user. */
  readonly scope: TenantScope;
  /** What staff typed, unmasked. */
  readonly text: string;
  /** The instant of the ask. */
  readonly at: Date;
  readonly outcome: AskOutcome | NoticeUnacknowledged;
  /** The engine's model versions (`integrations.intent.versions`). */
  readonly versions: Readonly<Record<string, string>>;
  readonly traceLog: TraceLog;
  /** The trace id. A random one unless a test names it. */
  readonly id?: string;
}

export interface AskRecorder {
  readonly onIntentCall: (call: IntentEngineCall) => void;
  readonly onLookup: (lookedUp: LookedUp) => void;
  /** Send what was recorded, masked. For `after()`: resolves whether or not anything was sent, never rejects. */
  log(ask: AskToSend): Promise<void>;
}

const NOBODY: LookedUp = { names: [], words: [] };

export function recordAsk(): AskRecorder {
  const calls: IntentEngineCall[] = [];
  let lookedUp = NOBODY;

  return {
    onIntentCall: (call) => {
      calls.push(call);
    },
    onLookup: (found) => {
      lookedUp = found;
    },
    async log(ask): Promise<void> {
      try {
        if (calls.length === 0 || 'notice' in ask.outcome || 'aborted' in ask.outcome) return;
        await ask.traceLog.send(
          askTrace({
            id: ask.id ?? randomUUID(),
            at: ask.at,
            tenantId: ask.scope.tenantId,
            staffUserId: ask.scope.actorId,
            text: ask.text.trim().slice(0, MAX_ASK_TEXT),
            lookedUp,
            answer: ask.outcome,
            calls,
            versions: ask.versions,
          }),
        );
      } catch {
        // Dropped: the log is never on the ask's path.
      }
    },
  };
}

/** Add one score to a trace, for `after()`: resolves whether or not it was written, never rejects. */
export async function sendScore(traceLog: TraceLog, score: TraceScore): Promise<void> {
  try {
    await traceLog.score(score);
  } catch {
    // Dropped: a score is never on the path of what staff did.
  }
}

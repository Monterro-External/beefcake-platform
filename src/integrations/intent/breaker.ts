/**
 * The circuit breaker around the decision model (ADR-0010). After 3 failures
 * or timeouts in a row it answers `unavailable` for 60 seconds without calling
 * the vendor; the rule itself is `src/domain/intent-limits.ts`.
 *
 * Only the decision model counts. A failure of the generative model leaves
 * typed details empty and nothing more, and an ask the client aborted is not a
 * failure at all.
 *
 * The state lives in the server process: `createIntegrations()` builds a new
 * engine on every call, so the engine cannot hold it. With several instances
 * each one learns about an outage on its own. It wraps the live engine only;
 * the fake's outages are scripted per request and must not leak into the next.
 */

import { type BreakerState, CLOSED_BREAKER, afterDecision, isBreakerOpen } from '@/domain/intent-limits';
import type { IntentEngine } from '../types';

/** The one mutable thing: the breaker's state now. */
export interface Breaker {
  state: BreakerState;
}

const holder = globalThis as typeof globalThis & { __beefcakeIntentBreaker?: Breaker };

/**
 * This server process's breaker. On `globalThis` because `next dev` can load a
 * module once per route, and each copy would otherwise count on its own.
 */
export function processBreaker(): Breaker {
  holder.__beefcakeIntentBreaker ??= { state: CLOSED_BREAKER };
  return holder.__beefcakeIntentBreaker;
}

export function withBreaker(
  engine: IntentEngine,
  breaker: Breaker = processBreaker(),
  // Time since a failure in this process, not a calendar question: the wall clock, not the pinned one.
  now: () => Date = () => new Date(),
): IntentEngine {
  return {
    name: engine.name,
    versions: engine.versions,

    async decide(request, signal) {
      if (isBreakerOpen(breaker.state, now())) {
        return { ok: false, reason: 'unavailable', message: 'The breaker is open: the decision model keeps failing.' };
      }
      const outcome = await engine.decide(request, signal);
      if (outcome.ok) breaker.state = afterDecision(breaker.state, 'answered', now());
      else if (outcome.reason === 'unavailable') breaker.state = afterDecision(breaker.state, 'failed', now());
      return outcome;
    },

    read: (request, signal) => engine.read(request, signal),
  };
}

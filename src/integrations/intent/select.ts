/**
 * Which intent engine runs, and the seam for watching its calls (ADR-0010).
 *
 * The fake is the default everywhere. The live clients need a deliberate
 * `INTENT_ENGINE=live` and both keys; the AppHost passes the keys in as secret
 * parameters. Keys are read from the environment here and nowhere else, and
 * never from the repo or from tenant settings.
 */

import type { IntentEngine, IntentEngineCall, IntentEngineFailure, IntentModel } from '../types';

export type IntentEnv = Readonly<Record<string, string | undefined>>;

export interface LiveIntentKeys {
  readonly typesafeKey: string;
  readonly grundenKey: string;
}

/** Both keys when the environment asks for the live engine and has them, else null: the fake. */
export function liveIntentKeys(env: IntentEnv): LiveIntentKeys | null {
  if (env.INTENT_ENGINE !== 'live') return null;
  const typesafeKey = env.TYPESAFE_API_KEY ?? '';
  const grundenKey = env.GRUNDEN_API_KEY ?? '';
  return typesafeKey === '' || grundenKey === '' ? null : { typesafeKey, grundenKey };
}

/**
 * The same engine, telling `onCall` about each call once it has finished. For
 * logging after the response: the observer runs after the outcome is known and
 * cannot change it, and one that throws is ignored.
 */
export function observeIntentEngine(engine: IntentEngine, onCall: (call: IntentEngineCall) => void): IntentEngine {
  async function observed<O extends { readonly ok: true; readonly tokens?: number | null } | IntentEngineFailure>(
    model: IntentModel,
    text: string,
    call: () => Promise<O>,
  ): Promise<O> {
    const started = performance.now();
    const outcome = await call();
    try {
      onCall({
        model,
        engine: engine.name,
        version: engine.versions[model],
        text,
        ok: outcome.ok,
        ...(outcome.ok ? { tokens: outcome.tokens ?? null } : { reason: outcome.reason, status: outcome.status }),
        elapsedMs: Math.round(performance.now() - started),
      });
    } catch {
      // Watching a call is never on the critical path.
    }
    return outcome;
  }

  return {
    name: engine.name,
    versions: engine.versions,
    decide: (request, signal) => observed('decide', request.text, () => engine.decide(request, signal)),
    read: (request, signal) => observed('read', request.text, () => engine.read(request, signal)),
  };
}

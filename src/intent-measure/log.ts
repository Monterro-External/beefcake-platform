/**
 * Where `npm run intent:measure` gets its Langfuse log from.
 *
 * The Langfuse client is BCPLA-98's, in `src/integrations/`; there is one
 * client, not two. Until it is wired in here this returns null, and the
 * measurement only runs with `--no-langfuse`. Wiring it is this one function:
 * build the client from `env` and return it as a `MeasureLog` (`./run`).
 */

import type { IntentEnv } from '@/integrations';
import type { MeasureLog } from './run';

export function measureLog(_env: IntentEnv): MeasureLog | null {
  return null;
}

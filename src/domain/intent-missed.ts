/**
 * Missed asks (BCPLA-117). Stub: replaced in the next commit.
 */

import { VIEW_MAP, type ViewEntry } from './intent-catalogue';
import type { TraceScore } from './intent-log';
import type { AskAnswer } from './intents';

export const MISSED_ASK_WINDOW_MS = 10_000;

export interface AnsweredAsk {
  readonly at: number;
  readonly userId: string;
  readonly answer: AskAnswer;
}

export interface PageOpened {
  readonly at: number;
  readonly userId: string;
  readonly path: string;
}

export function viewForPath(_path: string, _views: readonly ViewEntry[] = VIEW_MAP): ViewEntry | undefined {
  throw new Error('not implemented');
}

export function missedAsk(_ask: AnsweredAsk, _opened: PageOpened, _views: readonly ViewEntry[] = VIEW_MAP): string | null {
  throw new Error('not implemented');
}

export function missedScore(_traceId: string, _viewId: string): TraceScore {
  throw new Error('not implemented');
}

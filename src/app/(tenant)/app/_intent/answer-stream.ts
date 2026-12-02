/**
 * How one ask's answers travel from the route handler to the intent box: one
 * JSON object per line.
 *
 * Most asks have one answer. An ask with a new winner, or whose first intent
 * card has typed details, has more (ADR-0011): the intent cards on step 1's
 * answer, sent at once so the card opens; for a new winner, its fields while
 * the typed details are still read; and then the cards as answered in full.
 * The last line is the answer; an earlier one is only what to show meanwhile.
 *
 * Every line carries the id of the ask's trace (BCPLA-106), which the box sends
 * back with the usage event so the intent card's outcome lands on that trace.
 */

import type { AskAnswer } from '@/domain/intents';

export const ANSWER_STREAM_TYPE = 'application/x-ndjson; charset=utf-8';

/** An answer as the box gets it: with the id of the ask's trace, for the outcome score. */
export type TracedAnswer = AskAnswer & { readonly traceId?: string };

/** The answers an ask hands over before its last, as they come: the route sends each as a line. */
export interface MeanwhileAnswers {
  readonly hand: (answer: AskAnswer) => void;
  /** The next answer handed over, oldest first, or null once `done` settles with none left. */
  next(done: Promise<unknown>): Promise<AskAnswer | null>;
}

export function meanwhileAnswers(): MeanwhileAnswers {
  const handed: AskAnswer[] = [];
  let wake: (() => void) | null = null;
  return {
    hand(answer) {
      handed.push(answer);
      wake?.();
    },
    async next(done) {
      if (handed.length === 0) {
        const settled = done.then(
          () => undefined,
          () => undefined,
        );
        await Promise.race([settled, new Promise<void>((resolve) => (wake = resolve))]);
        wake = null;
      }
      return handed.shift() ?? null;
    },
  };
}

/** An answer with the ask's trace id, when it can have an outcome: only an available one carries it. */
export function tracedAnswer(answer: AskAnswer, traceId: string): TracedAnswer {
  return answer.available ? { ...answer, traceId } : answer;
}

/** One answer as it is sent: a line of its own, with the ask's trace id when it has one. */
export function answerLine(answer: AskAnswer, traceId?: string): string {
  return `${JSON.stringify(traceId === undefined ? answer : { ...answer, traceId })}\n`;
}

/** The answers of one ask, each as soon as its line is complete. */
export async function* readAnswers(response: Response): AsyncGenerator<TracedAnswer> {
  if (response.body === null) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  for (;;) {
    const { done, value } = await reader.read();
    pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = pending.split('\n');
    // The last piece is a line still arriving, or the whole answer when it was sent without a line end.
    pending = done ? '' : (lines.pop() ?? '');
    for (const line of lines) {
      if (line.trim() !== '') yield JSON.parse(line) as TracedAnswer;
    }
    if (done) return;
  }
}

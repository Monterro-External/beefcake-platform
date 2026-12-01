/**
 * How one ask's answers travel from the route handler to the intent box: one
 * JSON object per line.
 *
 * Most asks have one answer. An ask whose first intent card has typed details
 * has two: the intent cards as the decision model's answer gives them, sent at
 * once so the card opens, and then the same cards with the typed details read.
 * The last line is the answer; an earlier one is only what to show meanwhile.
 *
 * Every line carries the id of the ask's trace (BCPLA-106), which the box sends
 * back with the usage event so the intent card's outcome lands on that trace.
 */

import type { AskAnswer } from '@/domain/intents';

export const ANSWER_STREAM_TYPE = 'application/x-ndjson; charset=utf-8';

/** An answer as the box gets it: with the id of the ask's trace, for the outcome score. */
export type TracedAnswer = AskAnswer & { readonly traceId?: string };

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

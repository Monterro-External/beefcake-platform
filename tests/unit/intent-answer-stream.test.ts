/**
 * The answers of one ask on their way to the intent box: one per line, so the
 * intent card opens on the first while typed details are still being read.
 */

import { describe, expect, it } from 'vitest';
import { answerLine, readAnswers, tracedAnswer } from '@/app/(tenant)/app/_intent/answer-stream';
import type { AskAnswer } from '@/domain/intents';

const OPENED: AskAnswer = { available: true, cards: [] };
const UNAVAILABLE: AskAnswer = { available: false };

function responseOf(chunks: readonly string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
  );
}

async function answersOf(response: Response): Promise<AskAnswer[]> {
  const answers: AskAnswer[] = [];
  for await (const answer of readAnswers(response)) answers.push(answer);
  return answers;
}

describe('the answers of one ask', () => {
  it('are read one per line, in the order sent', async () => {
    expect(await answersOf(responseOf([answerLine(OPENED), answerLine(UNAVAILABLE)]))).toEqual([OPENED, UNAVAILABLE]);
  });

  it('are read whole when a line arrives in pieces, even inside a letter', async () => {
    const line = answerLine({ available: true, cards: [{ name: 'Träning' } as never] });
    const bytes = new TextEncoder().encode(line);
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          // Cut inside the two bytes of "ä".
          const cut = bytes.indexOf(0xc3) + 1;
          controller.enqueue(bytes.slice(0, cut));
          controller.enqueue(bytes.slice(cut));
          controller.close();
        },
      }),
    );
    expect(await answersOf(response)).toEqual([{ available: true, cards: [{ name: 'Träning' }] }]);
  });

  it('include a single answer sent as plain JSON, without a line end', async () => {
    expect(await answersOf(Response.json(OPENED))).toEqual([OPENED]);
  });

  it('are none when nothing was sent', async () => {
    expect(await answersOf(responseOf([]))).toEqual([]);
  });
});

describe('the trace id an answer carries to the box', () => {
  const TRACE = '0b5c8f9e-3a1d-4c2b-9e7f-6d5a4b3c2d1e';

  it('is on an available answer, as one body or as a line', async () => {
    expect(tracedAnswer(OPENED, TRACE)).toEqual({ ...OPENED, traceId: TRACE });
    expect(await answersOf(responseOf([answerLine(tracedAnswer(OPENED, TRACE))]))).toEqual([{ ...OPENED, traceId: TRACE }]);
  });

  it('is not on an unavailable answer: it can have no outcome', async () => {
    expect(tracedAnswer(UNAVAILABLE, TRACE)).toEqual(UNAVAILABLE);
    expect(await answersOf(responseOf([answerLine(tracedAnswer(UNAVAILABLE, TRACE))]))).toEqual([UNAVAILABLE]);
  });
});

/**
 * What the intent box shows meanwhile when a new winner has typed details
 * (BCPLA-110, ADR-0011): the card opens on step 1 with skeleton fields, its
 * fields arrive while the generative model still reads, and then the typed
 * details. The route sends each as a line of its own.
 */

import { describe, expect, it } from 'vitest';
import { meanwhileAnswers } from '@/app/(tenant)/app/_intent/answer-stream';
import type { AskAnswer } from '@/domain/intents';

const ONE: AskAnswer = { available: true, cards: [] };
const TWO: AskAnswer = { available: false };

describe('the answers an ask hands over meanwhile', () => {
  it('come out oldest first, then none once the ask is done', async () => {
    const meanwhile = meanwhileAnswers();
    meanwhile.hand(ONE);
    meanwhile.hand(TWO);
    const done = Promise.resolve();
    expect(await meanwhile.next(done)).toBe(ONE);
    expect(await meanwhile.next(done)).toBe(TWO);
    expect(await meanwhile.next(done)).toBeNull();
  });

  it('waits for the next one handed over while the ask is still going', async () => {
    const meanwhile = meanwhileAnswers();
    const next = meanwhile.next(new Promise(() => undefined));
    meanwhile.hand(ONE);
    expect(await next).toBe(ONE);
  });

  it('give none when the ask fails before handing anything over', async () => {
    const meanwhile = meanwhileAnswers();
    expect(await meanwhile.next(Promise.reject(new Error('down')))).toBeNull();
  });
});

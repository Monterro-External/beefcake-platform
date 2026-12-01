/**
 * What the intent box remembers while one task is typed: the intent cards each
 * text was answered with. Text already typed once shows its result at once, so
 * deleting text runs the stages backwards without waiting for the intent engine.
 *
 * The box forgets everything when a card is confirmed (the answers are out of
 * date) and when the text is emptied (the next task starts fresh). Nothing here
 * is saved anywhere: it lives and dies with the box.
 */

import type { IntentCard } from '@/domain/intents';

/** Values staff set by hand, by intent id and field id. They change the answer, so they are part of the key. */
type Pinned = Readonly<Record<string, Readonly<Record<string, string>>>>;

export interface AnswerMemory {
  /** The intent cards this text was answered with, or null when it was never answered. */
  recall(text: string, pinned: Pinned): readonly IntentCard[] | null;
  remember(text: string, pinned: Pinned, cards: readonly IntentCard[]): void;
  forget(): void;
}

/** One task is a few dozen pauses at most; beyond the limit the oldest answer goes. */
export const ANSWER_MEMORY_LIMIT = 50;

export function createAnswerMemory(limit: number = ANSWER_MEMORY_LIMIT): AnswerMemory {
  const answers = new Map<string, readonly IntentCard[]>();
  const keyFor = (text: string, pinned: Pinned): string => JSON.stringify([text, pinned]);
  return {
    recall: (text, pinned) => answers.get(keyFor(text, pinned)) ?? null,
    remember(text, pinned, cards) {
      const key = keyFor(text, pinned);
      answers.delete(key);
      answers.set(key, cards);
      for (const oldest of answers.keys()) {
        if (answers.size <= limit) break;
        answers.delete(oldest);
      }
    },
    forget: () => answers.clear(),
  };
}

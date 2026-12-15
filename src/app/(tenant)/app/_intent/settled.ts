/**
 * Where a confirmed intent card goes among the next answer's cards.
 *
 * After Confirm the box asks again with the same text, and the confirmed
 * intent card stays on screen with its result until the text changes. It
 * keeps the place it had at Confirm, so the screen does not reorder under
 * staff (AC4: most probable first); the next answer's other cards fill the
 * other places in their own order.
 */

/** A confirmed intent card as it was at Confirm, and its place then (0 is first). */
export interface Settled<C> {
  readonly card: C;
  readonly at: number;
}

export function withSettled<C extends { readonly intentId: string }>(
  cards: readonly C[],
  settled: Readonly<Record<string, Settled<C>>>,
): C[] {
  const pinned = Object.values(settled).sort((a, b) => a.at - b.at);
  const shown = cards.filter((card) => settled[card.intentId] === undefined);
  for (const { card, at } of pinned) shown.splice(Math.min(at, shown.length), 0, card);
  return shown;
}

/**
 * What the answer to a Confirm puts back in the box: its result, and the intent
 * card settled when it succeeded. Confirm runs on the server while staff go on
 * typing. Every change to the text starts a new task, deleting it included, so
 * a Confirm pressed in an earlier task is answered after its intent card was
 * closed (AC13): the answer brings nothing back, even when the same text was
 * typed again. What Confirm saved stays saved.
 *
 * `task` counts the changes to the text: the one at Confirm and the one now.
 */
export function confirmAnswered<C, R extends { readonly ok: boolean }>(
  confirmed: { readonly card: C; readonly at: number; readonly task: number },
  result: R,
  taskNow: number,
): { readonly result: R; readonly settled: Settled<C> | null } | null {
  if (confirmed.task !== taskNow) return null;
  return { result, settled: result.ok ? { card: confirmed.card, at: confirmed.at } : null };
}

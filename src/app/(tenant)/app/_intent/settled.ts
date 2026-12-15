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
 * Whether the answer to a Confirm still belongs to what is in the box. Confirm
 * runs on the server while staff go on typing; when the text was deleted or
 * changed meanwhile, the intent card was closed (AC13) and its answer does not
 * bring it back. What Confirm saved stays saved.
 */
export function answersTheText(textAtConfirm: string, textNow: string): boolean {
  return textAtConfirm.trim() === textNow.trim();
}

/**
 * The completion: the greyed rest of the most probable intent, shown in the
 * intent box after what staff typed. Pure and worked out in the browser on
 * every keystroke, so it is on screen long before the intent engine answers.
 */

/**
 * The rest of the first name the typed text starts, ignoring case; empty when
 * no name starts with it or one is already typed in full. `names` is most
 * probable first: the intent cards on screen, then the other intents the role
 * may do.
 */
export function completionFor(typed: string, names: readonly string[]): string {
  if (typed === '') return '';
  const start = typed.toLowerCase();
  const name = names.find((candidate) => candidate.toLowerCase().startsWith(start));
  return name === undefined ? '' : name.slice(typed.length);
}

/**
 * The intent the completion predicts: the first whose name the typed text
 * starts, ignoring case, or that is typed in full. Its area is the first stage
 * of the intent card, shown while the intent engine has not answered yet.
 */
export function predictedIntent<I extends { readonly name: string }>(typed: string, intents: readonly I[]): I | null {
  if (typed === '') return null;
  const start = typed.toLowerCase();
  return intents.find((intent) => intent.name.toLowerCase().startsWith(start)) ?? null;
}

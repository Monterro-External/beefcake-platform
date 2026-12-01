/**
 * The intent box's keys. Pure, so the box's key handling is one place to read:
 * ⌘K or Ctrl+K puts the cursor in the box from anywhere on a tenant page, Tab
 * accepts the completion and Enter acts on the first intent card.
 */

export interface KeyPress {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey?: boolean;
  readonly shiftKey?: boolean;
}

export function isFocusShortcut(press: KeyPress): boolean {
  return (press.metaKey || press.ctrlKey) && press.key.toLowerCase() === 'k';
}

function unmodified(press: KeyPress): boolean {
  return !press.metaKey && !press.ctrlKey && press.altKey !== true && press.shiftKey !== true;
}

/** Tab on its own accepts the completion, when there is one. Shift+Tab moves back as ever. */
export function isAcceptKey(press: KeyPress): boolean {
  return press.key === 'Tab' && unmodified(press);
}

/** Enter on its own acts on the first intent card. */
export function isActKey(press: KeyPress): boolean {
  return press.key === 'Enter' && unmodified(press);
}

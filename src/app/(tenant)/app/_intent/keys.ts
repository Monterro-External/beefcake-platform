/**
 * The intent box's keys. Pure, so the box's key handling is one place to read:
 * ⌘K or Ctrl+K puts the cursor in the box from anywhere on a tenant page.
 */

export interface KeyPress {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
}

export function isFocusShortcut(press: KeyPress): boolean {
  return (press.metaKey || press.ctrlKey) && press.key.toLowerCase() === 'k';
}

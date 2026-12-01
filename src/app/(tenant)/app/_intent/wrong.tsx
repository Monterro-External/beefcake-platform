'use client';

/** "Wrong?" and the thanks after it (BCPLA-116). Not implemented yet. */

export const WRONG_LABEL = '';
export const THANKS_TEXT = '';

export function WrongButton({ onReport }: { onReport: () => void }): never {
  void onReport;
  throw new Error('not implemented');
}

export function ReportedThanks(): never {
  throw new Error('not implemented');
}

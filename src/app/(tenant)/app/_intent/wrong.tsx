'use client';

/**
 * "Wrong?" and the thanks after it (BCPLA-116): staff, or a CSM sitting with
 * them, pass on a mistake of the intent box in one click.
 *
 * `WrongButton` is the quiet text button at the foot of an intent card (and of
 * a view link, BCPLA-112): put it in the `footer` of the `Card` it belongs to.
 * While the card's Confirm is on its way it is disabled, so a card is never
 * both confirmed and reported. Pressing it is the caller's to handle: close the card or link, send the
 * reported dismissal (`UsageTracker.reported()`), and show `ReportedThanks`
 * under the intent box until staff type again.
 *
 * Both are drawn from the design-system pieces the intent box already has
 * (`Button`, `Card`), on its tokens; nothing new in `src/components/ui`.
 */

import { Button, Card } from '@/components/ui';

export const WRONG_LABEL = 'Wrong?';
export const THANKS_TEXT = "Thanks, we'll look at it.";

/** The quiet text button that reports the card or link it sits under as wrong. */
export function WrongButton({ onReport, disabled = false }: { onReport: () => void; disabled?: boolean }) {
  return (
    <Button
      variant="ghost"
      className="-mx-2.5 -my-1.5 text-xs font-normal text-ink-muted"
      disabled={disabled}
      onClick={onReport}
    >
      {WRONG_LABEL}
    </Button>
  );
}

/** Where the intent cards were, after Wrong?: a thanks, read out as a status. */
export function ReportedThanks() {
  return (
    <div className="lg:w-1/2">
      <Card floating>
        <p role="status">{THANKS_TEXT}</p>
      </Card>
    </div>
  );
}

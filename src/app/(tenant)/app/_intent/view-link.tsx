'use client';

/**
 * The view link (BCPLA-112, ADR-0011): when no intent card opens, the intent
 * box may offer one link to a view, "Open " plus the view's name as the nav
 * shows it, where the first intent card would be. Enter follows it, as a click
 * does; following it leaves the intent box (`onLeave`) and records nothing.
 *
 * "Wrong?" sits at its foot, as on an intent card (`wrong.tsx`); pressing it is
 * the box's to handle: the link closes and staff are thanked.
 *
 * Drawn from the pieces the intent box already has (`Card`, a text link as in
 * an intent card's answer); nothing new in `src/components/ui`.
 */

import Link from 'next/link';
import { Card } from '@/components/ui';
import type { ViewLink } from '@/domain/intents';
import { WrongButton } from './wrong';

/** "Open " plus the view's name: the words on screen (docs/domain-glossary.md, Words on screen). */
export function viewLinkLabel(link: Pick<ViewLink, 'name'>): string {
  return `Open ${link.name}`;
}

export function ViewLinkView({ link, onLeave, onReport }: { link: ViewLink; onLeave: () => void; onReport: () => void }) {
  return (
    <div role="region" aria-label="View link" className="lg:w-1/2">
      <Card title={link.area} floating footer={<WrongButton onReport={onReport} />}>
        <Link href={link.href} className="font-medium text-accent" onClick={onLeave}>
          {viewLinkLabel(link)}
        </Link>
      </Card>
    </div>
  );
}

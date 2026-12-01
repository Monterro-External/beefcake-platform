'use client';

/**
 * What a know intent card answers with, drawn from its shape alone: figures as
 * a definition list, a list as its summary and one row per match, and under
 * either the links the answer carries. Nothing here knows which intent it is
 * drawing.
 *
 * Every row and link is a real link to a page of the tenant surface. Following
 * one leaves the intent box (`onLeave`), so the cards do not lie over the page
 * staff asked for.
 */

import Link from 'next/link';
import { DefinitionList } from '@/components/ui';
import type { CardAnswer } from '@/domain/intents';

export function AnswerView({ answer, onLeave }: { answer: CardAnswer; onLeave: () => void }) {
  return (
    <div className="mt-3 space-y-3">
      {answer.kind === 'figures' ? (
        <DefinitionList items={answer.figures.map((figure) => ({ label: figure.label, value: figure.value }))} />
      ) : (
        <>
          <p>{answer.summary}</p>
          {answer.rows.length > 0 && (
            <ul className="divide-y divide-line-soft">
              {answer.rows.map((row, index) => (
                <li key={row.href ?? index} className="py-1.5">
                  {row.href === null ? (
                    <span className="font-medium">{row.label}</span>
                  ) : (
                    <Link href={row.href} className="font-medium text-accent" onClick={onLeave}>
                      {row.label}
                    </Link>
                  )}
                  {row.detail !== null && <div className="text-ink-muted">{row.detail}</div>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {answer.links.length > 0 && (
        <div className="flex flex-wrap gap-4">
          {answer.links.map((link) => (
            <Link key={link.href} href={link.href} className="font-medium text-accent" onClick={onLeave}>
              {link.label}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

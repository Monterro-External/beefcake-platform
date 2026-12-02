/**
 * What "Wrong?" must not leave open (BCPLA-116, BCPLA-112, Spec BCPLA-101 AC6:
 * "Pressing it closes the card or link"): once the thanks shows, Enter in the
 * intent box follows no view link and moves to no intent card; and a card
 * whose Confirm is on its way cannot also be reported.
 *
 * The rest (the reported view link not coming back while the next ask is on
 * its way, Wrong? disabled during a slow Confirm) is in
 * tests/e2e/intent-catalogue/wrong-guards.spec.ts.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { type UnderTheBox, enterAct } from '@/app/(tenant)/app/_intent/keys';
import { WrongButton } from '@/app/(tenant)/app/_intent/wrong';

function under(over: Partial<UnderTheBox> = {}): UnderTheBox {
  return { reported: false, cards: 0, view: false, ...over };
}

describe('Enter in the intent box', () => {
  it('follows the view link when no intent card is open', () => {
    expect(enterAct(under({ view: true }))).toBe('follow-view');
  });

  it('moves to the first intent card when one is open, view link or not', () => {
    expect(enterAct(under({ cards: 1 }))).toBe('first-card');
    expect(enterAct(under({ cards: 2, view: true }))).toBe('first-card');
  });

  it('does nothing after Wrong? on the view link: the reported link is closed', () => {
    expect(enterAct(under({ view: true, reported: true }))).toBe('nothing');
  });

  it('does nothing after Wrong? on an intent card: the cards are closed', () => {
    expect(enterAct(under({ cards: 1, reported: true }))).toBe('nothing');
  });

  it('does nothing with neither an intent card nor a view link', () => {
    expect(enterAct(under())).toBe('nothing');
  });
});

describe('Wrong? while a Confirm is on its way', () => {
  it('cannot be pressed', () => {
    const markup = renderToStaticMarkup(createElement(WrongButton, { onReport: () => undefined, disabled: true }));
    expect(markup).toMatch(/^<button type="button"[^>]*disabled=""[^>]*>Wrong\?<\/button>$/);
  });

  it('can be pressed otherwise', () => {
    const markup = renderToStaticMarkup(createElement(WrongButton, { onReport: () => undefined, disabled: false }));
    expect(markup).not.toContain('disabled=""');
  });
});

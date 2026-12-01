import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Card, Chip, Completion, FOCUS_RING, FocusRing, Skeleton } from '@/components/ui';

// The design-system pieces the intent box is drawn with (BCPLA-87). Vitest runs
// in node, so the components are checked through the markup they render and the
// motion rules through the stylesheet that carries them.

const stylesheet = readFileSync(new URL('../../src/app/globals.css', import.meta.url), 'utf8');
const tokens = JSON.parse(
  readFileSync(new URL('../../tokens/tokens.json', import.meta.url), 'utf8'),
) as { motion?: Record<string, { $value: unknown; $type: string }> };

/** The body of the first block that follows `opener` in the stylesheet. */
function block(opener: string): string {
  const start = stylesheet.indexOf(opener);
  if (start === -1) return '';
  let depth = 0;
  for (let at = stylesheet.indexOf('{', start); at < stylesheet.length; at += 1) {
    if (stylesheet[at] === '{') depth += 1;
    if (stylesheet[at] === '}') depth -= 1;
    if (depth === 0) return stylesheet.slice(start, at + 1);
  }
  return '';
}

describe('motion tokens', () => {
  it('the stylesheet declares the two durations and the one easing of decision card 9', () => {
    const theme = block('@theme');
    expect(theme).toMatch(/--transition-duration-motion-fast:\s*120ms;/);
    expect(theme).toMatch(/--transition-duration-motion-base:\s*200ms;/);
    expect(theme).toMatch(/--ease-out:\s*ease-out;/);
  });

  it('tokens.json carries the same three motion tokens', () => {
    expect(tokens.motion).toMatchObject({
      'motion-fast': { $value: '120ms', $type: 'duration' },
      'motion-base': { $value: '200ms', $type: 'duration' },
      'ease-out': { $value: [0, 0, 0.58, 1], $type: 'cubicBezier' },
    });
    expect(Object.keys(tokens.motion ?? {})).toHaveLength(3);
  });

  it('the skeleton pulse moves only between two existing grey tokens', () => {
    const keyframes = block('@keyframes skeleton-pulse');
    const colours = [...keyframes.matchAll(/var\((--color-[a-z-]+)\)/g)].map((match) => match[1]);
    expect(colours).toEqual(['--color-line-soft', '--color-line']);
    expect(keyframes).not.toMatch(/oklch|#[0-9a-f]{3,8}\b|opacity|transform/i);
  });
});

describe('reduced motion', () => {
  const reduced = block('@media (prefers-reduced-motion: reduce)');

  it('switches every animation and transition off, pseudo-elements included', () => {
    expect(reduced).toMatch(/\*,\s*::before,\s*::after\s*\{/);
    expect(reduced).toMatch(/animation:\s*none\s*!important;/);
    expect(reduced).toMatch(/transition:\s*none\s*!important;/);
  });

  it('leaves the skeleton a still grey block: its grey does not depend on the animation', () => {
    const html = renderToStaticMarkup(createElement(Skeleton));
    expect(html).toContain('bg-line-soft');
    expect(html).toContain('animate-skeleton-pulse');
    expect(block('@keyframes skeleton-pulse')).toMatch(/from\s*\{\s*background-color:\s*var\(--color-line-soft\)/);
  });
});

describe('Skeleton', () => {
  it('announces itself as working when it has nothing to read', () => {
    const html = renderToStaticMarkup(createElement(Skeleton));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Working it out"');
  });

  it('reads its text instead when it is given one', () => {
    const html = renderToStaticMarkup(
      createElement(Skeleton, null, '7 members match, type more of the name'),
    );
    expect(html).toContain('7 members match, type more of the name');
    expect(html).not.toContain('aria-label');
  });
});

describe('Chip', () => {
  it('is a button that does not submit the form around it', () => {
    const html = renderToStaticMarkup(createElement(Chip, null, 'Anna Berg'));
    expect(html).toMatch(/^<button type="button"/);
    expect(html).toContain('Anna Berg');
  });

  it('says whether it is the chosen one', () => {
    const open = renderToStaticMarkup(createElement(Chip, null, 'Anna Berg'));
    const chosen = renderToStaticMarkup(createElement(Chip, { selected: true }, 'Anna Berg'));
    expect(open).toContain('aria-pressed="false"');
    expect(chosen).toContain('aria-pressed="true"');
    expect(chosen).toContain('bg-accent');
    expect(open).not.toContain('bg-accent ');
  });

  it('passes button attributes through and shows the focus ring', () => {
    const html = renderToStaticMarkup(createElement(Chip, { disabled: true, value: 'mem_1' }, 'Anna'));
    expect(html).toContain('disabled=""');
    expect(html).toContain('value="mem_1"');
    for (const name of FOCUS_RING.split(' ')) expect(html).toContain(name);
  });
});

describe('Completion', () => {
  it('shows the rest greyed after the typed text, which keeps its width but is not drawn twice', () => {
    const html = renderToStaticMarkup(
      createElement(Completion, { typed: 'Fre', rest: 'eze a subscription' }),
    );
    expect(html).toMatch(/<span class="invisible">Fre<\/span><span class="text-ink-muted">eze a subscription<\/span>/);
  });

  it('is hidden from assistive technology and never takes a click from the box under it', () => {
    const html = renderToStaticMarkup(createElement(Completion, { typed: 'Fre', rest: 'eze' }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('pointer-events-none');
    expect(html).toContain('whitespace-pre');
  });

  it('renders nothing when there is nothing left to complete', () => {
    expect(renderToStaticMarkup(createElement(Completion, { typed: 'Freeze', rest: '' }))).toBe('');
  });
});

describe('focus ring', () => {
  it('is drawn in the accent colour, on keyboard focus only', () => {
    expect(FOCUS_RING).toContain('focus-visible:outline-accent');
    expect(FOCUS_RING).not.toMatch(/(?:^|\s)focus:/);
  });

  it('FocusRing rings its box when a control inside it has keyboard focus', () => {
    const html = renderToStaticMarkup(createElement(FocusRing, null, 'box'));
    expect(html).toContain('has-[:focus-visible]:outline-accent');
    expect(html).toContain('outline-transparent');
    expect(html).toContain('>box</div>');
  });

  it('never animates', () => {
    const html = renderToStaticMarkup(createElement(FocusRing, null, 'box'));
    expect(`${html} ${FOCUS_RING}`).not.toMatch(/transition|animate|duration/);
  });
});

describe('a card floating over the page', () => {
  it('the stylesheet and tokens.json declare one overlay shadow', () => {
    expect(block('@theme')).toMatch(/--shadow-overlay:/);
    const shadow = (JSON.parse(readFileSync(new URL('../../tokens/tokens.json', import.meta.url), 'utf8')) as {
      shadow?: Record<string, { $type: string }>;
    }).shadow;
    expect(shadow?.overlay?.$type).toBe('shadow');
  });

  it('is lifted off the page with the overlay shadow and an accent border, where a page card is flat', () => {
    const floating = renderToStaticMarkup(Card({ floating: true, children: 'x' }));
    expect(floating).toContain('shadow-overlay');
    expect(floating).toContain('border-accent-line');
    expect(floating).not.toMatch(/\bborder-line\b(?!-)/);
    const flat = renderToStaticMarkup(Card({ children: 'x' }));
    expect(flat).not.toContain('shadow-overlay');
  });
});

describe('the intent box', () => {
  const source = (file: string) =>
    readFileSync(new URL(`../../src/app/(tenant)/app/_intent/${file}`, import.meta.url), 'utf8');

  it('floats every card it lays over the page: intent cards, the notice, waiting and gave-up', () => {
    const cards = ['intent-card.tsx', 'intent-box.tsx'].flatMap((file) => source(file).match(/<Card\b[^>]*>/g) ?? []);
    expect(cards.length).toBeGreaterThanOrEqual(4);
    expect(cards.filter((tag) => !/\bfloating\b/.test(tag))).toEqual([]);
  });

  it('lifts the stacked title rows of closed intent cards the same way', () => {
    // The classes of the button that carries aria-expanded={false}, in any order.
    const row = /aria-expanded=\{false\}[\s\S]*?className=\{([\s\S]*?)\}\s*onClick/.exec(source('intent-box.tsx'))?.[1] ?? '';
    expect(row).toContain('border-accent-line');
    expect(row).toContain('shadow-overlay');
  });
});

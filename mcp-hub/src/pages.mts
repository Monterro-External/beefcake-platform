// The hub's own pages, in Beefcake's look: the status page and the skill
// preview share one shell. Everything a system sends is escaped before it is
// written into a page; the only tags are the ones built here.

export const escapeHtml = (text: string): string =>
    text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char);

/**
 * Beefcake's tokens, copied from src/app/globals.css, and the site's Card,
 * Table, DefinitionList and Badge from src/components/ui in plain CSS: the hub
 * is its own small server and loads nothing from the site. Light only, as the
 * design system is.
 */
const STYLE = `
  :root {
    color-scheme: light;
    --ink: oklch(0.22 0.01 250);
    --ink-muted: oklch(0.48 0.012 250);
    --line: oklch(0.9 0.005 250);
    --line-soft: oklch(0.945 0.003 250);
    --surface: oklch(0.99 0.002 250);
    --surface-raised: oklch(1 0 0);
    --accent: oklch(0.52 0.14 250);
    --font-sans: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  * { box-sizing: border-box; }
  html, body { background: var(--surface); color: var(--ink); }
  body { margin: 0; font: 14px/1.5 var(--font-sans); -webkit-font-smoothing: antialiased; }
  h1, h2, h3, p, dl, dd, ul, ol { margin: 0; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  code { font: 12px/1.5 var(--font-mono); }

  .bar { border-bottom: 1px solid var(--line); background: var(--surface-raised); }
  .bar > div, main { max-width: 960px; margin: 0 auto; padding: 0 24px; }
  .bar > div { display: flex; align-items: center; gap: 12px; height: 48px; }
  .brand { font-weight: 600; letter-spacing: -0.025em; color: var(--ink); }
  main { padding-top: 24px; padding-bottom: 32px; }
  main > h1 { font-size: 20px; line-height: 28px; font-weight: 600; }
  main > h1 + p { margin-top: 4px; }
  .muted { color: var(--ink-muted); }

  .card { margin-top: 16px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface-raised); }
  .card > header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; border-bottom: 1px solid var(--line); }
  .label { font-size: 12px; line-height: 16px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.025em; color: var(--ink-muted); }
  .card > .body { padding: 12px 16px; }
  .card > .flush { overflow-x: auto; }
  .badge { display: inline-flex; align-items: center; border-radius: 4px; padding: 2px 6px; font-size: 12px; line-height: 16px; font-weight: 500; white-space: nowrap; background: var(--line-soft); }

  dl { display: grid; grid-template-columns: auto 1fr; column-gap: 24px; row-gap: 6px; }
  dt { color: var(--ink-muted); }

  table { border-collapse: collapse; width: 100%; text-align: left; }
  thead { border-bottom: 1px solid var(--line); font-size: 12px; line-height: 16px; text-transform: uppercase; letter-spacing: 0.025em; color: var(--ink-muted); }
  th { padding: 8px 16px; font-weight: 500; white-space: nowrap; }
  td { padding: 8px 16px; vertical-align: top; }
  tbody tr { border-bottom: 1px solid var(--line-soft); }
  tbody tr:last-child { border-bottom: 0; }

  /* A skill's text, as a chat reads it. */
  .prose { max-width: 68ch; }
  .prose > * + * { margin-top: 12px; }
  .prose h1 { font-size: 20px; line-height: 28px; font-weight: 600; }
  .prose h2 { margin-top: 20px; font-size: 14px; font-weight: 600; }
  .prose h3 { font-size: 14px; font-weight: 500; }
  .prose ul, .prose ol { padding-left: 20px; }
  .prose li + li { margin-top: 4px; }
  .prose code { border-radius: 4px; padding: 1px 4px; background: var(--line-soft); }
`;

/** One of the hub's pages: the bar with the wordmark, then `body`. `back` adds the way home. */
export function pageShell(title: string, body: string, back = false): string {
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style></head><body>
<div class="bar"><div><a class="brand" href="/">Beefcake</a><span class="muted">MCP hub</span>${back ? '<span class="muted">/</span><a href="/">Systems</a>' : ''}</div></div>
<main>${body}</main>
</body></html>`;
}

/** Bold and code inside a line. The line is escaped first, so only these two tags can come out. */
const inline = (text: string): string =>
    escapeHtml(text)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

/**
 * The Markdown a skill is written in, as HTML: headings, paragraphs, lists,
 * bold and code. Anything else is shown as the text it is.
 */
export function renderMarkdown(markdown: string): string {
    const html: string[] = [];
    let paragraph: string[] = [];
    let list: { tag: 'ul' | 'ol'; items: string[] } | undefined;
    const closeParagraph = (): void => {
        if (paragraph.length > 0) html.push(`<p>${inline(paragraph.join(' '))}</p>`);
        paragraph = [];
    };
    const closeList = (): void => {
        if (list !== undefined) html.push(`<${list.tag}>${list.items.map((item) => `<li>${inline(item)}</li>`).join('')}</${list.tag}>`);
        list = undefined;
    };

    for (const line of markdown.split('\n')) {
        const heading = /^(#{1,3})\s+(.*)$/.exec(line);
        const item = /^\s*(?:([-*])|\d+\.)\s+(.*)$/.exec(line);
        if (line.trim() === '') {
            closeParagraph();
            closeList();
        } else if (heading !== null) {
            closeParagraph();
            closeList();
            const level = heading[1]?.length ?? 1;
            html.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`);
        } else if (item !== null) {
            closeParagraph();
            const tag = item[1] === undefined ? 'ol' : 'ul';
            if (list !== undefined && list.tag !== tag) closeList();
            list ??= { tag, items: [] };
            list.items.push(item[2] ?? '');
        } else if (list !== undefined && /^\s+/.test(line)) {
            // An indented line carries on the item above it.
            list.items[list.items.length - 1] += ` ${line.trim()}`;
        } else {
            closeList();
            paragraph.push(line.trim());
        }
    }
    closeParagraph();
    closeList();
    return html.join('\n');
}

export interface SkillPreview {
    system: string;
    uri: string;
    name: string;
    description: string;
    /** Every file the skill publishes, with its size in bytes where the system says. */
    files: { uri: string; size?: number }[];
    /** `SKILL.md` after its frontmatter. */
    body: string;
}

/** A skill as a chat gets it: what it is offered by (name and description), then what it reads when it uses it. */
export function skillPage(skill: SkillPreview): string {
    const files = skill.files
        .map((file) => `<tr><td><code>${escapeHtml(file.uri)}</code></td><td>${file.size === undefined ? '' : `${file.size.toLocaleString('en-GB')} bytes`}</td></tr>`)
        .join('');
    return pageShell(
        `${skill.name} · Beefcake MCP hub`,
        `<h1>${escapeHtml(skill.name)}</h1>
<p class="muted"><code>${escapeHtml(skill.uri)}</code></p>
<section class="card"><header><h2 class="label">What a chat is told up front</h2><span class="badge">${escapeHtml(skill.system)}</span></header>
<div class="body"><dl><dt>Name</dt><dd>${escapeHtml(skill.name)}</dd><dt>Description</dt><dd>${escapeHtml(skill.description)}</dd></dl></div></section>
<section class="card"><header><h2 class="label">What it reads when it uses the skill</h2></header>
<div class="body"><div class="prose">${renderMarkdown(skill.body)}</div></div></section>
<section class="card"><header><h2 class="label">Files</h2></header>
<div class="flush"><table><thead><tr><th>File</th><th>Size</th></tr></thead><tbody>${files}</tbody></table></div></section>`,
        true,
    );
}

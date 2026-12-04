/**
 * The shared section model behind every audit report file, and its two
 * renderers. README.md, index.html and plan.md are all built from the same
 * sections, so the Markdown and the HTML always say the same thing.
 *
 * Rendering is code only, never a session. The HTML is one static file:
 * inline CSS, no scripts, no external fonts, stylesheets or images, and all
 * text escaped. Links to findings are in-page anchors (the finding's stable
 * id); the only outside links are reference sources, as plain anchors.
 */

import type { AuditFinding, FindingPriority } from './schemas';

/** A piece of running text: plain, a link to a finding (by id) or a link to an outside source. */
export type Inline =
  | string
  | { text: string; anchor: string }
  | { text: string; url: string }
  | { code: string };

/** A table cell: one inline or several. */
export type Cell = Inline | Inline[];

const cellParts = (c: Cell): Inline[] => (Array.isArray(c) ? c : [c]);

export interface FindingExcerpt {
  /** 1-based line number of the first excerpt line, or null when the lines are the cited excerpt itself. */
  start: number | null;
  lines: string[];
  /** The cited line within `lines` (0-based), or null. */
  mark: number | null;
}

export interface FindingCard {
  id: string;
  title: string;
  /** "file:line" (or just the file). */
  where: string;
  excerpt: FindingExcerpt;
  /** Label/value rows (classification, owner, why, ...). */
  facts: Array<[string, Inline[]]>;
}

export type Block =
  | { kind: 'p'; parts: Inline[] }
  | { kind: 'list'; items: Inline[][] }
  | { kind: 'table'; head: string[]; rows: Cell[][] }
  | { kind: 'finding'; card: FindingCard }
  | { kind: 'sub'; title: string; id?: string };

export interface Section {
  id: string;
  title: string;
  blocks: Block[];
}

export interface Document {
  title: string;
  /** Lines under the title (target, commit, date). */
  meta: string[];
  sections: Section[];
}

// ---------------------------------------------------------------- Markdown

/** Escapes characters Markdown (and the HTML GitHub allows in it) would interpret. */
export function mdEscape(text: string): string {
  return text.replace(/([\\`*_[\]<>|#])/g, '\\$1').replace(/\r?\n/g, ' ');
}

function mdCode(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(s => s.length));
  const fence = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text.replace(/\r?\n/g, ' ')}${pad}${fence}`;
}

export interface MdOptions {
  /** Prefix for finding anchors: '' in README.md, 'README.md' in plan.md. */
  anchorFile?: string;
}

function mdInline(parts: Inline[], opts: MdOptions): string {
  return parts.map(p => {
    if (typeof p === 'string') return mdEscape(p);
    if ('code' in p) return mdCode(p.code);
    if ('anchor' in p) return `[${mdEscape(p.text)}](${opts.anchorFile ?? ''}#${p.anchor})`;
    return `[${mdEscape(p.text)}](<${p.url.replace(/[<>\s]/g, '')}>)`;
  }).join('');
}

function mdFence(lines: string[]): string {
  const body = lines.join('\n');
  const longest = Math.max(2, ...(body.match(/`+/g) ?? []).map(s => s.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}\n${body}\n${fence}`;
}

function excerptLines(ex: FindingExcerpt): string[] {
  const width = ex.start === null ? 0 : String(ex.start + ex.lines.length - 1).length;
  return ex.lines.map((l, i) => {
    if (ex.start === null) return l;
    const n = String(ex.start + i).padStart(width, ' ');
    return `${i === ex.mark ? '>' : ' '} ${n} | ${l}`;
  });
}

function mdBlock(b: Block, opts: MdOptions): string {
  switch (b.kind) {
    case 'p': return mdInline(b.parts, opts);
    case 'sub': return `${b.id ? `<a id="${b.id}"></a>\n` : ''}### ${mdEscape(b.title)}`;
    case 'list': return b.items.length ? b.items.map(i => `- ${mdInline(i, opts)}`).join('\n') : '_None._';
    case 'table': {
      if (!b.rows.length) return '_None._';
      const head = `| ${b.head.map(mdEscape).join(' | ')} |\n| ${b.head.map(() => '---').join(' | ')} |`;
      return `${head}\n${b.rows.map(r => `| ${r.map(c => mdInline(cellParts(c), opts)).join(' | ')} |`).join('\n')}`;
    }
    case 'finding': {
      const c = b.card;
      const out = [
        `<a id="${c.id}"></a>`,
        `#### ${mdEscape(c.title)}`,
        '',
        `${mdCode(c.where)} · id ${mdCode(c.id)}`,
        '',
        mdFence(excerptLines(c.excerpt)),
        '',
        ...c.facts.map(([k, v]) => `- **${mdEscape(k)}:** ${mdInline(v, opts)}`),
      ];
      return out.join('\n');
    }
  }
}

export function renderMarkdownDoc(doc: Document, opts: MdOptions = {}): string {
  const out: string[] = [`# ${mdEscape(doc.title)}`, '', ...doc.meta.map(m => `${mdEscape(m)}  `), ''];
  for (const s of doc.sections) {
    out.push(`<a id="${s.id}"></a>`, `## ${mdEscape(s.title)}`, '');
    for (const b of s.blocks) out.push(mdBlock(b, opts), '');
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

// ---------------------------------------------------------------- HTML

export function htmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http(s) URLs become links; anything else is shown as text. */
function safeUrl(url: string): string | null {
  return /^https?:\/\/[^\s"'<>]+$/i.test(url) ? url : null;
}

function htmlInline(parts: Inline[]): string {
  return parts.map(p => {
    if (typeof p === 'string') return htmlEscape(p);
    if ('code' in p) return `<code>${htmlEscape(p.code)}</code>`;
    if ('anchor' in p) return `<a href="#${htmlEscape(p.anchor)}">${htmlEscape(p.text)}</a>`;
    const url = safeUrl(p.url);
    return url ? `<a href="${htmlEscape(url)}" rel="noreferrer noopener">${htmlEscape(p.text)}</a>` : htmlEscape(`${p.text} (${p.url})`);
  }).join('');
}

function htmlBlock(b: Block): string {
  switch (b.kind) {
    case 'p': return `<p>${htmlInline(b.parts)}</p>`;
    case 'sub': return `<h3${b.id ? ` id="${htmlEscape(b.id)}"` : ''}>${htmlEscape(b.title)}</h3>`;
    case 'list': return b.items.length ? `<ul>\n${b.items.map(i => `<li>${htmlInline(i)}</li>`).join('\n')}\n</ul>` : '<p class="none">None.</p>';
    case 'table': {
      if (!b.rows.length) return '<p class="none">None.</p>';
      return `<table>\n<thead><tr>${b.head.map(h => `<th>${htmlEscape(h)}</th>`).join('')}</tr></thead>\n<tbody>\n${
        b.rows.map(r => `<tr>${r.map(c => `<td>${htmlInline(cellParts(c))}</td>`).join('')}</tr>`).join('\n')}\n</tbody>\n</table>`;
    }
    case 'finding': {
      const c = b.card;
      const lines = excerptLines(c.excerpt).map((l, i) => (i === c.excerpt.mark ? `<mark>${htmlEscape(l)}</mark>` : htmlEscape(l)));
      return [
        `<article class="finding" id="${htmlEscape(c.id)}">`,
        `<h4>${htmlEscape(c.title)} <a class="self" href="#${htmlEscape(c.id)}">#</a></h4>`,
        `<p class="where"><code>${htmlEscape(c.where)}</code> · id <code>${htmlEscape(c.id)}</code></p>`,
        `<pre>${lines.join('\n')}</pre>`,
        `<dl>${c.facts.map(([k, v]) => `<dt>${htmlEscape(k)}</dt><dd>${htmlInline(v)}</dd>`).join('')}</dl>`,
        '</article>',
      ].join('\n');
    }
  }
}

const CSS = `
body{font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;color:#1a1a1a;background:#fafafa}
main{max-width:60rem;margin:0 auto;padding:1.5rem}
h1{font-size:1.8rem;margin:.5rem 0}h2{border-bottom:2px solid #1a1a1a;padding-bottom:.25rem;margin-top:2.5rem}
h3{margin-top:1.75rem}h4{margin:0 0 .25rem}
.meta{color:#555;margin:0}
nav ul{columns:2;padding-left:1.2rem}
table{border-collapse:collapse;margin:.5rem 0;width:100%}
th,td{border:1px solid #ccc;padding:.3rem .5rem;text-align:left;vertical-align:top}th{background:#eee}
pre{background:#f0f0f0;border:1px solid #ddd;padding:.5rem;overflow-x:auto;font:13px/1.4 ui-monospace,Menlo,Consolas,monospace}
code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.9em}
mark{background:#ffe58a}
.finding{background:#fff;border:1px solid #ddd;border-left:4px solid #888;padding:.75rem 1rem;margin:1rem 0}
.finding:target{outline:3px solid #ffb400}
.finding dl{display:grid;grid-template-columns:max-content 1fr;gap:.2rem 1rem;margin:.5rem 0 0}
.finding dt{font-weight:600}.finding dd{margin:0}
.where{margin:.25rem 0}.self{color:#999;text-decoration:none}.none{color:#666;font-style:italic}
@media print{nav{display:none}.finding{break-inside:avoid}}
`.trim();

export function renderHtmlDoc(doc: Document): string {
  const nav = `<nav><h2>Contents</h2><ul>\n${doc.sections.map(s => `<li><a href="#${htmlEscape(s.id)}">${htmlEscape(s.title)}</a></li>`).join('\n')}\n</ul></nav>`;
  const body = doc.sections.map(s => [
    `<section id="${htmlEscape(s.id)}">`,
    `<h2>${htmlEscape(s.title)}</h2>`,
    ...s.blocks.map(htmlBlock),
    '</section>',
  ].join('\n')).join('\n\n');
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${htmlEscape(doc.title)}</title>`,
    `<style>\n${CSS}\n</style>`,
    '</head>',
    '<body>',
    '<main>',
    `<h1>${htmlEscape(doc.title)}</h1>`,
    ...doc.meta.map(m => `<p class="meta">${htmlEscape(m)}</p>`),
    nav,
    body,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

// ---------------------------------------------------------------- shared finding helpers


export const CLOSING_LINE = 'This plan should be reviewed by a qualified cryptography specialist before any change reaches production.';

export const PRIORITY_ORDER: FindingPriority[] = ['broken', 'P1', 'P2', 'P3', 'none'];

/** Most urgent first: priority, then owner (yours before vendor and platform), then file and line. */
export function sortFindings(findings: AuditFinding[]): AuditFinding[] {
  const ownerRank = { yours: 0, vendor: 1, platform: 2 } as const;
  return [...findings].sort((a, b) =>
    PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority)
    || ownerRank[a.owner] - ownerRank[b.owner]
    || a.file.localeCompare(b.file)
    || (a.line ?? 0) - (b.line ?? 0));
}

export function whereOf(f: Pick<AuditFinding, 'file' | 'line'>): string {
  return f.line === null || f.line === undefined ? f.file : `${f.file}:${f.line}`;
}

/** What the status means, for a reader who is not a specialist. */
export function plainStatus(f: AuditFinding): string {
  switch (f.status) {
    case 'classically broken': return 'is broken today, with no quantum computer needed';
    case 'quantum-vulnerable': return 'would be broken by a large enough quantum computer';
    case 'needs review': return 'needs a closer look before anyone can say whether it is safe';
    case 'fine': return 'is fine';
  }
}

/** A link to the finding's card. */
export function findingLink(f: AuditFinding, text: string = whereOf(f)): Inline {
  return { text, anchor: f.id };
}

/** Distinct files and call sites (one cited line is one call site). */
export function sizeOf(findings: AuditFinding[]): { files: number; callSites: number } {
  return { files: new Set(findings.map(f => f.file)).size, callSites: findings.length };
}

export function sizeText(findings: AuditFinding[]): string {
  const { files, callSites } = sizeOf(findings);
  return `${files} ${files === 1 ? 'file' : 'files'}, ${callSites} ${callSites === 1 ? 'call site' : 'call sites'}`;
}

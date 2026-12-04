/**
 * The audit report: README.md and index.html, rendered by code from
 * findings.json, never by a session. Both come from one section model
 * (report-model.ts), so they carry the same content, in the spec's order:
 *
 *   summary for a non-specialist -> classically broken -> findings by priority
 *   -> vendor and platform -> dependencies and runtimes -> 'fine' collapsed to
 *   counts -> dropped by the evidence check -> what was not checked ->
 *   reference facts -> the plan (plan.ts)
 *
 * Every finding outside 'fine' gets a card with an anchor named by its stable
 * id, a three-line excerpt read from the repository at the audited commit
 * (masked), its classification and why. The caller writes the result through
 * writeMasked, so nothing here can carry a secret to disk either way.
 */

import type { FindingsDoc } from './index';
import { gitFileReader, type FileAtHead } from './evidence';
import type { OutsideScan } from './keys';
import { maskSecrets } from './mask';
import { planSections } from './plan';
import { pqcReference } from './pqc-reference';
import type { AuditFinding, DroppedFinding } from './schemas';
import {
  CLOSING_LINE, PRIORITY_ORDER, findingLink, plainStatus, renderHtmlDoc, renderMarkdownDoc, sizeText, sortFindings, whereOf,
  type Block, type Cell, type Document, type FindingCard, type FindingExcerpt, type Inline, type Section,
} from './report-model';

export const README_FILE = 'README.md';
export const HTML_FILE = 'index.html';

export interface ReportContext {
  /** Reads a file at the audited commit (default: `git show <head>:<file>` in the target). */
  readAtHead?: FileAtHead;
  /** Files the inventory listed as outside the scan, with reasons. */
  outsideScan?: OutsideScan[];
  /** Set on the re-audit after `audit --fix`: renders a 'Fix result' section first. */
  fixResult?: FixResult;
}

/** One finding `audit --fix` selected, and what the re-audit found. */
export interface FixResultEntry {
  /** The finding's stable id in the audit the fix started from. */
  id: string;
  file: string;
  line: number | null;
  algorithm: string;
  priority: string;
  status: 'resolved' | 'still present';
  /** How the re-audit matched it when still present. */
  matchedBy?: 'id' | 'file and algorithm';
  /** The matching finding's id in the re-audit (its anchor in this report). */
  nowId?: string;
}

/** fix-result.json: what `audit --fix` selected, where it ran, and what the re-audit found. */
export interface FixResult {
  /** The audit the selection came from. */
  sourceRunId: string;
  /** The re-audit run (this report's run), or null when it could not run. */
  reauditRunId: string | null;
  branch: string;
  specPath: string;
  startedAt: string;
  finishedAt: string;
  selected: number;
  resolved: number;
  stillPresent: number;
  allResolved: boolean;
  /** Set when the build run or the re-audit failed; every finding then counts as still present. */
  error?: string;
  entries: FixResultEntry[];
}

/** Examples listed per reason in 'What was not checked' before the rest are counted. */
const OUTSIDE_EXAMPLES = 15;

const PRIVATE_KEY_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const PRIVATE_KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;

/**
 * File lines with secrets masked and line numbers kept: every line inside a
 * private key block is replaced (the masker works on whole blocks, which
 * would shift the numbering), every other line is masked on its own.
 */
export function maskedLines(text: string): string[] {
  let inKey = false;
  return text.replace(/\r/g, '').split('\n').map(line => {
    if (inKey || PRIVATE_KEY_BEGIN.test(line)) {
      const ends = PRIVATE_KEY_END.test(line);
      const began = !inKey;
      inKey = !ends;
      if (began && ends) return maskSecrets(line);
      return '[masked private key line]';
    }
    return maskSecrets(line);
  });
}

/** Three lines around the cited line, read at the audited commit; the cited excerpt when that is not possible. */
export function findingExcerpt(f: AuditFinding, readAtHead: FileAtHead): FindingExcerpt {
  if (f.line !== null) {
    const text = readAtHead(f.file);
    if (text !== null) {
      const lines = maskedLines(text);
      if (f.line <= lines.length) {
        const start = Math.max(1, f.line - 1);
        const end = Math.min(lines.length, start + 2);
        const from = Math.max(1, Math.min(start, end - 2));
        return { start: from, lines: lines.slice(from - 1, end), mark: f.line - from };
      }
    }
  }
  return { start: null, lines: maskedLines(f.excerpt).slice(0, 3), mark: null };
}

function title(f: AuditFinding): string {
  return `${f.algorithm}${f.key_size !== null && f.key_size !== '' ? ` (${f.key_size})` : ''}: ${f.status}`;
}

function card(f: AuditFinding, readAtHead: FileAtHead): Block {
  const c: FindingCard = {
    id: f.id,
    title: title(f),
    where: whereOf(f),
    excerpt: findingExcerpt(f, readAtHead),
    facts: [
      ['Classification', [`${f.status}; ${f.category}; priority ${f.priority}`]],
      ['Owner', [f.owner]],
      ['Exposure', [f.exposure]],
      ['Data lifetime', [f.lifetime]],
      ['Why', [f.why]],
      ['Fix', [`${f.fix.change.trim().replace(/\.+$/, '') || '(not given)'}${f.fix.use.trim() ? `. Use: ${f.fix.use.trim()}` : ''}`]],
    ],
  };
  const counterpart = f.fix.deployed_counterpart?.trim();
  if (counterpart) c.facts.push(['Must change together with', [counterpart]]);
  return { kind: 'finding', card: c };
}

/** Which body section a non-fine finding is shown in (each finding exactly once). */
export type FindingPlace = 'broken' | 'priority' | 'vendor' | 'dependency' | 'fine';

export function placeOf(f: AuditFinding): FindingPlace {
  if (f.status === 'fine') return 'fine';
  if (f.status === 'classically broken') return 'broken';
  if (f.category === 'dependency') return 'dependency';
  if (f.owner !== 'yours') return 'vendor';
  return 'priority';
}

function countTable(head: string, counts: Record<string, number>, keys: string[]): Block {
  return { kind: 'table', head: [head, 'Findings'], rows: keys.map(k => [k, String(counts[k] ?? 0)]) };
}

function summarySection(doc: FindingsDoc, outside: OutsideScan[]): Section {
  const active = sortFindings(doc.findings.filter(f => f.status !== 'fine'));
  const urgent = active.slice(0, 3);
  const fine = doc.findings.length - active.length;
  const blocks: Block[] = [
    { kind: 'p', parts: [
      `This audit read ${doc.inventory.fileCount} files in ${doc.target} at commit ${doc.head.slice(0, 12)} and found ${doc.findings.length} uses of cryptography: `,
      `${active.length} need attention and ${fine} are fine. It changed nothing in the repository.`,
    ] },
    countTable('Priority', doc.counts.byPriority, PRIORITY_ORDER),
    countTable('Owner', doc.counts.byOwner, ['yours', 'vendor', 'platform']),
    { kind: 'sub', title: 'The three most urgent items' },
    urgent.length
      ? { kind: 'list', items: urgent.map(f => [findingLink(f), `: ${f.algorithm} ${plainStatus(f)}. ${f.fix.first.trim() ? `First step: ${f.fix.first.trim()}` : ''}`.trimEnd()]) }
      : { kind: 'p', parts: ['Nothing urgent was found.'] },
    { kind: 'sub', title: 'Outside this scan' },
    { kind: 'p', parts: [
      `${outside.length || doc.inventory.outsideScan} files were outside this scan (binaries, archives, submodules, very large or minified files), and a static read cannot see deployed configuration, servers or anything not in the repository. See `,
      { text: 'What was not checked', anchor: 'not-checked' },
      '. The fix order is in ',
      { text: 'the plan', anchor: 'plan' },
      '.',
    ] },
    { kind: 'p', parts: [CLOSING_LINE] },
  ];
  return { id: 'summary', title: 'Summary', blocks };
}

function cardsOrNone(list: AuditFinding[], readAtHead: FileAtHead, none: string): Block[] {
  return list.length ? list.map(f => card(f, readAtHead)) : [{ kind: 'p', parts: [none] }];
}

function prioritySection(active: AuditFinding[], readAtHead: FileAtHead): Section {
  const blocks: Block[] = [{ kind: 'p', parts: ['Your own code, most urgent first. Classically broken, vendor, platform and dependency findings have sections of their own.'] }];
  for (const p of ['P1', 'P2', 'P3', 'none'] as const) {
    const list = sortFindings(active.filter(f => f.priority === p));
    if (p === 'none' && !list.length) continue;
    blocks.push({ kind: 'sub', title: p === 'none' ? 'Not yet prioritised' : `${p} (${sizeText(list)})`, id: `priority-${p.toLowerCase()}` });
    blocks.push(...cardsOrNone(list, readAtHead, `No ${p} findings.`));
  }
  return { id: 'by-priority', title: 'Findings by priority', blocks };
}

function fineSection(doc: FindingsDoc): Section {
  const counts = new Map<string, number>();
  for (const f of doc.findings) {
    if (f.status !== 'fine') continue;
    const key = `${f.category}\0${f.algorithm}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const rows: Cell[][] = [...counts.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([k, n]) => { const [cat, alg] = k.split('\0'); return [cat, alg, String(n)]; });
  return {
    id: 'fine',
    title: 'Fine',
    blocks: [
      { kind: 'p', parts: ['Uses that are fine as they are (for example SHA-256, AES-256 or HMAC with a shared secret), counted rather than listed.'] },
      { kind: 'table', head: ['Category', 'Algorithm', 'Count'], rows },
    ],
  };
}

function droppedSection(dropped: DroppedFinding[]): Section {
  const rows: Cell[][] = dropped.map(d => {
    const f = d.finding;
    const where = typeof f.file === 'string' ? `${f.file}${typeof f.line === 'number' ? `:${f.line}` : ''}` : '(no file)';
    return [{ code: where }, String(f.algorithm ?? f.category ?? ''), d.gate === 'evidence' ? 'evidence check' : 'malformed', d.reason];
  });
  return {
    id: 'dropped',
    title: 'Dropped by the evidence check',
    blocks: [
      { kind: 'p', parts: ['Findings the audit session reported that code could not verify against the repository at the audited commit (or could not read at all). They are not counted above, and are listed so nothing is removed silently.'] },
      { kind: 'table', head: ['Cited', 'Algorithm', 'Check', 'Reason'], rows },
    ],
  };
}

function notCheckedSection(doc: FindingsDoc, outside: OutsideScan[]): Section {
  const byReason = new Map<string, string[]>();
  for (const o of outside) byReason.set(o.reason, [...(byReason.get(o.reason) ?? []), o.file]);
  const items: Inline[][] = [...byReason.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([reason, files]) => {
      const shown = files.slice(0, OUTSIDE_EXAMPLES);
      const parts: Inline[] = [`${reason}: ${files.length} ${files.length === 1 ? 'file' : 'files'}: `];
      shown.forEach((f, i) => { if (i) parts.push(', '); parts.push({ code: f }); });
      if (files.length > shown.length) parts.push(`, and ${files.length - shown.length} more`);
      return parts;
    });
  const blocks: Block[] = [
    { kind: 'sub', title: 'Files outside the scan' },
    items.length
      ? { kind: 'list', items }
      : { kind: 'p', parts: [doc.inventory.outsideScan ? `${doc.inventory.outsideScan} files (the list is in inventory.json).` : 'None: every file in the repository was read.'] },
    { kind: 'sub', title: 'What a static read of the repository cannot see' },
    { kind: 'list', items: [
      ['Deployed configuration: TLS settings on load balancers, CDNs, servers and managed services.'],
      ['Runtime choices made by libraries, operating systems or cloud platforms when the code does not name an algorithm.'],
      ['Keys and certificates held outside the repository (key stores, HSMs, secret managers).'],
      ['Git history: only the audited commit was read.'],
      ['Code inside binaries, archives and git submodules.'],
    ] },
  ];
  return { id: 'not-checked', title: 'What was not checked', blocks };
}

function referenceSection(): Section {
  const ref = pqcReference();
  const factItems: Inline[][] = ref.facts.map(f => {
    const parts: Inline[] = [`${f.statement} (${f.sourceKind} source, as of ${f.asOf}${f.note ? `; ${f.note}` : ''}). Sources: `];
    f.sources.forEach((s, i) => { if (i) parts.push(', '); parts.push({ text: s, url: s }); });
    return parts;
  });
  const replacementRows: Cell[][] = ref.replacements.map(r => [
    r.name,
    r.standard,
    r.purpose,
    r.replaces.join(', '),
    `${r.parameterSets.join(', ')}${r.recommendedDefault ? ` (default ${r.recommendedDefault})` : ''}`,
    { text: r.source, url: r.source },
  ]);
  return {
    id: 'reference',
    title: 'Reference facts',
    blocks: [
      { kind: 'p', parts: [`Quantum-vulnerable public-key algorithms: ${ref.quantumVulnerable.join(', ')}. Classically broken: ${ref.classicallyBroken.join(', ')}.`] },
      { kind: 'table', head: ['Replacement', 'Standard', 'For', 'Replaces', 'Parameter sets', 'Source'], rows: replacementRows },
      { kind: 'list', items: factItems },
      { kind: 'p', parts: [`Confirm: these facts were last checked in ${ref.asOf}. Platform and library support changes quickly, and some facts come from release notes or vendor posts rather than standards: confirm each one against the exact version you run before relying on it.`] },
    ],
  };
}

function fixResultSection(r: FixResult): Section {
  const rows: Cell[][] = r.entries.map(e => [
    e.status === 'still present' && e.nowId ? { text: e.id, anchor: e.nowId } : { code: e.id },
    { code: whereOf(e) },
    e.algorithm,
    e.priority,
    e.status === 'resolved' ? 'resolved' : `still present${e.matchedBy ? ` (matched by ${e.matchedBy})` : ''}`,
  ]);
  const blocks: Block[] = [
    { kind: 'p', parts: [
      `turkeycode audit --fix ran a build on branch ${r.branch} for ${r.selected} selected ${r.selected === 1 ? 'finding' : 'findings'} from audit ${r.sourceRunId}, then audited the branch again: `,
      `${r.resolved} resolved, ${r.stillPresent} still present.`,
    ] },
  ];
  if (r.error) blocks.push({ kind: 'p', parts: [`Problem: ${r.error}`] });
  blocks.push({ kind: 'table', head: ['Finding (from the earlier audit)', 'Where it was', 'Algorithm', 'Priority', 'Now'], rows });
  blocks.push({ kind: 'p', parts: [`Fix spec: ${r.specPath}. Still-present findings link to their card in this report.`] });
  return { id: 'fix-result', title: 'Fix result', blocks };
}

/** The report as one document (README.md and index.html both render this). */
export function reportDocument(doc: FindingsDoc, ctx: ReportContext = {}): Document {
  const readAtHead = ctx.readAtHead ?? gitFileReader(doc.target, doc.head);
  const outside = ctx.outsideScan ?? [];
  const active = doc.findings.filter(f => f.status !== 'fine');
  const at = (place: FindingPlace) => sortFindings(active.filter(f => placeOf(f) === place));

  const sections: Section[] = [
    ...(ctx.fixResult ? [fixResultSection(ctx.fixResult)] : []),
    summarySection(doc, outside),
    {
      id: 'broken',
      title: 'Classically broken',
      blocks: [
        { kind: 'p', parts: ['Broken today, with no quantum computer needed, whoever owns them.'] },
        ...cardsOrNone(at('broken'), readAtHead, 'No classically broken cryptography was found.'),
      ],
    },
    prioritySection(at('priority'), readAtHead),
    {
      id: 'vendor-platform',
      title: 'Vendor and platform',
      blocks: [
        { kind: 'p', parts: ['Cryptography in code or files someone else owns (bundled vendor code, platform defaults, vendor certificates). The fix is usually an update or a question to that vendor.'] },
        ...cardsOrNone(at('vendor'), readAtHead, 'No vendor- or platform-owned findings.'),
      ],
    },
    {
      id: 'dependencies',
      title: 'Dependencies and runtimes',
      blocks: [
        { kind: 'p', parts: ['Libraries and runtimes that provide or choose cryptography.'] },
        ...cardsOrNone(at('dependency'), readAtHead, 'No dependency findings.'),
      ],
    },
    fineSection(doc),
    droppedSection(doc.dropped),
    notCheckedSection(doc, outside),
    referenceSection(),
    ...planSections(doc),
  ];
  return {
    title: 'Post-quantum readiness audit',
    meta: [
      `Target: ${doc.target}`,
      `Commit: ${doc.head}`,
      `Audit: ${doc.runId}, finished ${doc.finishedAt}, turkeycode ${doc.scannerVersion}`,
      `Gates: ${doc.gates.map(g => `${g.gate} ${g.passed ? 'passed' : 'failed'}`).join(', ')}${doc.repaired ? ' (after one repair)' : ''}`,
    ],
    sections,
  };
}

export function renderReadme(doc: FindingsDoc, ctx: ReportContext = {}): string {
  return renderMarkdownDoc(reportDocument(doc, ctx));
}

export function renderHtml(doc: FindingsDoc, ctx: ReportContext = {}): string {
  return renderHtmlDoc(reportDocument(doc, ctx));
}

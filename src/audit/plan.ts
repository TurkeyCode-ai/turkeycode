/**
 * The remediation plan (plan.md, and the plan section of README.md and
 * index.html), rendered by code from findings.json.
 *
 * Order: classically broken first, then P1, P2, P3, each item with its fix
 * fields. Then the crypto-agility list, questions for the owner and vendors,
 * size in files and call sites (never hours or money), what `audit --fix`
 * would take on, and the closing line.
 */

import type { FindingsDoc } from './index';
import { isFixable, type AuditFinding, type FindingPriority } from './schemas';
import {
  CLOSING_LINE, findingLink, renderMarkdownDoc, sizeOf, sizeText, sortFindings,
  type Block, type Cell, type Document, type Inline, type Section,
} from './report-model';

export const PLAN_FILE = 'plan.md';

const PLAN_GROUPS: Array<{ priority: FindingPriority; title: string; lead: string }> = [
  { priority: 'broken', title: 'Fix first: classically broken', lead: 'Broken today, with no quantum computer needed. These come before any post-quantum work.' },
  { priority: 'P1', title: 'P1', lead: 'Quantum-vulnerable and protecting long-lived data or trust (data recorded now can be decrypted later).' },
  { priority: 'P2', title: 'P2', lead: 'Quantum-vulnerable, to migrate on the normal roadmap.' },
  { priority: 'P3', title: 'P3', lead: 'Low urgency: short-lived data, limited exposure or hygiene.' },
];

const actionable = (doc: FindingsDoc) => doc.findings.filter(f => f.status !== 'fine');

/**
 * Items `audit --fix` would take on with its default --only: yours, marked
 * turkeycode_can_fix, not fine, not a signature and prioritised (the same
 * rule as selectFindings in fix-select.ts).
 */
export function fixableFindings(doc: FindingsDoc): AuditFinding[] {
  return sortFindings(doc.findings.filter(isFixable));
}

/**
 * Places an algorithm choice is written into your own code (not a dependency
 * or a secret), grouped by algorithm: the spots a crypto-agility change would
 * move behind one setting.
 */
export function agilityList(doc: FindingsDoc): Array<{ algorithm: string; findings: AuditFinding[] }> {
  const groups = new Map<string, AuditFinding[]>();
  for (const f of sortFindings(actionable(doc))) {
    if (f.owner !== 'yours' || f.line === null || f.category === 'dependency' || f.category === 'secret') continue;
    const list = groups.get(f.algorithm) ?? [];
    list.push(f);
    groups.set(f.algorithm, list);
  }
  return [...groups.entries()]
    .map(([algorithm, findings]) => ({ algorithm, findings }))
    .sort((a, b) => b.findings.length - a.findings.length || a.algorithm.localeCompare(b.algorithm));
}

function fixCell(text: string): Inline {
  return text.trim() ? text.trim() : '(not given)';
}

function itemRow(f: AuditFinding): Cell[] {
  return [
    findingLink(f),
    `${f.algorithm} (${f.owner})`,
    fixCell(f.fix.change),
    fixCell(f.fix.use),
    fixCell(f.fix.first),
    fixCell(f.fix.test),
  ];
}

function questions(doc: FindingsDoc): { owner: Inline[][]; vendors: Inline[][] } {
  const owner: Inline[][] = [];
  const vendors: Inline[][] = [];
  for (const f of sortFindings(actionable(doc))) {
    const counterpart = f.fix.deployed_counterpart?.trim();
    if (f.owner === 'yours' && counterpart) {
      owner.push([findingLink(f), ` (${f.algorithm}): this must change together with ${counterpart.replace(/\.+$/, '')}. How will both sides roll out, and how long must the old one keep working?`]);
    } else if (f.owner === 'yours' && f.status === 'needs review') {
      owner.push([findingLink(f), ` (${f.algorithm}): is this in use, and what does it protect? ${f.exposure}`]);
    } else if (f.owner === 'yours' && f.status === 'quantum-vulnerable' && f.lifetime === 'unclear') {
      owner.push([findingLink(f), ` (${f.algorithm}): how long must what this protects stay secret or trusted? The answer decides between P1 and a lower priority.`]);
    }
  }
  const byVendor = new Map<string, AuditFinding[]>();
  for (const f of sortFindings(actionable(doc))) {
    if (f.owner === 'yours') continue;
    const key = `${f.owner}\0${f.algorithm}`;
    byVendor.set(key, [...(byVendor.get(key) ?? []), f]);
  }
  for (const [key, list] of byVendor) {
    const [who, algorithm] = key.split('\0');
    const links: Inline[] = [];
    list.forEach((f, i) => { if (i) links.push(', '); links.push(findingLink(f)); });
    const ask = list.some(f => f.status === 'classically broken')
      ? 'when will this be replaced, since it is broken today?'
      : list.some(f => f.status === 'quantum-vulnerable')
        ? 'is there a dated plan to support ML-KEM (FIPS 203) or ML-DSA (FIPS 204), and can it be configured once available?'
        : 'can you confirm what this is used for and whether it will change?';
    vendors.push([`${who === 'platform' ? 'Platform' : 'Vendor'} (${algorithm}): ${ask} Seen at `, ...links]);
  }
  return { owner, vendors };
}

/**
 * The plan as sections. `idPrefix` keeps section ids apart from the report's
 * when both are in one HTML file.
 */
export function planSections(doc: FindingsDoc, idPrefix = 'plan'): Section[] {
  const findings = actionable(doc);
  const blocks: Block[] = [];
  blocks.push({ kind: 'p', parts: [
    `Every item below links to its finding. Size is counted in files and call sites (one cited line is one call site); this plan never estimates hours or money. In total: ${sizeText(findings.filter(f => f.priority !== 'none'))} to change.`,
  ] });

  const groupRows: Cell[][] = [];
  for (const g of PLAN_GROUPS) {
    const list = sortFindings(findings.filter(f => f.priority === g.priority));
    blocks.push({ kind: 'sub', title: g.title, id: `${idPrefix}-${g.priority.toLowerCase()}` });
    blocks.push({ kind: 'p', parts: [`${g.lead} Size: ${sizeText(list)}.`] });
    blocks.push({ kind: 'table', head: ['Finding', 'Algorithm (owner)', 'Change', 'Use', 'First step', 'Test'], rows: list.map(itemRow) });
    const s = sizeOf(list);
    groupRows.push([g.title, String(s.files), String(s.callSites)]);
  }
  const unprioritised = sortFindings(findings.filter(f => f.priority === 'none'));
  if (unprioritised.length) {
    blocks.push({ kind: 'sub', title: 'Not yet prioritised', id: `${idPrefix}-none` });
    blocks.push({ kind: 'p', parts: ['Findings without a priority until a question below is answered.'] });
    blocks.push({ kind: 'list', items: unprioritised.map(f => [findingLink(f), ` ${f.algorithm} (${f.status}, ${f.owner})`]) });
  }

  const agility = agilityList(doc);
  const agilityBlocks: Block[] = [
    { kind: 'p', parts: ['Places in your own code where an algorithm is written in directly. Moving each choice behind one setting makes the next change (to a post-quantum or hybrid algorithm) a configuration change instead of a code search.'] },
    {
      kind: 'table',
      head: ['Algorithm', 'Places', 'Size'],
      rows: agility.map(a => {
        const places: Inline[] = [];
        a.findings.forEach((f, i) => { if (i) places.push(', '); places.push(findingLink(f)); });
        return [a.algorithm, places, sizeText(a.findings)];
      }),
    },
  ];

  const q = questions(doc);
  const fixable = fixableFindings(doc);
  const total = sizeOf(findings.filter(f => f.priority !== 'none'));
  return [
    { id: idPrefix, title: 'Plan', blocks },
    { id: `${idPrefix}-agility`, title: 'Plan: crypto agility', blocks: agilityBlocks },
    {
      id: `${idPrefix}-questions`,
      title: 'Plan: questions for the owner and vendors',
      blocks: [
        { kind: 'sub', title: 'For the owner' },
        { kind: 'list', items: q.owner },
        { kind: 'sub', title: 'For vendors and platforms' },
        { kind: 'list', items: q.vendors },
      ],
    },
    {
      id: `${idPrefix}-size`,
      title: 'Plan: size',
      blocks: [
        { kind: 'table', head: ['Group', 'Files', 'Call sites'], rows: [...groupRows, ['Total', String(total.files), String(total.callSites)]] },
        { kind: 'p', parts: ['Size is files and call sites only. Effort depends on testing, rollout and vendors, which this audit cannot see.'] },
      ],
    },
    {
      id: `${idPrefix}-fix`,
      title: 'Plan: what --fix would take on',
      blocks: [
        { kind: 'p', parts: [`Only items you own that are marked as safe for an automated change: ${sizeText(fixable)}. Everything else needs a person.`] },
        { kind: 'list', items: fixable.map(f => [findingLink(f), ` ${f.algorithm}: ${f.fix.change.trim() || '(no change given)'}`]) },
      ],
    },
    { id: `${idPrefix}-closing`, title: 'Plan: review', blocks: [{ kind: 'p', parts: [CLOSING_LINE] }] },
  ];
}

export function planDocument(doc: FindingsDoc): Document {
  return {
    title: 'Post-quantum readiness plan',
    meta: [`Target: ${doc.target}`, `Commit: ${doc.head}`, `Audit: ${doc.runId} (${doc.finishedAt})`],
    sections: planSections(doc),
  };
}

/** plan.md: links to findings go to README.md in the same folder. */
export function renderPlan(doc: FindingsDoc): string {
  return renderMarkdownDoc(planDocument(doc), { anchorFile: 'README.md' });
}

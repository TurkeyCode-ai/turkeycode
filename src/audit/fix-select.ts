/**
 * `audit --fix`, step one: which audit, whether it still describes the
 * repository, and which of its findings a fix run may take on.
 *
 * The fix works from the latest audit only, and only while HEAD and the
 * working tree are exactly what that audit read: a finding's file and line
 * mean nothing against different code. Selection is mechanical: the audit's
 * own owner and turkeycode_can_fix fields decide, never a fresh judgement.
 */

import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { FINDINGS_FILE, type FindingsDoc } from './index';
import { auditHome, defaultAuditRoot, readLatest } from './paths';
import { snapshotRepo } from './readonly';
import type { AuditFinding, FindingPriority } from './schemas';

/** The priorities --only accepts, in order. 'none' is never fixable by --fix. */
export const FIX_PRIORITIES = ['broken', 'P1', 'P2', 'P3'] as const;
export type FixPriority = typeof FIX_PRIORITIES[number];

export interface LatestAudit {
  doc: FindingsDoc;
  runId: string;
  runDir: string;
  findingsPath: string;
}

export type LoadAuditResult =
  | { ok: true; audit: LatestAudit }
  | { ok: false; reason: string };

/**
 * The newest completed audit of `target` (the project's 'latest' run with a
 * findings.json), or the reason there is none.
 */
export function loadLatestAudit(target: string, auditRoot: string = defaultAuditRoot()): LoadAuditResult {
  const root = resolve(target);
  const home = auditHome(root, auditRoot);
  const runId = readLatest(home);
  const again = `Run \`turkeycode audit ${root}\` first.`;
  if (!runId) return { ok: false, reason: `There is no audit of ${root} yet. ${again}` };
  const runDir = join(home, runId);
  const findingsPath = join(runDir, FINDINGS_FILE);
  if (!existsSync(findingsPath)) {
    return { ok: false, reason: `The latest audit of ${root} (${runId}) has no ${FINDINGS_FILE}. ${again}` };
  }
  let doc: FindingsDoc;
  try {
    doc = JSON.parse(readFileSync(findingsPath, 'utf-8')) as FindingsDoc;
  } catch (err) {
    return { ok: false, reason: `The latest audit's ${FINDINGS_FILE} could not be read (${(err as Error).message}). ${again}` };
  }
  if (!doc || typeof doc.head !== 'string' || !Array.isArray(doc.findings)) {
    return { ok: false, reason: `The latest audit's ${FINDINGS_FILE} is not a findings document. ${again}` };
  }
  return { ok: true, audit: { doc, runId, runDir, findingsPath } };
}

/**
 * Null when the repository is still exactly what the audit read; otherwise
 * the reason, telling the user to audit again. A findings file from before
 * the working tree was recorded counts as an audit of a clean tree.
 */
export function auditIsStale(doc: FindingsDoc, target: string): string | null {
  const root = resolve(target);
  const now = snapshotRepo(root);
  const again = `Audit again (\`turkeycode audit ${root}\`), then run --fix.`;
  if (now.head !== doc.head) {
    return `HEAD has moved since the audit (audited ${doc.head.slice(0, 12)}, now ${(now.head ?? '(no commit)').slice(0, 12)}). ${again}`;
  }
  const lines = (s: string) => s.split('\n').filter(Boolean).sort().join('\n');
  if (lines(now.porcelain) !== lines(doc.porcelain ?? '')) {
    return `The working tree differs from the one the audit read (git status is not the same). ${again}`;
  }
  return null;
}

/**
 * Parses --only: a comma-separated list of broken, P1, P2 and P3 (case
 * insensitive). Undefined means all four. Throws with a usage message on
 * anything else.
 */
export function parseOnly(value: string | undefined): FixPriority[] {
  if (value === undefined) return [...FIX_PRIORITIES];
  const parts = value.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error(`--only needs at least one of ${FIX_PRIORITIES.join(', ')}.`);
  const out: FixPriority[] = [];
  for (const p of parts) {
    const hit = FIX_PRIORITIES.find(x => x.toLowerCase() === p.toLowerCase());
    if (!hit) throw new Error(`--only: "${p}" is not one of ${FIX_PRIORITIES.join(', ')}.`);
    if (!out.includes(hit)) out.push(hit);
  }
  return FIX_PRIORITIES.filter(x => out.includes(x));
}

/**
 * The findings --fix takes on: owner 'yours', turkeycode_can_fix, priority in
 * `only`. A 'signature' finding is never selected even if the session marked
 * it fixable: changing a signature means migrating the algorithm or making a
 * new key, and both are on the never-change list.
 */
export function selectFindings(findings: AuditFinding[], only: readonly FixPriority[] = FIX_PRIORITIES): AuditFinding[] {
  const wanted = new Set<FindingPriority>(only);
  const order = (p: FindingPriority) => FIX_PRIORITIES.indexOf(p as FixPriority);
  return findings
    .filter(f => f.owner === 'yours' && f.fix?.turkeycode_can_fix === true && f.status !== 'fine' && f.category !== 'signature' && wanted.has(f.priority))
    .sort((a, b) => order(a.priority) - order(b.priority) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
}

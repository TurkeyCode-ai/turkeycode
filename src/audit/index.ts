/**
 * Post-quantum crypto audit (pqc audit). Not to be confused with src/audit.ts,
 * the run's audit LOG. Import this module by explicit path: './audit/index'.
 *
 * runAudit: snapshot -> inventory -> one audit session -> gates (schema,
 * evidence, secret masking, read-only) -> at most one repair session ->
 * findings.json in the run folder, outside the audited repository.
 *
 * The audit never changes the repository, never reaches outside the machine
 * and never copies a secret. The session runner is passed in (as in
 * src/simulate/) so tests can replace it.
 */

import { execFileSync } from 'child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'fs';
import { join, resolve } from 'path';
import type { SpawnSessionOptions } from '../agents/types';
import { getModelForPhase } from '../constants';
import { AUDIT_DONE_FILE, AUDIT_RAW_FILE, buildAuditPrompt, buildAuditRepairPrompt } from '../prompts/audit';
import type { SpawnResult } from '../types';
import { checkEvidence, evidenceNeedsRepair, gitFileReader, type EvidenceResult } from './evidence';
import { buildInventory, type Inventory } from './inventory';
import { maskSecrets, writeMasked } from './mask';
import { auditHome, auditRunDir, defaultAuditRoot, isInside, newAuditRunId, writeLatest } from './paths';
import { pqcReference } from './pqc-reference';
import { compareSnapshots, snapshotRepo, type RepoSnapshot } from './readonly';
import { parseFindingsText, type AuditFinding, type DroppedFinding, type SchemaResult } from './schemas';
import { HTML_FILE, README_FILE, renderHtml, renderReadme, type FixResult } from './report';
import { PLAN_FILE, renderPlan } from './plan';

export * from './paths';
export * from './mask';
export * from './manifests';
export * from './keys';
export * from './inventory';
export * from './pqc-reference';
export * from './schemas';
export * from './evidence';
export * from './readonly';
export * from './report';
export * from './plan';
export { CLOSING_LINE } from './report-model';

export const FINDINGS_FILE = 'findings.json';
export const FAILURE_FILE = 'audit-failed.json';
export const AUDIT_SESSION_TIMEOUT_MS = 60 * 60 * 1000;
export const FINDINGS_SCHEMA_VERSION = 1;

/** The part of the spawner this needs, so tests can pass a fake. */
export interface AuditSessionRunner {
  run(options: SpawnSessionOptions): Promise<SpawnResult>;
}

export interface AuditDeps {
  runner: AuditSessionRunner;
  /** Where audits live (default ~/.turkeycode/audits). */
  auditRoot?: string;
  now?: () => Date;
}

export interface AuditOptions {
  runId?: string;
  log?: (line: string) => void;
}

export type GateName = 'schema' | 'evidence' | 'mask' | 'read-only';

export interface GateResult {
  gate: GateName;
  passed: boolean;
  /** Which session's output the result describes (1, or 2 after the repair). */
  attempt: number;
  detail: string;
  messages?: string[];
}

export interface FindingsDoc {
  schemaVersion: number;
  scannerVersion: string;
  runId: string;
  target: string;
  head: string;
  /**
   * `git status --porcelain --untracked-files=all` when the audit started
   * ('' for a clean tree). `audit --fix` refuses when the tree differs.
   * Absent in findings files written before it was recorded.
   */
  porcelain?: string;
  startedAt: string;
  finishedAt: string;
  attempts: number;
  repaired: boolean;
  gates: GateResult[];
  findings: AuditFinding[];
  dropped: DroppedFinding[];
  counts: {
    byPriority: Record<string, number>;
    byOwner: Record<string, number>;
    byStatus: Record<string, number>;
  };
  inventory: {
    fileCount: number;
    manifests: number;
    cryptoLibraries: number;
    keyFiles: number;
    candidateFiles: number;
    secrets: number;
    outsideScan: number;
  };
}

export type AuditOutcome =
  | { status: 'done'; doc: FindingsDoc; runDir: string; findingsPath: string; reportPaths: ReportPaths }
  | { status: 'failed'; reason: string; runDir?: string };

export interface ReportPaths {
  readme: string;
  html: string;
  plan: string;
}

/**
 * README.md, index.html and plan.md in the run folder, rendered by code from
 * the findings document and written through the masker.
 */
export function writeReports(doc: FindingsDoc, runDir: string, outsideScan: Inventory['outsideScan'] = [], fixResult?: FixResult): ReportPaths {
  const ctx = { readAtHead: gitFileReader(doc.target, doc.head), outsideScan, fixResult };
  const paths: ReportPaths = { readme: join(runDir, README_FILE), html: join(runDir, HTML_FILE), plan: join(runDir, PLAN_FILE) };
  writeMasked(paths.readme, renderReadme(doc, ctx));
  writeMasked(paths.html, renderHtml(doc, ctx));
  writeMasked(paths.plan, renderPlan(doc));
  return paths;
}

export function scannerVersion(): string {
  try {
    return JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf-8')).version as string;
  } catch {
    return '0.0.0';
  }
}

/**
 * The audit session's spawn options: read tool set (no Edit, Write or web
 * tools), blind (none of the user's MCP servers), working folder the run
 * folder outside the repository.
 */
export function auditSessionOptions(runDir: string, prompt: string, attempt: number): SpawnSessionOptions {
  return {
    cwd: runDir,
    prompt,
    timeoutMs: AUDIT_SESSION_TIMEOUT_MS,
    sessionName: attempt === 1 ? 'audit' : 'audit-repair',
    stage: 'audit',
    doneFile: AUDIT_DONE_FILE,
    model: getModelForPhase('audit'),
    toolSet: 'read',
    blind: true,
  };
}

export function defaultAuditDeps(runner: AuditSessionRunner): AuditDeps {
  return { runner };
}

/** Throws unless target is the top level of a git repository with at least one commit. */
export function assertAuditableRepo(target: string): void {
  if (!existsSync(target)) throw new Error(`No such folder: ${target}`);
  let top: string;
  try {
    top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: target, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    throw new Error(`Not a git repository: ${target}`);
  }
  if (realpathSync(top) !== realpathSync(target)) {
    throw new Error(`${target} is inside the git repository at ${top}. Audit the repository root: turkeycode audit ${top}`);
  }
  try {
    execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: target, stdio: 'ignore' });
  } catch {
    throw new Error(`The repository at ${target} has no commits yet, so there is no HEAD to audit.`);
  }
}

function countBy(findings: AuditFinding[], key: 'priority' | 'owner' | 'status'): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of findings) out[f[key]] = (out[f[key]] ?? 0) + 1;
  return out;
}

/** Every string inside value with secrets masked; `masked` counts the strings that changed. */
export function maskDeep<T>(value: T): { value: T; masked: number } {
  let masked = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const m = maskSecrets(v);
      if (m !== v) masked++;
      return m;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { value: walk(value) as T, masked };
}

function inventorySummary(inv: Inventory): FindingsDoc['inventory'] {
  return {
    fileCount: inv.fileCount,
    manifests: inv.manifests.length,
    cryptoLibraries: inv.manifests.reduce((n, m) => n + m.libraries.length, 0),
    keyFiles: new Set(inv.keys.map(k => k.file)).size,
    candidateFiles: inv.candidates.length,
    secrets: inv.secrets.length,
    outsideScan: inv.outsideScan.length,
  };
}

function evidenceMessages(ev: EvidenceResult): string[] {
  return ev.dropped.map(d => `${d.finding.file}${d.finding.line ? `:${d.finding.line}` : ''} (${d.finding.category ?? 'finding'}): ${d.reason}`);
}

/**
 * Audits the repository at `target`. Never throws for a session or gate
 * failure: those come back as { status: 'failed' } with the reason.
 */
export async function runAudit(target: string, deps: AuditDeps, options: AuditOptions = {}): Promise<AuditOutcome> {
  const log = options.log ?? (() => {});
  const now = deps.now ?? (() => new Date());
  const root = resolve(target);
  const auditRoot = deps.auditRoot ?? defaultAuditRoot();

  try {
    assertAuditableRepo(root);
  } catch (err) {
    return { status: 'failed', reason: (err as Error).message };
  }

  const startedAt = now();
  const runId = options.runId ?? newAuditRunId(startedAt);
  const home = auditHome(root, auditRoot);
  const runDir = auditRunDir(root, runId, auditRoot);
  if (isInside(runDir, root)) {
    return { status: 'failed', reason: `The audit folder must be outside the audited repository: ${runDir}` };
  }

  const before: RepoSnapshot = snapshotRepo(root);
  const head = before.head as string;
  mkdirSync(runDir, { recursive: true });

  const fail = (reason: string, gates: GateResult[] = []): AuditOutcome => {
    writeMasked(join(runDir, FAILURE_FILE), { runId, target: root, head, startedAt: startedAt.toISOString(), failedAt: now().toISOString(), reason, gates });
    return { status: 'failed', reason, runDir };
  };

  log(`  Building the inventory of ${root}...`);
  let inventory: Inventory;
  try {
    inventory = buildInventory(root, { outDir: runDir, now: startedAt });
  } catch (err) {
    return fail(`The inventory could not be built: ${(err as Error).message}`);
  }
  log(`  Inventory: ${inventory.fileCount} files, ${inventory.candidates.length} candidate files, ${inventory.manifests.length} manifests, ${inventory.keys.length} keys or certificates.`);

  const reference = pqcReference();
  const rawPath = join(runDir, AUDIT_RAW_FILE);
  const donePath = join(runDir, AUDIT_DONE_FILE);

  let schema: SchemaResult = { findings: [], invalid: [], errors: [], unusable: true };
  let evidence: EvidenceResult = { kept: [], dropped: [] };
  let attempt = 0;
  let repairMessages: string[] = [];
  let previousFile: string | undefined;

  for (attempt = 1; attempt <= 2; attempt++) {
    rmSync(rawPath, { force: true });
    rmSync(donePath, { force: true });
    const prompt = attempt === 1
      ? buildAuditPrompt(reference, inventory, root, runDir)
      : buildAuditRepairPrompt(reference, inventory, root, runDir, repairMessages, previousFile);

    log(attempt === 1 ? '  The audit session is reading the repository...' : '  One repair session is correcting the findings...');
    let sessionError: string | null = null;
    try {
      const result = await deps.runner.run(auditSessionOptions(runDir, prompt, attempt));
      if (result.exitCode !== 0 && !existsSync(rawPath)) sessionError = `The audit session failed (exit ${result.exitCode}).`;
    } catch (err) {
      sessionError = `The audit session could not run: ${(err as Error).message}`;
    }

    // Read-only first in effect: a session that changed the repository is never repaired.
    const changed = compareSnapshots(before, snapshotRepo(root));
    if (changed) {
      return fail(changed, [{ gate: 'read-only', passed: false, attempt, detail: changed }]);
    }
    if (sessionError) return fail(sessionError);

    if (!existsSync(rawPath)) {
      schema = { findings: [], invalid: [], errors: [`No ${AUDIT_RAW_FILE} was written in the working folder.`], unusable: true };
    } else {
      const text = readFileSync(rawPath, 'utf-8');
      // The session's own file is an output too: it goes back to disk masked.
      writeMasked(rawPath, text);
      schema = parseFindingsText(text, root);
    }
    evidence = checkEvidence(schema.findings, root, head, inventory);

    const schemaFailed = schema.errors.length > 0;
    const evidenceFailed = evidenceNeedsRepair(schema.findings.length, evidence.dropped.length);
    log(`  Attempt ${attempt}: ${schema.findings.length} findings read, ${schema.invalid.length} malformed, ${evidence.dropped.length} dropped by the evidence check.`);
    if (!(schemaFailed || evidenceFailed) || attempt === 2) break;

    repairMessages = [
      ...schema.errors.map(e => `Schema: ${e}`),
      ...(evidenceFailed ? evidenceMessages(evidence).map(m => `Evidence: ${m}`) : []),
    ];
    if (existsSync(rawPath)) {
      previousFile = 'findings.raw.attempt-1.json';
      renameSync(rawPath, join(runDir, previousFile));
    }
  }
  attempt = Math.min(attempt, 2);

  if (schema.unusable) {
    return fail(`The audit session's findings could not be read after ${attempt === 2 ? 'the repair attempt' : 'one attempt'}: ${schema.errors.join(' ')}`, [
      { gate: 'schema', passed: false, attempt, detail: 'no usable findings file', messages: schema.errors },
    ]);
  }

  const maskedFindings = maskDeep(evidence.kept);
  const maskedDropped = maskDeep([...schema.invalid, ...evidence.dropped]);
  const masked = maskedFindings.masked + maskedDropped.masked;

  // The final read-only check, after every session and before anything is reported.
  const changed = compareSnapshots(before, snapshotRepo(root));
  const gates: GateResult[] = [
    {
      gate: 'schema',
      passed: schema.errors.length === 0,
      attempt,
      detail: schema.errors.length === 0
        ? `${schema.findings.length} findings valid`
        : `${schema.invalid.length} malformed entries dropped, ${schema.findings.length} valid`,
      ...(schema.errors.length ? { messages: schema.errors } : {}),
    },
    {
      gate: 'evidence',
      passed: !evidenceNeedsRepair(schema.findings.length, evidence.dropped.length),
      attempt,
      detail: `${evidence.kept.length} of ${schema.findings.length} citations verified at ${head.slice(0, 12)}, ${evidence.dropped.length} dropped`,
      ...(evidence.dropped.length ? { messages: evidenceMessages(evidence) } : {}),
    },
    { gate: 'mask', passed: true, attempt, detail: masked ? `${masked} fields masked` : 'nothing to mask' },
    { gate: 'read-only', passed: !changed, attempt, detail: changed ?? `HEAD ${head.slice(0, 12)} and git status unchanged` },
  ];
  if (changed) return fail(changed, gates);

  const findings = maskedFindings.value;
  const doc: FindingsDoc = {
    schemaVersion: FINDINGS_SCHEMA_VERSION,
    scannerVersion: scannerVersion(),
    runId,
    target: root,
    head,
    porcelain: before.porcelain,
    startedAt: startedAt.toISOString(),
    finishedAt: now().toISOString(),
    attempts: attempt,
    repaired: attempt === 2,
    gates,
    findings,
    dropped: maskedDropped.value,
    counts: { byPriority: countBy(findings, 'priority'), byOwner: countBy(findings, 'owner'), byStatus: countBy(findings, 'status') },
    inventory: inventorySummary(inventory),
  };
  const findingsPath = join(runDir, FINDINGS_FILE);
  writeMasked(findingsPath, doc);
  log('  Rendering README.md, index.html and plan.md...');
  let reportPaths: ReportPaths;
  try {
    reportPaths = writeReports(doc, runDir, inventory.outsideScan);
  } catch (err) {
    return fail(`The report could not be rendered: ${(err as Error).message}`, gates);
  }
  writeLatest(home, runId);
  return { status: 'done', doc, runDir, findingsPath, reportPaths };
}

/** Plain lines for the terminal: counts by priority and owner, dropped, gates. */
export function renderAuditSummary(doc: FindingsDoc): string[] {
  const p = doc.counts.byPriority;
  const o = doc.counts.byOwner;
  const lines = [
    `  Findings: ${doc.findings.length} (broken ${p.broken ?? 0}, P1 ${p.P1 ?? 0}, P2 ${p.P2 ?? 0}, P3 ${p.P3 ?? 0}, none ${p.none ?? 0})`,
    `  Owners: yours ${o.yours ?? 0}, vendor ${o.vendor ?? 0}, platform ${o.platform ?? 0}`,
    `  Dropped by the evidence check: ${doc.dropped.filter(d => d.gate === 'evidence').length}${doc.dropped.some(d => d.gate === 'schema') ? `; malformed: ${doc.dropped.filter(d => d.gate === 'schema').length}` : ''}`,
    `  Outside this scan: ${doc.inventory.outsideScan} files`,
    `  Gates: ${doc.gates.map(g => `${g.gate} ${g.passed ? 'passed' : 'FAILED'}`).join(', ')}${doc.repaired ? ' (after one repair)' : ''}`,
  ];
  return lines;
}

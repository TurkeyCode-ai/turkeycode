/**
 * `turkeycode audit --fix`: the latest audit's fixable findings, fixed by a
 * normal turkeycode run, then checked by a fresh audit.
 *
 *   latest audit -> refuse if HEAD or the working tree moved -> select ->
 *   confirm (TTY, unless --yes) -> fix spec (code, in the audit run folder) ->
 *   the existing `run` path in the target on feature branch pqc-fix/<run-id> ->
 *   re-audit the branch -> fix-result.json and a 'Fix result' report section
 *
 * There is no phase loop here. The build is the ordinary `turkeycode run`,
 * so it gets research, plan, build, QA, review and merge exactly as any
 * other run, and honours --no-push / --no-pr. The runner is passed in so
 * tests can replace it.
 */

import { execFileSync, spawn } from 'child_process';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { createInterface } from 'readline';
import { assertAuditableRepo, runAudit, writeReports, type AuditDeps, type FindingsDoc } from './index';
import { INVENTORY_FILE, type Inventory } from './inventory';
import { writeMasked } from './mask';
import { FIX_SPEC_FILE, generateFixSpec } from './fix-spec';
import { auditIsStale, loadLatestAudit, parseOnly, selectFindings, type FixPriority } from './fix-select';
import type { FixResult, FixResultEntry } from './report';
import { whereOf } from './report-model';
import type { AuditFinding } from './schemas';

export const FIX_RESULT_FILE = 'fix-result.json';
export const FIX_BRANCH_PREFIX = 'pqc-fix/';

/** What the fix asks the existing run path to do. */
export interface FixRunRequest {
  /** The audited repository: the run's working folder. */
  workDir: string;
  /** The generated fix spec (outside the repository). */
  specFile: string;
  /** The run's description (shown in the run's state and logs). */
  description: string;
  /** Feature branch the phase branches merge into: pqc-fix/<run-id>. */
  featureBranch: string;
  /** The branch the audit read (the feature branch is cut from it). */
  base: string;
  noPush: boolean;
  noPr: boolean;
  verbose: boolean;
  agent?: string;
}

/** Runs the existing orchestrator run path. Resolves with its exit code. */
export interface FixRunner {
  run(request: FixRunRequest): Promise<{ exitCode: number }>;
}

export interface AuditFixDeps {
  /** Session runner, audits root and clock, for the re-audit. */
  audit: AuditDeps;
  /** Default: `turkeycode run` in the target (cliRunner). */
  runner?: FixRunner;
  /** Asks a yes/no question (default: readline on stdin). */
  confirm?: (question: string) => Promise<boolean>;
  /** Whether to ask at all (default: stdin and stdout are TTYs). */
  isTTY?: boolean;
  log?: (line: string) => void;
  warn?: (line: string) => void;
}

export interface AuditFixOptions {
  /** --only, unparsed (default: broken,P1,P2,P3). */
  only?: string;
  yes?: boolean;
  noPush?: boolean;
  noPr?: boolean;
  verbose?: boolean;
  agent?: string;
  /** Run id for the re-audit (tests). */
  reauditRunId?: string;
}

export type AuditFixOutcome =
  | { status: 'refused'; exitCode: number; reason: string }
  | { status: 'nothing-selected'; exitCode: 0; sourceRunId: string }
  | { status: 'declined'; exitCode: 1; selected: AuditFinding[] }
  | { status: 'done'; exitCode: number; result: FixResult; resultPath: string; reportPaths?: { readme: string; html: string } };

function git(target: string, args: string[]): string {
  return execFileSync('git', args, { cwd: target, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** The checked-out branch, or null when HEAD is detached. */
export function currentBranch(target: string): string | null {
  try { return git(target, ['symbolic-ref', '--short', '-q', 'HEAD']) || null; } catch { return null; }
}

function branchExists(target: string, branch: string): boolean {
  try { git(target, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]); return true; } catch { return false; }
}

export function fixBranchName(runId: string): string {
  return `${FIX_BRANCH_PREFIX}${runId}`;
}

/** One terminal line per selected finding. */
export function selectionLines(selected: AuditFinding[]): string[] {
  return selected.map(f => `  [${f.priority}] ${f.id}  ${whereOf(f)}  ${f.algorithm}: ${f.fix.change.replace(/\s+/g, ' ').trim()}`);
}

const algKey = (a: string) => a.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Each selected finding against the re-audit. Still present when the
 * re-audit has a finding with the same stable id that is not 'fine'; or,
 * failing that, a new finding (an id the earlier audit did not have, as
 * when the cited line was edited) in the same file, category and algorithm
 * that is not 'fine'. Each re-audit finding matches at most one selection.
 */
export function matchFindings(selected: AuditFinding[], before: AuditFinding[], after: AuditFinding[]): FixResultEntry[] {
  const beforeIds = new Set(before.map(f => f.id));
  const active = after.filter(f => f.status !== 'fine');
  const used = new Set<string>();
  const base = (f: AuditFinding): FixResultEntry => ({ id: f.id, file: f.file, line: f.line, algorithm: f.algorithm, priority: f.priority, status: 'resolved' });
  const entries = selected.map(f => {
    const same = active.find(a => a.id === f.id);
    if (same) { used.add(same.id); return { ...base(f), status: 'still present' as const, matchedBy: 'id' as const, nowId: same.id }; }
    return null;
  });
  return selected.map((f, i) => {
    if (entries[i]) return entries[i] as FixResultEntry;
    const moved = active.find(a => !used.has(a.id) && !beforeIds.has(a.id) && a.file === f.file && a.category === f.category && algKey(a.algorithm) === algKey(f.algorithm));
    if (moved) { used.add(moved.id); return { ...base(f), status: 'still present', matchedBy: 'file and algorithm', nowId: moved.id }; }
    return base(f);
  });
}

function readOutsideScan(runDir: string): Inventory['outsideScan'] {
  try {
    const inv = JSON.parse(readFileSync(join(runDir, INVENTORY_FILE), 'utf-8')) as Partial<Inventory>;
    return Array.isArray(inv.outsideScan) ? inv.outsideScan : [];
  } catch {
    return [];
  }
}

async function readlineConfirm(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise<string>(res => rl.question(question, res));
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/**
 * The `turkeycode run` arguments for a fix. Always --allow-warnings: phases
 * gate on blockers only and there is no polish pass, because polish cleans
 * warnings across the whole repository, and a fix branch must carry only the
 * fix. Warnings QA reports stay in its verdicts for the reviewer.
 */
export function fixRunArgs(cliPath: string, req: FixRunRequest): string[] {
  const args = [cliPath, 'run', req.description, '--spec', req.specFile, '--feature', req.featureBranch, '--base', req.base, '--allow-warnings'];
  if (req.noPush) args.push('--no-push');
  if (req.noPr) args.push('--no-pr');
  if (req.verbose) args.push('--verbose');
  if (req.agent) args.push('--agent', req.agent);
  return args;
}

/**
 * The default runner: the `turkeycode run` command itself, as a child
 * process in the target. Same code path as a user typing it (createOrchestrator
 * with specFile, feature, base, noPush, noPr; the run lock; the agent pin),
 * with the target as its working folder, which is how the orchestrator finds
 * .turkey/. A child process because a run ends with process.exit on some
 * failures (exhausted QA exits 75), and the re-audit must still happen.
 */
export function cliRunner(cliPath: string = join(__dirname, '..', 'index.js')): FixRunner {
  return {
    run(req) {
      const args = fixRunArgs(cliPath, req);
      return new Promise(res => {
        const child = spawn(process.execPath, args, { cwd: req.workDir, stdio: 'inherit', env: process.env });
        child.on('error', () => res({ exitCode: 1 }));
        child.on('exit', (code, signal) => res({ exitCode: code ?? (signal ? 130 : 1) }));
      });
    },
  };
}

/**
 * `turkeycode audit --fix`. Never throws for an expected problem: refusals,
 * a failed run and a failed re-audit all come back with a non-zero exitCode.
 * exitCode is 0 only when nothing was selected, or every selected finding
 * is resolved.
 */
export async function runAuditFix(target: string, opts: AuditFixOptions, deps: AuditFixDeps): Promise<AuditFixOutcome> {
  const log = deps.log ?? (() => {});
  const warn = deps.warn ?? log;
  const root = resolve(target);
  const refuse = (reason: string, exitCode = 1): AuditFixOutcome => ({ status: 'refused', exitCode, reason });

  let only: FixPriority[];
  try {
    only = parseOnly(opts.only);
  } catch (err) {
    return refuse((err as Error).message, 2);
  }
  try {
    assertAuditableRepo(root);
  } catch (err) {
    return refuse((err as Error).message, 2);
  }

  const loaded = loadLatestAudit(root, deps.audit.auditRoot);
  if (!loaded.ok) return refuse(loaded.reason);
  const source = loaded.audit;
  const stale = auditIsStale(source.doc, root);
  if (stale) return refuse(stale);

  const selected = selectFindings(source.doc.findings, only);
  log(`  Latest audit: ${source.runId} (commit ${source.doc.head.slice(0, 12)}, ${source.doc.findings.length} findings)`);
  if (selected.length === 0) {
    log(`  Nothing to fix: no finding in ${source.runId} is yours, fixable by turkeycode and in ${only.join(', ')}.`);
    return { status: 'nothing-selected', exitCode: 0, sourceRunId: source.runId };
  }

  const base = currentBranch(root);
  if (!base) return refuse(`HEAD is detached in ${root}. Check out the branch the audit read, so the fix branch can be cut from it.`);

  const branch = fixBranchName(source.runId);
  log(`  Selected ${selected.length} ${selected.length === 1 ? 'finding' : 'findings'} (${only.join(', ')}):`);
  for (const line of selectionLines(selected)) log(line);
  log('');
  log(`  A turkeycode run will fix these on branch ${branch} (cut from ${base}${opts.noPush ? ', not pushed' : ''}${opts.noPr || opts.noPush ? ', no pull request' : ''}), then the branch is audited again.`);

  const ask = deps.isTTY ?? (process.stdin.isTTY === true && process.stdout.isTTY === true);
  if (ask && !opts.yes) {
    const ok = await (deps.confirm ?? readlineConfirm)('  Proceed? [y/N] ');
    if (!ok) {
      log('  Nothing changed.');
      return { status: 'declined', exitCode: 1, selected };
    }
  }

  const startedAt = (deps.audit.now ?? (() => new Date()))();
  const specPath = join(source.runDir, FIX_SPEC_FILE);
  writeMasked(specPath, generateFixSpec(selected, source.doc));
  log(`  Fix spec: ${specPath}`);

  const runner = deps.runner ?? cliRunner();
  let error: string | undefined;
  try {
    const { exitCode } = await runner.run({
      workDir: root,
      specFile: specPath,
      description: `Post-quantum readiness fixes from audit ${source.runId}`,
      featureBranch: branch,
      base,
      noPush: opts.noPush === true,
      noPr: opts.noPush === true || opts.noPr === true,
      verbose: opts.verbose === true,
      agent: opts.agent,
    });
    if (exitCode !== 0) error = `The build run exited with code ${exitCode}.`;
  } catch (err) {
    error = `The build run could not run: ${(err as Error).message}`;
  }

  const finish = (doc: FindingsDoc | null, reauditRunId: string | null, runDir: string, extraError?: string) => {
    const problem = [error, extraError].filter(Boolean).join(' ') || undefined;
    const entries = doc
      ? matchFindings(selected, source.doc.findings, doc.findings)
      : selected.map(f => ({ id: f.id, file: f.file, line: f.line, algorithm: f.algorithm, priority: f.priority, status: 'still present' as const }));
    const resolvedCount = entries.filter(e => e.status === 'resolved').length;
    const result: FixResult = {
      sourceRunId: source.runId,
      reauditRunId,
      branch,
      specPath,
      startedAt: startedAt.toISOString(),
      finishedAt: (deps.audit.now ?? (() => new Date()))().toISOString(),
      selected: entries.length,
      resolved: resolvedCount,
      stillPresent: entries.length - resolvedCount,
      allResolved: resolvedCount === entries.length && !problem,
      ...(problem ? { error: problem } : {}),
      entries,
    };
    const resultPath = join(runDir, FIX_RESULT_FILE);
    writeMasked(resultPath, result);
    return { result, resultPath };
  };

  if (!branchExists(root, branch)) {
    const { result, resultPath } = finish(null, null, source.runDir, `Branch ${branch} does not exist, so there is nothing to audit again.`);
    return { status: 'done', exitCode: 1, result, resultPath };
  }
  if (currentBranch(root) !== branch) {
    try {
      git(root, ['checkout', '--quiet', branch]);
    } catch (err) {
      const { result, resultPath } = finish(null, null, source.runDir, `Could not check out ${branch} for the re-audit: ${(err as Error).message.split('\n')[0]}`);
      return { status: 'done', exitCode: 1, result, resultPath };
    }
  }

  log('');
  log(`  Auditing ${branch} again...`);
  const again = await runAudit(root, deps.audit, { log, ...(opts.reauditRunId ? { runId: opts.reauditRunId } : {}) });
  if (again.status === 'failed') {
    warn(`  The re-audit failed: ${again.reason}`);
    const { result, resultPath } = finish(null, null, again.runDir ?? source.runDir, `The re-audit failed: ${again.reason}`);
    return { status: 'done', exitCode: 1, result, resultPath };
  }

  const { result, resultPath } = finish(again.doc, again.doc.runId, again.runDir);
  const paths = writeReports(again.doc, again.runDir, readOutsideScan(again.runDir), result);
  log(`  Fix result: ${result.resolved} of ${result.selected} resolved, ${result.stillPresent} still present.`);
  for (const e of result.entries) log(`  ${e.status === 'resolved' ? 'resolved     ' : 'still present'}  ${e.id}  ${whereOf(e)}  ${e.algorithm}`);
  if (result.error) warn(`  ${result.error}`);
  log(`  The repository is on ${branch}; ${base} is unchanged.`);
  return { status: 'done', exitCode: result.allResolved ? 0 : 1, result, resultPath, reportPaths: { readme: paths.readme, html: paths.html } };
}


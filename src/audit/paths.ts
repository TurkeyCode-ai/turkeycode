/**
 * Where an audit's output lives: ~/.turkeycode/audits/<project-slug>/<run-id>/,
 * outside the audited repository, with a 'latest' file in the project folder
 * naming the newest run. Mirrors simHome in src/simulate/index.ts.
 */

import { createHash } from 'crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { basename, dirname, join, relative, isAbsolute, resolve } from 'path';

export const LATEST_FILE = 'latest';

export function defaultAuditRoot(): string {
  return join(homedir(), '.turkeycode', 'audits');
}

/** Folder-name slug plus a short hash of the real path, so two "api" repos never share a folder. */
export function projectSlug(target: string): string {
  let real = target;
  try { real = realpathSync(target); } catch { /* keep the path as given */ }
  const name = basename(real).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
  const hash = createHash('sha256').update(real).digest('hex').slice(0, 8);
  return `${name}-${hash}`;
}

/** The project's audit folder (holds one folder per run and the 'latest' file). */
export function auditHome(target: string, root: string = defaultAuditRoot()): string {
  return join(root, projectSlug(target));
}

export function newAuditRunId(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `audit-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}

export function auditRunDir(target: string, runId: string, root: string = defaultAuditRoot()): string {
  if (!/^[A-Za-z0-9._-]+$/.test(runId) || runId === '.' || runId === '..') {
    throw new Error(`Not a usable audit run id: ${JSON.stringify(runId)}`);
  }
  return join(auditHome(target, root), runId);
}

/** Records runId as the newest run for this project. */
export function writeLatest(home: string, runId: string): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, LATEST_FILE), `${runId}\n`, 'utf-8');
}

/** The newest run id for this project, or null when there is none (or it no longer exists). */
export function readLatest(home: string): string | null {
  const file = join(home, LATEST_FILE);
  if (!existsSync(file)) return null;
  const id = readFileSync(file, 'utf-8').trim();
  if (!id || !/^[A-Za-z0-9._-]+$/.test(id) || id === '.' || id === '..') return null;
  return existsSync(join(home, id)) ? id : null;
}

/** True when `path` is `dir` or anywhere beneath it. */
export function isInside(path: string, dir: string): boolean {
  const real = (p: string): string => {
    const abs = resolve(p);
    try { return realpathSync(abs); } catch { /* not there yet: resolve the nearest existing parent */ }
    const parent = dirname(abs);
    return parent === abs ? abs : join(real(parent), basename(abs));
  };
  const rel = relative(real(dir), real(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * The read-only check (invariant 1): an audit never changes the audited
 * repository. A snapshot is HEAD plus `git status --porcelain` (every
 * untracked file listed by name) plus a hash of each file that was already
 * changed, so editing a file that was dirty before the audit is caught too.
 */

import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { existsSync, lstatSync, readFileSync } from 'fs';
import { join } from 'path';

export interface RepoSnapshot {
  head: string | null;
  porcelain: string;
  /** Content hash of every path the porcelain status lists ('missing' when gone, 'dir' for a folder). */
  dirty: Record<string, string>;
}

function git(target: string, args: string[]): string {
  return execFileSync('git', args, { cwd: target, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Paths named in porcelain v1 lines ("XY path" or "XY old -> new"). */
export function porcelainPaths(porcelain: string): string[] {
  const out: string[] = [];
  for (const line of porcelain.split('\n')) {
    if (line.length < 4) continue;
    const rest = line.slice(3);
    const arrow = rest.indexOf(' -> ');
    for (const p of arrow >= 0 ? [rest.slice(0, arrow), rest.slice(arrow + 4)] : [rest]) {
      out.push(p.startsWith('"') && p.endsWith('"') ? JSON.parse(p) as string : p);
    }
  }
  return out;
}

function fileHash(abs: string): string {
  if (!existsSync(abs)) return 'missing';
  try {
    const st = lstatSync(abs);
    if (st.isDirectory()) return 'dir';
    if (st.isSymbolicLink()) return 'link';
    return createHash('sha256').update(readFileSync(abs)).digest('hex');
  } catch {
    return 'unreadable';
  }
}

export function snapshotRepo(target: string): RepoSnapshot {
  let head: string | null = null;
  try { head = git(target, ['rev-parse', 'HEAD']).trim() || null; } catch { /* no commits yet */ }
  const porcelain = git(target, ['status', '--porcelain', '--untracked-files=all']).replace(/\n+$/, '');
  const dirty: Record<string, string> = {};
  for (const p of porcelainPaths(porcelain)) dirty[p] = fileHash(join(target, p));
  return { head, porcelain, dirty };
}

/**
 * Null when nothing changed; otherwise one message naming every change:
 * HEAD moving, status lines that appeared or went away, and files that were
 * already changed before the audit and have been changed again.
 */
export function compareSnapshots(before: RepoSnapshot, after: RepoSnapshot): string | null {
  const parts: string[] = [];
  if (before.head !== after.head) {
    parts.push(`HEAD moved from ${before.head ?? '(no commit)'} to ${after.head ?? '(no commit)'}`);
  }
  const lines = (s: string) => new Set(s.split('\n').filter(Boolean));
  const b = lines(before.porcelain);
  const a = lines(after.porcelain);
  const appeared = [...a].filter(l => !b.has(l));
  const vanished = [...b].filter(l => !a.has(l));
  if (appeared.length) parts.push(`new in git status: ${appeared.map(l => l.trim()).join(', ')}`);
  if (vanished.length) parts.push(`gone from git status: ${vanished.map(l => l.trim()).join(', ')}`);
  const edited = Object.keys(before.dirty).filter(p => p in after.dirty && before.dirty[p] !== after.dirty[p]);
  if (edited.length) parts.push(`changed again (already modified before the audit): ${edited.join(', ')}`);
  if (parts.length === 0) return null;
  return `The audited repository changed during the audit: ${parts.join('; ')}.`;
}

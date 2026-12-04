/**
 * The evidence check (invariant 3): every finding must point at something a
 * person can open, as it was at the audit's recorded HEAD.
 *
 *   - a line in a file: the excerpt, whitespace ignored, must match a line
 *     within 2 lines of the cited one (read with `git show <head>:<file>`);
 *   - a dependency: the cited manifest or lock file is in the inventory, and
 *     the excerpt names one of the crypto libraries the inventory read there;
 *   - a key or certificate file: the file is one the inventory parsed.
 *
 * A finding that fails is returned in `dropped` with the reason, never
 * silently removed. The comparison also tries the line with secrets masked,
 * because the session is told to report secrets masked.
 */

import { execFileSync } from 'child_process';
import type { Inventory } from './inventory';
import { maskSecrets } from './mask';
import { normaliseExcerpt, type AuditFinding, type DroppedFinding } from './schemas';

/** How far from the cited line the excerpt may sit. */
export const EVIDENCE_WINDOW = 2;
/** More than this share dropped by the evidence check earns one repair session. */
export const EVIDENCE_REPAIR_SHARE = 0.25;

export interface EvidenceResult {
  kept: AuditFinding[];
  dropped: DroppedFinding[];
}

/** Reads a file as it was at `head`. Null when it is not in that commit. */
export type FileAtHead = (file: string) => string | null;

export function gitFileReader(target: string, head: string): FileAtHead {
  const cache = new Map<string, string | null>();
  return (file: string) => {
    if (cache.has(file)) return cache.get(file) ?? null;
    let text: string | null = null;
    try {
      text = execFileSync('git', ['show', `${head}:${file}`], {
        cwd: target, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch { /* not in that commit */ }
    cache.set(file, text);
    return text;
  };
}

/** Non-empty excerpt lines, normalised. */
function excerptLines(excerpt: string): string[] {
  return excerpt.split('\n').map(normaliseExcerpt).filter(Boolean);
}

function lineMatches(sourceLine: string, wanted: string): boolean {
  const raw = normaliseExcerpt(sourceLine);
  if (!raw) return false;
  if (raw === wanted || raw.includes(wanted)) return true;
  const masked = normaliseExcerpt(maskSecrets(sourceLine));
  return masked === wanted || masked.includes(wanted);
}

/** Minimum normalised length for a partial-line excerpt, so "(" never matches. */
const MIN_PARTIAL = 6;

/**
 * Null when the excerpt sits within EVIDENCE_WINDOW of the cited line, else
 * the reason it does not. Each excerpt line must match a source line in the
 * window, in order (a multi-line excerpt widens the window by its length).
 */
export function checkLineEvidence(text: string, line: number, excerpt: string): string | null {
  const lines = text.replace(/\r/g, '').split('\n');
  if (text.endsWith('\n')) lines.pop();
  const wanted = excerptLines(excerpt);
  if (wanted.length === 0) return 'the excerpt is empty';
  if (line > lines.length) return `line ${line} does not exist (the file has ${lines.length} lines)`;
  for (const w of wanted) {
    const exact = lines.some(l => normaliseExcerpt(l) === w);
    if (w.length < MIN_PARTIAL && !exact) return `the excerpt "${w}" is too short to identify a line`;
  }
  const lo = Math.max(1, line - EVIDENCE_WINDOW);
  const hi = Math.min(lines.length, line + EVIDENCE_WINDOW + wanted.length - 1);
  let from = lo;
  for (const w of wanted) {
    let found = -1;
    for (let n = from; n <= hi; n++) {
      if (lineMatches(lines[n - 1], w)) { found = n; break; }
    }
    if (found < 0) {
      const elsewhere = lines.findIndex(l => lineMatches(l, w));
      return elsewhere >= 0
        ? `the excerpt is on line ${elsewhere + 1}, not within ${EVIDENCE_WINDOW} lines of line ${line}`
        : `the excerpt does not match any line within ${EVIDENCE_WINDOW} lines of line ${line} (nor anywhere in the file)`;
    }
    from = found + 1;
  }
  return null;
}

function dependencyEvidence(f: AuditFinding, inventory: Inventory): string | null {
  const manifest = inventory.manifests.find(m => m.file === f.file);
  if (!manifest) return `${f.file} is not a manifest or lock file the inventory read`;
  const text = f.excerpt.toLowerCase();
  const named = manifest.libraries.some(l => text.includes(l.name.toLowerCase()));
  return named ? null : `the excerpt names none of the crypto libraries the inventory found in ${f.file} (${manifest.libraries.map(l => l.name).join(', ') || 'none'})`;
}

/**
 * Splits findings into kept and dropped. `head` is the commit recorded before
 * the session ran; `readAtHead` defaults to `git show` in the target.
 */
export function checkEvidence(
  findings: AuditFinding[],
  target: string,
  head: string,
  inventory: Inventory,
  readAtHead: FileAtHead = gitFileReader(target, head)
): EvidenceResult {
  const kept: AuditFinding[] = [];
  const dropped: DroppedFinding[] = [];
  const keyFiles = new Set(inventory.keys.map(k => k.file));
  const drop = (f: AuditFinding, reason: string) => dropped.push({ gate: 'evidence', reason, finding: { ...f } });

  for (const f of findings) {
    // Key and certificate files: the inventory parsed them; their content is never quoted.
    if (keyFiles.has(f.file)) { kept.push(f); continue; }

    const text = readAtHead(f.file);
    if (f.category === 'dependency' && inventory.manifests.some(m => m.file === f.file)) {
      // Verified against the manifest the inventory read; a cited line, when given, must also hold.
      const dep = dependencyEvidence(f, inventory);
      if (dep) { drop(f, dep); continue; }
      if (f.line !== null && text !== null) {
        const why = checkLineEvidence(text, f.line, f.excerpt);
        if (why) { drop(f, why); continue; }
      }
      kept.push(f);
      continue;
    }
    if (text === null) { drop(f, `${f.file} is not in the repository at ${head.slice(0, 12)}`); continue; }
    if (f.line === null) { drop(f, `no line is cited, and ${f.file} is not a key or certificate file the inventory parsed`); continue; }
    const why = checkLineEvidence(text, f.line, f.excerpt);
    if (why) { drop(f, why); continue; }
    kept.push(f);
  }
  return { kept, dropped };
}

/** True when the evidence check dropped more than a quarter of what it was given. */
export function evidenceNeedsRepair(checked: number, dropped: number): boolean {
  return checked > 0 && dropped / checked > EVIDENCE_REPAIR_SHARE;
}

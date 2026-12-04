/**
 * The finding contract for a post-quantum audit, and the schema gate.
 *
 * The audit session writes findings.raw.json; code checks every field here.
 * The id is never the session's: code computes it from the category, the file
 * and the whitespace-normalised excerpt, so the same use of cryptography keeps
 * the same id from one audit to the next (and across a --fix re-audit).
 */

import { createHash } from 'crypto';
import { isAbsolute, relative, resolve, sep } from 'path';
import { isKeyFileName } from './keys';

export const FINDING_CATEGORIES = [
  'key establishment',
  'signature',
  'public-key encryption',
  'symmetric encryption',
  'hash',
  'random number generation',
  'protocol configuration',
  'secret',
  'dependency',
] as const;
export const FINDING_STATUSES = ['quantum-vulnerable', 'classically broken', 'fine', 'needs review'] as const;
export const FINDING_OWNERS = ['yours', 'vendor', 'platform'] as const;
export const FINDING_LIFETIMES = ['short', 'long', 'unclear'] as const;
export const FINDING_PRIORITIES = ['broken', 'P1', 'P2', 'P3', 'none'] as const;

export type FindingCategory = typeof FINDING_CATEGORIES[number];
export type FindingStatus = typeof FINDING_STATUSES[number];
export type FindingOwner = typeof FINDING_OWNERS[number];
export type FindingLifetime = typeof FINDING_LIFETIMES[number];
export type FindingPriority = typeof FINDING_PRIORITIES[number];

export interface FindingFix {
  /** What has to change. */
  change: string;
  /** What to use instead (a vetted library, platform API or protocol setting). */
  use: string;
  /** The first concrete step. */
  first: string;
  /** The test that would show it is fixed. */
  test: string;
  /** True only for the kinds of change `audit --fix` may make (see the prompt's locked lists). */
  turkeycode_can_fix: boolean;
  /**
   * Code already deployed somewhere else that has to change in step with this
   * fix (firmware on devices in the field, a shipped desktop or mobile app, a
   * partner's system), named in a sentence; empty when there is none.
   * Changing one side alone breaks the other, so a finding with a counterpart
   * is never fixed by `audit --fix`, whatever turkeycode_can_fix says.
   */
  deployed_counterpart: string;
}

/**
 * Whether `audit --fix` may take on a finding. The one place this is decided:
 * selection, the plan's fixable list and the fix spec all ask here. A missing
 * deployed_counterpart (an audit from before the field existed) counts as
 * unknown, so not fixable.
 */
export function isFixable(f: AuditFinding): boolean {
  return f.owner === 'yours'
    && f.fix?.turkeycode_can_fix === true
    && typeof f.fix.deployed_counterpart === 'string'
    && f.fix.deployed_counterpart.trim() === ''
    && f.status !== 'fine'
    && f.category !== 'signature'
    && f.priority !== 'none';
}

export interface AuditFinding {
  /** Stable id, set by code: hash of category, file and normalised excerpt. */
  id: string;
  /** Path relative to the audited repository. */
  file: string;
  /** 1-based line; null only for key and certificate files, which have no meaningful line. */
  line: number | null;
  excerpt: string;
  algorithm: string;
  key_size: number | string | null;
  category: FindingCategory;
  status: FindingStatus;
  owner: FindingOwner;
  exposure: string;
  lifetime: FindingLifetime;
  priority: FindingPriority;
  why: string;
  fix: FindingFix;
}

/** A finding removed by a gate, with the reason. Never removed silently. */
export interface DroppedFinding {
  gate: 'schema' | 'evidence';
  reason: string;
  /** The finding as far as it could be read (fields may be missing for schema drops). */
  finding: Partial<AuditFinding> & Record<string, unknown>;
}

export interface SchemaResult {
  findings: AuditFinding[];
  /** Entries that are not valid findings, each with its problems. */
  invalid: DroppedFinding[];
  /** Every problem, one line each, for the gate result and the repair prompt. */
  errors: string[];
  /** The top-level shape itself was wrong (not JSON, no findings array). */
  unusable: boolean;
}

/** Whitespace removed entirely, so indentation, wrapping and spacing never decide a match. */
export function normaliseExcerpt(text: string): string {
  return text.replace(/\s+/g, '');
}

export function findingId(category: string, file: string, excerpt: string): string {
  const h = createHash('sha256').update(`${category}\0${file}\0${normaliseExcerpt(excerpt)}`).digest('hex');
  return `pqc-${h.slice(0, 12)}`;
}

/**
 * The cited path relative to the target, with forward slashes. Absolute paths
 * inside the target are made relative; anything that leaves it returns null.
 */
export function normaliseFindingPath(file: string, target: string): string | null {
  const trimmed = file.trim().replace(/^\.\//, '');
  if (!trimmed) return null;
  const root = resolve(target);
  const abs = isAbsolute(trimmed) ? resolve(trimmed) : resolve(root, trimmed);
  const rel = relative(root, abs);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

function checkOne(raw: unknown, target: string): { finding?: AuditFinding; problems: string[] } {
  const problems: string[] = [];
  if (!isObj(raw)) return { problems: ['is not an object'] };

  const requiredText = ['file', 'excerpt', 'algorithm', 'exposure', 'why'] as const;
  for (const k of requiredText) if (!str(raw[k])) problems.push(`"${k}" must be a non-empty string`);

  const enumField = (k: string, allowed: readonly string[]) => {
    if (typeof raw[k] !== 'string' || !allowed.includes(raw[k] as string)) {
      problems.push(`"${k}" must be one of ${allowed.map(a => JSON.stringify(a)).join(', ')} (got ${JSON.stringify(raw[k])})`);
    }
  };
  enumField('category', FINDING_CATEGORIES);
  enumField('status', FINDING_STATUSES);
  enumField('owner', FINDING_OWNERS);
  enumField('lifetime', FINDING_LIFETIMES);
  enumField('priority', FINDING_PRIORITIES);

  const line = raw.line;
  if (line !== null && !(typeof line === 'number' && Number.isInteger(line) && line >= 1)) {
    problems.push(`"line" must be a whole number from 1 (or null for a key or certificate file), got ${JSON.stringify(line)}`);
  }
  const ks = raw.key_size;
  if (!(ks === null || ks === undefined || (typeof ks === 'number' && Number.isFinite(ks) && ks > 0) || typeof ks === 'string')) {
    problems.push(`"key_size" must be a number, a string or null (got ${JSON.stringify(ks)})`);
  }

  if (!isObj(raw.fix)) {
    problems.push('"fix" must be an object with change, use, first, test, turkeycode_can_fix and deployed_counterpart');
  } else {
    for (const k of ['change', 'use', 'first', 'test'] as const) {
      if (typeof raw.fix[k] !== 'string') problems.push(`"fix.${k}" must be a string`);
    }
    if (typeof raw.fix.turkeycode_can_fix !== 'boolean') problems.push('"fix.turkeycode_can_fix" must be true or false');
    if (typeof raw.fix.deployed_counterpart !== 'string') {
      problems.push('"fix.deployed_counterpart" must be a string: the deployed code that must change with this fix, or "" when there is none');
    }
  }

  let file: string | null = null;
  if (str(raw.file)) {
    file = normaliseFindingPath(raw.file, target);
    if (!file) problems.push(`"file" must be a path inside the audited repository (got ${JSON.stringify(raw.file)})`);
  }

  // Rules tying fields together (the priority rules in the prompt, the parts code can check).
  if (problems.length === 0) {
    if (raw.status === 'classically broken' && raw.priority !== 'broken') problems.push('a "classically broken" finding must have priority "broken"');
    if (raw.priority === 'broken' && raw.status !== 'classically broken') problems.push('priority "broken" is only for status "classically broken"');
    if (raw.status === 'fine' && raw.priority !== 'none') problems.push('a "fine" finding must have priority "none"');
    if (line === null && raw.category !== 'dependency' && !isKeyFileName(String(raw.file))) {
      problems.push('"line" may be null only for a key or certificate file');
    }
  }
  if (problems.length > 0) return { problems };

  const fix = raw.fix as Record<string, unknown>;
  const finding: AuditFinding = {
    id: findingId(raw.category as string, file as string, raw.excerpt as string),
    file: file as string,
    line: line as number | null,
    excerpt: (raw.excerpt as string).replace(/\r/g, ''),
    algorithm: (raw.algorithm as string).trim(),
    key_size: (ks ?? null) as number | string | null,
    category: raw.category as FindingCategory,
    status: raw.status as FindingStatus,
    owner: raw.owner as FindingOwner,
    exposure: (raw.exposure as string).trim(),
    lifetime: raw.lifetime as FindingLifetime,
    priority: raw.priority as FindingPriority,
    why: (raw.why as string).trim(),
    fix: {
      change: fix.change as string,
      use: fix.use as string,
      first: fix.first as string,
      test: fix.test as string,
      turkeycode_can_fix: fix.turkeycode_can_fix as boolean,
      deployed_counterpart: typeof fix.deployed_counterpart === 'string' ? fix.deployed_counterpart.trim() : '',
    },
  };
  return { finding, problems };
}

/**
 * Checks a parsed findings.raw.json. Accepts `{ "findings": [...] }` or a bare
 * array. Valid findings get their id from code (any id the session wrote is
 * replaced); two findings with the same id get -2, -3 suffixes in order.
 */
export function validateFindings(raw: unknown, target: string): SchemaResult {
  const list = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.findings) ? raw.findings : null;
  if (!list) {
    return { findings: [], invalid: [], errors: ['The file must be a JSON object with a "findings" array.'], unusable: true };
  }
  const findings: AuditFinding[] = [];
  const invalid: DroppedFinding[] = [];
  const errors: string[] = [];
  const seen = new Map<string, number>();
  list.forEach((entry, i) => {
    const { finding, problems } = checkOne(entry, target);
    if (!finding) {
      const where = isObj(entry) && typeof entry.file === 'string' ? ` (${entry.file}${typeof entry.line === 'number' ? `:${entry.line}` : ''})` : '';
      errors.push(`findings[${i}]${where}: ${problems.join('; ')}`);
      invalid.push({ gate: 'schema', reason: problems.join('; '), finding: isObj(entry) ? entry : { value: entry } });
      return;
    }
    const n = (seen.get(finding.id) ?? 0) + 1;
    seen.set(finding.id, n);
    if (n > 1) finding.id = `${finding.id}-${n}`;
    findings.push(finding);
  });
  return { findings, invalid, errors, unusable: false };
}

/** Parses the session's file text, turning a JSON syntax error into a schema result. */
export function parseFindingsText(text: string, target: string): SchemaResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { findings: [], invalid: [], errors: [`The file is not valid JSON: ${(err as Error).message.split('\n')[0]}`], unusable: true };
  }
  return validateFindings(raw, target);
}

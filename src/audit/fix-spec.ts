/**
 * `audit --fix`, step two: the build spec, written by code from the selected
 * findings. No session drafts it, so nothing outside the selection can creep
 * in: the invariants, one section per finding, and the never-change list as
 * an explicit out-of-scope section.
 */

import type { FindingsDoc } from './index';
import { whereOf } from './report-model';
import { isFixable, type AuditFinding } from './schemas';

export const FIX_SPEC_FILE = 'fix-spec.md';

/** What every fix run must hold to. */
export const FIX_INVARIANTS: readonly string[] = [
  'No hand-written cryptography. Never implement a cipher, hash, signature, key exchange, padding scheme or random number generator yourself.',
  'Use only vetted libraries, platform APIs and protocol settings: the language\'s standard crypto module, the platform\'s TLS stack, or a maintained, widely used library.',
  'Keep the project\'s tests passing. Run the existing test suite before and after; a fix that breaks a test is not done.',
  'Change only the findings listed below. Do not refactor, reformat or "improve" any other code, and do not touch any other use of cryptography, even one that looks wrong.',
  'Crypto agility: where a finding is fixed, put the algorithm choice in one named place (a constant, a config value or a small wrapper) so it can be changed again without hunting through the code.',
];

/** What a fix run may change at all (from the spec's locked list). */
export const FIX_MAY_CHANGE: readonly string[] = [
  'TLS and other protocol settings (minimum versions, cipher suites, named groups).',
  'Crypto library and runtime upgrades.',
  'Replacing MD5, SHA-1, DES, 3DES, RC4 and RSA under 2048 bits with vetted replacements.',
  'Crypto agility: moving an algorithm choice into one named, configurable place.',
];

/** What a fix run must never change, whatever a finding says. */
export const FIX_NEVER_CHANGE: readonly string[] = [
  'Signature algorithm migration (for example RSA or ECDSA signatures to ML-DSA or SLH-DSA). That needs coordination with every verifier.',
  'Key or certificate generation or rotation: never create, replace, re-issue or delete a key, certificate or keystore.',
  'Anything vendor- or platform-owned: bundled vendor code, vendored dependencies, platform defaults, vendor certificates.',
  'Firmware signing infrastructure.',
];

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function fence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map(s => s.length));
  const f = '`'.repeat(longest + 1);
  return `${f}\n${text.replace(/\r/g, '').replace(/\n+$/, '')}\n${f}`;
}

function field(label: string, value: string): string {
  return `- **${label}:** ${oneLine(value) || '(not given)'}`;
}

function findingSection(f: AuditFinding, n: number): string {
  return [
    `### ${n}. ${f.id}: ${oneLine(f.algorithm)}${f.key_size !== null && f.key_size !== '' ? ` (${f.key_size})` : ''} in ${whereOf(f)}`,
    '',
    field('Id', f.id),
    field('File', f.file),
    field('Line', f.line === null ? 'none (whole file)' : String(f.line)),
    field('Classification', `${f.status}; ${f.category}; priority ${f.priority}`),
    field('Why', f.why),
    '',
    'Excerpt (as audited):',
    '',
    fence(f.excerpt),
    '',
    field('Change', f.fix.change),
    field('Use', f.fix.use),
    field('First step', f.fix.first),
    field('Test', f.fix.test),
    '',
    `**Done when:** ${oneLine(f.fix.test) || 'a test exercises this code path'} passes, the project's existing tests still pass, and ${f.algorithm.trim()} is no longer used at ${whereOf(f)}.`,
  ].join('\n');
}

/**
 * The fix spec for `selected` (already filtered by selectFindings). Throws
 * if a finding outside the may-change scope slipped through: a vendor- or
 * platform-owned one, a signature, or one the audit did not mark
 * turkeycode_can_fix.
 */
export function generateFixSpec(selected: AuditFinding[], auditDoc: FindingsDoc): string {
  for (const f of selected) {
    if (!isFixable(f)) {
      const counterpart = f.fix?.deployed_counterpart?.trim();
      throw new Error(`Finding ${f.id} is not fixable by turkeycode (owner ${f.owner}, turkeycode_can_fix ${f.fix?.turkeycode_can_fix}${counterpart ? `, deployed counterpart: ${counterpart}` : ''}).`);
    }
  }
  const files = [...new Set(selected.map(f => f.file))].sort();
  const parts: string[] = [
    '# Post-quantum readiness fixes',
    '',
    `Fix exactly ${selected.length} ${selected.length === 1 ? 'finding' : 'findings'} from the audit ${auditDoc.runId} of this repository (commit ${auditDoc.head.slice(0, 12)}). `
      + 'Each finding below is cited by file and line at that commit. This is a small, contained change: plan it as one phase unless the findings truly need more.',
    '',
    '## Invariants',
    '',
    ...FIX_INVARIANTS.map(i => `- ${i}`),
    '',
    '## What this run may change',
    '',
    ...FIX_MAY_CHANGE.map(i => `- ${i}`),
    '',
    `Files in scope: ${files.map(f => `\`${f}\``).join(', ') || '(none)'}, plus the tests that cover them and, only if a finding asks for a library or runtime upgrade, the project's dependency manifest and lock file.`,
    '',
    '## Findings to fix',
    '',
    selected.map((f, i) => findingSection(f, i + 1)).join('\n\n'),
    '',
    '## Out of scope (never change)',
    '',
    'These are out of scope even when a listed finding seems to point at them. If a fix cannot be made without one of them, leave that finding unfixed and say why in the phase notes.',
    '',
    ...FIX_NEVER_CHANGE.map(i => `- ${i}`),
    '- Any other finding from the audit, and any code not needed for the findings above.',
    '',
    '## Acceptance',
    '',
    '- Every finding above is fixed as described, with the test named in its section.',
    '- The project\'s existing test suite passes.',
    '- No other use of cryptography changed. The run is followed by a fresh audit of the branch, which checks each finding by its id, file and algorithm.',
    '',
  ];
  return parts.join('\n');
}

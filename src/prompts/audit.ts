/**
 * The post-quantum audit session's prompt.
 *
 * One session reads the target repository (absolute path, read-only tool set,
 * no web) and writes findings.raw.json in its own working folder, the audit's
 * run folder outside the repository. The facts it may cite come from
 * src/audit/pqc-reference.ts, never from a lookup at audit time. Code checks
 * everything it writes afterwards (schema, evidence, masking, read-only).
 */

import type { Inventory } from '../audit/inventory';
import type { PqcReference } from '../audit/pqc-reference';
import {
  FINDING_CATEGORIES, FINDING_LIFETIMES, FINDING_OWNERS, FINDING_PRIORITIES, FINDING_STATUSES,
} from '../audit/schemas';
import { oneTurnRule } from './one-turn';

export const AUDIT_RAW_FILE = 'findings.raw.json';
export const AUDIT_DONE_FILE = 'findings.raw.done';

/** Inventory JSON above this size is cut down in the prompt; the full file is in the run folder. */
const INVENTORY_PROMPT_CHARS = 60_000;

/** What `audit --fix` may change (locked decision). */
export const CAN_FIX = [
  'TLS and protocol settings (versions, key-exchange groups)',
  'crypto library and runtime upgrades',
  'replacing classically broken algorithms (MD5, SHA-1, DES, 3DES, RC4, RSA under 2048 bits) with vetted ones',
  'moving hard-coded algorithm choices to one place (crypto agility)',
] as const;

/** What `audit --fix` never changes (locked decision): reported for a person to carry out. */
export const NEVER_FIX = [
  'signature algorithm migration',
  'key or certificate generation or rotation',
  'anything owned by a vendor or platform',
  'firmware signing infrastructure',
] as const;

const list = (xs: readonly string[]) => xs.map(x => `"${x}"`).join(', ');

function referenceSection(ref: PqcReference): string {
  const facts = ref.facts.map(f => {
    const note = f.note ? `\n  Note: ${f.note}` : '';
    return `- [${f.id}] ${f.statement}\n  Sources (${f.sourceKind}): ${f.sources.join(', ')}${note}`;
  }).join('\n');
  const repl = ref.replacements.map(r =>
    `- ${r.name} (${r.standard}), ${r.purpose}: replaces ${r.replaces.join(', ')}; parameter sets ${r.parameterSets.join(', ')}${r.recommendedDefault ? `; recommended default ${r.recommendedDefault}` : ''}. Source: ${r.source}`
  ).join('\n');
  return `As of ${ref.asOf}. These are the only post-quantum facts you may rely on. Do not look anything up.

Quantum-vulnerable public-key algorithms: ${ref.quantumVulnerable.join(', ')}.
Classically broken today (no quantum computer needed): ${ref.classicallyBroken.join(', ')}, and RSA keys under 2048 bits.

Replacements:
${repl}

Facts:
${facts}`;
}

function inventorySection(inv: Inventory): string {
  let json = JSON.stringify({
    commit: inv.commit,
    fileCount: inv.fileCount,
    manifests: inv.manifests,
    keys: inv.keys,
    secrets: inv.secrets,
    outsideScan: inv.outsideScan,
    candidates: inv.candidates,
  }, null, 1);
  if (json.length > INVENTORY_PROMPT_CHARS) {
    json = JSON.stringify({
      commit: inv.commit,
      fileCount: inv.fileCount,
      manifests: inv.manifests,
      keys: inv.keys,
      secrets: inv.secrets,
      outsideScanCount: inv.outsideScan.length,
      candidates: inv.candidates.map(c => ({ file: c.file, language: c.language, hitCount: c.hitCount })),
      truncated: 'Hit lines and the outside-scan list are omitted here; read inventory.json in your working folder for them.',
    }, null, 1).slice(0, INVENTORY_PROMPT_CHARS);
  }
  return json;
}

const SHAPE = `{
  "findings": [
    {
      "file": "path/relative/to/the/repository.js",
      "line": 42,
      "excerpt": "the cited line, copied exactly as it is in the file (secrets masked)",
      "algorithm": "ECDH P-256",
      "key_size": 256,
      "category": "key establishment",
      "status": "quantum-vulnerable",
      "owner": "yours",
      "exposure": "who or what can observe or reach this, in a sentence",
      "lifetime": "long",
      "priority": "P1",
      "why": "one or two sentences: what this protects and why it is classified this way",
      "fix": {
        "change": "what has to change",
        "use": "the vetted library, platform API or protocol setting to use instead",
        "first": "the first concrete step",
        "test": "the test that would show it is fixed",
        "turkeycode_can_fix": false,
        "deployed_counterpart": ""
      }
    }
  ]
}`;

export interface AuditPromptOptions {
  /** Gate messages from the first attempt; present only on the one repair session. */
  repairMessages?: string[];
  /** The first attempt's findings, for the repair session to correct rather than redo. */
  previousFile?: string;
}

/**
 * The audit session's prompt. `targetAbs` is the repository to read (absolute);
 * `runDir` is the session's working folder, where findings.raw.json goes.
 */
export function buildAuditPrompt(
  reference: PqcReference,
  inventory: Inventory,
  targetAbs: string,
  runDir: string,
  options: AuditPromptOptions = {}
): string {
  const repair = options.repairMessages?.length
    ? `
## This is the one repair attempt

Your first attempt failed code checks. ${options.previousFile ? `It is saved as \`${options.previousFile}\` in your working folder; correct it rather than starting over.` : ''}
Fix every problem below and write the whole of \`${AUDIT_RAW_FILE}\` again. There is no further attempt: findings that still fail are dropped and listed in the report.

${options.repairMessages.map(m => `- ${m}`).join('\n')}
`
    : '';

  return `# Post-quantum readiness audit

You are auditing one software repository for its use of cryptography: every use, which ones a quantum computer would break, which are already broken today, and what to do about each.
${repair}
## Where things are

- The repository to audit (read it, never change it): \`${targetAbs}\`
- Your working folder (write your output here and nowhere else): \`${runDir}\`
- The full inventory code already built for this repository: \`${runDir}/inventory.json\`

## Hard rules

1. **Read only.** Never create, edit, move or delete anything inside \`${targetAbs}\`. Do not run commands there that write: no installs, builds, tests, formatters, \`git checkout\`, \`git stash\`, \`git commit\` or anything else that changes files or git state. Code compares HEAD and \`git status\` before and after you; any difference fails the whole audit and it is not retried.
2. **Stay on this machine.** No web lookups, no network commands, no package registry queries. Everything you need is in the repository, the inventory and the reference below.
3. **Every finding is evidence.** Each finding cites a file and line a person can open. \`excerpt\` is that line copied exactly from the file (one line, or a few consecutive lines starting at \`line\`). Code reads the file at the recorded HEAD and drops any finding whose excerpt is not within 2 lines of the cited line, ignoring whitespace. For a dependency, cite the manifest or lock file line that names the library. For a key or certificate file the inventory parsed, cite the file with \`"line": null\` and describe it; never quote key material.
4. **Secrets are never copied.** For a private key, password, token or API key, report the file, line, type and at most the first and last 4 characters (for example \`sk_l…9xQz\`), in the excerpt and everywhere else. Code masks anything that slips through, but do not rely on it.
5. **Library support from the installed files only.** Say a library or runtime supports a post-quantum algorithm for this repository only when that library's own installed files in the repository's tree show it (for example its vendored source or a lock file pinning a version whose files you can read). Otherwise write "not confirmed". Platform facts in the reference are secondary sources; say so when you lean on one.
6. **No hand-written cryptography** in any fix you propose. Fixes use vetted libraries, platform APIs and protocol settings only.
7. **Judge, do not pattern-match.** The inventory's candidate list is a starting map from a wide text search, not the limit of what you read and not a verdict. A variable named like an algorithm, a comment mentioning one, or the same letters in a UI label are not uses of cryptography: leave them out. Read the code around each candidate and decide what it actually does.

## What each finding records

- \`category\`: one of ${list(FINDING_CATEGORIES)}.
- \`status\`: one of ${list(FINDING_STATUSES)}.
- \`owner\`: one of ${list(FINDING_OWNERS)}. "yours" is code and configuration this repository controls; "vendor" is a third party's (a bundled SDK, a vendor's root certificates, a hosted service's settings); "platform" is the runtime, OS or cloud platform.
- \`lifetime\`: one of ${list(FINDING_LIFETIMES)}: how long the data or trust it protects must stay safe.
- \`priority\`: one of ${list(FINDING_PRIORITIES)}.
- \`exposure\`: who or what can observe or reach it (network traffic, stored at rest, a local file, a build step).
- \`algorithm\` and \`key_size\` (a number of bits, a curve name as a string, or null when there is none).
- \`fix\`: \`change\`, \`use\`, \`first\`, \`test\`, \`turkeycode_can_fix\` and \`deployed_counterpart\` (rules below). For a "fine" finding the fix strings may be empty and \`turkeycode_can_fix\` false.
- \`fix.deployed_counterpart\`: when the other side of this cryptography is code already running somewhere this repository cannot update at the same moment (firmware on devices in the field, a desktop or mobile app users already installed, a partner's or customer's system, a stored file format older versions read), name it in one sentence with the line that shows it. Otherwise "". Example: a server that sends firmware images with an MD5 sum that boards check with \`Update.setMD5\` has the boards' firmware as its counterpart, so switching the server to SHA-256 alone would break every board in the field.

### Priority rules

- **broken**: anything classically broken (${reference.classicallyBroken.join(', ')}, RSA under 2048 bits). Status "classically broken". These are listed first.
- **broken** also covers cryptography that is switched off or bypassed, because then the algorithm does not matter: TLS or SSH without certificate or host-key verification (for example \`setInsecure()\`, \`rejectUnauthorized: false\`, \`verify=False\`, a TLS client given no CA or fingerprint), credentials, tokens or code sent in plaintext over a network others can reach, and update or code-loading paths that install an image without verifying a signature. Name what is bypassed in \`algorithm\` (for example "TLS without certificate verification", "none (unsigned update)"), use category "protocol configuration" or "signature", and say in \`why\` who could exploit it. Judge from the code whether the network is really reachable by others; a test fixture or a loopback-only dev server is not.

### Update and code-loading paths

For every path in the repository that installs firmware or code (over-the-air firmware updates, auto-updaters, plugin or package loaders that fetch at run time), report one finding at the line that accepts the image, saying how it is verified: a signature (which algorithm), a hash only (which hash, and where the expected value comes from), or nothing. A hash that arrives over the same channel as the image, or over a channel that is not authenticated, is not verification. This is the "firmware validation" inventory the NSA advisory asks for.
- **P1**: quantum-vulnerable key exchange or encryption protecting long-lived data (harvest now, decrypt later).
- **P2**: quantum-vulnerable signatures and certificates the project owns.
- **P3**: any other quantum-vulnerable use.
- **none**: status "fine" (for example AES-256, SHA-256 or larger, HMAC with a secret such as HS256 JWTs), or nothing to do.
- Vendor- and platform-owned findings keep their priority; the report lists them under their owner.
- "needs review" is for a use you cannot classify from the code; give it the priority it would have if the worse reading is true, and say what would settle it in \`why\`.
- A P1 needs a cited line that justifies "long-lived data". Without one, use "unclear" lifetime and P3.

### What \`audit --fix\` may and may not change (locked)

\`turkeycode_can_fix\` is true only when owner is "yours" AND the fix is one of:
${CAN_FIX.map(x => `- ${x}`).join('\n')}

It is always false for:
${NEVER_FIX.map(x => `- ${x}`).join('\n')}

It is also false whenever \`deployed_counterpart\` is not empty: changing one side alone breaks the other, so the rollout needs a person. Code enforces this whatever \`turkeycode_can_fix\` says; state the counterpart honestly rather than leaving it empty to keep a finding fixable.

Those are still reported, with the fix plan, for a person to carry out.

## Post-quantum reference

${referenceSection(reference)}

## Inventory (built by code from \`git ls-files\`)

Manifests and their crypto libraries, key and certificate files (parsed; no key material), secret locations (masked), files outside this scan, and candidate files with the lines where crypto terms appear.

\`\`\`json
${inventorySection(inventory)}
\`\`\`

## Output

Write ONE file, \`${AUDIT_RAW_FILE}\`, in your working folder (\`${runDir}\`). JSON in exactly this shape (the values only show the types):

\`\`\`json
${SHAPE}
\`\`\`

- \`file\` is relative to the repository root.
- Do not write an \`id\`: code computes it.
- Report every use of cryptography you find, including the fine ones (they are counted, not listed in full).
- Plain JSON only: no comments, no trailing commas, no text around it.

Then write \`${AUDIT_DONE_FILE}\` in the same folder containing the single word DONE.

${oneTurnRule(`\`${AUDIT_RAW_FILE}\``)}
`;
}

/** The one repair session: the same audit, with the gate messages from the first attempt. */
export function buildAuditRepairPrompt(
  reference: PqcReference,
  inventory: Inventory,
  targetAbs: string,
  runDir: string,
  gateMessages: string[],
  previousFile?: string
): string {
  return buildAuditPrompt(reference, inventory, targetAbs, runDir, {
    repairMessages: gateMessages.length ? gateMessages : ['The first attempt did not pass the code checks.'],
    previousFile,
  });
}

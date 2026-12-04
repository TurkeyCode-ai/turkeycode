/**
 * The pqc audit's code gates: schema, evidence check, read-only check, the
 * repair trigger, and the audit session's spawn options.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { SpawnSessionOptions } from '../agents/types';
import { CLAUDE_BACKEND } from '../agents/claude';
import { buildAgentArgs } from '../agents/spawn-config';
import type { SpawnResult } from '../types';
import {
  auditHome, checkEvidence, checkLineEvidence, readLatest, compareSnapshots, evidenceNeedsRepair, findingId, runAudit, snapshotRepo,
  validateFindings, type AuditFinding, type Inventory,
} from '../audit/index';
import { AUDIT_DONE_FILE, AUDIT_RAW_FILE } from '../prompts/audit';

const FIXTURE = join(__dirname, 'fixtures', 'audit-repo');

function raw(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    file: 'src/hash.js',
    line: 5,
    excerpt: "return crypto.createHash('md5').update(buffer).digest('hex');",
    algorithm: 'MD5',
    key_size: null,
    category: 'hash',
    status: 'classically broken',
    owner: 'yours',
    exposure: 'checksums of uploaded files',
    lifetime: 'long',
    priority: 'broken',
    why: 'MD5 collisions are practical today.',
    fix: { change: 'replace MD5', use: 'SHA-256', first: 'swap the algorithm name', test: 'checksum test uses sha256', turkeycode_can_fix: true, deployed_counterpart: '' },
    ...over,
  };
}

const emptyInventory = (over: Partial<Inventory> = {}): Inventory => ({
  schemaVersion: 1, generatedAt: '', target: '/t', commit: 'abc', fileCount: 0,
  manifests: [], keys: [], candidates: [], secrets: [], outsideScan: [], ...over,
});

describe('schema gate', () => {
  it('accepts a valid finding and sets the id by code, replacing any id the session wrote', () => {
    const r = validateFindings({ findings: [raw({ id: 'made-up' })] }, '/repo');
    expect(r.errors).toEqual([]);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].id).toBe(findingId('hash', 'src/hash.js', raw().excerpt as string));
    expect(r.findings[0].id).not.toBe('made-up');
  });

  it('keeps the id stable when only whitespace in the excerpt differs', () => {
    expect(findingId('hash', 'a.js', "  createHash( 'md5' )")).toBe(findingId('hash', 'a.js', "createHash('md5')"));
    expect(findingId('hash', 'a.js', 'x')).not.toBe(findingId('signature', 'a.js', 'x'));
  });

  it('rejects bad enums, missing fields and a malformed fix, with one message per entry', () => {
    const r = validateFindings({
      findings: [
        raw({ category: 'crypto' }),
        raw({ why: '' }),
        raw({ fix: { change: 'x', use: 'y', first: 'z', test: 't' } }),
        raw({ line: 0 }),
        raw(),
      ],
    }, '/repo');
    expect(r.findings).toHaveLength(1);
    expect(r.invalid).toHaveLength(4);
    expect(r.errors[0]).toMatch(/"category" must be one of/);
    expect(r.errors[1]).toMatch(/"why"/);
    expect(r.errors[2]).toMatch(/turkeycode_can_fix/);
    expect(r.errors[3]).toMatch(/"line"/);
    expect(r.invalid.every(d => d.gate === 'schema' && d.reason.length > 0)).toBe(true);
  });

  it('requires fix.deployed_counterpart, empty when there is none', () => {
    const missing = raw();
    delete (missing.fix as Record<string, unknown>).deployed_counterpart;
    const r = validateFindings({ findings: [missing, raw({ fix: { ...raw().fix as object, deployed_counterpart: '  boards check MD5  ' } })] }, '/repo');
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/"fix.deployed_counterpart" must be a string/);
    expect(r.findings).toHaveLength(1);
    expect(r.findings[0].fix.deployed_counterpart).toBe('boards check MD5');
  });

  it('checks priority against status', () => {
    expect(validateFindings([raw({ priority: 'P1' })], '/repo').errors[0]).toMatch(/must have priority "broken"/);
    expect(validateFindings([raw({ status: 'fine', priority: 'P3' })], '/repo').errors[0]).toMatch(/"fine" finding must have priority "none"/);
  });

  it('makes absolute paths inside the target relative and rejects paths outside it', () => {
    const r = validateFindings([raw({ file: '/repo/src/hash.js' }), raw({ file: '../elsewhere.js' })], '/repo');
    expect(r.findings[0].file).toBe('src/hash.js');
    expect(r.errors[0]).toMatch(/inside the audited repository/);
  });

  it('allows a null line only for key and certificate files', () => {
    expect(validateFindings([raw({ line: null, file: 'certs/server.crt', category: 'signature', status: 'quantum-vulnerable', priority: 'P2' })], '/repo').errors).toEqual([]);
    expect(validateFindings([raw({ line: null })], '/repo').errors[0]).toMatch(/null only for a key/);
  });

  it('marks a file that is not a findings object as unusable', () => {
    expect(validateFindings({ nope: 1 }, '/repo').unusable).toBe(true);
  });

  it('suffixes duplicate ids', () => {
    const r = validateFindings([raw(), raw({ line: 5 })], '/repo');
    expect(r.findings.map(f => f.id)).toEqual([r.findings[0].id, `${r.findings[0].id}-2`]);
  });
});

describe('evidence check', () => {
  const text = ['line one', 'const a = 1;', 'createHash("md5")', 'const b = 2;', 'x', 'y', 'z', 'last'].join('\n') + '\n';

  it('accepts the excerpt on the cited line and within 2 lines either side', () => {
    expect(checkLineEvidence(text, 3, 'createHash("md5")')).toBeNull();
    expect(checkLineEvidence(text, 1, 'createHash("md5")')).toBeNull();
    expect(checkLineEvidence(text, 5, 'createHash("md5")')).toBeNull();
  });

  it('rejects it 3 lines away, saying where it really is', () => {
    expect(checkLineEvidence(text, 6, 'createHash("md5")')).toMatch(/on line 3, not within 2 lines of line 6/);
  });

  it('ignores whitespace', () => {
    expect(checkLineEvidence(text, 3, '  createHash ( "md5" )  ')).toBeNull();
    expect(checkLineEvidence('\t\tfoo(  bar,baz )\n', 1, 'foo(bar, baz)')).toBeNull();
  });

  it('rejects a line that does not exist and an excerpt that is nowhere', () => {
    expect(checkLineEvidence(text, 400, 'createHash("md5")')).toMatch(/line 400 does not exist/);
    expect(checkLineEvidence(text, 3, 'createCipheriv("des")')).toMatch(/does not match any line/);
  });

  it('accepts a multi-line excerpt in order', () => {
    expect(checkLineEvidence(text, 2, 'const a = 1;\ncreateHash("md5")')).toBeNull();
    expect(checkLineEvidence(text, 2, 'createHash("md5")\nline one')).not.toBeNull();
  });

  const finding = (over: Partial<AuditFinding>): AuditFinding =>
    validateFindings([raw(over as Record<string, unknown>)], '/repo').findings[0];

  it('verifies dependencies against the inventory manifest and keys against inventory key files', () => {
    const inv = emptyInventory({
      manifests: [{ file: 'package.json', ecosystem: 'npm', libraries: [{ name: 'node-forge', version: '^1.3.1', source: 'manifest' }] }],
      keys: [{ file: 'certs/server.crt', kind: 'public-key', type: 'rsa', size: 2048, fingerprint: 'ff' }],
    });
    const dep = finding({ file: 'package.json', line: null, excerpt: '"node-forge": "^1.3.1"', category: 'dependency', status: 'needs review', priority: 'P3' });
    const fakeDep = finding({ file: 'package.json', line: null, excerpt: '"openssl-wrapper": "1.0.0"', category: 'dependency', status: 'needs review', priority: 'P3' });
    const key = finding({ file: 'certs/server.crt', line: null, excerpt: 'RSA 2048 certificate', category: 'signature', status: 'quantum-vulnerable', priority: 'P2' });
    const ghost = finding({ file: 'src/ghost.js' });
    const r = checkEvidence([dep, fakeDep, key, ghost], '/repo', 'abc', inv, f => (f === 'package.json' ? '{\n  "node-forge": "^1.3.1"\n}\n' : null));
    expect(r.kept.map(f => f.file)).toEqual(['package.json', 'certs/server.crt']);
    expect(r.dropped).toHaveLength(2);
    expect(r.dropped[0].reason).toMatch(/names none of the crypto libraries/);
    expect(r.dropped[1].reason).toMatch(/not in the repository at/);
    expect(r.dropped.every(d => d.gate === 'evidence')).toBe(true);
  });

  it('asks for a repair only when more than a quarter is dropped', () => {
    expect(evidenceNeedsRepair(4, 1)).toBe(false);
    expect(evidenceNeedsRepair(7, 2)).toBe(true);
    expect(evidenceNeedsRepair(0, 0)).toBe(false);
  });
});

// ---------------------------------------------------------------------------

function fakeResult(): SpawnResult {
  return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
}

type Script = (opts: SpawnSessionOptions, call: number) => void;

function fakeRunner(script: Script) {
  const calls: SpawnSessionOptions[] = [];
  return {
    calls,
    runner: {
      async run(opts: SpawnSessionOptions): Promise<SpawnResult> {
        calls.push(opts);
        script(opts, calls.length);
        return fakeResult();
      },
    },
  };
}

function writeFindings(opts: SpawnSessionOptions, findings: unknown[]): void {
  writeFileSync(join(opts.cwd, AUDIT_RAW_FILE), JSON.stringify({ findings }));
  writeFileSync(join(opts.cwd, AUDIT_DONE_FILE), 'DONE');
}

describe('runAudit gates over a temp repository', () => {
  let work: string;
  let repo: string;
  let root: string;

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'pqc-audit-gates-'));
    repo = join(work, 'repo');
    root = join(work, 'audits');
    cpSync(FIXTURE, repo, { recursive: true });
    const sh = (args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    sh(['init', '-q']);
    sh(['add', '-A']);
    sh(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'fixture']);
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it('spawns the session with the read tool set, blind (no user MCP servers), in the run folder outside the repo', async () => {
    const { runner, calls } = fakeRunner(opts => writeFindings(opts, [raw()]));
    const out = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-test' });
    expect(out.status).toBe('done');
    expect(calls).toHaveLength(1);
    const opts = calls[0];
    expect(opts.toolSet).toBe('read');
    expect(opts.blind).toBe(true);
    expect(opts.mcpConfig).toBeUndefined();
    expect(opts.cwd.startsWith(root)).toBe(true);
    expect(opts.prompt).toContain(repo);
    // The session is told to name code already deployed elsewhere, with the
    // firmware case as the example, and that it rules out --fix.
    expect(opts.prompt).toContain('"deployed_counterpart": ""');
    expect(opts.prompt).toContain('Update.setMD5');
    expect(opts.prompt).toMatch(/false whenever `deployed_counterpart` is not empty/);
    // Bypassed cryptography is broken, and every update path is inventoried.
    expect(opts.prompt).toMatch(/\*\*broken\*\* also covers cryptography that is switched off or bypassed/);
    expect(opts.prompt).toContain('TLS without certificate verification');
    expect(opts.prompt).toContain('### Update and code-loading paths');
    expect(opts.prompt).toMatch(/A hash that arrives over the same channel as the image.*is not verification/);
    expect(opts.prompt).toContain('nsa-pqc-advisory-2026');

    const tools = CLAUDE_BACKEND.toolSets?.read ?? [];
    expect(tools).toEqual(['Bash', 'Read', 'Glob', 'Grep']);
    expect(tools.some(t => /web|edit|write/i.test(t))).toBe(false);
    const args = buildAgentArgs(CLAUDE_BACKEND, { blind: opts.blind, toolSet: opts.toolSet, prompt: 'p' });
    expect(args).toContain('--strict-mcp-config');
    expect(args[args.indexOf('--tools') + 1]).toBe('Bash,Read,Glob,Grep');
    expect(args).not.toContain('--mcp-config');
  });

  it('fails, naming the file, when the session edits a file in the target, and never repairs', async () => {
    const { runner, calls } = fakeRunner(() => {
      writeFileSync(join(repo, 'src/hash.js'), '// changed by the session\n');
    });
    const out = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-ro' });
    expect(out.status).toBe('failed');
    if (out.status !== 'failed') return;
    expect(out.reason).toContain('src/hash.js');
    expect(calls).toHaveLength(1);
    expect(existsSync(join(out.runDir as string, 'findings.json'))).toBe(false);
  });

  it('names a new file and a moved HEAD', async () => {
    const { runner } = fakeRunner(opts => {
      writeFindings(opts, [raw()]);
      writeFileSync(join(repo, 'notes.txt'), 'x');
    });
    const out = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-ro2' });
    expect(out.status === 'failed' && out.reason).toMatch(/notes\.txt/);

    const before = snapshotRepo(repo);
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x'], { cwd: repo });
    expect(compareSnapshots(before, snapshotRepo(repo))).toMatch(/HEAD moved from/);
  });

  it('catches a further edit to a file that was already modified before the audit', () => {
    writeFileSync(join(repo, 'src/ui.js'), 'dirty\n');
    const before = snapshotRepo(repo);
    writeFileSync(join(repo, 'src/ui.js'), 'dirtier\n');
    expect(compareSnapshots(before, snapshotRepo(repo))).toMatch(/changed again.*src\/ui\.js/);
    expect(compareSnapshots(before, before)).toBeNull();
  });

  it('runs one repair session when the evidence check drops more than a quarter, with the gate messages', async () => {
    const good = raw();
    const fabricated = raw({ line: 18, excerpt: "crypto.createCipheriv('des-ede3', key, iv)", algorithm: '3DES' });
    const fabricated2 = raw({ file: 'app/crypto_utils.py', line: 9, excerpt: 'hashlib.md5(data)' });
    const { runner, calls } = fakeRunner((opts, call) => {
      writeFindings(opts, call === 1 ? [good, fabricated, fabricated2] : [good, fabricated]);
    });
    const out = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-repair' });
    expect(calls).toHaveLength(2);
    expect(calls[1].sessionName).toBe('audit-repair');
    expect(calls[1].prompt).toContain('This is the one repair attempt');
    expect(calls[1].prompt).toContain('app/crypto_utils.py:9');
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.doc.repaired).toBe(true);
    expect(out.doc.findings).toHaveLength(1);
    expect(out.doc.dropped).toHaveLength(1);
    expect(out.doc.dropped[0].finding.excerpt).toContain('des-ede3');
    expect(existsSync(join(out.runDir, 'findings.raw.attempt-1.json'))).toBe(true);
  });

  it('does not repair when a quarter or less is dropped', async () => {
    const ok = [raw(), raw({ file: 'app/crypto_utils.py', line: 8, excerpt: 'return hashlib.sha1(data).hexdigest()', algorithm: 'SHA-1' }),
      raw({ file: 'src/hash.js', line: 10, excerpt: "return crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });", algorithm: 'RSA', key_size: 1024 })];
    const { runner, calls } = fakeRunner(opts => writeFindings(opts, [...ok, raw({ line: 300 })]));
    const out = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-norepair' });
    expect(calls).toHaveLength(1);
    expect(out.status === 'done' && out.doc.dropped.map(d => d.reason)).toEqual([expect.stringMatching(/line 300 does not exist/)]);
  });

  it('repairs a schema failure once; entries still malformed are dropped and listed, not lost', async () => {
    const { runner, calls } = fakeRunner(opts => writeFindings(opts, [raw(), raw({ status: 'broken-ish' })]));
    const out = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-schema' });
    expect(calls).toHaveLength(2);
    expect(calls[1].prompt).toContain('"status" must be one of');
    expect(out.status).toBe('done');
    if (out.status !== 'done') return;
    expect(out.doc.gates.find(g => g.gate === 'schema')?.passed).toBe(false);
    expect(out.doc.dropped).toEqual([expect.objectContaining({ gate: 'schema' })]);
  });

  it('fails when no findings file is written even after the repair', async () => {
    const { runner, calls } = fakeRunner(() => {});
    const out = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-none' });
    expect(calls).toHaveLength(2);
    expect(out.status === 'failed' && out.reason).toMatch(/No findings\.raw\.json/);
    if (out.status !== 'failed') return;
    expect(existsSync(join(out.runDir as string, 'audit-failed.json'))).toBe(true);
    expect(readLatest(auditHome(repo, root))).toBeNull();
  });

  it('refuses a folder inside a repository and a folder that is not one', async () => {
    const { runner, calls } = fakeRunner(() => {});
    const sub = await runAudit(join(repo, 'src'), { runner, auditRoot: root });
    expect(sub.status === 'failed' && sub.reason).toMatch(/Audit the repository root/);
    const plain = mkdtempSync(join(tmpdir(), 'pqc-audit-plain-'));
    try {
      const out = await runAudit(plain, { runner, auditRoot: root });
      expect(out.status === 'failed' && out.reason).toMatch(/Not a git repository/);
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
    expect(calls).toHaveLength(0);
  });
});

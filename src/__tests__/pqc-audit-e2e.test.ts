/**
 * End to end: runAudit over a temp git copy of the fixture repository with a
 * fake session runner (as simulate.test.ts does). The fake session reports the
 * planted Node, Python and Go uses, one fabricated citation, and a planted
 * secret copied verbatim (a session misbehaving), and leaves the decoys out.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import { generateKeyPairSync } from 'crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { SpawnSessionOptions } from '../agents/types';
import type { SpawnResult } from '../types';
import { auditHome, isInside, readLatest, runAudit, type AuditOutcome, type FindingsDoc } from '../audit/index';
import { AUDIT_DONE_FILE, AUDIT_RAW_FILE } from '../prompts/audit';

const FIXTURE = join(__dirname, 'fixtures', 'audit-repo');

// Built at runtime so no live-looking token is ever committed.
const PLANTED_TOKEN = 'sk_live_' + 'Zq7RtW2pLm9XvB4nKc8YdF3h';
const fix = (canFix: boolean) => ({ change: 'c', use: 'u', first: 'f', test: 't', turkeycode_can_fix: canFix, deployed_counterpart: '' });

function finding(file: string, line: number | null, excerpt: string, over: Record<string, unknown>): Record<string, unknown> {
  return {
    file, line, excerpt, algorithm: 'x', key_size: null, category: 'hash', status: 'quantum-vulnerable', owner: 'yours',
    exposure: 'e', lifetime: 'unclear', priority: 'P3', why: 'w', fix: fix(false), ...over,
  };
}

const SESSION_FINDINGS = [
  // Node
  finding('src/hash.js', 5, "return crypto.createHash('md5').update(buffer).digest('hex');", { algorithm: 'MD5', status: 'classically broken', priority: 'broken', fix: fix(true) }),
  finding('src/hash.js', 10, "return crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });", { algorithm: 'RSA', key_size: 1024, category: 'signature', status: 'classically broken', priority: 'broken' }),
  finding('src/hash.js', 15, "const ecdh = crypto.createECDH('prime256v1');", { algorithm: 'ECDH P-256', key_size: 'prime256v1', category: 'key establishment', lifetime: 'long', priority: 'P1' }),
  // Python
  finding('app/crypto_utils.py', 8, 'return hashlib.sha1(data).hexdigest()', { algorithm: 'SHA-1', status: 'classically broken', priority: 'broken', fix: fix(true) }),
  finding('app/crypto_utils.py', 12, 'return rsa.generate_private_key(public_exponent=65537, key_size=2048)', { algorithm: 'RSA', key_size: 2048, category: 'signature', priority: 'P2' }),
  // Go (tabs in the file, spaces here: whitespace never decides a match)
  finding('cmd/server/main.go', 13, 'return ecdsa.GenerateKey(elliptic.P256(), rand.Reader)', { algorithm: 'ECDSA P-256', category: 'signature', priority: 'P2' }),
  finding('cmd/server/main.go', 22, 'MinVersion: tls.VersionTLS12,', { algorithm: 'TLS 1.2', category: 'protocol configuration', status: 'needs review', fix: fix(true) }),
  // Dependency, verified against the inventory's manifest
  finding('package.json', 8, '"node-forge": "^1.3.1"', { algorithm: 'node-forge', category: 'dependency', status: 'needs review' }),
  // The planted secret, copied verbatim by a careless session
  finding('config/settings.js', 2, `stripeKey: '${PLANTED_TOKEN}',`, { algorithm: 'API key', category: 'secret', status: 'needs review' }),
  // Fabricated: there is no line 40 and no DES anywhere
  finding('src/hash.js', 40, "crypto.createCipheriv('des-ede3-cbc', key, iv)", { algorithm: '3DES', category: 'symmetric encryption', status: 'classically broken', priority: 'broken' }),
];

function allFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? allFiles(join(dir, e.name)) : [join(dir, e.name)]));
}

describe('pqc audit end to end (fake session)', () => {
  let work: string;
  let repo: string;
  let root: string;
  let privatePem: string;
  let statusBefore: string;
  let headBefore: string;
  let outcome: AuditOutcome;
  let doc: FindingsDoc;
  const calls: SpawnSessionOptions[] = [];
  const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' });

  beforeAll(async () => {
    work = mkdtempSync(join(tmpdir(), 'pqc-audit-e2e-'));
    repo = join(work, 'repo');
    root = join(work, 'audits');
    cpSync(FIXTURE, repo, { recursive: true });
    mkdirSync(join(repo, 'config'));
    writeFileSync(join(repo, 'config/settings.js'), `module.exports = {\n  stripeKey: '${PLANTED_TOKEN}',\n};\n`);
    privatePem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    writeFileSync(join(repo, 'config/deploy.key'), privatePem);
    git(['init', '-q']);
    git(['add', '-A']);
    git(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'fixture']);
    statusBefore = git(['status', '--porcelain']);
    headBefore = git(['rev-parse', 'HEAD']).trim();

    const runner = {
      async run(opts: SpawnSessionOptions): Promise<SpawnResult> {
        calls.push(opts);
        // The session reads the repository (as a real one would) and writes only in its working folder.
        expect(readFileSync(join(repo, 'src/hash.js'), 'utf-8')).toContain('md5');
        writeFileSync(join(opts.cwd, AUDIT_RAW_FILE), JSON.stringify({ findings: SESSION_FINDINGS }, null, 2));
        writeFileSync(join(opts.cwd, AUDIT_DONE_FILE), 'DONE');
        return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
      },
    };
    outcome = await runAudit(repo, { runner, auditRoot: root }, { runId: 'audit-e2e' });
    if (outcome.status !== 'done') throw new Error(`audit failed: ${outcome.reason}`);
    doc = outcome.doc;
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it('writes findings.json in the temp audits root, not inside the repository, with head, gates and dropped', () => {
    if (outcome.status !== 'done') throw new Error('not done');
    expect(isInside(outcome.findingsPath, root)).toBe(true);
    expect(isInside(outcome.findingsPath, repo)).toBe(false);
    const onDisk = JSON.parse(readFileSync(outcome.findingsPath, 'utf-8')) as FindingsDoc;
    expect(onDisk.head).toBe(headBefore);
    expect(onDisk.target).toBe(repo);
    expect(onDisk.scannerVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(onDisk.gates.map(g => g.gate)).toEqual(['schema', 'evidence', 'mask', 'read-only']);
    expect(onDisk.gates.every(g => g.passed)).toBe(true);
    expect(Array.isArray(onDisk.dropped)).toBe(true);
    expect(onDisk.startedAt <= onDisk.finishedAt).toBe(true);
    expect(onDisk.inventory.fileCount).toBeGreaterThan(10);
    expect(readLatest(auditHome(repo, root))).toBe('audit-e2e');
    expect(calls).toHaveLength(1);
  });

  it('keeps the planted Node, Python and Go findings', () => {
    const at = doc.findings.map(f => `${f.file}:${f.line}`);
    expect(at).toEqual(expect.arrayContaining([
      'src/hash.js:5', 'src/hash.js:10', 'src/hash.js:15',
      'app/crypto_utils.py:8', 'app/crypto_utils.py:12',
      'cmd/server/main.go:13', 'cmd/server/main.go:22',
      'package.json:8', 'config/settings.js:2',
    ]));
    expect(doc.findings).toHaveLength(9);
    expect(doc.counts.byPriority).toMatchObject({ broken: 3, P1: 1, P2: 2, P3: 3 });
    expect(doc.findings.every(f => /^pqc-[0-9a-f]{12}$/.test(f.id))).toBe(true);
  });

  it('drops the fabricated citation and lists it with the reason', () => {
    expect(doc.dropped).toHaveLength(1);
    expect(doc.dropped[0]).toMatchObject({ gate: 'evidence', finding: { file: 'src/hash.js', line: 40 } });
    expect(doc.dropped[0].reason).toMatch(/line 40 does not exist/);
    expect(doc.findings.some(f => f.line === 40)).toBe(false);
  });

  it('has no decoy findings when the session leaves them out', () => {
    expect(doc.findings.some(f => f.file === 'src/report.js' || f.file === 'src/ui.js')).toBe(false);
  });

  it('never lets the planted secret reach findings.json, inventory.json or any other output file', () => {
    if (outcome.status !== 'done') throw new Error('not done');
    const files = allFiles(outcome.runDir);
    expect(files.map(f => f.slice(outcome.status === 'done' ? outcome.runDir.length + 1 : 0)))
      .toEqual(expect.arrayContaining(['findings.json', 'inventory.json', AUDIT_RAW_FILE, 'README.md', 'index.html', 'plan.md']));
    const body = privatePem.split('\n')[1];
    for (const f of files) {
      const text = readFileSync(f, 'utf-8');
      expect(text, f).not.toContain(PLANTED_TOKEN);
      expect(text, f).not.toContain(body);
    }
    const secret = doc.findings.find(f => f.category === 'secret');
    expect(secret?.excerpt).toContain('[masked Stripe key');
    expect(doc.gates.find(g => g.gate === 'mask')?.detail).toMatch(/masked/);
  });

  it('writes README.md, index.html and plan.md in the run folder, outside the repository', () => {
    if (outcome.status !== 'done') throw new Error('not done');
    const { readme, html, plan } = outcome.reportPaths;
    for (const [p, name] of [[readme, 'README.md'], [html, 'index.html'], [plan, 'plan.md']] as const) {
      expect(existsSync(p), name).toBe(true);
      expect(p).toBe(join(outcome.runDir, name));
      expect(isInside(p, repo)).toBe(false);
    }
    const page = readFileSync(html, 'utf-8');
    expect(page).not.toMatch(/<script/i);
    // The cited lines in the page are the real lines of the fixture.
    const src = readFileSync(join(repo, 'src/hash.js'), 'utf-8').split('\n');
    expect(page).toContain('src/hash.js:5');
    expect(page).toContain(src[4].replace(/'/g, '&#39;'));
    expect(readFileSync(plan, 'utf-8')).toContain('qualified cryptography specialist');
  });

  it('leaves the repository exactly as it was', () => {
    expect(git(['rev-parse', 'HEAD']).trim()).toBe(headBefore);
    expect(git(['status', '--porcelain'])).toBe(statusBefore);
    expect(existsSync(join(repo, '.turkey'))).toBe(false);
  });
});

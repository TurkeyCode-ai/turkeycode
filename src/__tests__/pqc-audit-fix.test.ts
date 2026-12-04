/**
 * `turkeycode audit --fix`: selection rules, refusals, the fix spec, and an
 * end to end run over a temp git copy of the fixture repository with a fake
 * audit session (which reports what is in the files right now) and a fake
 * orchestrator runner (which edits the repository on the requested branch).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { SpawnSessionOptions } from '../agents/types';
import type { SpawnResult } from '../types';
import { runAudit, type FindingsDoc } from '../audit/index';
import { findingId, type AuditFinding } from '../audit/schemas';
import { auditIsStale, loadLatestAudit, parseOnly, selectFindings } from '../audit/fix-select';
import { FIX_NEVER_CHANGE, generateFixSpec } from '../audit/fix-spec';
import { FIX_RESULT_FILE, fixRunArgs, matchFindings, runAuditFix, type FixRunRequest, type FixRunner } from '../audit/fix';
import type { FixResult } from '../audit/report';
import { renderReadme, renderHtml } from '../audit/report';
import { AUDIT_DONE_FILE, AUDIT_RAW_FILE } from '../prompts/audit';

const FIXTURE = join(__dirname, 'fixtures', 'audit-repo');

function f(over: Partial<AuditFinding> & { file: string; excerpt: string }): AuditFinding {
  const base: AuditFinding = {
    id: '', file: over.file, line: 1, excerpt: over.excerpt, algorithm: 'MD5', key_size: null, category: 'hash',
    status: 'classically broken', owner: 'yours', exposure: 'e', lifetime: 'unclear', priority: 'broken', why: 'w',
    fix: { change: 'Replace MD5.', use: 'SHA-256 from the standard library', first: 'Swap the call', test: 'checksum test uses sha256', turkeycode_can_fix: true, deployed_counterpart: '' },
  };
  const out = { ...base, ...over, fix: { ...base.fix, ...(over.fix ?? {}) } };
  out.id = findingId(out.category, out.file, out.excerpt);
  return out;
}

describe('selectFindings and --only', () => {
  const md5 = f({ file: 'a.js', excerpt: 'md5()' });
  const p1 = f({ file: 'b.js', excerpt: 'tls12', algorithm: 'TLS 1.2', category: 'protocol configuration', status: 'needs review', priority: 'P1' });
  const p3 = f({ file: 'c.js', excerpt: 'sha1()', algorithm: 'SHA-1', priority: 'P3' });
  const vendor = f({ file: 'vendor/x.js', excerpt: 'md5v()', owner: 'vendor' });
  const platform = f({ file: 'd.js', excerpt: 'md5p()', owner: 'platform' });
  const cannot = f({ file: 'e.js', excerpt: 'des()', fix: { turkeycode_can_fix: false } as AuditFinding['fix'] });
  const signature = f({ file: 'f.js', excerpt: 'rsa1024', algorithm: 'RSA', category: 'signature', priority: 'broken' });
  const none = f({ file: 'g.js', excerpt: 'x()', priority: 'none', status: 'needs review' });
  const all = [p3, vendor, md5, platform, cannot, signature, none, p1];

  it('takes only owner yours with turkeycode_can_fix, never signatures, vendor, platform or priority none', () => {
    expect(selectFindings(all).map(x => x.id)).toEqual([md5.id, p1.id, p3.id]);
  });

  it('never takes a change with a deployed counterpart, or one whose counterpart is unknown', () => {
    const boards = f({ file: 'lib/ota/routes.js', excerpt: "createHash('md5')", fix: { deployed_counterpart: 'the boards in the field check images with Update.setMD5' } as AuditFinding['fix'] });
    const unknown = f({ file: 'h.js', excerpt: 'md5u()' });
    delete (unknown.fix as Partial<AuditFinding['fix']>).deployed_counterpart;
    expect(selectFindings([md5, boards, unknown]).map(x => x.id)).toEqual([md5.id]);
    expect(() => generateFixSpec([boards], {} as FindingsDoc)).toThrow(/deployed counterpart: the boards in the field/);
  });

  it('filters by --only', () => {
    expect(selectFindings(all, parseOnly('P1')).map(x => x.id)).toEqual([p1.id]);
    expect(selectFindings(all, parseOnly('broken,p3')).map(x => x.id)).toEqual([md5.id, p3.id]);
    expect(selectFindings(all, parseOnly('P2'))).toEqual([]);
  });

  it('parses --only with validation', () => {
    expect(parseOnly(undefined)).toEqual(['broken', 'P1', 'P2', 'P3']);
    expect(parseOnly(' p2 , BROKEN,P2')).toEqual(['broken', 'P2']);
    expect(() => parseOnly('P4')).toThrow(/"P4" is not one of broken, P1, P2, P3/);
    expect(() => parseOnly('none')).toThrow(/not one of/);
    expect(() => parseOnly(',')).toThrow(/at least one/);
  });
});

describe('generateFixSpec', () => {
  const md5 = f({ file: 'src/hash.js', line: 5, excerpt: "crypto.createHash('md5')" });
  const tls = f({ file: 'cmd/server/main.go', line: 23, excerpt: 'MinVersion: tls.VersionTLS12,', algorithm: 'TLS 1.2', category: 'protocol configuration', status: 'needs review', priority: 'P3', fix: { change: 'Raise the minimum to TLS 1.3', use: 'tls.VersionTLS13', first: 'Edit the config', test: 'a TLS 1.2 client is refused', turkeycode_can_fix: true, deployed_counterpart: '' } });
  const doc = { runId: 'audit-x', head: 'a'.repeat(40) } as FindingsDoc;
  const spec = generateFixSpec([md5, tls], doc);

  it('states the invariants', () => {
    expect(spec).toContain('## Invariants');
    expect(spec).toMatch(/No hand-written cryptography/);
    expect(spec).toMatch(/vetted libraries, platform APIs and protocol settings/);
    expect(spec).toMatch(/Keep the project's tests passing/);
    expect(spec).toMatch(/Change only the findings listed below/);
    expect(spec).toMatch(/Crypto agility/);
  });

  it('has one section per finding with id, file, line, excerpt, fix fields and the test', () => {
    const sections = spec.split('\n').filter(l => l.startsWith('### '));
    expect(sections).toHaveLength(2);
    expect(sections[0]).toContain(md5.id);
    expect(sections[1]).toContain(tls.id);
    expect(spec).toContain('- **File:** src/hash.js');
    expect(spec).toContain('- **Line:** 23');
    expect(spec).toContain("crypto.createHash('md5')");
    expect(spec).toContain('- **Change:** Raise the minimum to TLS 1.3');
    expect(spec).toContain('- **Use:** tls.VersionTLS13');
    expect(spec).toContain('- **First step:** Edit the config');
    expect(spec).toContain('- **Test:** a TLS 1.2 client is refused');
    expect(spec).toMatch(/\*\*Done when:\*\* a TLS 1.2 client is refused passes/);
  });

  it('lists the never-change items as out of scope', () => {
    const out = spec.slice(spec.indexOf('## Out of scope (never change)'));
    expect(out.length).toBeGreaterThan(30);
    for (const item of FIX_NEVER_CHANGE) expect(out).toContain(item);
    expect(out).toMatch(/Signature algorithm migration/);
    expect(out).toMatch(/Key or certificate generation or rotation/);
    expect(out).toMatch(/vendor- or platform-owned/);
    expect(out).toMatch(/Firmware signing infrastructure/);
  });

  it('never includes a vendor-owned or signature finding', () => {
    const vendor = f({ file: 'vendor/lib.js', excerpt: 'md5', owner: 'vendor' });
    const sig = f({ file: 'k.js', excerpt: 'rsa', algorithm: 'RSA', category: 'signature' });
    expect(() => generateFixSpec([md5, vendor], doc)).toThrow(/not fixable/);
    expect(() => generateFixSpec([sig], doc)).toThrow(/not fixable/);
    // Through selection they never get that far.
    const fromSelection = generateFixSpec(selectFindings([md5, vendor, sig]), doc);
    expect(fromSelection).not.toContain(vendor.id);
    expect(fromSelection).not.toContain(sig.id);
    expect(fromSelection.split('\n').filter(l => l.startsWith('### '))).toHaveLength(1);
  });
});

describe('matchFindings', () => {
  it('matches by id, then by file, category and algorithm for new ids only', () => {
    const a = f({ file: 'x.js', excerpt: 'md5(a)' });
    const b = f({ file: 'x.js', excerpt: 'md5(b)' });
    const c = f({ file: 'y.js', excerpt: 'md5(c)' });
    const moved = f({ file: 'y.js', excerpt: 'md5(c, extra)' });
    // b was not selected and is unchanged: it must not make a look still present.
    const entries = matchFindings([a, c], [a, b, c], [b, moved]);
    expect(entries.map(e => [e.id, e.status, e.matchedBy])).toEqual([
      [a.id, 'resolved', undefined],
      [c.id, 'still present', 'file and algorithm'],
    ]);
    expect(matchFindings([a], [a], [a])[0]).toMatchObject({ status: 'still present', matchedBy: 'id', nowId: a.id });
    expect(matchFindings([a], [a], [{ ...a, status: 'fine' }])[0].status).toBe('resolved');
  });
});

// ------------------------------------------------------------- end to end

const CAN_FIX = { change: 'Replace it', use: 'a vetted replacement', first: 'Swap the call', test: 'its unit test', turkeycode_can_fix: true, deployed_counterpart: '' };
const CANNOT_FIX = { ...CAN_FIX, turkeycode_can_fix: false };

/** The fake audit session's rules: report each excerpt if it is in the file right now. */
const RULES: Array<{ file: string; excerpt: string; over: Record<string, unknown> }> = [
  { file: 'src/hash.js', excerpt: "return crypto.createHash('md5').update(buffer).digest('hex');", over: { algorithm: 'MD5', category: 'hash', status: 'classically broken', priority: 'broken', fix: CAN_FIX } },
  { file: 'src/hash.js', excerpt: "return crypto.generateKeyPairSync('rsa', { modulusLength: 1024 });", over: { algorithm: 'RSA', key_size: 1024, category: 'signature', status: 'classically broken', priority: 'broken', fix: CANNOT_FIX } },
  { file: 'src/hash.js', excerpt: "const ecdh = crypto.createECDH('prime256v1');", over: { algorithm: 'ECDH P-256', category: 'key establishment', status: 'quantum-vulnerable', priority: 'P1', fix: CANNOT_FIX } },
  { file: 'app/crypto_utils.py', excerpt: 'return hashlib.sha1(data).hexdigest()', over: { algorithm: 'SHA-1', category: 'hash', status: 'classically broken', priority: 'broken', fix: CAN_FIX } },
  { file: 'cmd/server/main.go', excerpt: 'MinVersion: tls.VersionTLS12,', over: { algorithm: 'TLS 1.2', category: 'protocol configuration', status: 'needs review', priority: 'P3', fix: CAN_FIX } },
  { file: 'app/crypto_utils.py', excerpt: 'return hashlib.sha256(data).hexdigest()', over: { algorithm: 'SHA-256', category: 'hash', status: 'fine', priority: 'none', fix: CANNOT_FIX } },
];

function sessionFindings(repo: string): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (const r of RULES) {
    const lines = readFileSync(join(repo, r.file), 'utf-8').split('\n');
    const i = lines.findIndex(l => l.trim() === r.excerpt);
    if (i < 0) continue;
    out.push({ file: r.file, line: i + 1, excerpt: r.excerpt, key_size: null, owner: 'yours', exposure: 'e', lifetime: 'unclear', why: 'w', ...r.over });
  }
  return out;
}

describe('audit --fix end to end (fake orchestrator runner, fake audit session)', () => {
  let work: string;
  let repo: string;
  let root: string;
  let auditCalls: SpawnSessionOptions[];
  let fixRequests: FixRunRequest[];
  const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' }).trim();
  const commit = (msg: string) => { git(['add', '-A']); git(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', msg]); };

  const sessionRunner = {
    async run(opts: SpawnSessionOptions): Promise<SpawnResult> {
      auditCalls.push(opts);
      writeFileSync(join(opts.cwd, AUDIT_RAW_FILE), JSON.stringify({ findings: sessionFindings(repo) }, null, 2));
      writeFileSync(join(opts.cwd, AUDIT_DONE_FILE), 'DONE');
      return { exitCode: 0, stdout: '', stderr: '', durationMs: 1 };
    },
  };
  const auditDeps = () => ({ runner: sessionRunner, auditRoot: root });

  /** A stand-in for the orchestrator: cuts the feature branch and makes the given edits, as a run would. */
  function fakeRunner(edits: Array<[string, string, string]>, exitCode = 0): FixRunner {
    return {
      async run(req) {
        fixRequests.push(req);
        expect(existsSync(req.specFile)).toBe(true);
        execFileSync('git', ['checkout', '-q', '-b', req.featureBranch, req.base], { cwd: req.workDir });
        for (const [file, from, to] of edits) {
          const p = join(req.workDir, file);
          writeFileSync(p, readFileSync(p, 'utf-8').replace(from, to));
        }
        commit('fix');
        return { exitCode };
      },
    };
  }
  const FIX_ALL: Array<[string, string, string]> = [
    ['src/hash.js', "createHash('md5')", "createHash('sha256')"],
    ['app/crypto_utils.py', 'hashlib.sha1(', 'hashlib.sha256('],
    ['cmd/server/main.go', 'tls.VersionTLS12', 'tls.VersionTLS13'],
  ];

  async function audit(): Promise<FindingsDoc> {
    const out = await runAudit(repo, auditDeps(), { runId: 'audit-src' });
    if (out.status !== 'done') throw new Error(out.reason);
    return out.doc;
  }

  beforeEach(() => {
    work = mkdtempSync(join(tmpdir(), 'pqc-audit-fix-'));
    repo = join(work, 'repo');
    root = join(work, 'audits');
    cpSync(FIXTURE, repo, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    git(['symbolic-ref', 'HEAD', 'refs/heads/main']);
    commit('fixture');
    auditCalls = [];
    fixRequests = [];
  });
  afterEach(() => rmSync(work, { recursive: true, force: true }));

  it('refuses when there is no audit of the repository', async () => {
    const out = await runAuditFix(repo, { yes: true }, { audit: auditDeps(), runner: fakeRunner(FIX_ALL), isTTY: false });
    expect(out.status).toBe('refused');
    expect(out.exitCode).not.toBe(0);
    if (out.status === 'refused') expect(out.reason).toMatch(/no audit of .* yet.*turkeycode audit/);
    expect(fixRequests).toHaveLength(0);
    expect(loadLatestAudit(repo, root).ok).toBe(false);
  });

  it('refuses when HEAD moved since the audit, telling the user to audit again', async () => {
    await audit();
    writeFileSync(join(repo, 'NEW.md'), 'x\n');
    commit('later');
    const out = await runAuditFix(repo, { yes: true }, { audit: auditDeps(), runner: fakeRunner(FIX_ALL), isTTY: false });
    expect(out.status).toBe('refused');
    expect(out.exitCode).toBe(1);
    if (out.status === 'refused') expect(out.reason).toMatch(/HEAD has moved.*Audit again/);
    expect(fixRequests).toHaveLength(0);
  });

  it('refuses when the working tree is dirty compared with the audit', async () => {
    const doc = await audit();
    expect(doc.porcelain).toBe('');
    writeFileSync(join(repo, 'src/hash.js'), readFileSync(join(repo, 'src/hash.js'), 'utf-8') + '\n// edit\n');
    expect(auditIsStale(doc, repo)).toMatch(/working tree differs.*Audit again/);
    const out = await runAuditFix(repo, { yes: true }, { audit: auditDeps(), runner: fakeRunner(FIX_ALL), isTTY: false });
    expect(out.status).toBe('refused');
    expect(out.exitCode).toBe(1);
    expect(fixRequests).toHaveLength(0);
  });

  it('says so and exits 0 when nothing is selected', async () => {
    await audit();
    const logs: string[] = [];
    const out = await runAuditFix(repo, { only: 'P1', yes: true }, { audit: auditDeps(), runner: fakeRunner(FIX_ALL), isTTY: false, log: l => logs.push(l) });
    expect(out).toMatchObject({ status: 'nothing-selected', exitCode: 0 });
    expect(logs.join('\n')).toMatch(/Nothing to fix/);
    expect(fixRequests).toHaveLength(0);
  });

  it('rejects a bad --only as a usage error', async () => {
    await audit();
    const out = await runAuditFix(repo, { only: 'P9' }, { audit: auditDeps(), runner: fakeRunner(FIX_ALL), isTTY: false });
    expect(out).toMatchObject({ status: 'refused', exitCode: 2 });
  });

  it('asks on a TTY and changes nothing when declined', async () => {
    await audit();
    const asked: string[] = [];
    const out = await runAuditFix(repo, {}, { audit: auditDeps(), runner: fakeRunner(FIX_ALL), isTTY: true, confirm: async q => { asked.push(q); return false; } });
    expect(out.status).toBe('declined');
    expect(out.exitCode).toBe(1);
    expect(asked).toHaveLength(1);
    expect(fixRequests).toHaveLength(0);
    expect(git(['branch', '--show-current'])).toBe('main');
  });

  it('runs the existing run path on pqc-fix/<run-id>, re-audits, writes fix-result.json and exits 0 when all are resolved', async () => {
    const before = await audit();
    const selected = selectFindings(before.findings);
    expect(selected.map(s => s.algorithm).sort()).toEqual(['MD5', 'SHA-1', 'TLS 1.2']);

    const out = await runAuditFix(repo, { noPush: true, reauditRunId: 'audit-after' }, {
      audit: auditDeps(), runner: fakeRunner(FIX_ALL), isTTY: true, confirm: async () => true,
    });

    expect(fixRequests).toHaveLength(1);
    const req = fixRequests[0];
    expect(req).toMatchObject({ workDir: repo, featureBranch: 'pqc-fix/audit-src', base: 'main', noPush: true, noPr: true });
    expect(req.specFile).toBe(join(root, req.specFile.slice(root.length + 1)));
    expect(req.specFile.startsWith(repo)).toBe(false);
    const spec = readFileSync(req.specFile, 'utf-8');
    expect(spec.split("\n").filter(l => l.startsWith("### "))).toHaveLength(selected.length);
    for (const s of selected) expect(spec).toContain(s.id);
    expect(spec).toContain('## Out of scope (never change)');

    expect(auditCalls).toHaveLength(2); // the audit, then the re-audit
    expect(git(['branch', '--show-current'])).toBe('pqc-fix/audit-src');
    expect(out.status).toBe('done');
    expect(out.exitCode).toBe(0);
    if (out.status !== 'done') return;
    expect(out.resultPath).toBe(join(root, out.resultPath.slice(root.length + 1)));
    expect(out.resultPath.endsWith(join('audit-after', FIX_RESULT_FILE))).toBe(true);
    const result = JSON.parse(readFileSync(out.resultPath, 'utf-8')) as FixResult;
    expect(result).toMatchObject({ sourceRunId: 'audit-src', reauditRunId: 'audit-after', branch: 'pqc-fix/audit-src', selected: 3, resolved: 3, stillPresent: 0, allResolved: true });
    expect(result.entries.every(e => e.status === 'resolved')).toBe(true);

    const readme = readFileSync(out.reportPaths!.readme, 'utf-8');
    expect(readme).toContain('## Fix result');
    expect(readme).toMatch(/3 resolved, 0 still present/);
    expect(readFileSync(out.reportPaths!.html, 'utf-8')).toContain('Fix result');
  });

  it('exits non-zero and reports still present when a selected finding was not fixed', async () => {
    await audit();
    const out = await runAuditFix(repo, { yes: true, reauditRunId: 'audit-after' }, {
      audit: auditDeps(), runner: fakeRunner([FIX_ALL[0]]), isTTY: false,
    });
    expect(fixRequests).toHaveLength(1);
    expect(fixRequests[0]).toMatchObject({ featureBranch: 'pqc-fix/audit-src', noPush: false, noPr: false });
    expect(out.status).toBe('done');
    expect(out.exitCode).toBe(1);
    if (out.status !== 'done') return;
    expect(out.result).toMatchObject({ selected: 3, resolved: 1, stillPresent: 2, allResolved: false });
    const still = out.result.entries.filter(e => e.status === 'still present');
    expect(still.map(e => e.algorithm).sort()).toEqual(['SHA-1', 'TLS 1.2']);
    expect(still.every(e => e.matchedBy === 'id' && e.nowId === e.id)).toBe(true);
    const readme = readFileSync(out.reportPaths!.readme, 'utf-8');
    expect(readme).toMatch(/1 resolved, 2 still present/);
    expect(readme).toContain(`(#${still[0].id})`);
    expect(existsSync(out.resultPath)).toBe(true);
  });

  it('records a failed build run and exits non-zero even when the re-audit runs', async () => {
    await audit();
    const out = await runAuditFix(repo, { yes: true, only: 'broken' }, { audit: auditDeps(), runner: fakeRunner(FIX_ALL, 75), isTTY: false });
    expect(out.status).toBe('done');
    expect(out.exitCode).toBe(1);
    if (out.status === 'done') {
      expect(out.result.error).toMatch(/exited with code 75/);
      expect(out.result.selected).toBe(2);
    }
  });
});

describe('fix result section in the report', () => {
  it('renders resolved and still present per finding with anchors', () => {
    const a = f({ file: 'x.js', line: 3, excerpt: 'md5(a)' });
    const doc = {
      schemaVersion: 1, scannerVersion: '0.0.0', runId: 'audit-after', target: '/r', head: 'b'.repeat(40), porcelain: '', startedAt: 't', finishedAt: 't',
      attempts: 1, repaired: false, gates: [], findings: [a], dropped: [],
      counts: { byPriority: { broken: 1 }, byOwner: { yours: 1 }, byStatus: {} },
      inventory: { fileCount: 1, manifests: 0, cryptoLibraries: 0, keyFiles: 0, candidateFiles: 1, secrets: 0, outsideScan: 0 },
    } as FindingsDoc;
    const fixResult: FixResult = {
      sourceRunId: 'audit-src', reauditRunId: 'audit-after', branch: 'pqc-fix/audit-src', specPath: '/s/fix-spec.md', startedAt: 't', finishedAt: 't',
      selected: 2, resolved: 1, stillPresent: 1, allResolved: false,
      entries: [
        { id: 'pqc-000000000001', file: 'y.js', line: 1, algorithm: 'SHA-1', priority: 'broken', status: 'resolved' },
        { id: a.id, file: 'x.js', line: 3, algorithm: 'MD5', priority: 'broken', status: 'still present', matchedBy: 'id', nowId: a.id },
      ],
    };
    const md = renderReadme(doc, { readAtHead: () => null, fixResult });
    expect(md.indexOf('## Fix result')).toBeLessThan(md.indexOf('## Summary'));
    expect(md).toContain(`[${a.id}](#${a.id})`);
    expect(md).toContain('still present (matched by id)');
    expect(md).toMatch(/`pqc-000000000001`.*resolved/);
    const html = renderHtml(doc, { readAtHead: () => null, fixResult });
    expect(html).toContain(`href="#${a.id}"`);
    expect(renderReadme(doc, { readAtHead: () => null })).not.toContain('Fix result');
  });
});

describe('pqc audit --fix: the run it starts', () => {
  const req: FixRunRequest = {
    workDir: '/repo', specFile: '/out/fix-spec.md', description: 'fix', featureBranch: 'pqc-fix/r1', base: 'main',
    noPush: true, noPr: false, verbose: false,
  } as FixRunRequest;

  it('always passes --allow-warnings, so no polish pass edits files outside the fix', () => {
    const args = fixRunArgs('/cli.js', req);
    expect(args.slice(0, 2)).toEqual(['/cli.js', 'run']);
    expect(args).toContain('--allow-warnings');
    expect(args).not.toContain('--strict-phases');
    expect(args).toEqual(expect.arrayContaining(['--spec', '/out/fix-spec.md', '--feature', 'pqc-fix/r1', '--base', 'main', '--no-push']));
    expect(args).not.toContain('--no-pr');
  });
});

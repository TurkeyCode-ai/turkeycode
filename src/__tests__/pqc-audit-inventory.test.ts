/**
 * pqc audit inventory: manifest readers, key and certificate parsing,
 * outside-scan classification, the candidate search, the 'read' tool set,
 * and the output-location helpers. (src/__tests__/audit.test.ts is the
 * unrelated run audit LOG.)
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import { createHash, createPublicKey, generateKeyPairSync, KeyObject, sign } from 'crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  auditHome, auditRunDir, buildInventory, isCryptoLibrary, isInside, newAuditRunId, parseKeyFile, projectSlug,
  PQC_FACTS, PQC_REFERENCE_AS_OF, PQC_REPLACEMENTS, readLatest, readManifest, searchCandidates, signatureAlgorithmFromDer,
  writeLatest, outsideByName, Inventory, CertificateFinding, PrivateKeyFinding,
} from '../audit/index';
import { CLAUDE_BACKEND } from '../agents/claude';
import { CODEX_BACKEND } from '../agents/codex';
import { buildAgentArgs } from '../agents/spawn-config';

const FIXTURE = join(__dirname, 'fixtures', 'audit-repo');

// ---------------------------------------------------------------- runtime self-signed certificate

function der(tag: number, content: Buffer): Buffer {
  const len = content.length;
  let head: Buffer;
  if (len < 0x80) head = Buffer.from([tag, len]);
  else {
    const bytes: number[] = [];
    for (let n = len; n > 0; n = Math.floor(n / 256)) bytes.unshift(n % 256);
    head = Buffer.from([tag, 0x80 | bytes.length, ...bytes]);
  }
  return Buffer.concat([head, content]);
}
const seq = (...parts: Buffer[]) => der(0x30, Buffer.concat(parts));
const set = (...parts: Buffer[]) => der(0x31, Buffer.concat(parts));
function oid(dotted: string): Buffer {
  const p = dotted.split('.').map(Number);
  const bytes = [p[0] * 40 + p[1]];
  for (const v of p.slice(2)) {
    const enc = [v & 0x7f];
    for (let n = Math.floor(v / 128); n > 0; n = Math.floor(n / 128)) enc.unshift((n & 0x7f) | 0x80);
    bytes.push(...enc);
  }
  return der(0x06, Buffer.from(bytes));
}
const utcTime = (d: Date) => der(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const cn = (name: string) => seq(set(seq(oid('2.5.4.3'), der(0x0c, Buffer.from(name)))));

/** A self-signed X.509 v3 certificate, signed sha256WithRSAEncryption, as PEM. */
function selfSignedCert(subject: string, privateKey: KeyObject, publicKey: KeyObject, notAfter: Date): string {
  const sigAlg = seq(oid('1.2.840.113549.1.1.11'), der(0x05, Buffer.alloc(0)));
  const tbs = seq(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([0x01, 0x23, 0x45])),
    sigAlg,
    cn(subject),
    seq(utcTime(new Date('2026-01-01T00:00:00Z')), utcTime(notAfter)),
    cn(subject),
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = sign('sha256', tbs, privateKey);
  const cert = seq(tbs, sigAlg, der(0x03, Buffer.concat([Buffer.from([0]), signature])));
  const b64 = cert.toString('base64').match(/.{1,64}/g)!.join('\n');
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`;
}

// ---------------------------------------------------------------- read tool set

describe("the 'read' tool set", () => {
  it('claude: reads and runs commands, cannot edit, write or reach the web', () => {
    const tools = CLAUDE_BACKEND.toolSets!.read;
    expect(tools).toEqual(['Bash', 'Read', 'Glob', 'Grep']);
    for (const banned of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'WebSearch', 'WebFetch']) expect(tools).not.toContain(banned);
    const args = buildAgentArgs(CLAUDE_BACKEND, { toolSet: 'read' });
    expect(args[args.indexOf('--tools') + 1]).toBe('Bash,Read,Glob,Grep');
  });

  it('a backend with no tools flag gets no read set (git read-only check is its guard)', () => {
    expect(CODEX_BACKEND.toolsFlag).toBeUndefined();
    expect(buildAgentArgs(CODEX_BACKEND, { toolSet: 'read' })).toEqual(buildAgentArgs(CODEX_BACKEND, {}));
  });
});

// ---------------------------------------------------------------- paths

describe('audit output location', () => {
  let root: string;
  beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'pqc-audit-paths-')); });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('slug is the folder name plus a path hash; runs live under the project folder', () => {
    const slug = projectSlug('/tmp/My Repo!');
    expect(slug).toMatch(/^my-repo-[0-9a-f]{8}$/);
    expect(projectSlug('/a/api')).not.toBe(projectSlug('/b/api'));
    expect(auditHome('/tmp/My Repo!', root)).toBe(join(root, slug));
    expect(newAuditRunId(new Date(2026, 11, 3, 9, 5, 7))).toBe('audit-20261203-090507');
    expect(auditRunDir('/tmp/x', 'audit-1', root)).toBe(join(auditHome('/tmp/x', root), 'audit-1'));
    expect(() => auditRunDir('/tmp/x', '../escape', root)).toThrow();
  });

  it("'latest' names the newest run that still exists", () => {
    const home = auditHome('/tmp/latest-test', root);
    expect(readLatest(home)).toBeNull();
    writeLatest(home, 'audit-20261203-000000');
    expect(readLatest(home)).toBeNull();
    mkdirSync(join(home, 'audit-20261203-000000'));
    expect(readLatest(home)).toBe('audit-20261203-000000');
  });

  it('isInside resolves folders that do not exist yet', () => {
    expect(isInside(join(root, 'a', 'b'), root)).toBe(true);
    expect(isInside(tmpdir(), root)).toBe(false);
  });
});

// ---------------------------------------------------------------- pqc reference

describe('post-quantum reference', () => {
  it('every fact has a source and the as-of date; platform facts are secondary and say to confirm', () => {
    expect(PQC_REFERENCE_AS_OF).toBe('December 2026');
    for (const f of PQC_FACTS) {
      expect(f.sources.length).toBeGreaterThan(0);
      for (const s of f.sources) expect(s).toMatch(/^https:\/\//);
      expect(f.asOf).toBe('December 2026');
      if (f.topic === 'platform') {
        expect(f.sourceKind).toBe('secondary');
        expect(f.note).toBe('secondary source, confirm per version');
      }
    }
    const ids = PQC_FACTS.map(f => f.id);
    for (const id of ['nist-ir-8547-deprecated-2030', 'nist-ir-8547-disallowed-2035', 'federal-hva-key-establishment-2030',
      'federal-hva-signatures-2031', 'ml-kem-768-default', 'hybrid-x25519mlkem768', 'harvest-now-decrypt-later', 'classically-broken',
      'defeated-cryptography', 'nsa-pqc-advisory-2026']) {
      expect(ids).toContain(id);
    }
    expect(PQC_FACTS.find(f => f.id === 'nist-ir-8547-disallowed-2035')!.note).toMatch(/confirm.*2035.*hybrid/i);
    const nsa = PQC_FACTS.find(f => f.id === 'nsa-pqc-advisory-2026')!;
    expect(nsa.sourceKind).toBe('primary');
    expect(nsa.sources[0]).toMatch(/^https:\/\/www\.nsa\.gov\//);
    expect(nsa.statement).toMatch(/firmware validation/);
    expect(PQC_FACTS.find(f => f.id === 'defeated-cryptography')!.sources).toContain('https://csrc.nist.gov/pubs/sp/800/193/final');
    expect(PQC_REPLACEMENTS.map(r => r.name)).toEqual(['ML-KEM', 'ML-DSA', 'SLH-DSA']);
    expect(PQC_REPLACEMENTS[0].recommendedDefault).toBe('ML-KEM-768');
  });
});

// ---------------------------------------------------------------- manifests

const libs = (file: string) => {
  const r = readManifest(file, readFileSync(join(FIXTURE, file), 'utf-8'));
  return Object.fromEntries((r?.libraries ?? []).map(l => [l.name, l.version]));
};

describe('manifest readers', () => {
  it('npm: package.json ranges and package-lock.json resolved versions, crypto libraries only', () => {
    expect(libs('package.json')).toEqual({ jsonwebtoken: '^9.0.2', 'node-forge': '^1.3.1', 'crypto-js': '^4.2.0' });
    expect(libs('package-lock.json')).toEqual({ 'crypto-js': '4.2.0', jsonwebtoken: '9.0.2', jws: '3.2.2', 'node-forge': '1.3.1' });
    expect(readManifest('package-lock.json', readFileSync(join(FIXTURE, 'package-lock.json'), 'utf-8'))!.libraries[0].source).toBe('lock');
  });

  it('npm lockfile v1 nested dependencies', () => {
    const v1 = JSON.stringify({ lockfileVersion: 1, dependencies: { express: { version: '4.0.0', dependencies: { jose: { version: '4.15.4' } } } } });
    expect(readManifest('package-lock.json', v1)!.libraries).toEqual([{ name: 'jose', version: '4.15.4', source: 'lock' }]);
  });

  it('pip: requirements, poetry pyproject and poetry.lock', () => {
    expect(libs('requirements.txt')).toEqual({ cryptography: '==41.0.7', PyJWT: '>=2.8.0' });
    expect(libs('pyproject.toml')).toEqual({ cryptography: '^41.0.7', pynacl: '^1.5.0' });
    expect(libs('poetry.lock')).toEqual({ cryptography: '41.0.7', pynacl: '1.5.0' });
    const pep621 = '[project]\nname = "x"\ndependencies = [\n  "cryptography>=42",\n  "requests",\n  "pyOpenSSL[test]==24.0.0 ; python_version > \'3.8\'",\n]\n';
    expect(readManifest('pyproject.toml', pep621)!.libraries.map(l => [l.name, l.version])).toEqual([['cryptography', '>=42'], ['pyOpenSSL', '==24.0.0']]);
  });

  it('go: go.mod require block and go.sum', () => {
    expect(libs('go.mod')).toEqual({ 'golang.org/x/crypto': 'v0.17.0' });
    expect(libs('go.sum')).toEqual({ 'golang.org/x/crypto': 'v0.17.0' });
    expect(readManifest('go.mod', 'module x\nrequire github.com/golang-jwt/jwt/v5 v5.2.0\n')!.libraries[0].name).toBe('github.com/golang-jwt/jwt/v5');
  });

  it('maven and gradle, with property versions resolved', () => {
    expect(libs('java/pom.xml')).toEqual({ 'org.bouncycastle:bcprov-jdk18on': '1.77' });
    expect(libs('java/build.gradle')).toEqual({ 'io.jsonwebtoken:jjwt-api': '0.12.5', 'org.bouncycastle:bcpkix-jdk18on': '1.77' });
    expect(readManifest('build.gradle.kts', 'dependencies { implementation("org.bouncycastle:bcprov-jdk18on:1.78") }')!.libraries)
      .toEqual([{ name: 'org.bouncycastle:bcprov-jdk18on', version: '1.78', source: 'manifest' }]);
  });

  it('cargo: Cargo.toml and Cargo.lock', () => {
    expect(libs('rust/Cargo.toml')).toEqual({ ring: '0.17.7', rustls: '0.22.2' });
    expect(libs('rust/Cargo.lock')).toEqual({ ring: '0.17.7', rustls: '0.22.2' });
  });

  it('nuget: csproj and packages.lock.json', () => {
    expect(libs('dotnet/Fixture.csproj')).toEqual({ 'BouncyCastle.Cryptography': '2.2.1' });
    expect(libs('dotnet/packages.lock.json')).toEqual({ 'BouncyCastle.Cryptography': '2.2.1' });
  });

  it('bundler: Gemfile and Gemfile.lock', () => {
    expect(libs('ruby/Gemfile')).toEqual({ jwt: '~> 2.7', rbnacl: null });
    expect(libs('ruby/Gemfile.lock')).toEqual({ jwt: '2.7.1', rbnacl: '7.1.1' });
  });

  it('curated list matching: prefixes, pip normalisation, NuGet case', () => {
    expect(isCryptoLibrary('npm', '@noble/curves')).toBe(true);
    expect(isCryptoLibrary('npm', 'express')).toBe(false);
    expect(isCryptoLibrary('pip', 'PyCryptodome')).toBe(true);
    expect(isCryptoLibrary('pip', 'argon2_cffi')).toBe(true);
    expect(isCryptoLibrary('nuget', 'system.security.cryptography.pkcs')).toBe(true);
    expect(isCryptoLibrary('gradle', 'org.bouncycastle:bcprov-jdk18on')).toBe(true);
    expect(readManifest('src/index.js', '')).toBeNull();
  });
});

// ---------------------------------------------------------------- keys and certificates

describe('key and certificate parsing', () => {
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ed = generateKeyPairSync('ed25519');

  it('private keys: type, size or curve and fingerprint only', () => {
    const pem = rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const r = parseKeyFile('keys/server.key', Buffer.from(pem));
    expect(r.outside).toEqual([]);
    const f = r.findings[0] as PrivateKeyFinding;
    const expected = createHash('sha256').update(createPublicKey(rsa.privateKey).export({ type: 'spki', format: 'der' })).digest('hex');
    expect(f).toEqual({ file: 'keys/server.key', kind: 'private-key', type: 'rsa', size: 2048, fingerprint: expected });

    const ecPem = ec.privateKey.export({ type: 'sec1', format: 'pem' }) as string;
    expect(parseKeyFile('ec.pem', Buffer.from(ecPem)).findings[0]).toMatchObject({ kind: 'private-key', type: 'ec', curve: 'prime256v1' });
    const edDer = ed.privateKey.export({ type: 'pkcs8', format: 'der' });
    expect(parseKeyFile('ed.der', edDer).findings[0]).toMatchObject({ kind: 'private-key', type: 'ed25519' });
  });

  it('public keys: PEM, DER and OpenSSH', () => {
    const pub = parseKeyFile('rsa.pub', Buffer.from(rsa.publicKey.export({ type: 'spki', format: 'pem' }) as string));
    expect(pub.findings[0]).toMatchObject({ kind: 'public-key', type: 'rsa', size: 2048 });
    const ecDer = parseKeyFile('ec.der', ec.publicKey.export({ type: 'spki', format: 'der' }));
    expect(ecDer.findings[0]).toMatchObject({ kind: 'public-key', type: 'ec', curve: 'prime256v1' });

    // OpenSSH ssh-rsa: string "ssh-rsa", mpint e, mpint n.
    const jwk = rsa.publicKey.export({ format: 'jwk' }) as { n: string; e: string };
    const str = (b: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(b.length); return Buffer.concat([l, b]); };
    const mpint = (b64: string) => { const b = Buffer.from(b64, 'base64url'); return str(b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b); };
    const blob = Buffer.concat([str(Buffer.from('ssh-rsa')), mpint(jwk.e), mpint(jwk.n)]);
    const ssh = parseKeyFile('id_rsa.pub', Buffer.from(`ssh-rsa ${blob.toString('base64')} dev@laptop\n`));
    expect(ssh.findings[0]).toMatchObject({ kind: 'public-key', type: 'rsa', size: 2048 });
  });

  it('a self-signed certificate: subject, issuer, expiry, signature algorithm, key', () => {
    const pem = selfSignedCert('fixture.example', rsa.privateKey, rsa.publicKey, new Date('2030-06-01T00:00:00Z'));
    const r = parseKeyFile('certs/server.crt', Buffer.from(pem), new Date('2026-12-03T00:00:00Z'));
    const c = r.findings[0] as CertificateFinding;
    expect(c).toMatchObject({
      kind: 'certificate', type: 'rsa', size: 2048, subject: 'CN=fixture.example', issuer: 'CN=fixture.example',
      validTo: '2030-06-01T00:00:00.000Z', expired: false, selfSigned: true, signatureAlgorithm: 'sha256WithRSAEncryption',
    });
    const der = Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64');
    expect(signatureAlgorithmFromDer(der)).toBe('sha256WithRSAEncryption');
    expect(parseKeyFile('server.cer', der).findings[0]).toMatchObject({ kind: 'certificate', subject: 'CN=fixture.example' });
  });

  it('keystores, encrypted and unknown keys are outside the scan', () => {
    expect(parseKeyFile('release.jks', Buffer.from([0xfe, 0xed, 0xfe, 0xed])).outside[0].reason).toMatch(/keystore/);
    expect(parseKeyFile('bundle.p12', Buffer.from([0x30, 0x82])).outside[0].reason).toMatch(/keystore/);
    const enc = rsa.privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'pw' }) as string;
    expect(parseKeyFile('enc.pem', Buffer.from(enc)).outside[0].reason).toMatch(/encrypted/);
    expect(parseKeyFile('junk.der', Buffer.from('not a key')).outside[0].reason).toMatch(/unrecognised/);
  });
});

// ---------------------------------------------------------------- outside scan and candidate search

describe('outside-scan classification', () => {
  it('archives, model weights, binaries and minified bundles by name', () => {
    expect(outsideByName('dist/app.zip')).toMatch(/archive/);
    expect(outsideByName('backup.tar.gz')).toMatch(/archive/);
    expect(outsideByName('models/net.safetensors')).toMatch(/model/);
    expect(outsideByName('models/net.onnx')).toMatch(/model/);
    expect(outsideByName('bin/tool.exe')).toMatch(/binary/);
    expect(outsideByName('vendor/jquery.min.js')).toMatch(/minified/);
    expect(outsideByName('src/index.js')).toBeNull();
  });
});

describe('candidate search (a locator, never a classifier)', () => {
  it('finds planted uses and decoys alike, by line and term, never the line text', () => {
    const hash = searchCandidates(readFileSync(join(FIXTURE, 'src/hash.js'), 'utf-8'));
    const terms = hash.hits.map(h => h.term);
    expect(terms).toEqual(expect.arrayContaining(["require('crypto')", 'createhash', 'md5', 'generatekeypairsync', 'rsa', 'createecdh', 'prime256v1']));
    expect(hash.hits.find(h => h.term === 'md5')!.line).toBe(5);

    const report = searchCandidates(readFileSync(join(FIXTURE, 'src/report.js'), 'utf-8'));
    expect(report.hits.map(h => h.term)).toContain('ecdsa');
    const ui = searchCandidates(readFileSync(join(FIXTURE, 'src/ui.js'), 'utf-8'));
    expect(ui.hits.map(h => h.term)).toContain('aes');

    const py = searchCandidates(readFileSync(join(FIXTURE, 'app/crypto_utils.py'), 'utf-8')).hits.map(h => h.term);
    expect(py).toEqual(expect.arrayContaining(['hashlib', 'sha1', 'rsa']));
    const go = searchCandidates(readFileSync(join(FIXTURE, 'cmd/server/main.go'), 'utf-8')).hits.map(h => h.term);
    expect(go).toEqual(expect.arrayContaining(['crypto/ecdsa', 'crypto/tls', 'tls.config', 'minversion']));
  });
});

// ---------------------------------------------------------------- buildInventory end to end

describe('buildInventory on a temp git copy of the fixture', () => {
  let work: string;
  let repo: string;
  let out: string;
  let inv: Inventory;
  let statusBefore: string;
  const sh = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' });

  beforeAll(() => {
    work = mkdtempSync(join(tmpdir(), 'pqc-audit-inv-'));
    repo = join(work, 'repo');
    out = join(work, 'out', 'audit-1');
    cpSync(FIXTURE, repo, { recursive: true });
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    mkdirSync(join(repo, 'certs'));
    writeFileSync(join(repo, 'certs/server.crt'), selfSignedCert('api.fixture.test', rsa.privateKey, rsa.publicKey, new Date('2031-01-01T00:00:00Z')));
    writeFileSync(join(repo, 'certs/server.key'), rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
    writeFileSync(join(repo, 'certs/release.jks'), Buffer.from([0xfe, 0xed, 0xfe, 0xed, 0, 0, 0, 2]));
    mkdirSync(join(repo, 'assets'));
    writeFileSync(join(repo, 'assets/logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]));
    writeFileSync(join(repo, 'assets/blob.data'), Buffer.from([1, 2, 3, 0, 4, 5]));
    mkdirSync(join(repo, 'models'));
    writeFileSync(join(repo, 'models/classifier.onnx'), Buffer.from([8, 1, 0, 2]));
    writeFileSync(join(repo, 'release.zip'), Buffer.from([0x50, 0x4b, 3, 4, 0]));
    sh(['init', '-q']);
    sh(['add', '-A']);
    sh(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'fixture']);
    statusBefore = sh(['status', '--porcelain']);
    inv = buildInventory(repo, { outDir: out, now: new Date('2026-12-03T00:00:00Z') });
  });
  afterAll(() => rmSync(work, { recursive: true, force: true }));

  it('reports the planted manifests’ crypto libraries with versions', () => {
    const byFile = Object.fromEntries(inv.manifests.map(m => [m.file, Object.fromEntries(m.libraries.map(l => [l.name, l.version]))]));
    expect(byFile['package-lock.json']).toMatchObject({ jsonwebtoken: '9.0.2', 'crypto-js': '4.2.0', 'node-forge': '1.3.1' });
    expect(byFile['requirements.txt']).toMatchObject({ cryptography: '==41.0.7' });
    expect(byFile['go.mod']).toEqual({ 'golang.org/x/crypto': 'v0.17.0' });
    expect(byFile['java/pom.xml']).toEqual({ 'org.bouncycastle:bcprov-jdk18on': '1.77' });
    expect(byFile['rust/Cargo.lock']).toEqual({ ring: '0.17.7', rustls: '0.22.2' });
    expect(byFile['dotnet/packages.lock.json']).toEqual({ 'BouncyCastle.Cryptography': '2.2.1' });
    expect(byFile['ruby/Gemfile.lock']).toEqual({ jwt: '2.7.1', rbnacl: '7.1.1' });
    expect(Object.keys(byFile)).toHaveLength(15);
  });

  it('parses the certificate and the private key (type, size, fingerprint only)', () => {
    const cert = inv.keys.find(k => k.kind === 'certificate') as CertificateFinding;
    expect(cert).toMatchObject({
      file: 'certs/server.crt', subject: 'CN=api.fixture.test', issuer: 'CN=api.fixture.test',
      validTo: '2031-01-01T00:00:00.000Z', signatureAlgorithm: 'sha256WithRSAEncryption', type: 'rsa', size: 2048,
    });
    const key = inv.keys.find(k => k.kind === 'private-key')!;
    expect(Object.keys(key).sort()).toEqual(['file', 'fingerprint', 'kind', 'size', 'type']);
    expect(key).toMatchObject({ file: 'certs/server.key', type: 'rsa', size: 2048 });
    expect(inv.secrets).toContainEqual(expect.objectContaining({ file: 'certs/server.key', type: 'private key file' }));
  });

  it('lists binaries, archives, model weights, keystores and minified bundles as outside the scan', () => {
    const outside = Object.fromEntries(inv.outsideScan.map(o => [o.file, o.reason]));
    expect(outside['assets/logo.png']).toMatch(/binary/);
    expect(outside['assets/blob.data']).toMatch(/binary/);
    expect(outside['models/classifier.onnx']).toMatch(/model/);
    expect(outside['release.zip']).toMatch(/archive/);
    expect(outside['certs/release.jks']).toMatch(/keystore/);
    expect(outside['vendor/lib.min.js']).toMatch(/minified/);
    expect(outside['src/hash.js']).toBeUndefined();
  });

  it('locates candidate files across languages, skipping lock files', () => {
    const files = inv.candidates.map(c => c.file);
    expect(files).toEqual(expect.arrayContaining(['src/hash.js', 'src/report.js', 'src/ui.js', 'app/crypto_utils.py', 'cmd/server/main.go']));
    expect(files).not.toContain('package-lock.json');
    expect(inv.candidates.find(c => c.file === 'cmd/server/main.go')!.language).toBe('go');
    expect(inv.fileCount).toBeGreaterThan(20);
    expect(inv.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('writes inventory.json outside the repository and nothing inside it', () => {
    expect(existsSync(join(out, 'inventory.json'))).toBe(true);
    const written = JSON.parse(readFileSync(join(out, 'inventory.json'), 'utf-8')) as Inventory;
    expect(written.keys.length).toBe(inv.keys.length);
    expect(sh(['status', '--porcelain'])).toBe(statusBefore);
    expect(sh(['status', '--porcelain', '--ignored'])).toBe('');
    expect(() => buildInventory(repo, { outDir: join(repo, '.audit') })).toThrow(/outside/);
    expect(existsSync(join(repo, '.audit'))).toBe(false);
  });

  it('refuses a folder that is not a git repository', () => {
    const plain = join(work, 'plain');
    mkdirSync(plain);
    expect(() => buildInventory(plain)).toThrow(/git/);
  });
});

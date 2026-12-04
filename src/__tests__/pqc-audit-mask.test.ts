/**
 * pqc audit secret masker: a planted private key or token never reaches an
 * audit output file verbatim. Secrets are built at runtime so nothing here
 * is a real or scannable credential.
 */

import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'child_process';
import { generateKeyPairSync, randomBytes } from 'crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { buildInventory, findSecrets, maskSecrets, writeMasked } from '../audit/index';

const FIXTURE = join(__dirname, 'fixtures', 'audit-repo');
const work = mkdtempSync(join(tmpdir(), 'pqc-audit-mask-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const alnum = (n: number) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return [...randomBytes(n)].map(b => chars[b % chars.length]).join('');
};
const upper = (n: number) => [...randomBytes(n)].map(b => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[b % 32]).join('');
const b64url = (s: string) => Buffer.from(s).toString('base64url');

const privatePem = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const ecPem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'sec1', format: 'pem' }) as string;
const keyBody = privatePem.split('\n')[1];

const tokens: Record<string, string> = {
  'AWS access key id': ['AK', 'IA', upper(16)].join(''),
  'GitHub token': ['gh', 'p_', alnum(36)].join(''),
  'Slack token': ['xo', 'xb-', alnum(12), '-', alnum(24)].join(''),
  'Stripe key': ['sk', '_live_', alnum(24)].join(''),
  'JWT': [b64url('{"alg":"HS256","typ":"JWT"}'), b64url('{"sub":"1234567890","name":"x"}'), alnum(43)].join('.'),
  'Google API key': ['AI', 'za', alnum(35)].join(''),
};

describe('maskSecrets', () => {
  it('replaces PEM private key blocks with their type', () => {
    const text = `config:\n${privatePem}\nmore\n${ecPem}`;
    const masked = maskSecrets(text);
    expect(masked).not.toContain(keyBody);
    expect(masked).not.toContain(ecPem.split('\n')[1]);
    expect(masked).toContain('[masked PRIVATE KEY block]');
    expect(masked).toContain('[masked EC PRIVATE KEY block]');
    expect(masked).toContain('config:');
  });

  it('masks a private key block inside JSON (escaped newlines) and a block cut short', () => {
    const json = JSON.stringify({ snippet: privatePem });
    expect(maskSecrets(json)).not.toContain(keyBody);
    expect(() => JSON.parse(maskSecrets(json))).not.toThrow();
    const truncated = privatePem.split('\n').slice(0, 4).join('\n');
    expect(maskSecrets(truncated)).not.toContain(keyBody);
  });

  for (const [type, token] of Object.entries(tokens)) {
    it(`masks a ${type} to its type and first/last 4 characters`, () => {
      const masked = maskSecrets(`const t = "${token}";`);
      expect(masked).not.toContain(token);
      expect(masked).toContain(`[masked ${type} ${token.slice(0, 4)}…${token.slice(-4)}]`);
    });
  }

  it('keeps labels readable: bearer tokens, AWS secret keys and URL passwords', () => {
    const bearer = alnum(32);
    expect(maskSecrets(`Authorization: Bearer ${bearer}`)).toMatch(/^Authorization: Bearer \[masked bearer token .{4}….{4}\]$/);
    const secret = alnum(40);
    const aws = maskSecrets(`aws_secret_access_key = ${secret}`);
    expect(aws).not.toContain(secret);
    expect(aws).toContain('aws_secret_access_key = [masked AWS secret access key');
    const pw = alnum(12);
    const url = maskSecrets(`postgres://app:${pw}@db.internal:5432/app`);
    expect(url).not.toContain(pw);
    expect(url).toContain('postgres://app:[masked credentials in URL …]@db.internal');
  });

  it('leaves ordinary code alone', () => {
    const code = "const hash = crypto.createHash('sha256').update(x).digest('hex');\nlet rsa_total = 0;";
    expect(maskSecrets(code)).toBe(code);
    expect(findSecrets(code)).toEqual([]);
  });

  it('findSecrets reports type and line with a masked preview', () => {
    const gh = tokens['GitHub token'];
    const found = findSecrets(`line one\nconst t = "${gh}";\n${privatePem}`);
    expect(found).toEqual([
      { type: 'GitHub token', line: 2, masked: `[masked GitHub token ${gh.slice(0, 4)}…${gh.slice(-4)}]` },
      { type: 'PRIVATE KEY', line: 3, masked: '[masked PRIVATE KEY block]' },
    ]);
  });
});

describe('writeMasked', () => {
  it('masks strings and objects before they reach disk', () => {
    const gh = tokens['GitHub token'];
    writeMasked(join(work, 'out', 'a.md'), `found ${gh}\n${privatePem}`);
    writeMasked(join(work, 'out', 'b.json'), { evidence: [gh, privatePem] });
    for (const f of ['a.md', 'b.json']) {
      const text = readFileSync(join(work, 'out', f), 'utf-8');
      expect(text).not.toContain(gh);
      expect(text).not.toContain(keyBody);
    }
    expect(JSON.parse(readFileSync(join(work, 'out', 'b.json'), 'utf-8')).evidence).toHaveLength(2);
  });
});

describe('inventory.json with a planted private key and token', () => {
  it('contains neither secret verbatim', () => {
    const repo = join(work, 'repo');
    cpSync(FIXTURE, repo, { recursive: true });
    const gh = tokens['GitHub token'];
    const stripe = tokens['Stripe key'];
    mkdirSync(join(repo, 'config'));
    writeFileSync(join(repo, 'config/deploy.js'), `// deploy\nconst token = '${gh}';\nconst stripe = '${stripe}';\nmodule.exports = { token, stripe };\n`);
    writeFileSync(join(repo, 'config/signing.pem'), privatePem);
    writeFileSync(join(repo, 'config/embedded.txt'), `key for the tls handshake:\n${ecPem}`);
    const git = (args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' });
    git(['init', '-q']);
    git(['add', '-A']);
    git(['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'planted']);

    const out = join(work, 'audit-out');
    const inv = buildInventory(repo, { outDir: out });
    const text = readFileSync(join(out, 'inventory.json'), 'utf-8');
    for (const secret of [gh, stripe, keyBody, ecPem.split('\n')[1]]) expect(text).not.toContain(secret);
    expect(inv.secrets).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: 'config/deploy.js', line: 2, type: 'GitHub token' }),
      expect.objectContaining({ file: 'config/deploy.js', line: 3, type: 'Stripe key' }),
      expect.objectContaining({ file: 'config/embedded.txt', line: 2, type: 'EC PRIVATE KEY' }),
      expect.objectContaining({ file: 'config/signing.pem', type: 'private key file' }),
    ]));
    expect(inv.keys).toContainEqual(expect.objectContaining({ file: 'config/signing.pem', kind: 'private-key', type: 'rsa', size: 1024 }));
    expect(git(['status', '--porcelain'])).toBe('');
  });
});

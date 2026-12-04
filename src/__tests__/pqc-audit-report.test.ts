/**
 * The audit report (README.md, index.html) and plan (plan.md), rendered by
 * code from a hand-built findings document with a fake file reader.
 */

import { describe, it, expect } from 'vitest';
import type { FindingsDoc } from '../audit/index';
import { findingId, type AuditFinding } from '../audit/schemas';
import { renderHtml, renderReadme, findingExcerpt, maskedLines, placeOf } from '../audit/report';
import { renderPlan, fixableFindings, agilityList, deviceFindings } from '../audit/plan';
import { CLOSING_LINE } from '../audit/report-model';
import { pqcReference } from '../audit/pqc-reference';

// Built at runtime so no live-looking token is ever committed.
const PLANTED_TOKEN = 'sk_live_' + 'Zq7RtW2pLm9XvB4nKc8YdF3h';
const KEY_BODY = 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg' + 'Qx9kTzR2pL7mWvB4nKc8YdF3h';

const FILES: Record<string, string> = {
  'firmware/update.js': [
    "const crypto = require('crypto');",
    '',
    'function verifyImage(buf, expected) {',
    "  const digest = crypto.createHash('md5').update(buf).digest('hex');",
    '  return digest === expected;',
    '}',
  ].join('\n'),
  'src/tls.js': ["const tls = require('tls');", "const ecdh = crypto.createECDH('prime256v1');", 'module.exports = ecdh;'].join('\n'),
  'src/sign.js': ["const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });", "const ec = crypto.generateKeyPairSync('ec');", '// end'].join('\n'),
  'src/auth.js': ["const jwt = require('jsonwebtoken');", 'const token = jwt.sign(payload, process.env.JWT_SECRET);', "const h = crypto.createHash('sha256');"].join('\n'),
  'config/settings.js': ['module.exports = {', `  stripeKey: '${PLANTED_TOKEN}',`, '};'].join('\n'),
  'certs/deploy.pem': ['-----BEGIN PRIVATE KEY-----', KEY_BODY, KEY_BODY, '-----END PRIVATE KEY-----'].join('\n'),
  'ios/Certs/AppleRootCA.cer': 'binary',
  'package.json': ['{', '  "dependencies": {', '    "node-forge": "^1.3.1"', '  }', '}'].join('\n'),
};
const readAtHead = (file: string) => FILES[file] ?? null;

const fix = (canFix: boolean, change = 'Replace it') => ({ change, use: 'SHA-256', first: 'Find callers', test: 'Unit test the digest', turkeycode_can_fix: canFix, deployed_counterpart: '' });

function f(over: Partial<AuditFinding> & Pick<AuditFinding, 'file' | 'line' | 'excerpt'>): AuditFinding {
  const base: AuditFinding = {
    id: '', algorithm: 'x', key_size: null, category: 'hash', status: 'quantum-vulnerable', owner: 'yours',
    exposure: 'internal', lifetime: 'short', priority: 'P3', why: 'because', fix: fix(false), ...over,
  };
  base.id = findingId(base.category, base.file, base.excerpt);
  return base;
}

const FINDINGS: AuditFinding[] = [
  f({ file: 'firmware/update.js', line: 4, excerpt: "const digest = crypto.createHash('md5').update(buf).digest('hex');", algorithm: 'MD5', status: 'classically broken', priority: 'broken', fix: fix(true, 'Use SHA-256 for the image digest') }),
  f({ file: 'src/tls.js', line: 2, excerpt: "const ecdh = crypto.createECDH('prime256v1');", algorithm: 'ECDH P-256', category: 'key establishment', priority: 'P1', lifetime: 'long' }),
  f({ file: 'src/sign.js', line: 1, excerpt: "const key = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });", algorithm: 'RSA', key_size: 2048, category: 'signature', priority: 'P2', lifetime: 'unclear' }),
  f({ file: 'src/sign.js', line: 2, excerpt: "const ec = crypto.generateKeyPairSync('ec');", algorithm: 'ECDSA', category: 'signature', priority: 'P3' }),
  f({ file: 'ios/Certs/AppleRootCA.cer', line: null, excerpt: 'Apple Root CA (RSA 2048)', algorithm: 'RSA', category: 'signature', owner: 'vendor', priority: 'P2' }),
  f({ file: 'package.json', line: 3, excerpt: '"node-forge": "^1.3.1"', algorithm: 'node-forge', category: 'dependency', status: 'needs review', priority: 'P3' }),
  f({ file: 'config/settings.js', line: 2, excerpt: '[masked Stripe key sk_l…F3h]', algorithm: 'API key', category: 'secret', status: 'needs review', priority: 'none' }),
  f({ file: 'certs/deploy.pem', line: 1, excerpt: '-----BEGIN PRIVATE KEY-----', algorithm: 'EC P-256 private key', category: 'secret', status: 'needs review', priority: 'P2' }),
  // Fine: collapsed into counts
  f({ file: 'src/auth.js', line: 2, excerpt: 'const token = jwt.sign(payload, process.env.JWT_SECRET);', algorithm: 'HMAC-SHA256', category: 'signature', status: 'fine', priority: 'none' }),
  f({ file: 'src/auth.js', line: 3, excerpt: "const h = crypto.createHash('sha256');", algorithm: 'SHA-256', status: 'fine', priority: 'none' }),
];

function countBy(key: 'priority' | 'owner' | 'status'): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of FINDINGS) out[x[key]] = (out[x[key]] ?? 0) + 1;
  return out;
}

const DOC: FindingsDoc = {
  schemaVersion: 1,
  scannerVersion: '9.9.9',
  runId: 'audit-test',
  target: '/tmp/repo',
  head: 'a'.repeat(40),
  startedAt: '2026-12-03T00:00:00.000Z',
  finishedAt: '2026-12-03T00:10:00.000Z',
  attempts: 1,
  repaired: false,
  gates: [
    { gate: 'schema', passed: true, attempt: 1, detail: 'ok' },
    { gate: 'evidence', passed: true, attempt: 1, detail: 'ok' },
    { gate: 'mask', passed: true, attempt: 1, detail: 'ok' },
    { gate: 'read-only', passed: true, attempt: 1, detail: 'ok' },
  ],
  findings: FINDINGS,
  dropped: [{ gate: 'evidence', reason: 'line 40 does not exist (the file has 6 lines)', finding: { file: 'firmware/update.js', line: 40, algorithm: '3DES' } }],
  counts: { byPriority: countBy('priority'), byOwner: countBy('owner'), byStatus: countBy('status') },
  inventory: { fileCount: 12, manifests: 1, cryptoLibraries: 1, keyFiles: 2, candidateFiles: 5, secrets: 2, outsideScan: 2 },
};
const OUTSIDE = [
  { file: 'assets/logo.png', reason: 'binary file (not scanned)' },
  { file: 'vendor/lib.min.js', reason: 'minified or bundled vendor code (not scanned)' },
];
const ctx = { readAtHead, outsideScan: OUTSIDE };
const README = renderReadme(DOC, ctx);
const HTML = renderHtml(DOC, ctx);
const PLAN = renderPlan(DOC);

const active = FINDINGS.filter(x => x.status !== 'fine');
const fine = FINDINGS.filter(x => x.status === 'fine');

function htmlIds(html: string): Set<string> {
  return new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
}

describe('pqc audit report: anchors and links', () => {
  it('gives every non-fine finding an anchor named by its id, in both files', () => {
    const ids = htmlIds(HTML);
    for (const x of active) {
      expect(ids.has(x.id), x.id).toBe(true);
      expect(README).toContain(`<a id="${x.id}"></a>`);
    }
  });

  it('every in-page link in index.html and README.md resolves', () => {
    const ids = htmlIds(HTML);
    const htmlLinks = [...HTML.matchAll(/href="#([^"]+)"/g)].map(m => m[1]);
    expect(htmlLinks.length).toBeGreaterThan(active.length);
    for (const l of htmlLinks) expect(ids.has(l), l).toBe(true);

    const mdIds = new Set([...README.matchAll(/<a id="([^"]+)"><\/a>/g)].map(m => m[1]));
    const mdLinks = [...README.matchAll(/\]\(#([^)]+)\)/g)].map(m => m[1]);
    expect(mdLinks.length).toBeGreaterThan(0);
    for (const l of mdLinks) expect(mdIds.has(l), l).toBe(true);

    const planLinks = [...PLAN.matchAll(/\]\(README\.md#([^)]+)\)/g)].map(m => m[1]);
    expect(planLinks.length).toBeGreaterThan(0);
    for (const l of planLinks) expect(mdIds.has(l), l).toBe(true);
  });

  it('links the summary and the plan to the findings they name', () => {
    const summary = HTML.slice(HTML.indexOf('<section id="summary">'), HTML.indexOf('<section id="broken">'));
    const md5 = FINDINGS[0];
    expect(summary).toContain(`href="#${md5.id}"`);
    const plan = HTML.slice(HTML.indexOf('<section id="plan">'));
    for (const x of active.filter(a => a.priority !== 'none')) expect(plan).toContain(`href="#${x.id}"`);
  });
});

describe('pqc audit report: content and order', () => {
  it('has the sections in the spec order', () => {
    const order = ['summary', 'broken', 'by-priority', 'vendor-platform', 'dependencies', 'fine', 'dropped', 'not-checked', 'reference', 'plan'];
    const at = order.map(id => HTML.indexOf(`<section id="${id}">`));
    expect(at.every(i => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    const mdAt = ['## Summary', '## Classically broken', '## Findings by priority', '## Vendor and platform', '## Dependencies and runtimes', '## Fine', '## Dropped by the evidence check', '## What was not checked', '## Reference facts', '## Plan'].map(h => README.indexOf(h));
    expect(mdAt.every(i => i >= 0)).toBe(true);
    expect([...mdAt].sort((a, b) => a - b)).toEqual(mdAt);
  });

  it('collapses fine findings into counts per category and algorithm, never listing them', () => {
    for (const x of fine) {
      expect(HTML).not.toContain(`id="${x.id}"`);
      expect(README).not.toContain(x.id);
      expect(HTML).not.toContain('jwt.sign');
    }
    const section = HTML.slice(HTML.indexOf('<section id="fine">'), HTML.indexOf('<section id="dropped">'));
    expect(section).toContain('<td>signature</td><td>HMAC-SHA256</td><td>1</td>');
    expect(section).toContain('<td>hash</td><td>SHA-256</td><td>1</td>');
  });

  it('places each non-fine finding in exactly one section', () => {
    expect(placeOf(FINDINGS[0])).toBe('broken');
    expect(placeOf(FINDINGS[4])).toBe('vendor');
    expect(placeOf(FINDINGS[5])).toBe('dependency');
    for (const x of active) expect(HTML.split(`<article class="finding" id="${x.id}">`).length - 1, x.id).toBe(1);
  });

  it('shows the dropped section with the reason', () => {
    const section = HTML.slice(HTML.indexOf('<section id="dropped">'), HTML.indexOf('<section id="not-checked">'));
    expect(section).toContain('<h2>Dropped by the evidence check</h2>');
    expect(section).toContain('firmware/update.js:40');
    expect(section).toContain('line 40 does not exist');
  });

  it('lists what was outside the scan', () => {
    expect(HTML).toContain('assets/logo.png');
    expect(README).toContain('binary file (not scanned)');
  });

  it('shows a three-line excerpt read at the audited commit, with the cited line marked', () => {
    const ex = findingExcerpt(FINDINGS[0], readAtHead);
    expect(ex).toEqual({ start: 3, lines: FILES['firmware/update.js'].split('\n').slice(2, 5), mark: 1 });
    expect(HTML).toContain('<mark>&gt; 4 |');
    expect(findingExcerpt(FINDINGS[4], readAtHead)).toEqual({ start: null, lines: ['Apple Root CA (RSA 2048)'], mark: null });
    // The first line of a file: lines 1 to 3.
    expect(findingExcerpt(FINDINGS[2], readAtHead).start).toBe(1);
  });

  it('puts the closing line in the summary and in the plan', () => {
    const summary = HTML.slice(HTML.indexOf('<section id="summary">'), HTML.indexOf('<section id="broken">'));
    expect(summary).toContain(CLOSING_LINE);
    expect(PLAN).toContain(CLOSING_LINE);
    const mdSummary = README.slice(README.indexOf('## Summary'), README.indexOf('## Classically broken'));
    expect(mdSummary).toContain(CLOSING_LINE);
  });

  it('includes reference facts with sources and the confirm note', () => {
    for (const fact of pqcReference().facts) for (const s of fact.sources) expect(HTML).toContain(`href="${s}"`);
    expect(HTML).toMatch(/Confirm: these facts were last checked/);
  });
});

describe('pqc audit report: a static, self-contained page', () => {
  it('has no scripts, external stylesheets, fonts or images', () => {
    expect(HTML).not.toMatch(/<script/i);
    expect(HTML).not.toMatch(/<link/i);
    expect(HTML).not.toMatch(/<img/i);
    expect(HTML).not.toMatch(/\ssrc=/i);
    expect(HTML).not.toMatch(/@import|url\(|@font-face/i);
    expect(HTML).toMatch(/<style>[\s\S]+<\/style>/);
  });

  it('has no outside URL except reference sources, as plain anchors', () => {
    const sources = new Set(pqcReference().facts.flatMap(x => x.sources).concat(pqcReference().replacements.map(r => r.source)));
    const external = [...HTML.matchAll(/<(\w+)[^>]*\s(?:href|src)="(https?:[^"]+)"/gi)];
    expect(external.length).toBeGreaterThan(0);
    for (const [, tag, url] of external) {
      expect(tag.toLowerCase()).toBe('a');
      expect(sources.has(url), url).toBe(true);
    }
    const reference = HTML.slice(HTML.indexOf('<section id="reference">'), HTML.indexOf('<section id="plan">'));
    expect(reference.match(/href="https?:/g)?.length).toBe(external.length);
  });

  it('escapes every piece of text', () => {
    const evil = f({ file: 'src/x.js', line: 1, excerpt: '<script>alert(1)</script>', algorithm: '<img src=x onerror=alert(1)>', priority: 'P2', why: '"><script>' });
    const html = renderHtml({ ...DOC, findings: [evil] }, { readAtHead: () => '<script>alert(1)</script>' });
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    const md = renderReadme({ ...DOC, findings: [evil] }, { readAtHead: () => '<script>alert(1)</script>' });
    // Inside a code fence it is shown as code; anywhere else it must be escaped.
    const outsideCode = md.replace(/^(`{3,})\n[\s\S]*?\n\1$/gm, '').replace(/(`+)[^`]*?\1/g, '');
    expect(outsideCode).not.toMatch(/(?<!\\)<(script|img)/i);
    expect(md).toContain('\\<img src=x onerror=alert(1)\\>');
  });
});

describe('pqc audit report: secrets', () => {
  it('keeps the planted token and private key out of README.md, index.html and plan.md', () => {
    for (const [name, text] of [['README.md', README], ['index.html', HTML], ['plan.md', PLAN]]) {
      expect(text, name).not.toContain(PLANTED_TOKEN);
      expect(text, name).not.toContain(KEY_BODY);
    }
    expect(HTML).toContain('[masked Stripe key');
    expect(HTML).toContain('[masked private key line]');
  });

  it('masks private key lines without shifting line numbers', () => {
    const lines = maskedLines(FILES['certs/deploy.pem']);
    expect(lines).toHaveLength(4);
    expect(lines.join('\n')).not.toContain(KEY_BODY);
  });
});

describe('pqc audit: a fix with a deployed counterpart', () => {
  const boards = f({
    file: 'firmware/update.js', line: 4, excerpt: "const digest = crypto.createHash('md5').update(buf).digest('hex');",
    algorithm: 'MD5', status: 'classically broken', priority: 'broken',
    fix: { ...fix(true, 'Use SHA-256 for the image digest'), deployed_counterpart: 'firmware on boards in the field, which checks images with Update.setMD5.' },
  });
  const doc = { ...DOC, findings: [boards, ...FINDINGS.slice(1)] };

  it('shows the counterpart on the finding and keeps it off the --fix list', () => {
    const readme = renderReadme(doc, ctx);
    expect(readme).toContain('Must change together with');
    expect(readme).toContain('firmware on boards in the field');
    expect(fixableFindings(doc).map(x => x.id)).not.toContain(boards.id);
    expect(deviceFindings(doc).map(x => x.id)).toEqual([boards.id]);
  });

  it('gives the plan a devices section with the finding, the staged rollout and the questions, before crypto agility', () => {
    const plan = renderPlan(doc);
    expect(plan).toContain('## Plan: devices in the field');
    expect(plan).toMatch(/must change together with firmware on boards in the field, which checks images with Update\.setMD5\./);
    for (const step of ['Step 0, know what runs where', 'Step 1, change the receiving side first', 'Step 2, change the sending side', 'Step 3, retire the old form']) {
      expect(plan).toContain(step);
    }
    expect(plan).toContain('Where does the update signing key live');
    expect(plan).toMatch(/Hardware roots of trust .* do not retrofit fielded devices over the air/);
    expect(plan.indexOf('## Plan: devices in the field')).toBeLessThan(plan.indexOf('## Plan: crypto agility'));
    // Its questions live in the devices section, not again among the owner's questions.
    const owner = plan.slice(plan.indexOf('### For the owner'), plan.indexOf('### For vendors'));
    expect(owner).not.toContain(boards.id);
    // The same section is in the report's HTML, with its own anchor.
    expect(renderHtml(doc, ctx)).toContain('id="plan-devices"');
  });

  it('has no devices section when no finding has a deployed counterpart', () => {
    expect(PLAN).not.toContain('devices in the field');
    expect(deviceFindings(DOC)).toEqual([]);
  });
});

describe('pqc audit plan', () => {
  it('orders broken first, then P1, P2, P3, each with the fix fields', () => {
    const at = ['## Plan', '### Fix first: classically broken', '### P1', '### P2', '### P3'].map(h => PLAN.indexOf(h));
    expect(at.every(i => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(PLAN).toContain('| Finding | Algorithm (owner) | Change | Use | First step | Test |');
    expect(PLAN).toContain('Use SHA-256 for the image digest');
  });

  it('shows size in files and call sites, never hours or money', () => {
    expect(PLAN).toMatch(/\d+ files?, \d+ call sites?/);
    expect(PLAN).toContain('| Group | Files | Call sites |');
    expect(PLAN).not.toMatch(/\bhours?\b(?! or money)|\bdays?\b|\$\d|\bUSD\b|person-/i);
    expect(HTML).toMatch(/\d+ files?, \d+ call sites?/);
  });

  it('lists hard-coded algorithm places, questions and what --fix would take on', () => {
    expect(agilityList(DOC).map(a => a.algorithm)).toEqual(expect.arrayContaining(['MD5', 'ECDH P-256', 'RSA', 'ECDSA']));
    expect(agilityList(DOC).some(a => a.algorithm === 'HMAC-SHA256')).toBe(false);
    expect(fixableFindings(DOC).map(x => x.id)).toEqual([FINDINGS[0].id]);
    expect(PLAN).toContain('## Plan: crypto agility');
    expect(PLAN).toContain('## Plan: questions for the owner and vendors');
    expect(PLAN).toMatch(/Vendor \(RSA\): is there a dated plan/);
    expect(PLAN).toContain('## Plan: what --fix would take on');
  });
});

'use strict';

// The /services/ page and its route: served untracked (no tracker, no cookie,
// no Vary: Cookie, no event log line), 301 from /services, the placeholders
// kept as exact literal strings, and the page's structure (one h1, sections
// in spec order, the top bar's Services item marked current).

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');
const EM_DASH = String.fromCharCode(0x2014);

const HEADLINE = 'Tell us the problem. Get working, merged software in days.';

// A request with no User-Agent counts as a crawler, so every test that
// expects browser behaviour sends one.
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

let server;
let port;
let logFile;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
    srv.on('error', reject);
  });
}

function request(reqPath, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: { 'User-Agent': BROWSER_UA, ...headers },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          })
        );
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function logLines() {
  if (!fs.existsSync(logFile)) return [];
  return fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean);
}

function waitForServer(deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  return new Promise((resolve, reject) => {
    (function poll() {
      request('/t.js')
        .then(resolve)
        .catch(() => {
          if (Date.now() > deadline) return reject(new Error('server did not start'));
          setTimeout(poll, 100);
        });
    })();
  });
}

function pageOnDisk() {
  return fs.readFileSync(path.join(ROOT, 'site', 'services', 'index.html'), 'utf8');
}

function count(haystack, needle) {
  return haystack.split(needle).length - 1;
}

test.before(async () => {
  port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-services-page-test-'));
  logFile = path.join(dir, 'events.log');
  server = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: { ...process.env, PORT: String(port), LOG_FILE: logFile },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await waitForServer(5000);
});

test.after(() => {
  if (server) server.kill('SIGTERM');
});

// --- The route ---------------------------------------------------------------

test('GET /services/ is 200 text/html with the exact headline', async () => {
  const res = await request('/services/');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^text\/html/);
  const html = res.body.toString('utf8');
  assert.ok(html.includes(HEADLINE), 'headline served');
});

test('GET /services is a 301 to /services/', async () => {
  const res = await request('/services');
  assert.equal(res.status, 301);
  assert.equal(res.headers.location, '/services/');
});

test('the page is untracked: no cookie, no Vary: Cookie, no t.js, no log line', async () => {
  const before = logLines().length;
  const res = await request('/services/', { headers: { Cookie: 'tc_ab=a' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers['set-cookie'], undefined, 'no Set-Cookie');
  assert.equal(res.headers.vary, undefined, 'no Vary header at all');
  const html = res.body.toString('utf8');
  assert.ok(!html.includes('t.js'), 'no tracker reference');
  // The append is fire-and-forget, so give a stray line time to land.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(logLines().length, before, 'no event line logged');
});

test('the served page and the file on disk are identical', async () => {
  const res = await request('/services/');
  assert.equal(res.body.toString('utf8'), pageOnDisk());
});

// --- The page ----------------------------------------------------------------

test('no script tag and no em dash anywhere on the page', () => {
  const html = pageOnDisk();
  assert.ok(!html.includes('<script'), 'no script tag');
  assert.ok(!html.includes(EM_DASH), 'no em dash');
});

test('the booking links and the client quote; no placeholders left', () => {
  const html = pageOnDisk();
  assert.equal(count(html, 'href="/services/book"'), 3, 'all three Book a build call buttons (hero, after proof, closing) go through /services/book');
  assert.equal(count(html, 'BOOKING_URL'), 0, 'the booking link lives in the server env, not the page');
  for (const p of ['WHITEPAPER_URL', 'CLIENT_QUOTE', 'BOOKING_URL']) assert.equal(count(html, p), 0, p + ' is gone');
  assert.equal(count(html, 'CLIENT_QUOTE'), 0, 'the client quote is filled in');
  assert.ok(/<blockquote>[\s\S]*?A lot of people can vibe code, including me\.[\s\S]*?<\/blockquote>/.test(html), 'the quote sits in a blockquote');
  assert.ok(html.includes('<figcaption>Miguel Johns, Founder &amp; CEO, Milton</figcaption>'), 'the quote is attributed');
});

test('both Book a build call CTAs carry the exact wording', () => {
  const html = pageOnDisk();
  assert.equal(count(html, '>Book a build call</a>'), 3, 'the CTA wording appears in the hero, after proof and at the end');
});

test('head: title, favicon links, canonical, Open Graph and Twitter tags', () => {
  const html = pageOnDisk();
  assert.ok(html.includes('<title>AI software development services | TurkeyCode</title>'));
  assert.ok(html.includes('<link rel="icon" href="/favicon.ico" sizes="32x32">'));
  assert.ok(html.includes('<link rel="icon" href="/favicon.svg" type="image/svg+xml">'));
  assert.ok(html.includes('<link rel="apple-touch-icon" href="/apple-touch-icon.png">'));
  assert.ok(html.includes('<link rel="canonical" href="https://turkeycode.ai/services/">'));
  assert.ok(html.includes('property="og:url" content="https://turkeycode.ai/services/"'));
  assert.ok(html.includes('name="twitter:card"'));
  assert.ok(html.includes('<meta property="og:image" content="https://turkeycode.ai/services/og.png">'), 'Open Graph image');
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'), 'large Twitter card');
});

test('exactly one h1, and it is the headline', () => {
  const html = pageOnDisk();
  assert.equal(count(html, '<h1'), 1, 'one h1 open tag');
  assert.equal(count(html, '</h1>'), 1, 'one h1 close tag');
  assert.ok(html.includes('<h1>' + HEADLINE + '</h1>'), 'the h1 is the headline');
});

test('the top bar marks Services as the current page', () => {
  const html = pageOnDisk();
  assert.ok(html.includes('<a href="/services/" aria-current="page">Services</a>'));
  const markup = html.slice(html.indexOf('<body>'));
  assert.equal(count(markup, 'aria-current'), 1, 'aria-current appears once in the markup');
});

test('no unfilled placeholder ships', () => {
  assert.deepEqual(pageOnDisk().match(/\[(\$[A-Z]|[A-Z][A-Z ]*)\]/g) || [], []);
});

test('the sections appear in spec order', () => {
  const html = pageOnDisk();
  const marks = [
    HEADLINE,
    '<h2>How it works</h2>',
    '<h2>Three packages</h2>',
    '<h2>Pricing</h2>',
    '<h2>Proof</h2>',
    "<h2>Who's behind it</h2>",
    '<h2>Straight answers</h2>',
    '<h2>What you get at handover</h2>',
    '<h2>Ready when you are</h2>',
    '<footer>',
  ];
  let last = -1;
  for (const mark of marks) {
    const idx = html.indexOf(mark);
    assert.ok(idx !== -1, 'present: ' + mark);
    assert.ok(idx > last, 'in order: ' + mark);
    last = idx;
  }
});

test('the spec facts and links are on the page', () => {
  const html = pageOnDisk();
  assert.ok(html.includes('$100/hour'), 'the hourly rate');
  assert.ok(html.includes('<span class="per">of agent time</span>'), 'the rate is for agent time');
  assert.ok(html.includes('An accurate estimate before we start'), 'estimates up front');
  assert.ok(!html.includes('Prompt Championship'), 'no championship line');
  assert.ok(html.includes('a degree in computer science'), 'the degree');
  assert.ok(html.includes('The agents run around the clock, with no breaks'), 'agents run 24/7');
  assert.ok(html.includes('6 to 7 times'), 'the team multiple');
  assert.ok(html.includes('20 to 30 times'), 'the single developer multiple');
  assert.ok(html.includes('href="/play/"'), 'TurkeyMan link, counted through /play/');
  assert.ok(html.includes('href="/blog/writing-a-game-with-turkeycode/"'), 'blog series link');
  assert.ok(html.includes('href="https://github.com/TurkeyCode-ai/turkeycode"'), 'CLI repo link');
  assert.ok(html.includes('href="https://github.com/TurkeyCode-ai/sdd"'), 'SDD repo link');
  assert.ok(html.includes('Chad Cox. 44+ years programming'), 'the who section facts');
  assert.ok(html.includes('COBOL and older systems moved to a modern stack.'), 'the modernization stack');
  assert.ok(!html.includes('Kotlin'), 'no named target stack');
});

test('the footer carries the usual links and the built-with line', () => {
  const html = pageOnDisk();
  const footer = html.slice(html.indexOf('<footer>'));
  assert.ok(footer.includes('<a href="/services/">Professional services</a>'));
  assert.ok(footer.includes('<a href="/blog/">Blog</a>'));
  assert.ok(footer.includes('<a href="/sdd/">About SDD</a>'));
  assert.ok(footer.includes('This page was built with TurkeyCode.'));
  const write = html.indexOf('Prefer to write?');
  assert.ok(write !== -1, 'the prefer-to-write line exists');
  assert.ok(
    html.slice(write, html.indexOf('<footer>')).includes('href="/contact/"'),
    'and it links to /contact/'
  );
});

// --- Hygiene -----------------------------------------------------------------

test('no em dash in the files this phase touched', () => {
  for (const f of [
    path.join('site', 'services', 'index.html'),
    'server.js',
    path.join('test', 'services-page.test.js'),
  ]) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!text.includes(EM_DASH), 'U+2014 em dash found in ' + f);
  }
});

test('the brief\'s additions: subhead, conductor line, price comparison, offshore answer, MVP keywords', () => {
  const html = pageOnDisk();
  assert.ok(html.includes('<p class="sub">US-based senior engineering for less than offshore.*</p>'));
  assert.ok(html.includes('*Per feature shipped. At <a href="#proof">20 to 30 times a single developer\'s output</a>, it\'s not even close.'));
  assert.ok(html.includes('A senior engineer conducts the agents at every step'));
  for (const t of ['Roughly $40 to $90/hour', '$165 to $275/hour', '$100/hour of agent time</h3>']) assert.ok(html.includes(t), t);
  assert.ok(html.includes('Fast runs keep the total small. We build it, hand it over, and you run it.'));
  assert.ok(html.includes('How is this cheaper than offshore?'));
  assert.ok(html.includes('separate, dedicated hardware'));
  assert.match(html, /<meta name="description" content="[^"]*AI MVP development/);
  const proof = html.indexOf('<h2>Proof</h2>'), who = html.indexOf("Who's behind it");
  assert.ok(html.slice(proof, who).includes('href="/services/book"'), 'a booking button right after proof');
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');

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

function waitForLogCount(n, ms = 2000) {
  return new Promise((resolve) => {
    const deadline = Date.now() + ms;
    (function poll() {
      const lines = logLines();
      if (lines.length >= n || Date.now() > deadline) return resolve(lines);
      setTimeout(poll, 20);
    })();
  });
}

// Readiness is polled on /t.js, which never writes a log line, so no
// warm-up view line can race a test's log counting (see server.test.js).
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

test.before(async () => {
  port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-blog-test-'));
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


const POST = '/blog/writing-a-game-with-turkeycode/';
const IMAGES = ['plaza.jpg', 'opening.jpg', 'city-map.jpg', 'mad-platter.jpg'];

test('the blog index lists the first post, with no cookie and no log line', async () => {
  const before = logLines().length;
  const res = await request('/blog/');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /text\/html; charset=utf-8/);
  assert.equal(res.headers['set-cookie'], undefined);
  assert.equal(res.headers.vary, undefined);
  const html = res.body.toString('utf8');
  assert.ok(html.includes('<a href="' + POST + '">'), 'links to the post');
  assert.ok(!html.includes('/t.js'), 'no tracker');
  assert.ok(html.includes('<a href="/contact/">Get in touch</a>'), 'services link');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(logLines().length, before, 'no event log line');
});

test('the post is served with its words, images and services link, untracked', async () => {
  const before = logLines().length;
  const res = await request(POST);
  assert.equal(res.status, 200);
  assert.equal(res.headers['set-cookie'], undefined);
  const html = res.body.toString('utf8');
  assert.ok(html.includes("<h1>I'm writing a game with turkeycode</h1>"));
  assert.ok(html.includes('$58.04 for run 2 and $56.20 for run 3'));
  assert.ok(html.includes('<a href="/contact/">Get in touch</a>'));
  assert.ok(!html.includes('/t.js'), 'no tracker');
  assert.ok(!html.includes('—'), 'no em dashes');
  assert.ok(!html.includes('[Chad'), 'no placeholders left');
  for (const name of IMAGES) assert.ok(html.includes('src="' + POST + name + '"'), name);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(logLines().length, before, 'no event log line');
});

const SPEC_POST = '/blog/the-spec-is-the-product/';

test('the index lists Building TurkeyMan part 2, and part 1 links to it', async () => {
  const html = (await request('/blog/')).body.toString('utf8');
  assert.ok(html.includes('<a href="' + SPEC_POST + '">'), 'index links to part 2');
  assert.ok((await request(POST)).body.toString('utf8').includes('<a href="' + SPEC_POST + '">'), 'part 1 links to part 2');
});

test('Building TurkeyMan part 2 is served with its words and services link, untracked', async () => {
  const before = logLines().length;
  const res = await request(SPEC_POST);
  assert.equal(res.status, 200);
  assert.equal(res.headers['set-cookie'], undefined);
  const html = res.body.toString('utf8');
  assert.ok(html.includes('<h1>The spec is the product</h1>'));
  assert.ok(html.includes('attacks keep his facing unless a robot is within reach'));
  assert.ok(html.includes('<a href="/contact/">Get in touch</a>'));
  assert.ok(!html.includes('/t.js'), 'no tracker');
  assert.ok(!html.includes('—'), 'no em dashes');
  assert.ok(!html.includes('[Chad'), 'no placeholders left');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(logLines().length, before, 'no event log line');
});

const CHECK_POST = '/blog/checking-a-game-you-cant-watch/';

test('the index lists Building TurkeyMan part 3, and part 2 links to it', async () => {
  const html = (await request('/blog/')).body.toString('utf8');
  assert.ok(html.includes('<a href="' + CHECK_POST + '">'), 'index links to part 3');
  assert.ok((await request(SPEC_POST)).body.toString('utf8').includes('<a href="' + CHECK_POST + '">'), 'part 2 links to part 3');
});

test('Building TurkeyMan part 3 is served with its images and preview, untracked', async () => {
  const before = logLines().length;
  const res = await request(CHECK_POST);
  assert.equal(res.status, 200);
  assert.equal(res.headers['set-cookie'], undefined);
  const html = res.body.toString('utf8');
  assert.ok(html.includes("<h1>Checking a game you can't watch</h1>"));
  assert.ok(html.includes('<a href="/contact/">Get in touch</a>'));
  assert.ok(!html.includes('/t.js'), 'no tracker');
  assert.ok(!html.includes('\u2014'), 'no em dashes');
  for (const name of ['two-meat-views.jpg', 'mash-knocked.jpg', 'griddler-warning.jpg']) {
    assert.ok(html.includes('src="' + CHECK_POST + name + '"'), name);
    const img = await request(CHECK_POST + name);
    assert.equal(img.status, 200, name);
    assert.equal(img.headers['content-type'], 'image/jpeg', name);
  }
  assert.ok(html.includes('<meta property="og:image" content="https://turkeycode.ai' + CHECK_POST + 'og.png?v=2">'), 'og:image');
  const og = await request(CHECK_POST + 'og.png');
  assert.equal(og.status, 200);
  assert.equal(og.headers['content-type'], 'image/png');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(logLines().length, before, 'no event log line');
});

const PQC_POST = '/blog/auditing-for-quantum-computers/';

test('the index lists the post-quantum post too', async () => {
  const html = (await request('/blog/')).body.toString('utf8');
  assert.ok(html.includes('<a href="' + PQC_POST + '">'), 'links to the post-quantum post');
});

test('the post-quantum post is served with its references, untracked', async () => {
  const before = logLines().length;
  const res = await request(PQC_POST);
  assert.equal(res.status, 200);
  assert.equal(res.headers['set-cookie'], undefined);
  const html = res.body.toString('utf8');
  assert.ok(html.includes('<h1>A post-quantum security audit for your codebase</h1>'));
  assert.ok(html.includes('https://csrc.nist.gov/pubs/ir/8547/final'), 'cites NIST IR 8547');
  assert.ok(html.includes('<a href="/contact/">Get in touch</a>'));
  assert.ok(!html.includes('/t.js'), 'no tracker');
  assert.ok(!html.includes('—'), 'no em dashes');
  assert.ok(!html.includes('FIX-RESULTS'), 'no placeholders left');
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(logLines().length, before, 'no event log line');
});

test('the post-quantum post has a link preview image, served as a PNG', async () => {
  const html = (await request(PQC_POST)).body.toString('utf8');
  const og = 'https://turkeycode.ai' + PQC_POST + 'og.png?v=2';
  assert.ok(html.includes('<meta property="og:image" content="' + og + '">'), 'og:image');
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'), 'twitter card');
  assert.ok(html.includes('<meta name="twitter:image" content="' + og + '">'), 'twitter:image');
  const res = await request(PQC_POST + 'og.png?v=2');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.equal(res.body.subarray(1, 4).toString('latin1'), 'PNG');
  assert.equal(res.body.readUInt32BE(16), 1200, 'width');
  assert.equal(res.body.readUInt32BE(20), 630, 'height');
});

test('Building TurkeyMan part 2 has a link preview image, served as a PNG', async () => {
  const html = (await request(SPEC_POST)).body.toString('utf8');
  const og = 'https://turkeycode.ai' + SPEC_POST + 'og.png';
  assert.ok(html.includes('<meta property="og:image" content="' + og + '">'), 'og:image');
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'), 'twitter card');
  assert.ok(html.includes('<meta name="twitter:image" content="' + og + '">'), 'twitter:image');
  const res = await request(SPEC_POST + 'og.png');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'image/png');
  assert.equal(res.body.subarray(1, 4).toString('latin1'), 'PNG');
  assert.equal(res.body.readUInt32BE(16), 1200, 'width');
  assert.equal(res.body.readUInt32BE(20), 630, 'height');
});

test('each image is served as a JPEG', async () => {
  for (const name of IMAGES) {
    const res = await request(POST + name);
    assert.equal(res.status, 200, name);
    assert.equal(res.headers['content-type'], 'image/jpeg');
    assert.equal(res.body[0], 0xff);
    assert.equal(res.body[1], 0xd8);
  }
});

test('bare forms redirect to the trailing-slash forms', async () => {
  for (const [from, to] of [['/blog', '/blog/'], [POST.slice(0, -1), POST]]) {
    const res = await request(from);
    assert.equal(res.status, 301, from);
    assert.equal(res.headers.location, to);
  }
});

test('unknown blog paths are not found', async () => {
  for (const p of ['/blog/nope/', '/blog/constructor/', POST + 'index.html', POST + '../../server.js']) {
    const res = await request(p);
    assert.notEqual(res.status, 200, p);
  }
});

test('HEAD on the post sends headers and no body', async () => {
  const res = await request(POST, { method: 'HEAD' });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 0);
});

// --- Blog view log -------------------------------------------------------------

function blogLines() {
  const f = path.join(path.dirname(logFile), 'blog.log');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
}

async function blogLinesAfter(before, n = 1, ms = 2000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const lines = blogLines();
    if (lines.length >= before + n) return lines.slice(before);
    await new Promise((r) => setTimeout(r, 20));
  }
  return blogLines().slice(before);
}

test('a blog view by a person is logged with the post and a fixed source, nothing else', async () => {
  const cases = [
    [PQC_POST + '?src=li', {}, 'linkedin'],
    [PQC_POST, { Referer: 'https://t.co/abc123' }, 'x'],
    [PQC_POST, { Referer: 'https://www.google.com/search?q=secret+query' }, 'search'],
    [PQC_POST, { Referer: 'https://www.linkedin.com/feed/' }, 'linkedin'],
    [PQC_POST, { Referer: 'https://evil.example/<script>' }, 'other'],
    [PQC_POST + '?src=<script>', {}, 'direct'],
    ['/blog/', {}, 'direct'],
  ];
  for (const [p, headers, source] of cases) {
    const before = blogLines().length;
    await request(p, { headers });
    const [line] = await blogLinesAfter(before);
    const slug = p.startsWith('/blog/?') || p === '/blog/' ? 'index' : 'auditing-for-quantum-computers';
    assert.match(line, new RegExp('^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z ' + slug + ' ' + source + '$'), p + ' ' + JSON.stringify(headers));
  }
  const all = blogLines().join('\n');
  for (const leak of ['secret', 'evil', 'script', 'abc123', '127.0.0.1', 'Mozilla']) assert.ok(!all.includes(leak), 'no client text: ' + leak);
});

test('crawlers and HEAD requests are not counted as blog views, and the A/B log is untouched', async () => {
  const before = blogLines().length;
  const events = logLines().length;
  await request(PQC_POST, { headers: { 'User-Agent': 'Googlebot/2.1' } });
  await request(PQC_POST, { method: 'HEAD' });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(blogLines().length, before, 'no blog line');
  assert.equal(logLines().length, events, 'no event log line');
});

test('every shareable page has a large link-preview card that is served as a 1200x630 PNG', async () => {
  const pages = {
    'a/index.html': '/og.png', 'b/index.html': '/og.png', 'services/index.html': '/services/og.png',
    'blog/index.html': '/blog/og.png', 'blog/writing-a-game-with-turkeycode/index.html': '/blog/writing-a-game-with-turkeycode/og.png',
    'sdd/index.html': '/sdd/og.png', 'sdd/whitepaper/index.html': '/sdd/whitepaper/og.png',
    'how-it-was-tested/index.html': '/how-it-was-tested/og.png', 'contact/index.html': '/contact/og.png',
  };
  for (const [page, img] of Object.entries(pages)) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'site', page), 'utf8');
    for (const tag of ['og:title', 'og:description', 'og:url', 'twitter:title', 'twitter:description']) {
      assert.ok(html.includes(tag + '" content="'), page + ' has ' + tag);
    }
    assert.ok(html.includes('rel="canonical"'), page + ' has a canonical link');
    assert.ok(html.includes('<meta property="og:image" content="https://turkeycode.ai' + img + '">'), page + ' og:image');
    assert.ok(html.includes('<meta name="twitter:image" content="https://turkeycode.ai' + img + '">'), page + ' twitter:image');
    assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image">'), page + ' large card');
    const res = await request(img);
    assert.equal(res.status, 200, img + ' served');
    assert.equal(res.headers['content-type'], 'image/png', img + ' type');
    assert.equal(res.body.readUInt32BE(16), 1200, img + ' width');
    assert.equal(res.body.readUInt32BE(20), 630, img + ' height');
  }
});

const SERIES = [
  'writing-a-game-with-turkeycode', 'the-spec-is-the-product', 'checking-a-game-you-cant-watch',
  'brine-was-too-easy', 'when-the-build-tool-hits-its-own-limits', 'what-it-cost',
  'cutscenes-video-or-code', 'touch-controls', 'the-endgame', 'four-heroes-one-screen',
];

test('Building TurkeyMan parts 4 to 10: listed, served untracked, with a card and working images', async () => {
  const index = (await request('/blog/')).body.toString('utf8');
  for (const [i, slug] of SERIES.entries()) {
    if (i < 3) continue;
    assert.ok(index.includes('<a href="/blog/' + slug + '/">'), 'index lists ' + slug);
    assert.ok(index.includes('Building TurkeyMan · Part ' + (i + 1) + ' ·'), 'index labels part ' + (i + 1));
    const res = await request('/blog/' + slug + '/');
    assert.equal(res.status, 200, slug);
    assert.equal(res.headers['set-cookie'], undefined, slug + ' sets no cookie');
    const html = res.body.toString('utf8');
    assert.ok(!html.includes('/t.js'), slug + ' has no tracker');
    assert.ok(html.includes('Building TurkeyMan · Part ' + (i + 1)), slug + ' tag');
    assert.ok(html.includes('<link rel="canonical" href="https://turkeycode.ai/blog/' + slug + '/">'), slug + ' canonical');
    assert.ok(html.includes('<meta property="og:image" content="https://turkeycode.ai/blog/' + slug + '/og.png">'), slug + ' og:image');
    assert.ok(!html.includes('—'), slug + ' has no em dash');
    const card = await request('/blog/' + slug + '/og.png');
    assert.equal(card.status, 200, slug + ' card');
    assert.equal(card.body.readUInt32BE(16), 1200);
    assert.equal(card.body.readUInt32BE(20), 630);
    for (const m of html.matchAll(/<img src="(\/blog\/[^"]+\.jpg)"/g)) {
      const img = await request(m[1]);
      assert.equal(img.status, 200, m[1]);
      assert.equal(img.headers['content-type'], 'image/jpeg', m[1]);
    }
  }
});

test('each part links to the next one, in order', () => {
  for (let i = 0; i < SERIES.length - 1; i++) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'site', 'blog', SERIES[i], 'index.html'), 'utf8');
    assert.ok(html.includes('Next post: <a href="/blog/' + SERIES[i + 1] + '/">'), SERIES[i] + ' links to ' + SERIES[i + 1]);
  }
});

test('no blog post still carries a question for Chad', () => {
  for (const slug of SERIES) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'site', 'blog', slug, 'index.html'), 'utf8');
    assert.ok(!html.includes('[Chad:'), slug + ' still has a [Chad: ...] marker to answer before it can ship');
  }
});

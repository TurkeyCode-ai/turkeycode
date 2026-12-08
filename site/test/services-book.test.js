'use strict';

// Counting the services page: a /services/ view by a person logs the slug
// 'services' with its source to the blog view log, and /services/book logs
// 'book' and redirects to $BOOKING_URL (an https URL) or else to /contact/.
// Nothing about the visitor is written, and the A/B event log is untouched.

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.join(__dirname, '..');
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const BOOKING = 'https://book.example.com/chad/build-call';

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

async function startServer(bookingUrl) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-services-book-test-'));
  const env = { ...process.env, PORT: String(port), LOG_FILE: path.join(dir, 'events.log') };
  delete env.BOOKING_URL;
  delete env.BLOG_LOG_FILE;
  if (bookingUrl !== undefined) env.BOOKING_URL = bookingUrl;
  const proc = spawn(process.execPath, [path.join(ROOT, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const s = { port, proc, events: path.join(dir, 'events.log'), blog: path.join(dir, 'blog.log') };
  const deadline = Date.now() + 5000;
  for (;;) {
    try { await request(s, '/t.js'); return s; } catch (err) {
      if (Date.now() > deadline) throw new Error('server did not start');
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

function request(s, reqPath, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: s.port, path: reqPath, method, headers: { 'User-Agent': BROWSER_UA, ...headers } },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function lines(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
}

async function linesAfter(file, before, n = 1, ms = 2000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const all = lines(file);
    if (all.length >= before + n) return all.slice(before);
    await new Promise((r) => setTimeout(r, 20));
  }
  return lines(file).slice(before);
}

const LINE = (slug, source) => new RegExp('^\\d{4}-\\d\\d-\\d\\dT[\\d:.]+Z ' + slug + ' ' + source + '$');

let withUrl;
let withoutUrl;
let plainHttp;

test.before(async () => {
  [withUrl, withoutUrl, plainHttp] = await Promise.all([
    startServer(BOOKING),
    startServer(undefined),
    startServer('http://book.example.com/insecure'),
  ]);
});

test.after(() => {
  for (const s of [withUrl, withoutUrl, plainHttp]) if (s) s.proc.kill('SIGTERM');
});

test('a /services/ view by a person is logged as services with its source, and nothing else', async () => {
  const cases = [
    ['/services/?src=li', {}, 'linkedin'],
    ['/services/', { Referer: 'https://turkeycode.ai/' }, 'site'],
    ['/services/', { Referer: 'https://www.google.com/search?q=secret' }, 'search'],
    ['/services/', {}, 'direct'],
  ];
  const events = lines(withUrl.events).length;
  for (const [p, headers, source] of cases) {
    const before = lines(withUrl.blog).length;
    const res = await request(withUrl, p, { headers });
    assert.equal(res.status, 200, p);
    const [line] = await linesAfter(withUrl.blog, before);
    assert.match(line, LINE('services', source), p);
  }
  const all = lines(withUrl.blog).join('\n');
  for (const leak of ['secret', '127.0.0.1', 'Mozilla', 'google']) assert.ok(!all.includes(leak), 'no client text: ' + leak);
  assert.equal(lines(withUrl.events).length, events, 'the A/B event log is untouched');
});

test('/services/book logs a book click and redirects to BOOKING_URL', async () => {
  const before = lines(withUrl.blog).length;
  const res = await request(withUrl, '/services/book', { headers: { Referer: 'https://turkeycode.ai/services/' } });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, BOOKING);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers['set-cookie'], undefined);
  const [line] = await linesAfter(withUrl.blog, before);
  assert.match(line, LINE('book', 'site'));
});

test('with no BOOKING_URL, or one that is not https, the button falls back to the contact form', async () => {
  for (const s of [withoutUrl, plainHttp]) {
    const before = lines(s.blog).length;
    const res = await request(s, '/services/book');
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/contact/');
    const [line] = await linesAfter(s.blog, before);
    assert.match(line, LINE('book', 'direct'), 'the click is still counted');
  }
});

test('crawlers and HEAD requests are not counted, but still redirected', async () => {
  const before = lines(withUrl.blog).length;
  await request(withUrl, '/services/', { headers: { 'User-Agent': 'Googlebot/2.1' } });
  await request(withUrl, '/services/', { method: 'HEAD' });
  const bot = await request(withUrl, '/services/book', { headers: { 'User-Agent': 'Googlebot/2.1' } });
  const head = await request(withUrl, '/services/book', { method: 'HEAD' });
  assert.equal(bot.headers.location, BOOKING);
  assert.equal(head.headers.location, BOOKING);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(lines(withUrl.blog).length, before, 'no line');
});

test('blog-stats.sh reports services views, book clicks and the rate', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-services-stats-'));
  const file = path.join(dir, 'blog.log');
  const t = '2026-12-08T10:00:00.000Z';
  const rows = [
    ...Array(8).fill('services linkedin'),
    ...Array(2).fill('services direct'),
    'book site',
    'book site',
    'index direct',
  ];
  fs.writeFileSync(file, rows.map((r) => t + ' ' + r + '\n').join(''));
  const out = execFileSync('sh', [path.join(ROOT, 'blog-stats.sh'), file], { encoding: 'utf8' });
  assert.match(out, /views=10 {2}book clicks=2 {2}rate=20\.0%/);
  const empty = path.join(dir, 'none.log');
  fs.writeFileSync(empty, t + ' index direct\n');
  assert.match(execFileSync('sh', [path.join(ROOT, 'blog-stats.sh'), empty], { encoding: 'utf8' }), /views=0 {2}book clicks=0 {2}rate=n\/a/);
});

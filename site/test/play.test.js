'use strict';

// /play counts Play TurkeyMan clicks; /play/event logs the game's anonymous milestones.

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

async function startServer() {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-play-test-'));
  const env = { ...process.env, PORT: String(port), LOG_FILE: path.join(dir, 'events.log') };
  delete env.BOOKING_URL;
  delete env.BLOG_LOG_FILE;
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

async function settle() { await new Promise((r) => setTimeout(r, 150)); }

test('/play counts a click and forwards to the game; crawlers and HEAD are not counted', async (t) => {
  const s = await startServer();
  t.after(() => s.proc.kill());
  const res = await request(s, '/play/', { headers: { Referer: 'https://turkeycode.ai/blog/the-endgame/' } });
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, 'https://turkeyman.turkeycode.ai/');
  assert.equal(res.headers['set-cookie'], undefined, 'no cookie');
  const got = await linesAfter(s.blog, 0, 1);
  assert.equal(got.length, 1);
  assert.match(got[0], /^\d{4}-\d\d-\d\dT[^ ]+ play site$/, 'post slug play, source site, nothing else');
  assert.equal((await request(s, '/play')).status, 302, 'bare /play forwards too');
  await request(s, '/play/', { headers: { 'User-Agent': 'Googlebot/2.1' } });
  await request(s, '/play/', { method: 'HEAD' });
  await settle();
  assert.equal(lines(s.blog).length, 2, 'only the two GETs by a person are counted');
  assert.equal(lines(s.events).length, 0, 'the A/B log is untouched');
});

test('/play/event logs only allowed milestone names, with CORS for the game and no visitor data', async (t) => {
  const s = await startServer();
  t.after(() => s.proc.kill());
  const pre = await request(s, '/play/event?e=start', { method: 'OPTIONS', headers: { Origin: 'https://turkeyman.turkeycode.ai' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers['access-control-allow-origin'], 'https://turkeyman.turkeycode.ai');
  for (const e of ['load', 'start', 'clear-plaza', 'clear-highroofs', 'ending']) {
    const r = await request(s, '/play/event?e=' + e, { method: 'POST', headers: { 'Content-Type': 'text/plain' } });
    assert.equal(r.status, 204, e);
    assert.equal(r.headers['access-control-allow-origin'], 'https://turkeyman.turkeycode.ai');
    assert.equal(r.headers['set-cookie'], undefined);
  }
  for (const bad of ['', 'Start', 'clear-', 'clear-PLAZA', 'clear-a', 'clear-x%20y', 'drop%20table', 'ending2', 'clear-abcdefghijklmnopq']) {
    const r = await request(s, '/play/event?e=' + bad, { method: 'POST' });
    assert.equal(r.status, 204, 'bad names get the same empty answer: ' + bad);
  }
  assert.equal((await request(s, '/play/event?e=start')).status, 405, 'GET is refused');
  await request(s, '/play/event?e=start', { method: 'POST', headers: { 'User-Agent': 'curl-bot crawler' } });
  await settle();
  const got = lines(s.blog);
  assert.deepEqual(got.map((l) => l.split(' ').slice(1).join(' ')),
    ['game-load game', 'game-start game', 'game-clear-plaza game', 'game-clear-highroofs game', 'game-ending game']);
  for (const l of got) assert.equal(l.split(' ').length, 3, 'three fields only');
});

test('blog-stats.sh reports play clicks and game milestones apart from the posts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-play-stats-'));
  const f = path.join(dir, 'blog.log');
  fs.writeFileSync(f, [
    '2026-12-08T10:00:00.000Z the-endgame direct',
    '2026-12-08T10:01:00.000Z play site',
    '2026-12-08T10:02:00.000Z game-load game',
    '2026-12-08T10:02:05.000Z game-start game',
    '2026-12-08T10:03:00.000Z game-load game',
    '2026-12-08T10:09:00.000Z game-clear-plaza game',
  ].join('\n') + '\n');
  const out = execFileSync('sh', [path.join(ROOT, 'blog-stats.sh'), f], { encoding: 'utf8' });
  const posts = out.slice(0, out.indexOf('Views per post and source'));
  assert.ok(!posts.includes('game-'), 'game milestones are not listed as posts');
  assert.match(out, /play clicks=1/);
  assert.match(out, /\s2\s+load\n/);
  assert.match(out, /\s1\s+start\n/);
  assert.match(out, /\s1\s+clear-plaza\n/);
});

test('every Play TurkeyMan link on the site goes through /play/', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') ? [path.join(d, e.name)] : []);
  let count = 0;
  for (const f of walk(path.join(ROOT, 'site'))) {
    const html = fs.readFileSync(f, 'utf8');
    assert.ok(!html.includes('href="https://turkeyman.turkeycode.ai'), path.relative(ROOT, f) + ' links straight to the game');
    count += (html.match(/href="\/play\/"/g) || []).length;
  }
  assert.ok(count >= 15, 'the play links are there: ' + count);
});

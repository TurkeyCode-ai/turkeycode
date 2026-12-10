# turkeycode.ai landing site (A/B split)

A zero-dependency Node.js server that serves two variants of the turkeycode.ai
landing page, splits first-time visitors 50/50 with a single cookie, and counts
views, Copy-button clicks, outbound link follows and services link follows (a
link to `/services/` or `/contact/`) in a plain text log. No analytics service, no database, no client storage.

## Routes

| Route | What it serves |
| --- | --- |
| `/` | Page A or page B, picked once per visitor via the `tc_ab` cookie |
| `/a/` | Page A directly (no cookie read or set) |
| `/b/` | Page B directly (no cookie read or set) |
| `/t.js` | The tracker script |
| `POST /e` | The event endpoint (copy, outbound and services beacons) |
| `/how-it-was-tested/` | The testing write-up, served to everyone the same; visits are not counted (no cookie, no event log line) |
| `/contact/` | The contact form, served to everyone the same (no cookie set, no view counted) |
| `POST /contact` | The form handler: validate, save, try to email, redirect to the thanks page |
| `/contact/thanks/` | The confirmation page |
| `/services/` | The professional services page, served to everyone the same (no cookie, no tracker, no event log line); the bare form `/services` redirects 301 to it |
| `/sdd/` | The Simulation Driven Development page, served to everyone the same |
| `/sdd/whitepaper/` | The SDD white paper |
| `/sdd/turkeyman.mp4` | The Turkeyman video (video/mp4, HTTP Range supported) |
| `/sdd/turkeyman-poster.jpg` | The video's poster image |
| `/blog/` | The blog index, served to everyone the same |
| `/blog/writing-a-game-with-turkeycode/` | Building TurkeyMan, part 1, and its four images (`plaza.jpg`, `opening.jpg`, `city-map.jpg`, `mad-platter.jpg`) |
| `/blog/the-spec-is-the-product/` | Building TurkeyMan, part 2 (no images) |
| `/blog/checking-a-game-you-cant-watch/` | Building TurkeyMan, part 3, its three images (`two-meat-views.jpg`, `mash-knocked.jpg`, `griddler-warning.jpg`) and link preview image |
| `/blog/auditing-for-quantum-computers/` | A post-quantum security audit for your codebase (link preview image) |

Video and poster assets are served under `/a/`, `/b/` and at the root, with
HTTP Range support.

### The SDD pages

`/sdd/`, `/sdd/whitepaper/`, `/sdd/turkeyman.mp4` and
`/sdd/turkeyman-poster.jpg` are outside the split test and are not counted:
serving them never sets or reads the `tc_ab` cookie, carries no tracker and
writes nothing to the event log, so `stats.sh` output does not change however
often they are visited. The bare forms `/sdd` and `/sdd/whitepaper` redirect
301 to the trailing-slash forms.

### The blog

`/blog/` and each post are outside the split test exactly as the SDD pages
are: no `tc_ab` cookie, no tracker and no event log line. The bare forms
redirect 301 to the trailing-slash forms. A post lives in
`site/blog/<slug>/` as `index.html` plus its images; to add one, put its
page in `BLOG_POSTS` and its images in the asset loop in `server.js`, list it
on `site/blog/index.html`, and cover it in `test/blog.test.js`. Every post
ends with the services block linking to `/contact/`.
Pages A and B carry one 'Blog' footer link to `/blog/`, between
'Professional services' and 'About SDD'; following it sends no event.

## Build and run with Docker

```sh
docker build -t turkeycode-site .

# Default port 3000, log persisted to a host directory:
docker run -d --name turkeycode-site \
  -p 3000:3000 \
  -v "$PWD/data":/data \
  turkeycode-site

# Custom port via -e PORT:
docker run -d --name turkeycode-site \
  -e PORT=8080 \
  -p 8080:8080 \
  -v "$PWD/data":/data \
  turkeycode-site
```

The container runs as the non-root `node` user and exits promptly on
`docker stop` (the server handles SIGTERM). `/data` is declared as a volume;
mount a host directory or a named volume there so the event log survives
container restarts:

```sh
docker volume create tcdata
docker run -d --name turkeycode-site -p 3000:3000 -v tcdata:/data turkeycode-site
```

A named volume picks up the right ownership automatically. If you bind mount
a host directory instead, it must be writable by uid 1000 (the `node` user),
for example `chown 1000 data` or `chmod 777 data`; otherwise events are
silently dropped (serving never fails because of logging).

Without Docker: `PORT=3000 LOG_FILE=./events.log node server.js`.

## Blog view log

Each blog page view by a person (not a crawler, not a HEAD request) appends one
line to `$BLOG_LOG_FILE` (default: `blog.log` next to `$LOG_FILE`):

```
<ISO-8601 UTC timestamp> <post slug|index> <linkedin|x|search|hn|reddit|github|email|site|other|direct>
```

The source comes from `?src=` on links we post (`li`, `x`, `hn`, `gh`, `rd`,
`email`), else from the Referer's host, matched against a fixed list. Every
field is one of our own values: no IP, user agent, cookie, URL or query text is
written. The blog pages still set no cookie and run no script.

The services page logs to the same file: a `/services/` view is the slug
`services`, and a "Book a build call" click is the slug `book`. Both buttons
link to `/services/book`, which logs the click and redirects (302) to
`$BOOKING_URL` when that is an https URL, else to `/contact/`. Set
`BOOKING_URL` in the deploy env file; no page change is needed to change it.
Report:

```
sh blog-stats.sh [--daily] [logfile]
docker exec turkeycode-ai-app-1 sh /app/blog-stats.sh
```

## Event log

Events are appended to `$LOG_FILE` (default `/data/events.log`), one line per
event, built only from server-side whitelisted values:

```
<ISO-8601 UTC timestamp> <a|b> <view|seen|copy|outbound|services> <split|direct|bot> <first|repeat>
```

For example:

```
2026-11-21T20:50:22.609Z a view split first
2026-11-21T20:50:22.620Z a seen split first
2026-11-21T20:50:22.634Z b copy direct repeat
2026-11-21T20:50:22.667Z a outbound split repeat
2026-11-21T20:50:22.702Z b view bot repeat
```

- `view` is logged by the server whenever an HTML page is served.
- `seen` is sent by the tracker once per page load, when the page is visible
  in a browser, and only on pages served at `/`. It is what makes a visitor
  count: a client that is served a page and never runs the script (most
  crawlers) logs a `view` and nothing else.
- `copy` is sent by the tracker when any Copy button is pressed
  (`#copy` on page A, the `data-copy` buttons on page B).
- `outbound` is sent by the tracker when a counted outbound link is followed
  (left or middle click).
- `services` is sent by the tracker when a same-origin link to `/services`,
  `/services/`, `/contact` or `/contact/` is followed (left or middle click)
  on page A or page B: the Services link in A's top bar nav or at the top
  right of B's hero, the 'Get in touch' link in the services block or the
  'Professional services' footer link. No other path matches.

The fourth field records how the page was reached: `split` for a page served
at `/` (the A/B split), `direct` for a page served at `/a/` or `/b/`, and
`bot` for a view by a known crawler (see below). The server decides it at
serve time and injects it as a `data-via` attribute on the tracker script
tag, so a visitor cannot get it wrong; the tracker echoes it back with `copy`
and `outbound` events. `POST /e` accepts only the literals `split` and
`direct` for `via`; a request with any other value is rejected, and a request
with no `via` at all (a tracker from before the marker existed) is counted as
`split`. Legacy three-field lines (written before the fourth field existed)
and legacy four-field lines (written before the fifth field existed) carry no
`first|repeat` field, so `stats.sh` leaves them out of the visitor figures
and reports their views on one labelled line (see Stats below).

The fifth field records whether the line is that visitor's first: a `view` at
`/` is `first` at the moment of assignment (no valid cookie yet), and a
`copy` or `outbound` event is `first` only when it is the first action of any
kind by that visitor. A `seen` event is `first` the first time that visitor's
browser reports that the page script ran. The single `tc_ab` cookie carries
the state: `a` or `b` means assigned and the page script not yet seen to run,
`a0` or `b0` means the script ran and no event is logged yet, `a1` or `b1`
means the first event has been logged (the server advances the cookie on the
response that logs it). A first `copy` or `outbound` from a visitor still on
`a` or `b` proves the script ran, so the server logs a `seen split first`
line ahead of it. Any other cookie value is treated as no cookie at all.
Direct and bot lines are always `repeat`, and a `seen` sent from a direct
page is accepted and not logged.

`services` is the one exception to the cookie advance: its `first|repeat` is
judged from the cookie exactly as for `copy` and `outbound` (a split event
with cookie `a`, `b`, `a0` or `b0` logs `first`, everything else logs `repeat`), but the
response never sets or advances `tc_ab`. Following a contact link must not
use up the visitor's first action, so a later `copy` or `outbound` is still
logged as that visitor's first. A `services` event also never counts as the
visitor having acted in `stats.sh`.

### The services page and the services links

`/services/` is the professional services page. It is served to everyone the
same, outside the split test and untracked: no `tc_ab` cookie is read or set,
the page carries no tracker, and serving it writes no event log line, so
`stats.sh` output does not change however often it is visited. The bare form
`/services` redirects 301 to `/services/`.

Pages A and B carry the same block directly above the footer: the heading
'Want it built for you?', the sentence 'TurkeyCode's maker takes on client
builds.' and a 'Get in touch' link to `/contact/`. Page A's top bar nav
carries a Services link to `/services/`; page B has no top bar, so it carries
one small Services text link at the top right of its hero instead, styled
like A's nav links. The 'Professional services' footer links on page A,
page B, the write-up, the blog index, every blog post and the SDD page point
at `/services/`. Following any of these links on page A or page B sends the
`services` event; the other pages stay tracker-free and cookie-free, so their
links send nothing.

### Crawlers

Requests whose `User-Agent` is missing, empty, or contains a known crawler
token (`Googlebot`, `bingbot`, `curl`, `Wget`, and friends, plus anything
containing `bot`, `crawler` or `spider`, all case-insensitive) are still
served a page (A or B at random at `/`) but never get a cookie, and their
views are logged with reach `bot`, keeping them out of the A/B comparison.
The list lives in one place in `server.js` (`CRAWLER_TOKENS`). The
`User-Agent` value itself is never logged or printed.

### What counts as outbound

Only these targets are counted:

- `https://github.com/TurkeyCode-ai/turkeycode`, including sub-paths and
  fragments such as `#readme`, `#quick-start` and `/issues`.
- `https://www.npmjs.com/package/turkeycode`.

The org page `https://github.com/TurkeyCode-ai` and `https://turkeycode.ai`
are deliberately NOT counted. The source material was ambiguous about whether
the bare org link should count as a GitHub outbound click; we resolved it by
counting only the repository itself (and its sub-paths), since the measurement
goal is interest in the product, not the org profile.

## Stats

`stats.sh` is POSIX sh + awk and runs on macOS and in the Alpine container.
It has two forms:

```sh
# Per page visitors, actions and reference counts:
sh stats.sh [logfile]

# One row per UTC day, plus a totals row:
sh stats.sh --daily [logfile]

# Inside the running container:
docker exec turkeycode-site sh /app/stats.sh
docker exec turkeycode-site sh /app/stats.sh --daily
```

The log path is the first non-flag argument (in either position), else
`$LOG_FILE`, else `/data/events.log`. A missing or empty log prints zeros;
malformed lines are ignored.

The comparison is computed from five-field `split` lines only, so only
visitors who were randomly assigned a page at `/` are compared. Per page:

- visitors: the number of `seen split first` lines, which is the number of
  people assigned to that page whose browser ran the page script.
- acted: the number of `first` split `copy` or `outbound` lines, which is
  the number of those visitors whose first action has been logged. First
  actions logged before the first `seen` line in the log predate this check
  and are reported on one labelled line instead.
- conversion: acted / visitors as a percentage with one decimal (0.0% when
  there are no visitors).

Under that, per page, the total split `copy` and `outbound` event counts are
printed for reference; a visitor who copies three times appears three times
there but only once in acted. One line per page then reports pages served
(`view split first` lines, whether or not a browser ran the script), so the
gap between pages served and visitors shows how many clients never ran it.
Then one line per page reports `direct` views
(pages opened at `/a/` or `/b/`) and one line per page reports `bot` views,
each labelled as not part of the comparison. Legacy three- and four-field
lines, written before visitor counting began, are left out of all of the
figures above; their views are reported on one labelled line.

After all of that the plain report appends lines labelled as not part of the
conversion rate: `services` link clicks per page, counted from split lines
only (a `services direct` line is not counted anywhere), and enquiries per
page, where page `-` means the submission arrived with no split cookie.
These lines never move the visitor, acted, conversion, copies or outbound
figures, and `--daily` ignores `services` and `enquiry` lines entirely:

```
Visitors per page (split, browser ran the page script); acted = first copy or outbound; conversion = acted / visitors
page a:  visitors=      2  acted=      1  conversion=  50.0%
page b:  visitors=      2  acted=      1  conversion=  50.0%
page a:  copies=        2  outbound=   0  (split event totals, for reference)
page b:  copies=        0  outbound=   1  (split event totals, for reference)
page a:  pages served=  3  (first split views, script run or not; not part of the comparison)
page b:  pages served=  2  (first split views, script run or not; not part of the comparison)
first actions before the script check began: 0  (not part of the comparison)
page a:  direct views=  0  (not part of the comparison)
page b:  direct views=  1  (not part of the comparison)
page a:  bot views=     1  (not part of the comparison)
page b:  bot views=     1  (not part of the comparison)
views logged before visitor counting began: 3
page a:  services clicks=   1  (split lines, not part of the conversion rate)
page b:  services clicks=   0  (split lines, not part of the conversion rate)
page a:  enquiries=      1  (not part of the conversion rate)
page b:  enquiries=      0  (not part of the conversion rate)
page -:  enquiries=      1  (no split cookie, not part of the conversion rate)
```

`--daily` prints one row per UTC calendar day (taken from the timestamp date)
that has a counted visitor or action, oldest first, with visitors, acted and conversion
for each page, and a final `total` row that matches the plain report:

```
Split visitors per UTC day (browser ran the page script); acted = first copy or outbound; the total row matches plain stats.sh
day           a visitors  a acted  a conv  b visitors  b acted  b conv
2026-11-20             1        1  100.0%           1        0    0.0%
2026-11-21             1        0    0.0%           1        1  100.0%
total                  2        1   50.0%           2        1   50.0%
```

### What the counting cannot do

The counting rests on one cookie, on the User-Agent header and on the page
script running, so three things must be said plainly: a visitor who blocks
cookies or scripts is never counted as a visitor (their pages show only under
pages served), a crawler that runs scripts in a real browser engine and keeps
cookies is counted as a visitor, and the script check says only that a
browser ran the page, not that a person read it.

## Contact page

`/contact/` is a server-rendered form that works with JavaScript off. A valid
submission is saved, an email send is attempted, and the visitor is redirected
to `/contact/thanks/`. An invalid submission re-renders the form with the
entries kept and a plain message beside each offending field. The contact
pages never set a cookie and never log a view.

### Email via SendGrid

An email is sent only when all three of these are set and non-empty:

- `SENDGRID_API_KEY`: a SendGrid API key with mail send permission.
- `CONTACT_TO`: the address enquiries are delivered to.
- `CONTACT_FROM`: a sender address verified in SendGrid.

If any of the three is missing, nothing is sent and submissions are still
saved (with `emailSent: false`). The values are read only from the
environment at send time; they are never written to disk, baked into the
image, or logged. When a send fails, the visitor is still thanked, the saved
line records `emailSent: false`, and the server prints exactly one line like
`contact: email failed, status 500` with no key, address or submission text.

`SENDGRID_API_URL` (default `https://api.sendgrid.com/v3/mail/send`) exists
for local testing against a stand-in, so nothing ever has to touch the real
SendGrid. For example:

```sh
# A stand-in that accepts everything:
node -e 'require("http").createServer((q,s)=>{s.writeHead(202);s.end()}).listen(8125)' &

SENDGRID_API_URL=http://127.0.0.1:8125/v3/mail/send \
SENDGRID_API_KEY=test CONTACT_TO=to@example.com CONTACT_FROM=from@example.com \
PORT=3000 LOG_FILE=./events.log CONTACT_FILE=./contact.jsonl node server.js
```

### Where enquiries are stored

Each valid submission is appended to `$CONTACT_FILE` (default
`/data/contact.jsonl`, beside the event log in the mounted `/data` volume) as
one JSON object per line with the fields `time`, `name`, `email`, `company`,
`description`, `timeline` and `emailSent`. The file is created with mode
`0600` (owner read/write only) and is tightened back to `0600` on every
append if something created it wider.

### Reading enquiries

`contact.sh` prints the saved enquiries oldest first / newest last, one
readable block per enquiry. The file is the first argument, else
`$CONTACT_FILE`, else `/data/contact.jsonl`. A missing or empty file prints a
clear "no enquiries" line and malformed lines are skipped.

```sh
# Locally:
sh contact.sh ./contact.jsonl

# Inside the running container:
docker exec turkeycode-site sh /app/contact.sh
```

### Abuse protection

- A visually hidden honeypot field people never see: if it is filled, the
  request is answered like a success and nothing is saved, emailed or logged.
- A second hidden field (`details`), and a check for the sender's name repeated
  in Timeline, catch bots that skip the first. The sender is thanked and the
  message is saved with `"spam": true`, but it is not emailed or counted.
- In-memory rate limits over a sliding 10 minute window: at most 3 accepted
  submissions per remote address and at most 20 overall. Over the limit the
  visitor gets a 429 page asking them to try again later and nothing is
  saved. Only valid, non-honeypot submissions count toward the limits, so a
  visitor fixing form errors is never locked out by their own retries. The
  address map lives only in server memory, is pruned as entries expire, and
  is never written to disk or logged. `X-Forwarded-For` is not trusted.
- Bodies over 20 KB are refused with 413 and nothing is saved.

### The enquiry event line

Each saved enquiry appends one line to the event log, for counting only:

```
<ISO-8601 UTC timestamp> <a|b|-> enquiry - -
```

The second field is the page from the visitor's `tc_ab` cookie (`a`/`a1` give
`a`, `b`/`b1` give `b`) or `-` when there is none; the last two fields are
fixed literals so the line keeps five space-separated fields. Nothing from
the form ever reaches the event log. Enquiry lines never touch the visitor,
acted, conversion, copies or outbound figures and are ignored by
`stats.sh --daily`; the plain report counts them only on the per-page
enquiries lines, labelled as not part of the conversion rate (see Stats).

## How page A is instrumented

`site/a/index.html` is the original site (a copy that is no longer kept in this repository)
plus exactly the services block, its CSS and the 'Professional services'
footer link; it must carry no tracker wiring of its own, so the tracker is
injected at serve time only: the server inserts one tag,
`<script src="/t.js" data-page="a" data-via="split|direct"></script>`, just
before `</body>` when it serves `/` (variant A) and `/a/`. The file on disk
is never modified. Page B includes `<script src="/t.js"></script>` in its own
file and carries a `data-page="b"` marker on `<body>`; the server rewrites
that one script tag at serve time to add the same `data-via` attribute. All
four variants (split and direct, for A and B) are prebuilt buffers created at
startup; no request does any string work.

The tracker uses `navigator.sendBeacon` with a `fetch(..., {keepalive: true})`
fallback. It never awaits the send, swallows all errors, and never prevents
the default action, so copying and navigation work even when `/e` is blocked
or failing. It sets no cookies and uses no storage APIs.

## A note on "up to 3 QA attempts per phase"

Page B says each phase gets up to 3 QA attempts. The TurkeyCode source
contains a conflicting constant, `MAX_QA_ATTEMPTS = 5`, but it is only used by
a code path the default run never takes; the default phase loop calls the fast
QA runner, which caps at 3 attempts. The page states 3 because that is what
actually happens on the default run path.

## Tests

```sh
npm test
```

Runs the `node --test` suite (built-in runner and assertions, zero
dependencies). The tests start the server on a random free port with a
temporary log file and cover the A/B split flows, the copy and outbound event
flows, crawler detection and first/repeat marking, input validation on `/e`
(bad values, oversized bodies, newline injection), byte-identity of page A,
and `stats.sh` output in both forms against fixture logs (`test/stats.test.js`).

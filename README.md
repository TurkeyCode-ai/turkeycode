# 🦃 TurkeyCode

**Describe it. Build it. Deploy it.**

One prompt → fully researched, planned, built, and QA'd application. No babysitting, no copy-paste, no "it works on my machine."

TurkeyCode is an open-source build orchestrator that turns a plain English description into a production-ready app — complete with automated QA, code review, and bug fixes.

```bash
npx turkeycode run "Build a job board with employer dashboards, \
  applicant tracking, and Stripe payments"
```

It agrees the scope with you first: it restates what it thinks you want and you correct it until it is right. Skip that with `--spec`. Then it builds heads-down. Go make coffee; come back to a working app.

---

## How It Works

TurkeyCode doesn't write code. It **orchestrates** a coding agent — Claude Code by default; Codex CLI, Gemini CLI, OpenCode, or your own via `--agent` — through a deterministic pipeline: research, plan, build, test, fix, review, with hard gates between every step. No AI decides what happens next. The orchestrator does.

```
You: "Build me a recipe sharing app"
    │
    ├── 🎯 Scope       → converge on what to build (interactive; skippable)
    ├── 🔍 Research    → tech stack, architecture, prior art
    ├── 📋 Plan        → build phases with deliverables (as many as the work needs)
    │
    ├── FOR EACH PHASE:
    │   ├── 🏗️  Build     → one focused coding session
    │   ├── 🧪 QA        → smoke + functional + verdict in one session, visual review alongside
    │   ├── 🔧 Fix       → all issues in one session, full context
    │   ├── 🔁 Retry     → up to 3 QA cycles until clean
    │   ├── 📝 Review    → code review; critical findings get one fix, kept only if QA passes
    │   └── ✅ Merge     → PR merged to main, next phase
    │
    └── ✨ Polish      → one repo-wide warning cleanup, re-verify build, merge
```

Every transition has an **artifact gate** — a file that must exist with valid content before the pipeline moves forward. No hallucinated progress. No skipped steps.

## Scope First (the prompt is the hard part)

A build is only as good as its spec. Hand `run` a bare description and — when you're at a terminal — it converges with you *before* writing any code: it restates what it thinks you want and hands you the next decision as a short list of **options to pick from**, leaning toward the smaller cut. You ratify by typing a number. It doesn't interrogate you with a wall of questions.

```bash
# Converge interactively, then build straight through
turkeycode run "a habit tracker with streaks and reminders"

# Or scope into a spec without building yet
turkeycode scope "a habit tracker with streaks and reminders"
```

It skips the loop and goes fully autonomous when you pass `--spec`, point it at a spec file, already have a confirmed scope in `.turkey/reference/`, or run non-interactively (CI / piped stdin) — automation never blocks on input.

### Make it think like you

Drop a `persona.md` — your operating manual for how you scope, what you cut, your defaults — and the scope agent **embodies it**, generating the options *you'd* weigh in *your* voice.

```bash
turkeycode run "internal admin tool" --persona persona.md
```

Load order (first found wins): `--persona <file>` → `./.turkey/persona.md` (project) → `~/.turkeycode/persona.md` (global) → a built-in scoping doctrine. So the dialog is always opinionated — narrow, binary, invariants-first; drop your own file to make the options *yours*.

## Quick Start

### Prerequisites

- An agent CLI installed and authenticated — [Claude Code](https://docs.anthropic.com/en/docs/claude-code) by default, or Codex CLI / Gemini CLI / OpenCode (see [Agent Backends](#agent-backends))
- For the default backend: a Claude subscription you are logged in to with `claude login`, or an Anthropic API key (see [Setup](#setup))
- Node.js 20+
- Git

### Install

```bash
# Recommended: nothing to install, works without admin rights
npx turkeycode run "your app description"

# Or install globally. If this fails with EACCES, see the note below.
npm install -g turkeycode

# From source
git clone https://github.com/TurkeyCode-ai/turkeycode.git
cd turkeycode
npm install
npm run build
npm link
```

`npm install -g` writes to npm's global folder. On Linux with the system Node or the official Docker image, that folder belongs to root, so the install fails with `EACCES` for an ordinary user. Use `npx` as above, install Node with a version manager such as nvm, fnm or Volta so you own that folder, or run the install with `sudo`.

### Run Your First Build

```bash
mkdir my-app && cd my-app
turkeycode run "Build a bookmark manager with tags, search, \
  and a Chrome extension. Stack: Next.js, Tailwind, SQLite."
```

### Any Stack. Any Platform.

TurkeyCode doesn't care what you're building with.

```bash
# Node/Next.js
turkeycode run "SaaS dashboard with Stripe billing"

# Python/FastAPI
turkeycode run "REST API for inventory management. FastAPI + SQLAlchemy + Postgres."

# Go
turkeycode run "CLI tool that monitors Docker containers. Go + Cobra."

# Rust
turkeycode run "URL shortener. Rust + Axum + SQLite."

# Static site
turkeycode run "Portfolio site with dark mode. HTML + Tailwind + Alpine.js."

# Bring your own Dockerfile
turkeycode run "Build a microservice" --spec spec.md
```

It builds wherever your agent CLI runs — Mac, Linux, Docker, cloud VMs. No lock-in.

### With a Spec File

```bash
turkeycode run "Build a project management tool" --spec spec.md
```

### Resume a Build

```bash
turkeycode resume
```

### Check Status

```bash
turkeycode status
```

## Agent Backends

TurkeyCode is not married to one agent. Every phase runs on a pluggable backend; the
orchestrator's contract with a session is agent-neutral (prompts in, artifacts and
done-files on disk out), so anything that can run shell commands and write files can
hold it up.

Built in: `claude` (default), `codex`, `gemini`, `opencode`.

```bash
# Pick a backend per run (or set TURKEYCODE_AGENT)
turkeycode run "your idea" --agent codex
turkeycode run "your idea" --agent gemini

# The choice is pinned in .turkey/state.json — resume stays on the same agent
turkeycode resume
```

| Backend | CLI | Autonomy flags | Models |
|---|---|---|---|
| `claude` | `claude --print` | `--dangerously-skip-permissions` | opus / sonnet / haiku, Fable 5 pinned for build + blocker fixes |
| `codex` | `codex exec` | `--dangerously-bypass-approvals-and-sandbox` | gpt-5-codex tiers |
| `gemini` | `gemini` | `--yolo` | gemini-2.5-pro / flash |
| `opencode` | `opencode run` | `--auto` | your configured opencode default (`-m provider/model`) |

Phases map to backend-neutral tiers (high / medium / low); each backend maps tiers to
its own model names. `TURKEYCODE_MODEL` and `TURKEYCODE_MODEL_<PHASE>` override either
way, in the active backend's vocabulary.

### Bring Your Own Agent

Any print-mode agent CLI can be wired in with zero code changes via
`~/.turkeycode/agents.yaml` (entries can also override the built-ins by id):

```yaml
agents:
  - id: myagent
    displayName: My Agent
    binary: /usr/local/bin/myagent
    baseArgs: ["run", "--auto-approve"]   # print mode + no approval prompts
    promptDelivery: stdin                  # or: arg (prompt as final argv entry)
    modelFlag: "-m"
    env:
      apiKeyVar: MYAGENT_API_KEY
    versionArgs: ["--version"]
    installHint: "brew install myagent"
    classifiers:                           # regex strings, compiled case-insensitive
      rateLimit: ["rate.?limit", "\\b429\\b"]
      creditExhausted: ["quota exceeded"]
      apiErrorContext: ["\\b429\\b", "myvendor"]
    models:
      tiers: { high: big-model, medium: mid-model, low: small-model }
    capabilities:
      subagents: false        # can it spawn subagents in-session? (Claude's Task tool)
      skills: false           # can it load Claude Code skills?
      mcpConfig: false        # does it take an MCP config file flag?
      multimodalImages: false # can its model read screenshots?
```

Capabilities shape the prompts: visual QA captures in one session and reviews in a
second, blind one (only a custom backend with subagents and no blind flag reviews
in-session), and backends without vision do a structural review instead of judging
screenshots.

## Iterate with Tickets (Jira)

Greenfield gets you the app. Real life is what comes next: bugs and follow-on work.
Tickets are how that work *enters* — TurkeyCode triages each one and decides the build
shape (the no-micro-tickets philosophy is about how the AI *builds*, not how work arrives).

**Bug/story mode — describe it, and TurkeyCode files its own ticket and runs it:**

```bash
# Estimate (auto Bug-vs-Story + Fibonacci points) → create the ticket
# → burn down its epic → run it end to end.
turkeycode story "users can export their dashboard to CSV"

# Omit --epic and you get an interactive epic picker (with each epic's point budget).
# Or pin it directly:
turkeycode story "fix the broken CSV export on empty sets" --epic PROJ-100 --bug

# Estimate only, write nothing:
turkeycode story "add SSO via Okta" --dry-run

# Create + point the ticket but don't build yet:
turkeycode story "rate-limit the public API" --no-run
```

Epic burndown is **read-and-report**: `remaining = epic budget − committed points`.
It never writes back to the epic, so it never fights Jira's native rollup
(`--budget <n>` overrides the pool if the epic isn't pointed).

**Run tickets that already exist:**

```bash
# Run one ticket: triage → research (non-coding) or build + push branches (coding)
turkeycode run-ticket PROJ-123

# Pick from tickets assigned to you
turkeycode my-tickets

# Just classify, change nothing
turkeycode run-ticket PROJ-123 --triage-only

# Deep tier: plan → build → cited review/fix rounds (round 1: ticket + reference
# fidelity; round 2: integration, re-entry, concurrency, bypass paths)
turkeycode run-ticket PROJ-123 --deep --review-rounds 2

# Build on top of an unpushed local stack, keep the result local
turkeycode run-ticket PROJ-123 --deep --base-local stack/week-46 --no-push
```

| Flag | Effect |
|------|--------|
| `--base-local <ref>` | Cut the ticket branch from a **local** ref and rebase onto it (no fetch) instead of `origin/<base>`. A bare `<ref>` applies to every scoped repo where it exists; the others keep `origin/<base>`. Pin per repo with `<repoPath>=<ref>` (comma-separated; the ref must exist there). |
| `--build-timeout <minutes>` | Build-session time limit (default 90; or set `TURKEYCODE_BUILD_TIMEOUT_MIN`). Raise it when the full test suite is slow or the build machine is shared. In the deep tier, a build that runs out of time after committing work still gets its review rounds; the branch is kept local (never pushed), the Jira comment says so, and the run exits non-zero. |
| `--no-push` | Stop after review/fix + rebase: the branch stays local, branch + SHA per repo are printed and written to `~/.turkeycode/tickets/<KEY>/local-branches.json`. No push, no Jira transition; the Jira comment and worklog still happen. |

**Running several tickets at once.** Each `run-ticket` process leaves a marker in `~/.turkeycode/tickets/<KEY>/in-flight.json` while it works. The plan and build sessions are told which other tickets are being built in the same repos and where their plans are, so they can keep shared edits small and record any overlap. It is information, not a lock: nothing waits. The deep tier also rebases before review, so a conflict with a ticket that landed meanwhile is resolved while review rounds are still ahead.

Coding tickets need a manifest at `~/.turkeycode/repos.yaml` (override with `--manifest`):

```yaml
defaultBase: develop
branchPattern: ticket/{key}-{slug}
transitionAfterPush: In Review
repos:                      # repos turkeycode branches, commits and pushes in
  - path: ~/work/api
    role: backend
  - path: ~/work/web
    role: frontend
references:                 # read-only research material (e.g. legacy code being ported)
  - path: ~/legacy/src
    role: legacy system
related:                    # read-only LIVE code the change must stay compatible with
  - path: ~/work/bridge
    role: bridge producer/consumer between legacy and new
review:
  checklist:                # extends the built-in failure-mode checklist
    - Status codes are single letters; blank means active.
  # replaceDefaultChecklist: true   # use only the items above
```

`related` repos are shown to the plan, build, review and fix sessions as the other
side of a contract (bridge, API, queue, shared table); the reviewer is told to open
them and check the contract both ways. They're never branched or written to, and a
path can't be in both `repos` and `related`.

Deep-tier reviews must cite `file:line` evidence for every finding and every
"verified OK" claim; uncited entries are dropped. A review with nothing cited counts
as *not reviewed* (re-run once, then the run fails before anything is pushed).
Review rounds use different lenses, so a clean round 1 still gets a round 2. Each later round verifies the previous fixes and challenges them (a fix can introduce its own problem). If the last scheduled round still finds something, one extra fix → verify round runs; anything left after that is reported as open. `--review-rounds 1` means exactly one review.
The built-in checklist covers sentinel literals in legacy fields, both directions of
every integration, field ownership, bypass paths, re-entry, concurrency, tests that
encode the premise, constructor/signature churn, external service limits on ids built
from free text, the same lock on both sides of a race, and porting from the original's
before-change state.

Requires Jira env (`JIRA_HOST`, `JIRA_EMAIL`, `JIRA_TOKEN`, and `JIRA_PROJECT` for
`story`). See [Jira Integration](#jira-integration-optional).

## Spawning Long-Running Builds

Builds can take 30-60+ minutes. To run in the background:

```bash
cd /path/to/project

# Linux
setsid nohup turkeycode run "your description" --verbose \
  > build.log 2>&1 < /dev/null &

# macOS (there is no setsid)
nohup turkeycode run "your description" --verbose \
  > build.log 2>&1 < /dev/null &
disown
```

> ⚠️ **Important:** On Linux, use `setsid` to create a new session group. Plain `nohup &` is not enough there: most process managers and shell session cleanups kill the process group on disconnect, and `setsid` fully detaches it. macOS does not ship `setsid`, so use `nohup` with `disown`, or run the build inside `tmux` or `screen`.

Monitor progress:

```bash
tail -f build.log        # live log
turkeycode status        # structured status
ps aux | grep turkeycode # check it's alive
```

## Key Design Principles

### 🎯 One Session = One Job
Each Claude session gets a single, scoped prompt. Build ONE phase. Run ONE QA tier. Fix ALL issues in one shot. No sprawling multi-hour sessions that lose context.

### 🧱 Gates Are Walls
Between every step, the orchestrator checks for specific artifacts on disk. If they don't exist or are invalid: hard stop. Not a warning. This is what makes it reliable.

### 📦 Phases Over Tickets
No Jira-style ticket fragmentation. Each phase has a name, scope, deliverables, and acceptance criteria. The build agent gets full context. One phase = one coherent chunk of work.

### 🔧 Fix Agents See Everything
Fix sessions get the comprehensive picture: phase deliverables, all blockers, all warnings, the verdict and visual report, and previous fix notes. One session fixes everything coherently.

### 👁️ Visual QA Has Memory
On attempt 2+, visual QA gets the previous report so it verifies fixes instead of inventing new cosmetic nits. Consistency across attempts.

### 🔐 Visual QA Behind Sign-In
If your app's pages sit behind sign-in, visual QA needs a way in or it only ever photographs the sign-in screen.

- **App with its own sign-in form:** document test or seed credentials in the README or seed files; the capture signs in with them.
- **Outside provider (Auth0, Google, Okta, Clerk):** save a signed-in session once and the capture loads it:
  ```bash
  npx playwright open --save-storage=.turkey/visual-auth.json http://localhost:5173
  # sign in with a TEST account, then close the window
  ```
  Use your app's real local address in place of `http://localhost:5173`, with the app running. Or keep the file elsewhere and set `TURKEYCODE_VISUAL_AUTH=/path/to/file.json`. The file is a live session: use a test account, it expires when the session does, and it stays out of git because `.turkey/` is ignored.
- **Google and other providers that refuse automated browsers:** the command above opens a browser Google will not let you sign in to. Sign in in a normal browser you start yourself with a debugging port and a separate profile, then save the session from it:
  ```bash
  # macOS; use the Chrome binary's path on Linux and Windows
  open -na "Google Chrome" --args --remote-debugging-port=9333 --user-data-dir="$HOME/.cache/visual-auth-chrome" http://localhost:5173
  # sign in, leave the window open, then:
  node -e "
  const { chromium } = require('playwright');
  (async () => {
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
    const context = browser.contexts()[0];
    const state = await context.storageState();
    // Local storage is not included over a remote connection; read it from your app's tab.
    const page = context.pages().find(p => p.url().startsWith('http://localhost:5173'));
    const origin = new URL(page.url()).origin;
    const entries = await page.evaluate(() => Object.entries(localStorage).map(([name, value]) => ({ name, value })));
    state.origins = [{ origin, localStorage: entries }];
    // Keep only your app's own cookies; other sites' cookies are not needed and some cannot be reloaded.
    state.cookies = state.cookies.filter(c => origin.includes(String(c.domain).replace(/^\\./, '')));
    require('fs').writeFileSync('.turkey/visual-auth.json', JSON.stringify(state), { mode: 0o600 });
    await browser.close();
  })();"
  ```
  A saved session holds cookies and local storage. An app that keeps its sign-in only in memory or session storage will still be stopped at sign-in.

If the capture still cannot get in, it says so (`qa/phase-N/sign-in-wall-M.md`), and "not shown" findings become warnings instead of sending fix sessions after a problem that is not in the code. When the visual report has findings, the run log also says those pages were not reviewed and how to supply a session. The capture session is instructed never to edit your sign-in code, guess passwords or create accounts to get a screenshot.

### 📸 Screenshots That Prove Nothing Don't Fail a Phase
The capture step records, for every screenshot, the page it asked for, where the browser ended up, and how many backend errors it saw (`qa/phase-N/capture-M.json`). The backend errors counted are responses with status 500 or above and failed fetch or XHR requests. A visual finding that rests only on a screenshot of the wrong page (it landed on a page another capture asked for) becomes a warning. So does one on a page where backend calls failed, when the project type is `web-frontend`, whether detected or forced with `--type`. A redirect to a page nobody asked for still fails the phase, because the redirect may be the defect. The log says which findings were kept as warnings and why. A finding that names at least one sound screenshot, or none at all, still fails the phase.

### ⚖️ Blockers vs Warnings
Blockers = broken functionality, dead elements, failed acceptance criteria. Warnings = cosmetic polish. Zero blockers = pass, regardless of warning count.

### ✨ Defer Warnings, Polish Once
By default, phases gate on **blockers only** so a functionally-correct phase merges immediately instead of stalling on lint/style. Warnings accumulate, then a single **polish pass** after the last phase fixes them all coherently across the repo and **re-verifies the build** before merging — a cleanup that breaks compilation or boot is reverted, never merged. The aim is zero warnings, batched and verified at the end; polish gets two attempts, and warnings it cannot clear are logged and do not fail the run. Use `--strict-phases` to gate every phase on zero warnings with no polish pass (if only warnings remain after two QA attempts, the phase is accepted with them), or `--allow-warnings` to skip the polish pass and leave warnings as they are.

## Architecture

```
project/
├── .turkey/                    # Build state (gitignored)
│   ├── state.json              # Current phase, QA attempts, etc.
│   ├── audit.log               # Timestamped event log
│   ├── run.lock                # One run per folder (a stale lock is taken over)
│   ├── fatal.log               # Why a run died, if it did
│   ├── persona.md              # Optional: your "how I scope" manual (project-level)
│   ├── visual-auth.json        # Optional: signed-in session for visual QA
│   ├── reference/
│   │   ├── specs.md            # Confirmed intent spec (scope) + research survey
│   │   ├── scope-working.md    # Living working model (during scope)
│   │   ├── scope-decisions.md  # Decisions + corrections log
│   │   ├── scope.done          # Scope gate artifact
│   │   └── research.done       # Research gate artifact
│   ├── phase-plan.json         # build phases with deliverables (as many as needed)
│   ├── plan.done               # Plan gate artifact
│   ├── phases/
│   │   └── phase-1/build.done  # Build completion gate
│   ├── qa/
│   │   └── phase-1/            # M is the QA attempt number
│   │       ├── verdict-1.json  # Smoke + functional findings and the pass/fail decision
│   │       ├── visual-1.md     # Visual review report (visual-1.json is the machine copy)
│   │       ├── capture-1.md    # What was screenshotted
│   │       ├── capture-1.json  # Per screenshot: page asked for, page reached, backend errors
│   │       ├── sign-in-wall-1.md # Only when the capture was stopped at sign-in
│   │       └── fixes-1.md      # Fix report
│   ├── screenshots/            # Visual QA captures
│   ├── reviews/                # Code review reports
│   ├── aar/                    # After-action review markers (opt-in: --aar; reports go to docs/aar/)
│   ├── polish/                 # End-of-build warning cleanup pass
│   └── simulation/             # Simulation reports (opt-in: --simulate)
└── src/                        # Your app's source code
```

## Stack-Agnostic — Build & Deploy Anything

TurkeyCode auto-detects your project and adapts. Build with any stack, deploy with `turkey deploy`.

| Runtime | Stacks | Database Detection |
|---------|--------|--------------------|
| **Node.js** | Next.js, Express, Fastify, Nest, Hono | Prisma, Drizzle, Mongoose, Knex |
| **Python** | FastAPI, Django, Flask, Starlette | SQLAlchemy, Django ORM, Tortoise |
| **Go** | Gin, Echo, Fiber, Chi, stdlib | GORM, sqlx, ent |
| **Ruby** | Rails, Sinatra, Hanami | ActiveRecord |
| **Rust** | Axum, Actix, Rocket, Warp | Diesel, SQLx, SeaORM |
| **PHP** | Laravel, Symfony, Slim | Eloquent, Doctrine |
| **Static** | HTML, Tailwind, Alpine.js, Astro | — |
| **Docker** | Bring your own Dockerfile | Auto-detected |

The quick-check system installs missing prerequisites, starts Docker services, verifies DB connections, checks compilation and the front-end build, confirms the server starts, and checks seed data, dead links and empty handlers, Tailwind setup and AI tells (em dashes and emojis in front-end source) — all before the first QA agent runs. A failed check gets two automatic fix sessions. A Node back end with no `build` script is not built (that check is skipped); a detected front end is still expected to have one.

## Options

```
turkeycode run <description>     # Start a new build (converges with you first on a TTY)
turkeycode scope <description>   # Converge on a spec without building
turkeycode resume                # Resume from last checkpoint
turkeycode status                # Show current state
turkeycode reset --force         # Clear the run (state, plan, phase and QA markers); keeps spec, scope, persona, logs
turkeycode gate <gate>           # Check one gate by hand (-p <phase>, -a <attempt>)
turkeycode audit [path]          # Post-quantum readiness audit, read-only (see Audit)
turkeycode audit --fix [path]    # Fix the latest audit's fixable findings on pqc-fix/<run-id>, then audit again

turkeycode story <description>   # Estimate, file, and run a Jira ticket
turkeycode run-ticket <KEY>      # Run an existing Jira ticket (triage → build)
turkeycode my-tickets            # Pick from tickets assigned to you

Options (run):
  -s, --spec <file>       Spec file for additional context (skips the scope loop)
  --persona <file>        Operating manual the scope agent embodies
  -v, --verbose           Show detailed output
  -a, --agent <id>        Agent backend for this run (see Agent Backends)
  -w, --allow-warnings    Skip the end-of-build polish pass; warnings are left as they are
  --strict-phases         Gate every phase on zero warnings (no polish pass; accepted after two attempts if only warnings remain)
  --aar                   Generate a per-phase After-Action Report (extra session/phase)
  --type <type>           Force project type (skips auto-detection): web-fullstack, web-frontend, web-api,
                          cli, library, desktop, mobile, game-godot, embedded, legacy, monorepo
  --base <branch>         Base branch override (defaults to detected main/master)
  --feature <branch>      Feature branch — phases branch off and merge back into it
  --no-push               Skip git push (local-only repos or no_push remotes)
  --no-pr                 Skip gh pr create (implied by --no-push)
  -j, --jira <project>    Create Jira tickets per phase (also needs the JIRA_* variables)
  -g, --github <repo>     Recorded but currently has no effect: pull requests are opened whenever the
                          folder has an `origin` remote and `gh` is signed in
```

## Simulate

QA answers "does it work?". A simulation answers "does it work for the people it is for?".

`turkeycode simulate` sends simulated first-time visitors through the app you built and scores what happened against thresholds taken from your spec. It uses the separate [SDD engine](https://github.com/TurkeyCode-ai/sdd) (Simulation Driven Development):

```bash
npm install -g sdd-engine && sdd setup    # once

turkeycode simulate                        # the app in this folder, report only
turkeycode run "..." --simulate            # simulate at the end of a build
turkeycode run "..." --simulate-loop       # simulate, revise, simulate again
```

What it does:

1. One session reads `.turkey/reference/specs.md` and designs the study: 5 to 7 visitors drawn from your audience, 2 to 4 questions about the entry page, and up to 2 tasks from your core flows. One or two of the visitors are held back.
2. Starts a throwaway copy of the app in Docker, on its own port with its own empty database. Your `.env` is not loaded, so the copy holds no real keys. Pass `--env <file>` for values the app needs to start.
3. Visitors skim the entry page for a fixed time and answer the questions from memory. Then they try each task: they can scroll, click, type, or leave, and leaving is the default.
4. Prints a table and writes `.turkey/simulation/<run>.md`: pass rates with 95% intervals, what visitors missed, where they stopped, and a sample of what went wrong. The copy is destroyed.

**The scores are not calibrated.** The simulated visitors have not been checked against real people. Use a score to compare two versions of your app. It is not a prediction of what real visitors will do, and every report says so.

A threshold counts as met only when the low end of its interval clears it, for the visitors and for the held-back visitors. With few visits most results come back "inside the noise", which is the honest answer.

| Flag | Meaning |
|---|---|
| `--runs <n>` | Visits per visitor and screen size. Default 10. |
| `--budget-usd <n>` | Stop starting new visits once this much is spent at list prices. Default 5. |
| `--regenerate` | Design the study again from the spec. |
| `--env <file>` | Environment for the throwaway copy. |

On `run` and `resume` the same numbers are `--simulate-runs` and `--simulate-budget-usd`.

### The revise loop

`--simulate-loop` is opt-in. After the first simulation, a fix session changes the app, the build is re-verified, and the simulation runs again on a fresh copy:

- A change is kept only if the visitors' score improved. Otherwise the branch goes back to where it was.
- A change that breaks the build is reverted before it is simulated.
- The fix session sees the visitors' results only. The held-back visitors, the study and the judge live in `~/.turkeycode/sim/`, outside the project, so the app cannot be tuned to them.
- It stops when everything passes, after 3 iterations, after 2 in a row that improved nothing, or when the simulation budget (default $20 for the whole loop) is spent.

It works on its own branch, `simulate/revise`, and merges only what was kept and verified.

If the engine, Docker or the `claude` CLI is missing, or the project is not a web app, the simulation says so and is skipped. It never fails a build.

## Audit (post-quantum readiness)

`turkeycode audit` finds every use of cryptography in a git repository and says which of it a quantum computer would break, which is broken already, and what to do first. It reads only:

```bash
turkeycode audit                      # the repository in this folder
turkeycode audit ~/code/payments-api  # or any git repository root
```

What it does:

1. Code builds an inventory: crypto libraries in the manifests, key and certificate files, the files that mention cryptography, and the files outside the scan (binaries, archives, submodules, very large or minified files).
2. One audit session reads the repository with read tools only (no edit, write or web tools, none of your MCP servers) and writes its findings in its own working folder.
3. Code checks every finding: the schema, then the evidence (the cited file and line must exist at the audited commit and match the excerpt). A finding that fails is dropped and listed with the reason, never removed silently. One repair session gets the problems if too much fails.
4. Code renders the report from the checked findings. No session writes it.

The audit never changes the repository: HEAD and `git status` are compared before and after every session, and any difference fails the audit. It never pushes, opens a pull request or sends anything to an outside service. Secrets it comes across (tokens, private keys) are masked in every file it writes.

Everything goes to `~/.turkeycode/audits/<project>/<run-id>/`, outside the repository:

| File | What's in it |
|---|---|
| `index.html` | The report: one static file, readable from disk |
| `README.md` | The same report in Markdown |
| `plan.md` | The fix order: what to do first, devices in the field, crypto-agility spots, questions for the owner and vendors, what `--fix` would take on |
| `findings.json` | Every checked finding with a stable id, the audited commit and `git status` |
| `inventory.json` | The inventory the session started from |

The report opens with a summary for a non-specialist (counts by priority and owner, the three most urgent items), then classically broken uses, your own findings by priority (P1 to P3), vendor and platform findings, dependencies and runtimes, uses that are fine (counted, not listed), what the evidence check dropped, what was not checked, the reference facts it relied on, and the plan. Every finding has a card with its file, line, a three-line excerpt, why it matters and the fix.

"Classically broken" covers more than old algorithms. Cryptography that is switched off or bypassed counts too, because then the algorithm does not matter: TLS without certificate verification, credentials or code sent in plaintext over a network others can reach, and update paths that install an image without checking a signature. Every path that installs firmware or code gets a finding saying how the image is verified (a signature, a hash only, or nothing), which is the firmware-validation inventory the NSA's December 2026 advisory asks for.

When findings have a deployed counterpart (firmware on devices, installed apps, partners' systems), the plan gets a **Devices in the field** section: those findings, a staged rollout that never cuts a device off (know what runs where, change the receiving side first, then the sending side, retire the old form last), what to decide about update signing and hardware roots of trust, and the questions to answer first.

### Fixing with `--fix`

```bash
turkeycode audit --fix                         # every fixable finding
turkeycode audit --fix --only broken,P1        # just these priorities
turkeycode audit --fix ~/code/payments-api --yes --no-push
```

`--fix` works from the latest audit of the repository:

- It refuses when there is no audit, or when HEAD or the working tree differ from what the audit read. Audit again, then fix.
- It selects findings that are yours (not vendor or platform), that the audit marked fixable by turkeycode, that have no deployed counterpart, and whose priority is in `--only` (default `broken,P1,P2,P3`). It prints them and asks before starting on a terminal, unless `--yes`. If nothing is selected it says so and exits 0.
- Code writes a fix spec next to the audit: the invariants, one section per finding (file, line, excerpt, the change, what to use, the test that shows it is fixed) and an explicit out-of-scope list.
- It runs an ordinary `turkeycode run` in the repository with that spec, on feature branch `pqc-fix/<run-id>` cut from the branch you are on. Research, plan, build, QA, review and merge work as in any run, except that it runs with `--allow-warnings`: there is no polish pass, because polish cleans warnings across the whole repository and a fix branch should carry only the fix. `--no-push` and `--no-pr` behave as they do on `run`.
- Then it audits the branch again and writes `fix-result.json` and a **Fix result** section at the top of the new report: each selected finding resolved or still present, matched by its stable id (or by file and algorithm when the line was edited).

What `--fix` may change: TLS and other protocol settings, crypto library and runtime upgrades, replacing MD5, SHA-1, DES, 3DES, RC4 and RSA under 2048 bits with vetted replacements, and crypto agility (putting an algorithm choice in one named place).

What it never changes: signature algorithm migration, key or certificate generation or rotation, anything vendor- or platform-owned, and firmware signing infrastructure. No hand-written cryptography, ever.

It also leaves alone any change that code already running elsewhere has to match. Every finding names its deployed counterpart, if it has one: firmware on devices in the field, an app people have already installed, a partner's system. A server that sends firmware images with an MD5 sum that the boards check is one example: switching the server to SHA-256 alone would break every board already flashed. Such a finding shows **Must change together with** in the report, and the plan asks how both sides roll out.

| Exit code | Meaning |
|---|---|
| `0` | Audit done. With `--fix`: every selected finding resolved, or nothing to fix |
| `1` | Audit failed. With `--fix`: refused (no audit, or the repository moved), declined, the run failed, or a selected finding is still present |
| `2` | Usage error (not a git repository root, a bad `--only`) |

The report should be reviewed by a qualified cryptography specialist before any change reaches production, and it says so.

## Deploy

Built something? Ship it to your own DigitalOcean account. turkeycode has no hosting
of its own: `deploy` uses your API token, the droplet is yours, and DigitalOcean bills you.

```bash
# Once: a DigitalOcean API token with read and write access
# (https://cloud.digitalocean.com/account/api/tokens)
turkey login --token dop_v1_...
# or: export DIGITALOCEAN_ACCESS_TOKEN=dop_v1_...

# Deploy the current project
turkey deploy
#   No droplet for this app yet. This will create one in your DigitalOcean account:
#     Name:    my-app
#     Region:  nyc3
#     Size:    s-1vcpu-1gb (1 vCPU, 1024 MB, 25 GB disk)
#     Cost:    $6/mo, billed by DigitalOcean until you delete it
#   Create it? [y/N] y
#   ...
#   ✅ Live at http://203.0.113.9

# HTTPS on your own domain (point its A record at the droplet)
turkey deploy --domain app.example.com

# More than one name: the first serves the app, the rest redirect to it
turkey deploy --domain example.com,www.example.com

# Pick the name, region or size of a new droplet
turkey deploy --name cool-app --region sfo3 --size s-2vcpu-4gb

# Deploy with env vars
turkey deploy --env .env.production
```

**What it does:**

1. Detects your stack and generates a Dockerfile if the project has none (an existing `Dockerfile` is used as-is).
2. The first time, shows the droplet it is about to create and what DigitalOcean charges for it, and asks before creating it (`--yes` skips the question). It is one droplet per app: 1 GB by default, 2 GB when the app needs a database server (Postgres, MySQL, MongoDB) or Redis.
3. Copies the project over SSH and builds it on the droplet with the same Compose services `turkey run-local` uses: your app, plus Postgres, MySQL, MongoDB or Redis when it needs them.
4. Puts Caddy in front on ports 80 and 443. Nothing else is published, so the database is not reachable from the internet.

Run `turkey deploy` again to redeploy to the same droplet. Database volumes and the generated database password stay where they are.

Every path your own Dockerfile declares with `VOLUME` (an event log, uploads) gets a named volume on the droplet too, so its data survives `docker compose down` and container rebuilds. A droplet deployed before this keeps its data: the first redeploy copies the old anonymous volume into the named one, keeping owners and permissions.

The first deploy takes about five minutes: DigitalOcean creates the droplet, the droplet installs Docker, then the image builds. A redeploy skips all of that and only rebuilds what changed. For a small Node and Postgres app that was 5 minutes 20 seconds the first time and 17 seconds after.

New droplets go in `nyc3` unless you pass `--region`. `--region` and `--size` are only used when the droplet is created; resize or move it in DigitalOcean after that.

Your local `.env` is never uploaded. Only the file you pass with `--env` is, and it goes straight to your droplet.

turkeycode reaches the droplet with its own SSH key, `~/.turkeycode/deploy_key`, created on first use and added to your DigitalOcean account as `turkeycode-deploy`. To redeploy from another machine, copy that key over.

```bash
# List your deployed apps (droplets tagged "turkeycode")
turkey apps

# Check app status
turkey apps status my-app

# Recent container logs
turkey apps logs my-app

# Destroy the droplet, including its database
turkey apps delete my-app --force
```

`apps delete` removes the droplet and stops the billing for it. It leaves the `turkeycode-deploy` SSH key in your DigitalOcean account, ready for the next deploy.

### Non-Web Projects

Built a CLI, library, or desktop app? Deliver it to your GitHub instead:

```bash
# Push to your GitHub with compiled binaries
turkey deliver

# Public repo
turkey deliver --public

# Custom name
turkey deliver --name my-cool-cli
```

Uses your `gh` CLI auth — no extra tokens needed. Go projects get cross-compiled for Linux, macOS, and Windows. Rust projects get a native release build. A GitHub release is created automatically with the binaries.

## Setup

These options apply to the default `claude` backend. Other backends authenticate
through their own CLIs (`codex login`, `gemini`, `opencode auth login`) — see
[Agent Backends](#agent-backends).

### Option A: Claude Max / Pro (Recommended — no API key needed)

If you have a Claude Max or Pro subscription:

```bash
# Install the Claude CLI and log in
npm install -g @anthropic-ai/claude-code
claude login

# That's it — TurkeyCode uses your Claude CLI session automatically
turkeycode run "your idea"
```

### Option B: API Key

If you prefer using an API key directly, you still need the Claude Code CLI installed, and you have to tell TurkeyCode to use the key. By default it ignores `ANTHROPIC_API_KEY` and uses the CLI login, so a key left in your shell cannot bill you by surprise.

```bash
npm install -g @anthropic-ai/claude-code

export ANTHROPIC_API_KEY=sk-ant-your-key-here
export TURKEYCODE_USE_API_KEY=1
turkeycode run "your idea"
```

> ⚠️ API keys are billed per token and can get expensive for large builds. A Claude subscription has usage limits, but is usually much cheaper for this use case.

### GitHub Integration (Optional)

To push builds to GitHub or use `turkey deliver`:

```bash
# Install and authenticate the GitHub CLI
brew install gh  # or: apt install gh
gh auth login

# With `gh` signed in, a build opens a pull request per phase whenever the folder has an
# `origin` remote. To have turkeycode create the repository for a new project, set GITHUB_OWNER:
GITHUB_OWNER=yourname turkeycode run "your idea"
turkey deliver
```

### Jira Integration (Optional)

Powers `turkeycode story`, `run-ticket`, and `my-tickets` (see
[Iterate with Tickets](#iterate-with-tickets-jira)):

```bash
export JIRA_HOST=yourcompany.atlassian.net
export JIRA_EMAIL=you@company.com
export JIRA_TOKEN=your-jira-api-token
export JIRA_PROJECT=PROJ   # required for `story` (it creates tickets)
```

Generate a Jira API token at: https://id.atlassian.com/manage-profile/security/api-tokens

`story` resolves your instance's Story Points and Epic Link fields automatically, and
links epics on both team- and company-managed projects.

### Environment Variables Reference

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | No* | Anthropic API key. *Not needed with Claude Max/Pro via `claude login`, and ignored unless `TURKEYCODE_USE_API_KEY=1` |
| `TURKEYCODE_AGENT` | No | Agent backend: `claude` (default), `codex`, `gemini`, `opencode`, or an `agents.yaml` id. Same as `--agent` |
| `TURKEYCODE_MODEL` / `TURKEYCODE_MODEL_<PHASE>` | No | Model override (global / per phase, e.g. `TURKEYCODE_MODEL_QA_FIX`), in the active backend's vocabulary |
| `TURKEYCODE_USE_API_KEY` | No | Set to `1` to keep the vendor API key as the auth source instead of the CLI login session |
| `TURKEYCODE_VISUAL_AUTH` | No | Path to a signed-in browser session for visual QA (default: `.turkey/visual-auth.json`) |
| `TURKEYCODE_KEEP_MCP` | No | Your own MCP servers that sessions keep, comma-separated (default: none; `all` keeps every one) |
| `TURKEYCODE_MCP_CONFIG` | No | MCP config file passed to sessions |
| `TURKEYCODE_BUILD_TIMEOUT_MIN` | No | Build session timeout in minutes, default 90: ticket runs (same as `--build-timeout`) and each phase build in `run` and `resume` |
| `TURKEYCODE_QA_TIMEOUT_MIN` | No | QA session timeout in minutes for each phase in `run` and `resume`, default 75. The verdict and re-check steps that use half the QA limit use half of this. |
| `TURKEYCODE_SDD_BIN` | No | Path to the `sdd` engine for `simulate` when it is not on PATH |
| `GH_TOKEN` / `GITHUB_TOKEN` | No | GitHub token (alternative to `gh auth login`) |
| `GITHUB_OWNER` | No | User or organization to create a new project's repository under |
| `DIGITALOCEAN_ACCESS_TOKEN` / `DIGITALOCEAN_TOKEN` | No | DigitalOcean token for `deploy` (alternative to `turkeycode login`) |
| `JIRA_ENABLED` | No | Set to `1` to turn on Jira tracking for builds without `--jira` |
| `TURKEYCODE_NO_WORKLOG` | No | Set to `1` to skip the Jira worklog on ticket runs |
| `JIRA_HOST` | No | Jira instance hostname (e.g. `company.atlassian.net`) |
| `JIRA_EMAIL` | No | Jira account email |
| `JIRA_TOKEN` | No | Jira API token |
| `JIRA_PROJECT` | No | Jira project key. Required for `turkeycode story` (it creates tickets) |

## Gate Reference

| Gate | Artifact | Validation |
|------|----------|------------|
| scope | `reference/scope.done` | exists and is not empty, specs.md at least 200 chars |
| research | `reference/research.done` | exists and is not empty, specs.md at least 200 chars |
| plan | `phase-plan.json` and `plan.done` | valid JSON, ≥1 phase, each with a number, name, scope, deliverables and acceptance criteria |
| phase-build | `phases/phase-N/build.done` | exists |
| qa-visual | `qa/phase-N/visual-M.done` | exists (web, desktop, mobile and game projects only) |
| qa-verdict | `qa/phase-N/verdict-M.json` | 0 blockers (and 0 warnings under `--strict-phases`) |
| code-review | `reviews/phase-N.md` | exists |
| aar | `aar/phase-N.done` | exists, with the report at `docs/aar/phase-N.md` |

One combined QA session does the smoke and functional checks and writes the verdict, so a default run writes no separate smoke or functional files. `turkeycode gate qa-smoke` and `qa-functional` remain for the older four-session flow. A run that uses up its QA attempts exits with code 75.

## Troubleshooting

**Build seems stuck?** Check `build.log` or run `turkeycode status`. Each QA cycle can take a few minutes — up to 3 cycles per phase is normal.

**"Claude not found" error?** Make sure Claude Code is installed: `npm install -g @anthropic-ai/claude-code` then `claude login`. (On another backend, preflight prints that CLI's install and setup hints instead.)

**`npm install -g turkeycode` fails with `EACCES`?** Your user cannot write to npm's global folder. Run `npx turkeycode run "..."` instead, or see the note under [Install](#install).

**QA keeps failing?** QA only fails on blockers; warnings never fail a default run. Read `.turkey/qa/phase-N/verdict-M.json` for what it objected to. If the objections are about screenshots of a sign-in page, see [Visual QA Behind Sign-In](#-visual-qa-behind-sign-in).

**Process killed on disconnect?** Detach the build properly. See [Spawning Long-Running Builds](#spawning-long-running-builds) for Linux and macOS.

**Need to start over?** `turkeycode reset --force` clears the run: state, the plan, and the phases, qa, reviews and polish folders. It keeps your spec and scope files, persona, audit log and screenshots, and never touches your code or branches. To start a different job in the same folder, pass `--spec <file>`, or delete `.turkey/`.

**Running a new spec in a folder that already has a plan?** `turkeycode run --spec <file>` notices that the plan on disk was made from a different spec, discards it and plans again. This needs a spec file: a different bare description on a run that is under way continues the old plan. `resume` never re-plans.

## Contributing

PRs welcome. The orchestrator is intentionally simple — it's a deterministic loop, not an AI agent. Keep it that way.

- **Prompts:** `src/prompts/` — the build, QA, and planning instructions
- **Gates:** `src/gates.ts` — artifact validation logic
- **Orchestrator:** `src/orchestrator.ts` — the main loop
- **Scope:** `src/prompts/scope.ts` + `src/scope-session.ts` — the converge-first correction loop
- **Tests:** `npm test`

Please include tests for new features.

## License

MIT

---

[turkeycode.ai](https://turkeycode.ai) · Built with <🦃/> by [@rangerchaz](https://github.com/rangerchaz)


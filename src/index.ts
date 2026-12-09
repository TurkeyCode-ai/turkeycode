#!/usr/bin/env node

/**
 * turkeycode CLI
 * Phase-based orchestrator for Claude Code build workflows
 */

import { PROJECT_TYPES } from './detect-project-type';
import { resolve } from 'path';

import { Command } from 'commander';
import { appendFileSync, mkdirSync, existsSync, readFileSync } from 'fs';
import { join } from 'path';
import { createOrchestrator } from './orchestrator';
import { loadState, resetState, canResume } from './state';
import { createGates } from './gates';
import { holdRunLockOrExit } from './run-lock';
import { summarizeAuditLog, formatRunSummary } from './run-summary';
import { runScopeSession } from './scope-session';
import {
  setStrictQA,
  SPECS_FILE,
  SCOPE_DONE,
  SCOPE_DECISIONS_FILE,
  AUDIT_LOG,
} from './constants';
import { resolveBackendId, setActiveBackend } from './agents';

/** --simulate and its two numbers, checked once for `run` and `resume`. */
function simulateOptions(options: { simulate?: boolean; simulateLoop?: boolean; simulateRuns?: string; simulateBudgetUsd?: string }): {
  simulate: boolean; simulateLoop: boolean; simulateRuns?: number; simulateBudgetUsd?: number;
} {
  const simulateRuns = options.simulateRuns === undefined ? undefined : Number(options.simulateRuns);
  const simulateBudgetUsd = options.simulateBudgetUsd === undefined ? undefined : Number(options.simulateBudgetUsd);
  if (simulateRuns !== undefined && (!Number.isInteger(simulateRuns) || simulateRuns < 1 || simulateRuns > 40)) {
    console.error(`❌ --simulate-runs must be a whole number from 1 to 40 (got "${options.simulateRuns}").`);
    process.exit(1);
  }
  if (simulateBudgetUsd !== undefined && !(simulateBudgetUsd > 0)) {
    console.error(`❌ --simulate-budget-usd must be a number above 0 (got "${options.simulateBudgetUsd}").`);
    process.exit(1);
  }
  // Giving a number means you want the simulation.
  const simulateLoop = !!options.simulateLoop;
  const simulate = !!options.simulate || simulateLoop || simulateRuns !== undefined || simulateBudgetUsd !== undefined;
  return { simulate, simulateLoop, simulateRuns, simulateBudgetUsd };
}

/**
 * Resolve and activate the agent backend for this command.
 * Precedence: --agent flag > TURKEYCODE_AGENT > state.json pin > claude.
 * Exits with the registry's error on an unknown id or a resume conflict.
 */
function activateAgent(cliFlag: string | undefined, stateAgent?: string): void {
  try {
    const spec = setActiveBackend(resolveBackendId({ cliFlag, stateAgent }));
    if (spec.id !== 'claude') {
      console.log(`Agent backend: ${spec.displayName} (${spec.id})`);
      console.log('');
    }
  } catch (err) {
    console.error(`❌ ${(err as Error).message}`);
    process.exit(1);
  }
}

/**
 * Write a fatal error to .turkey/fatal.log via fs. console output can be lost when
 * stdout is buffered/redirected under a parent harness, but fs writes survive — so
 * this is the reliable record of why a long autonomous run died.
 */
function logFatal(context: string, err: unknown): void {
  try {
    mkdirSync('.turkey', { recursive: true });
    const e = err as any;
    const detail = e?.stack || e?.message || String(err);
    appendFileSync(join('.turkey', 'fatal.log'), `\n[${new Date().toISOString()}] FATAL (${context}):\n${detail}\n`);
  } catch { /* best effort */ }
}

// Catch anything that escapes the command handlers (async rejections, etc.).
process.on('uncaughtException', (err) => { logFatal('uncaughtException', err); console.error('uncaughtException:', err); process.exit(1); });
process.on('unhandledRejection', (err) => { logFatal('unhandledRejection', err); console.error('unhandledRejection:', err); process.exit(1); });

// Read the version from package.json so `--version` never drifts from the published package.
const CLI_VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8')).version as string;
  } catch {
    return '0.0.0';
  }
})();

const program = new Command();

program
  .name('turkeycode')
  .description('Phase-based orchestrator for Claude Code build workflows')
  .version(CLI_VERSION);

// ==================== RUN COMMAND ====================
program
  .command('run')
  .description('Run the full orchestration loop (a bare description auto-enters the interactive scope loop first on a TTY; skip with --spec)')
  .argument('<description>', 'Project description')
  .option('-j, --jira <project>', 'Opt in to Jira tracking with this project key (Jira is off by default; or set JIRA_ENABLED=1)')
  .option('-g, --github <repo>', 'GitHub repo (owner/repo)')
  .option('-s, --spec <file>', 'Spec file path')
  .option('--persona <file>', 'Operating-manual persona the scope agent embodies (else ./.turkey/persona.md or ~/.turkeycode/persona.md)')
  .option('-v, --verbose', 'Verbose output')
  .option('-w, --allow-warnings', 'Allow warnings in QA (only blockers must be zero)')
  .option('--no-push', 'Skip git push (use for local-only repos or no_push remotes)')
  .option('--no-pr', 'Skip gh pr create (implied by --no-push)')
  .option('--aar', 'Generate a per-phase After-Action Report (extra LLM session per phase; off by default)')
  .option('--simulate', 'After the build, simulated visitors use the app and it is scored against the spec (report only; needs the sdd-engine package)')
  .option('--simulate-loop', 'After simulating, revise the app and simulate again; a change is kept only if the score improved and the build still passes (opt-in)')
  .option('--simulate-runs <n>', 'Visits per visitor and screen size for --simulate (default 10)')
  .option('--simulate-budget-usd <n>', 'Spend cap on simulations, at list prices (default 5, or 20 for the whole --simulate-loop)')
  .option('--strict-phases', 'Gate every phase on ZERO warnings (old behavior). Disables the end-of-build polish pass.')
  .option('--type <type>', `Force project type (skips auto-detection): ${PROJECT_TYPES.filter(t => t !== 'unknown').join(', ')}`)
  .option('--base <branch>', 'Base branch override (e.g. develop). Defaults to detected main/master.')
  .option('--feature <branch>', 'Feature branch — phase branches branch off this and merge back into it; the base branch stays untouched. Required for established gitflow repos.')
  .option('-a, --agent <id>', 'Agent backend: claude (default), codex, gemini, opencode, or an id from ~/.turkeycode/agents.yaml (or set TURKEYCODE_AGENT)')
  .action(async (description: string, options) => {
    console.log('');
    console.log('╔══════════════════════════════════════════════════════════╗');
    console.log('║                 TURKEYCODE ORCHESTRATOR                  ║');
    console.log('║                                                          ║');
    console.log('║  Phase-based builds. Parallel QA. Hard gates.           ║');
    console.log('╚══════════════════════════════════════════════════════════╝');
    console.log('');

    // `run` can be continuing an existing build — honor its agent pin.
    activateAgent(options.agent, canResume() ? loadState().agent : undefined);

    // Warning policy (three modes):
    //  - default        → defer warnings: blockers-only per phase + end-of-build polish pass
    //  - --strict-phases → ZERO warnings gated at every phase (old behavior), no polish
    //  - --allow-warnings→ blockers-only per phase, warnings left as-is (no polish)
    const strictPhases = options.strictPhases === true;
    const allowWarnings = options.allowWarnings === true;
    setStrictQA(strictPhases);
    const polish = !strictPhases && !allowWarnings;
    if (strictPhases) {
      console.log('Warning policy: STRICT — every phase gated on ZERO warnings');
    } else if (allowWarnings) {
      console.log('Warning policy: RELAXED — blockers only, warnings left as-is (no polish)');
    } else {
      console.log('Warning policy: DEFER — blockers-only per phase, warnings cleaned in a final polish pass');
    }
    console.log('');

    // Validate --type if provided (forces project type for greenfield builds).
    const VALID_TYPES: readonly string[] = PROJECT_TYPES;
    let projectType: any = undefined;
    if (options.type) {
      if (!VALID_TYPES.includes(options.type)) {
        console.error(`Invalid --type "${options.type}". Valid: ${VALID_TYPES.join(', ')}`);
        process.exit(1);
      }
      projectType = options.type;
      console.log(`Project type forced: ${projectType}`);
      console.log('');
    }

    // commander negates: --no-push sets options.push = false
    const noPush = options.push === false;
    const noPr = noPush || options.pr === false;

    // Auto-scope: a bare description with no confirmed spec drops into the interactive
    // correction loop first (so `run` asks questions before building), then proceeds to
    // research → plan → build off the emitted specs.md. Skipped when:
    //   - an explicit --spec was passed (the human already supplied intent),
    //   - the description is itself a spec file path (`run prompt.md`),
    //   - a prior `turkeycode scope` already confirmed a spec (SCOPE_DONE + specs.md),
    //   - stdin is not a TTY (CI/piped) — falls through to autonomous research so
    //     automation never hangs waiting on input.
    const descriptionIsSpecFile =
      /\.(md|txt)$/i.test(description) && existsSync(description);
    const alreadyScoped = existsSync(SCOPE_DONE) && existsSync(SPECS_FILE);
    const wantScope = !options.spec && !descriptionIsSpecFile && !alreadyScoped;

    if (options.persona && !existsSync(options.persona)) {
      console.error(`Persona file not found: ${options.persona}`);
      process.exit(1);
    }

    if (wantScope) {
      if (process.stdin.isTTY) {
        console.log('No confirmed scope found — let\'s converge on what to build first.');
        console.log('I\'ll restate what I think you want; correct me. Confirm (e.g. "yes, ship it") to start the build.');
        console.log('Type "abort" to quit without building.');
        console.log('');

        const { emitted, aborted } = await runScopeSession({
          description,
          verbose: options.verbose === true,
          personaPath: options.persona,
        });

        if (aborted) {
          console.log('\nScope aborted — nothing built.');
          process.exit(1);
        }
        if (!emitted) {
          console.log('\nScope ended without a confirmation — nothing built.');
          console.log('Re-run `turkeycode run` (or `turkeycode scope`) to continue.');
          process.exit(1);
        }
        console.log('\n✓ Scope confirmed — starting the build.\n');
      } else {
        console.log('No confirmed scope and stdin is not a TTY — skipping interactive scope.');
        console.log('Tip: run `turkeycode scope "<description>"` first for an interactive spec.');
        console.log('Proceeding with autonomous research.');
        console.log('');
      }
    }

    // One run per folder: a second orchestrator here would repeat every session.
    holdRunLockOrExit(process.cwd(), 'run');

    const orchestrator = createOrchestrator({
      verbose: options.verbose,
      jiraProject: options.jira,
      githubRepo: options.github,
      specFile: options.spec,
      noPush,
      noPr,
      aar: options.aar,
      polish,
      projectType,
      ...simulateOptions(options),
      base: options.base,
      feature: options.feature
    });

    try {
      await orchestrator.run(description, {
        jiraProject: options.jira,
        githubRepo: options.github,
        specFile: options.spec,
        noPush,
        noPr,
        aar: options.aar,
        projectType,
        polish,
        // `run` always means "build this spec" — if the project is already complete,
        // re-plan a new iteration rather than silently no-op'ing. (`resume` does not set this.)
        replanIfComplete: true,
        base: options.base,
        feature: options.feature
      });
    } catch (err) {
      logFatal('orchestration', err);
      console.error('Orchestration failed:', err);
      process.exit(1);
    }
  });

// ==================== STATUS COMMAND ====================
program
  .command('status')
  .description('Show current orchestration status')
  .action(() => {
    const state = loadState();

    console.log('');
    console.log('=== ORCHESTRATION STATUS ===');
    console.log('');
    console.log(`Project: ${state.projectDescription || '(not set)'}`);
    if (state.agent) console.log(`Agent: ${state.agent}`);
    console.log(`Phase: ${state.currentPhase}`);
    if (state.projectType) console.log(`Type: ${state.projectType}${state.projectTypeGuessed ? ' (guess, until the plan says)' : ''}`);
    console.log('');

    if (state.buildPhases.length > 0) {
      console.log(`Build Phases: ${state.completedPhases.length}/${state.buildPhases.length} completed`);
      console.log(`Current Build Phase: ${state.currentBuildPhaseNumber}`);
      console.log('');

      console.log('Phases:');
      for (const phase of state.buildPhases) {
        const icon = phase.status === 'done' ? '✓' :
                     phase.status === 'building' ? '⇒' :
                     phase.status === 'qa' ? '?' :
                     phase.status === 'fixing' ? '!' : ' ';
        console.log(`  [${icon}] Phase ${phase.number}: ${phase.name} (${phase.status})`);
        if (phase.buildAttempts > 0) {
          console.log(`      Build attempts: ${phase.buildAttempts}, QA attempts: ${phase.qaAttempts}`);
        }
        if (phase.lastQaVerdict) {
          console.log(`      Last QA verdict: ${phase.lastQaVerdict}`);
        }
      }
    }

    console.log('');
    console.log(`QA Attempts: ${state.qaAttempts}`);
    console.log(`Last QA Verdict: ${state.lastQaVerdict || '(none)'}`);
    console.log('');

    if (Object.keys(state.tech).length > 0) {
      console.log('Tech Context:');
      console.log(`  Backend: ${state.tech.backend || '(not set)'}`);
      console.log(`  Frontend: ${state.tech.frontend || '(not set)'}`);
      console.log(`  Database: ${state.tech.database || '(not set)'}`);
    }

    // Where the most recent run spent its time, tokens and money so far.
    // Useful mid-run and after a failed run, which never prints its own.
    const summary = summarizeAuditLog(AUDIT_LOG);
    if (summary.total.sessions > 0) {
      console.log('');
      for (const line of formatRunSummary(summary)) console.log(line);
    }

    console.log('');
    console.log(`Started: ${state.startedAt}`);
    console.log(`Updated: ${state.lastUpdatedAt}`);
    console.log('');
  });

// ==================== RESET COMMAND ====================
program
  .command('reset')
  .description('Reset orchestration state')
  .option('-f, --force', 'Force reset without confirmation')
  .action((options) => {
    if (!options.force) {
      console.log('This will reset all orchestration state.');
      console.log('Use --force to confirm.');
      process.exit(1);
    }

    resetState();
    console.log('Orchestration state reset.');
  });

// ==================== SCOPE COMMAND ====================
// Interactive "How I Scope" correction loop. Produces .turkey/reference/specs.md
// (the intent spec the build pipeline consumes) before any code is written.
program
  .command('scope')
  .description('Interactively scope a build into a spec (reflect-and-correct loop) before running')
  .argument('<description>', 'One-line description of what to build')
  .option('-s, --spec <file>', 'Seed spec/notes file to start the working model from')
  .option('--persona <file>', 'Operating-manual persona the scope agent embodies (else ./.turkey/persona.md or ~/.turkeycode/persona.md)')
  .option('--model <model>', 'Override the model used for the scoping agent')
  .option('-a, --agent <id>', 'Agent backend: claude (default), codex, gemini, opencode, or an id from ~/.turkeycode/agents.yaml (or set TURKEYCODE_AGENT)')
  .option('-v, --verbose', 'Stream the underlying session output')
  .action(async (description: string, options) => {
    activateAgent(options.agent);
    console.log('');
    console.log('╔══════════════════════════════════════════════════════════╗');
    console.log('║                    SCOPE  (How I Scope)                  ║');
    console.log('║                                                          ║');
    console.log('║  I restate what I think you want. You correct me.        ║');
    console.log('║  The spec falls out when corrections peter out.          ║');
    console.log('╚══════════════════════════════════════════════════════════╝');
    console.log('');
    console.log('Type your correction after each restatement.');
    console.log('Confirm (e.g. "yes, ship it") to emit the spec. Type "abort" to quit without saving.');
    console.log('');

    let seedSpec: string | undefined;
    if (options.spec) {
      if (!existsSync(options.spec)) {
        console.error(`Seed spec not found: ${options.spec}`);
        process.exit(1);
      }
      seedSpec = readFileSync(options.spec, 'utf-8');
    }

    if (options.persona && !existsSync(options.persona)) {
      console.error(`Persona file not found: ${options.persona}`);
      process.exit(1);
    }

    const { emitted, aborted } = await runScopeSession({
      description,
      seedSpec,
      model: options.model,
      verbose: options.verbose === true,
      personaPath: options.persona,
    });

    console.log('');
    if (aborted) {
      console.log('Scope aborted — no spec written.');
      process.exit(1);
    }

    if (!emitted) {
      console.log('Scope ended without an explicit confirmation — no spec written.');
      console.log('Re-run `turkeycode scope` to continue.');
      process.exit(1);
    }

    // Verify the emit actually produced a usable spec.
    const gate = createGates().checkScope();
    if (!gate.passed) {
      console.error(`\nScope emit incomplete: ${gate.message}`);
      for (const a of gate.artifacts.filter((x) => !x.valid)) {
        console.error(`  ✗ ${a.name}: ${a.validationError}`);
      }
      process.exit(1);
    }

    console.log('✓ Scope confirmed. Spec written:');
    console.log(`    ${SPECS_FILE}            (intent spec — feeds research → plan → build)`);
    console.log(`    ${SCOPE_DECISIONS_FILE}  (decisions + corrections)`);
    console.log('');
    console.log('Next:');
    console.log(`    turkeycode run "${description}"`);
    console.log('    (it picks up the scoped spec automatically)');
    console.log('');
  });

// ==================== GATE COMMAND ====================
program
  .command('gate')
  .description('Check a specific gate')
  .argument('<gate>', 'Gate to check (scope, research, plan, phase-build, qa-smoke, qa-functional, qa-visual, qa-verdict, code-review, aar)')
  .option('-p, --phase <number>', 'Phase number (for phase-specific gates)', '1')
  .option('-a, --attempt <number>', 'Attempt number (for QA gates)', '1')
  .action((gate: string, options) => {
    const gates = createGates();
    const phaseNumber = parseInt(options.phase, 10);
    const attempt = parseInt(options.attempt, 10);

    let result;

    switch (gate) {
      case 'scope':
        result = gates.checkScope();
        break;
      case 'research':
        result = gates.checkResearch();
        break;
      case 'plan':
        result = gates.checkPlan();
        break;
      case 'phase-build':
        result = gates.checkPhaseBuild(phaseNumber);
        break;
      case 'qa-smoke':
        result = gates.checkQaSmoke(phaseNumber, attempt);
        break;
      case 'qa-functional':
        result = gates.checkQaFunctional(phaseNumber, attempt);
        break;
      case 'qa-visual':
        result = gates.checkQaVisual(phaseNumber, attempt);
        break;
      case 'qa-verdict':
        result = gates.checkQaVerdict(phaseNumber, attempt);
        break;
      case 'code-review':
        result = gates.checkCodeReview(phaseNumber);
        break;
      case 'aar':
        result = gates.checkAAR(phaseNumber);
        break;
      default:
        console.error(`Unknown gate: ${gate}`);
        console.log('Available gates: scope, research, plan, phase-build, qa-smoke, qa-functional, qa-visual, qa-verdict, code-review, aar');
        process.exit(1);
    }

    console.log('');
    console.log(`=== GATE: ${result.gate} ===`);
    console.log(`Status: ${result.passed ? 'PASSED' : 'FAILED'}`);
    console.log(`Time: ${result.timestamp}`);
    console.log('');

    for (const artifact of result.artifacts) {
      const status = artifact.valid ? '✓' : '✗';
      console.log(`  ${status} ${artifact.name}`);
      console.log(`    Path: ${artifact.path}`);
      console.log(`    Exists: ${artifact.exists}`);
      console.log(`    Valid: ${artifact.valid}`);
      if (artifact.validationError) {
        console.log(`    Error: ${artifact.validationError}`);
      }
    }

    console.log('');
    process.exit(result.passed ? 0 : 1);
  });

// ==================== RESUME COMMAND ====================
program
  .command('resume')
  .description('Resume from current state')
  .option('-v, --verbose', 'Verbose output')
  .option('-w, --allow-warnings', 'Allow warnings in QA (only blockers must be zero)')
  .option('--aar', 'Generate a per-phase After-Action Report (extra LLM session per phase; off by default)')
  .option('--simulate', 'After the build, simulated visitors use the app and it is scored against the spec (report only; needs the sdd-engine package)')
  .option('--simulate-loop', 'After simulating, revise the app and simulate again; a change is kept only if the score improved and the build still passes (opt-in)')
  .option('--simulate-runs <n>', 'Visits per visitor and screen size for --simulate (default 10)')
  .option('--simulate-budget-usd <n>', 'Spend cap on simulations, at list prices (default 5, or 20 for the whole --simulate-loop)')
  .option('--strict-phases', 'Gate every phase on ZERO warnings (old behavior). Disables the end-of-build polish pass.')
  .option('--no-push', 'Skip git push (use for local-only repos or no_push remotes)')
  .option('--no-pr', 'Skip gh pr create (implied by --no-push)')
  .option('--base <branch>', 'Base branch override (seed/override; persisted to state)')
  .option('--feature <branch>', 'Feature branch (seed/override; persisted to state)')
  .option('-a, --agent <id>', 'Agent backend (must match the agent the run started with)')
  .action(async (options) => {
    if (!canResume()) {
      console.log('Nothing to resume. Use "turkeycode run" to start.');
      process.exit(1);
    }

    // Resume on the agent the run started with; an explicit conflicting
    // --agent/TURKEYCODE_AGENT is a hard error inside activateAgent.
    activateAgent(options.agent, loadState().agent);

    // Warning policy — mirror the `run` command (default: defer + polish).
    const strictPhases = options.strictPhases === true;
    const allowWarnings = options.allowWarnings === true;
    setStrictQA(strictPhases);
    const polish = !strictPhases && !allowWarnings;
    if (strictPhases) {
      console.log('Warning policy: STRICT — every phase gated on ZERO warnings');
    } else if (allowWarnings) {
      console.log('Warning policy: RELAXED — blockers only, warnings left as-is (no polish)');
    } else {
      console.log('Warning policy: DEFER — blockers-only per phase, warnings cleaned in a final polish pass');
    }

    const state = loadState();
    console.log(`Resuming from phase: ${state.currentPhase}`);
    console.log(`Build Phase: ${state.currentBuildPhaseNumber}`);
    console.log('');

    // One run per folder: resuming a run that is still alive would double it.
    holdRunLockOrExit(process.cwd(), 'resume');

    const orchestrator = createOrchestrator({
      verbose: options.verbose,
      aar: options.aar,
      polish,
      ...simulateOptions(options),
      noPush: options.push === false,
      noPr: options.pr === false,
      base: options.base,
      feature: options.feature
    });

    try {
      await orchestrator.run(state.projectDescription, { aar: options.aar, polish });
    } catch (err) {
      logFatal('orchestration', err);
      console.error('Orchestration failed:', err);
      process.exit(1);
    }
  });

// ==================== LOGIN COMMAND ====================
program
  .command('login')
  .description('Save the DigitalOcean API token that `deploy` uses (your own account)')
  .option('-t, --token <token>', 'DigitalOcean API token with read and write access')
  .action(async (options) => {
    const { login } = await import('./deploy/auth');
    await login({ token: options.token });
  });

// ==================== RUN-LOCAL COMMAND ====================
program
  .command('run-local')
  .description('Run the current project locally in Docker (the same setup `deploy` uses)')
  .option('-p, --port <port>', 'Local port to expose', '3000')
  .action(async (options) => {
    const { detectProject } = await import('./deploy/detect');
    const { runLocal } = await import('./deploy/run-local');

    const cwd = process.cwd();

    console.log('');
    console.log('╔══════════════════════════════════════════════════════════╗');
    console.log('║                  TURKEY RUN-LOCAL                        ║');
    console.log('╚══════════════════════════════════════════════════════════╝');
    console.log('');

    console.log('Detecting project...');
    let detection;
    try {
      detection = detectProject(cwd);
    } catch (err) {
      console.error(`Detection failed: ${(err as Error).message}`);
      process.exit(1);
    }

    console.log(`  App:    ${detection.name}`);
    console.log(`  Stack:  ${detection.stack}`);

    await runLocal(cwd, detection);
  });

// ==================== SIMULATE COMMAND ====================
program
  .command('simulate')
  .description('Simulated visitors use the built app and it is scored against the spec (report only; needs the sdd-engine package)')
  .option('--runs <n>', 'Visits per visitor and screen size', '10')
  .option('--budget-usd <n>', 'Stop starting new visits once this much is spent, at list prices', '5')
  .option('--regenerate', 'Design the study again from the spec (new visitors, questions and tasks)')
  .option('-e, --env <file>', 'Environment for the throwaway copy of the app (it does not get the project .env)')
  .option('-a, --agent <id>', 'Agent backend for the session that designs the study')
  .option('--verbose', 'Show agent session output')
  .action(async (options) => {
    activateAgent(options.agent, canResume() ? loadState().agent : undefined);
    const { createSpawner } = await import('./spawner');
    const { defaultDeps, renderSummary, runSimulation } = await import('./simulate');
    const { parseEnvFile } = await import('./deploy/droplet');
    const { existsSync, readFileSync } = await import('fs');

    const runs = Number(options.runs);
    const budgetUsd = Number(options.budgetUsd);
    if (!Number.isInteger(runs) || runs < 1 || runs > 40) {
      console.error(`❌ --runs must be a whole number from 1 to 40 (got "${options.runs}").`);
      process.exit(1);
    }
    if (!(budgetUsd > 0)) {
      console.error(`❌ --budget-usd must be a number above 0 (got "${options.budgetUsd}").`);
      process.exit(1);
    }
    let env: Record<string, string> | undefined;
    if (options.env) {
      if (!existsSync(options.env)) {
        console.error(`❌ Env file not found: ${options.env}`);
        process.exit(1);
      }
      env = parseEnvFile(readFileSync(options.env, 'utf-8'));
    }

    console.log('');
    console.log('╔══════════════════════════════════════════════════════════╗');
    console.log('║                  TURKEY SIMULATE                         ║');
    console.log('╚══════════════════════════════════════════════════════════╝');
    console.log('');

    const outcome = await runSimulation(
      process.cwd(),
      { runsPerPersona: runs, budgetUsd, regenerate: options.regenerate, env },
      defaultDeps(createSpawner({ verbose: options.verbose }))
    );

    console.log('');
    if (outcome.status === 'skipped') {
      console.log(`  Simulation skipped. ${outcome.reason}`);
      console.log('');
      return;
    }
    if (outcome.status === 'failed') {
      console.error(`  ❌ Simulation failed. ${outcome.reason}`);
      console.log('');
      process.exit(1);
    }
    for (const line of renderSummary(outcome.report)) console.log(line);
    console.log('');
    console.log(`  Report: ${outcome.markdownPath}`);
    console.log('');
  });

// ==================== AUDIT COMMAND ====================
program
  .command('audit [path]')
  .description('Post-quantum readiness audit: every use of cryptography in a git repository, read-only (output in ~/.turkeycode/audits/)')
  .option('-a, --agent <id>', 'Agent backend for the audit session (and the fix run with --fix)')
  .option('--verbose', 'Show agent session output')
  .option('--fix', 'Fix the latest audit\'s fixable findings with a normal turkeycode run on branch pqc-fix/<run-id>, then audit again')
  .option('--only <priorities>', 'With --fix: which priorities to fix, comma-separated from broken,P1,P2,P3 (default: all four)')
  .option('-y, --yes', 'With --fix: do not ask for confirmation')
  .option('--no-push', 'With --fix: skip git push for the fix run')
  .option('--no-pr', 'With --fix: skip gh pr create for the fix run (implied by --no-push)')
  .addHelpText('after', `
The audit never changes the repository: HEAD and git status are compared before
and after, and any difference fails the audit. It never pushes, opens a pull
request or sends anything to an outside service. Findings go to
~/.turkeycode/audits/<project>/<run-id>/findings.json, with the report
(README.md and index.html, one static file readable from disk) and plan.md
beside it.

--fix takes the latest audit of the repository and refuses when there is none,
or when HEAD or the working tree differ from what it read (audit again first).
It selects findings that are yours, marked fixable by turkeycode and in --only,
asks before starting (on a TTY, unless --yes), writes a fix spec next to the
audit, runs \`turkeycode run\` in the repository on feature branch
pqc-fix/<run-id>, then audits that branch again and writes fix-result.json and
a 'Fix result' section in the new report. It never migrates signature
algorithms, generates or rotates keys or certificates, or changes vendor- or
platform-owned code or firmware signing.

Exit codes: 0 audit done (with --fix: every selected finding resolved, or
nothing to fix); 1 audit failed, --fix refused, declined or left findings
present; 2 usage error.`)
  .action(async (pathArg: string | undefined, options) => {
    const { existsSync, mkdirSync, statSync } = await import('fs');
    const target = resolve(pathArg ?? process.cwd());
    const usage = options.fix
      ? 'Usage: turkeycode audit --fix [path-to-git-repository] [--only broken,P1,P2,P3] [--yes]'
      : 'Usage: turkeycode audit [path-to-git-repository]';
    if (!options.fix && (options.only !== undefined || options.yes || options.push === false || options.pr === false)) {
      console.error('❌ --only, --yes, --no-push and --no-pr only apply with --fix.');
      console.error(`   ${usage}`);
      process.exit(2);
    }
    if (!existsSync(target) || !statSync(target).isDirectory()) {
      console.error(`❌ Not a folder: ${target}`);
      console.error(`   ${usage}`);
      process.exit(2);
    }
    const { assertAuditableRepo, auditHome, defaultAuditDeps, renderAuditSummary, runAudit } = await import('./audit/index');
    try {
      assertAuditableRepo(target);
    } catch (err) {
      console.error(`❌ ${(err as Error).message}`);
      process.exit(2);
    }
    activateAgent(options.agent);
    // Sessions log to .turkey/ under the current folder: keep that out of the audited repository.
    const home = auditHome(target);
    mkdirSync(home, { recursive: true });
    process.chdir(home);
    const { createSpawner } = await import('./spawner');

    if (options.fix) {
      const { runAuditFix } = await import('./audit/fix');
      console.log('');
      console.log(`  Fixing post-quantum audit findings in ${target}`);
      console.log('');
      const noPush = options.push === false;
      const outcome = await runAuditFix(target, {
        only: options.only,
        yes: options.yes === true,
        noPush,
        noPr: noPush || options.pr === false,
        verbose: options.verbose === true,
        agent: options.agent,
      }, {
        audit: defaultAuditDeps(createSpawner({ verbose: options.verbose })),
        log: line => console.log(line),
        warn: line => console.error(line),
      });
      console.log('');
      if (outcome.status === 'refused') {
        console.error(`  ❌ ${outcome.reason}`);
        if (outcome.exitCode === 2) console.error(`     ${usage}`);
      } else if (outcome.status === 'done') {
        console.log(`  Fix result: ${outcome.resultPath}`);
        if (outcome.reportPaths) console.log(`  Report: ${outcome.reportPaths.html}`);
        if (outcome.exitCode !== 0) console.error(`  ❌ ${outcome.result.stillPresent} of ${outcome.result.selected} selected findings still present${outcome.result.error ? `; ${outcome.result.error}` : ''}.`);
      }
      console.log('');
      process.exit(outcome.exitCode);
    }

    console.log('');
    console.log(`  Auditing ${target} (read-only)`);
    console.log('');
    const outcome = await runAudit(target, defaultAuditDeps(createSpawner({ verbose: options.verbose })), {
      log: line => console.log(line),
    });
    console.log('');
    if (outcome.status === 'failed') {
      console.error(`  ❌ Audit failed. ${outcome.reason}`);
      if (outcome.runDir) console.error(`  Run folder: ${outcome.runDir}`);
      console.log('');
      process.exit(1);
    }
    for (const line of renderAuditSummary(outcome.doc)) console.log(line);
    console.log('');
    console.log(`  Run folder: ${outcome.runDir}`);
    console.log(`  Findings: ${outcome.findingsPath}`);
    console.log(`  Report: ${outcome.reportPaths.html}`);
    console.log(`  Plan: ${outcome.reportPaths.plan}`);
    console.log('');
  });

// ==================== DEPLOY COMMAND ====================
program
  .command('deploy')
  .description('Deploy the current project to a droplet in your own DigitalOcean account')
  .option('-n, --name <name>', 'App name (also the droplet name)')
  .option(
    '-d, --domain <domain>',
    'Serve over HTTPS on this domain (point its A record at the droplet). Repeat it or use commas for more names; they redirect to the first',
    (value: string, previous: string[] = []) => [...previous, value]
  )
  .option('-r, --region <region>', 'DigitalOcean region for a new droplet (default: nyc3)')
  .option('-s, --size <size>', 'Droplet size for a new droplet (default: picked from what the app needs)')
  .option('-e, --env <file>', 'Env file to inject (e.g. .env.production)')
  .option('-y, --yes', 'Create the droplet without asking')
  .action(async (options) => {
    const { requireToken } = await import('./deploy/auth');
    const { DigitalOcean } = await import('./deploy/digitalocean');
    const { detectProject } = await import('./deploy/detect');
    const { deployToDroplet, parseDomains } = await import('./deploy/droplet');

    const cwd = process.cwd();

    console.log('');
    console.log('╔══════════════════════════════════════════════════════════╗');
    console.log('║                  TURKEY DEPLOY                           ║');
    console.log('╚══════════════════════════════════════════════════════════╝');
    console.log('');

    try {
      const domains = parseDomains(options.domain);

      // 1. Whose DigitalOcean account
      const resolved = requireToken();
      const api = new DigitalOcean(resolved.token);
      const account = await api.getAccount();
      console.log(`DigitalOcean account: ${account.email} (token from ${resolved.source})`);
      console.log('');

      // 2. Detect project
      console.log('Detecting project...');
      const detection = detectProject(cwd);
      console.log(`  App:    ${options.name ?? detection.name}`);
      console.log(`  Stack:  ${detection.stack}`);
      if (detection.runtime === 'static' && existsSync(join(cwd, 'package.json'))) {
        console.log('  Note:   package.json found, but it runs no Node server (no build script, no server');
        console.log('          framework, no start script that runs Node), so this deploys as a static site.');
      }
      console.log('');

      // 3. Droplet, upload, build, start
      const result = await deployToDroplet(api, cwd, detection, {
        name: options.name,
        domains,
        region: options.region,
        size: options.size,
        envFile: options.env,
        yes: options.yes,
      });

      console.log('');
      if (result.live) {
        console.log(`  ✅ Live at ${result.url}`);
      } else {
        console.log(`  ⚠️  Deployed, but http://${result.ip} is not answering yet.`);
        console.log(`     Check: turkeycode apps logs ${result.name}`);
      }
      if (domains.length > 0) {
        console.log(`     Point an A record for ${domains.join(' and ')} at ${result.ip}. HTTPS starts once it resolves.`);
      }
      if (domains.length > 1) {
        console.log(`     ${domains.slice(1).join(' and ')} redirect${domains.length > 2 ? '' : 's'} to https://${domains[0]}.`);
      }
      console.log('');
      console.log(`  App:      ${result.name}`);
      console.log(`  Droplet:  ${result.ip}${result.created ? ' (new)' : ''}`);
      console.log(`  Stack:    ${detection.stack}`);
      console.log('');
    } catch (err) {
      console.error(`Deploy failed: ${(err as Error).message}`);
      process.exit(1);
    }
  });

// ==================== DELIVER COMMAND ====================
program
  .command('deliver')
  .description('Deliver a non-web project to your GitHub (CLI, library, desktop, mobile)')
  .option('-n, --name <name>', 'Repository name')
  .option('-d, --description <desc>', 'Repository description')
  .option('--public', 'Create a public repo (default: private)')
  .action(async (options) => {
    const { isGhAuthenticated, getGhUsername, deliverToUserGitHub } = await import('./deploy/github');
    const { detectProjectType } = await import('./detect-project-type');
    const cwd = process.cwd();

    console.log('');
    console.log('╔══════════════════════════════════════════════════════════╗');
    console.log('║                 TURKEY DELIVER                           ║');
    console.log('╚══════════════════════════════════════════════════════════╝');
    console.log('');

    // Check gh auth
    if (!isGhAuthenticated()) {
      console.error('❌ GitHub CLI not authenticated.');
      console.log('   Run: gh auth login');
      process.exit(1);
    }

    const username = getGhUsername();
    console.log(`Authenticated as ${username}`);

    // Detect project
    const projectType = detectProjectType(cwd);
    const { basename } = await import('path');
    const appName = options.name || basename(cwd);

    console.log(`  Project: ${appName}`);
    console.log(`  Type:    ${projectType}`);
    console.log('');

    const result = await deliverToUserGitHub({
      projectDir: cwd,
      appName,
      description: options.description,
      visibility: options.public ? 'public' : 'private',
    });

    if (result.repoUrl) {
      console.log('');
      console.log('╔══════════════════════════════════════════════════════════╗');
      console.log('║  ✅ DELIVERED                                            ║');
      console.log('╚══════════════════════════════════════════════════════════╝');
      console.log('');
      console.log(`  Repo:     ${result.repoUrl}`);
      if (result.releaseUrl) {
        console.log(`  Release:  ${result.releaseUrl}`);
      }
      if (result.artifacts.length > 0) {
        console.log(`  Binaries: ${result.artifacts.length} platform(s)`);
      }
      console.log('');
    }
  });

// ==================== APPS COMMAND ====================
const appsCmd = program
  .command('apps')
  .description('Manage apps deployed to your DigitalOcean account');

async function digitalOceanApi() {
  const { requireToken } = await import('./deploy/auth');
  const { DigitalOcean } = await import('./deploy/digitalocean');
  return new DigitalOcean(requireToken().token);
}

appsCmd
  .command('list', { isDefault: true })
  .description('List all deployed apps')
  .action(async () => {
    const { listApps, printApps } = await import('./deploy/apps');
    try {
      printApps(await listApps(await digitalOceanApi()));
    } catch (err) {
      console.error(`Failed to list apps: ${(err as Error).message}`);
      process.exit(1);
    }
  });

appsCmd
  .command('status [app-name]')
  .description('Show droplet status')
  .action(async (appName?: string) => {
    const { listApps, printApps, getAppStatus } = await import('./deploy/apps');
    try {
      const api = await digitalOceanApi();
      printApps(appName ? [await getAppStatus(api, appName)] : await listApps(api));
    } catch (err) {
      console.error(`Failed to get status: ${(err as Error).message}`);
      process.exit(1);
    }
  });

appsCmd
  .command('logs <app-name>')
  .description('Show recent container logs for an app')
  .option('-n, --lines <number>', 'Number of log lines', '100')
  .action(async (appName: string, options) => {
    const { getAppLogs } = await import('./deploy/apps');
    try {
      const logs = await getAppLogs(await digitalOceanApi(), appName, parseInt(options.lines, 10));
      console.log(logs.trim() ? logs.trimEnd() : 'No logs found.');
    } catch (err) {
      console.error(`Failed to get logs: ${(err as Error).message}`);
      process.exit(1);
    }
  });

appsCmd
  .command('delete <app-name>')
  .description('Destroy an app\'s droplet')
  .option('-f, --force', 'Skip confirmation')
  .action(async (appName: string, options) => {
    const { deleteApp } = await import('./deploy/apps');

    if (!options.force) {
      console.log(`This destroys the droplet for '${appName}' and everything on it, including its database.`);
      console.log(`Use --force to confirm.`);
      process.exit(1);
    }

    try {
      await deleteApp(await digitalOceanApi(), appName);
      console.log(`✅ Deleted ${appName}`);
    } catch (err) {
      console.error(`Failed to delete app: ${(err as Error).message}`);
      process.exit(1);
    }
  });

// ==================== RUN-TICKET COMMAND ====================
program
  .command('run-ticket')
  .description('Run a single Jira ticket: triage it, then research (non-coding) or build + push branches (coding)')
  .argument('<key>', 'Jira ticket key (e.g. PROJ-123)')
  .option('-v, --verbose', 'Verbose output')
  .option('--manifest <path>', 'Override the repos.yaml manifest path')
  .option('--mcp-config <path>', 'Override the MCP config path (else uses TURKEYCODE_MCP_CONFIG)')
  .option('-a, --agent <id>', 'Agent backend: claude (default), codex, gemini, opencode, or an id from ~/.turkeycode/agents.yaml (or set TURKEYCODE_AGENT)')
  .option('--triage-only', 'Stop after triage. No branches cut, no build session, no Jira comment/worklog.')
  .option('--build-model <model>', 'Model for the build session (e.g. opus)')
  .option('--deep', 'Deep tier: plan session before the build, then review → fix rounds before pushing')
  .option('--review-rounds <n>', 'Deep tier: max review → fix rounds (default 2)')
  .option(
    '--base-local <ref>',
    'Cut the ticket branch from a LOCAL ref and rebase onto it instead of origin/<base> (no fetch). ' +
      '<ref> applies to every scoped repo where it exists (others keep origin/<base>); ' +
      'use <repoPath>=<ref>[,<repoPath>=<ref>] to pin per repo',
  )
  .option('--no-push', 'Stop after review/fix + rebase: leave the branch local, print branch + SHA per repo, skip push and the Jira transition')
  .option('--build-timeout <minutes>', 'Build-session time limit in minutes (default 90, or TURKEYCODE_BUILD_TIMEOUT_MIN)')
  .action(async (key: string, options) => {
    activateAgent(options.agent);
    const buildTimeoutMin = options.buildTimeout != null ? Number(options.buildTimeout) : undefined;
    if (buildTimeoutMin != null && (!Number.isInteger(buildTimeoutMin) || buildTimeoutMin < 1)) {
      console.error(`❌ --build-timeout must be a positive whole number of minutes (got "${options.buildTimeout}").`);
      process.exit(1);
    }
    const reviewRounds = options.reviewRounds != null ? Number(options.reviewRounds) : undefined;
    if (reviewRounds != null && (!Number.isInteger(reviewRounds) || reviewRounds < 1)) {
      console.error(`❌ --review-rounds must be a positive integer (got "${options.reviewRounds}").`);
      process.exit(1);
    }
    const { createTicketOrchestrator } = await import('./ticket-orchestrator');
    try {
      const orch = createTicketOrchestrator({
        verbose: options.verbose,
        manifestPath: options.manifest,
        mcpConfig: options.mcpConfig,
        triageOnly: options.triageOnly,
        buildModel: options.buildModel,
        deep: options.deep,
        reviewRounds,
        baseLocal: options.baseLocal,
        // commander maps --no-push to `push: false` (default true)
        noPush: options.push === false,
        buildTimeoutMin,
      });
      await orch.runTicket(key);
      console.log('');
      console.log(`✅ Ticket ${key} ${options.triageOnly ? 'triage' : 'run'} complete.`);
    } catch (err) {
      console.error(`❌ Ticket run failed: ${(err as Error).message}`);
      process.exit(1);
    }
  });

// ==================== STORY COMMAND ====================
program
  .command('story')
  .description('Bug/story mode: turn a prompt into a points-estimated Jira ticket (auto bug-vs-story), burn down its epic, then run it')
  .argument('<prompt>', 'What to build or fix, in plain language')
  .option('-e, --epic <key>', 'Parent epic key (omit to pick from a list; links the ticket and reports burndown)')
  .option('--bug', 'Force issue type Bug')
  .option('--story', 'Force issue type Story')
  .option('--points <n>', 'Override the estimated story points')
  .option('--budget <n>', 'Override the epic point budget used for burndown')
  .option('--dry-run', 'Estimate only. Do not create the ticket or run anything.')
  .option('--no-run', 'Create + point the ticket, but skip the ticket-run flow')
  .option('--triage-only', 'Create the ticket, then stop after triage (no branches/build)')
  .option('-v, --verbose', 'Verbose output')
  .option('--manifest <path>', 'Override the repos.yaml manifest path')
  .option('--mcp-config <path>', 'Override the MCP config path (else uses TURKEYCODE_MCP_CONFIG)')
  .option('-a, --agent <id>', 'Agent backend: claude (default), codex, gemini, opencode, or an id from ~/.turkeycode/agents.yaml (or set TURKEYCODE_AGENT)')
  .action(async (prompt: string, options) => {
    activateAgent(options.agent);
    if (options.bug && options.story) {
      console.error('❌ Pass at most one of --bug / --story.');
      process.exit(1);
    }
    const forceType = options.bug ? 'Bug' : options.story ? 'Story' : undefined;

    const points = options.points != null ? Number(options.points) : undefined;
    if (points != null && !Number.isFinite(points)) {
      console.error(`❌ --points must be a number (got "${options.points}").`);
      process.exit(1);
    }
    const budget = options.budget != null ? Number(options.budget) : undefined;
    if (budget != null && !Number.isFinite(budget)) {
      console.error(`❌ --budget must be a number (got "${options.budget}").`);
      process.exit(1);
    }

    // Resolve the epic. If none was passed and we're interactive, list epics and
    // let the user pick (or Enter to skip). Non-TTY/dry-run skip the picker so CI
    // and estimate-only runs never block on a prompt.
    let epicKey: string | undefined = options.epic;
    if (!epicKey && !options.dryRun) {
      const { createJiraClient, isJiraConfigured } = await import('./jira');
      if (isJiraConfigured() && process.env.JIRA_PROJECT && process.stdin.isTTY) {
        const jira = createJiraClient();
        const epics = await jira.searchEpics();
        if (epics.length === 0) {
          console.log(`[story] No open epics in ${process.env.JIRA_PROJECT} — creating a standalone ticket.`);
        } else {
          console.log('');
          console.log(`Epics in ${process.env.JIRA_PROJECT} (${epics.length}):`);
          console.log('');
          epics.forEach((e, i) => {
            const idx = String(i + 1).padStart(2, ' ');
            const key = e.key.padEnd(12, ' ');
            const pts = (e.points != null ? `(${e.points} pts)` : '(unpointed)').padEnd(12, ' ');
            const status = `[${e.status}]`.padEnd(16, ' ');
            console.log(`${idx}. ${key} ${pts} ${status} ${e.summary}`);
          });
          console.log('');
          const answer = await promptLine('Pick an epic by number (or Enter for no epic): ');
          const trimmed = answer.trim();
          if (trimmed) {
            const pick = parseInt(trimmed, 10);
            if (!Number.isInteger(pick) || pick < 1 || pick > epics.length) {
              console.error(`Invalid selection: ${answer}`);
              process.exit(1);
            }
            epicKey = epics[pick - 1].key;
            console.log(`[story] Epic: ${epicKey}`);
          } else {
            console.log(`[story] No epic — creating a standalone ticket.`);
          }
        }
      }
    }

    const { createStoryOrchestrator } = await import('./story-orchestrator');
    try {
      const orch = createStoryOrchestrator({
        verbose: options.verbose,
        mcpConfig: options.mcpConfig,
      });
      await orch.createAndRun(prompt, {
        forceType,
        pointsOverride: points,
        epicKey,
        budgetOverride: budget,
        dryRun: options.dryRun,
        run: options.run, // commander sets this false when --no-run is passed
        triageOnly: options.triageOnly,
        verbose: options.verbose,
        manifestPath: options.manifest,
        mcpConfig: options.mcpConfig,
      });
      console.log('');
      console.log(`✅ Story flow complete.`);
    } catch (err) {
      console.error(`❌ Story flow failed: ${(err as Error).message}`);
      process.exit(1);
    }
  });

// ==================== MY-TICKETS COMMAND ====================
program
  .command('my-tickets')
  .description('List Jira tickets assigned to you, then pick one to run')
  .option('-v, --verbose', 'Verbose output')
  .option('--include-done', 'Include tickets in the Done status category')
  .option('-k, --key <key>', 'Skip the picker and run the given key directly')
  .option('--manifest <path>', 'Override the repos.yaml manifest path')
  .option('--mcp-config <path>', 'Override the MCP config path (else uses TURKEYCODE_MCP_CONFIG)')
  .option('--triage-only', 'Stop after triage. No branches cut, no build session, no Jira comment/worklog.')
  .action(async (options) => {
    const { createJiraClient, isJiraConfigured } = await import('./jira');
    const { createTicketOrchestrator } = await import('./ticket-orchestrator');
    if (!isJiraConfigured()) {
      console.error('Jira is not configured. Set JIRA_HOST, JIRA_EMAIL, JIRA_TOKEN.');
      process.exit(1);
    }

    let chosenKey: string | undefined = options.key;

    if (!chosenKey) {
      const jira = createJiraClient();
      const tickets = await jira.searchAssignedToMe({ includeDone: options.includeDone });
      if (tickets.length === 0) {
        console.log('No tickets assigned to you.');
        return;
      }

      console.log('');
      console.log(`Tickets assigned to you (${tickets.length}):`);
      console.log('');
      tickets.forEach((t, i) => {
        const idx = String(i + 1).padStart(2, ' ');
        const key = t.key.padEnd(12, ' ');
        const status = `[${t.status}]`.padEnd(16, ' ');
        console.log(`${idx}. ${key} ${status} ${t.summary}`);
      });
      console.log('');

      const answer = await promptLine('Pick a ticket by number (or Enter to cancel): ');
      if (!answer.trim()) {
        console.log('Cancelled.');
        return;
      }
      const pick = parseInt(answer.trim(), 10);
      if (!Number.isInteger(pick) || pick < 1 || pick > tickets.length) {
        console.error(`Invalid selection: ${answer}`);
        process.exit(1);
      }
      chosenKey = tickets[pick - 1].key;
    }

    try {
      const orch = createTicketOrchestrator({
        verbose: options.verbose,
        manifestPath: options.manifest,
        mcpConfig: options.mcpConfig,
        triageOnly: options.triageOnly,
      });
      await orch.runTicket(chosenKey);
      console.log('');
      console.log(`✅ Ticket ${chosenKey} ${options.triageOnly ? 'triage' : 'run'} complete.`);
    } catch (err) {
      console.error(`❌ Ticket run failed: ${(err as Error).message}`);
      process.exit(1);
    }
  });

function promptLine(question: string): Promise<string> {
  return new Promise((resolve) => {
    const readline = require('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (answer: string) => {
      rl.close();
      resolve(answer);
    });
  });
}

program.parse(process.argv);

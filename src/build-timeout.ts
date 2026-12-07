import { PHASE_BUILD_TIMEOUT_MS, QA_TIMEOUT_MS } from './constants';

// One build-session limit for both modes: ticket runs (`turkeycode ticket --build-timeout`) and
// phase runs (`turkeycode run` / `resume`), which read TURKEYCODE_BUILD_TIMEOUT_MIN. A large
// phase on a big codebase can need more than the 90-minute default; when a build is cut off it
// leaves no build.done and the phase fails after its retries even if the work was nearly done.

/** Build-session limit: option, else TURKEYCODE_BUILD_TIMEOUT_MIN, else PHASE_BUILD_TIMEOUT_MS. */
export function resolveBuildTimeoutMs(optionMin?: number, env: NodeJS.ProcessEnv = process.env): number {
  if (optionMin != null) return assertMinutes(optionMin, '--build-timeout') * 60_000;
  const raw = env.TURKEYCODE_BUILD_TIMEOUT_MIN;
  if (raw != null && raw.trim() !== '') return assertMinutes(Number(raw), 'TURKEYCODE_BUILD_TIMEOUT_MIN') * 60_000;
  return PHASE_BUILD_TIMEOUT_MS;
}

/**
 * QA-session limit for phase runs: TURKEYCODE_QA_TIMEOUT_MIN, else QA_TIMEOUT_MS (75 minutes).
 * QA drives the app in a browser; on a slow or shared machine a full pass can need longer.
 * Gates that use half the QA limit keep using half of the resolved value.
 */
export function resolveQaTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TURKEYCODE_QA_TIMEOUT_MIN;
  if (raw != null && raw.trim() !== '') return assertMinutes(Number(raw), 'TURKEYCODE_QA_TIMEOUT_MIN') * 60_000;
  return QA_TIMEOUT_MS;
}

function assertMinutes(n: number, name: string): number {
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
    throw new Error(`${name} must be a positive whole number of minutes (got "${n}")`);
  }
  return n;
}

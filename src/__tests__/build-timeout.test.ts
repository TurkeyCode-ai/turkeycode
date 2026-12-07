import { describe, it, expect } from 'vitest';
import { resolveBuildTimeoutMs } from '../ticket-orchestrator';
import { PHASE_BUILD_TIMEOUT_MS, QA_TIMEOUT_MS } from '../constants';
import { resolveQaTimeoutMs } from '../build-timeout';

describe('resolveBuildTimeoutMs', () => {
  it('defaults to the phase build limit', () => {
    expect(resolveBuildTimeoutMs(undefined, {})).toBe(PHASE_BUILD_TIMEOUT_MS);
  });
  it('reads TURKEYCODE_BUILD_TIMEOUT_MIN', () => {
    expect(resolveBuildTimeoutMs(undefined, { TURKEYCODE_BUILD_TIMEOUT_MIN: '150' })).toBe(150 * 60_000);
  });
  it('ignores a blank env value', () => {
    expect(resolveBuildTimeoutMs(undefined, { TURKEYCODE_BUILD_TIMEOUT_MIN: ' ' })).toBe(PHASE_BUILD_TIMEOUT_MS);
  });
  it('the option wins over the env', () => {
    expect(resolveBuildTimeoutMs(45, { TURKEYCODE_BUILD_TIMEOUT_MIN: '150' })).toBe(45 * 60_000);
  });
  it('rejects zero, negatives, fractions and junk', () => {
    expect(() => resolveBuildTimeoutMs(0, {})).toThrow(/--build-timeout/);
    expect(() => resolveBuildTimeoutMs(-5, {})).toThrow();
    expect(() => resolveBuildTimeoutMs(1.5, {})).toThrow();
    expect(() => resolveBuildTimeoutMs(undefined, { TURKEYCODE_BUILD_TIMEOUT_MIN: 'abc' })).toThrow(/TURKEYCODE_BUILD_TIMEOUT_MIN/);
  });
});

describe('phase runs', () => {
  it('turkeycode run / resume build each phase under the same resolved limit', async () => {
    const { readFileSync } = await import('fs');
    const src = readFileSync(require('path').join(__dirname, '..', 'orchestrator.ts'), 'utf8');
    expect(src).toMatch(/timeoutMs: resolveBuildTimeoutMs\(\)/);
    expect(src).not.toMatch(/timeoutMs: PHASE_BUILD_TIMEOUT_MS/);
  });
});

describe('resolveQaTimeoutMs', () => {
  it('defaults to the QA limit', () => {
    expect(resolveQaTimeoutMs({})).toBe(QA_TIMEOUT_MS);
  });
  it('reads TURKEYCODE_QA_TIMEOUT_MIN', () => {
    expect(resolveQaTimeoutMs({ TURKEYCODE_QA_TIMEOUT_MIN: '120' })).toBe(120 * 60_000);
  });
  it('ignores a blank env value', () => {
    expect(resolveQaTimeoutMs({ TURKEYCODE_QA_TIMEOUT_MIN: '' })).toBe(QA_TIMEOUT_MS);
  });
  it('rejects zero and junk', () => {
    expect(() => resolveQaTimeoutMs({ TURKEYCODE_QA_TIMEOUT_MIN: '0' })).toThrow(/TURKEYCODE_QA_TIMEOUT_MIN/);
    expect(() => resolveQaTimeoutMs({ TURKEYCODE_QA_TIMEOUT_MIN: 'soon' })).toThrow(/TURKEYCODE_QA_TIMEOUT_MIN/);
  });
  it('every QA session in phase runs uses the resolved limit', async () => {
    const { readFileSync } = await import('fs');
    const src = readFileSync(require('path').join(__dirname, '..', 'orchestrator.ts'), 'utf8');
    expect(src).not.toMatch(/\bQA_TIMEOUT_MS\b/);
    expect(src).toMatch(/timeoutMs: resolveQaTimeoutMs\(\)/);
  });
});

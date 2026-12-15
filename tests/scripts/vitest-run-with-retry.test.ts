/**
 * Unit tests for the vitest transient-failure retry mitigation
 * (scripts/vitest-run-with-retry.ts).
 *
 * Vitest has four distinct contention-induced failure signatures:
 *
 *   1. Worker RPC timeout — Vitest's worker RPC layer uses birpc with a
 *      hard-coded 60s timeout (DEFAULT_TIMEOUT = 6e4 in
 *      node_modules/vitest/dist/chunks/index.*.js). Under CPU contention a
 *      worker can miss the 60s window while reporting test results.
 *      See CG-0MS9M5UJP005PWD3.
 *   2. Browser WebSocket drop — vitest browser mode closes the browser RPC
 *      WebSocket under load, poisoning the run after all files completed.
 *      See CG-0MSCI73RH004VPCE.
 *   3. True hang — a browser test stalls indefinitely under CPU contention
 *      (e.g. a requestAnimationFrame loop starved of frames); the run never
 *      exits. The runner aborts it with a bounded wall-clock timeout and
 *      exit 124. See CG-0MT08R2QR0070F3N.
 *   4. Module fetch failure — the Vite dev server fails to serve a test
 *      module under load, so the browser cannot dynamically import it
 *      (`Failed to fetch dynamically imported module`); Vitest reports the
 *      file as a failed suite. Retry-only recovery: a genuine
 *      module-resolution regression is deterministic, so a both-attempts
 *      module-fetch run keeps the retry's own failing status, never
 *      `accepted-transient`. See CG-0MVNDK56G007C1U7.
 *   5. Scene-boot stall — the shared `tests/helpers/waitForScene.ts` helper
 *      rejects with `Scene "<key>" did not become active within <n>ms` when a
 *      scene's boot is starved past its 20 s bound under host contention. It
 *      is a plain `Error:` block, so it is only attributable if the signature
 *      is registered. Retry-only recovery for the same reason as (4): a broken
 *      scene boot is deterministic, so a repeat stall keeps the run red. See
 *      CG-0MXJ3IC3600338FK.
 *
 * These tests verify the masking guard: retry is ONLY allowed when the
 * run reports all files passed AND the sole error is a transient signature
 * above (a hang is never retried), and that the wall-clock timeout aborts a
 * hung run with exit 124.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  WORKER_TIMEOUT_SIGNATURE,
  BROWSER_DROP_SIGNATURE,
  MODULE_FETCH_SIGNATURE,
  SCENE_BOOT_TIMEOUT_SIGNATURE,
  TRANSIENT_SIGNATURES,
  ACCEPTABLE_TRANSIENT_SIGNATURES,
  shouldRetryOnce,
  shouldAcceptBothAttempts,
  failuresAreTransientOnly,
  hasTransientSignature,
  runWithRetry,
  runSummary,
  runVitestSync,
  parseTimeoutArgs,
  parseRunnerArgs,
  hangDiagnostic,
  deriveStage,
  HANG_TIMEOUT_EXIT_CODE,
  KILL_GRACE_MS,
  DEFAULT_RUN_TIMEOUT_MS,
  LIST_TIMEOUT_MS,
  resolveVitestBin,
  deriveExpectedFiles,
  parseExpectedSet,
  normaliseFiles,
  looksLikeUnknownStaticParse,
  evaluateCoverage,
  coverageDiagnostic,
  coverageSuffix,
  coverageLabelFromReport,
  ExecutedSetCapture,
  defaultReadExecutedFiles,
  parseExecutedFromOutput,
  PreflightError,
  type VitestRunner,
  type VitestListRunner,
  type HostContention,
  type HangDiagnosticContext,
  sampleHostContention,
  deriveUnitBound,
  UNIT_FLOOR_MS,
  UNIT_CEILING_MS,
  MEASURED_UNIT_STAGE_SECS,
} from '../../scripts/vitest-run-with-retry';

/**
 * Synthesise the runner's real hang output for a fixture run. Production paths
 * emit `hangDiagnostic(...)`; fixtures reuse it rather than a hand-written
 * literal, so no test can reintroduce the retired elapsed-as-bound wording
 * (SA-0MWEURUYL004I470).
 */
const hangOutput = (
  elapsedSecs: number,
  stage = 'unit',
  boundMs = 300_000,
): string =>
  hangDiagnostic({
    stage,
    boundMs,
    elapsedSecs,
    contention: { load1m: 38.4, cpuCount: 16 },
  } as HangDiagnosticContext);

// ── Output fixtures (match real vitest reporter output) ─────

/**
 * The recorded occurrence-1 failing-run output for CG-0MUIMM28K001W88F,
 * verbatim from `.worklog/cache/02f9a2ba391d1da4493ebafa1cc63d4c/stdout.txt`
 * (the last 20 lines the CI wrapper preserved via `tail -20`). This is the
 * incident this regression fixture locks down: the worker RPC timeout is the
 * *only* failure evidence, so the reported `1 failed` file/test is
 * attributable to the transient signature and must be recovered.
 */
const INCIDENT_FAILED_FILE_OUTPUT = [
  '=== Browser Test Env Pre-check ===',
  '',
  '=== Unit Tests ===',
  'Vitest caught 1 unhandled error during the test run.',
  'This might cause false positive tests. Resolve unhandled errors to make sure your tests are not affected.',
  '',
  '\u2500\u2500\u2500\u2500\u2500\u2500\u2500 Unhandled Error \u2500\u2500\u2500\u2500\u2500\u2500\u2500',
  'Error: [vitest-worker]: Timeout calling "onTaskUpdate"',
  ' \u276f Object.onTimeoutError node_modules/vitest/dist/chunks/rpc.-pEldfrD.js:53:10',
  ' \u276f Timeout._onTimeout node_modules/vitest/dist/chunks/index.B521nVV-.js:59:62',
  ' \u276f listOnTimeout node:internal/timers:585:17',
  ' \u276f processTimers node:internal/timers:521:7',
  '',
  '\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500',
  '',
  '',
  ' Test Files  1 failed | 416 passed (417)',
  '      Tests  1 failed | 7164 passed | 8 skipped (7173)',
  '     Errors  1 error',
  '   Start at  17:48:20',
  '   Duration  145.13s (transform 44.56s, setup 0ms, collect 371.18s, tests 665.35s, environment 865ms, prepare 242.29s)',
  '',
  '[vitest-runner] attempts=1 status=1 outcome=failed args="--project unit"',
].join('\n');

/**
 * A genuine assertion failure reported alongside the transient signature.
 * The `Failed Tests` block cannot be attributed to the worker timeout, so
 * the masking guard must refuse a retry (CG-0MUIMM28K001W88F approach (a)).
 */
const GENUINE_ASSERTION_AND_TIMEOUT_OUTPUT = [
  ' \u276f |unit| tests/foo.test.ts (2 tests | 1 failed) 65ms',
  '   \u00d7 does the thing',
  '     \u2192 expected 1 to be 2 // Object.is equality',
  '',
  '\u2500\u2500\u2500\u2500\u2500\u2500\u2500 Failed Tests 1 \u2500\u2500\u2500\u2500\u2500\u2500\u2500',
  '',
  ' FAIL  |unit| tests/foo.test.ts > does the thing',
  'AssertionError: expected 1 to be 2 // Object.is equality',
  '',
  'Vitest caught 1 unhandled error during the test run.',
  '',
  '\u2500\u2500\u2500\u2500\u2500\u2500\u2500 Unhandled Error \u2500\u2500\u2500\u2500\u2500\u2500\u2500',
  `Error: ${WORKER_TIMEOUT_SIGNATURE}`,
  '',
  ' Test Files  1 failed | 245 passed (246)',
  '      Tests  1 failed | 4662 passed (4663)',
  '',
  '[vitest-runner] attempts=1 status=1 outcome=failed args="--project unit"',
].join('\n');

/** A fully-passing run summary. */
const PASS_OUTPUT = [
  ' Test Files  246 passed (246)',
  '      Tests  4665 passed | 8 skipped (4673)',
  '   Start at  12:00:00',
  '   Duration  33.10s (transform 14.30s, setup 0ms, collect 60.22s, tests 68.89s)',
].join('\n');

/** A passing run whose exit was poisoned by the transient worker RPC timeout. */
const TRANSIENT_OUTPUT = `${PASS_OUTPUT}\nError: ${WORKER_TIMEOUT_SIGNATURE}`;

/** A passing run whose exit was poisoned by the transient browser WebSocket drop. */
const BROWSER_DROP_OUTPUT = `${PASS_OUTPUT}\nError: ${BROWSER_DROP_SIGNATURE}. Was the page closed unexpectedly?`;

/**
 * The recorded module-fetch failing-browser-run shape for CG-0MVNDK56G007C1U7,
 * verbatim from the incident cache (`.git/test-cache/513dd2a255a543ca721aef90e207f1c5/stdout.txt`, commit
 * f9762665, load avg ~8): the Vite dev server refused to serve the test modules
 * under load, so Chromium could not dynamically import them. Two of the 64
 * identical `Failed Suites` blocks are pinned below; divider lines and all are
 * verbatim. The `Caused by:` line belongs to the SAME error block as its
 * `Error:` line, so the block is attributable to `MODULE_FETCH_SIGNATURE`. The
 * same commit's browser stage passed 37/37 files on a quiet machine — the
 * failure is contention, not a code defect.
 */
const INCIDENT_MODULE_FETCH_BLOCKS = [
  ' FAIL  |browser (chromium)| tests/smoke.phaser4.browser.test.ts [ tests/smoke.phaser4.browser.test.ts ]',
  'Error: Failed to import test file /home/rgardler/projects/Tableau-Card-Engine/.worklog/worktrees/wl-CG-0MUI9K4F8009DYJL-add-an-alpha-banner-and-version-number-t/tests/smoke.phaser4.browser.test.ts',
  'Caused by: TypeError: Failed to fetch dynamically imported module: http://localhost:63315/home/rgardler/projects/Tableau-Card-Engine/.worklog/worktrees/wl-CG-0MUI9K4F8009DYJL-add-an-alpha-banner-and-version-number-t/tests/smoke.phaser4.browser.test.ts?import&browserv=1790503874887',
  ' FAIL  |browser (chromium)| tests/core-engine/PhaserEventBridge.browser.test.ts [ tests/core-engine/PhaserEventBridge.browser.test.ts ]',
  'Error: Failed to import test file /home/rgardler/projects/Tableau-Card-Engine/.worklog/worktrees/wl-CG-0MUI9K4F8009DYJL-add-an-alpha-banner-and-version-number-t/tests/core-engine/PhaserEventBridge.browser.test.ts',
  'Caused by: TypeError: Failed to fetch dynamically imported module: http://localhost:63315/home/rgardler/projects/Tableau-Card-Engine/.worklog/worktrees/wl-CG-0MUI9K4F8009DYJL-add-an-alpha-banner-and-version-number-t/tests/core-engine/PhaserEventBridge.browser.test.ts?import&browserv=1790503874704',
].join('\n');

/**
 * The full attributable module-fetch run: verbatim incident blocks plus the
 * real summary (64 failed suites / 450 tests passed — every failure is a
 * failed dynamic import, nothing else).
 */
const MODULE_FETCH_OUTPUT = [
  '\u2500\u2500\u2500\u2500\u2500\u2500\u2500 Failed Suites 64 \u2500\u2500\u2500\u2500\u2500\u2500\u2500',
  '',
  INCIDENT_MODULE_FETCH_BLOCKS,
  '',
  '',
  ' Test Files  64 failed | 56 passed (120)',
  '      Tests  450 passed (450)',
  '',
  '[vitest-runner] attempts=1 status=1 outcome=failed args="--project browser"',
].join('\n');

/**
 * A genuine assertion failure reported alongside the module-fetch signature.
 * Vitest can collect some files and fail on an assertion in one of them while
 * other files failed to import; the assertion block cannot be attributed to
 * the transient, so the masking guard must refuse a retry.
 */
const GENUINE_ASSERTION_AND_MODULE_FETCH_OUTPUT = [
  ' FAIL  |browser (chromium)| tests/foo.browser.test.ts [ tests/foo.browser.test.ts ]',
  `Error: Failed to import test file /repo/tests/foo.browser.test.ts`,
  `Caused by: TypeError: ${MODULE_FETCH_SIGNATURE}: http://localhost:63315/tests/foo.browser.test.ts?import&browserv=1`,
  '',
  '\u2500\u2500\u2500\u2500\u2500\u2500\u2500 Failed Tests 1 \u2500\u2500\u2500\u2500\u2500\u2500\u2500',
  '',
  ' FAIL  |browser (chromium)| tests/bar.browser.test.ts > does the thing',
  'AssertionError: expected 1 to be 2 // Object.is equality',
  '',
  ' Test Files  2 failed | 56 passed (58)',
  '      Tests  1 failed | 450 passed (451)',
].join('\n');

/**
 * A browser run whose only failure is a scene-boot stall: the shared
 * `tests/helpers/waitForScene.ts` helper rejected because the scene was still
 * not active after its 20 s bound. The rejection is printed as one `Error:`
 * block, so it is attributable to `SCENE_BOOT_TIMEOUT_SIGNATURE`.
 */
const SCENE_BOOT_STALL_OUTPUT = [
  ' FAIL  |browser (chromium)| tests/gym/GymTooltipScene.browser.test.ts > GymTooltipScene > boots',
  'Error: Scene "GymTooltipScene" did not become active within 20000ms',
  ' \u276f tests/helpers/waitForScene.ts:42:20',
  '',
  ' Test Files  1 failed | 63 passed (64)',
  '      Tests  1 failed | 449 passed (450)',
].join('\n');

/**
 * A genuine assertion failure reported alongside a scene-boot stall. The
 * assertion block cannot be attributed to the transient, so the masking guard
 * must refuse a retry — a real defect must never be masked by a coincidental
 * stall elsewhere in the same run.
 */
const GENUINE_ASSERTION_AND_SCENE_BOOT_STALL_OUTPUT = [
  ' FAIL  |browser (chromium)| tests/gym/GymTooltipScene.browser.test.ts > GymTooltipScene > boots',
  'Error: Scene "GymTooltipScene" did not become active within 20000ms',
  '',
  ' FAIL  |browser (chromium)| tests/ui/CardDesign.browser.test.ts > renders the card',
  'AssertionError: expected 1 to be 2 // Object.is equality',
  '',
  ' Test Files  2 failed | 62 passed (64)',
  '      Tests  2 failed | 448 passed (450)',
].join('\n');

/** A run with genuine test failures. */
const FAIL_OUTPUT = [
  ' Test Files  1 failed | 245 passed (246)',
  '      Tests  3 failed | 4662 passed (4673)',
].join('\n');

/** A run where every file failed. */
const ALL_FAIL_OUTPUT = [
  ' Test Files  246 failed (246)',
  '      Tests  4663 failed | 10 passed (4673)',
].join('\n');

/**
 * The recorded browser-socket-drop stage, as the gate captured it: the
 * verbatim `tests/scripts/fixtures/browser-socket-drop/{stdout,stderr}.txt`
 * pair (cache entry `3945fcc58062dc3202d9b2b5ec423fc2`, would-be-commit tree
 * `082912b6f9ad59e0bed90f2cbcc810be5f1fd564`) joined exactly the way
 * `run_suite` joins the two streams.
 *
 * Read from disk rather than re-synthesised inline: the assertion is only
 * worth something if it pins the bytes the gate actually recorded (AC1 of
 * RISE-0MX4W6EIU008L1CJ). The pair lives beside this file so the evidence
 * travels with the shape code it guards.
 */
const BROWSER_DROP_FIXTURE_DIR = path.join(
  __dirname,
  'fixtures',
  'browser-socket-drop',
);

function readBrowserDropFixture(name: string): string {
  return fs.readFileSync(path.join(BROWSER_DROP_FIXTURE_DIR, name), 'utf8');
}

function recordedBrowserDrop(): string {
  return `${readBrowserDropFixture('stdout.txt')}\n${readBrowserDropFixture('stderr.txt')}`;
}

/**
 * A genuine assertion failure block, in Vitest's own format. Its
 * `AssertionError:` line starts a new error block that carries no transient
 * signature, so the masking guard must refuse it however loudly the drop
 * signature appears elsewhere in the same output.
 */
const GENUINE_ASSERTION_BLOCK = [
  ' FAIL  |browser (chromium)| tests/the-rising/the-rising-interaction.browser.test.ts > face-off > attributes the hit to the pin',
  'AssertionError: expected 1 to be 2 // Object.is equality',
  ' \u276f tests/the-rising/the-rising-interaction.browser.test.ts:412:31',
  '',
].join('\n');

// ── shouldRetryOnce ──────────────────────────────────────────

describe('shouldRetryOnce (masking-guarded transient detection)', () => {
  it('returns true when all files passed and the worker RPC timeout signature is present', () => {
    expect(shouldRetryOnce(TRANSIENT_OUTPUT)).toBe(true);
  });

  it('returns true when all files passed and the browser connection drop signature is present', () => {
    expect(shouldRetryOnce(BROWSER_DROP_OUTPUT)).toBe(true);
  });

  it('returns false when the run passed cleanly (no timeout signature)', () => {
    expect(shouldRetryOnce(PASS_OUTPUT)).toBe(false);
  });

  it('returns false when the timeout signature is present alongside genuine file failures', () => {
    expect(shouldRetryOnce(`${FAIL_OUTPUT}\n${WORKER_TIMEOUT_SIGNATURE}`)).toBe(false);
  });

  // ── Attribution-aware retry (CG-0MUIMM28K001W88F) ──────────

  it('returns true when the recorded incident output reports a failed file attributable only to the worker timeout', () => {
    expect(shouldRetryOnce(INCIDENT_FAILED_FILE_OUTPUT)).toBe(true);
  });

  it('returns false when a genuine assertion failure is reported alongside the timeout signature', () => {
    expect(shouldRetryOnce(GENUINE_ASSERTION_AND_TIMEOUT_OUTPUT)).toBe(false);
  });

  it('returns false when the browser drop signature is present alongside genuine file failures', () => {
    expect(shouldRetryOnce(`${FAIL_OUTPUT}\n${BROWSER_DROP_SIGNATURE}`)).toBe(false);
  });

  it('returns false when the browser drop signature is present and every file failed', () => {
    expect(shouldRetryOnce(`${ALL_FAIL_OUTPUT}\n${BROWSER_DROP_SIGNATURE}`)).toBe(false);
  });

  it('returns false when the timeout signature is present and every file failed', () => {
    expect(shouldRetryOnce(`${ALL_FAIL_OUTPUT}\n${WORKER_TIMEOUT_SIGNATURE}`)).toBe(false);
  });

  it('returns false when tests failed but the Test Files line still shows a passing file count', () => {
    // Guard against a malformed-but-close summary (e.g. "Test Files  246 passed (246)"
    // alongside a "Tests  N failed" line).
    expect(shouldRetryOnce(`${PASS_OUTPUT}\n      Tests  1 failed | 4664 passed (4673)\n${WORKER_TIMEOUT_SIGNATURE}`)).toBe(false);
  });

  it('returns false when the summary is missing entirely (cannot prove all passed)', () => {
    expect(shouldRetryOnce(`${WORKER_TIMEOUT_SIGNATURE}`)).toBe(false);
  });

  it('returns false when the browser drop signature appears without a passing summary', () => {
    expect(shouldRetryOnce(`${BROWSER_DROP_SIGNATURE}. Was the page closed unexpectedly?`)).toBe(false);
  });

  it('returns false on empty output', () => {
    expect(shouldRetryOnce('')).toBe(false);
  });
});

// ── Module fetch signature (CG-0MVNDK56G007C1U7) ─────────────
//
// The Vite dev server can fail to serve a test module under load; Chromium
// then cannot dynamically import it and Vitest reports the file as a failed
// suite. It is retryable under the same every-error-block attribution rule as
// the two original signatures, but its recovery is RETRY-ONLY: a genuine
// module-resolution regression emits the identical text deterministically, so
// a both-attempts module-fetch run is never `accepted-transient`.

describe('module fetch signature (retry-only transient)', () => {
  it('is a named exported constant for the Chromium module-fetch text', () => {
    expect(MODULE_FETCH_SIGNATURE).toBe('Failed to fetch dynamically imported module');
  });

  it('is retryable but NOT acceptable on both attempts', () => {
    expect(TRANSIENT_SIGNATURES).toContain(MODULE_FETCH_SIGNATURE);
    expect(ACCEPTABLE_TRANSIENT_SIGNATURES).not.toContain(MODULE_FETCH_SIGNATURE);
    // The two original signatures keep their both-attempts acceptance path.
    expect(ACCEPTABLE_TRANSIENT_SIGNATURES).toEqual([
      WORKER_TIMEOUT_SIGNATURE,
      BROWSER_DROP_SIGNATURE,
    ]);
  });

  it('attributes the verbatim incident blocks to the module-fetch signature', () => {
    // `Caused by:` is not an error-line start, so the `Error:` + `Caused by:`
    // pair is ONE block — the incident shape is attributable as recorded.
    expect(failuresAreTransientOnly(MODULE_FETCH_OUTPUT)).toBe(true);
    expect(shouldRetryOnce(MODULE_FETCH_OUTPUT)).toBe(true);
    expect(hasTransientSignature(MODULE_FETCH_OUTPUT)).toBe(true);
  });

  it('retries a module-fetch-only failing run', () => {
    expect(shouldRetryOnce(MODULE_FETCH_OUTPUT)).toBe(true);
  });

  it('retries an all-passed run poisoned by a module fetch error', () => {
    expect(shouldRetryOnce(`${PASS_OUTPUT}\nError: ${MODULE_FETCH_SIGNATURE}: http://x/y`)).toBe(
      true,
    );
  });

  it('refuses a retry when a genuine assertion failure accompanies the module-fetch signature', () => {
    expect(shouldRetryOnce(GENUINE_ASSERTION_AND_MODULE_FETCH_OUTPUT)).toBe(false);
    expect(failuresAreTransientOnly(GENUINE_ASSERTION_AND_MODULE_FETCH_OUTPUT)).toBe(false);
  });

  it('refuses a retry for a failed-import block whose cause is not the module-fetch text', () => {
    // A `Failed to import test file` block with a different cause (e.g. a
    // syntax error) is a genuine defect, not the transient signature.
    const syntaxError = [
      ' FAIL  |browser (chromium)| tests/broken.browser.test.ts [ tests/broken.browser.test.ts ]',
      'Error: Failed to import test file /repo/tests/broken.browser.test.ts',
      'Caused by: SyntaxError: Unexpected token',
      '',
      ' Test Files  1 failed (1)',
      '      Tests  no tests',
    ].join('\n');
    expect(shouldRetryOnce(syntaxError)).toBe(false);
  });

  it('refuses a retry when the module-fetch signature appears without a summary', () => {
    expect(shouldRetryOnce(`Error: ${MODULE_FETCH_SIGNATURE}: http://x/y`)).toBe(false);
  });

  it('does not accept both attempts when both show the module-fetch signature', () => {
    expect(shouldAcceptBothAttempts(MODULE_FETCH_OUTPUT)).toBe(false);
  });

  it('keeps the both-attempts acceptance path for the two original signatures', () => {
    expect(shouldAcceptBothAttempts(TRANSIENT_OUTPUT)).toBe(true);
    expect(shouldAcceptBothAttempts(BROWSER_DROP_OUTPUT)).toBe(true);
    expect(shouldAcceptBothAttempts(INCIDENT_FAILED_FILE_OUTPUT)).toBe(true);
  });
});

// ── Scene-boot stall signature (CG-0MXJ3IC3600338FK) ─────────
//
// A starved scene boot surfaces as a plain `Error: Scene "<key>" did not become
// active within <n>ms` from tests/helpers/waitForScene.ts, so it is only
// attributable once the helper's text is a registered signature. Recovery is
// RETRY-ONLY: a genuinely broken scene boot is deterministic and must surface,
// exactly like the module-fetch signature.

describe('scene-boot stall signature (retry-only transient)', () => {
  it('is a named exported constant matching the waitForScene timeout text', () => {
    expect(SCENE_BOOT_TIMEOUT_SIGNATURE).toBe('did not become active within');
  });

  it('is retryable but NOT acceptable on both attempts', () => {
    expect(TRANSIENT_SIGNATURES).toContain(SCENE_BOOT_TIMEOUT_SIGNATURE);
    expect(ACCEPTABLE_TRANSIENT_SIGNATURES).not.toContain(SCENE_BOOT_TIMEOUT_SIGNATURE);
    // The both-attempts acceptance set stays exactly the two original
    // signatures: every retry-only signature (module fetch, scene boot) is
    // excluded so a deterministic failure can never be accepted green.
    expect(ACCEPTABLE_TRANSIENT_SIGNATURES).toEqual([
      WORKER_TIMEOUT_SIGNATURE,
      BROWSER_DROP_SIGNATURE,
    ]);
  });

  it('attributes a failing run whose only error block is the boot stall', () => {
    expect(failuresAreTransientOnly(SCENE_BOOT_STALL_OUTPUT)).toBe(true);
    expect(shouldRetryOnce(SCENE_BOOT_STALL_OUTPUT)).toBe(true);
    expect(hasTransientSignature(SCENE_BOOT_STALL_OUTPUT)).toBe(true);
  });

  it('refuses a retry when a genuine assertion accompanies the boot stall', () => {
    expect(shouldRetryOnce(GENUINE_ASSERTION_AND_SCENE_BOOT_STALL_OUTPUT)).toBe(false);
    expect(failuresAreTransientOnly(GENUINE_ASSERTION_AND_SCENE_BOOT_STALL_OUTPUT)).toBe(false);
  });

  it('refuses a retry when the boot-stall text appears without a failing summary', () => {
    expect(shouldRetryOnce(`Error: Scene "X" ${SCENE_BOOT_TIMEOUT_SIGNATURE} 20000ms`)).toBe(
      false,
    );
  });

  it('does not accept both attempts when the stall repeats', () => {
    expect(shouldAcceptBothAttempts(SCENE_BOOT_STALL_OUTPUT)).toBe(false);
  });
});

describe('runWithRetry (scene-boot stall transient)', () => {
  it('retries a boot-stall-only failing run and returns the clean retry status', async () => {
    let calls = 0;
    const messages: string[] = [];
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: SCENE_BOOT_STALL_OUTPUT }
        : { status: 0, output: PASS_OUTPUT };
    };
    expect(
      await runWithRetry(['--project', 'browser'], runner, (m) => messages.push(m)),
    ).toBe(0);
    expect(calls).toBe(2);
    expect(messages.join('\n')).toContain('outcome=retry-clean');
  });

  it('stays red when the stall repeats across both attempts (never accepted green)', async () => {
    let calls = 0;
    const messages: string[] = [];
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: SCENE_BOOT_STALL_OUTPUT };
    };
    expect(
      await runWithRetry(['--project', 'browser'], runner, (m) => messages.push(m)),
    ).toBe(1);
    expect(calls).toBe(2);
    const joined = messages.join('\n');
    expect(joined).toContain('outcome=retry-failed');
    expect(joined).not.toContain('outcome=accepted-transient');
    expect(joined).not.toContain('[transient-accepted]');
  });

  it('does not retry when a genuine assertion accompanies the stall', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: GENUINE_ASSERTION_AND_SCENE_BOOT_STALL_OUTPUT };
    };
    expect(await runWithRetry(['--project', 'browser'], runner, () => {})).toBe(1);
    expect(calls).toBe(1);
  });
});

// ── runWithRetry ─────────────────────────────────────────────

describe('runWithRetry (retry-once orchestration)', () => {
  const warnSpy: (msg: string) => void = () => {};

  it('retries exactly once after a transient browser drop and returns the second run status', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1 ? { status: 1, output: BROWSER_DROP_OUTPUT } : { status: 0, output: PASS_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(0);
    expect(calls).toBe(2);
  });

  it('retries exactly once after a transient timeout and returns the second run status', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1 ? { status: 1, output: TRANSIENT_OUTPUT } : { status: 0, output: PASS_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(0);
    expect(calls).toBe(2);
  });

  it('accepts the run as green when BOTH attempts are all-passed transient failures', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: TRANSIENT_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(0);
    expect(calls).toBe(2);
  });

  it('recovers the recorded failed-file transient (CG-0MUIMM28K001W88F): retries once and returns the clean second status', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: INCIDENT_FAILED_FILE_OUTPUT }
        : { status: 0, output: PASS_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(0);
    expect(calls).toBe(2);
  });

  it('accepts the run as green when BOTH attempts are the recorded failed-file transient', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: INCIDENT_FAILED_FILE_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(0);
    expect(calls).toBe(2);
  });

  it('refuses the retry when a genuine assertion failure accompanies the failed-file transient', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: INCIDENT_FAILED_FILE_OUTPUT }
        : { status: 1, output: GENUINE_ASSERTION_AND_TIMEOUT_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(1);
    expect(calls).toBe(2);
  });

  it('still fails when the retry reports genuine test failures (acceptance never masks a failure)', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: TRANSIENT_OUTPUT }
        : { status: 1, output: FAIL_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(1);
    expect(calls).toBe(2);
  });

  it('does not accept a retry that hangs (a hang must surface)', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: TRANSIENT_OUTPUT }
        : { status: HANG_TIMEOUT_EXIT_CODE, output: hangOutput(60) };
    };
    expect(await runWithRetry([], runner, warnSpy, 60_000)).toBe(HANG_TIMEOUT_EXIT_CODE);
    expect(calls).toBe(2);
  });

  it('does not retry on a genuine failure', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: FAIL_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(1);
    expect(calls).toBe(1);
  });

  it('does not retry when the first run passed', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 0, output: PASS_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(0);
    expect(calls).toBe(1);
  });

  it('passes the CLI arguments through to the runner on both attempts', async () => {
    const seenArgs: string[][] = [];
    let calls = 0;
    const runner: VitestRunner = (args) => {
      calls += 1;
      seenArgs.push(args);
      return calls === 1 ? { status: 1, output: TRANSIENT_OUTPUT } : { status: 0, output: PASS_OUTPUT };
    };
    const args = ['--project', 'unit'];
    expect(await runWithRetry(args, runner, warnSpy)).toBe(0);
    expect(seenArgs).toEqual([
      ['--project', 'unit'],
      ['--project', 'unit'],
    ]);
  });

  it('forwards the wall-clock timeout to the runner on both attempts', async () => {
    const seenTimeouts: number[] = [];
    let calls = 0;
    const runner: VitestRunner = (_args, timeoutMs) => {
      calls += 1;
      seenTimeouts.push(timeoutMs);
      return calls === 1 ? { status: 1, output: TRANSIENT_OUTPUT } : { status: 0, output: PASS_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy, 42_000)).toBe(0);
    expect(seenTimeouts).toEqual([42_000, 42_000]);
  });
});

// ── runWithRetry (module-fetch transient) ────────────────────

describe('runWithRetry (module-fetch transient, CG-0MVNDK56G007C1U7)', () => {
  const warnSpy: (msg: string) => void = () => {};

  it('retries a module-fetch-only failing run and returns the retry\'s status', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: MODULE_FETCH_OUTPUT }
        : { status: 0, output: PASS_OUTPUT };
    };
    expect(await runWithRetry(['--project', 'browser'], runner, warnSpy)).toBe(0);
    expect(calls).toBe(2);
  });

  it('does NOT accept when both attempts show the module-fetch signature (retry-failed, retry status stands)', async () => {
    const messages: string[] = [];
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: MODULE_FETCH_OUTPUT };
    };
    expect(await runWithRetry(['--project', 'browser'], runner, (m) => messages.push(m))).toBe(1);
    expect(calls).toBe(2);
    const joined = messages.join('\n');
    expect(joined).toContain('outcome=retry-failed');
    expect(joined).not.toContain('outcome=accepted-transient');
    expect(joined).not.toContain('[transient-accepted]');
  });

  it('does not retry a module-fetch signature alongside a genuine assertion failure', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: GENUINE_ASSERTION_AND_MODULE_FETCH_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy)).toBe(1);
    expect(calls).toBe(1);
  });
});

// ── Recorded aborted unhandled-error drop (RISE-0MX4QPZJN0053X0S) ──
// Pinned here, in the repo that owns the matcher, so a regression in the
// aborted shape fails core's own suite instead of only a consuming game
// repo's gate (RISE-0MX4W6EIU008L1CJ).

describe('recorded browser-socket-drop fixture (verbatim evidence)', () => {
  it('carries the Vitest 4 aborted unhandled-error summary', () => {
    const stdout = readBrowserDropFixture('stdout.txt');

    // The empty passed count is the whole point: `Test Files   (2)`.
    expect(stdout).toContain('Test Files   (2)');
    expect(stdout).toContain('Errors  1 error');
    // ... and neither pre-existing branch can read it as an all-passed or a
    // failed summary, which is exactly why the drop used to escape the retry.
    expect(stdout).not.toMatch(/Test Files\s+\d+\s+passed \(\d+\)/);
    expect(stdout).not.toMatch(/Test Files\s+\d+\s+failed/);
  });

  it('carries the browser drop signature in its unhandled-error block', () => {
    const stderr = readBrowserDropFixture('stderr.txt');

    expect(stderr).toContain(BROWSER_DROP_SIGNATURE);
    // The teardown RPC complaint rides in the SAME error block (a `Caused by:`
    // line, not a new `Error:` line), so attribution sees one block — the
    // recorded shape the runner must accept.
    expect(stderr).toContain('[birpc] rpc is closed, cannot call "createTesters"');
    expect(stderr).toContain('Unhandled Error');
  });
});

describe('aborted unhandled-error shape is recoverable', () => {
  it('allows the retry for the recorded drop', () => {
    expect(shouldRetryOnce(recordedBrowserDrop())).toBe(true);
  });

  it('allows a both-attempts acceptance for the recorded drop', () => {
    expect(shouldAcceptBothAttempts(recordedBrowserDrop())).toBe(true);
  });

  it('retries once and accepts the run as green when both attempts drop', async () => {
    const messages: string[] = [];
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: recordedBrowserDrop() };
    };

    const status = await runWithRetry(
      ['--project', 'browser'],
      runner,
      (msg) => messages.push(msg),
    );

    expect(calls).toBe(2);
    expect(status).toBe(0);
    expect(messages.join('\n')).toContain(
      '[vitest-runner] attempts=2 status=0 outcome=accepted-transient',
    );
    expect(messages.join('\n')).toContain('[transient-accepted]');
  });
});

describe('masking guard survives the widened shape', () => {
  it('refuses a retry when a genuine assertion block rides along with the drop', () => {
    const output = `${recordedBrowserDrop()}\n${GENUINE_ASSERTION_BLOCK}`;

    expect(shouldRetryOnce(output)).toBe(false);
    expect(shouldAcceptBothAttempts(output)).toBe(false);
  });

  it('fails the run without retrying when a genuine failure shares the drop signature', async () => {
    const messages: string[] = [];
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return {
        status: 1,
        output: `${recordedBrowserDrop()}\n${GENUINE_ASSERTION_BLOCK}`,
      };
    };

    const status = await runWithRetry(
      ['--project', 'browser'],
      runner,
      (msg) => messages.push(msg),
    );

    expect(calls).toBe(1);
    expect(status).toBe(1);
    expect(messages.join('\n')).toContain(
      '[vitest-runner] attempts=1 status=1 outcome=failed',
    );
    expect(messages.join('\n')).not.toContain('accepted-transient');
  });

  it('refuses a retry when the abort summary carries no attributable error block', () => {
    // The drop signature is present but no error block relates to it, so there
    // is nothing to attribute: fail closed rather than retry blind.
    const output = [
      ' Test Files   (2)',
      '      Tests  1 passed (5)',
      '     Errors  1 error',
      `note: ${BROWSER_DROP_SIGNATURE}`,
      '',
    ].join('\n');

    expect(shouldRetryOnce(output)).toBe(false);
    expect(shouldAcceptBothAttempts(output)).toBe(false);
  });

  it('still refuses a genuine failure with no transient signature at all', () => {
    expect(shouldRetryOnce(GENUINE_ASSERTION_BLOCK)).toBe(false);
  });
});

// ── Final runner summary (attempt/outcome diagnostic) ────────
describe('runSummary (final diagnostic line)', () => {
  it('formats the attempt count, status, outcome and forwarded args', () => {
    expect(runSummary(['--project', 'unit'], 2, 0, 'accepted-transient')).toBe(
      '[vitest-runner] attempts=2 status=0 outcome=accepted-transient args="--project unit"',
    );
  });

  it('emits a clean summary after a single passing run', async () => {
    const messages: string[] = [];
    const runner: VitestRunner = () => ({ status: 0, output: PASS_OUTPUT });
    await runWithRetry(['--project', 'unit'], runner, (m) => messages.push(m));
    expect(messages.some((m) => m.includes('attempts=1 status=0 outcome=clean'))).toBe(true);
  });

  it('emits an accepted-transient summary when both attempts are poisoned but green', async () => {
    const messages: string[] = [];
    const runner: VitestRunner = () => ({ status: 1, output: TRANSIENT_OUTPUT });
    await runWithRetry(['--project', 'unit'], runner, (m) => messages.push(m));
    expect(messages.some((m) => m.includes('outcome=accepted-transient'))).toBe(true);
    expect(messages.some((m) => m.includes('[transient-accepted]'))).toBe(true);
  });
});

// ── Hang timeout (CG-0MT08R2QR0070F3N) ───────────────────────

describe('hang timeout (bounded wall-clock abort)', () => {
  const warnSpy: (msg: string) => void = () => {};

  it('reports exit code 124 and does NOT retry when a run hangs', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: HANG_TIMEOUT_EXIT_CODE, output: hangOutput(600) };
    };
    expect(await runWithRetry([], runner, warnSpy, 60_000)).toBe(HANG_TIMEOUT_EXIT_CODE);
    expect(calls).toBe(1);
  });

  it('never retries a hang even if the output also contains a transient signature', async () => {
    // Defensive guard: a hang is a hang regardless of incidental signatures.
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: HANG_TIMEOUT_EXIT_CODE, output: TRANSIENT_OUTPUT };
    };
    expect(await runWithRetry([], runner, warnSpy, 60_000)).toBe(HANG_TIMEOUT_EXIT_CODE);
    expect(calls).toBe(1);
  });

  it('hang output does not satisfy the retry masking guard', () => {
    expect(shouldRetryOnce(hangOutput(600))).toBe(false);
  });

  it('renders the bound and the elapsed time as distinct numbers, exit 124 and no-retry guidance', () => {
    const msg = hangOutput(600);
    expect(msg).toContain('did not complete within 300s');
    expect(msg).toContain('aborting (exit 124)');
    expect(msg).toContain('elapsed 600s (+300s over bound)');
    expect(msg).toContain('no retry is performed');
    // The elapsed time is never labelled as the bound (the retired shape).
    expect(msg).not.toContain('within 600s');
  });
});

// ── parseTimeoutArgs ─────────────────────────────────────────

describe('parseTimeoutArgs (--timeout-ms flag)', () => {
  it('uses the default timeout when the flag is absent', () => {
    expect(parseTimeoutArgs(['--project', 'browser'])).toEqual({
      timeoutMs: DEFAULT_RUN_TIMEOUT_MS,
      forwarded: ['--project', 'browser'],
    });
  });

  it('parses --timeout-ms <n> and forwards the remaining args', () => {
    expect(parseTimeoutArgs(['--project', 'browser', '--timeout-ms', '600000'])).toEqual({
      timeoutMs: 600_000,
      forwarded: ['--project', 'browser'],
    });
  });

  it('parses --timeout-ms=<n>', () => {
    expect(parseTimeoutArgs(['--timeout-ms=300000', '--project', 'unit'])).toEqual({
      timeoutMs: 300_000,
      forwarded: ['--project', 'unit'],
    });
  });

  it('throws on a non-numeric value', () => {
    expect(() => parseTimeoutArgs(['--timeout-ms', 'soon'])).toThrow(/Invalid --timeout-ms/);
  });

  it('throws on a non-positive value', () => {
    expect(() => parseTimeoutArgs(['--timeout-ms=0'])).toThrow(/Invalid --timeout-ms/);
  });

  it('throws when --timeout-ms is the last argument with no value', () => {
    expect(() => parseTimeoutArgs(['--timeout-ms'])).toThrow(/Invalid --timeout-ms/);
  });
});

describe('parseRunnerArgs hybrid unit bound', () => {
  const idle = { load1m: 2, cpuCount: 8 } as HostContention;
  const loaded = { load1m: 12, cpuCount: 8 } as HostContention;
  const extreme = { load1m: 40, cpuCount: 8 } as HostContention;
  const noLoad = { load1m: null, cpuCount: 8 } as HostContention;

  it('applies the floor on an idle host with --project unit and no --timeout-ms', () => {
    expect(parseRunnerArgs(['--project', 'unit'], idle).timeoutMs).toBe(UNIT_FLOOR_MS);
  });

  it('applies scaling on a loaded host with --project unit', () => {
    // load=12, cores=8 → 1.5/core → ceiling
    expect(parseRunnerArgs(['--project', 'unit'], loaded).timeoutMs).toBe(UNIT_CEILING_MS);
  });

  it('clamps to the ceiling on an extreme host', () => {
    expect(parseRunnerArgs(['--project', 'unit'], extreme).timeoutMs).toBe(UNIT_CEILING_MS);
  });

  it('applies the floor when load is unavailable (Windows)', () => {
    expect(parseRunnerArgs(['--project', 'unit'], noLoad).timeoutMs).toBe(UNIT_FLOOR_MS);
  });

  it('an explicit --timeout-ms wins verbatim over the hybrid bound (unit)', () => {
    expect(parseRunnerArgs(['--project', 'unit', '--timeout-ms', '450000'], extreme).timeoutMs).toBe(
      450_000,
    );
  });

  it('keeps DEFAULT_RUN_TIMEOUT_MS for the browser stage (no hybrid)', () => {
    expect(parseRunnerArgs(['--project', 'browser'], extreme).timeoutMs).toBe(
      DEFAULT_RUN_TIMEOUT_MS,
    );
  });

  it('keeps DEFAULT_RUN_TIMEOUT_MS when no --project is given', () => {
    expect(parseRunnerArgs([], extreme).timeoutMs).toBe(DEFAULT_RUN_TIMEOUT_MS);
  });

  it('the computed bound never exceeds the ceiling nor falls below the floor', () => {
    for (const load1m of [0, 0.5, 3, 8, 12, 100]) {
      const bound = parseRunnerArgs(['--project', 'unit'], { load1m, cpuCount: 8 }).timeoutMs;
      expect(bound).toBeGreaterThanOrEqual(UNIT_FLOOR_MS);
      expect(bound).toBeLessThanOrEqual(UNIT_CEILING_MS);
    }
  });
});

// ── runVitestSync (real subprocess timeout wiring) ───────────

describe('runVitestSync (production runner)', () => {
  /** Write a throwaway "vitest" script into a temp dir and return its path. */
  function writeFakeBin(body: string): { dir: string; bin: string } {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vitest-run-fake-'));
    const bin = path.join(dir, 'fake-vitest.js');
    fs.writeFileSync(bin, body);
    return { dir, bin };
  }

  it('aborts a run that exceeds the wall-clock bound (exit 124 + diagnostic)', async () => {
    // A fake "vitest" script that sleeps forever; the runner must kill it
    // when the 300ms bound elapses. SIGTERM is left at its default handler
    // so the kill terminates it — exactly what the production path turns
    // into exit 124.
    const { dir, bin } = writeFakeBin('setInterval(() => {}, 1000);\n');

    const result = await runVitestSync(['--project', 'unit'], 300, bin, KILL_GRACE_MS, {
      load1m: 38.4,
      cpuCount: 16,
    });

    expect(result.status).toBe(HANG_TIMEOUT_EXIT_CODE);
    expect(result.output).toContain('[hang-timeout]');
    // New diagnostic content: stage, bound, elapsed, delta, load, cores.
    expect(result.output).toContain('[hang-timeout] unit did not complete within 0s');
    expect(result.output).toContain('elapsed ');
    expect(result.output).toContain('over bound)');
    expect(result.output).toContain('host load 38.4 over 16 cores');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('escalates to SIGKILL when the child ignores SIGTERM', async () => {
    // A genuinely hung vitest may ignore SIGTERM; the runner must still
    // abort (SIGKILL after the short grace period) instead of stalling.
    const { dir, bin } = writeFakeBin(
      "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);\n",
    );

    const result = await runVitestSync([], 300, bin, 200, { load1m: null, cpuCount: 4 }); // 200ms grace

    expect(result.status).toBe(HANG_TIMEOUT_EXIT_CODE);
    expect(result.output).toContain('[hang-timeout]');
    expect(result.output).toContain('host load unavailable (4 cores)');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns the child exit code when the run completes within the bound', async () => {
    const { dir, bin } = writeFakeBin("console.log('fake-vitest-ok');\n");

    const result = await runVitestSync(['--project', 'unit'], 30_000, bin);

    expect(result.status).toBe(0);
    expect(result.output).toContain('fake-vitest-ok');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('resolveVitestBin (local bin resolution)', () => {
  it('resolves an existing vitest entry under node_modules', () => {
    const bin = resolveVitestBin();
    expect(fs.existsSync(bin)).toBe(true);
  });
});

// ── Opt-in project-coverage gate (CG-0MVL21CVM003VK5H) ──────
//
// The runner previously decided acceptance purely from output text, so a run
// that silently dropped part of the suite could be accepted as green. The
// opt-in expectation makes any missing (or extra) executed file a genuine
// failure that neither retry nor `accepted-transient` can mask.

const CWD = process.cwd();

/** The incident shape: transient signature + all-passed summary + a dropped file. */
const INCIDENT_DROPPED_GROUP_OUTPUT = [
  `${PASS_OUTPUT}\nError: ${WORKER_TIMEOUT_SIGNATURE}`,
].join('\n');

describe('parseRunnerArgs (opt-in expectation flags)', () => {
  it('defaults to no expectation when the flags are absent', () => {
    // Inject an idle host so the unit-stage hybrid bound is deterministic and
    // never reads the real load average/core count.
    expect(parseRunnerArgs(['--project', 'unit'], { load1m: 2, cpuCount: 8 })).toEqual({
      timeoutMs: UNIT_FLOOR_MS,
      forwarded: ['--project', 'unit'],
      expectedFiles: [],
      expectProjectCoverage: false,
    });
  });

  it('parses a repeatable --expected-file <path> in both spellings', () => {
    const parsed = parseRunnerArgs([
      '--expected-file',
      'tests/a.test.ts',
      '--expected-file=tests/b.test.ts',
      '--project',
      'unit',
    ]);
    expect(parsed.expectedFiles).toEqual(['tests/a.test.ts', 'tests/b.test.ts']);
    expect(parsed.forwarded).toEqual(['--project', 'unit']);
    expect(parsed.expectProjectCoverage).toBe(false);
  });

  it('parses --expect-project-coverage and keeps it out of the forwarded args', () => {
    const parsed = parseRunnerArgs(['--expect-project-coverage', '--project', 'browser']);
    expect(parsed.expectProjectCoverage).toBe(true);
    expect(parsed.expectedFiles).toEqual([]);
    expect(parsed.forwarded).toEqual(['--project', 'browser']);
  });

  it('combines --timeout-ms with the expectation flags', () => {
    const parsed = parseRunnerArgs([
      '--expect-project-coverage',
      '--timeout-ms=120000',
      '--expected-file',
      'tests/a.test.ts',
    ]);
    expect(parsed.timeoutMs).toBe(120_000);
    expect(parsed.expectProjectCoverage).toBe(true);
    expect(parsed.expectedFiles).toEqual(['tests/a.test.ts']);
    expect(parsed.forwarded).toEqual([]);
  });

  it('rejects a missing --expected-file value', () => {
    expect(() => parseRunnerArgs(['--expected-file'])).toThrow(/Invalid --expected-file/);
    expect(() => parseRunnerArgs(['--expected-file='])).toThrow(/Invalid --expected-file/);
  });

  it('still rejects an invalid --timeout-ms value', () => {
    expect(() => parseRunnerArgs(['--timeout-ms', 'soon'])).toThrow(/Invalid --timeout-ms/);
  });

  it('parseTimeoutArgs remains a forwarding subset parser', () => {
    // Inject an idle host so the unit-stage hybrid bound is deterministic
    // (real host load is never read in a test).
    expect(
      parseTimeoutArgs(['--expected-file', 'tests/a.test.ts', '--project', 'unit'], {
        load1m: 2,
        cpuCount: 8,
      }),
    ).toEqual({
      timeoutMs: UNIT_FLOOR_MS,
      forwarded: ['--project', 'unit'],
    });
  });
});

describe('expected-set normalisation and parsing', () => {
  it('normalises absolute and file:// paths to repo-relative POSIX', () => {
    expect(
      normaliseFiles(
        [
          path.join(CWD, 'tests', 'b.test.ts'),
          path.join(CWD, 'tests', 'a.test.ts'),
          path.join(CWD, 'tests', 'a.test.ts'),
          `file://${path.join(CWD, 'tests', 'c.test.ts')}`,
        ],
        CWD,
      ),
    ).toEqual(['tests/a.test.ts', 'tests/b.test.ts', 'tests/c.test.ts']);
  });

  it('normalises browser-mode http(s) names via the /@fs/ Vite escape', () => {
    expect(
      normaliseFiles(
        [
          `http://localhost:5173/@fs${path.join(CWD, 'tests', 'a.test.ts')}`,
          `https://example.test/@fs${path.join(CWD, 'tests', 'b.test.ts')}?browser=1`,
        ],
        CWD,
      ),
    ).toEqual(['tests/a.test.ts', 'tests/b.test.ts']);
  });

  it('normalises a relative path with a leading ./', () => {
    expect(normaliseFiles(['./tests/a.test.ts'], CWD)).toEqual(['tests/a.test.ts']);
  });

  it('parses the Vitest 4.x vitest list array shape', () => {
    const stdout = JSON.stringify([
      { file: path.join(CWD, 'tests/b.test.ts'), projectName: 'unit' },
      { file: path.join(CWD, 'tests/a.test.ts'), projectName: 'unit' },
    ]);
    expect(parseExpectedSet(stdout, CWD)).toEqual(['tests/a.test.ts', 'tests/b.test.ts']);
  });

  it('parses plain string entries and the { testFiles } wrapper shape', () => {
    expect(parseExpectedSet(JSON.stringify(['tests/a.test.ts']), CWD)).toEqual([
      'tests/a.test.ts',
    ]);
    expect(
      parseExpectedSet(
        JSON.stringify({ testFiles: [{ file: path.join(CWD, 'tests/b.test.ts') }] }),
        CWD,
      ),
    ).toEqual(['tests/b.test.ts']);
  });

  it('throws on unparsable JSON so callers can fail closed', () => {
    expect(() => parseExpectedSet('not json')).toThrow();
  });

  it('ignores leading non-JSON banner lines before the payload', () => {
    // The browser project config emits a deprecation warning on stdout before
    // the JSON array, which broke the `--expect-project-coverage` pre-flight
    // at the dev-push gate (RISE-0MXM672SW004AN17).
    const stdout = [
      '`browser.isolate` is deprecated. Use top-level `isolate` instead.',
      JSON.stringify([
        { file: path.join(CWD, 'tests/b.test.ts'), projectName: 'browser' },
        { file: path.join(CWD, 'tests/a.test.ts'), projectName: 'browser' },
      ]),
    ].join('\n');
    expect(parseExpectedSet(stdout, CWD)).toEqual(['tests/a.test.ts', 'tests/b.test.ts']);
  });

  it('detects only plausible --staticParse rejections', () => {
    expect(looksLikeUnknownStaticParse('CACError: Unknown option `--staticParse`')).toBe(true);
    expect(looksLikeUnknownStaticParse('error: option --staticParse is invalid')).toBe(true);
    expect(looksLikeUnknownStaticParse('Test Files  1 failed (1)')).toBe(false);
    expect(looksLikeUnknownStaticParse('')).toBe(false);
  });
});

describe('deriveExpectedFiles (pre-flight vitest list)', () => {
  const listOutput = JSON.stringify([
    { file: path.join(CWD, 'tests/b.test.ts'), projectName: 'unit' },
    { file: path.join(CWD, 'tests/a.test.ts'), projectName: 'unit' },
  ]);

  it('derives the normalised set from a successful collection', async () => {
    const seen: string[][] = [];
    const runList: VitestListRunner = (args) => {
      seen.push(args);
      return { status: 0, output: listOutput };
    };
    await expect(deriveExpectedFiles(['--project', 'unit'], runList, CWD)).resolves.toEqual([
      'tests/a.test.ts',
      'tests/b.test.ts',
    ]);
    // Collection-only: --filesOnly --json --staticParse + forwarded filters,
    // and no browser launch flags.
    expect(seen[0]).toEqual(['--staticParse', '--filesOnly', '--json', '--project', 'unit']);
  });

  it('retries once without --staticParse when the consumer rejects the flag', async () => {
    const seen: string[][] = [];
    const runList: VitestListRunner = (args) => {
      seen.push(args);
      return seen.length === 1
        ? { status: 1, output: 'CACError: Unknown option `--staticParse`' }
        : { status: 0, output: listOutput };
    };
    await expect(deriveExpectedFiles(['--project', 'unit'], runList, CWD)).resolves.toEqual([
      'tests/a.test.ts',
      'tests/b.test.ts',
    ]);
    expect(seen).toHaveLength(2);
    expect(seen[1]).not.toContain('--staticParse');
  });

  it('fails closed on a non-zero collection that is not a --staticParse rejection', async () => {
    const runList: VitestListRunner = () => ({ status: 1, output: 'boom: cannot load config' });
    await expect(deriveExpectedFiles([], runList, CWD)).rejects.toBeInstanceOf(PreflightError);
  });

  it('fails closed on a collection hang (exit 124)', async () => {
    const runList: VitestListRunner = () => ({
      status: HANG_TIMEOUT_EXIT_CODE,
      output: hangOutput(131, 'vitest list', 120_000),
    });
    await expect(deriveExpectedFiles([], runList, CWD)).rejects.toThrow(/exit 124/);
  });

  it('reports the measured elapsed time, the bound and the host load on a collection hang', async () => {
    // Injected clock + contention sample: neither the real clock nor the real
    // host is read (SA-0MWEURUYL004I470 AC1).
    const clock = [0, 412_000];
    let tick = 0;
    const runList: VitestListRunner = () => ({
      status: HANG_TIMEOUT_EXIT_CODE,
      output: 'vitest list timed out',
    });
    const err = await deriveExpectedFiles([], runList, CWD, 120_000, {
      now: () => clock[Math.min(tick++, clock.length - 1)],
      contention: { load1m: 21.5, cpuCount: 8 },
    }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(PreflightError);
    const msg = (err as Error).message;
    expect(msg).toContain('[hang-timeout] vitest list did not complete within 120s');
    expect(msg).toContain('elapsed 412s (+292s over bound)');
    expect(msg).toContain('host load 21.5 over 8 cores');
    expect(msg).toContain('aborting (exit 124)');
    // The bound is never rendered from the elapsed time.
    expect(msg).not.toContain('within 412s');
    // The pre-flight gets the abbreviated guidance, never browser advice.
    expect(msg).not.toContain('requestAnimationFrame');
  });

  it('falls back to an unavailable-load line when the host sample is null', async () => {
    const clock = [0, 130_000];
    let tick = 0;
    const runList: VitestListRunner = () => ({ status: HANG_TIMEOUT_EXIT_CODE, output: '' });
    const err = await deriveExpectedFiles([], runList, CWD, 120_000, {
      now: () => clock[Math.min(tick++, clock.length - 1)],
      contention: null,
    }).catch((e: unknown) => e);

    const msg = (err as Error).message;
    expect(msg).toContain('within 120s');
    expect(msg).toContain('elapsed 130s (+10s over bound)');
    expect(msg).toContain('host load unavailable (unknown cores)');
  });

  it('fails closed on an empty file set', async () => {
    const runList: VitestListRunner = () => ({ status: 0, output: '[]' });
    await expect(deriveExpectedFiles([], runList, CWD)).rejects.toThrow(/empty file set/);
  });

  it('fails closed on unparsable collection output', async () => {
    const runList: VitestListRunner = () => ({ status: 0, output: '<html>oops</html>' });
    await expect(deriveExpectedFiles([], runList, CWD)).rejects.toThrow(/unparsable JSON/);
  });

  it('bounds the collection with the list timeout', async () => {
    const timeouts: number[] = [];
    const runList: VitestListRunner = (_args, timeoutMs) => {
      timeouts.push(timeoutMs);
      return { status: 0, output: listOutput };
    };
    await deriveExpectedFiles([], runList, CWD);
    expect(timeouts).toEqual([LIST_TIMEOUT_MS]);
  });
});

describe('evaluateCoverage / coverageDiagnostic', () => {
  it('passes when the sets match (order and duplicates ignored)', () => {
    const report = evaluateCoverage(
      ['tests/a.test.ts', 'tests/b.test.ts'],
      ['tests/b.test.ts', 'tests/a.test.ts', 'tests/a.test.ts'],
      CWD,
    );
    expect(report).toEqual({
      ok: true,
      expected: 2,
      ran: 2,
      missing: [],
      extra: [],
      indeterminate: false,
    });
  });

  it('fails and names a missing file', () => {
    const report = evaluateCoverage(['tests/a.test.ts', 'tests/b.test.ts'], ['tests/a.test.ts'], CWD);
    expect(report.ok).toBe(false);
    expect(report.missing).toEqual(['tests/b.test.ts']);
    expect(report.extra).toEqual([]);
    expect(report).toMatchObject({ expected: 2, ran: 1 });
  });

  it('fails and names an extra file', () => {
    const report = evaluateCoverage(['tests/a.test.ts'], ['tests/a.test.ts', 'tests/z.test.ts'], CWD);
    expect(report.ok).toBe(false);
    expect(report.extra).toEqual(['tests/z.test.ts']);
    expect(report.missing).toEqual([]);
  });

  it('fails closed as indeterminate when the executed set is unreadable', () => {
    const report = evaluateCoverage(['tests/a.test.ts'], null, CWD);
    expect(report.ok).toBe(false);
    expect(report.indeterminate).toBe(true);
    expect(report.missing).toEqual(['tests/a.test.ts']);
    expect(coverageDiagnostic(report)).toContain('indeterminate');
  });

  it('diagnostic names every missing/extra file and states expected=N ran=M', () => {
    const report = evaluateCoverage(
      ['tests/a.test.ts', 'tests/b.test.ts'],
      ['tests/a.test.ts', 'tests/z.test.ts'],
      CWD,
    );
    const diagnostic = coverageDiagnostic(report);
    expect(diagnostic).toContain('expected=2 ran=2');
    expect(diagnostic).toContain('tests/b.test.ts');
    expect(diagnostic).toContain('tests/z.test.ts');
    expect(diagnostic).toContain('Missing files');
    expect(diagnostic).toContain('Extra files');
  });

  it('records the expectation state for the summary line', () => {
    expect(coverageSuffix({ kind: 'unset' })).toBe(' expected=unset');
    expect(coverageSuffix({ kind: 'set', expected: 3, ran: 2 })).toBe(' expected=3 ran=2');
    expect(coverageLabelFromReport(evaluateCoverage(['a.test.ts'], ['a.test.ts'], CWD))).toEqual({
      kind: 'set',
      expected: 1,
      ran: 1,
    });
    expect(coverageLabelFromReport(evaluateCoverage(['a.test.ts'], null, CWD)).kind).toBe(
      'set-indeterminate',
    );
  });
});

describe('ExecutedSetCapture (attempt file-set capture)', () => {
  function tmpDir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'vitest-capture-'));
  }

  it('appends the JSON reporter alongside the default reporter', () => {
    const dir = tmpDir();
    const capture = new ExecutedSetCapture({ workDir: dir, cwd: CWD });
    const augmented = capture.augmentArgs(['--project', 'unit']);
    expect(augmented[0]).toBe('--project');
    expect(augmented).toContain('--reporter=default');
    expect(augmented).toContain('--reporter=json');
    expect(augmented).toContain(`--outputFile.json=${capture.artefactPath}`);
    expect(capture.artefactPath.startsWith(dir)).toBe(true);
    capture.cleanup();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('reads the executed set from the JSON artifact and cleans it up', () => {
    const dir = tmpDir();
    const capture = new ExecutedSetCapture({ workDir: dir, cwd: CWD });
    fs.writeFileSync(
      capture.artefactPath,
      JSON.stringify({
        testResults: [
          { name: path.join(CWD, 'tests', 'b.test.ts'), status: 'passed' },
          { name: path.join(CWD, 'tests', 'a.test.ts'), status: 'failed' },
        ],
      }),
    );
    expect(capture.executedFiles({ status: 1, output: '' })).toEqual([
      'tests/a.test.ts',
      'tests/b.test.ts',
    ]);
    capture.cleanup();
    expect(fs.existsSync(capture.artefactPath)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('falls back to default-reporter per-file lines when the artifact is absent', () => {
    const dir = tmpDir();
    const capture = new ExecutedSetCapture({ workDir: dir, cwd: CWD });
    const output = [
      ' ✓ |unit| tests/scripts/a.test.ts (18 tests) 55ms',
      ' ❯ |unit| tests/scripts/b.test.ts (3 tests | 1 failed) 8ms',
      ' Test Files  1 failed | 1 passed (2)',
    ].join('\n');
    expect(capture.executedFiles({ status: 1, output })).toEqual([
      'tests/scripts/a.test.ts',
      'tests/scripts/b.test.ts',
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns null (indeterminable) when neither source yields a set', () => {
    const dir = tmpDir();
    const capture = new ExecutedSetCapture({ workDir: dir, cwd: CWD });
    expect(capture.executedFiles({ status: 1, output: 'Test Files  1 passed (1)' })).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('returns null for a hang regardless of any artifact', () => {
    const dir = tmpDir();
    const capture = new ExecutedSetCapture({ workDir: dir, cwd: CWD });
    expect(
      capture.executedFiles({ status: HANG_TIMEOUT_EXIT_CODE, output: '[hang-timeout]' }),
    ).toBeNull();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('parseExecutedFromOutput returns null when no per-file lines exist', () => {
    expect(parseExecutedFromOutput(PASS_OUTPUT, CWD)).toBeNull();
  });

  it('defaultReadExecutedFiles prefers the artifact over per-file lines', () => {
    const dir = tmpDir();
    const artefact = path.join(dir, 'report.json');
    fs.writeFileSync(artefact, JSON.stringify({ testResults: [{ name: '/repo/tests/art.test.ts' }] }));
    expect(defaultReadExecutedFiles(' ✓ |unit| tests/line.test.ts (1 test) 3ms', artefact, '/repo')).toEqual([
      'tests/art.test.ts',
    ]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // ── Coverage-gate evidence for the module-fetch incident ────
  //
  // AC: a file that failed to dynamically import must still appear in the
  // captured executed set, so the coverage gate cannot turn a retried-green
  // run into a `[coverage-failed]` exit. Vitest's JSON reporter
  // (`onTestRunEnd` in node_modules/vitest) iterates EVERY collected test
  // module task and emits `{ name: file.filepath, status: 'failed',
  // assertionResults: [] }` for a suite whose import failed — the file is
  // known to the run, so it is captured. (The default-reporter fallback does
  // NOT see such files: they are printed as `FAIL … [ file ]`, not
  // `✓ |project| file (N tests)`, which is why the JSON artifact is the
  // primary mechanism.)

  it('captures a failed-to-import suite from the JSON artifact (coverage gate is unaffected)', () => {
    const dir = tmpDir();
    const capture = new ExecutedSetCapture({ workDir: dir, cwd: CWD });
    // The shape Vitest emits for a module that failed to dynamically import:
    // the suite is present, failed, with no assertion results.
    fs.writeFileSync(
      capture.artefactPath,
      JSON.stringify({
        testResults: [
          {
            name: path.join(CWD, 'tests', 'smoke.phaser4.browser.test.ts'),
            status: 'failed',
            assertionResults: [],
            message: `Failed to fetch dynamically imported module: http://localhost:63315/@fs${path.join(
              CWD,
              'tests',
              'smoke.phaser4.browser.test.ts',
            )}?import&browserv=1`,
          },
          {
            name: path.join(CWD, 'tests', 'passed.browser.test.ts'),
            status: 'passed',
            assertionResults: [{ status: 'passed', title: 'ok' }],
          },
        ],
      }),
    );
    expect(capture.executedFiles({ status: 1, output: MODULE_FETCH_OUTPUT })).toEqual([
      'tests/passed.browser.test.ts',
      'tests/smoke.phaser4.browser.test.ts',
    ]);
    capture.cleanup();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('the default-reporter fallback cannot see a failed-to-import suite (why the artifact is primary)', () => {
    // Documents the limitation the JSON artifact exists to close: the incident
    // reports failed imports as `FAIL … [ file ]` headers, which the per-file
    // line parser does not match.
    expect(parseExecutedFromOutput(MODULE_FETCH_OUTPUT, CWD)).toBeNull();
  });
});

describe('runWithRetry (opt-in coverage gate)', () => {
  const warnSpy: (msg: string) => void = () => {};
  const expected = ['tests/a.test.ts', 'tests/b.test.ts'];

  /** An injected reader returning a fixed executed set for every attempt. */
  const readerFor =
    (ran: string[] | null) =>
    (): string[] | null =>
      ran;

  it('parity: with no expectation, decisions and exit codes match the legacy runner', async () => {
    const fixtures = [PASS_OUTPUT, TRANSIENT_OUTPUT, BROWSER_DROP_OUTPUT, FAIL_OUTPUT];
    for (const fixture of fixtures) {
      const legacy = await runWithRetry([], () => ({ status: 1, output: fixture }), warnSpy);
      const withEmptyOptions = await runWithRetry(
        [],
        () => ({ status: 1, output: fixture }),
        warnSpy,
        DEFAULT_RUN_TIMEOUT_MS,
        {},
      );
      const withEmptyExpected = await runWithRetry(
        [],
        () => ({ status: 1, output: fixture }),
        warnSpy,
        DEFAULT_RUN_TIMEOUT_MS,
        { expectedFiles: [] },
      );
      expect(withEmptyOptions).toBe(legacy);
      expect(withEmptyExpected).toBe(legacy);
    }
  });

  it('parity: expectation-free summaries record expected=unset', async () => {
    const messages: string[] = [];
    await runWithRetry([], () => ({ status: 0, output: PASS_OUTPUT }), (m) => messages.push(m));
    expect(messages.some((m) => m.includes('outcome=clean'))).toBe(true);
    expect(messages.some((m) => m.includes('expected=unset'))).toBe(true);
  });

  it('AC5 incident shape: transient + all-passed summary + one missing file fails, names the file, never accepted', async () => {
    const warnings: string[] = [];
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return { status: 1, output: INCIDENT_DROPPED_GROUP_OUTPUT };
    };
    const status = await runWithRetry([], runner, (m) => warnings.push(m), DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(['tests/a.test.ts']),
    });
    expect(status).not.toBe(0);
    expect(calls).toBe(2);
    const joined = warnings.join('\n');
    expect(joined).toContain('tests/b.test.ts');
    expect(joined).toContain('expected=2 ran=1');
    expect(joined).not.toContain('outcome=accepted-transient');
    expect(joined).toContain('outcome=coverage-failed');
  });

  it('fails on an extra file (any set difference is a defect)', async () => {
    const warnings: string[] = [];
    const status = await runWithRetry([], () => ({ status: 0, output: PASS_OUTPUT }), (m) => warnings.push(m), DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(['tests/a.test.ts', 'tests/b.test.ts', 'tests/z.test.ts']),
    });
    expect(status).toBe(1);
    expect(warnings.join('\n')).toContain('tests/z.test.ts');
    expect(warnings.join('\n')).toContain('outcome=coverage-failed');
  });

  it('fails closed when an expectation is supplied but the executed set is indeterminable', async () => {
    const warnings: string[] = [];
    const status = await runWithRetry([], () => ({ status: 0, output: PASS_OUTPUT }), (m) => warnings.push(m), DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(null),
    });
    expect(status).toBe(1);
    expect(warnings.join('\n')).toContain('indeterminate');
    expect(warnings.join('\n')).toContain('outcome=coverage-failed');
  });

  it('never converts a coverage violation to green via the retry', async () => {
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: INCIDENT_DROPPED_GROUP_OUTPUT }
        : { status: 0, output: PASS_OUTPUT };
    };
    const status = await runWithRetry([], runner, warnSpy, DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(['tests/a.test.ts']),
    });
    expect(status).toBe(1);
    expect(calls).toBe(2);
  });

  it('accepts a transient run when both attempts executed exactly the expected set', async () => {
    const warnings: string[] = [];
    const runner: VitestRunner = () => ({ status: 1, output: TRANSIENT_OUTPUT });
    const status = await runWithRetry([], runner, (m) => warnings.push(m), DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(expected),
    });
    expect(status).toBe(0);
    const joined = warnings.join('\n');
    expect(joined).toContain('outcome=accepted-transient');
    expect(joined).toContain('expected=2 ran=2');
  });

  it('records expected=N ran=M in the summary of a clean covered run', async () => {    const warnings: string[] = [];
    const status = await runWithRetry([], () => ({ status: 0, output: PASS_OUTPUT }), (m) => warnings.push(m), DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(expected),
    });
    expect(status).toBe(0);
    expect(warnings.join('\n')).toContain('outcome=clean');
    expect(warnings.join('\n')).toContain('expected=2 ran=2');
  });

  it('injects the JSON reporter args only when an expectation is active', async () => {
    const seen: string[][] = [];
    const runner: VitestRunner = (args) => {
      seen.push(args);
      return { status: 0, output: PASS_OUTPUT };
    };
    await runWithRetry(['--project', 'unit'], runner, warnSpy);
    await runWithRetry(['--project', 'unit'], runner, warnSpy, DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(expected),
    });
    expect(seen[0]).toEqual(['--project', 'unit']);
    expect(seen[1]).toContain('--reporter=json');
    expect(seen[1]).toContain('--reporter=default');
    expect(seen[1].some((a) => a.startsWith('--outputFile.json='))).toBe(true);
    // The forwarded filters survive alongside the injected capture flags.
    expect(seen[1].slice(0, 2)).toEqual(['--project', 'unit']);
  });

  it('checks coverage on the second attempt before accepting it', async () => {
    const warnings: string[] = [];
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: INCIDENT_DROPPED_GROUP_OUTPUT }
        : { status: 1, output: TRANSIENT_OUTPUT };
    };
    const status = await runWithRetry([], runner, (m) => warnings.push(m), DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(['tests/a.test.ts']),
    });
    expect(status).toBe(1);
    expect(calls).toBe(2);
    expect(warnings.join('\n')).toContain('outcome=coverage-failed');
    expect(warnings.join('\n')).not.toContain('outcome=accepted-transient');
  });

  it('hang precedence: a hang returns 124 and is never reported as a coverage failure', async () => {
    const warnings: string[] = [];
    const status = await runWithRetry(
      [],
      () => ({ status: HANG_TIMEOUT_EXIT_CODE, output: hangOutput(60) }),
      (m) => warnings.push(m),
      DEFAULT_RUN_TIMEOUT_MS,
      { expectedFiles: expected, readExecutedFiles: readerFor(['tests/a.test.ts']) },
    );
    expect(status).toBe(HANG_TIMEOUT_EXIT_CODE);
    const joined = warnings.join('\n');
    expect(joined).toContain('outcome=hang');
    expect(joined).not.toContain('coverage-failed');
  });
});

// ── Coverage gate × module-fetch transient (CG-0MVNDK56G007C1U7) ──
//
// A module-fetch failure is retry-only recovery, so the coverage gate must
// not turn a retried-green run into a `[coverage-failed]` exit: the failed
// import is retried, and a clean retry whose executed set matches the
// expectation is green.

describe('runWithRetry (coverage gate × module-fetch)', () => {
  const expected = ['tests/a.test.ts', 'tests/b.test.ts'];
  const readerFor =
    (ran: string[] | null) =>
    (): string[] | null =>
      ran;

  it('retries a module-fetch run whose executed set matches, then returns the clean retry', async () => {
    const warnings: string[] = [];
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: MODULE_FETCH_OUTPUT }
        : { status: 0, output: PASS_OUTPUT };
    };
    const status = await runWithRetry([], runner, (m) => warnings.push(m), DEFAULT_RUN_TIMEOUT_MS, {
      expectedFiles: expected,
      readExecutedFiles: readerFor(expected),
    });
    expect(status).toBe(0);
    expect(calls).toBe(2);
    const joined = warnings.join('\n');
    expect(joined).toContain('outcome=retry-clean');
    expect(joined).not.toContain('coverage-failed');
  });

  it('still retries when the module-fetch attempt dropped a file from the executed set (transient excuse)', async () => {
    const warnings: string[] = [];
    let calls = 0;
    const runner: VitestRunner = () => {
      calls += 1;
      return calls === 1
        ? { status: 1, output: MODULE_FETCH_OUTPUT }
        : { status: 0, output: PASS_OUTPUT };
    };
    const status = await runWithRetry(
      [],
      runner,
      (m) => warnings.push(m),
      DEFAULT_RUN_TIMEOUT_MS,
      {
        expectedFiles: expected,
        // First attempt could not report the full set (the import failed), the
        // retry executed exactly the expected set.
        readExecutedFiles: (() => {
          let attempt = 0;
          return () => (attempt++ === 0 ? ['tests/a.test.ts'] : expected);
        })(),
      },
    );
    expect(status).toBe(0);
    expect(calls).toBe(2);
    const joined = warnings.join('\n');
    expect(joined).toContain('outcome=retry-clean');
    expect(joined).not.toContain('outcome=coverage-failed');
  });
});

// ── Host contention sampler seam ──────────────────────────────────────────────

describe('sampleHostContention', () => {
  it('returns injected load and core count when readers are supplied', () => {
    const result = sampleHostContention({
      readLoadAvg: () => 4.2,
      readCpuCount: () => 8,
    });
    expect(result).toEqual({ load1m: 4.2, cpuCount: 8 });
  });

  it('defaults to os.loadavg()[0] and os.cpus().length when no readers provided', () => {
    const result = sampleHostContention();
    expect(typeof result.load1m).toBe('number');
    expect(typeof result.cpuCount).toBe('number');
  });

  it('returns load1m: null when the load reader throws (sampling failure does not abort)', () => {
    const result = sampleHostContention({
      readLoadAvg: () => {
        throw new Error('disk full');
      },
      readCpuCount: () => 4,
    });
    expect(result.load1m).toBeNull();
    expect(result.cpuCount).toBe(4);
  });

  it('returns load1m: null when the load reader returns null/undefined', () => {
    const result = sampleHostContention({
      readLoadAvg: () => null,
      readCpuCount: () => 4,
    });
    expect(result.load1m).toBeNull();
  });

  it('degrades cpuCount to 1 when the reader returns zero', () => {
    const result = sampleHostContention({
      readLoadAvg: () => 2.0,
      readCpuCount: () => 0,
    });
    expect(result.cpuCount).toBe(1);
  });

  it('degrades cpuCount to 1 when the reader returns undefined', () => {
    const result = sampleHostContention({
      readLoadAvg: () => 2.0,
      readCpuCount: () => undefined as unknown as number,
    });
    expect(result.cpuCount).toBe(1);
  });

  it('degrades cpuCount to 1 when the reader returns NaN', () => {
    const result = sampleHostContention({
      readLoadAvg: () => 2.0,
      readCpuCount: () => NaN,
    });
    expect(result.cpuCount).toBe(1);
  });
});

describe('deriveUnitBound', () => {
  it('returns the floor when load per core is ≤ 0.75 (idle host)', () => {
    // load=3, cores=8 → 0.375/core → floor
    expect(deriveUnitBound({ load1m: 3, cpuCount: 8 })).toBe(UNIT_FLOOR_MS);
    // load=6, cores=8 → 0.75/core → floor (boundary)
    expect(deriveUnitBound({ load1m: 6, cpuCount: 8 })).toBe(UNIT_FLOOR_MS);
  });

  it('applies linear scaling between floor and ceiling at moderate load', () => {
    // load=8, cores=8 → 1.0/core → factor = 1/0.75 = 1.333 → 800,000ms
    expect(deriveUnitBound({ load1m: 8, cpuCount: 8 })).toBe(800_000);
    // load=9, cores=6 → 1.5/core → factor = 2.0 → ceiling
    expect(deriveUnitBound({ load1m: 9, cpuCount: 6 })).toBe(UNIT_CEILING_MS);
  });

  it('returns the ceiling when load per core is ≥ 1.5 (extreme load)', () => {
    // load=24, cores=16 → 1.5/core → ceiling
    expect(deriveUnitBound({ load1m: 24, cpuCount: 16 })).toBe(UNIT_CEILING_MS);
    // load=40, cores=16 → 2.5/core → still ceiling
    expect(deriveUnitBound({ load1m: 40, cpuCount: 16 })).toBe(UNIT_CEILING_MS);
  });

  it('returns the floor when load1m is null (Windows / unavailable)', () => {
    expect(deriveUnitBound({ load1m: null, cpuCount: 4 })).toBe(UNIT_FLOOR_MS);
  });
});

describe('deriveStage', () => {
  it('extracts --project value when spaced', () => {
    expect(deriveStage(['--project', 'unit'])).toBe('unit');
  });

  it('extracts --project value when equals', () => {
    expect(deriveStage(['--project=browser'])).toBe('browser');
  });

  it('returns "unknown project" when no --project flag', () => {
    expect(deriveStage(['--filesOnly', '--json'])).toBe('unknown project');
  });

  it('picks the first --project when duplicated', () => {
    expect(deriveStage(['--project', 'unit', '--project', 'browser'])).toBe('unit');
  });
});

describe('hangDiagnostic', () => {
  const baseCtx = {
    stage: 'unit',
    boundMs: 300_000,
    elapsedSecs: 312,
    contention: { load1m: 38.4, cpuCount: 16 },
  } as HangDiagnosticContext;

  it('renders stage, bound, elapsed, delta, and load', () => {
    const msg = hangDiagnostic(baseCtx);
    expect(msg).toContain('[hang-timeout] unit did not complete within 300s');
    expect(msg).toContain('aborting (exit 124)');
    expect(msg).toContain('elapsed 312s (+12s over bound)');
    expect(msg).toContain('host load 38.4 over 16 cores');
  });

  it('does not include browser-stage guidance for unit stage', () => {
    const msg = hangDiagnostic(baseCtx);
    expect(msg).not.toContain('requestAnimationFrame');
    expect(msg).not.toContain('Phaser');
  });

  it('does not include unit-stage guidance for browser stage', () => {
    const browserCtx = { ...baseCtx, stage: 'browser' } as HangDiagnosticContext;
    const msg = hangDiagnostic(browserCtx);
    expect(msg).toContain('requestAnimationFrame');
    expect(msg).toContain('Phaser');
    expect(msg).not.toContain('synchronous loop');
  });

  it('handles null load (Windows) with core count', () => {
    const nullLoadCtx = { ...baseCtx, contention: { load1m: null, cpuCount: 4 } } as HangDiagnosticContext;
    const msg = hangDiagnostic(nullLoadCtx);
    expect(msg).toContain('host load unavailable (4 cores)');
  });

  it('handles null contention (no data)', () => {
    const noDataCtx = { ...baseCtx, contention: null };
    const msg = hangDiagnostic(noDataCtx);
    expect(msg).toContain('host load unavailable (unknown cores)');
  });

  it('shows zero delta when elapsed equals bound', () => {
    const ctx = { ...baseCtx, elapsedSecs: 300 };
    const msg = hangDiagnostic(ctx as HangDiagnosticContext);
    expect(msg).toContain('elapsed 300s (+0s over bound)');
  });

  it('renders the pre-flight vitest list stage with unit-style guidance', () => {
    const ctx = {
      ...baseCtx,
      stage: 'vitest list',
      boundMs: 120_000,
      elapsedSecs: 131,
    } as HangDiagnosticContext;
    const msg = hangDiagnostic(ctx);
    expect(msg).toContain('[hang-timeout] vitest list did not complete within 120s');
    expect(msg).toContain('elapsed 131s (+11s over bound)');
    expect(msg).not.toContain('requestAnimationFrame');
  });
});

describe('retired elapsed-as-bound hang messages (SA-0MWEURUYL004I470)', () => {
  it('no longer exports hangTimeoutMessage / listHangMessage', async () => {
    const runnerModule = await import('../../scripts/vitest-run-with-retry');
    expect(runnerModule).not.toHaveProperty('hangTimeoutMessage');
    expect(runnerModule).not.toHaveProperty('listHangMessage');
  });

  it('keeps the documented measured baseline consistent with the unit floor', () => {
    // The numbers in the file header justify UNIT_FLOOR_MS; if either moves
    // without the other the rationale is falsified.
    expect(MEASURED_UNIT_STAGE_SECS.slice()).toEqual([
      88, 96, 106, 111, 128, 141, 147, 149, 206, 217,
    ]);
    const worstMeasuredMs = Math.max(...MEASURED_UNIT_STAGE_SECS) * 1000;
    expect(UNIT_FLOOR_MS).toBeGreaterThan(2.5 * worstMeasuredMs - 1);
    expect(UNIT_CEILING_MS).toBeGreaterThan(UNIT_FLOOR_MS);
    expect(Number.isFinite(UNIT_CEILING_MS)).toBe(true);
  });
});

// ── Per-file hang localisation (RISE-0MXM66XJP005HCTI) ───────────────────────
//
// PINNED CONTRACT — the vocabulary the locator implementation (F2,
// RISE-0MXM672SW004AN17) must emit. The browser stage intermittently aborts at
// its 2400 s bound with exit 124 and NO spec named (RISE-0MXM5GW48001MUYP), so
// the gate log cannot say which spec stalled. These five cases pin what a hang
// diagnostic must say about which spec failed to complete, driven purely by
// synthesised reporter chunks: no browser, no subprocess, no filesystem.
//
// The seam these tests contract against (deliberately absent until F2 lands,
// which is why every case below is red against the pre-implementation runner):
//
//   createHangLocator(expectedFiles?: readonly string[]): HangLocator
//     HangLocator.ingest(chunk: string): void   // feed streamed output chunks
//     HangLocator.state(): HangLocatorState     // snapshot at abort
//
//   formatHangLocator(state: HangLocatorState): string
//     Renders the `[hang-locator]` block; `hangDiagnostic` appends it when its
//     context carries a `locator` field (`HangDiagnosticContext.locator`).
//
//   HangLocatorState = {
//     reported: string[];             // files that reported a result, in completion order
//     lastStarted: string | null;     // the file the run is on, else the last completed
//     inFlight: string | null;        // started but not yet reported
//     neverReported: string[];        // expected files without a completion record
//     expectedIndeterminate: boolean; // true when no expected file set was supplied
//     noActivity: boolean;            // true when no test file was mentioned at all
//   }
//
// Rules the cases pin:
//   - A whole-line vitest per-file result line (`✓`/`❯`/`×`/`✗`/`↓`, optional
//     `|project|`, `<path> (<n> tests…)`) is a COMPLETION record: the file moves
//     into `reported`. Chunks may split a line, and an INCOMPLETE line is not a
//     completion — progress accumulates as chunks arrive, because the runner
//     only retains a bounded 8 MB tail.
//   - Any other line naming a test file (`stdout | <path> > …`,
//     `FAIL |<project>| <path> > …`) is ACTIVITY: the run has started that file.
//   - `inFlight` is the file the run is on: the latest referenced file without
//     a completion record, or — with an expected set, the run under way and no
//     explicit reference — the first expected file without a completion record
//     (the browser project runs its files sequentially). With no activity at
//     all it is null: never guess.
//   - `lastStarted` is `inFlight` when one exists, else the latest referenced
//     (completed) file, else null.
//   - `neverReported` lists expected files with no completion record, in
//     expected order; the in-flight file is one of them. It is empty when no
//     expected set was supplied (an unknown expectation names no file).
//   - The block always renders the `last-started:`, `in-flight:` and
//     `never-reported:` fields. An empty set renders `none`; an unknown
//     expectation renders `indeterminate (no expected file set)`; a run with no
//     activity adds an explicit sentence that the browser never reported a file.
//
// Flipped from `it.fails` to `it` when F2 landed the locator
// (RISE-0MXM672SW004AN17); each body asserts the contract above.
// Failing-first evidence: run as `it` against the pre-F2 runner, the first
// call throws `createHangLocator is not a function`.

interface HangLocatorStateContract {
  reported: string[];
  lastStarted: string | null;
  inFlight: string | null;
  neverReported: string[];
  expectedIndeterminate: boolean;
  noActivity: boolean;
}

interface HangLocatorContract {
  ingest(chunk: string): void;
  state(): HangLocatorStateContract;
}

interface HangLocatorModuleContract {
  createHangLocator(expectedFiles?: readonly string[]): HangLocatorContract;
  formatHangLocator(state: HangLocatorStateContract): string;
}

const loadHangLocatorModule = async (): Promise<HangLocatorModuleContract> =>
  (await import('../../scripts/vitest-run-with-retry')) as unknown as HangLocatorModuleContract;

const LOCATOR_SPEC_A = 'tests/the-rising/the-rising-interaction.browser.test.ts';
const LOCATOR_SPEC_B = 'tests/the-rising/the-rising-drag-gestures.browser.test.ts';
const LOCATOR_SPEC_C = 'tests/the-rising/the-rising-smoke.browser.test.ts';

/** A vitest per-file result line (the shape non-TTY browser output emits). */
const specResultLine = (
  file: string,
  tests = 3,
  outcome: '✓' | '❯' = '✓',
): string => ` ${outcome} |browser (chromium)| ${file} (${tests} tests) 1234ms`;

/** A console/`FAIL` line that names a spec without reporting a result. */
const specActivityLine = (file: string): string =>
  `stdout | ${file} > TheRisingScene > a scene test`;

/** A browser hang context carrying a locator snapshot. */
const locatorHangCtx = (
  locator: HangLocatorStateContract,
): HangDiagnosticContext & { locator: HangLocatorStateContract } => ({
  stage: 'browser',
  boundMs: 2_400_000,
  elapsedSecs: 2401,
  contention: { load1m: 11.9, cpuCount: 16 },
  locator,
});

describe('per-file hang localisation (a browser-stage hang must name the stalling spec)', () => {
  it(
    'a completed browser run reports every expected spec and nothing in flight',
    async () => {
      const { createHangLocator, formatHangLocator } = await loadHangLocatorModule();
      const locator = createHangLocator([LOCATOR_SPEC_A, LOCATOR_SPEC_B, LOCATOR_SPEC_C]);

      // Chunks arrive at arbitrary boundaries: split the middle completion
      // line in two, so a per-chunk (unbuffered) parser would miss it.
      const middle = specResultLine(LOCATOR_SPEC_B, 7);
      locator.ingest(`${specResultLine(LOCATOR_SPEC_A, 12)}\n`);
      locator.ingest(`${specActivityLine(LOCATOR_SPEC_B)}\n`);
      locator.ingest(middle.slice(0, 25));
      locator.ingest(`${middle.slice(25)}\n`);
      locator.ingest(`${specResultLine(LOCATOR_SPEC_C, 4)}\n`);

      const state = locator.state();
      expect(state.reported).toEqual([LOCATOR_SPEC_A, LOCATOR_SPEC_B, LOCATOR_SPEC_C]);
      expect(state.expectedIndeterminate).toBe(false);
      expect(state.noActivity).toBe(false);
      expect(state.inFlight).toBeNull();
      expect(state.lastStarted).toBe(LOCATOR_SPEC_C);
      expect(state.neverReported).toEqual([]);

      const block = formatHangLocator(state);
      expect(block).toContain('[hang-locator]');
      expect(block).toContain(`last-started: ${LOCATOR_SPEC_C}`);
      expect(block).toContain('in-flight: none');
      expect(block).toContain('never-reported: none');
    },
  );

  it(
    'output cut off mid-file separates the in-flight spec from the never-reported specs',
    async () => {
      const { createHangLocator, formatHangLocator } = await loadHangLocatorModule();
      const locator = createHangLocator([LOCATOR_SPEC_A, LOCATOR_SPEC_B, LOCATOR_SPEC_C]);

      locator.ingest(`${specResultLine(LOCATOR_SPEC_A, 12)}\n`);
      // The run stalls while spec B is in flight: its completion line was
      // never finished, so it must NOT count as reported.
      locator.ingest(specResultLine(LOCATOR_SPEC_B, 9).slice(0, -8));

      const state = locator.state();
      expect(state.reported).toEqual([LOCATOR_SPEC_A]);
      // Files run sequentially, so the first expected spec without a
      // completion record is the one that was in flight when the run stopped.
      expect(state.lastStarted).toBe(LOCATOR_SPEC_B);
      expect(state.inFlight).toBe(LOCATOR_SPEC_B);
      expect(state.neverReported).toEqual([LOCATOR_SPEC_B, LOCATOR_SPEC_C]);

      const block = formatHangLocator(state);
      expect(block).toContain(`last-started: ${LOCATOR_SPEC_B}`);
      expect(block).toContain(`in-flight: ${LOCATOR_SPEC_B}`);
      expect(block).toContain('never-reported: 2');
      expect(block).toContain(`  - ${LOCATOR_SPEC_B}`);
      expect(block).toContain(`  - ${LOCATOR_SPEC_C}`);
    },
  );

  it(
    'a browser hang diagnostic names the in-flight spec and lists the never-reported specs',
    async () => {
      const { createHangLocator } = await loadHangLocatorModule();
      const locator = createHangLocator([LOCATOR_SPEC_A, LOCATOR_SPEC_B, LOCATOR_SPEC_C]);

      locator.ingest(`${specResultLine(LOCATOR_SPEC_A, 12)}\n`);
      locator.ingest(`${specActivityLine(LOCATOR_SPEC_B)}\n`);

      const msg = hangDiagnostic(locatorHangCtx(locator.state()));
      expect(msg).toContain('[hang-timeout] browser did not complete within 2400s');
      expect(msg).toContain('[hang-locator]');
      // The locator extends the existing hang diagnostic; it does not replace it.
      expect(msg.indexOf('[hang-timeout]')).toBeLessThan(msg.indexOf('[hang-locator]'));
      expect(msg).toContain(`last-started: ${LOCATOR_SPEC_B}`);
      expect(msg).toContain(`in-flight: ${LOCATOR_SPEC_B}`);
      expect(msg).toContain('never-reported: 2');
      expect(msg).toContain(`  - ${LOCATOR_SPEC_B}`);
      expect(msg).toContain(`  - ${LOCATOR_SPEC_C}`);
      expect(msg).not.toContain(`in-flight: ${LOCATOR_SPEC_A}`);
    },
  );

  it(
    'without an expected set the hang diagnostic names the last-started spec and says the expected set is indeterminate',
    async () => {
      const { createHangLocator, formatHangLocator } = await loadHangLocatorModule();
      const locator = createHangLocator();

      locator.ingest(`${specResultLine(LOCATOR_SPEC_A, 12)}\n`);
      locator.ingest(`${specActivityLine(LOCATOR_SPEC_B)}\n`);

      const state = locator.state();
      expect(state.expectedIndeterminate).toBe(true);
      expect(state.lastStarted).toBe(LOCATOR_SPEC_B);
      expect(state.inFlight).toBe(LOCATOR_SPEC_B);
      expect(state.neverReported).toEqual([]);

      const block = formatHangLocator(state);
      expect(block).toContain(`last-started: ${LOCATOR_SPEC_B}`);
      expect(block).toContain(`in-flight: ${LOCATOR_SPEC_B}`);
      expect(block).toContain('never-reported: indeterminate (no expected file set)');

      const msg = hangDiagnostic(locatorHangCtx(state));
      expect(msg).toContain(`last-started: ${LOCATOR_SPEC_B}`);
      expect(msg).toContain('indeterminate');
    },
  );

  it(
    'no per-file activity at all says the browser never reported a file instead of naming a bogus spec',
    async () => {
      const { createHangLocator, formatHangLocator } = await loadHangLocatorModule();
      // The browser never launched: the expected set is known, but no spec
      // ever started or reported, so nothing may be blamed.
      const locator = createHangLocator([LOCATOR_SPEC_A, LOCATOR_SPEC_B]);

      const state = locator.state();
      expect(state.noActivity).toBe(true);
      expect(state.reported).toEqual([]);
      expect(state.lastStarted).toBeNull();
      expect(state.inFlight).toBeNull();
      expect(state.neverReported).toEqual([LOCATOR_SPEC_A, LOCATOR_SPEC_B]);
      expect(state.expectedIndeterminate).toBe(false);

      const block = formatHangLocator(state);
      expect(block).toContain('last-started: none');
      expect(block).toContain('in-flight: none');
      expect(block).toContain('no per-file activity');
      expect(block).not.toContain(`last-started: ${LOCATOR_SPEC_A}`);
      expect(block).not.toContain(`in-flight: ${LOCATOR_SPEC_A}`);
      expect(block).not.toContain(`last-started: ${LOCATOR_SPEC_B}`);
      expect(block).not.toContain(`in-flight: ${LOCATOR_SPEC_B}`);

      const msg = hangDiagnostic(locatorHangCtx(state));
      expect(msg).toContain('no per-file activity');
    },
  );
});

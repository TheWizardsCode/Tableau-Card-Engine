#!/usr/bin/env node
/**
 * Vitest runner with a retry-once strategy for Vitest's transient
 * contention-induced failures that exit non-zero even when every test
 * file passed, plus a bounded wall-clock timeout that turns a true hang
 * into a diagnosable failure instead of an infinite stall.
 *
 * Problem (see CG-0MS9M5UJP005PWD3, CG-0MSCI73RH004VPCE,
 * CG-0MT08R2QR0070F3N, CG-0MVNDK56G007C1U7): Vitest has four distinct
 * contention-induced failure signatures:
 *
 *   1. Worker RPC timeout — Vitest's worker RPC layer uses birpc with a
 *      hard-coded 60s timeout (DEFAULT_TIMEOUT = 6e4 in
 *      node_modules/vitest/dist/chunks/index.*.js). Under CPU contention a
 *      worker can miss the 60s window while reporting test results back to
 *      the main process (`onTaskUpdate`).
 *   2. Browser WebSocket drop — Vitest browser mode closes the browser RPC
 *      WebSocket when the page is dropped under load
 *      (`[vitest] Browser connection was closed while running tests.`),
 *      poisoning the run with an RPC error after all files completed.
 *   3. True hang — under heavy CPU contention (load avg 14-35 on 16 cores),
 *      a browser test can stall indefinitely (e.g. a `requestAnimationFrame`
 *      loop starved of frames, or a Phaser game destroy in afterEach that
 *      never completes). Vitest's per-test `testTimeout` eventually fires,
 *      but a hung test can still leave the run in a broken state and, in
 *      the worst case, the whole run never exits. Unlike signatures 1 and 2,
 *      a hang never produces an exit code on its own — the runner needs a
 *      bounded wall-clock timeout to detect and abort it.
 *   4. Module fetch failure — the Vite dev server fails to serve a test
 *      module under load, so the browser cannot dynamically import it
 *      (`TypeError: Failed to fetch dynamically imported module: …`).
 *      Vitest reports it as a failed suite:
 *
 *        FAIL  |browser (chromium)| tests/foo.browser.test.ts [ tests/foo.browser.test.ts ]
 *        Error: Failed to import test file /abs/path/tests/foo.browser.test.ts
 *        Caused by: TypeError: Failed to fetch dynamically imported module: http://localhost:PORT/abs/path/tests/foo.browser.test.ts?import&browserv=…
 *
 *      The `Caused by:` line stays inside the SAME error block as the
 *      `Error:` line it belongs to, so `errorBlocks` attributes the block to
 *      `MODULE_FETCH_SIGNATURE` (the incident behind CG-0MVNDK56G007C1U7 is
 *      pinned verbatim in the runner's regression suite). The text is
 *      Chromium-specific: Firefox emits a different message, and the browser
 *      project only runs headless Chromium
 *      (`scripts/check-browser-test-env.ts`), so the constant deliberately
 *      pins the Chromium substring rather than guessing a cross-browser
 *      pattern.
 *   5. Scene-boot stall — a scene whose `create()` phase is starved of
 *      frames/assets under host contention never reaches the active status
 *      inside the shared helper's bound, so `tests/helpers/waitForScene.ts`
 *      rejects with `Scene "<key>" did not become active within <n>ms`. It is
 *      a plain `Error:` block and therefore not attributable until this text
 *      is registered — host contention then became a critical `test-failure`
 *      item (CG-0MWZFKJ6Y00204EK, CG-0MXJ336UY005Q7S7) even though a re-run on
 *      a quiet host booted normally (CG-0MXJ3IC3600338FK).
 *
 * The mitigation is at the runner level:
 *
 *   - Retry the run exactly once when the output shows ALL files passed
 *     AND the sole error is one of the transient signatures above — OR when
 *     the summary reports failed files/tests but every reported error is
 *     attributable to the transient signature itself (the failed-file
 *     variant of the same contention transient, CG-0MUIMM28K001W88F) — OR
 *     when Vitest 4 aborted the run before any per-file result existed
 *     (`Test Files   (N)` with an empty count plus `Errors N error`, the
 *     unhandled-error form a browser WebSocket drop takes,
 *     RISE-0MX4QPZJN0053X0S) with every reported error attributable to the
 *     signature.
 *   - If the retry ALSO reports a pure transient failure, accept the run
 *     as green: there is no test failure to mask, and the non-zero exit is
 *     purely a post-completion teardown RPC artefact. This keeps the gate
 *     resilient when CPU contention persists across both attempts
 *     (CG-0MUF0LU4X006IXXU). This both-attempts acceptance is restricted to
 *     signatures 1 and 2: a module fetch failure (signature 4) and a
 *     scene-boot stall (signature 5) are RETRY-ONLY recovery, because a
 *     genuine module-resolution regression (mistyped import path, deleted
 *     file, 404 on an asset module) or a genuinely broken scene boot produces
 *     the identical text deterministically and must surface
 *     (CG-0MVNDK56G007C1U7, CG-0MXJ3IC3600338FK).
 *   - Never retry or accept on genuine test failures — the masking guard
 *     (shouldRetryOnce) attributes every reported failure to the transient
 *     signature before a retry is allowed.
 *   - Bound every vitest attempt with a wall-clock timeout (tunable via
 *     `--timeout-ms`, default 10 minutes). When the bound is exceeded the
 *     vitest process tree is SIGTERMed (graceful), then SIGKILLed after a
 *     short grace period if it survives — a hung process that ignores
 *     SIGTERM must not stall the runner (a plain `spawnSync` timeout hangs
 *     forever on a SIGTERM-ignoring child, so this uses an async `spawn`
 *     into its own process group). The attempt reports exit code 124 with
 *     a hang diagnostic. Hangs are NEVER retried — a genuine hang must
 *     surface, not be masked.
 *   - Size the unit stage's bound from the host, and print that bound: the
 *     unit bound is HYBRID and load-aware (SA-0MWEURUYL004I470) — a raised
 *     static floor (`UNIT_FLOOR_MS` = 600 s, 2.8x the worst measured green
 *     unit stage) scaled by the sampled 1-minute load average per core
 *     (factor `clamp((load1m / cpuCount) / 0.75, 1, 2)`), clamped to the
 *     finite ceiling `UNIT_CEILING_MS` (1200 s = the browser bound). An
 *     explicit `--timeout-ms` still wins verbatim, and on Windows (no load
 *     average) the floor applies unscaled.
 *
 * Measured baseline behind the unit floor (SA-0MWEURUYL004I470). Ten green
 * unit stages recorded in `.worklog/cache`: 88, 96, 106, 111, 128, 141, 147,
 * 149, 206, 217 s — worst 217 s (2026-11-11), i.e. 72 % of the old fixed
 * 300 s bound and only 2.8x smaller than the new 600 s floor. The old fixed
 * 300 s bound aborted a GREEN unit stage (241 files, still working) under
 * sustained contention — load 35-42 on 16 cores from three concurrent suite
 * runs plus a Monte-Carlo sweep — and the diagnostic could not tell that
 * contention from a genuine hang. Both halves are fixed here: the bound is
 * sized from the load, and every hang message names the stage, the bound,
 * the elapsed wall time, the delta over the bound and the host load at abort
 * through the single `hangDiagnostic` builder (run abort, pre-flight
 * `vitest list` abort, and the coverage-pre-flight fallback).
 *
 * Inner bounds must stay inside the outer gate budget
 * (`.pi/test-config.json` `timeoutPerCommand` = 3000 s): unit ceiling 1200 +
 * browser 1200 + two `vitest list` pre-flights 240 = 2640 s of stage bounds,
 * plus ~60 s of pre-checks and orchestration = ~2700 s worst case, leaving
 * ~300 s of margin. Raise the outer value in the same change as any inner
 * bound — the previous 1500 s held 300 + 1200 with zero slack.
 *
 * Op-in project-coverage gate (CG-0MVL21CVM003VK5H):
 *
 *   The retry/acceptance logic above reasons purely about the run's output
 *   text. That leaves a residual gap: a run that silently dropped part of
 *   the suite (e.g. Vitest 3.2.7's `executeTests` group loop aborts when an
 *   earlier `sequence.groupOrder` group's pool run rejects, dropping every
 *   later group while still summarising the executed files as green) can
 *   still be accepted — the summary reads `Test Files N passed (N)` with the
 *   transient signature present. This runner therefore supports an OPTO-IN
 *   expectation of the test-file set the run is supposed to execute:
 *
 *     npx tsx scripts/vitest-run-with-retry.ts --expect-project-coverage \
 *       --project unit [--timeout-ms 300000] ...
 *     npx tsx scripts/vitest-run-with-retry.ts \
 *       --expected-file tests/a.test.ts --expected-file tests/b.test.ts ...
 *
 *   - `--expect-project-coverage` derives the expected set from a pre-flight
 *     collection-only `vitest list --filesOnly --json` over the forwarded
 *     project/args (no browser launch; `--staticParse` is used and retried
 *     once without it for Vitest 3.x consumers that reject the flag).
 *   - `--expected-file <path>` (repeatable) pins an explicit expected set —
 *     the low-level, deterministic seam for tests and non-standard layouts.
 *   - When an expectation is active, the executed file set is captured per
 *     attempt (an injected `--reporter=json --outputFile.json=<tmp>` is
 *     appended so the set is exact and independent of the caller's
 *     reporters), and any set difference — missing OR extra files — is a
 *     genuine failure: non-zero exit, never `accepted-transient`, never
 *     converted to green by the retry, regardless of the run's own exit
 *     code. A pre-flight collection failure, timeout or empty set fails
 *     closed with a diagnostic (exit 2). Hang semantics are unchanged
 *     (exit 124, never retried, reported before any coverage check).
 *   - Without the flags the runner is byte-for-byte identical to its
 *     pre-coverage behaviour (regression-pinned by the fixtures in
 *     tests/scripts/vitest-run-with-retry.test.ts).
 *
 * Per-file hang locator (RISE-0MXM672SW004AN17):
 *
 *   A `[hang-timeout]` abort also appends a `[hang-locator]` block naming
 *   the spec the run was on when the bound was hit. The tracker is fed
 *   incrementally from the spawn sink (`createHangLocator` / `ingest`)
 *   because the captured output is only a bounded 8 MB tail, so the tail
 *   cannot be parsed at abort time. Fields:
 *
 *     last-started:   the in-flight spec when one exists, else the last
 *                     spec the run referenced (completed or not)
 *     in-flight:      the spec started but not yet reported (or, with an
 *                     expected set and no explicit reference, the first
 *                     expected spec without a completion record); `none`
 *                     when the run was idle or had completed everything
 *     never-reported: expected specs with no completion record, in
 *                     expected order (the in-flight spec is one of them);
 *                     `none` when every expected spec reported, or
 *                     `indeterminate (no expected file set)` when no
 *                     expectation was supplied
 *
 *   The `never-reported` set needs an expected file set, which the gate
 *   supplies with `--expect-project-coverage` (see `.pi/test-config.json`).
 *   Without it the block degrades to `last-started`/`in-flight` only and says
 *   the expectation is indeterminate. With no per-file activity at all the
 *   block says the browser never reported a file rather than guessing.
 *   Action: run the named `in-flight` spec in isolation to reproduce, or
 *   inspect it for an unbounded wait (the runner's named causes).
 *
 * Usage (mirrors `npx vitest run ...`):
 *   npx tsx scripts/vitest-run-with-retry.ts --project unit
 *   npx tsx scripts/vitest-run-with-retry.ts --project browser
 *   npx tsx scripts/vitest-run-with-retry.ts --project browser --timeout-ms 600000
 *   npx tsx scripts/vitest-run-with-retry.ts --expect-project-coverage --project unit
 *
 * The spawned vitest output is streamed straight through; the process exit
 * code is vitest's exit code (after the optional single retry), 124 (hang
 * timeout) when the wall-clock bound is hit, or 1 (coverage failure) /
 * 2 (pre-flight failure) under the opt-in coverage gate.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The exact error signature Vitest's worker RPC layer emits on timeout. */
export const WORKER_TIMEOUT_SIGNATURE =
  '[vitest-worker]: Timeout calling "onTaskUpdate"';

/**
 * The error signature Vitest's browser mode emits when the browser RPC
 * WebSocket is closed mid-run (page dropped under load).
 */
export const BROWSER_DROP_SIGNATURE =
  '[vitest] Browser connection was closed while running tests';

/**
 * The Chromium text emitted when the Vite dev server fails to serve a test
 * module under load, so the browser cannot dynamically import it. Vitest
 * wraps it in `Error: Failed to import test file <path>` +
 * `Caused by: TypeError: Failed to fetch dynamically imported module: …`
 * (CG-0MVNDK56G007C1U7).
 *
 * Chromium-specific by design: Firefox emits a different message, and the
 * browser project only runs headless Chromium
 * (`scripts/check-browser-test-env.ts`), so the exact Chromium substring is
 * the contract this runner's fixtures pin.
 */
export const MODULE_FETCH_SIGNATURE =
  'Failed to fetch dynamically imported module';

/**
 * The scene-boot stall emitted by the shared browser helper
 * (`tests/helpers/waitForScene.ts`) when a scene is still not active once its
 * 20 s bound elapses:
 *
 *   Error: Scene "<key>" did not become active within 20000ms
 *
 * Under host contention a scene's boot (asset decode, first `create()`) can be
 * starved past that bound, so the helper's rejection — a plain `Error:` block,
 * not a Vitest runner artefact — is retryable. Deliberately pinned to the
 * helper's own wording rather than the timeout value or scene key: both vary
 * per spec, while the phrase is the stable contract between the helper and
 * this runner (CG-0MXJ3IC3600338FK).
 */
export const SCENE_BOOT_TIMEOUT_SIGNATURE = 'did not become active within';

/**
 * Signatures that make a run retryable. A run is retried exactly once when
 * every reported error block is attributable to one of these.
 */
export const TRANSIENT_SIGNATURES: readonly string[] = [
  WORKER_TIMEOUT_SIGNATURE,
  BROWSER_DROP_SIGNATURE,
  MODULE_FETCH_SIGNATURE,
  SCENE_BOOT_TIMEOUT_SIGNATURE,
];

/**
 * Signatures whose persistence across BOTH attempts may be accepted as green
 * (CG-0MUF0LU4X006IXXU). Deliberately excludes the retry-only signatures —
 * `MODULE_FETCH_SIGNATURE` and `SCENE_BOOT_TIMEOUT_SIGNATURE` — so a run
 * poisoned by one of them on both attempts keeps the retry's own (failing)
 * status: a deterministic module-resolution regression or a genuinely broken
 * scene boot must never be accepted (CG-0MVNDK56G007C1U7,
 * CG-0MXJ3IC3600338FK).
 */
export const ACCEPTABLE_TRANSIENT_SIGNATURES: readonly string[] = [
  WORKER_TIMEOUT_SIGNATURE,
  BROWSER_DROP_SIGNATURE,
];

/**
 * Wall-clock bound for a single vitest run (milliseconds). When a run
 * exceeds this bound it is treated as a hang and aborted
 * (CG-0MT08R2QR0070F3N). Default: 10 minutes — ample for the browser stage
 * (~24 files at 8-10s each) with headroom for CPU contention, while still
 * failing fast on a true hang. Override with `--timeout-ms <n>`.
 *
 * The unit stage does NOT use this default: it derives its own hybrid,
 * load-aware bound (`deriveUnitBound`, SA-0MWEURUYL004I470) so a contended
 * host is not handed a bound calibrated for an idle one. Every other stage
 * keeps this default unless pinned with `--timeout-ms`.
 */
export const DEFAULT_RUN_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Exit code reported when a run exceeds the wall-clock bound. 124 is the
 * conventional "timeout" exit code (same as GNU timeout) and is never
 * produced by vitest itself (vitest exits 0 or 1).
 */
export const HANG_TIMEOUT_EXIT_CODE = 124;

/**
 * Grace period (ms) between the SIGTERM and SIGKILL escalation when a run
 * exceeds the wall-clock bound: SIGTERM gives vitest a chance to shut its
 * workers/browser down cleanly; SIGKILL guarantees the abort completes
 * even if the process ignores the signal.
 */
export const KILL_GRACE_MS = 5000;

/**
 * Wall-clock bound for the pre-flight `vitest list` collection (ms). A
 * static-parse list adds a few seconds; the bound only guarantees the
 * pre-flight can never hang the gate.
 */
export const LIST_TIMEOUT_MS = 120_000;

// ── Host contention sampler ──────────────────────────────────────────────

/** Readers that can be injected for testing. */
export interface HostReaders {
  /** Returns the 1-minute load average, or null/undefined if unavailable. */
  readLoadAvg: () => number | null | undefined;
  /** Returns the number of logical CPU cores. */
  readCpuCount: () => number | undefined;
}

/** Result of a host contention sample. */
export interface HostContention {
  /** 1-minute load average, or null when unavailable (Windows or reader error). */
  load1m: number | null;
  /** Logical CPU core count (never zero — degrades to 1 on invalid input). */
  cpuCount: number;
}

const DEFAULT_READ_LOAD_AVG: HostReaders['readLoadAvg'] = () => {
  const avg = os.loadavg();
  return avg[0];
};

const DEFAULT_READ_CPU_COUNT: HostReaders['readCpuCount'] = () => os.cpus().length;

/**
 * Sample the host's contention state: 1-minute load average and core count.
 *
 * Load is unavailable on Windows (load average is meaningless there), and the
 * reader may throw (e.g. resource exhaustion); in both cases `load1m` is
 * `null`. Invalid core counts (zero, NaN, undefined) degrade to `1` to avoid
 * division-by-zero in scaling logic.
 *
 * Consumers should call this once before starting a stage to size the bound
 * and once after abort for the diagnostic; both calls go through the same
 * injected seam so the numbers are consistent.
 *
 * @param readers - Injected readers for testing; defaults to `node:os`.
 * @returns `{ load1m, cpuCount }` — never throws, never returns invalid
 *          values.
 */
export function sampleHostContention(
  readers?: HostReaders,
): HostContention {
  const { readLoadAvg = DEFAULT_READ_LOAD_AVG, readCpuCount = DEFAULT_READ_CPU_COUNT } =
    readers ?? {};

  let load1m: number | null = null;
  try {
    const raw = readLoadAvg();
    if (raw != null && Number.isFinite(raw) && raw >= 0) {
      load1m = raw;
    }
  } catch {
    // Reader error (e.g. resource exhaustion) — load is unavailable.
  }

  // Windows: os.loadavg() exists but returns [0,0,0] which is meaningless.
  // We rely on the reader to return null there (the caller sets this up).

  let cpuCount = readCpuCount();
  if (
    cpuCount == null ||
    !Number.isFinite(cpuCount) ||
    cpuCount <= 0
  ) {
    cpuCount = 1;
  }

  return { load1m, cpuCount };
}

/**
 * Derive the unit-stage wall-clock bound using the hybrid strategy:
 *   floor 600s (raised from 300s) × load-aware factor, capped at 1200s ceiling.
 *
 * The factor is `clamp((load1m / cpuCount) / 0.75, 1, 2)` — at ≤0.75 load per
 * core the floor applies; at ≥1.5 load per core the ceiling applies (e.g. 24
 * load on 16 cores = 1.5/core → 1200s).
 *
 * On Windows (load unavailable) or when the sampled load is null, the floor
 * applies without scaling. An explicit `--timeout-ms` overrides this entirely
 * and is handled by the caller (`parseRunnerArgs`).
 *
 * Both constants are the per-host floor/ceiling an operator can read without
 * running a suite, and the computed bound never leaves that closed range.
 * Inner bounds must fit the outer gate budget: unit ceiling 1200 + browser
 * 1200 + two `vitest list` pre-flights 240 = 2640 s, ~2700 s with
 * orchestration, against `.pi/test-config.json` `timeoutPerCommand` = 3000 s.
 *
 * @param contention - Result from `sampleHostContention`.
 * @returns The bound in milliseconds, clamped between floor and ceiling.
 */
export const UNIT_FLOOR_MS = 600_000;  // 600 s — 2.8x worst measured green stage
export const UNIT_CEILING_MS = 1_200_000; // 1200 s — matches browser bound

/**
 * Measured baseline behind `UNIT_FLOOR_MS` (SA-0MWEURUYL004I470): ten green
 * unit stages recorded in `.worklog/cache` — 88, 96, 106, 111, 128, 141, 147,
 * 149, 206, 217 s (worst 217 s, 2026-11-11). The floor is 2.8x the worst
 * observation; the old fixed 300 s bound was only 1.4x it, which is why a
 * contended host aborted a green stage. Recorded as a constant so the numbers
 * live beside the bound they justify, and so the docs and the code cannot
 * drift apart.
 */
export const MEASURED_UNIT_STAGE_SECS: readonly number[] = [
  88, 96, 106, 111, 128, 141, 147, 149, 206, 217,
];

export function deriveUnitBound(contention: HostContention): number {
  if (contention.load1m === null) {
    return UNIT_FLOOR_MS;
  }

  const perCore = contention.load1m / contention.cpuCount;
  // Scale factor: 1.0 at ≤0.75 load/core, linear to 2.0 at ≥1.5 load/core.
  const factor = Math.min(2, Math.max(1, perCore / 0.75));
  const bound = UNIT_FLOOR_MS * factor;

  return Math.min(UNIT_CEILING_MS, Math.max(UNIT_FLOOR_MS, bound));
}

/**
 * Exit code reported when the opt-in pre-flight (expected-set derivation)
 * fails or times out. Distinct from a genuine test failure (1) and a hang
 * (124) so a gate operator can tell a collection problem from a red run.
 */
export const PREFLIGHT_FAILURE_EXIT_CODE = 2;

// ── Hang diagnostic ────────────────────────────────────────────────────

/** Context needed by the unified hang-diagnostic builder. */
export interface HangDiagnosticContext {
  /** Stage label, e.g. "unit", "browser", or "vitest list (<args>)". */
  stage: string;
  /** The configured wall-clock bound in milliseconds. */
  boundMs: number;
  /** Wall-clock elapsed time in whole seconds. */
  elapsedSecs: number;
  /** Host contention sample at abort (may be null if unavailable). */
  contention: HostContention | null;
  /**
   * Per-file progress snapshot at abort (see `createHangLocator`). When
   * present the `[hang-locator]` block is appended to the diagnostic.
   */
  locator?: HangLocatorState;
}

/**
 * Unified hang-diagnostic builder. Always renders: the stage, the configured
 * bound, the elapsed wall time, the delta over the bound, and host load
 * average / core count — so a contended host is distinguishable from a
 * genuine hang without opening the cache entry.
 *
 * Guidance is stage-appropriate: the browser block (starved
 * requestAnimationFrame, undestroyed Phaser.Game) is not printed for unit-stage
 * aborts, which instead point at a synchronous loop in test/engine code.
 *
 * When `ctx.locator` is present, the `[hang-locator]` block is appended so a
 * browser-stage hang names the spec that failed to complete
 * (RISE-0MXM672SW004AN17). Without it the output is unchanged.
 */
export function hangDiagnostic(ctx: HangDiagnosticContext): string {
  const { stage, boundMs, elapsedSecs, contention } = ctx;
  const boundSecs = Math.round(boundMs / 1000);
  const delta = elapsedSecs - boundSecs;

  const lines: string[] = [
    `\n[hang-timeout] ${stage} did not complete within ${boundSecs}s — aborting (exit ${HANG_TIMEOUT_EXIT_CODE}).`,
    `elapsed ${elapsedSecs}s (+${delta}s over bound)`,
  ];

  if (contention && contention.load1m !== null) {
    lines.push(
      `host load ${contention.load1m.toFixed(1)} over ${contention.cpuCount} cores`,
    );
  } else if (contention && contention.load1m === null) {
    lines.push(`host load unavailable (${contention.cpuCount} cores)`);
  } else {
    lines.push(`host load unavailable (unknown cores)`);
  }

  // Stage-appropriate guidance.
  if (stage === 'browser') {
    lines.push(
      'The browser stage can stall indefinitely under CPU contention (e.g. a',
      'requestAnimationFrame loop starved of frames, or a Phaser game destroy',
      'that never completes). This is treated as a hang, NOT a transient',
      'failure: no retry is performed. Re-run the suite (ideally without other',
      'CPU-heavy processes competing), or run the suspected file(s) in',
      'isolation via `npx vitest run --project browser tests/<file>` to diagnose.',
    );
  } else {
    // unit, vitest list, or any other stage.
    lines.push(
      'The test engine cannot preempt synchronous JavaScript — a hung',
      'run usually indicates a synchronous loop in test or engine code.',
      'This is treated as a hang, NOT a transient failure:',
      'no retry is performed.',
      `Run one file under --project ${stage === 'vitest list' ? 'unit' : stage} in`,
      'isolation to narrow down the offender.',
    );
  }

  if (ctx.locator) {
    lines.push(formatHangLocator(ctx.locator));
  }

  return lines.join('\n');
}

// ── Per-file hang locator ─────────────────────────────────────

/** Per-file progress snapshot rendered by `formatHangLocator`. */
export interface HangLocatorState {
  /** Files that reported a result (completion record), in completion order. */
  reported: string[];
  /** The in-flight file when one exists, else the latest referenced file. */
  lastStarted: string | null;
  /** The file started but not yet reported, else null. */
  inFlight: string | null;
  /** Expected files with no completion record, in expected order. */
  neverReported: string[];
  /** True when no expected file set was supplied. */
  expectedIndeterminate: boolean;
  /** True when no test file was mentioned at all. */
  noActivity: boolean;
}

/** Incremental per-file progress tracker fed from the spawn sink. */
export interface HangLocator {
  /** Feed a streamed output chunk (may split a line at any byte). */
  ingest(chunk: string): void;
  /** Snapshot the progress observed so far. */
  state(): HangLocatorState;
}

/**
 * A whole-line vitest per-file result line is a COMPLETION record:
 *
 *   ✓ |browser (chromium)| tests/foo.browser.test.ts (3 tests) 1234ms
 *   ❯ |unit| tests/foo.test.ts (1 test | 1 failed) 8ms
 *
 * The optional `|project|` segment is present when a project name is
 * configured; the leading outcome glyph is one of ✓ ❯ × ✗ ↓.
 */
const COMPLETION_LINE_RE =
  /^\s*[✓❯×✗↓]\s+(?:\|[^|\r\n]+\|\s+)?(\S+)\s+\([^)\r\n]*\btests?\b[^)\r\n]*\)/u;

/**
 * A test-file path token on any (non-completion) line — console/`FAIL` lines
 * such as `stdout | tests/foo.browser.test.ts > Suite > a test` or
 * `FAIL |browser| tests/foo.browser.test.ts > Suite > a test`. Naming a test
 * file is ACTIVITY: the run has started (or is reporting on) that file.
 */
const TEST_FILE_TOKEN_RE =
  /([^\s|[\]<>()?#]+?\.(?:test|spec)\.[cm]?[jt]sx?)(?![\w-])/g;

/**
 * Create an incremental per-file progress tracker for one vitest attempt.
 *
 * Progress accumulates as chunks arrive (the runner only retains a bounded
 * 8 MB tail, so parsing the tail at abort would miss earlier completions).
 * Only complete (newline-terminated) lines are interpreted: a chunk may split
 * a line at any point, and an unterminated completion line is NOT counted as
 * a completion (the file stalled mid-report).
 *
 * `expectedFiles` is the expected repo-relative test-file set (from
 * `--expect-project-coverage` / `--expected-file`). When it is absent or
 * empty the tracker degrades to last-started/in-flight only and marks the
 * expectation indeterminate. Memory is O(expected + observed files).
 */
export function createHangLocator(
  expectedFiles?: readonly string[],
): HangLocator {
  const expected: string[] = [];
  const expectedSeen = new Set<string>();
  for (const file of expectedFiles ?? []) {
    const normalised = toRepoRelativePosix(file);
    if (!expectedSeen.has(normalised)) {
      expectedSeen.add(normalised);
      expected.push(normalised);
    }
  }
  const expectedIndeterminate = expected.length === 0;

  const reported: string[] = [];
  const reportedSet = new Set<string>();
  /** file -> sequence of its latest reference (completion or activity). */
  const lastSeen = new Map<string, number>();
  let lastReferenced: string | null = null;
  let sequence = 0;
  let pendingLine = '';

  const touch = (file: string): void => {
    lastSeen.set(file, sequence++);
    lastReferenced = file;
  };

  const processLine = (rawLine: string): void => {
    const line = rawLine.replace(/\r$/, '');
    const completion = COMPLETION_LINE_RE.exec(line);
    if (completion) {
      const file = toRepoRelativePosix(completion[1]);
      if (!reportedSet.has(file)) {
        reportedSet.add(file);
        reported.push(file);
      }
      touch(file);
      return;
    }
    TEST_FILE_TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TEST_FILE_TOKEN_RE.exec(line)) !== null) {
      touch(toRepoRelativePosix(match[1]));
    }
  };

  return {
    ingest(chunk: string): void {
      const parts = (pendingLine + chunk).split('\n');
      pendingLine = parts.pop() ?? '';
      for (const part of parts) processLine(part);
    },
    state(): HangLocatorState {
      const noActivity = lastSeen.size === 0;
      let inFlight: string | null = null;
      if (!noActivity) {
        let bestSeq = -1;
        for (const [file, seq] of lastSeen) {
          if (!reportedSet.has(file) && seq > bestSeq) {
            bestSeq = seq;
            inFlight = file;
          }
        }
        // Files run sequentially, so with an expected set and no explicit
        // reference the first expected file without a completion record is
        // the one the run was on.
        if (inFlight === null && !expectedIndeterminate) {
          inFlight = expected.find((file) => !reportedSet.has(file)) ?? null;
        }
      }
      const lastStarted = noActivity ? null : inFlight ?? lastReferenced;
      const neverReported = expectedIndeterminate
        ? []
        : expected.filter((file) => !reportedSet.has(file));
      return {
        reported: [...reported],
        lastStarted,
        inFlight,
        neverReported,
        expectedIndeterminate,
        noActivity,
      };
    },
  };
}

/**
 * Render the `[hang-locator]` block from a tracker snapshot. Always renders
 * `last-started:`, `in-flight:` and `never-reported:`; an empty set renders
 * `none`, an unknown expectation renders `indeterminate (no expected file
 * set)`, and a run with no per-file activity adds an explicit sentence that
 * the browser never reported a file.
 */
export function formatHangLocator(state: HangLocatorState): string {
  const lines: string[] = [
    '[hang-locator] per-file progress at the bound:',
    `last-started: ${state.lastStarted ?? 'none'}`,
    `in-flight: ${state.inFlight ?? 'none'}`,
  ];
  if (state.expectedIndeterminate) {
    lines.push('never-reported: indeterminate (no expected file set)');
  } else if (state.neverReported.length === 0) {
    lines.push('never-reported: none');
  } else {
    lines.push(`never-reported: ${state.neverReported.length}`);
    for (const file of state.neverReported) lines.push(`  - ${file}`);
  }
  if (state.noActivity) {
    lines.push(
      'no per-file activity: the browser never reported a file (no test file started or completed before the bound).',
    );
  }
  return lines.join('\n');
}

/**
 * Derive a human-readable stage label from the forwarded vitest arguments.
 *
 * @param args - Forwarded CLI arguments (never includes `--timeout-ms`).
 * @returns A stage label such as "unit", "browser", or "vitest list".
 */
export function deriveStage(args: string[]): string {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--project' && i + 1 < args.length) {
      return args[i + 1];
    }
    if (args[i]?.startsWith('--project=')) {
      return args[i].slice('--project='.length);
    }
  }
  return 'unknown project';
}

export interface VitestRunResult {
  /** Process exit code (non-zero on failure or timeout). */
  status: number;
  /** Combined stdout+stderr captured from the run. */
  output: string;
}

/**
 * A single vitest attempt. `args` are the forwarded vitest CLI arguments
 * (never includes `--timeout-ms` — that is consumed by this runner);
 * `timeoutMs` is the wall-clock bound for the attempt.
 */
export type VitestRunner = (
  args: string[],
  timeoutMs: number,
) => Promise<VitestRunResult> | VitestRunResult;

/**
 * A single pre-flight `vitest list` collection. `args` are the collection
 * CLI arguments (subcommand `list` is appended by the production runner);
 * `timeoutMs` is the wall-clock bound for the collection. Injectable so
 * unit tests never need a real vitest process.
 */
export type VitestListRunner = (
  args: string[],
  timeoutMs: number,
) => Promise<VitestRunResult> | VitestRunResult;

/** Thrown by the opt-in expected-set derivation; `main` exits with 2. */
export class PreflightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PreflightError';
  }
}

// ── Argument parsing ─────────────────────────────────────────

export interface ParsedRunnerArgs {
  /** Wall-clock bound for each vitest attempt. */
  timeoutMs: number;
  /** Every argument forwarded to vitest itself. */
  forwarded: string[];
  /** Explicit expected-file values (`--expected-file <path>`, repeatable). */
  expectedFiles: string[];
  /** True when `--expect-project-coverage` was passed. */
  expectProjectCoverage: boolean;
}

/**
 * Parse the runner's own flags out of the CLI arguments, forwarding
 * everything else to vitest:
 *
 *   --timeout-ms <n> | --timeout-ms=<n>          run wall-clock bound
 *   --expected-file <path> | --expected-file=<p> explicit expected file
 *                                                (repeatable)
 *   --expect-project-coverage                    derive the expected set via
 *                                                vitest list pre-flight
 *
 * When no explicit `--timeout-ms` is present and the stage is `unit`, the
 * bound is derived by the hybrid load-aware strategy (`deriveUnitBound` over a
 * fresh `sampleHostContention()`): floor 600s scaled up to a 1200s ceiling by
 * load per core. An explicit `--timeout-ms` is used verbatim and never scaled;
 * every other stage keeps `DEFAULT_RUN_TIMEOUT_MS`.
 *
 * `contention` is injectable so tests never sample the real host.
 *
 * Throws on an invalid value so `main` can exit 2 with a clear message.
 */
export function parseRunnerArgs(
  rawArgs: string[],
  contention?: HostContention,
): ParsedRunnerArgs {
  let explicitTimeoutMs: number | null = null;
  const forwarded: string[] = [];
  const expectedFiles: string[] = [];
  let expectProjectCoverage = false;

  const parsePositiveInt = (raw: string | undefined, flag: string): number => {
    const parsed = Number(raw);
    if (raw === undefined || raw === '' || !Number.isFinite(parsed) || parsed <= 0) {
      throw new Error(
        `Invalid ${flag} value: "${raw}". Expected a positive number of milliseconds.`,
      );
    }
    return parsed;
  };

  for (let i = 0; i < rawArgs.length; i++) {
    const arg = rawArgs[i];
    if (arg === '--timeout-ms') {
      const raw = rawArgs[++i];
      explicitTimeoutMs = parsePositiveInt(raw, '--timeout-ms');
      continue;
    }
    if (arg.startsWith('--timeout-ms=')) {
      const raw = arg.slice('--timeout-ms='.length);
      explicitTimeoutMs = parsePositiveInt(raw, '--timeout-ms');
      continue;
    }
    if (arg === '--expected-file') {
      const raw = rawArgs[++i];
      if (raw === undefined || raw === '') {
        throw new Error('Invalid --expected-file: missing value. Expected a test-file path.');
      }
      expectedFiles.push(raw);
      continue;
    }
    if (arg.startsWith('--expected-file=')) {
      const raw = arg.slice('--expected-file='.length);
      if (raw === '') {
        throw new Error('Invalid --expected-file: missing value. Expected a test-file path.');
      }
      expectedFiles.push(raw);
      continue;
    }
    if (arg === '--expect-project-coverage') {
      expectProjectCoverage = true;
      continue;
    }
    forwarded.push(arg);
  }

  // Explicit override wins verbatim; otherwise the unit stage derives its
  // hybrid load-aware bound and every other stage keeps the default.
  const timeoutMs =
    explicitTimeoutMs ??
    (deriveStage(forwarded) === 'unit'
      ? deriveUnitBound(contention ?? sampleHostContention())
      : DEFAULT_RUN_TIMEOUT_MS);

  return { timeoutMs, forwarded, expectedFiles, expectProjectCoverage };
}

/** Backwards-compatible subset parser kept for imports that referenced it. */
export function parseTimeoutArgs(
  args: string[],
  contention?: HostContention,
): {
  timeoutMs: number;
  forwarded: string[];
} {
  const parsed = parseRunnerArgs(args, contention);
  return { timeoutMs: parsed.timeoutMs, forwarded: parsed.forwarded };
}

// ── Expected-set derivation (pre-flight `vitest list`) ───────

/**
 * Normalise a single file reference to a repo-relative POSIX path.
 *
 * Browser mode reports modules with URL-ish names, so besides plain paths
 * this accepts `file:///…`, `http(s)://<host>/@fs/<abs path>` (Vite's
 * filesystem escape used by Vitest browser modules) and a trailing
 * `?query`/`#hash` on any of them.
 */
export function toRepoRelativePosix(file: string, cwd: string = process.cwd()): string {
  let resolved = file.trim().replace(/[?#].*$/, '');
  if (resolved.startsWith('file://')) {
    resolved = fileURLToPath(resolved);
  } else if (/^https?:\/\//.test(resolved)) {
    const pathname = new URL(resolved).pathname;
    // Vite serves out-of-root files under /@fs/<absolute path>.
    resolved = pathname.startsWith('/@fs/') ? pathname.slice('/@fs'.length) : pathname;
  } else if (resolved.startsWith('/@fs/')) {
    resolved = resolved.slice('/@fs'.length);
  }
  let rel: string;
  if (path.isAbsolute(resolved)) {
    rel = path.relative(cwd, resolved);
  } else {
    // Already relative — strip a leading ./ and normalise separators.
    rel = resolved;
  }
  return rel.split(path.sep).join('/').replace(/^\.\//, '');
}

/** Normalise, de-duplicate and sort a file list to repo-relative POSIX paths. */
export function normaliseFiles(
  files: Iterable<string>,
  cwd: string = process.cwd(),
): string[] {
  const set = new Set<string>();
  for (const file of files) {
    set.add(toRepoRelativePosix(file, cwd));
  }
  return [...set].sort();
}

/**
 * Parse `vitest list --filesOnly --json` stdout into a normalised
 * repo-relative POSIX set. Accepts both the array shape
 * `[{ file, projectName }, …]` / `["path", …]` (Vitest 4.x) and a
 * `{ testFiles: [...] }` wrapper for older consumers. Throws on JSON that
 * is neither.
 *
 * Tolerates leading non-JSON banner lines (e.g. the browser project config's
 * `browser.isolate` deprecation warning, which vitest prints on stdout before
 * the payload): the first line that opens a JSON array/object is parsed from
 * there. A payload that still does not parse throws, so callers fail closed.
 */
export function parseExpectedSet(
  stdout: string,
  cwd: string = process.cwd(),
): string[] {
  const data: unknown = JSON.parse(extractJsonPayload(stdout));
  const files: string[] = [];
  const collect = (entry: unknown): string | null => {
    if (typeof entry === 'string') return entry;
    if (typeof entry === 'object' && entry !== null) {
      const rec = entry as { file?: unknown };
      if (typeof rec.file === 'string') return rec.file;
    }
    return null;
  };
  if (Array.isArray(data)) {
    for (const entry of data) {
      const file = collect(entry);
      if (file !== null) files.push(file);
    }
  } else if (typeof data === 'object' && data !== null) {
    const wrapper = data as { testFiles?: unknown };
    if (Array.isArray(wrapper.testFiles)) {
      for (const entry of wrapper.testFiles) {
        const file = collect(entry);
        if (file !== null) files.push(file);
      }
    }
  }
  return normaliseFiles(files, cwd);
}

/**
 * Extract the JSON document from `vitest list --json` stdout, skipping leading
 * non-JSON banner lines (deprecation warnings, notices). Returns the original
 * string when nothing better can be found, so `JSON.parse` reports the
 * original error.
 */
function extractJsonPayload(stdout: string): string {
  const trimmed = stdout.trim();
  try {
    JSON.parse(trimmed);
    return trimmed;
  } catch {
    // fall through to banner skipping
  }
  const lines = stdout.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const first = lines[i].trimStart();
    if (!first.startsWith('[') && !first.startsWith('{')) continue;
    const candidate = lines.slice(i).join('\n').trim();
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // keep looking for a later JSON opener
    }
  }
  return trimmed;
}

/**
 * True when a failed `vitest list` invocation most plausibly rejected the
 * `--staticParse` flag (Vitest 3.x consumers) rather than some other error.
 * Deliberately tolerant — a false positive merely triggers one extra
 * collection attempt without the flag, which fails closed identically.
 */
export function looksLikeUnknownStaticParse(output: string): boolean {
  const lower = output.toLowerCase();
  return (
    /unknown option/i.test(lower) ||
    (lower.includes('staticparse') && /error|invalid|unexpected|not a valid|option/i.test(lower))
  );
}

/**
 * Injectable inputs for the pre-flight's hang diagnostic
 * (SA-0MWEURUYL004I470). Both default to live values in production and are
 * injected in tests so no test ever reads the real clock or host load.
 */
export interface PreflightHangOptions {
  /** Host contention sample to render; `undefined` takes a live sample. */
  contention?: HostContention | null;
  /** Monotonic milliseconds clock used to measure the pre-flight's wall time. */
  now?: () => number;
}

/**
 * Derive the expected repo-relative test-file set from a collection-only
 * `vitest list --filesOnly --json` over the forwarded args. Uses
 * `--staticParse` (no test imports, so the browser stage pays no second
 * Chromium start); if the consumer's vitest version rejects the flag it is
 * retried once without it before failing closed.
 *
 * Fails closed on every failure mode (PreflightError): non-zero status
 * after the degradation retry, hang (exit 124), an empty file set, or
 * unparsable JSON. Callers must treat the error as "expectation unknown ⇒
 * refuse to run the gate" — they must never silently downgrade to no
 * expectation (AC 9 of CG-0MVL21CVM003VK5H).
 *
 * A hang renders the same `hangDiagnostic` block as every other stage
 * (SA-0MWEURUYL004I470): the stage label, the configured bound, the MEASURED
 * elapsed wall time, the delta over the bound and the host load at abort.
 * The elapsed time is timed around the collection attempts and the load is
 * sampled through `sampleHostContention` — the bound is never passed off as
 * the elapsed time.
 */
export async function deriveExpectedFiles(
  forwarded: string[],
  runList: VitestListRunner,
  cwd: string = process.cwd(),
  timeoutMs: number = LIST_TIMEOUT_MS,
  options: PreflightHangOptions = {},
): Promise<string[]> {
  const now = options.now ?? (() => Date.now());
  const startedAtMs = now();
  const collectionArgs = (withStaticParse: boolean): string[] => {
    const base = ['--filesOnly', '--json'];
    const args = withStaticParse ? ['--staticParse', ...base] : base;
    return [...args, ...forwarded];
  };

  let result = await runList(collectionArgs(true), timeoutMs);
  if (result.status !== 0 && looksLikeUnknownStaticParse(result.output)) {
    // Degradation for Vitest 3.x consumers that reject --staticParse.
    result = await runList(collectionArgs(false), timeoutMs);
  }

  if (result.status === HANG_TIMEOUT_EXIT_CODE) {
    const elapsedSecs = Math.max(1, Math.round((now() - startedAtMs) / 1000));
    throw new PreflightError(
      hangDiagnostic({
        stage: 'vitest list',
        boundMs: timeoutMs,
        elapsedSecs,
        contention:
          options.contention === undefined
            ? sampleHostContention()
            : options.contention,
      }),
    );
  }
  if (result.status !== 0) {
    const tail = result.output.trim().split('\n').slice(-6).join('\n');
    throw new PreflightError(
      `vitest list exited ${result.status}${tail ? `:\n${tail}` : ''}`,
    );
  }
  let files: string[];
  try {
    files = parseExpectedSet(result.output, cwd);
  } catch (err) {
    throw new PreflightError(
      `vitest list produced unparsable JSON (${(err as Error).message})`,
    );
  }
  if (files.length === 0) {
    throw new PreflightError(
      'vitest list returned an empty file set — failing closed (an empty project cannot be ' +
        'distinguished from a broken collection, so no expectation is assumed)',
    );
  }
  return files;
}

/** Human-readable diagnostic for a failed pre-flight collection. */
export function preflightFailureMessage(problem: string): string {
  return [
    `[preflight-failed] Could not derive the expected test-file set (vitest list --filesOnly --json): ${problem}`,
    'The coverage gate fails closed: without a trustworthy expectation it cannot prove the run',
    'executed the intended suite, so no test run is attempted.',
  ].join('\n');
}

// ── Executed-set capture ─────────────────────────────────────

/**
 * Captures the set of test files a vitest attempt actually executed.
 *
 * The preferred mechanism injects the JSON reporter alongside the default
 * reporter: `--reporter=default --reporter=json --outputFile.json=<tmp>`,
 * so the executed set is exact (it records every file that completed,
 * passing or failing) and independent of the caller's own reporters, while
 * the default reporter output (which the masking guard and the `Test Files
 * N passed (N)` summary detection rely on) is preserved. The temp artifact
 * is removed after the attempt.
 *
 * `readExecutedFiles` is injectable so unit tests can supply the set
 * without touching the filesystem; when it is absent the produced JSON
 * artifact is parsed, falling back to default-reporter per-file lines only
 * if the artifact is missing/unreadable.
 */
export class ExecutedSetCapture {
  private static counter = 0;
  readonly artefactPath: string;
  private readonly cwd: string;
  private readonly reader:
    | ((result: VitestRunResult, artefactPath: string) => string[] | null)
    | undefined;

  constructor(options: {
    /** Directory for the JSON artifact; defaults to os.tmpdir(). */
    workDir?: string;
    cwd?: string;
    readExecutedFiles?: (result: VitestRunResult, artefactPath: string) => string[] | null;
  }) {
    this.cwd = options.cwd ?? process.cwd();
    this.artefactPath = path.join(
      options.workDir ?? os.tmpdir(),
      `vitest-executed-${process.pid}-${ExecutedSetCapture.counter++}.json`,
    );
    this.reader = options.readExecutedFiles;
  }

  /** Append the capture flags to the forwarded vitest args. */
  augmentArgs(args: string[]): string[] {
    return [
      ...args,
      '--reporter=default',
      '--reporter=json',
      `--outputFile.json=${this.artefactPath}`,
    ];
  }

  /**
   * The repo-relative POSIX set of files executed by a finished attempt,
   * or `null` when the set is indeterminable (hang, missing artifact and
   * no parseable per-file lines). A caller that supplied an expectation
   * must treat `null` as a coverage failure.
   */
  executedFiles(result: VitestRunResult): string[] | null {
    if (result.status === HANG_TIMEOUT_EXIT_CODE) return null;
    if (this.reader) return this.reader(result, this.artefactPath);
    return defaultReadExecutedFiles(result.output, this.artefactPath, this.cwd);
  }

  /** Best-effort removal of the temp JSON artifact. */
  cleanup(): void {
    try {
      fs.rmSync(this.artefactPath, { force: true });
    } catch {
      /* best-effort */
    }
  }
}

/**
 * Default executed-file-set reader: parse the injected JSON reporter
 * artifact first (exact), then fall back to default-reporter per-file lines
 * only if the artifact is missing or yields an empty set. Returns `null`
 * when neither source yields a set — "expectation supplied but executed set
 * indeterminable".
 */
export function defaultReadExecutedFiles(
  output: string,
  artefactPath: string,
  cwd: string = process.cwd(),
): string[] | null {
  try {
    if (fs.existsSync(artefactPath)) {
      const data = JSON.parse(fs.readFileSync(artefactPath, 'utf8')) as {
        testResults?: Array<{ name?: unknown }>;
      };
      const names = (data.testResults ?? [])
        .map((r) => r.name)
        .filter((n): n is string => typeof n === 'string');
      if (names.length > 0) return normaliseFiles(names, cwd);
    }
  } catch {
    /* fall through to per-file line parsing */
  }
  const fromLines = parseExecutedFromOutput(output, cwd);
  return fromLines;
}

/**
 * Fallback executed-set parser for default-reporter per-file lines:
 *
 *   ✓ |unit| tests/foo.test.ts (2 tests) 65ms
 *   ❯ |unit| tests/foo.test.ts (1 test | 1 failed) 8ms
 *
 * Returns `null` when no per-file lines are found (weaker than the JSON
 * artifact; sufficient only when the output still shows each executed file).
 */
export function parseExecutedFromOutput(
  output: string,
  cwd: string = process.cwd(),
): string[] | null {
  const files = new Set<string>();
  const re = /^\s*[✓×❯✗↓]\s+(?:\|[^|\r\n]+\|\s+)?(\S+)\s+\(\d+ tests?/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(output)) !== null) {
    const file = match[1];
    if (file) files.add(toRepoRelativePosix(file, cwd));
  }
  return files.size > 0 ? [...files].sort() : null;
}

// ── Coverage evaluation ──────────────────────────────────────

export interface CoverageReport {
  ok: boolean;
  /** Size of the expected set. */
  expected: number;
  /** Size of the executed set; `null` when indeterminable. */
  ran: number | null;
  /** Expected files that never ran (repo-relative POSIX, sorted). */
  missing: string[];
  /** Files that ran beyond the expected set (repo-relative POSIX, sorted). */
  extra: string[];
  /** True when an expectation was supplied but the executed set was unreadable. */
  indeterminate: boolean;
}

/**
 * Compare the executed file set against the expectation. Any difference —
 * missing OR extra — fails; an unreadable executed set (`ran === null`)
 * fails closed as `indeterminate`. Lists are normalized/deduplicated so the
 * comparison is set-based, not order-dependent.
 */
export function evaluateCoverage(
  expected: string[],
  ran: string[] | null,
  cwd: string = process.cwd(),
): CoverageReport {
  const normalisedRan = ran ? normaliseFiles(ran, cwd) : null;
  const expectedN = normaliseFiles(expected, cwd);
  if (normalisedRan === null) {
    return {
      ok: false,
      expected: expectedN.length,
      ran: null,
      missing: [...expectedN],
      extra: [],
      indeterminate: true,
    };
  }
  const missing = expectedN.filter((f) => !normalisedRan.includes(f));
  const extra = normalisedRan.filter((f) => !expectedN.includes(f));
  return {
    ok: missing.length === 0 && extra.length === 0,
    expected: expectedN.length,
    ran: normalisedRan.length,
    missing,
    extra,
    indeterminate: false,
  };
}

/**
 * Multi-line coverage failure diagnostic (written to stderr alongside the
 * non-zero exit): names every missing and every extra file, and states
 * `expected=N ran=M` (AC 3 of CG-0MVL21CVM003VK5H).
 */
export function coverageDiagnostic(report: CoverageReport): string {
  const ranLabel = report.indeterminate ? 'indeterminate' : String(report.ran);
  const lines = [
    `[coverage-failed] Vitest run's executed file set differs from the expected project set (expected=${report.expected} ran=${ranLabel}).`,
  ];
  if (report.indeterminate) {
    lines.push(
      'The executed file set could not be determined from the attempt (the JSON reporter',
      'artifact and per-file report lines were both unavailable). An expectation was',
      'supplied, so an unverifiable run is treated as a genuine coverage failure.',
    );
  }
  if (report.missing.length > 0) {
    lines.push(`Missing files (never executed; ${report.missing.length}):`);
    for (const file of report.missing) lines.push(`  - ${file}`);
  }
  if (report.extra.length > 0) {
    lines.push(`Extra files (executed but not expected; ${report.extra.length}):`);
    for (const file of report.extra) lines.push(`  - ${file}`);
  }
  return lines.join('\n');
}

// ── Coverage-aware runWithRetry ──────────────────────────────

export interface RunWithRetryOptions {
  /**
   * Expected repo-relative POSIX test-file set. Absent or empty = no
   * expectation (legacy behaviour, byte-identical decisions).
   */
  expectedFiles?: string[];
  /** Injectable executed-set reader (see ExecutedSetCapture). */
  readExecutedFiles?: (result: VitestRunResult, artefactPath: string) => string[] | null;
  /** Directory for the captured JSON artifact (defaults to os.tmpdir()). */
  workDir?: string;
}

/** How the `[vitest-runner]` summary line records the expectation. */
export type RunCoverageLabel =
  | { kind: 'unset' }
  | { kind: 'set'; expected: number; ran: number }
  | { kind: 'set-indeterminate'; expected: number };

export function coverageLabelFromReport(report: CoverageReport): RunCoverageLabel {
  if (report.indeterminate || report.ran === null) {
    return { kind: 'set-indeterminate', expected: report.expected };
  }
  return { kind: 'set', expected: report.expected, ran: report.ran };
}

/** The auditable expectation suffix for the summary line. */
export function coverageSuffix(label: RunCoverageLabel): string {
  switch (label.kind) {
    case 'unset':
      return ' expected=unset';
    case 'set':
      return ` expected=${label.expected} ran=${label.ran}`;
    case 'set-indeterminate':
      return ` expected=${label.expected} ran=indeterminate`;
  }
}

/**
 * True when a retry is allowed.
 *
 * Two shapes qualify (CG-0MUF0LU4X006IXXU, CG-0MUIMM28K001W88F), plus the
 * aborted unhandled-error form (RISE-0MX4QPZJN0053X0S):
 *
 *   1. An all-passed transient failure — every test file passed and the sole
 *      error is a transient signature.
 *   2. An *attributable* failed-file transient — the summary reports failed
 *      files/tests, but every error block in the output is the transient
 *      signature itself (`failuresAreTransientOnly`). This is the failed-file
 *      variant of the same contention transient that previously defeated the
 *      all-passed-only guard and failed the gate spuriously.
 *   3. An *attributable* aborted run — Vitest 4's unhandled-error form
 *      (`Test Files   (N)` with no passed count and `Errors N error`) whose
 *      every error block is the transient signature
 *      (`hasTransientRecoveryShape`). A browser WebSocket drop that kills the
 *      run mid-file used to print this shape, which matched neither branch
 *      above, so the retry never happened and the gate recorded a
 *      `test_failure` with no test name.
 *
 * Any of `TRANSIENT_SIGNATURES` qualifies here, including
 * `MODULE_FETCH_SIGNATURE` (CG-0MVNDK56G007C1U7) and
 * `SCENE_BOOT_TIMEOUT_SIGNATURE` (CG-0MXJ3IC3600338FK). Anything else — a
 * genuine assertion/original error, a missing summary, or a failure whose
 * errors cannot be attributed to the signature — returns false, so a retry
 * can never mask a real failure.
 */
export function shouldRetryOnce(output: string): boolean {
  return hasTransientRecoveryShape(output, TRANSIENT_SIGNATURES);
}

/**
 * True when a run that already failed once may be ACCEPTED as green after the
 * retry. Same two attribution shapes as `shouldRetryOnce`, but restricted to
 * `ACCEPTABLE_TRANSIENT_SIGNATURES` (signatures 1 and 2). The retry-only
 * module-fetch and scene-boot-stall signatures keep the retry's own status, so
 * a deterministic failure always surfaces (CG-0MVNDK56G007C1U7,
 * CG-0MXJ3IC3600338FK). The behaviour for the two original signatures is
 * unchanged (CG-0MUF0LU4X006IXXU).
 */
export function shouldAcceptBothAttempts(output: string): boolean {
  return hasTransientRecoveryShape(output, ACCEPTABLE_TRANSIENT_SIGNATURES);
}

/** True when the output contains any of `TRANSIENT_SIGNATURES`. */
export function hasTransientSignature(output: string): boolean {
  return containsAny(output, TRANSIENT_SIGNATURES);
}

/** True when `output` contains at least one of `signatures`. */
function containsAny(output: string, signatures: readonly string[]): boolean {
  return signatures.some((signature) => output.includes(signature));
}

/**
 * Vitest 4's summary for a run that aborted before any file produced a
 * per-file result: the passed count is **empty** and only the declared file
 * total is printed — `Test Files   (2)`. Deliberately anchored on the empty
 * count slot: an all-passed summary (`Test Files 2 passed (2)`) and a failed
 * summary (`Test Files 1 failed | 1 passed (2)`) have a count there and are
 * handled by the branches around it.
 */
export const ABORTED_FILE_SUMMARY_RE = /Test Files\s+\(\d+\)/;

/**
 * Vitest 4's unhandled-error summary line — `Errors  1 error` / `Errors  2
 * errors`. Printed when the run was poisoned by something that is not a test
 * failure (Vitest's "Unhandled Error" block), which is the shape a browser
 * WebSocket drop takes when it aborts the run mid-file (RISE-0MX4QPZJN0053X0S).
 */
export const UNHANDLED_ERROR_SUMMARY_RE = /Errors\s+\d+\s+errors?/;

/**
 * The shared attribution shape behind `shouldRetryOnce` /
 * `shouldAcceptBothAttempts`: the output must carry one of `signatures`, and
 * either every file passed with that as the sole error, or the failed summary
 * is attributable solely to `signatures`.
 *
 * Three summary shapes qualify (RISE-0MX4QPZJN0053X0S adds the third):
 *
 *   1. An all-passed summary — `Test Files N passed (N)`.
 *   2. A failed summary whose every error block is attributable.
 *   3. An **aborted** run — `Test Files   (N)` together with `Errors N error`:
 *      Vitest 4's unhandled-error form, printed when the drop killed the run
 *      before any per-file result existed. It is never taken at face value:
 *      the block attribution requirement still applies, so an aborted run
 *      carrying a genuine assertion/original error stays unattributable and
 *      is never retried into green (the masking guard).
 */
function hasTransientRecoveryShape(
  output: string,
  signatures: readonly string[],
): boolean {
  if (!containsAny(output, signatures)) return false;
  const hasFailedFiles = /Test Files\s+\d+\s+failed/.test(output);
  const hasFailedTests = /Tests\s+\d+\s+failed/.test(output);
  if (hasFailedFiles || hasFailedTests) {
    return failuresAreTransientOnly(output, signatures);
  }
  if (/Test Files\s+\d+\s+passed \(\d+\)/.test(output)) return true;
  const abortSummary =
    ABORTED_FILE_SUMMARY_RE.test(output) &&
    UNHANDLED_ERROR_SUMMARY_RE.test(output);
  if (abortSummary) return failuresAreTransientOnly(output, signatures);
  return false;
}

/**
 * Split the run output into error blocks — each is the text from an error
 * line up to (but not including) the next error line. Vitest prints one such
 * block per unhandled error and per failed test/suite, so attributing each
 * block independently tells us whether the reported failures are the
 * transient signature itself or a genuine assertion/original error.
 */
export function errorBlocks(output: string): string[] {
  const starts: number[] = [];
  const re = /^(?:[A-Za-z][\w.]*)?Error(?:\s*\[[^\]]*\])?:/gm;
  let match: RegExpExecArray | null;
  while ((match = re.exec(output)) !== null) {
    starts.push(match.index);
  }
  return starts.map((start, i) => output.slice(start, starts[i + 1] ?? output.length));
}

/**
 * True when the run's failure evidence consists *only* of a transient
 * signature: at least one error block is present, and every error block
 * contains one of `signatures` (default: every retryable signature in
 * `TRANSIENT_SIGNATURES`). This is the attribution step that lets the masking
 * guard recover a `1 failed` worker-timeout run (the poisoned file's only
 * error is the timeout itself) while still refusing a genuine assertion
 * failure that merely coincides with the signature
 * (CG-0MUIMM28K001W88F approach (a)).
 *
 * A block is the text from an error line up to the next error line, so
 * Vitest's `Error: <message>` + `Caused by: <cause>` pair (`Caused by:` is not
 * an error-line start) counts as ONE block — the module-fetch cause therefore
 * attributes the `Failed to import test file` block to
 * `MODULE_FETCH_SIGNATURE` (CG-0MVNDK56G007C1U7).
 *
 * Requiring at least one transient block keeps a bare failed summary with the
 * signature string elsewhere (no attributable error) from being accepted.
 */
export function failuresAreTransientOnly(
  output: string,
  signatures: readonly string[] = TRANSIENT_SIGNATURES,
): boolean {
  const blocks = errorBlocks(output);
  if (blocks.length === 0) return false;
  return blocks.every((block) => containsAny(block, signatures));
}

/**
 * Run vitest (with retry-once) and return the final exit code.
 * `run` is injectable for tests; the production runner is `runVitestAsync`.
 *
 * A wall-clock bound is applied to every attempt via `timeoutMs` (default
 * `DEFAULT_RUN_TIMEOUT_MS`). When an attempt exceeds the bound it reports
 * `HANG_TIMEOUT_EXIT_CODE` (124) and is NEVER retried — a genuine hang must
 * surface, not be masked.
 *
 * Transient recovery, in two stages. First, `shouldRetryOnce` decides whether
 * the run is recoverable: either an all-passed transient failure, or a
 * failed-file summary whose every reported error is the transient signature
 * itself (CG-0MUF0LU4X006IXXU, CG-0MUIMM28K001W88F):
 *
 *   1. Retry once after an attributable transient failure.
 *   2. If the retry is ALSO an attributable transient failure of an
 *      *acceptable* signature (worker RPC timeout or browser WebSocket drop),
 *      accept the run as green (exit 0). No test failure was masked — the
 *      guard attributed every reported failure to the transient signature.
 *      `MODULE_FETCH_SIGNATURE` and `SCENE_BOOT_TIMEOUT_SIGNATURE` are
 *      deliberately excluded from this acceptance (`shouldAcceptBothAttempts`):
 *      both are retry-only recovery — a deterministic module-resolution
 *      regression or a genuinely broken scene boot reproduces identically —
 *      so their retry's own status stands
 *      (CG-0MVNDK56G007C1U7, CG-0MXJ3IC3600338FK).
 *
 * Opt-in coverage gate (AC 2/4 of CG-0MVL21CVM003VK5H): when `options.
 * expectedFiles` is supplied, every attempt's executed file set is captured
 * and compared against the expectation — on the first attempt before the
 * retry decision and again on the second before any acceptance. A set
 * difference (missing OR extra files) is a genuine failure: non-zero exit
 * (1), never `accepted-transient`, never converted to green by the retry,
 * regardless of the attempt's own exit code (a dropped group can exit 0
 * with an all-passed summary). "Expectation supplied but executed set
 * indeterminable" fails identically. When no expectation is supplied every
 * decision and exit code is identical to the pre-coverage runner.
 *
 * A final `[vitest-runner] attempts=N status=S outcome=... args="..."` line
 * is emitted via `warn` after every run, so the attempt count and outcome
 * stay visible without parsing the whole captured output. When an
 * expectation is active the line additionally records `expected=N ran=M`
 * (or `expected=unset` when none), making the acceptance decision auditable.
 * (`scripts/run-ci-tests.sh` no longer truncates stage output, but the
 * one-line summary remains the canonical machine-readable diagnostic;
 * CG-0MUIMM28K001W88F.)
 */
export async function runWithRetry(
  args: string[],
  run: VitestRunner,
  warn: (msg: string) => void = console.warn,
  timeoutMs: number = DEFAULT_RUN_TIMEOUT_MS,
  options: RunWithRetryOptions = {},
): Promise<number> {
  const { expectedFiles, readExecutedFiles, workDir } = options;
  const hasExpectation = (expectedFiles?.length ?? 0) > 0;

  /** One attempt; when an expectation is active, capture the executed set. */
  const attemptOnce = async (): Promise<{
    result: VitestRunResult;
    ran: string[] | null;
  }> => {
    if (!hasExpectation) return { result: await run(args, timeoutMs), ran: null };
    const capture = new ExecutedSetCapture({ workDir, readExecutedFiles });
    try {
      const result = await run(capture.augmentArgs(args), timeoutMs);
      return { result, ran: capture.executedFiles(result) };
    } finally {
      capture.cleanup();
    }
  };

  const coverageReport = (ran: string[] | null): CoverageReport | null =>
    hasExpectation ? evaluateCoverage(expectedFiles!, ran) : null;

  const summary = (
    attempts: number,
    status: number,
    outcome: string,
    label: RunCoverageLabel,
  ): string => runSummary(args, attempts, status, outcome, label);

  const first = await attemptOnce();

  // Hang semantics are unchanged and take precedence over any coverage
  // check (AC 8): a hang is reported, never retried.
  if (first.result.status === HANG_TIMEOUT_EXIT_CODE) {
    warn(
      summary(
        1,
        first.result.status,
        'hang',
        hasExpectation ? { kind: 'set-indeterminate', expected: expectedFiles!.length } : { kind: 'unset' },
      ),
    );
    return first.result.status;
  }

  const firstCoverage = coverageReport(first.ran);

  // Coverage violation on the first attempt: never accepted. With an
  // attributable transient excuse, retry once (the drop may have been a
  // one-off contention artefact); otherwise fail now.
  if (firstCoverage && !firstCoverage.ok) {
    if (!shouldRetryOnce(first.result.output)) {
      warn(coverageDiagnostic(firstCoverage) + '\n');
      warn(summary(1, 1, 'coverage-failed', coverageLabelFromReport(firstCoverage)));
      return 1;
    }
  } else if (first.result.status === 0) {
    // Clean run: no retry, no coverage issue.
    warn(summary(1, 0, 'clean', firstCoverage ? coverageLabelFromReport(firstCoverage) : { kind: 'unset' }));
    return 0;
  } else if (!shouldRetryOnce(first.result.output)) {
    // Genuine failure (non-zero, not attributable to the transient) — no retry.
    warn(summary(1, first.result.status, 'failed', firstCoverage ? coverageLabelFromReport(firstCoverage) : { kind: 'unset' }));
    return first.result.status;
  }

  // Recoverable: attributable transient failure, or a coverage violation
  // with a transient excuse. Retry exactly once.
  warn(
    '\n[retry] Vitest transient failure (worker RPC timeout, browser connection drop, ' +
      'module fetch failure, or scene-boot stall) detected with no attributable test ' +
      'failure. Retrying once...\n',
  );

  const second = await attemptOnce();

  if (second.result.status === HANG_TIMEOUT_EXIT_CODE) {
    warn(
      summary(
        2,
        second.result.status,
        'hang',
        hasExpectation ? { kind: 'set-indeterminate', expected: expectedFiles!.length } : { kind: 'unset' },
      ),
    );
    return second.result.status;
  }

  const secondCoverage = coverageReport(second.ran);

  // Coverage is checked before any acceptance — a violation on the second
  // attempt is a genuine failure even if the run looks transient-recoverable.
  if (secondCoverage && !secondCoverage.ok) {
    warn(coverageDiagnostic(secondCoverage) + '\n');
    warn(summary(2, 1, 'coverage-failed', coverageLabelFromReport(secondCoverage)));
    return 1;
  }

  if (second.result.status === 0) {
    warn(summary(2, 0, 'retry-clean', secondCoverage ? coverageLabelFromReport(secondCoverage) : { kind: 'unset' }));
    return second.result.status;
  }
  if (shouldAcceptBothAttempts(second.result.output)) {
    // Both attempts completed with every test file passing (and, when an
    // expectation is active, the executed set matched it); the only error is
    // the post-completion teardown RPC timeout (or browser WebSocket drop).
    // There is no test failure to mask, so accept the run as green rather
    // than failing the gate on a runner artefact. Deliberately NOT extended
    // to MODULE_FETCH_SIGNATURE: a genuine module-resolution regression is
    // deterministic, so its retry's own status must stand
    // (CG-0MVNDK56G007C1U7).
    warn(
      '\n[transient-accepted] Vitest transient teardown failure on BOTH attempts, ' +
        'but no attributable test failure in either — treating the run as green. ' +
        'No genuine failure was masked (the masking guard attributed every error ' +
        'to the transient signature).\n',
    );
    warn(summary(2, 0, 'accepted-transient', secondCoverage ? coverageLabelFromReport(secondCoverage) : { kind: 'unset' }));
    return 0;
  }
  warn(summary(2, second.result.status, 'retry-failed', secondCoverage ? coverageLabelFromReport(secondCoverage) : { kind: 'unset' }));
  return second.result.status;
}

/**
 * Final one-line diagnostic emitted after every run. Kept at the very end of
 * the runner's output so the attempt count and outcome are easy to locate
 * (and were preserved under the CI wrapper's former `tail -20` truncation,
 * now removed; CG-0MUF0LU4X006IXXU / CG-0MUIMM28K001W88F).
 *
 * `coverage` (optional) records the expectation state for auditability:
 * `expected=N ran=M` when a set was evaluated, `expected=N ran=indeterminate`
 * when it existed but could not be read, or `expected=unset` when no
 * expectation was supplied. Omitting it keeps the output byte-identical for
 * callers that invoke runSummary directly.
 */
export function runSummary(
  args: string[],
  attempts: number,
  status: number,
  outcome: string,
  coverage?: RunCoverageLabel,
): string {
  const suffix = coverage ? coverageSuffix(coverage) : '';
  return `[vitest-runner] attempts=${attempts} status=${status} outcome=${outcome} args="${args.join(' ')}"${suffix}`;
}

/**
 * Resolve the vitest binary shipped in the local `node_modules` (the
 * worktree symlinks the main checkout's `node_modules`, so this works in
 * worktrees too). Spawning vitest directly (instead of via `npx`) means
 * the wall-clock timeout can kill vitest itself, not an npx wrapper that
 * would orphan the vitest process tree.
 */
export function resolveVitestBin(cwd: string = process.cwd()): string {
  const candidates = [
    path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs'),
    path.join(cwd, 'node_modules', '.bin', 'vitest'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `vitest binary not found under ${path.join(cwd, 'node_modules')} — run \`npm install\` first.`,
  );
}

// ── Process spawning with a wall-clock bound ─────────────────

interface SpawnOptions {
  /** Stream the child's stdout/stderr to the parent as it is produced. */
  streamToParent: boolean;
  /** Bounded tail retained in `output` ('tail') or full capture ('full'). */
  mode: 'tail' | 'full';
  timeoutMs: number;
  /** SIGTERM → SIGKILL grace period when the bound elapses. */
  killGraceMs: number;
  /** Called with each decoded stdout/stderr chunk as it arrives. */
  onChunk?: (chunk: string) => void;
}

const MAX_CAPTURED_TAIL = 8 * 1024 * 1024;

/**
 * Shared spawn core: run `process.execPath <argv[0]...>` in its own process
 * group with a bounded wall-clock timer. On timeout the whole group is
 * SIGTERMed and SIGKILLed after `killGraceMs` if it survives; a timed-out
 * return carries `HANG_TIMEOUT_EXIT_CODE`. Full capture is bounded for
 * 'tail' mode only.
 */
interface VitestProcessResult extends VitestRunResult {
  timedOut: boolean;
  /** Wall time in whole seconds before the attempt returned. */
  elapsedSecs: number;
}

async function runVitestProcess(
  argv: string[],
  opts: SpawnOptions,
): Promise<VitestProcessResult> {
  const startedAt = Date.now();
  let captured = '';
  const child = spawn(process.execPath, argv, {
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
    detached: true,
  });

  const sink = (stream: NodeJS.ReadableStream, target?: NodeJS.WriteStream) => {
    stream.on('data', (chunk: Buffer) => {
      if (target) target.write(chunk);
      const text = chunk.toString();
      // Feed the progress tracker before the bounded tail can discard the
      // chunk: the tail only holds the last 8 MB, so progress must be
      // accumulated as chunks arrive (RISE-0MXM672SW004AN17).
      opts.onChunk?.(text);
      captured += text;
      if (opts.mode === 'tail' && captured.length > MAX_CAPTURED_TAIL) {
        captured = captured.slice(-MAX_CAPTURED_TAIL);
      }
    });
  };
  if (opts.streamToParent) {
    sink(child.stdout, process.stdout);
    sink(child.stderr, process.stderr);
  } else {
    sink(child.stdout);
    sink(child.stderr);
  }

  // Signal the whole process group. Negative pid = the group led by the
  // detached child.
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      if (child.pid !== undefined) {
        process.kill(-child.pid, signal);
      }
    } catch {
      /* child already exited */
    }
  };

  let timedOut = false;
  const killTimer = setTimeout(() => {
    timedOut = true;
    signalGroup('SIGTERM');
    // Escalate to SIGKILL (unignorable) after the grace period so a hung
    // process that ignores SIGTERM cannot stall the runner.
    const escalation = setTimeout(() => {
      signalGroup('SIGKILL');
    }, opts.killGraceMs);
    escalation.unref?.();
  }, opts.timeoutMs);
  killTimer.unref?.();

  const status = await new Promise<number>((resolve) => {
    child.on('error', () => resolve(1));
    child.on('close', (code) => {
      resolve(timedOut ? HANG_TIMEOUT_EXIT_CODE : code ?? 1);
    });
  });
  clearTimeout(killTimer);

  const elapsedSecs = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
  return { status, output: captured, timedOut, elapsedSecs };
}

/**
 * Production runner: spawn `node <vitest-bin> run <args>` asynchronously in
 * its own process group, streaming combined output to the parent process
 * while capturing a bounded tail for the masking-guard signature check.
 *
 * The wall-clock bound is enforced with an async timer: when it elapses the
 * whole process group is SIGTERMed (graceful), and SIGKILLed after
 * `killGraceMs` if it survives. An async `spawn` is required here — a
 * `spawnSync` with a `timeout` hangs forever if the child ignores SIGTERM
 * (a genuinely hung vitest would stall the runner instead of aborting).
 *
 * `binPath`, `killGraceMs` and `contention` are injectable for tests — the
 * contention sample is never read from the real host in a test.
 *
 * `expectedFiles` feeds the per-file hang locator (the expected set from
 * `--expect-project-coverage` / `--expected-file`): on a hang the diagnostic
 * appends the `[hang-locator]` block naming the in-flight spec and the
 * never-reported specs. When absent the locator degrades to last-started
 * only and says the expectation is indeterminate.
 */
export async function runVitestAsync(
  args: string[],
  timeoutMs: number,
  binPath: string = resolveVitestBin(),
  killGraceMs: number = KILL_GRACE_MS,
  contention?: HostContention,
  expectedFiles?: readonly string[],
): Promise<VitestRunResult> {
  const locator = createHangLocator(expectedFiles);
  const attempted = await runVitestProcess([binPath, 'run', ...args], {
    streamToParent: true,
    mode: 'tail',
    timeoutMs,
    killGraceMs,
    onChunk: (chunk) => locator.ingest(chunk),
  });
  if (attempted.timedOut) {
    // Sampled after the kill (an indicator of contention during the run).
    const message = hangDiagnostic({
      stage: deriveStage(args),
      boundMs: timeoutMs,
      elapsedSecs: attempted.elapsedSecs,
      contention: contention ?? sampleHostContention(),
      locator: locator.state(),
    });
    process.stderr.write(message + '\n');
    return { status: HANG_TIMEOUT_EXIT_CODE, output: attempted.output + message };
  }
  return { status: attempted.status, output: attempted.output };
}

/** Backwards-compatible alias kept for imports that referenced the sync name. */
export const runVitestSync = runVitestAsync;

/**
 * Production pre-flight collector: spawn
 * `node <vitest-bin> list <args>` in its own process group with the same
 * wall-clock bound and SIGTERM/SIGKILL escalation as a run. Output is fully
 * captured (not streamed — the collection is a quiet pre-check) and an
 * overrun reports exit 124 with the full stage-aware hang diagnostic.
 *
 * `binPath`, `killGraceMs` and `contention` are injectable for tests — the
 * contention sample is never read from the real host in a test.
 */
export async function runVitestListAsync(
  args: string[],
  timeoutMs: number,
  binPath: string = resolveVitestBin(),
  killGraceMs: number = KILL_GRACE_MS,
  contention?: HostContention,
): Promise<VitestRunResult> {
  const attempted = await runVitestProcess([binPath, 'list', ...args], {
    streamToParent: false,
    mode: 'full',
    timeoutMs,
    killGraceMs,
  });
  if (attempted.timedOut) {
    const message = hangDiagnostic({
      stage: 'vitest list',
      boundMs: timeoutMs,
      elapsedSecs: attempted.elapsedSecs,
      contention: contention ?? sampleHostContention(),
    });
    process.stderr.write(message + '\n');
    return { status: HANG_TIMEOUT_EXIT_CODE, output: attempted.output + message };
  }
  return { status: attempted.status, output: attempted.output };
}

async function main(): Promise<void> {
  let parsed: ParsedRunnerArgs;
  try {
    parsed = parseRunnerArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${(err as Error).message}\n`);
    process.exit(2);
  }

  // Opt-in expectation (AC 1): derive from the project, or pin explicitly.
  let expectedFiles: string[] | undefined;
  if (parsed.expectProjectCoverage) {
    try {
      expectedFiles = await deriveExpectedFiles(parsed.forwarded, runVitestListAsync);
    } catch (err) {
      if (err instanceof PreflightError) {
        process.stderr.write(preflightFailureMessage(err.message) + '\n');
        process.exit(PREFLIGHT_FAILURE_EXIT_CODE);
      }
      throw err;
    }
  } else if (parsed.expectedFiles.length > 0) {
    expectedFiles = normaliseFiles(parsed.expectedFiles);
  }

  // Bind the expected set into the production runner so a hang's locator can
  // name the never-reported specs (the injected-runner seam keeps its
  // two-argument signature for tests).
  const runner: VitestRunner = (args, timeoutMs) =>
    runVitestAsync(args, timeoutMs, undefined, undefined, undefined, expectedFiles);

  process.exit(
    await runWithRetry(parsed.forwarded, runner, console.warn, parsed.timeoutMs, {
      expectedFiles,
    }),
  );
}

// Entry-point guard: run main() only when executed as a script, so the
// pure helpers can be imported by tests without side effects.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}

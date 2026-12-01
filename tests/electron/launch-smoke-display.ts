/**
 * Display-availability predicate for the Electron launch smoke test
 * (CG-0MX29K0YP0034QP6).
 *
 * The smoke test launches a real Electron app, which needs a display. The
 * project's display-aware runner (`scripts/run-electron-smoke.sh`) SKIPs on a
 * headless Linux host exactly when no display and no `xvfb-run` are available;
 * the implementation finish gate, however, runs the raw changed-scope vitest
 * invocation (`vitest run tests/electron/launch-smoke.test.ts`) with no such
 * guard. This predicate lets the test itself skip — mirroring the runner's
 * heuristic — so a headless finish gate passes instead of failing on a test
 * that can never boot a window here.
 *
 * Mirrors `scripts/run-electron-smoke.sh`:
 *  - `TCE_SMOKE_BINARY` set  → run (packaged binary, no display needed)
 *  - non-Linux               → run (macOS/Windows desktop hosts)
 *  - Linux with `DISPLAY`    → run (native or xvfb-run-provided display)
 *  - Linux without `DISPLAY` → **skip** (headless CI / agent hosts)
 *
 * Pure and isolated in its own module so the verdict is unit-testable on a
 * headless machine without launching Electron.
 *
 * @module tests/electron/launch-smoke-display
 */

/**
 * Whether the Electron launch smoke test should be **skipped** on this host.
 *
 * @param platform   `process.platform` (e.g. `'linux'`, `'darwin'`, `'win32'`).
 * @param displayEnv `process.env.DISPLAY` (unset on a headless Linux host).
 * @param hasPackagedBinary Whether `TCE_SMOKE_BINARY` points at a packaged
 *   artifact (the CI packaging job's binary needs no display).
 */
export function shouldSkipElectronSmoke(
  platform: string,
  displayEnv: string | undefined,
  hasPackagedBinary: boolean,
): boolean {
  if (hasPackagedBinary) return false;
  if (platform !== 'linux') return false;
  return !displayEnv;
}

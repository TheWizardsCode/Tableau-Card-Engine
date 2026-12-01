import { describe, expect, it } from 'vitest';

import { shouldSkipElectronSmoke } from './launch-smoke-display';

/**
 * Headless-bypass predicate for the Electron launch smoke test
 * (CG-0MX29K0YP0034QP6).
 *
 * The smoke test launches a real Electron app and needs a display. The
 * project's own runner (`scripts/run-electron-smoke.sh`) SKIPs a headless
 * Linux host when no display and no `xvfb-run` exist; the implementation
 * finish gate runs the raw vitest invocation with no such guard, so the test
 * itself must skip under exactly those conditions. This spec pins the skip
 * matrix headlessly — no Electron, no display, no xvfb needed.
 */
describe('shouldSkipElectronSmoke', () => {
  it('runs on Linux when a DISPLAY is present (native or xvfb-run)', () => {
    expect(shouldSkipElectronSmoke('linux', ':0', false)).toBe(false);
    expect(shouldSkipElectronSmoke('linux', ':99', false)).toBe(false);
  });

  it('skips on Linux when DISPLAY is unset (headless agent/CI host)', () => {
    expect(shouldSkipElectronSmoke('linux', undefined, false)).toBe(true);
    expect(shouldSkipElectronSmoke('linux', '', false)).toBe(true);
  });

  it('runs on non-Linux desktop hosts even without DISPLAY', () => {
    expect(shouldSkipElectronSmoke('darwin', undefined, false)).toBe(false);
    expect(shouldSkipElectronSmoke('win32', undefined, false)).toBe(false);
  });

  it('runs when a packaged binary is supplied, display or not', () => {
    // The CI packaging job's binary needs no display (run-electron-smoke.sh
    // bypasses the display heuristic entirely when TCE_SMOKE_BINARY is set).
    expect(shouldSkipElectronSmoke('linux', undefined, true)).toBe(false);
    expect(shouldSkipElectronSmoke('linux', ':0', true)).toBe(false);
  });
});

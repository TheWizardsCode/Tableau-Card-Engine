import { describe, it, expect } from 'vitest';
import { computeContextMenuPosition } from '../../src/ui/ContextMenu';
import {
  computeViewportTooltipPosition,
  TOOLTIP_BOUNDS_MARGIN,
} from '../../src/ui/Tooltip';

/** Shared fixture: an 800 x 600 viewport with a 120 x 80 menu. */
const VIEWPORT = { viewportWidth: 800, viewportHeight: 600 };
const MENU = { menuWidth: 120, menuHeight: 80 };

/**
 * Assert the returned top-left corner keeps the whole menu inside the
 * viewport, `margin` px clear of every edge.
 */
function expectFullyInside(
  position: { readonly x: number; readonly y: number },
  margin: number = TOOLTIP_BOUNDS_MARGIN,
): void {
  expect(position.x).toBeGreaterThanOrEqual(margin);
  expect(position.y).toBeGreaterThanOrEqual(margin);
  expect(position.x + MENU.menuWidth).toBeLessThanOrEqual(
    VIEWPORT.viewportWidth - margin,
  );
  expect(position.y + MENU.menuHeight).toBeLessThanOrEqual(
    VIEWPORT.viewportHeight - margin,
  );
}

/**
 * Placement of the context menu (CG-0MX252U3N00740WT AC4, AC7).
 *
 * The menu opens **at** the pointer — unlike a hover tooltip's 10 px gap —
 * and shares the tooltip's flip-then-clamp maths, so it is always fully
 * inside the viewport. Pure, so no DOM or Phaser scene is needed.
 */
describe('computeContextMenuPosition', () => {
  it('opens exactly at the pointer when the menu fits (zero offset)', () => {
    // A hover tooltip would be placed at (110, 110); the menu must not be.
    expect(
      computeContextMenuPosition({ ...MENU, ...VIEWPORT, screenX: 100, screenY: 100 }),
    ).toEqual({ x: 100, y: 100 });
  });

  it('agrees with the shared tooltip placement at a zero offset', () => {
    const pointers = [
      { screenX: 0, screenY: 0 },
      { screenX: 100, screenY: 100 },
      { screenX: 400, screenY: 300 },
      { screenX: 780, screenY: 100 },
      { screenX: 100, screenY: 580 },
      { screenX: 799, screenY: 599 },
      { screenX: -20, screenY: -20 },
      { screenX: 2000, screenY: 2000 },
    ];

    for (const pointer of pointers) {
      expect(
        computeContextMenuPosition({ ...MENU, ...VIEWPORT, ...pointer }),
      ).toEqual(
        computeViewportTooltipPosition({
          tooltipWidth: MENU.menuWidth,
          tooltipHeight: MENU.menuHeight,
          ...VIEWPORT,
          ...pointer,
          offsetX: 0,
          offsetY: 0,
        }),
      );
    }
  });

  it('defaults the edge margin to the shared TOOLTIP_BOUNDS_MARGIN', () => {
    expect(
      computeContextMenuPosition({ ...MENU, ...VIEWPORT, screenX: -20, screenY: -20 }),
    ).toEqual({ x: TOOLTIP_BOUNDS_MARGIN, y: TOOLTIP_BOUNDS_MARGIN });
  });

  it('honours a custom margin', () => {
    expect(
      computeContextMenuPosition({
        ...MENU,
        ...VIEWPORT,
        screenX: -50,
        screenY: -50,
        margin: 12,
      }),
    ).toEqual({ x: 12, y: 12 });
  });

  it('flips left when the pointer is near the right edge', () => {
    expect(
      computeContextMenuPosition({ ...MENU, ...VIEWPORT, screenX: 780, screenY: 100 }),
    ).toEqual({ x: 660, y: 100 });
  });

  it('flips above when the pointer is near the bottom edge', () => {
    expect(
      computeContextMenuPosition({ ...MENU, ...VIEWPORT, screenX: 100, screenY: 580 }),
    ).toEqual({ x: 100, y: 500 });
  });

  it('stays fully inside the viewport at every edge and in the middle', () => {
    const pointers = [
      { screenX: 1, screenY: 1 },
      { screenX: VIEWPORT.viewportWidth - 1, screenY: 300 },
      { screenX: 400, screenY: VIEWPORT.viewportHeight - 1 },
      { screenX: 1, screenY: VIEWPORT.viewportHeight - 1 },
      { screenX: VIEWPORT.viewportWidth - 1, screenY: 1 },
      { screenX: 400, screenY: 300 },
    ];

    for (const pointer of pointers) {
      expectFullyInside(
        computeContextMenuPosition({ ...MENU, ...VIEWPORT, ...pointer }),
      );
    }
  });

  it('clamps into the viewport when the pointer is past the bottom-right corner', () => {
    expect(
      computeContextMenuPosition({ ...MENU, ...VIEWPORT, screenX: 2000, screenY: 2000 }),
    ).toEqual({ x: 676, y: 516 });
  });

  it('pins an oversized menu to the margin (documented oversize behaviour)', () => {
    const oversized = { menuWidth: 900, menuHeight: 700 };

    expect(
      computeContextMenuPosition({
        ...oversized,
        ...VIEWPORT,
        screenX: 400,
        screenY: 300,
      }),
    ).toEqual({ x: TOOLTIP_BOUNDS_MARGIN, y: TOOLTIP_BOUNDS_MARGIN });
  });
});

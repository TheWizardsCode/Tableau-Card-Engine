/**
 * GymContextMenuScene browser spec (CG-0MX2538SN008VNPZ AC5, AC6).
 *
 * Drives a **real** secondary-button event over the running scene — a native
 * `pointerdown`/`mousedown` with `button: 2` dispatched at a known canvas
 * coordinate — not a synthetic direct `show()` call. The menu's DOM nodes are
 * queried from `document` (the view appends to `document.body`, never to the
 * Phaser display list).
 *
 * Covered assertions:
 *   - open-at-cursor (root visible at the pointer's client coordinates)
 *   - one enabled action dispatches exactly once and closes the menu
 *   - every dismissal path closes WITHOUT dispatching:
 *       Escape, a left-button and a right-button press outside the menu,
 *       window `blur`, `visibilitychange` with `document.hidden`
 *   - a press near the bottom-right viewport corner still paints the menu
 *     fully inside `0..innerWidth` / `0..innerHeight`
 *   - the native `contextmenu` event's `defaultPrevented` is `true` on the
 *     canvas (scene-installed canvas suppression), and a native `contextmenu`
 *     hit-testing the open overlay is suppressed by the overlay's own root
 *     listener (CG-0MX2ELM1O0084CHG — the browser only offers its own menu
 *     where the game's canvas suppression does not reach)
 *   - the scene's repaint/refresh path (`refreshAll`) dismisses an open menu
 *     without dispatching (AC4)
 *   - the opt-in touch/pen long-press path: a held touch on the fort opens
 *     exactly one menu at the press point (~500 ms, none before), and a hold
 *     on empty board (a resolver miss) opens none
 *   - a press/release on a menu **entry positioned over the interactive
 *     fort** is consumed by the overlay: both mouse halves are
 *     `defaultPrevented`, Phaser's input layer records no gesture for it, the
 *     demo state beneath is unchanged and the chosen action still dispatches
 *     exactly once (CG-0MXGTEAXF006334J AC6)
 *
 * @module tests/gym/GymContextMenu.browser.test
 */

import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';
import { GymContextMenuScene } from '../../example-games/gym/scenes/GymContextMenuScene';
import { GYM_CONTEXT_MENU_KEY } from '../../example-games/gym/GymRegistry';
import { waitForScene } from '../helpers/waitForScene';

/** Target label of the enabled `attack` action (mirrors the scene's copy). */
const ATTACK_ENTRY_LABEL = 'Cast cannons at the fort';

/**
 * Boot the GymContextMenuScene at the layout's base viewport (1280x720), the
 * resolution the Gym browser suite boots every scene at.
 */
async function bootScene(): Promise<{
  game: Phaser.Game;
  scene: GymContextMenuScene;
  canvas: HTMLCanvasElement;
}> {
  const container = document.createElement('div');
  container.id = 'game-container';
  document.body.appendChild(container);

  const game = new Phaser.Game({
    type: Phaser.CANVAS,
    width: 1280,
    height: 720,
    parent: 'game-container',
    backgroundColor: '#1a2a1a',
    scene: [GymContextMenuScene],
  });

  await waitForScene(game, GYM_CONTEXT_MENU_KEY);
  const scene = game.scene.getScene(GYM_CONTEXT_MENU_KEY) as GymContextMenuScene;
  expect(scene).toBeTruthy();
  expect(scene.sys.isActive()).toBe(true);
  return { game, scene, canvas: game.canvas as HTMLCanvasElement };
}

/**
 * Dispatch a REAL secondary-button press at game coordinates.
 *
 * The browser fires both a `pointerdown` and a `mousedown` for a physical
 * right click: the `pointerdown` (capture, on document) is the menu view's
 * own dismissal seam, while Phaser's MouseManager consumes the `mousedown` on
 * the canvas and feeds its input plugin.
 */
function dispatchSecondaryPress(
  canvas: HTMLCanvasElement,
  gameX: number,
  gameY: number,
  button: 0 | 2,
): { clientX: number; clientY: number } {
  const rect = canvas.getBoundingClientRect();
  const clientX = rect.left + gameX;
  const clientY = rect.top + gameY;

  canvas.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button,
      buttons: button === 2 ? 2 : 1,
      clientX,
      clientY,
    }),
  );
  canvas.dispatchEvent(
    new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button,
      buttons: button === 2 ? 2 : 1,
      clientX,
      clientY,
    }),
  );
  return { clientX, clientY };
}

/** The visible menu root (`display: block`), or null when closed. */
function findOpenMenu(): HTMLElement | null {
  const menus = document.querySelectorAll('body > div[role="menu"]');
  for (const el of menus) {
    const node = el as HTMLElement;
    if (node.style.display === 'block') return node;
  }
  return null;
}

/** Every menu root currently painted (`display: block`), in DOM order. */
function openMenus(): HTMLElement[] {
  return Array.from(document.querySelectorAll('body > div[role="menu"]')).filter(
    (el) => (el as HTMLElement).style.display === 'block',
  ) as HTMLElement[];
}

/**
 * Dispatch a REAL primary touch press at game coordinates, without releasing
 * it (the hold is what the gesture measures).
 *
 * `screenX`/`screenY` are set to the same point because the gesture reports
 * `PointerEvent.screenX`/`screenY` as the press point the host resolves.
 */
function dispatchTouchPress(
  canvas: HTMLCanvasElement,
  gameX: number,
  gameY: number,
): { clientX: number; clientY: number } {
  const rect = canvas.getBoundingClientRect();
  const clientX = rect.left + gameX;
  const clientY = rect.top + gameY;

  canvas.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX,
      clientY,
      screenX: clientX,
      screenY: clientY,
    }),
  );
  return { clientX, clientY };
}

/** Release the simulated touch contact (ends the gesture's suppression window). */
function releaseTouch(canvas: HTMLCanvasElement): void {
  canvas.dispatchEvent(
    new PointerEvent('pointerup', {
      bubbles: true,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
    }),
  );
}

/** Wait past the gesture's default 500 ms hold threshold. */
function waitPastHold(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 600));
}

/** The menu's entry buttons, in model order. */
function menuEntries(menu: HTMLElement): HTMLButtonElement[] {
  return Array.from(menu.querySelectorAll('button[role="menuitem"]'));
}

/** Yield to the event loop so Phaser can finish any queued input work. */
function settlePointer(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Record every pointer gesture Phaser's input layer processes.
 *
 * A press on a body-level overlay reaches Phaser through its **window**
 * listeners and is reported as a `pointerdownoutside` / `pointerupoutside`
 * gesture (the DOM target is the overlay, not the canvas), so all four event
 * kinds are recorded. An empty list after a menu press is the direct proof
 * that the overlay consumed its own press (CG-0MXGTEAXF006334J AC6).
 */
function recordGameGestures(scene: GymContextMenuScene): {
  readonly seen: string[];
  stop(): void;
} {
  const seen: string[] = [];
  const listeners = (
    ['pointerdown', 'pointerup', 'pointerdownoutside', 'pointerupoutside'] as const
  ).map((type) => {
    const handler = (): void => {
      seen.push(type);
    };
    scene.input.on(type, handler);
    return { type, handler };
  });
  return {
    seen,
    stop: () => {
      for (const { type, handler } of listeners) scene.input.off(type, handler);
    },
  };
}

/**
 * Dispatch a REAL primary-button press → release → click on `element`, the way
 * a browser does for a physical click, at the supplied client coordinates.
 *
 * The coordinates are what Phaser's window-level handlers hit-test the game
 * world with, so they are set to the point over the fort the entry covers.
 * Returns the mouse halves so the spec can assert they were consumed.
 */
async function pressElement(
  element: HTMLElement,
  clientX: number,
  clientY: number,
): Promise<{ down: MouseEvent; up: MouseEvent }> {
  const base = {
    clientX,
    clientY,
    button: 0,
    bubbles: true,
    cancelable: true,
    view: window,
  } as const;
  const pointer = {
    ...base,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
  } as const;

  element.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
  const down = new MouseEvent('mousedown', { ...base, buttons: 1 });
  element.dispatchEvent(down);
  await settlePointer();

  element.dispatchEvent(new PointerEvent('pointerup', { ...pointer, buttons: 0 }));
  const up = new MouseEvent('mouseup', { ...base, buttons: 0 });
  element.dispatchEvent(up);
  await settlePointer();

  element.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0 }));
  await settlePointer();

  return { down, up };
}

describe('GymContextMenuScene secondary-button path', () => {
  let game: Phaser.Game | null = null;

  afterEach(() => {
    if (game) game.destroy(true, false);
    game = null;

    // Sweep any overlay the scene's teardown may have missed.
    document.querySelectorAll('body > div[role="menu"]').forEach((el) => el.remove());
    const container = document.getElementById('game-container');
    if (container) container.remove();
  });

  it('opens the menu AT THE CURSOR for a real secondary-button press on the canvas (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();

    const { clientX, clientY } = dispatchSecondaryPress(
      boot.canvas,
      scene.targetAnchor.x,
      scene.targetAnchor.y,
      2,
    );

    expect(scene.contextMenu.isOpen).toBe(true);

    const menu = findOpenMenu();
    expect(menu).not.toBeNull();
    expect(menu!.style.display).toBe('block');

    // Open-at-cursor: the zero-offset placement puts the menu top-left at the
    // pointer's client coordinates (within the view's 1 px rounding).
    const rect = menu!.getBoundingClientRect();
    expect(Math.abs(rect.left - clientX)).toBeLessThanOrEqual(1);
    expect(Math.abs(rect.top - clientY)).toBeLessThanOrEqual(1);

    // Detail lines are painted first, then the ordered action list.
    expect(menu!.textContent).toContain('Sea Fort');

    const entries = menuEntries(menu!);
    expect(entries.map((b) => b.textContent)).toEqual([
      ATTACK_ENTRY_LABEL,
      'Study the battlements',
      'Offer a truce',
    ]);

    // One disabled entry, carrying its reason in the data (the view disables
    // the button; the demo surfaces the reason in its status copy).
    const truce = entries.find((b) => b.textContent === 'Offer a truce');
    expect(truce).toBeDefined();
    expect(truce!.disabled).toBe(true);
    expect(scene.dispatchedActions).toEqual([]);
  });

  it('dispatches an enabled action exactly once and closes the menu (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);

    const menu = findOpenMenu();
    expect(menu).not.toBeNull();

    const attack = menuEntries(menu!).find((b) => b.textContent === ATTACK_ENTRY_LABEL);
    expect(attack).toBeDefined();
    attack!.click(); // real click on the entry button

    // Dispatched exactly once, then the menu closed.
    expect(scene.dispatchedActions).toEqual(['attack']);
    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();

    // The action had a visible effect: the status line carries the outcome.
    const statusText = scene.children.getByName('statusText') as
      | Phaser.GameObjects.Text
      | undefined;
    expect(statusText).toBeDefined();
    expect(statusText!.text).toContain('Cannons fire on the Sea Fort');
  });

  it('a click on the disabled entry does not dispatch', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);

    const menu = findOpenMenu();
    expect(menu).not.toBeNull();
    const truce = menuEntries(menu!).find((b) => b.textContent === 'Offer a truce');
    expect(truce).toBeDefined();
    expect(truce!.disabled).toBe(true);

    // A disabled button swallows real clicks: nothing dispatches, and the
    // still-open menu is untouched.
    truce!.click();
    expect(scene.dispatchedActions).toEqual([]);
    expect(scene.contextMenu.isOpen).toBe(true);
  });

  it('Escape closes the menu without dispatching (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    expect(scene.contextMenu.isOpen).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();
    expect(scene.dispatchedActions).toEqual([]);
  });

  it('a right-button press outside the menu closes it without dispatching (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    expect(scene.contextMenu.isOpen).toBe(true);

    // An empty point on the canvas, far from every interactive object.
    dispatchSecondaryPress(boot.canvas, 200, 650, 2);

    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();
    expect(scene.dispatchedActions).toEqual([]);
  });

  it('a left-button press outside the menu closes it without dispatching (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    expect(scene.contextMenu.isOpen).toBe(true);

    dispatchSecondaryPress(boot.canvas, 200, 650, 0);

    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();
    expect(scene.dispatchedActions).toEqual([]);
  });

  it('window blur closes the menu without dispatching (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    expect(scene.contextMenu.isOpen).toBe(true);

    window.dispatchEvent(new Event('blur'));

    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();
    expect(scene.dispatchedActions).toEqual([]);
  });

  it('visibilitychange with document.hidden closes the menu without dispatching (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    expect(scene.contextMenu.isOpen).toBe(true);

    const originalHidden = document.hidden;
    try {
      Object.defineProperty(document, 'hidden', {
        value: true,
        configurable: true,
      });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(scene.contextMenu.isOpen).toBe(false);
      expect(findOpenMenu()).toBeNull();
      expect(scene.dispatchedActions).toEqual([]);
    } finally {
      Object.defineProperty(document, 'hidden', {
        value: originalHidden,
        configurable: true,
      });
    }
  });

  it('a press on empty board (a resolver miss) opens no menu for a touch long-press (AC1/AC2)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchTouchPress(boot.canvas, 200, 650);
    await waitPastHold();

    expect(scene.contextMenu.isOpen).toBe(false);
    expect(openMenus()).toHaveLength(0);
    expect(scene.dispatchedActions).toEqual([]);
    releaseTouch(boot.canvas);
  });

  it('opens exactly one menu from a real touch long-press on the fort (AC1)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    const point = dispatchTouchPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y);

    // Not before the hold threshold: one menu opens at ~500 ms, not on press.
    expect(scene.contextMenu.isOpen).toBe(false);
    expect(openMenus()).toHaveLength(0);

    await waitPastHold();

    expect(scene.contextMenu.isOpen).toBe(true);
    const menus = openMenus();
    expect(menus).toHaveLength(1);
    const rect = menus[0].getBoundingClientRect();
    expect(Math.abs(rect.left - point.clientX)).toBeLessThanOrEqual(1);
    expect(Math.abs(rect.top - point.clientY)).toBeLessThanOrEqual(1);
    expect(menuEntries(menus[0]).map((b) => b.textContent)).toEqual([
      ATTACK_ENTRY_LABEL,
      'Study the battlements',
      'Offer a truce',
    ]);
    expect(scene.dispatchedActions).toEqual([]);

    releaseTouch(boot.canvas);
  });

  it('a press near the bottom-right viewport corner keeps the menu fully inside 0..innerWidth / 0..innerHeight (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    // Park the demo target near the canvas's bottom-right corner: the canvas
    // fills/crosses the browser viewport there, so a real right-press on the
    // fort lands close to the viewport corner. The menu must clamp fully
    // inside 0..innerWidth / 0..innerHeight (both edges are over-flowing).
    scene.moveTarget(1240, 660);
    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    expect(scene.contextMenu.isOpen).toBe(true);

    const menu = findOpenMenu();
    expect(menu).not.toBeNull();
    const rect = menu!.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);
  });

  it('suppresses the native contextmenu default on the canvas (AC5)', async () => {
    const boot = await bootScene();
    game = boot.game;

    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    const dispatched = boot.canvas.dispatchEvent(event);

    expect(dispatched).toBe(false); // preventDefault() ran
    expect(event.defaultPrevented).toBe(true);
  });

  it('a native contextmenu hit-testing the open overlay is also suppressed (CG-0MX2ELM1O0084CHG)', async () => {
    // The browser fires `contextmenu` after the pointer press that painted the
    // overlay — so the native event's hit-target is the overlay, not the
    // canvas, and the canvas-scoped guard alone would let the browser menu
    // appear on top of the game's. The overlay's own root listener must
    // cancel it. Drive the real flow: right-press the fort (menu opens), then
    // dispatch a native `contextmenu` at the overlay's own pixel.
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    const menu = findOpenMenu();
    expect(menu).not.toBeNull();

    // Hit-test exactly what the browser would: an element inside the overlay
    // (an entry), where the native event's target lands while the menu is
    // open.
    const entry = menuEntries(menu!).find((b) => b.textContent === ATTACK_ENTRY_LABEL);
    expect(entry).toBeDefined();

    const inOverlay = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    const dispatchedInOverlay = entry!.dispatchEvent(inOverlay);

    // The overlay root's listener cancelled it: the browser's native menu is
    // suppressed for a right-click inside the game menu.
    expect(dispatchedInOverlay).toBe(false);
    expect(inOverlay.defaultPrevented).toBe(true);
    // Suppressed, not dismissed: the game menu stays open, nothing dispatches.
    expect(scene.contextMenu.isOpen).toBe(true);
    expect(scene.dispatchedActions).toEqual([]);

    // And a contextmenu hit-testing the overlay root itself (a right-click on
    // the menu's padding/gap, not an entry) is suppressed the same way.
    const rootHit = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    const dispatchedRoot = menu!.dispatchEvent(rootHit);
    expect(dispatchedRoot).toBe(false);
    expect(rootHit.defaultPrevented).toBe(true);
    expect(scene.contextMenu.isOpen).toBe(true);
  });

  it('a press on a menu entry positioned over the fort never clicks through (AC6)', async () => {
    // The shared view is a body-level overlay: without an input guard, the
    // press that selects an entry also reaches Phaser's window-level
    // MouseManager, which hit-tests the game world at the pointer and lands on
    // the fort behind the menu.
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    const point = dispatchSecondaryPress(
      boot.canvas,
      scene.targetAnchor.x,
      scene.targetAnchor.y,
      2,
    );
    expect(scene.contextMenu.isOpen).toBe(true);

    const menu = findOpenMenu();
    expect(menu).not.toBeNull();
    const attack = menuEntries(menu!).find((b) => b.textContent === ATTACK_ENTRY_LABEL);
    expect(attack).toBeDefined();

    const fortBefore = { x: scene.targetAnchor.x, y: scene.targetAnchor.y };
    const gestures = recordGameGestures(scene);
    const press = await pressElement(attack!, point.clientX, point.clientY);
    gestures.stop();

    // Both halves of the press were consumed before they reached `window` ...
    expect(press.down.defaultPrevented, 'mousedown on the entry reached Phaser').toBe(true);
    expect(press.up.defaultPrevented, 'mouseup on the entry reached Phaser').toBe(true);
    // ... so the input layer processed no gesture at all for it ...
    expect(gestures.seen, 'Phaser processed a gesture for the menu press').toEqual([]);
    // ... the interactive fort beneath the menu is untouched ...
    expect(scene.targetAnchor).toEqual(fortBefore);
    // ... and the chosen action still dispatched exactly once.
    expect(scene.dispatchedActions).toEqual(['attack']);
    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();
  });

  it('the scene repaint path dismisses an open menu without dispatching (AC4)', async () => {
    const boot = await bootScene();
    game = boot.game;
    const scene = boot.scene;

    dispatchSecondaryPress(boot.canvas, scene.targetAnchor.x, scene.targetAnchor.y, 2);
    expect(scene.contextMenu.isOpen).toBe(true);

    // The board repaints while the menu is open: the scene's own refresh path
    // must close it so the stale event-time request can never dispatch.
    scene.refreshAll();

    expect(scene.contextMenu.isOpen).toBe(false);
    expect(findOpenMenu()).toBeNull();
    expect(scene.dispatchedActions).toEqual([]);
  });
});

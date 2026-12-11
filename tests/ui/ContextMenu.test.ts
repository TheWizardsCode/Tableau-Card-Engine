import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  computeContextMenuPosition,
  DEFAULT_CONTEXT_MENU_THEME,
  ContextMenuView,
  ContextMenuSceneController,
  suppressCanvasContextMenu,
  type ContextMenuAction,
  type ContextMenuRequest,
  type ContextMenuTheme,
  type ContextMenuViewContent,
} from '../../src/ui/ContextMenu';
import {
  computeViewportTooltipPosition,
  TOOLTIP_BOUNDS_MARGIN,
} from '../../src/ui/Tooltip';
import { FONT_FAMILY } from '../../src/ui/constants';
import { DEFAULT_LONG_PRESS_HOLD_MS } from '../../src/ui/LongPressGesture';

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

// ── ContextMenuView with injectable theme (CG-0MX252YCV000DRLA) ────────

interface StoredListener {
  handler: (event: any) => void;
  capture: boolean;
}

/** A minimal fake `EventTarget` surface (document / window / element sides). */
function makeEventTarget(host: {
  _listeners: Record<string, StoredListener[]>;
  disabled?: boolean;
  parentNode?: any;
}) {
  return {
    addEventListener(
      type: string,
      handler: (event: any) => void,
      capture?: boolean,
    ): void {
      (host._listeners[type] ??= []).push({ handler, capture: Boolean(capture) });
    },
    removeEventListener(type: string, handler: (event: any) => void): void {
      host._listeners[type] = (host._listeners[type] ?? []).filter(
        (l) => l.handler !== handler,
      );
    },
    emit(type: string, event: unknown): void {
      // A disabled element is inert exactly like a real `<button disabled>`:
      // activation events (click/keydown) never reach it.
      if (host.disabled && (type === 'click' || type === 'keydown')) return;
      for (const { handler } of [...(host._listeners[type] ?? [])]) handler(event);
      // A `bubbles: true` event continues up the node tree exactly like a real
      // DOM dispatch, then on to the owner document and its window — which is
      // where Phaser's window-level input listeners live. Events without
      // `bubbles` stay local, so every existing single-node assertion is
      // unaffected (CG-0MX2ELM1O0084CHG AC4).
      const bubblingEvent = event as
        | { bubbles?: boolean; cancelBubble?: boolean }
        | null;
      if (bubblingEvent?.bubbles !== true) return;
      // `stopPropagation()` sets the legacy `cancelBubble` flag on a real DOM
      // `Event`, so an event the overlay consumed goes no further — that is
      // what makes "never reaches `window`" a real assertion rather than a
      // vacuous one (CG-0MXGTEAXF006334J AC1).
      if (bubblingEvent.cancelBubble === true) return;
      const parent = host.parentNode;
      if (parent?.emit) {
        parent.emit(type, event);
        return;
      }
      // The node tree ends at the document body; the owner document and its
      // window are the last two hops of a real dispatch.
      const ownerDocument = (host as { _ownerDocument?: any })._ownerDocument;
      if (ownerDocument?.emit) {
        ownerDocument.emit(type, event);
        return;
      }
      const ownerWindow = (host as { _ownerWindow?: any })._ownerWindow;
      if (ownerWindow?.emit) ownerWindow.emit(type, event);
    },
  };
}

/** A bare fake DOM node: style object, tree links, attributes and events. */
function makeFakeNode(tag: string): any {
  const node: any = {
    tag,
    style: {} as Record<string, string>,
    textContent: '',
    id: '',
    disabled: false,
    tabIndex: -1,
    className: '',
    attributes: {} as Record<string, string>,
    parentNode: null as any,
    children: [] as any[],
    offsetWidth: 0,
    offsetHeight: 0,
    _ownerDocument: undefined as any,
    _listeners: {} as Record<string, StoredListener[]>,
  };
  Object.assign(node, makeEventTarget(node));
  node.appendChild = (child: any): void => {
    if (child.parentNode) {
      child.parentNode.children = child.parentNode.children.filter(
        (c: any) => c !== child,
      );
    }
    child.parentNode = node;
    if (!child._ownerDocument && node._ownerDocument) {
      child._ownerDocument = node._ownerDocument;
    }
    node.children.push(child);
  };
  node.insertBefore = (child: any, ref: any): void => {
    if (child.parentNode) {
      child.parentNode.children = child.parentNode.children.filter(
        (c: any) => c !== child,
      );
    }
    child.parentNode = node;
    if (!child._ownerDocument && node._ownerDocument) {
      child._ownerDocument = node._ownerDocument;
    }
    const index = ref ? node.children.indexOf(ref) : -1;
    if (index >= 0) node.children.splice(index, 0, child);
    else node.children.push(child);
  };
  Object.defineProperty(node, 'firstChild', {
    get(): any {
      return node.children[0] ?? null;
    },
    configurable: true,
  });
  // A node is connected when it (or an ancestor) is the owner document's body.
  Object.defineProperty(node, 'isConnected', {
    get(): boolean {
      let current: any = node;
      while (current) {
        const owner = current._ownerDocument;
        if (owner && owner.body === current) return true;
        current = current.parentNode;
      }
      return false;
    },
    configurable: true,
  });
  // Real focusing: a disabled element cannot take focus, and focusing records
  // the owner document's `activeElement` (what focus restoration reads). The
  // owner document is resolved up the parent chain because children may be
  // attached before their ancestor is linked into the document.
  node.focus = (): void => {
    if (node.disabled) return;
    let current: any = node;
    let owner: any;
    while (current && !owner) {
      owner = current._ownerDocument;
      current = current.parentNode;
    }
    if (owner) owner.activeElement = node;
  };
  node.remove = (): void => {
    if (node.parentNode) {
      node.parentNode.children = node.parentNode.children.filter(
        (c: any) => c !== node,
      );
    }
    node.parentNode = null;
  };
  node.contains = (other: any): boolean => {
    let current = other;
    while (current) {
      if (current === node) return true;
      current = current.parentNode;
    }
    return false;
  };
  node.setAttribute = (key: string, value: string): void => {
    node.attributes[key] = value;
  };
  node.removeAttribute = (key: string): void => {
    delete node.attributes[key];
  };
  node.getAttribute = (key: string): string | null => node.attributes[key] ?? null;
  return node;
}

/** A fake `document` with `createElement`, a `body` and listenable events. */
function makeFakeDocument(): any {
  const body = makeFakeNode('body');
  const doc: any = {
    body,
    hidden: false,
    created: [] as any[],
    _listeners: {} as Record<string, StoredListener[]>,
  };
  body._ownerDocument = doc;
  doc.activeElement = body;
  doc.createElement = (tag: string): any => {
    const node = makeFakeNode(tag);
    doc.created.push(node);
    return node;
  };
  Object.assign(doc, makeEventTarget(doc));
  return doc;
}

/** A fake `window` with a measurable viewport and listenable events. */
function makeFakeWindow(innerWidth = 800, innerHeight = 600): any {
  const win: any = {
    innerWidth,
    innerHeight,
    _listeners: {} as Record<string, StoredListener[]>,
  };
  Object.assign(win, makeEventTarget(win));
  return win;
}

/**
 * A synthetic `contextmenu` event with a real `defaultPrevented` flag and
 * `bubbles: true`, so the fake targets propagate it up the node tree the way a
 * real DOM dispatch does (CG-0MX2ELM1O0084CHG AC4 — asserting the real flag,
 * not a mocked `preventDefault`).
 */
function makeContextMenuEvent(): any {
  const event: any = { type: 'contextmenu', bubbles: true, defaultPrevented: false };
  event.preventDefault = (): void => {
    event.defaultPrevented = true;
  };
  return event;
}

/**
 * A synthetic press/release event with a real `defaultPrevented` flag, a real
 * propagation-stop flag (`stopPropagation()` sets the legacy `cancelBubble`,
 * exactly like a DOM `Event`) and `bubbles: true`, so the fake targets walk it
 * up to `window` the way a real dispatch does.
 *
 * The `target` is explicit because the overlay guards on `root.contains(target)`
 * — a bare `emit` on a node does not populate it the way the DOM would.
 */
function makePressEvent(
  target: any,
  type:
    | 'mousedown'
    | 'mouseup'
    | 'touchstart'
    | 'touchend'
    | 'touchcancel' = 'mousedown',
): any {
  const event: any = {
    type,
    target,
    bubbles: true,
    cancelable: true,
    defaultPrevented: false,
    cancelBubble: false,
  };
  event.preventDefault = (): void => {
    event.defaultPrevented = true;
  };
  event.stopPropagation = (): void => {
    event.cancelBubble = true;
  };
  return event;
}

/** A fake canvas element — the `contextmenu` suppression target. */
function makeFakeCanvas(): any {
  const canvas: any = { _listeners: {} as Record<string, StoredListener[]> };
  Object.assign(canvas, makeEventTarget(canvas));
  return canvas;
}

/** Shared fixture content: two detail lines and two actions. */
const CONTENT: ContextMenuViewContent = {
  detailLines: ['Ace of Spades', 'Rank 1 · red'],
  actions: [
    { id: 'inspect', label: 'Inspect' },
    { id: 'discard', label: 'Discard', enabled: false, reason: 'not your turn' },
  ],
};

interface ViewHarness {
  doc: any;
  win: any;
  root: any;
  view: ContextMenuView;
  onAction: ReturnType<typeof vi.fn>;
  onDismiss: ReturnType<typeof vi.fn>;
  calls: string[];
  /** The actions container — always the root's last child. */
  actionsNode(): any;
  entries(): any[];
  detailNode(): any;
}

function makeHarness(options: {
  viewOptions?: Omit<
    ConstructorParameters<typeof ContextMenuView>[0],
    'onAction' | 'onDismiss' | 'document' | 'window'
  >;
} = {}): ViewHarness {
  const doc = makeFakeDocument();
  const win = makeFakeWindow();
  // A real `document` bubbles to its window; the fake needs the link so a
  // window-level listener is genuinely on the dispatch path.
  doc._ownerWindow = win;
  const calls: string[] = [];
  const onAction = vi.fn((_actionId: string, _action: ContextMenuAction) => {
    calls.push('action');
  });
  const onDismiss = vi.fn(() => {
    calls.push('dismiss');
  });
  const view = new ContextMenuView({
    onAction,
    onDismiss,
    document: doc,
    window: win,
    ...options.viewOptions,
  });
  const root = doc.body.children[0];
  return {
    doc,
    win,
    root,
    view,
    onAction,
    onDismiss,
    calls,
    actionsNode: () => root.children[root.children.length - 1],
    entries: () => root.children[root.children.length - 1].children,
    detailNode: () => doc.created[1],
  };
}

/** The paint values the view writes vs the structural layout keys it owns. */
const STRUCTURAL_STYLE_KEYS = new Set([
  'position',
  'display',
  'left',
  'top',
  'flexDirection',
  'whiteSpace',
  'textAlign',
  'cursor',
]);

/** Assert every non-structural inline style value came from `theme`. */
function collectPaintedNodes(root: any): any[] {
  const out: any[] = [];
  const walk = (node: any): void => {
    out.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return out;
}

function expectNoPaintOutsideTheme(nodes: any[], theme: ContextMenuTheme): void {
  const themeValues = new Set(Object.values(theme));
  for (const node of nodes) {
    for (const key of Object.keys(node.style)) {
      const value = node.style[key] as string | undefined;
      if (!value || STRUCTURAL_STYLE_KEYS.has(key)) continue;
      expect(themeValues.has(value)).toBe(true);
    }
  }
}

describe('ContextMenuView', () => {
  it('constructs a hidden root menu node with role and a default aria-label', () => {
    const h = makeHarness();

    expect(h.root).toBeDefined();
    expect(h.root.style.display).toBe('none');
    expect(h.root.getAttribute('role')).toBe('menu');
    expect(h.root.getAttribute('aria-label')).toBe('Actions');
    expect(h.view.isOpen).toBe(false);
  });

  it('keeps a host-supplied aria-label instead of default copy', () => {
    const h = makeHarness({ viewOptions: { ariaLabel: 'Card actions' } });
    expect(h.root.getAttribute('aria-label')).toBe('Card actions');
  });

  it('suppresses the native contextmenu on the overlay root (CG-0MX2ELM1O0084CHG)', () => {
    // The browser fires `contextmenu` AFTER `pointerdown`, hit-testing the
    // element now under the cursor — the freshly painted overlay — so the
    // canvas-scoped suppression never sees it. The overlay's own root must
    // preventDefault the native menu (a real click inside bubbles from the
    // entry to the root), registered once and never on document/window.
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;

    expect(h.root._listeners['contextmenu']).toHaveLength(1);
    // The suppression is scoped to the overlay's own node, matching the
    // component's "canvas only" contract: nothing on document/window.
    expect(h.doc._listeners['contextmenu']).toBeUndefined();
    expect(h.win._listeners['contextmenu']).toBeUndefined();

    h.view.show(CONTENT, 10, 10);
    const preventDefault = vi.fn();
    h.root.emit('contextmenu', { preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(h.view.isOpen).toBe(true); // suppressed, not dismissed
    expect(h.onDismiss).not.toHaveBeenCalled();
    expect(h.onAction).not.toHaveBeenCalled();
  });

  it('suppresses a native contextmenu bubbling from an open entry (CG-0MX2ELM1O0084CHG)', () => {
    // A right-click inside the open overlay lands on a menuitem button. No
    // entry-level handler exists, so a real DOM dispatch bubbles the event to
    // the root — where the overlay's own suppression must stop it before the
    // browser opens its native menu on top of the game's.
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;
    h.view.show(CONTENT, 10, 10);

    const event = makeContextMenuEvent();
    expect(event.defaultPrevented).toBe(false);

    h.entries()[0].emit('contextmenu', event);

    expect(event.defaultPrevented).toBe(true);
    expect(h.view.isOpen).toBe(true); // suppressed, not dismissed
    expect(h.onDismiss).not.toHaveBeenCalled();
    expect(h.onAction).not.toHaveBeenCalled();
  });

  // ── Overlay press/release consumption (CG-0MXGTEAXF006334J) ─────────

  it('consumes a mouse press and release inside the open overlay before window (AC1)', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;
    h.view.show(CONTENT, 10, 10);

    const onWindowPress = vi.fn();
    h.win.addEventListener('mousedown', onWindowPress);
    h.win.addEventListener('mouseup', onWindowPress);

    // The entry button and the root's own padding surface are both "inside".
    for (const node of [h.entries()[0], h.root]) {
      const press = makePressEvent(node, 'mousedown');
      node.emit('mousedown', press);
      expect(press.defaultPrevented).toBe(true);
      expect(press.cancelBubble).toBe(true);

      const release = makePressEvent(node, 'mouseup');
      node.emit('mouseup', release);
      expect(release.defaultPrevented).toBe(true);
      expect(release.cancelBubble).toBe(true);
    }

    // Phaser's window-level MouseManager never saw the press ...
    expect(onWindowPress).not.toHaveBeenCalled();
    // ... and the menu stays open: consuming a press is not a dismissal.
    expect(h.view.isOpen).toBe(true);
    expect(h.onDismiss).not.toHaveBeenCalled();
  });

  it('leaves an outside press untouched and still dismisses exactly once (AC2)', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;
    h.view.show(CONTENT, 10, 10);

    const outside = makeFakeNode('div');
    h.doc.body.appendChild(outside); // a real node in the document tree
    const onWindowPress = vi.fn();
    h.win.addEventListener('mousedown', onWindowPress);
    h.win.addEventListener('mouseup', onWindowPress);

    const press = makePressEvent(outside, 'mousedown');
    outside.emit('mousedown', press);
    const release = makePressEvent(outside, 'mouseup');
    outside.emit('mouseup', release);

    expect(press.defaultPrevented).toBe(false);
    expect(press.cancelBubble).toBe(false);
    expect(onWindowPress).toHaveBeenCalledTimes(2);

    // The document-capture `pointerdown` that owns outside-press dismissal is
    // untouched, and fires exactly once.
    h.doc.emit('pointerdown', { target: outside });
    expect(h.view.isOpen).toBe(false);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('never consumes a press while the menu is closed (AC2)', () => {
    const h = makeHarness();

    const press = makePressEvent(h.root, 'mousedown');
    h.root.emit('mousedown', press);

    expect(press.defaultPrevented).toBe(false);
    expect(press.cancelBubble).toBe(false);
  });

  it('a press/release/click sequence on an entry still chooses exactly one action (AC3)', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;
    h.view.show(CONTENT, 10, 10);
    const entry = h.entries()[0];

    entry.emit('mousedown', makePressEvent(entry, 'mousedown'));
    entry.emit('mouseup', makePressEvent(entry, 'mouseup'));
    // The browser derives the click from that press; the consumption guard must
    // leave it alone so exactly one action is dispatched.
    entry.emit('click', { preventDefault: vi.fn(), target: entry });

    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.onAction.mock.calls[0][0]).toBe('inspect');
    expect(h.view.isOpen).toBe(false);
    expect(h.calls).toEqual(['action', 'dismiss']);
  });

  it('stops touch propagation inside the overlay without suppressing the click (AC5)', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;
    h.view.show(CONTENT, 10, 10);
    const entry = h.entries()[0];

    const onWindowTouch = vi.fn();
    const touchTypes = ['touchstart', 'touchend', 'touchcancel'] as const;
    for (const type of touchTypes) h.win.addEventListener(type, onWindowTouch);

    for (const type of touchTypes) {
      const touch = makePressEvent(entry, type);
      entry.emit(type, touch);
      expect(touch.cancelBubble, `${type} propagated to window`).toBe(true);
      // Never `preventDefault` a touch event: it would suppress the click the
      // browser derives from the tap, re-breaking the menu on touch devices.
      expect(touch.defaultPrevented, `${type} was default-prevented`).toBe(false);
    }

    expect(onWindowTouch).not.toHaveBeenCalled();

    // The derived click still chooses exactly one action.
    entry.emit('click', { preventDefault: vi.fn(), target: entry });
    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.view.isOpen).toBe(false);
  });

  it('an entry press still picks the action when the overlay is open (no regression)', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;
    h.view.show(CONTENT, 10, 10);

    h.entries()[0].emit('click', { preventDefault: vi.fn() });

    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.view.isOpen).toBe(false); // chosen => dismissed
  });

  it('paints detail lines and ordered focusable entries and shows at the pointer', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;

    h.view.show(CONTENT, 100, 100);

    expect(h.view.isOpen).toBe(true);
    expect(h.root.style.display).toBe('block');
    expect(h.root.style.position).toBe('fixed');
    // Clamped to the pointer when it fits (zero offset — the menu opens at the
    // cursor, unlike a hover tooltip's 10 px gap).
    expect(h.root.style.left).toBe('100px');
    expect(h.root.style.top).toBe('100px');

    const detail = h.detailNode();
    expect(detail.textContent).toBe('Ace of Spades\nRank 1 · red');

    const entries = h.entries();
    expect(entries).toHaveLength(2);
    expect(entries[0].textContent).toBe('Inspect');
    expect(entries[0].getAttribute('role')).toBe('menuitem');
    expect(entries[0].tabIndex).toBe(0);
    expect(entries[0].disabled).toBe(false);
    expect(entries[1].textContent).toBe('Discard');
    expect(entries[1].disabled).toBe(true);
  });

  it('repaints the same node in place when show() is called while open', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;

    h.view.show(CONTENT, 100, 100);
    const firstRoot = h.doc.body.children[0];

    h.view.show(
      { detailLines: ['Queen of Hearts'], actions: [{ id: 'play', label: 'Play' }] },
      200,
      200,
    );

    expect(h.doc.body.children).toHaveLength(1);
    expect(h.doc.body.children[0]).toBe(firstRoot);
    expect(firstRoot.children).toHaveLength(2); // detail + actions, repainted
    expect(h.detailNode().textContent).toBe('Queen of Hearts');
    expect(h.entries().map((e: any) => e.textContent)).toEqual(['Play']);
    expect(h.view.isOpen).toBe(true);
  });

  it('clamps the menu fully inside the viewport at the bottom-right edge', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;

    h.view.show(CONTENT, 1000, 1000);

    // Flipped above/left and clamped to the 4 px margin: x = 800-120-4, y = 600-80-4.
    expect(h.root.style.left).toBe('676px');
    expect(h.root.style.top).toBe('516px');
  });

  it('falls back to the raw pointer when the window reports no viewport', () => {
    const h = makeHarness();
    h.win.innerWidth = 0;
    h.win.innerHeight = 0;
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;

    h.view.show(CONTENT, 1000, 1000);
    expect(h.root.style.left).toBe('1000px');
    expect(h.root.style.top).toBe('1000px');
  });

  it('paints no detail block for empty detailLines and no entries for an empty action list', () => {
    const h = makeHarness();

    h.view.show({ detailLines: [], actions: [] }, 10, 10);

    expect(h.view.isOpen).toBe(true);
    // The detail block is not painted at all, and no entry buttons exist.
    expect(h.root.children).toHaveLength(1);
    expect(h.actionsNode().children).toHaveLength(0);
  });

  it('chooses on mouse click with preventDefault, action before dismissal', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);
    const preventDefault = vi.fn();

    h.entries()[0].emit('click', { preventDefault });

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.onAction).toHaveBeenCalledWith('inspect', CONTENT.actions[0]);
    // The choice callback runs before the dismissal hook.
    expect(h.calls).toEqual(['action', 'dismiss']);
    expect(h.view.isOpen).toBe(false);
    expect(h.root.style.display).toBe('none');
  });

  it('chooses on keyboard Enter and Space with preventDefault', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);

    const enter = vi.fn();
    h.entries()[0].emit('keydown', { key: 'Enter', preventDefault: enter });
    expect(enter).toHaveBeenCalledTimes(1);
    expect(h.onAction).toHaveBeenCalledWith('inspect', CONTENT.actions[0]);
    expect(h.view.isOpen).toBe(false);

    h.view.show({ detailLines: [], actions: [{ id: 'again', label: 'Again' }] }, 10, 10);
    const space = vi.fn();
    h.entries()[0].emit('keydown', { key: ' ', preventDefault: space });
    expect(space).toHaveBeenCalledTimes(1);
    expect(h.onAction).toHaveBeenLastCalledWith('again', { id: 'again', label: 'Again' });
    expect(h.view.isOpen).toBe(false);
  });

  it('does not choose a disabled entry (browser-inert, like a real disabled button)', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);
    const entry = h.entries()[1];

    expect(entry.disabled).toBe(true);
    entry.emit('click', { preventDefault: vi.fn() });
    entry.emit('keydown', { key: 'Enter', preventDefault: vi.fn() });

    expect(h.onAction).not.toHaveBeenCalled();
    expect(h.view.isOpen).toBe(true);
  });

  it('dismisses on Escape, consuming the event so a global handler cannot fire', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);
    const stopPropagation = vi.fn();

    h.doc.emit('keydown', { key: 'Escape', stopPropagation });

    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(h.view.isOpen).toBe(false);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
    expect(h.root.style.display).toBe('none');
  });

  it('dismisses on any pointerdown outside the menu but not inside it', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);

    const outside = makeFakeNode('div');
    h.doc.emit('pointerdown', { target: outside });
    expect(h.view.isOpen).toBe(false);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);

    // Repaint, then a press on an entry keeps the menu open (the entry's own
    // click handler is the pick path, not the outside-press path).
    h.view.show(CONTENT, 10, 10);
    h.doc.emit('pointerdown', { target: h.entries()[0] });
    expect(h.view.isOpen).toBe(true);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('dismisses on window blur', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);

    h.win.emit('blur', {});

    expect(h.view.isOpen).toBe(false);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('dismisses only when the document becomes hidden on visibilitychange', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);

    h.doc.hidden = false;
    h.doc.emit('visibilitychange', {});
    expect(h.view.isOpen).toBe(true);

    h.doc.hidden = true;
    h.doc.emit('visibilitychange', {});
    expect(h.view.isOpen).toBe(false);
    expect(h.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('dismiss() is idempotent and invokes onDismiss exactly once per dismissal', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);

    h.view.dismiss();
    h.view.dismiss();

    expect(h.onDismiss).toHaveBeenCalledTimes(1);
    expect(h.view.isOpen).toBe(false);
    expect(h.root.style.display).toBe('none');
  });

  it('every dismissal path calls the onDismiss hook, while destroy() does not', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);

    h.view.destroy();
    expect(h.onDismiss).not.toHaveBeenCalled();
    expect(h.view.isOpen).toBe(false);
  });

  it('destroy() removes the root, the entries and every registered listener', () => {
    const h = makeHarness();
    h.root.offsetWidth = 120;
    h.root.offsetHeight = 80;
    h.view.show(CONTENT, 10, 10);
    expect(h.root._listeners['contextmenu']).toHaveLength(1);
    // The press/release consumption guard is part of the root's lifecycle.
    expect(h.root._listeners['mousedown']).toHaveLength(1);
    expect(h.root._listeners['mouseup']).toHaveLength(1);
    expect(h.root._listeners['touchstart']).toHaveLength(1);
    expect(h.root._listeners['touchend']).toHaveLength(1);
    expect(h.root._listeners['touchcancel']).toHaveLength(1);
    expect(h.root._listeners['mousedown'][0].capture).toBe(false); // bubble phase
    const entry = h.entries()[0];

    h.view.destroy();

    // Root and entries are gone from the tree.
    expect(h.root.parentNode).toBeNull();
    expect(h.doc.body.children).toHaveLength(0);
    expect(h.entries().every((e: any) => e.parentNode === null)).toBe(true);

    // The overlay's own native-menu suppression and every press/release guard
    // are removed with the node.
    expect(h.root._listeners['contextmenu']).toHaveLength(0);
    for (const type of ['mousedown', 'mouseup', 'touchstart', 'touchend', 'touchcancel']) {
      expect(h.root._listeners[type], `${type} survived teardown`).toHaveLength(0);
    }

    // A press on the (already detached) root and entry is no longer consumed
    // after teardown: the guard did not survive the node it lived on.
    for (const node of [h.root, entry]) {
      const afterTeardownPress = makePressEvent(node, 'mousedown');
      node.emit('mousedown', afterTeardownPress);
      expect(afterTeardownPress.defaultPrevented).toBe(false);
      expect(afterTeardownPress.cancelBubble).toBe(false);
    }

    // No registered listener survives: firing each path does nothing.
    h.doc.emit('pointerdown', { target: makeFakeNode('div') });
    h.doc.emit('keydown', { key: 'Escape' });
    h.doc.emit('visibilitychange', {});
    h.win.emit('blur', {});
    h.view.dismiss();
    expect(h.onDismiss).not.toHaveBeenCalled();
    expect(h.onAction).not.toHaveBeenCalled();
  });

  it('destroy() is idempotent', () => {
    const h = makeHarness();
    h.view.destroy();
    expect(() => h.view.destroy()).not.toThrow();
    expect(h.view.isOpen).toBe(false);
  });

  it('show() is a total no-op on a destroyed view', () => {
    const h = makeHarness();
    h.view.destroy();

    expect(() => h.view.show(CONTENT, 10, 10)).not.toThrow();
    expect(h.view.isOpen).toBe(false);
    expect(h.doc.body.children).toHaveLength(0);
    expect(h.onAction).not.toHaveBeenCalled();
  });

  it('degrades to a total no-op when no document exists', () => {
    const view = new ContextMenuView({ onAction: vi.fn(), document: null, window: null });

    expect(view.isOpen).toBe(false);
    expect(() => view.show(CONTENT, 10, 10)).not.toThrow();
    expect(() => view.dismiss()).not.toThrow();
    expect(() => view.destroy()).not.toThrow();
    expect(view.isOpen).toBe(false);
  });

  it('defaults to globalThis.document when none is injected', () => {
    const originalDocument = (globalThis as any).document;
    (globalThis as any).document = makeFakeDocument();
    try {
      const view = new ContextMenuView({
        onAction: vi.fn(),
        window: makeFakeWindow(),
      });
      expect(view.isOpen).toBe(false);
      expect(() => view.destroy()).not.toThrow();
    } finally {
      (globalThis as any).document = originalDocument;
    }
  });
});

// ── Extended accessibility: ARIA, keyboard model and focus (CG-0MX3TELSY0074SKV) ──

/** Content with two enabled entries, one disabled entry and one more enabled. */
const A11Y_CONTENT: ContextMenuViewContent = {
  detailLines: ['Queen of Hearts', 'Rank 12 · red'],
  actions: [
    { id: 'inspect', label: 'Inspect' },
    { id: 'compare', label: 'Compare' },
    { id: 'discard', label: 'Discard', enabled: false, reason: 'locked' },
    { id: 'draw', label: 'Draw' },
  ],
};

/** All-enabled content for type-ahead navigation. */
const TYPEAHEAD_CONTENT: ContextMenuViewContent = {
  detailLines: [],
  actions: [
    { id: 'inspect', label: 'Inspect' },
    { id: 'discard', label: 'Discard' },
    { id: 'draw', label: 'Draw' },
    { id: 'compare', label: 'Compare' },
  ],
};

/** Fire a document-level keydown (the view's navigation listener). */
function pressKey(doc: any, key: string): { preventDefault: ReturnType<typeof vi.fn> } {
  const event = { key, preventDefault: vi.fn(), stopPropagation: vi.fn() };
  doc.emit('keydown', event);
  return event;
}

/** Attach a fake element to the document body so it counts as connected. */
function attachTrigger(doc: any, tag = 'button'): any {
  const trigger = doc.createElement(tag);
  doc.body.appendChild(trigger);
  return trigger;
}

describe('ContextMenu extended accessibility (ARIA)', () => {
  it('renders role="menu"/"menuitem" with exactly one roving tab stop', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);

    expect(h.root.getAttribute('role')).toBe('menu');
    const entries = h.entries();
    for (const entry of entries) expect(entry.getAttribute('role')).toBe('menuitem');

    // Enabled entries: Inspect and Compare are enabled, Discard disabled, Draw enabled.
    expect(entries.map((e: any) => e.tabIndex)).toEqual([0, -1, -1, -1]);
    expect(entries.filter((e: any) => e.tabIndex === 0)).toHaveLength(1);
  });

  it('announces disabled entries with aria-disabled and keeps them out of the tab order', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);

    const disabled = h.entries()[2];
    expect(disabled.disabled).toBe(true);
    expect(disabled.getAttribute('aria-disabled')).toBe('true');
    expect(disabled.tabIndex).toBe(-1);

    // Enabled entries carry no aria-disabled (and stay focusable via roving).
    expect(h.entries()[0].getAttribute('aria-disabled')).toBeNull();
  });

  it('associates the menu with its detail block via aria-describedby', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);

    const describedBy = h.root.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(h.detailNode().id).toBe(describedBy);
    expect(h.detailNode().parentNode).toBe(h.root);
  });

  it('drops aria-describedby when the detail block is not painted', () => {
    const h = makeHarness();
    h.view.show({ detailLines: [], actions: A11Y_CONTENT.actions }, 10, 10);

    expect(h.root.getAttribute('aria-describedby')).toBeNull();
  });

  it('marks a supplied anchor with aria-haspopup and toggles aria-expanded', () => {
    const doc = makeFakeDocument();
    const win = makeFakeWindow();
    const anchor = attachTrigger(doc);
    const view = new ContextMenuView({
      onAction: vi.fn(),
      document: doc,
      window: win,
      anchor,
    });
    const root = doc.body.children[1]; // [0] is the anchor
    root.offsetWidth = 100;
    root.offsetHeight = 60;

    expect(anchor.getAttribute('aria-haspopup')).toBe('menu');
    expect(anchor.getAttribute('aria-expanded')).toBe('false');

    view.show(A11Y_CONTENT, 10, 10);
    expect(anchor.getAttribute('aria-expanded')).toBe('true');

    view.dismiss();
    expect(anchor.getAttribute('aria-expanded')).toBe('false');
  });

  it('emits no haspopup/expanded attributes when no anchor is supplied', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);

    expect(h.root.getAttribute('aria-haspopup')).toBeNull();
  });
});

describe('ContextMenu extended accessibility (keyboard)', () => {
  it('opens on the first enabled entry and moves with ArrowDown, wrapping past the end', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);
    const entries = h.entries();

    expect(h.doc.activeElement).toBe(entries[0]);

    pressKey(h.doc, 'ArrowDown');
    expect(h.doc.activeElement).toBe(entries[1]);
    expect(entries[1].tabIndex).toBe(0);
    expect(entries[0].tabIndex).toBe(-1);

    // Discard (index 2) is disabled: ArrowDown skips it to Draw (index 3).
    pressKey(h.doc, 'ArrowDown');
    expect(h.doc.activeElement).toBe(entries[3]);

    // Wrap-around from the last enabled entry back to the first.
    pressKey(h.doc, 'ArrowDown');
    expect(h.doc.activeElement).toBe(entries[0]);
  });

  it('moves with ArrowUp, wrapping backwards and skipping disabled entries', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);
    const entries = h.entries();

    // From the first enabled entry, ArrowUp wraps to the last enabled (Draw).
    pressKey(h.doc, 'ArrowUp');
    expect(h.doc.activeElement).toBe(entries[3]);

    pressKey(h.doc, 'ArrowUp');
    expect(h.doc.activeElement).toBe(entries[1]); // skips disabled Discard
  });

  it('Home and End jump to the first and last enabled entries', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);
    const entries = h.entries();

    pressKey(h.doc, 'End');
    expect(h.doc.activeElement).toBe(entries[3]);

    pressKey(h.doc, 'Home');
    expect(h.doc.activeElement).toBe(entries[0]);
  });

  it('preventDefaults Arrow/Home/End so the page does not scroll', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);

    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End']) {
      const event = pressKey(h.doc, key);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
    }
  });

  it('first-letter type-ahead moves to the next label with that prefix', () => {
    const h = makeHarness();
    h.view.show(TYPEAHEAD_CONTENT, 10, 10);
    const entries = h.entries();

    // From Inspect (0), 'd' reaches the next entry starting with d: Discard.
    pressKey(h.doc, 'd');
    expect(h.doc.activeElement).toBe(entries[1]);
  });

  it('accumulates consecutive letters into a prefix (d, i reaches Discard)', () => {
    const h = makeHarness();
    h.view.show(TYPEAHEAD_CONTENT, 10, 10);
    const entries = h.entries();

    pressKey(h.doc, 'd');
    expect(h.doc.activeElement).toBe(entries[1]); // Discard

    // 'di' matches only Discard; search wraps back to it.
    pressKey(h.doc, 'i');
    expect(h.doc.activeElement).toBe(entries[1]);
  });

  it('restarts the prefix when it matches nothing, so a repeated letter cycles', () => {
    const h = makeHarness();
    h.view.show(TYPEAHEAD_CONTENT, 10, 10);
    const entries = h.entries();

    pressKey(h.doc, 'd');
    expect(h.doc.activeElement).toBe(entries[1]); // Discard

    // 'dd' matches nothing: restart from 'd' and move to the next d label (Draw).
    pressKey(h.doc, 'd');
    expect(h.doc.activeElement).toBe(entries[2]);
  });

  it('type-ahead skips disabled entries', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);
    const entries = h.entries();

    // Discard is disabled, so the next 'd' label after Inspect is Draw (index 3).
    pressKey(h.doc, 'd');
    expect(h.doc.activeElement).toBe(entries[3]);
  });

  it('Tab leaves the menu (no focus trap) and does not preventDefault', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);

    const event = pressKey(h.doc, 'Tab');
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(h.view.isOpen).toBe(true);
  });

  it('does not intercept Enter/Space at the document level (entries own activation)', () => {
    const h = makeHarness();
    h.view.show(A11Y_CONTENT, 10, 10);

    for (const key of ['Enter', ' ']) {
      const event = pressKey(h.doc, key);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(h.onAction).not.toHaveBeenCalled();
  });
});

describe('ContextMenu extended accessibility (focus management)', () => {
  it('moves focus into the menu on open (the first enabled entry)', () => {
    const h = makeHarness();
    const trigger = attachTrigger(h.doc);
    h.doc.activeElement = trigger;

    h.view.show(A11Y_CONTENT, 10, 10);

    expect(h.doc.activeElement).toBe(h.entries()[0]);
  });

  it('focuses the menu root when every entry is disabled', () => {
    const h = makeHarness();
    h.view.show(
      {
        detailLines: [],
        actions: [
          { id: 'a', label: 'Alpha', enabled: false },
          { id: 'b', label: 'Beta', enabled: false },
        ],
      },
      10,
      10,
    );

    expect(h.doc.activeElement).toBe(h.root);
    expect(h.entries().every((e: any) => e.tabIndex === -1)).toBe(true);
  });

  it('restores focus to the captured invoker on Escape', () => {
    const h = makeHarness();
    const trigger = attachTrigger(h.doc);
    h.doc.activeElement = trigger;
    h.view.show(A11Y_CONTENT, 10, 10);
    expect(h.doc.activeElement).toBe(h.entries()[0]);

    pressKey(h.doc, 'Escape');

    expect(h.doc.activeElement).toBe(trigger);
  });

  it('restores focus on every dismissal path (outside press, blur, hidden)', () => {
    const h = makeHarness();
    const trigger = attachTrigger(h.doc);

    const paths: Array<() => void> = [
      () => h.doc.emit('pointerdown', { target: makeFakeNode('div') }),
      () => h.win.emit('blur', {}),
      () => {
        h.doc.hidden = true;
        h.doc.emit('visibilitychange', {});
      },
    ];

    for (const dismissVia of paths) {
      h.doc.activeElement = trigger;
      h.view.show(A11Y_CONTENT, 10, 10);
      expect(h.doc.activeElement).toBe(h.entries()[0]);

      dismissVia();
      expect(h.view.isOpen).toBe(false);
      expect(h.doc.activeElement).toBe(trigger);
      h.doc.hidden = false;
    }
  });

  it('restores focus to a supplied anchor even when another element was active', () => {
    const doc = makeFakeDocument();
    const win = makeFakeWindow();
    const anchor = attachTrigger(doc);
    const other = attachTrigger(doc);
    const view = new ContextMenuView({
      onAction: vi.fn(),
      document: doc,
      window: win,
      anchor,
    });
    doc.activeElement = other;
    view.show(A11Y_CONTENT, 10, 10);

    view.dismiss();

    expect(doc.activeElement).toBe(anchor);
  });

  it('skips a detached invoker instead of throwing', () => {
    const h = makeHarness();
    const trigger = attachTrigger(h.doc);
    h.doc.activeElement = trigger;
    h.view.show(A11Y_CONTENT, 10, 10);

    trigger.remove(); // detached between open and close
    expect(() => h.view.dismiss()).not.toThrow();
    expect(h.doc.activeElement).not.toBe(trigger);
  });

  it('does not restore focus from destroy() (teardown is not a dismissal)', () => {
    const h = makeHarness();
    const trigger = attachTrigger(h.doc);
    h.doc.activeElement = trigger;
    h.view.show(A11Y_CONTENT, 10, 10);
    const focused = h.doc.activeElement;

    h.view.destroy();

    expect(h.doc.activeElement).toBe(focused);
  });

  it('does not throw when the invoker has no focus() function', () => {
    const h = makeHarness();
    const canvas = makeFakeCanvas(); // no focus()
    h.doc.activeElement = canvas;
    h.view.show(A11Y_CONTENT, 10, 10);

    expect(() => h.view.dismiss()).not.toThrow();
  });
});

describe('ContextMenu theme', () => {
  it('matches the tooltip visual language in the default theme', () => {
    expect(DEFAULT_CONTEXT_MENU_THEME).toEqual({
      background: 'rgba(0,0,0,0.88)',
      color: '#ffffff',
      padding: '6px 8px',
      borderRadius: '6px',
      fontFamily: FONT_FAMILY,
      fontSize: '12px',
      maxWidth: '320px',
      zIndex: '2147483647',
      boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
      detailMarginBottom: '4px',
      entryGap: '2px',
      entryBackground: 'rgba(255,255,255,0.08)',
      entryBorder: '1px solid rgba(255,255,255,0.2)',
      entryBorderRadius: '4px',
      entryPadding: '4px 8px',
    });
  });

  it('applies the default theme out of the box (tooltip-family paints)', () => {
    const h = makeHarness();
    h.view.show(CONTENT, 10, 10);

    expect(h.root.style.background).toBe('rgba(0,0,0,0.88)');
    expect(h.root.style.color).toBe('#ffffff');
    expect(h.root.style.padding).toBe('6px 8px');
    expect(h.root.style.borderRadius).toBe('6px');
    expect(h.root.style.fontFamily).toBe(FONT_FAMILY);
    expect(h.root.style.fontSize).toBe('12px');
    expect(h.root.style.maxWidth).toBe('320px');
    expect(h.root.style.zIndex).toBe('2147483647');

    const entry = h.entries()[0];
    expect(entry.style.background).toBe('rgba(255,255,255,0.08)');
    expect(entry.style.border).toBe('1px solid rgba(255,255,255,0.2)');
    expect(entry.style.borderRadius).toBe('4px');
    expect(entry.style.padding).toBe('4px 8px');
  });

  it('merges a host theme over the default (override wins, rest unchanged)', () => {
    const h = makeHarness({
      viewOptions: {
        theme: { background: '#112233', padding: '10px' },
      },
    });

    h.view.show(CONTENT, 10, 10);

    expect(h.root.style.background).toBe('#112233');
    expect(h.root.style.padding).toBe('10px');
    expect(h.root.style.color).toBe('#ffffff'); // default survives
    expect(h.root.style.borderRadius).toBe('6px');
    expect(h.entries()[0].style.background).toBe('rgba(255,255,255,0.08)');
  });

  it('applies every paint value from the theme — no paint is hard-coded in the body', () => {
    const sentinelTheme: ContextMenuTheme = {
      background: 'SENTINEL_background',
      color: 'SENTINEL_color',
      padding: 'SENTINEL_padding',
      borderRadius: 'SENTINEL_borderRadius',
      fontFamily: 'SENTINEL_fontFamily',
      fontSize: 'SENTINEL_fontSize',
      maxWidth: 'SENTINEL_maxWidth',
      zIndex: 'SENTINEL_zIndex',
      boxShadow: 'SENTINEL_boxShadow',
      detailMarginBottom: 'SENTINEL_detailMarginBottom',
      entryGap: 'SENTINEL_entryGap',
      entryBackground: 'SENTINEL_entryBackground',
      entryBorder: 'SENTINEL_entryBorder',
      entryBorderRadius: 'SENTINEL_entryBorderRadius',
      entryPadding: 'SENTINEL_entryPadding',
    };
    const h = makeHarness({ viewOptions: { theme: sentinelTheme } });

    h.view.show(CONTENT, 10, 10);

    expectNoPaintOutsideTheme(collectPaintedNodes(h.root), sentinelTheme);
  });

  it('sets className / classNames hooks on the root and entries for CSS theming', () => {
    const h = makeHarness({
      viewOptions: {
        className: 'tce-menu',
        classNames: { root: 'tce-menu-root', entry: 'tce-menu-entry' },
      },
    });
    h.view.show(CONTENT, 10, 10);

    expect(h.root.className).toBe('tce-menu tce-menu-root');
    for (const entry of h.entries()) {
      expect(entry.className).toBe('tce-menu-entry');
    }
  });
});

// ── Canvas suppression + scene lifecycle controller (CG-0MX2532EK001Y6OV) ──

/** Shared event-time request: content + pointer + a host target identity. */
const REQUEST: ContextMenuRequest<{ id: string }> = {
  content: CONTENT,
  screenX: 120,
  screenY: 80,
  target: { id: 'card-7' },
};

describe('suppressCanvasContextMenu', () => {
  it('registers exactly one contextmenu listener on the canvas and preventDefaults it', () => {
    const canvas: any = makeFakeCanvas();
    const release = suppressCanvasContextMenu(canvas);

    expect(canvas._listeners['contextmenu']).toHaveLength(1);

    const preventDefault = vi.fn();
    canvas.emit('contextmenu', { preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);

    release();
  });

  it('installs the listener on the canvas only — never on the document or window', () => {
    const doc = makeFakeDocument();
    const win = makeFakeWindow();
    const canvas: any = makeFakeCanvas();
    const release = suppressCanvasContextMenu(canvas);

    expect(doc._listeners['contextmenu']).toBeUndefined();
    expect(win._listeners['contextmenu']).toBeUndefined();
    expect(canvas._listeners['contextmenu']).toHaveLength(1);

    release();
  });

  it('release is idempotent and removes exactly this listener', () => {
    const canvas: any = makeFakeCanvas();
    const release = suppressCanvasContextMenu(canvas);

    const preventDefault = vi.fn();
    canvas.emit('contextmenu', { preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);

    release();
    release(); // a second release is a no-op

    expect(canvas._listeners['contextmenu']).toHaveLength(0);
    canvas.emit('contextmenu', { preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1); // nothing suppressed after release
  });

  it('returns a no-op handle for null, undefined and listener-less targets', () => {
    const canvas: any = makeFakeCanvas();

    const releaseNull = suppressCanvasContextMenu(null);
    const releaseUndefined = suppressCanvasContextMenu(undefined);
    const releaseBare = suppressCanvasContextMenu({} as EventTarget);

    expect(() => releaseNull()).not.toThrow();
    expect(() => releaseUndefined()).not.toThrow();
    expect(() => releaseBare()).not.toThrow();
    expect(canvas._listeners['contextmenu']).toBeUndefined();
  });
});

interface ControllerHarness {
  doc: any;
  win: any;
  canvas: any;
  controller: ContextMenuSceneController<{ id: string }>;
  dismissTooltip: ReturnType<typeof vi.fn>;
  onAction: ReturnType<typeof vi.fn>;
  /** Ordered record of every injected-callback invocation. */
  calls: string[];
  root(): any;
  /** The detail block the view painted (second created node). */
  detailNode(): any;
}

function makeControllerHarness(): ControllerHarness {
  const doc = makeFakeDocument();
  const win = makeFakeWindow();
  const canvas: any = makeFakeCanvas();
  const calls: string[] = [];
  const dismissTooltip = vi.fn(() => {
    calls.push('dismissTooltip');
  });
  const onAction = vi.fn(() => {
    calls.push('onAction');
  });
  const controller = new ContextMenuSceneController<{ id: string }>({
    dismissTooltip,
    onAction,
    document: doc,
    window: win,
  });
  return {
    doc,
    win,
    canvas,
    controller,
    dismissTooltip,
    onAction,
    calls,
    root: () => doc.body.children[0],
    detailNode: () => doc.created[1],
  };
}

describe('ContextMenuSceneController', () => {
  it('attach registers canvas suppression once; a repeated attach releases the previous listener first', () => {
    const h = makeControllerHarness();
    h.controller.attach(h.canvas);
    expect(h.canvas._listeners['contextmenu']).toHaveLength(1);
    const firstHandler = h.canvas._listeners['contextmenu'][0].handler;

    h.controller.attach(h.canvas);

    expect(h.canvas._listeners['contextmenu']).toHaveLength(1);
    expect(h.canvas._listeners['contextmenu'][0].handler).not.toBe(firstHandler);
  });

  it('attach with no canvas is a headless no-op and the controller stays functional', () => {
    const h = makeControllerHarness();
    h.controller.attach(null);
    expect(h.canvas._listeners['contextmenu']).toBeUndefined();

    h.controller.show(REQUEST);
    expect(h.controller.isOpen).toBe(true);
  });

  it('show dismisses the tooltip hook first, retains the request and paints via the view', () => {
    const h = makeControllerHarness();
    h.root().offsetWidth = 120;
    h.root().offsetHeight = 80;

    h.controller.show(REQUEST);

    // The tooltip is dismissed first and synchronously — before the paint.
    expect(h.dismissTooltip).toHaveBeenCalledTimes(1);
    expect(h.controller.isOpen).toBe(true);
    expect(h.root().style.display).toBe('block');
    expect(h.detailNode().textContent).toBe('Ace of Spades\nRank 1 · red');
    expect(h.root().style.left).toBe('120px');
    expect(h.root().style.top).toBe('80px');
  });

  it('show while open repaints in place (right-click on another target)', () => {
    const h = makeControllerHarness();
    h.root().offsetWidth = 120;
    h.root().offsetHeight = 80;
    h.controller.show(REQUEST);
    const firstRoot = h.doc.body.children[0];

    h.controller.show({
      content: { detailLines: ['Queen of Hearts'], actions: [{ id: 'play', label: 'Play' }] },
      screenX: 200,
      screenY: 200,
    });

    expect(h.doc.body.children).toHaveLength(1);
    expect(h.doc.body.children[0]).toBe(firstRoot);
    expect(h.detailNode().textContent).toBe('Queen of Hearts');
    expect(h.controller.isOpen).toBe(true);
    expect(h.root().style.left).toBe('200px');
  });

  it('choose forwards the chosen action against the retained request, then dismisses', () => {
    const h = makeControllerHarness();
    h.controller.show(REQUEST);

    h.controller.choose(CONTENT.actions[0]);

    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.onAction).toHaveBeenCalledWith(CONTENT.actions[0]);
    expect(h.controller.isOpen).toBe(false);

    // The request is gone with the menu — a second choice never dispatches.
    h.controller.choose(CONTENT.actions[1]);
    expect(h.onAction).toHaveBeenCalledTimes(1);
  });

  it('choose routes the view action callback through the retained request', () => {
    const h = makeControllerHarness();
    h.controller.show(REQUEST);

    // The view's entries call the controller's choose via the menu's action path.
    const entry = h.root().children[h.root().children.length - 1].children[0];
    entry.emit('click', { preventDefault: vi.fn() });

    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.onAction).toHaveBeenCalledWith(CONTENT.actions[0]);
    expect(h.controller.isOpen).toBe(false);
  });

  it('choose with no open request is a no-op', () => {
    const h = makeControllerHarness();
    h.controller.choose(CONTENT.actions[0]);
    expect(h.onAction).not.toHaveBeenCalled();
  });

  it('a stale action can never dispatch after a dismissal cleared the request', () => {
    const h = makeControllerHarness();
    h.controller.show(REQUEST);
    h.controller.dismiss();

    h.controller.choose(CONTENT.actions[0]);

    expect(h.onAction).not.toHaveBeenCalled();
    expect(h.controller.isOpen).toBe(false);
  });

  it('dismiss (the repaint seam) drops the request and hides the view without invoking the action callback', () => {
    const h = makeControllerHarness();
    h.controller.show(REQUEST);

    h.controller.dismiss();

    expect(h.controller.isOpen).toBe(false);
    expect(h.root().style.display).toBe('none');
    expect(h.onAction).not.toHaveBeenCalled();
    h.controller.choose(CONTENT.actions[0]);
    expect(h.onAction).not.toHaveBeenCalled();
  });

  it('dismiss is idempotent', () => {
    const h = makeControllerHarness();
    h.controller.show(REQUEST);
    h.controller.dismiss();
    h.controller.dismiss();
    expect(h.controller.isOpen).toBe(false);
  });

  it('Escape, outside clicks, blur and hidden all dismiss the menu and clear the request', () => {
    const h = makeControllerHarness();

    h.controller.show(REQUEST);
    h.doc.emit('keydown', { key: 'Escape', stopPropagation: vi.fn() });
    expect(h.controller.isOpen).toBe(false);
    expect(h.onAction).not.toHaveBeenCalled();

    h.controller.show(REQUEST);
    h.win.emit('blur', {});
    expect(h.controller.isOpen).toBe(false);

    h.controller.show(REQUEST);
    h.doc.emit('pointerdown', { target: makeFakeNode('div') });
    expect(h.controller.isOpen).toBe(false);

    h.controller.show(REQUEST);
    h.doc.hidden = true;
    h.doc.emit('visibilitychange', {});
    expect(h.controller.isOpen).toBe(false);

    // Each dismissal cleared the retained request — no stale dispatch is possible.
    h.controller.choose(CONTENT.actions[0]);
    expect(h.onAction).not.toHaveBeenCalled();
  });

  it('destroy releases the canvas listener and destroys the view, leaving nothing behind', () => {
    const h = makeControllerHarness();
    h.controller.attach(h.canvas);
    h.controller.show(REQUEST);

    h.controller.destroy();

    // Canvas suppression is gone: a right-click no longer preventDefaults.
    const preventDefault = vi.fn();
    h.canvas.emit('contextmenu', { preventDefault });
    expect(preventDefault).not.toHaveBeenCalled();
    expect(h.canvas._listeners['contextmenu']).toHaveLength(0);

    // No overlay node and no view listeners survive; the retained request is gone.
    expect(h.doc.body.children).toHaveLength(0);
    h.doc.emit('keydown', { key: 'Escape' });
    h.doc.emit('pointerdown', { target: makeFakeNode('div') });
    h.win.emit('blur', {});
    h.controller.choose(CONTENT.actions[0]);
    expect(h.onAction).not.toHaveBeenCalled();
    // dismissTooltip ran once — for the show(); the destroyed view dismisses nothing.
    expect(h.dismissTooltip).toHaveBeenCalledTimes(1);
    expect(h.controller.isOpen).toBe(false);
  });

  it('destroy is idempotent and leaves no stale request behind', () => {
    const h = makeControllerHarness();
    h.controller.show(REQUEST);
    h.controller.destroy();
    expect(() => h.controller.destroy()).not.toThrow();
    h.controller.choose(CONTENT.actions[0]);
    expect(h.onAction).not.toHaveBeenCalled();
  });
});

// ────────────────────────────────────────────────────────────────
// Opt-in touch/pen long-press wiring (CG-0MX3V6K420017Z42)
// ────────────────────────────────────────────────────────────────

/** A pointer event shaped like the fields `createLongPressGesture` reads. */
function longPressPointer(
  type: string,
  init: {
    pointerType?: string;
    isPrimary?: boolean;
    button?: number;
    screenX?: number;
    screenY?: number;
  } = {},
): any {
  return {
    type,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    screenX: 100,
    screenY: 100,
    preventDefault: vi.fn(),
    ...init,
  };
}

/** Listener types registered on the fake canvas, in registration order. */
function canvasListenerTypes(canvas: any): string[] {
  return Object.keys(canvas._listeners).filter(
    (type) => (canvas._listeners[type] ?? []).length > 0,
  );
}

/**
 * The controller's opt-in long-press path.
 *
 * The engine owns gesture timing, cancellation, native-menu suppression,
 * placement and teardown; the host owns resolving the press point to a menu
 * request (or `null`). The path is **default off**, so a host that never opts in
 * keeps the existing right-click/pen-only behaviour with no extra listeners.
 */
describe('ContextMenuSceneController long-press opt-in', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the parked menu once at the pressed point through the host resolver', () => {
    const h = makeControllerHarness();
    h.root().offsetWidth = 120;
    h.root().offsetHeight = 80;
    const resolver = vi.fn((screenX: number, screenY: number) => ({
      ...REQUEST,
      screenX,
      screenY,
    }));
    h.controller.attachLongPress(h.canvas, resolver);

    const down = longPressPointer('pointerdown', { screenX: 176, screenY: 232 });
    h.canvas.emit('pointerdown', down);
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    // The host resolved the engine's press point; the engine opened the same
    // `show()` path (tooltip superseded first, menu painted at the pointer).
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith(176, 232);
    expect(h.dismissTooltip).toHaveBeenCalledTimes(1);
    expect(h.controller.isOpen).toBe(true);
    expect(h.root().style.display).toBe('block');
    expect(h.root().style.left).toBe('176px');
    expect(h.root().style.top).toBe('232px');
    expect(h.detailNode().textContent).toBe('Ace of Spades\nRank 1 · red');
    // A press must never be swallowed: the host's own press/drag handling is
    // untouched (the gesture never preventDefaults `pointerdown`).
    expect(down.preventDefault).not.toHaveBeenCalled();
  });

  it('routes a chosen action against the long-press request, then dismisses', () => {
    const h = makeControllerHarness();
    h.controller.attachLongPress(h.canvas, () => REQUEST);

    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    const entry = h.root().children[h.root().children.length - 1].children[0];
    entry.emit('click', { preventDefault: vi.fn() });

    expect(h.onAction).toHaveBeenCalledTimes(1);
    expect(h.onAction).toHaveBeenCalledWith(CONTENT.actions[0]);
    expect(h.controller.isOpen).toBe(false);
  });

  it('a null resolution opens no menu and dismisses no tooltip', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => null);
    h.controller.attachLongPress(h.canvas, resolver);

    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(h.dismissTooltip).not.toHaveBeenCalled();
    expect(h.controller.isOpen).toBe(false);
    expect(h.root().style.display ?? '').not.toBe('block');

    // The contact is still consumed, so the platform's native menu stays
    // cancelled even though the engine chose to open nothing.
    const nativeMenu = makeContextMenuEvent();
    h.canvas.emit('contextmenu', nativeMenu);
    expect(nativeMenu.defaultPrevented).toBe(true);
  });

  it('honours the holdMs override', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);
    h.controller.attachLongPress(h.canvas, resolver, { holdMs: 120 });

    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));
    vi.advanceTimersByTime(119);
    expect(resolver).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it('honours the slopPx override', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);
    h.controller.attachLongPress(h.canvas, resolver, { slopPx: 30 });

    h.canvas.emit(
      'pointerdown',
      longPressPointer('pointerdown', { screenX: 100, screenY: 100 }),
    );
    // Beyond the 10 px default but inside the 30 px override: still armed.
    h.canvas.emit(
      'pointermove',
      longPressPointer('pointermove', { screenX: 125, screenY: 100 }),
    );
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it('a mouse press never opens the menu through this path', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);
    h.controller.attachLongPress(h.canvas, resolver);

    h.canvas.emit('pointerdown', longPressPointer('pointerdown', { pointerType: 'mouse' }));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);

    expect(resolver).not.toHaveBeenCalled();
    expect(h.controller.isOpen).toBe(false);
  });

  it('leaves the pen/mouse secondary-button path exactly as before', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);
    h.controller.attachLongPress(h.canvas, resolver);

    // A secondary-button pen press is not a long press (the gesture arms only a
    // primary press), so the host's existing right-click/pen seam still owns it.
    h.canvas.emit(
      'pointerdown',
      longPressPointer('pointerdown', { pointerType: 'pen', button: 2 }),
    );
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(resolver).not.toHaveBeenCalled();

    // The host's existing path is untouched: `show()` still opens the menu.
    h.controller.show(REQUEST);
    expect(h.controller.isOpen).toBe(true);
  });

  it('is default off: attach(canvas) installs no gesture listeners at all', () => {
    const h = makeControllerHarness();
    h.controller.attach(h.canvas);

    // Only the pre-existing native-menu suppression listener exists — no
    // pointer listeners, exactly as before this feature.
    expect(canvasListenerTypes(h.canvas)).toEqual(['contextmenu']);
    expect(h.canvas._listeners['contextmenu']).toHaveLength(1);
    expect(h.canvas._listeners['pointerdown']).toBeUndefined();
    expect(h.canvas._listeners['pointermove']).toBeUndefined();
    expect(h.canvas._listeners['pointerup']).toBeUndefined();

    // A touch press alone can never open anything: there is no recogniser.
    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(h.controller.isOpen).toBe(false);

    // Today's right-click/pen path still works unchanged.
    h.controller.show(REQUEST);
    expect(h.controller.isOpen).toBe(true);
  });

  it('a repeated attachLongPress replaces the previous gesture instead of stacking listeners', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);
    const show = vi.spyOn(h.controller, 'show');

    h.controller.attachLongPress(h.canvas, resolver);
    expect(h.canvas._listeners['pointerdown']).toHaveLength(1);

    h.controller.attachLongPress(h.canvas, resolver);
    expect(h.canvas._listeners['pointerdown']).toHaveLength(1);
    expect(h.canvas._listeners['pointermove']).toHaveLength(1);

    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('a contextmenu dispatched during the hold opens exactly one menu', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);
    const show = vi.spyOn(h.controller, 'show');
    h.controller.attachLongPress(h.canvas, resolver);

    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));

    // The platform's synthetic menu arrives while the press is armed: the
    // engine cancels it and no menu is open yet.
    const nativeMenu = makeContextMenuEvent();
    h.canvas.emit('contextmenu', nativeMenu);
    expect(nativeMenu.defaultPrevented).toBe(true);
    expect(show).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    // One contact, one open — the contextmenu never produced a second one.
    expect(show).toHaveBeenCalledTimes(1);
    expect(h.controller.isOpen).toBe(true);
  });

  it('keeps the platform contextmenu cancelled for the whole consumed contact, then stops on release', () => {
    const h = makeControllerHarness();
    const show = vi.spyOn(h.controller, 'show');
    h.controller.attachLongPress(h.canvas, () => REQUEST);

    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(show).toHaveBeenCalledTimes(1);

    // The contact is still active after the hold: a late platform
    // `contextmenu` must not paint a second, native menu over ours.
    const afterHold = makeContextMenuEvent();
    h.canvas.emit('contextmenu', afterHold);
    expect(afterHold.defaultPrevented).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);

    h.canvas.emit('pointerup', longPressPointer('pointerup'));

    // A later, genuine right-click reaches the browser untouched again.
    const later = makeContextMenuEvent();
    h.canvas.emit('contextmenu', later);
    expect(later.defaultPrevented).toBe(false);
  });

  it('destroy tears the gesture down: no listeners, no pending timer, no open', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);
    h.controller.attach(h.canvas);
    h.controller.attachLongPress(h.canvas, resolver);

    h.canvas.emit('pointerdown', longPressPointer('pointerdown'));
    // Armed: the gesture holds its suppression `contextmenu` listener too.
    expect(h.canvas._listeners['contextmenu']?.length).toBe(2);

    h.controller.destroy();

    expect(canvasListenerTypes(h.canvas)).toEqual([]);

    // The pending hold was cleared with the gesture: nothing fires afterwards.
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(resolver).not.toHaveBeenCalled();
    expect(h.controller.isOpen).toBe(false);
    expect(h.doc.body.children).toHaveLength(0);
  });

  it('destroy is idempotent with the gesture wired', () => {
    const h = makeControllerHarness();
    h.controller.attachLongPress(h.canvas, () => REQUEST);
    h.controller.destroy();
    expect(() => h.controller.destroy()).not.toThrow();
    expect(canvasListenerTypes(h.canvas)).toEqual([]);
  });

  it('attachLongPress with no target is a headless no-op that leaves the controller usable', () => {
    const h = makeControllerHarness();
    const resolver = vi.fn(() => REQUEST);

    expect(() => h.controller.attachLongPress(null, resolver)).not.toThrow();
    expect(() => h.controller.attachLongPress(undefined, resolver)).not.toThrow();
    expect(canvasListenerTypes(h.canvas)).toEqual([]);

    h.controller.show(REQUEST);
    expect(h.controller.isOpen).toBe(true);
  });
});

// ────────────────────────────────────────────────────────────────
// Public surface (CG-0MX2535IU000REMI)
// ────────────────────────────────────────────────────────────────

import type * as UiNamespace from '../../src/ui';

/**
 * Why the surface is asserted against the **deep path**, not the barrel.
 *
 * The `@ui` barrel (`src/ui/index.ts`) is Phaser-bearing by design (it
 * re-exports `CardGameScene extends Phaser.Scene`), so evaluating it in a
 * Node unit environment crashes with `ReferenceError: window is not defined`
 * (verified during CG-0MX2535IU000REMI). It is therefore not runtime-importable
 * from the unit project; nor is `ContextMenu` itself a node-safe-manifest entry
 * (CG-0MVS9HBN3009HIQN) — the static prebuild gate would prove it Phaser-bearing
 * via `./Tooltip`'s Phaser value import, see the module doc. Headless Node
 * consumers use the deep path `src/ui/ContextMenu`, exactly as
 * `tests/ui/TooltipManager.test.ts` imports `src/ui/Tooltip`.
 *
 * The barrel's re-export of these seven names is therefore asserted at the
 * **type** level below: `import type * as UiNamespace from '../../src/ui'` is
 * erased at runtime (no Phaser evaluation), while `npm run build`'s
 * `tsc --noEmit` typechecks the whole `tests/` tree — so a barrel re-export
 * that is renamed, removed or retyped fails the build right here.
 */
export type ContextMenuBarrelSurface = {
  readonly ContextMenuView: UiNamespace.ContextMenuView;
  readonly ContextMenuSceneController: UiNamespace.ContextMenuSceneController;
  readonly suppressCanvasContextMenu: typeof UiNamespace.suppressCanvasContextMenu;
  readonly computeContextMenuPosition: typeof UiNamespace.computeContextMenuPosition;
  readonly ContextMenuAction: UiNamespace.ContextMenuAction;
  readonly ContextMenuRequest: UiNamespace.ContextMenuRequest;
  readonly ContextMenuViewContent: UiNamespace.ContextMenuViewContent;
};

/** The deep-module surface; mutual assignability with the barrel is tsc-enforced. */
type ContextMenuDeepSurface = {
  readonly ContextMenuView: ContextMenuView;
  readonly ContextMenuSceneController: ContextMenuSceneController;
  readonly suppressCanvasContextMenu: typeof suppressCanvasContextMenu;
  readonly computeContextMenuPosition: typeof computeContextMenuPosition;
  readonly ContextMenuAction: ContextMenuAction;
  readonly ContextMenuRequest: ContextMenuRequest;
  readonly ContextMenuViewContent: ContextMenuViewContent;
};

/**
 * The barrel↔deep alignment probe.
 *
 * Exported (rather than module-local) so the tsc check can never be retired
 * by `noUnusedLocals`: `npm run build` rejects this assignment if the two
 * surfaces ever disagree. Its runtime value is trivially null — the gate is
 * compilation, not execution.
 */
export const contextMenuBarrelSurfaceAligned: ContextMenuBarrelSurface =
  null as unknown as ContextMenuDeepSurface;

describe('ContextMenu public surface', () => {
  it('exports the four values the @ui barrel re-exports, as functions', () => {
    // Runtime half of the surface assertion: the deep module (the path Node
    // consumers must import) exports the four public values. The barrel half
    // is the compile-time probe above — the barrel itself is Phaser-bearing
    // and cannot be evaluated in this Node environment.
    expect(typeof ContextMenuView).toBe('function');
    expect(typeof ContextMenuSceneController).toBe('function');
    expect(typeof suppressCanvasContextMenu).toBe('function');
    expect(typeof computeContextMenuPosition).toBe('function');
    // Executed so the alignment probe participates in this spec's module.
    expect(contextMenuBarrelSurfaceAligned).toBe(null);
  });
});

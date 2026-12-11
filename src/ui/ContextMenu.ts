/**
 * Shared right-click context menu — data contract and placement.
 *
 * The engine owns the *painting, positioning, focus, dismissal and teardown*
 * of a context menu; it never owns what the menu says or what its entries do.
 * That split is the module's whole boundary:
 *
 * - **Content and verbs stay in the game.** A host supplies the menu's detail
 *   lines and its ordered actions as plain data
 *   ({@link ContextMenuViewContent}), and receives the chosen action back
 *   through a callback. The engine performs no rule evaluation, looks nothing
 *   up by content and never invents an entry — it renders exactly the list it
 *   was handed, in that order.
 * - **Host-specific metadata lives on a host subtype.** {@link ContextMenuAction}
 *   carries only a stable `id`, a player-facing `label`, an optional `enabled`
 *   flag and an optional disabled `reason`; any extra dispatch data a host
 *   needs (its own typed kind, an index) belongs to that host's subtype of the
 *   descriptor, and the host recovers it by keying its dispatch off the id it
 *   supplied.
 *
 * The module is built in three layers: the contract types and pure placement
 * ({@link computeContextMenuPosition}), the themed DOM overlay view
 * ({@link ContextMenuView}) that paints a menu at the pointer and routes a
 * choice back, and the scene-lifecycle controller
 * ({@link ContextMenuSceneController}) that owns the view for a scene's
 * lifetime — creating it, installing the canvas-scoped native-menu
 * suppression ({@link suppressCanvasContextMenu}), optionally wiring the
 * touch/pen long-press opt-in
 * ({@link ContextMenuSceneController.attachLongPress}), retaining the
 * event-time request so a chosen action targets the pressed entity, and
 * tearing everything down on scene shutdown. Every layer is host-neutral: a
 * game can use any of them without the module learning game vocabulary.
 *
 * **Node safety.** `src/ui/ContextMenu` is deliberately **not** listed in
 * `src/ui/node-safe-modules.ts` (CG-0MVS9HBN3009HIQN): the module's graph
 * reaches `./Tooltip`, whose `import Phaser from 'phaser'` is a **value**
 * import, so the static prebuild gate (`npm run check:ui-node-surface`) would
 * prove this module Phaser-bearing. Headless Node specs therefore import the
 * deep path `src/ui/ContextMenu` — exactly as `tests/ui/TooltipManager.test.ts`
 * imports `src/ui/Tooltip` — and `npm run build` stays green with the manifest
 * unchanged. At runtime the bundler elides that phaser import (it is used only
 * in type positions in `Tooltip.ts`), which is why the deep path itself loads
 * cleanly in a plain Node unit environment.
 *
 * @module src/ui/ContextMenu
 */

// The placement helpers are imported from their precise module (`./Tooltip`)
// rather than the `@ui` barrel: the barrel re-exports Phaser-coupled modules
// that cannot be evaluated in a Node unit environment, whereas `Tooltip.ts`
// loads cleanly (its own `TooltipManager` unit spec is the precedent).
import {
  computeViewportTooltipPosition,
  TOOLTIP_BOUNDS_MARGIN,
  type TooltipPosition,
} from './Tooltip';
import { createLongPressGesture } from './LongPressGesture';
import { FONT_FAMILY } from './constants';

/**
 * One entry in a context menu, as data only.
 *
 * There are no rule objects, no callbacks and no game vocabulary here: an
 * action is a stable handle plus the copy that describes it. A host that needs
 * richer dispatch data declares its own subtype (e.g.
 * `interface HostAction extends ContextMenuAction { readonly kind: string }`)
 * and recovers it from the id it supplied to {@link ContextMenuActionHandler}.
 */
export interface ContextMenuAction {
  /** Stable dispatch id, unique within one menu (e.g. `inspect`, `compare`). */
  readonly id: string;
  /** The player-facing label shown for this entry. */
  readonly label: string;
  /**
   * Whether the entry may be chosen.
   *
   * Optional, and **absent means enabled** — a host lists only the actions it
   * offers, so the flag exists for the occasional disabled entry rather than
   * being repeated on every live one.
   */
  readonly enabled?: boolean;
  /** Why the entry is disabled, shown beside it. Only meaningful when disabled. */
  readonly reason?: string;
}

/**
 * Everything the menu paints: the detail lines describing the target, then the
 * ordered actions the host offers for it.
 *
 * Both halves are supplied by the host exactly as it wants them shown — the
 * engine neither filters the list nor derives either half from game state.
 */
export interface ContextMenuViewContent {
  /** The logical detail lines, in reading order. */
  readonly detailLines: readonly string[];
  /** The offered actions, in reading order. */
  readonly actions: readonly ContextMenuAction[];
}

/**
 * A request to open the menu at a point on screen.
 *
 * `screenX` / `screenY` are viewport (client) coordinates — the pointer
 * position the menu opens **at**. `TTarget` is the host's own identity for
 * what was pressed (a card, a stack, a slot); it defaults to absent, so a host
 * that needs no target simply omits it.
 */
export interface ContextMenuRequest<TTarget = undefined> {
  /** The content to paint. */
  readonly content: ContextMenuViewContent;
  /** Pointer X in viewport (client) coordinates. */
  readonly screenX: number;
  /** Pointer Y in viewport (client) coordinates. */
  readonly screenY: number;
  /** The host's identity for the pressed target; absent when the host has none. */
  readonly target?: TTarget;
}

/**
 * Called with the chosen action's stable id **and** its full descriptor.
 *
 * The id is the convenience handle; the descriptor is handed over as well so a
 * host can route by its own subtype's fields without parsing the id string.
 */
export type ContextMenuActionHandler = (
  actionId: string,
  action: ContextMenuAction,
) => void;

/** Options for {@link computeContextMenuPosition}. */
export interface ContextMenuPositionOptions {
  /** Pointer X in viewport (client / screen) coordinates. */
  readonly screenX: number;
  /** Pointer Y in viewport (client / screen) coordinates. */
  readonly screenY: number;
  /** The measured menu width in pixels. */
  readonly menuWidth: number;
  /** The measured menu height in pixels. */
  readonly menuHeight: number;
  /** Visible viewport width in pixels. */
  readonly viewportWidth: number;
  /** Visible viewport height in pixels. */
  readonly viewportHeight: number;
  /** Gap kept clear of every edge (defaults to the tooltip's 4 px). */
  readonly margin?: number;
}

/**
 * Place the menu at the pointer, flipping and clamping it into the viewport.
 *
 * Delegates to the shared {@link computeViewportTooltipPosition} with a **zero
 * offset** — a menu opens at the cursor, unlike a hover tooltip's 10 px gap —
 * so the menu and the tooltip can never disagree about what "inside the
 * viewport" means. There is deliberately one clamp implementation, not two.
 *
 * Pure and exported so the four-edge placement is unit-tested without a DOM.
 *
 * @param options The pointer, the measured menu size and the viewport.
 * @returns The clamped top-left corner the menu must be positioned at.
 */
export function computeContextMenuPosition(
  options: ContextMenuPositionOptions,
): TooltipPosition {
  return computeViewportTooltipPosition({
    screenX: options.screenX,
    screenY: options.screenY,
    tooltipWidth: options.menuWidth,
    tooltipHeight: options.menuHeight,
    viewportWidth: options.viewportWidth,
    viewportHeight: options.viewportHeight,
    offsetX: 0,
    offsetY: 0,
    margin: options.margin ?? TOOLTIP_BOUNDS_MARGIN,
  });
}

/**
 * Every paint value the context-menu view writes, as data.
 *
 * The view body applies **only** these fields — no colour, size or spacing
 * literal survives outside the theme, so a host can restyle the menu with a
 * partial override (or from CSS via the view's `className` hooks). The
 * defaults mirror the DOM tooltip's visual language ({@link TooltipManager})
 * — the same `rgba(0,0,0,0.88)` background family, `#ffffff` text, `6px 8px`
 * padding, `6px` radius, `FONT_FAMILY`, `12px` type, `320px` cap and maximum
 * z-index — plus the reference implementation's entry styling (`entry*`), so
 * the menu and the tooltip read as one visual language.
 */
export interface ContextMenuTheme {
  /** Pane background (the tooltip's `rgba(0,0,0,0.88)` family). */
  readonly background: string;
  /** Primary text colour (the tooltip's `#ffffff`). */
  readonly color: string;
  /** Pane padding (the tooltip's `6px 8px`). */
  readonly padding: string;
  /** Pane corner radius (the tooltip's `6px`). */
  readonly borderRadius: string;
  /** Font family, shared with the tooltip. */
  readonly fontFamily: string;
  /** Base font size (the tooltip's `12px`). */
  readonly fontSize: string;
  /** Maximum pane width before wrapping (the tooltip's `320px`). */
  readonly maxWidth: string;
  /** Layer z-index (maximum, so no engine layer can cover the menu). */
  readonly zIndex: string;
  /** Ambient shadow behind the pane (the reference's `0 4px 16px`). */
  readonly boxShadow: string;
  /** Detail-block bottom margin (the reference implementation's `4px`). */
  readonly detailMarginBottom: string;
  /** Gap between entry buttons (the reference implementation's `2px`). */
  readonly entryGap: string;
  /** Entry background (the reference's `rgba(255,255,255,0.08)`). */
  readonly entryBackground: string;
  /** Entry border (the reference's `1px solid rgba(255,255,255,0.2)`). */
  readonly entryBorder: string;
  /** Entry corner radius (the reference implementation's `4px`). */
  readonly entryBorderRadius: string;
  /** Entry padding (the reference implementation's `4px 8px`). */
  readonly entryPadding: string;
}

/**
 * The default context-menu paint values.
 *
 * A single constant carrying every paint value, matching the tooltip's visual
 * language (tooltip-family background, text, padding, radius, font and cap)
 * plus the reference implementation's entry background/border/padding. The
 * view merges a host-supplied {@link ContextMenuViewOptions.theme} over this
 * object — overrides win, everything else keeps the default.
 */
export const DEFAULT_CONTEXT_MENU_THEME: ContextMenuTheme = {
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
};

/**
 * CSS class hooks for the view's nodes, so a host can theme from stylesheets.
 *
 * `root` is set on the menu pane; `entry` is set on every menuitem button.
 * Both are additive — they never override inline paint values, but a
 * stylesheet can style the class selectors with `!important` or specific
 * declarations where the theme object is not the right tool.
 */
export interface ContextMenuClassNames {
  /** Class(es) applied to the menu root node. */
  readonly root?: string;
  /** Class(es) applied to every entry (menuitem) node. */
  readonly entry?: string;
}

/** Construction options for {@link ContextMenuView}. */
export interface ContextMenuViewOptions {
  /** Invoked with the stable id and full descriptor of the chosen action. */
  readonly onAction: ContextMenuActionHandler;
  /**
   * Invoked on **every** dismissal, whichever path closed the menu.
   *
   * The host uses it to clear the bookkeeping the menu superseded (e.g. a
   * pending tooltip). Not invoked by {@link ContextMenuView.destroy} — scene
   * teardown hides everything with the rest of the session.
   */
  readonly onDismiss?: () => void;
  /**
   * Paint overrides merged over {@link DEFAULT_CONTEXT_MENU_THEME}
   * (host values win; the rest keep the default).
   */
  readonly theme?: Partial<ContextMenuTheme>;
  /** CSS class(es) on the menu root (CSS theming; see {@link ContextMenuClassNames}). */
  readonly className?: string;
  /** CSS class hooks for the root and/or entry nodes. */
  readonly classNames?: ContextMenuClassNames;
  /**
   * Accessible label for the menu (default a neutral `Actions`).
   *
   * Host-specific copy belongs here — the view never invents game vocabulary.
   */
  readonly ariaLabel?: string;
  /**
   * The document the overlay lives in (defaults to `globalThis.document`).
   *
   * Injectable so the view is unit-testable in a bare Node environment and
   * embeddable in a non-browser host; production callers leave it unset.
   */
  readonly document?: Document | null;
  /**
   * The window the overlay clamps against (defaults to `globalThis.window`).
   *
   * Injectable for the same reason as {@link ContextMenuViewOptions.document}.
   */
  readonly window?: Window | null;
  /**
   * Optional trigger element that owns the menu.
   *
   * When supplied it is marked `aria-haspopup="menu"` with a toggled
   * `aria-expanded`, and focus is restored to it on every dismissal. When
   * absent (every current consumer, where the menu opens at a canvas pointer
   * event) the invoker is `document.activeElement` captured at open and no
   * haspopup/expanded attributes are emitted. Purely additive — omit it and
   * behaviour is unchanged.
   */
  readonly anchor?: HTMLElement | null;
}

/** A numeric pixel reading coerced to `0` when the DOM offers none. */
function pixels(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Monotonic id source for the per-view detail block (`aria-describedby`). */
let contextMenuDetailCounter = 0;

/** The next unique detail-block id for a view instance. */
function nextDetailId(): string {
  contextMenuDetailCounter += 1;
  return `tce-context-menu-detail-${contextMenuDetailCounter}`;
}

/**
 * The DOM overlay that paints a {@link ContextMenuViewContent} at the pointer.
 *
 * One instance is owned by the scene for its lifetime (created alongside the
 * tooltip, destroyed in scene teardown). It keeps a single hidden root node
 * and a single set of global listeners; {@link show} repaints the root's
 * children in place, and {@link destroy} removes the node and every listener
 * it registered.
 *
 * **Dismissal is the view's job; host state is never touched.** The view holds
 * no request, dispatches nothing itself and performs no rule evaluation — it
 * paints exactly the lines and actions it is handed, hands a choice back
 * through `onAction`, and closes itself on every path a menu must close on
 * (Escape, a left/right click outside, window blur, a hidden document, or an
 * explicit {@link dismiss}). It is constructed with injected `document`/
 * `window` (defaulting to `globalThis`) and degrades to a total no-op when no
 * document exists, so it is unit-testable headlessly, like the shared tooltip.
 */
export class ContextMenuView {
  private readonly onAction: ContextMenuActionHandler;
  private readonly onDismiss?: () => void;
  private readonly theme: ContextMenuTheme;
  private readonly entryClassName: string;
  private readonly doc: Document | null;
  private readonly win: Window | null;
  private readonly root: HTMLElement | null;
  private readonly detailNode: HTMLElement | null;
  private readonly actionsNode: HTMLElement | null;
  private readonly anchor: HTMLElement | null;
  private readonly detailId: string;
  private actionNodes: HTMLButtonElement[] = [];
  private open = false;
  private destroyed = false;
  /** The enabled entry that owns the single roving `tabindex="0"` (-1: none). */
  private rovingIndex = -1;
  /** Accumulated first-letter type-ahead prefix (no timer — see module notes). */
  private typeAheadBuffer = '';
  /** The element focus returns to on every dismissal; captured once on open. */
  private invoker: HTMLElement | null = null;

  private readonly handlePointerDown = (event: Event): void => {
    // Any button (left or right) that lands outside the overlay dismisses it.
    if (!this.open) return;
    const target = event.target as Node | null;
    if (this.root && target && this.root.contains(target)) return;
    this.dismiss();
  };

  private readonly handleKeyDown = (event: Event): void => {
    if (!this.open) return;
    const keyboardEvent = event as KeyboardEvent & {
      stopPropagation?: () => void;
      preventDefault?: () => void;
    };
    const key = keyboardEvent.key;
    switch (key) {
      case 'Escape':
      case 'Esc':
        // The open menu owns Escape: consume it so a global Escape toggle (the
        // engine's Settings panel defaults to Escape) cannot open on top of the
        // dismissal the player asked for. The view listens on `document`, ahead
        // of the engine's window-level keyboard manager, so stopping propagation
        // here keeps that manager from seeing this press.
        keyboardEvent.stopPropagation?.();
        keyboardEvent.preventDefault?.();
        this.dismiss();
        return;
      case 'ArrowDown':
        keyboardEvent.stopPropagation?.();
        keyboardEvent.preventDefault?.();
        this.typeAheadBuffer = '';
        this.moveFocus(1);
        return;
      case 'ArrowUp':
        keyboardEvent.stopPropagation?.();
        keyboardEvent.preventDefault?.();
        this.typeAheadBuffer = '';
        this.moveFocus(-1);
        return;
      case 'Home':
        keyboardEvent.stopPropagation?.();
        keyboardEvent.preventDefault?.();
        this.typeAheadBuffer = '';
        this.focusEdge(true);
        return;
      case 'End':
        keyboardEvent.stopPropagation?.();
        keyboardEvent.preventDefault?.();
        this.typeAheadBuffer = '';
        this.focusEdge(false);
        return;
      case 'Tab':
        // No focus trap: a context menu is not a modal dialog, so Tab leaves
        // the menu for the next document tab stop (browser default action).
        return;
      default:
        break;
    }
    // First-letter type-ahead over the remaining (enabled) labels. The open
    // menu consumes the movement keys, so the game beneath cannot also react.
    if (key.length === 1 && /[a-z0-9]/i.test(key)) {
      keyboardEvent.stopPropagation?.();
      keyboardEvent.preventDefault?.();
      this.handleTypeAhead(key.toLowerCase());
    }
  };

  private readonly handleWindowBlur = (): void => {
    this.dismiss();
  };

  private readonly handleVisibilityChange = (): void => {
    if (this.doc?.hidden) this.dismiss();
  };

  /**
   * Cancel the browser's native menu on the overlay's own DOM surface.
   *
   * The canvas-scoped {@link suppressCanvasContextMenu} guard only sees
   * `contextmenu` events whose hit-target is the canvas. But the browser
   * fires `contextmenu` AFTER `pointerdown`, and the menu is painted exactly
   * where the press landed — so the element now under the cursor is the
   * overlay itself (fixed, maximum z-index), and the native menu would open on
   * top of the game's. This handler preventDefaults it, on the root (a real
   * click on an entry bubbles here). Registered once in the constructor,
   * removed in {@link destroy} — the same lifecycle as the document/window
   * listeners.
   */
  private readonly handleRootContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  /**
   * Consume a mouse press/release that lands inside the open overlay.
   *
   * Phaser's `MouseManager` installs **window-level** `mousedown`/`mouseup`
   * handlers (`input.windowEvents` defaults to `true`) that process events whose
   * `target` is not the canvas, and skip them only when
   * `event.defaultPrevented` is already set. This menu is a body-level overlay
   * above the canvas, so an unconsumed press is hit-tested against the game
   * world at the pointer's coordinates and lands on whatever sits behind the
   * menu — selecting it, and (because that pass-through completes
   * synchronously) repainting the board, which dismisses the menu before the
   * entry's own `click` runs and silently loses the chosen action
   * (CG-0MXGTEAXF006334J, extracted from RISE-0MX4IYV2L0004ZHG).
   *
   * The listener sits on the root in the **bubble** phase, so it runs after the
   * entry's own handlers but before the event reaches `document`/`window`:
   * `preventDefault()` is what Phaser's window handlers check, and
   * `stopPropagation()` keeps the press out of every other window-level input
   * listener. The `click` the browser derives afterwards is left alone, so the
   * chosen entry still dispatches exactly once.
   *
   * Registered for the view's lifetime in the constructor and removed in
   * {@link destroy} — the same lifecycle as the root `contextmenu` guard.
   */
  private readonly handleRootPress = (event: Event): void => {
    if (!this.open) return;
    const target = event.target as Node | null;
    if (!this.root || !target || !this.root.contains(target)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  /**
   * Keep a touch press/release inside the open overlay away from `window`.
   *
   * Parity for the touch/pen long-press open route: `TouchManager` installs the
   * same window-level handlers as `MouseManager`. Only propagation is stopped —
   * **never** `preventDefault`, which would suppress the `click` the browser
   * derives from the tap and re-break entry selection on touch devices (the
   * tutorial-tooltip precedent, `docs/DEVELOPER.md` § *Tutorial tooltip input
   * routing*).
   */
  private readonly handleRootTouch = (event: Event): void => {
    if (!this.open) return;
    const target = event.target as Node | null;
    if (!this.root || !target || !this.root.contains(target)) return;
    event.stopPropagation();
  };

  constructor(options: ContextMenuViewOptions) {
    this.onAction = options.onAction;
    this.onDismiss = options.onDismiss;
    this.theme = { ...DEFAULT_CONTEXT_MENU_THEME, ...options.theme };
    this.entryClassName = options.classNames?.entry ?? '';
    this.anchor = options.anchor ?? null;
    this.detailId = nextDetailId();
    this.doc =
      options.document ??
      (globalThis as { document?: Document }).document ??
      null;
    this.win =
      options.window ?? (globalThis as { window?: Window }).window ?? null;

    // A host-supplied trigger advertises the popup it controls. Omitted for
    // canvas-opened menus, where there is no element to carry the attributes.
    if (this.anchor) {
      this.anchor.setAttribute('aria-haspopup', 'menu');
      this.anchor.setAttribute('aria-expanded', 'false');
    }

    if (!this.doc) {
      this.root = null;
      this.detailNode = null;
      this.actionsNode = null;
      return;
    }

    const root = this.doc.createElement('div');
    root.setAttribute('role', 'menu');
    root.setAttribute('aria-label', options.ariaLabel ?? 'Actions');
    // The menu root is programmatically focusable so an all-disabled menu can
    // still receive focus; it is not a tab stop (tabIndex -1).
    root.tabIndex = -1;
    const rootClass = [options.className, options.classNames?.root]
      .filter((c): c is string => Boolean(c))
      .join(' ');
    if (rootClass) root.className = rootClass;
    root.style.position = 'fixed';
    root.style.background = this.theme.background;
    root.style.color = this.theme.color;
    root.style.padding = this.theme.padding;
    root.style.borderRadius = this.theme.borderRadius;
    root.style.fontFamily = this.theme.fontFamily;
    root.style.fontSize = this.theme.fontSize;
    root.style.zIndex = this.theme.zIndex;
    root.style.maxWidth = this.theme.maxWidth;
    root.style.boxShadow = this.theme.boxShadow;
    root.style.display = 'none';

    const detailNode = this.doc.createElement('div');
    detailNode.id = this.detailId;
    detailNode.style.whiteSpace = 'pre-wrap';
    detailNode.style.marginBottom = this.theme.detailMarginBottom;

    const actionsNode = this.doc.createElement('div');
    actionsNode.style.display = 'flex';
    actionsNode.style.flexDirection = 'column';
    actionsNode.style.gap = this.theme.entryGap;

    root.appendChild(detailNode);
    root.appendChild(actionsNode);
    this.doc.body.appendChild(root);

    this.root = root;
    this.detailNode = detailNode;
    this.actionsNode = actionsNode;

    root.addEventListener('contextmenu', this.handleRootContextMenu);
    // Press/release on the overlay's own surface is consumed in the bubble
    // phase so Phaser's window-level mouse/touch handlers cannot hit-test it
    // through to the game world beneath (CG-0MXGTEAXF006334J).
    root.addEventListener('mousedown', this.handleRootPress);
    root.addEventListener('mouseup', this.handleRootPress);
    root.addEventListener('touchstart', this.handleRootTouch);
    root.addEventListener('touchend', this.handleRootTouch);
    root.addEventListener('touchcancel', this.handleRootTouch);
    this.doc.addEventListener('pointerdown', this.handlePointerDown, true);
    this.doc.addEventListener('keydown', this.handleKeyDown);
    this.doc.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.win?.addEventListener('blur', this.handleWindowBlur);
  }

  /** Whether the overlay is currently painted. */
  get isOpen(): boolean {
    return this.open;
  }

  /**
   * Paint `content` at the pointer and show it immediately.
   *
   * The overlay is measured and clamped into the viewport synchronously (no
   * animation, no timer), so it is fully visible on the next paint. Calling
   * `show` while open simply repaints the same node for the new content — the
   * right-click-on-another-target path. A total no-op on a destroyed view.
   *
   * @param content The menu model to paint.
   * @param screenX The pointer X in viewport (client) coordinates.
   * @param screenY The pointer Y in viewport (client) coordinates.
   */
  show(content: ContextMenuViewContent, screenX: number, screenY: number): void {
    if (this.destroyed || !this.root || !this.detailNode || !this.actionsNode) {
      return;
    }

    // Capture the invoker once, on the closed→open transition, before focus
    // moves into the menu. A repaint while open keeps the original invoker.
    const wasOpen = this.open;
    if (!wasOpen) {
      this.typeAheadBuffer = '';
      this.invoker =
        this.anchor ??
        ((this.doc?.activeElement as HTMLElement | null) ?? null);
    }

    this.paintDetail(content.detailLines);
    this.replaceActions(content.actions);

    // Display first: the clamp below measures the rendered size.
    this.root.style.display = 'block';

    const width = pixels(this.root.offsetWidth);
    const height = pixels(this.root.offsetHeight);
    const viewportWidth = pixels(this.win?.innerWidth);
    const viewportHeight = pixels(this.win?.innerHeight);

    let left = screenX;
    let top = screenY;
    if (viewportWidth > 0 && viewportHeight > 0) {
      const position = computeContextMenuPosition({
        screenX,
        screenY,
        menuWidth: width,
        menuHeight: height,
        viewportWidth,
        viewportHeight,
      });
      left = position.x;
      top = position.y;
    }

    this.root.style.left = `${Math.round(left)}px`;
    this.root.style.top = `${Math.round(top)}px`;
    this.open = true;
    this.setAnchorExpanded(true);
    // WAI-ARIA menu pattern: moving focus into the menu is the open
    // announcement, so no additional live region is needed.
    this.focusInitial();
  }

  /**
   * Hide the overlay without invoking the action callback.
   *
   * This is the single dismissal path for Escape, outside clicks, window
   * blur/hidden **and** the state events the DOM cannot observe — a board
   * repaint, the target card leaving play, or a presentation guard starting.
   * It never changes host state: the caller owns that transition. Idempotent,
   * and each actual dismissal invokes `onDismiss` exactly once (a no-op
   * call — or {@link destroy} — does not).
   */
  dismiss(): void {
    if (!this.open) return;
    this.open = false;
    this.typeAheadBuffer = '';
    if (this.root) this.root.style.display = 'none';
    this.setAnchorExpanded(false);
    // Every dismissal path (Escape, outside press, blur, hidden, choose, an
    // explicit dismiss) returns focus to what invoked the menu. `destroy()`
    // deliberately does not — teardown is not a close.
    this.restoreFocus();
    // One dismissal hook for every close path, so the caller can clear the
    // tooltip bookkeeping that `show()` superseded.
    this.onDismiss?.();
  }

  /**
   * Remove the overlay and every listener it registered.
   *
   * Called from the scene's teardown, so no node or handler survives a scene
   * switch, replay restart or shader/context rebuild. Idempotent, and **not**
   * a dismissal — `onDismiss` is not invoked (teardown is not a close).
   */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.open = false;
    this.invoker = null;
    this.typeAheadBuffer = '';
    this.setAnchorExpanded(false);

    if (this.doc) {
      this.doc.removeEventListener('pointerdown', this.handlePointerDown, true);
      this.doc.removeEventListener('keydown', this.handleKeyDown);
      this.doc.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.win?.removeEventListener('blur', this.handleWindowBlur);
    this.root?.removeEventListener('contextmenu', this.handleRootContextMenu);
    this.root?.removeEventListener('mousedown', this.handleRootPress);
    this.root?.removeEventListener('mouseup', this.handleRootPress);
    this.root?.removeEventListener('touchstart', this.handleRootTouch);
    this.root?.removeEventListener('touchend', this.handleRootTouch);
    this.root?.removeEventListener('touchcancel', this.handleRootTouch);

    for (const node of this.actionNodes) node.remove();
    this.actionNodes = [];

    if (this.root) this.root.remove();
  }

  /**
   * Paint the detail block — or none at all when its lines are empty.
   *
   * The block is kept above the actions block regardless of paint history, so
   * a repaint from empty never reorders the layout.
   */
  private paintDetail(lines: readonly string[]): void {
    if (!this.root || !this.detailNode) return;
    if (lines.length === 0) {
      this.detailNode.textContent = '';
      this.detailNode.remove();
      // Don't leave `aria-describedby` pointing at a node that is not in the
      // accessibility tree.
      this.root.removeAttribute('aria-describedby');
      return;
    }
    this.detailNode.textContent = lines.join('\n');
    if (this.detailNode.parentNode !== this.root) {
      this.root.insertBefore(
        this.detailNode,
        this.root.firstChild ?? null,
      );
    }
    // The detail block is a non-menuitem node inside `role="menu"`; associating
    // it by id is the minimal fix for announcing the pressed target's detail
    // (documented as a WAI-ARIA divergence in docs/DEVELOPER.md).
    this.root.setAttribute('aria-describedby', this.detailId);
  }

  /** Rebuild the action entry buttons, in model order. */
  private replaceActions(actions: readonly ContextMenuAction[]): void {
    if (!this.doc || !this.actionsNode) return;
    for (const node of this.actionNodes) node.remove();
    this.actionNodes = [];

    for (const action of actions) {
      const button = this.doc.createElement('button') as HTMLButtonElement;
      button.type = 'button';
      button.setAttribute('role', 'menuitem');
      button.textContent = action.label;
      const disabled = action.enabled === false;
      button.disabled = disabled;
      // `aria-disabled` announces the unavailable entry; the native `disabled`
      // property keeps activation inert. The roving tabindex skips it below.
      if (disabled) button.setAttribute('aria-disabled', 'true');
      if (this.entryClassName) button.className = this.entryClassName;
      button.style.fontFamily = this.theme.fontFamily;
      button.style.fontSize = this.theme.fontSize;
      button.style.color = this.theme.color;
      button.style.background = this.theme.entryBackground;
      button.style.border = this.theme.entryBorder;
      button.style.borderRadius = this.theme.entryBorderRadius;
      button.style.padding = this.theme.entryPadding;
      button.style.textAlign = 'left';
      button.style.cursor = 'pointer';

      // A mouse click chooses the action. Enter/Space are handled explicitly
      // (and default-prevented) so a focused entry is keyboard-operable
      // without the browser synthesising a second click.
      button.addEventListener('click', (event: Event) => {
        event.preventDefault();
        if (action.enabled === false) return;
        this.choose(action);
      });
      button.addEventListener('keydown', (event: Event) => {
        const key = (event as KeyboardEvent).key;
        if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return;
        event.preventDefault();
        if (action.enabled === false) return;
        this.choose(action);
      });

      this.actionsNode.appendChild(button);
      this.actionNodes.push(button);
    }

    // Exactly one enabled entry owns the roving tab stop; disabled entries and
    // every other enabled entry are `-1`.
    this.rovingIndex = this.firstEnabledIndex();
    this.applyRovingTabIndex();
  }

  // ── Keyboard/focus helpers ────────────────────────────────

  /** The enabled entry indices, in model order. */
  private enabledIndices(): number[] {
    const out: number[] = [];
    for (let i = 0; i < this.actionNodes.length; i++) {
      if (!this.actionNodes[i].disabled) out.push(i);
    }
    return out;
  }

  /** The first enabled entry index, or -1 when every entry is disabled. */
  private firstEnabledIndex(): number {
    for (let i = 0; i < this.actionNodes.length; i++) {
      if (!this.actionNodes[i].disabled) return i;
    }
    return -1;
  }

  /** Apply the single roving tab stop, skipping disabled entries. */
  private applyRovingTabIndex(): void {
    for (let i = 0; i < this.actionNodes.length; i++) {
      const node = this.actionNodes[i];
      node.tabIndex = !node.disabled && i === this.rovingIndex ? 0 : -1;
    }
  }

  /** Move focus (and the roving tab stop) to an enabled entry. */
  private focusIndex(index: number): void {
    const node = this.actionNodes[index];
    if (!node || node.disabled) return;
    this.rovingIndex = index;
    this.applyRovingTabIndex();
    this.focusNode(node);
  }

  /** Focus the first enabled entry, or the menu root when none is enabled. */
  private focusInitial(): void {
    const index = this.firstEnabledIndex();
    if (index === -1) {
      this.rovingIndex = -1;
      this.applyRovingTabIndex();
      this.focusNode(this.root);
      return;
    }
    this.focusIndex(index);
  }

  /** Focus the menu root itself (the all-disabled menu fallback). */
  private focusNode(node: HTMLElement | null): void {
    if (!node) return;
    const focus = (node as { focus?: () => void }).focus;
    if (typeof focus !== 'function') return;
    try {
      focus.call(node);
    } catch {
      // A detached or inert element cannot take focus; skipping is correct.
    }
  }

  /** Restore focus to the captured invoker, skipping a detached element. */
  private restoreFocus(): void {
    const invoker = this.invoker;
    this.invoker = null;
    if (!invoker) return;
    if ((invoker as { isConnected?: boolean }).isConnected === false) return;
    this.focusNode(invoker);
  }

  /** Set `aria-expanded` on the optional trigger, when one was supplied. */
  private setAnchorExpanded(expanded: boolean): void {
    this.anchor?.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  /** Move to the next/previous enabled entry, wrapping around both ends. */
  private moveFocus(delta: 1 | -1): void {
    const enabled = this.enabledIndices();
    if (enabled.length === 0) {
      this.focusNode(this.root);
      return;
    }
    const current = enabled.indexOf(this.rovingIndex);
    const next =
      current === -1
        ? delta === 1
          ? 0
          : enabled.length - 1
        : (current + delta + enabled.length) % enabled.length;
    this.focusIndex(enabled[next]);
  }

  /** Jump to the first/last enabled entry (Home/End). */
  private focusEdge(first: boolean): void {
    const enabled = this.enabledIndices();
    if (enabled.length === 0) {
      this.focusNode(this.root);
      return;
    }
    this.focusIndex(first ? enabled[0] : enabled[enabled.length - 1]);
  }

  /**
   * First-letter type-ahead with no clock.
   *
   * The buffer accumulates across consecutive letter keys; when it matches no
   * remaining label prefix it restarts from the newly typed key. Pressing the
   * same letter twice therefore cycles to the next label starting with it, and
   * `d`,`i` reaches "Discard". Deterministic and timer-free.
   */
  private handleTypeAhead(char: string): void {
    const enabled = this.enabledIndices();
    if (enabled.length === 0) return;
    let buffer = this.typeAheadBuffer + char;
    let index = this.findByPrefix(buffer, enabled);
    if (index === -1) {
      buffer = char;
      index = this.findByPrefix(buffer, enabled);
    }
    this.typeAheadBuffer = buffer;
    if (index !== -1) this.focusIndex(index);
  }

  /**
   * The next enabled entry (after the roving one, wrapping) whose label starts
   * with `prefix`, or -1 when none does.
   */
  private findByPrefix(prefix: string, enabled: readonly number[]): number {
    const count = enabled.length;
    if (count === 0) return -1;
    const current = enabled.indexOf(this.rovingIndex);
    const start = current === -1 ? -1 : current;
    for (let step = 1; step <= count; step++) {
      const pos = (start + step + count) % count;
      const index = enabled[pos];
      const label = (this.actionNodes[index]?.textContent ?? '').toLowerCase();
      if (label.startsWith(prefix)) return index;
    }
    return -1;
  }

  /**
   * Hand the chosen action to the caller, then close the menu.
   *
   * The action callback runs **before** the dismissal hook on purpose: the
   * callback dispatches against the request that produced this menu (and may
   * itself repaint, which dismisses the menu). Dismissing afterwards is
   * idempotent and covers a refused action that repainted nothing.
   */
  private choose(action: ContextMenuAction): void {
    this.onAction(action.id, action);
    this.dismiss();
  }
}

/**
 * Register the scoped native-context-menu suppression for the game canvas.
 *
 * The browser's `contextmenu` default action is cancelled **on the canvas
 * element only** — the listener is never installed on the document or the
 * window, so right-clicking anywhere else on the page keeps the browser's own
 * menu. Cancelling during the canvas element's phase is enough to stop the
 * native menu: the default action is decided by the cancelable flag, not by
 * where the bubble ends.
 *
 * @param canvas The game canvas, or `null`/`undefined` in a headless host.
 * @returns An idempotent disposer that removes exactly this listener — call it
 *   on scene teardown so no handler survives a scene switch.
 */
export function suppressCanvasContextMenu(
  canvas: EventTarget | null | undefined,
): () => void {
  const target = canvas as {
    addEventListener?: (type: string, handler: (event: Event) => void) => void;
    removeEventListener?: (type: string, handler: (event: Event) => void) => void;
  } | null | undefined;
  if (!target || typeof target.addEventListener !== 'function') return () => {};

  const handler = (event: Event): void => {
    event.preventDefault();
  };
  target.addEventListener('contextmenu', handler);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    target.removeEventListener?.('contextmenu', handler);
  };
}

/**
 * Keep the native context menu cancelled for the rest of an already-consumed
 * contact.
 *
 * {@link createLongPressGesture} owns native-menu suppression only while the
 * press is **armed**, and restores it the moment the hold opens. A platform that
 * fires its synthetic `contextmenu` *after* the hold threshold (Android Chrome
 * does) would therefore paint the browser menu on top of ours. The controller
 * takes over cancellation for the remainder of that consumed contact and drops
 * its listeners on the first `pointerup`/`pointercancel`/`pointerleave` (or on
 * teardown), so a later, genuine right-click is untouched.
 *
 * The cancellation is the engine's whole defence against a double open: the
 * browser never paints its own menu for a contact the engine already handled,
 * so one contact yields exactly one menu (the engine's).
 *
 * @param target The gesture target (the game canvas in production).
 * @returns An idempotent disposer that removes exactly these listeners.
 */
function suppressContextMenuUntilRelease(target: EventTarget): () => void {
  if (!target || typeof target.addEventListener !== 'function') {
    return () => {};
  }

  const onContextMenu = (event: Event): void => {
    const cancel = (event as { preventDefault?: unknown }).preventDefault;
    if (typeof cancel === 'function') cancel.call(event);
  };
  const onRelease = (): void => release();

  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    target.removeEventListener('contextmenu', onContextMenu);
    target.removeEventListener('pointerup', onRelease);
    target.removeEventListener('pointercancel', onRelease);
    target.removeEventListener('pointerleave', onRelease);
  };

  target.addEventListener('contextmenu', onContextMenu);
  target.addEventListener('pointerup', onRelease);
  target.addEventListener('pointercancel', onRelease);
  target.addEventListener('pointerleave', onRelease);
  return release;
}

/**
 * Resolve a long-press point to the menu it should open.
 *
 * The engine hands the host the **press point** and nothing else: the host
 * decides which entity (if any) that point means and composes its detail lines
 * and ordered actions, exactly as it does for a right-click. Returning `null`
 * means "that press point means nothing": no menu opens, no tooltip is
 * dismissed and no request is retained.
 *
 * @param screenX Press-point X in screen (viewport) coordinates.
 * @param screenY Press-point Y in screen (viewport) coordinates.
 */
export type ContextMenuLongPressResolver<TTarget = undefined> = (
  screenX: number,
  screenY: number,
) => ContextMenuRequest<TTarget> | null;

/**
 * Timing options for {@link ContextMenuSceneController.attachLongPress}.
 *
 * Both values are optional and normalised by the gesture (a non-finite or
 * non-positive value falls back to the documented default), so an empty object
 * keeps the current 500 ms hold and 10 px slop.
 */
export interface ContextMenuLongPressOptions {
  /**
   * Hold duration in ms before the press opens the menu.
   * Default `DEFAULT_LONG_PRESS_HOLD_MS` (500 ms).
   */
  readonly holdMs?: number;
  /**
   * Movement tolerance in px that keeps an open press armed.
   * Default `DEFAULT_LONG_PRESS_SLOP_PX` (10 px).
   */
  readonly slopPx?: number;
}

/** Construction options for {@link ContextMenuSceneController}. */
export interface ContextMenuSceneControllerOptions {
  /**
   * Dismiss the host's shared tooltip and clear its pending bookkeeping.
   *
   * The engine never imports a game tooltip: the scene supplies the callback
   * (e.g. a renderer's `dismissCardTooltip`) so opening the menu supersedes
   * the hover overlay, and closing it leaves no pending dwell behind. Called
   * first and synchronously on {@link ContextMenuSceneController.show} and
   * again on every subsequent dismissal.
   */
  readonly dismissTooltip: () => void;
  /**
   * Forward a chosen action descriptor to the host's dispatch seam.
   *
   * The engine performs no command resolution — it hands over the descriptor
   * it was handed, and the host recovers its own dispatch data (its typed
   * kind, an index) by keying off the `id` it supplied on
   * {@link ContextMenuAction}. Never invoked by a dismissal.
   */
  readonly onAction: (action: ContextMenuAction) => void;
  /** Injectable document for headless unit tests (see {@link ContextMenuView}). */
  readonly document?: Document | null;
  /** Injectable window for headless unit tests (see {@link ContextMenuView}). */
  readonly window?: Window | null;
  /**
   * Optional DOM trigger for the menu (`aria-haspopup`/`aria-expanded` and the
   * focus-restoration target). Forwarded to the view; omit it for a
   * canvas-opened menu.
   */
  readonly anchor?: HTMLElement | null;
}

/**
 * The scene-lifecycle owner of the right-click menu.
 *
 * This is the seam between the DOM view and a game scene: it creates the view,
 * installs the canvas-scoped native-menu suppression, remembers the
 * **event-time** menu request so a chosen action targets what was actually
 * pressed, and tears everything down on scene shutdown. Keeping it
 * renderer-free (it only touches the DOM and two injected callbacks) makes the
 * whole lifecycle unit-testable without a Phaser scene.
 *
 * The {@link dismiss} method is also the **repaint** seam: the renderer calls
 * it from `refreshAll`, so a board repaint always closes an open menu. Every
 * dismissal — controller or view (Escape, outside click, blur, hidden) —
 * drops the retained request, so a stale action can never dispatch after the
 * menu is gone.
 *
 * The **touch/pen long-press path is opt-in and off by default**: a host that
 * never calls {@link attachLongPress} keeps the existing right-click/pen-only
 * behaviour and installs no additional listeners. Calling it hands the engine a
 * resolver for the press point; the engine still owns gesture timing,
 * cancellation, suppression, placement and teardown, while the host keeps
 * target resolution.
 *
 * `TTarget` is the host's identity for the pressed entity, carried through
 * from {@link ContextMenuRequest}; it defaults to absent.
 */
export class ContextMenuSceneController<TTarget = undefined> {
  /** The DOM overlay this controller owns. */
  readonly view: ContextMenuView;
  private readonly dismissTooltip: () => void;
  private readonly onAction: (action: ContextMenuAction) => void;
  /** The request the open menu was built from — cleared on every close. */
  private request: ContextMenuRequest<TTarget> | null = null;
  private releaseCanvas: (() => void) | null = null;
  /** Teardown for the opt-in long-press gesture (null when not opted in). */
  private releaseLongPress: (() => void) | null = null;
  /**
   * Native-menu cancellation for the rest of a contact the long press consumed,
   * so a platform `contextmenu` fired *after* the hold cannot open a second,
   * native menu (null between contacts).
   */
  private releaseConsumedContact: (() => void) | null = null;

  constructor(options: ContextMenuSceneControllerOptions) {
    this.dismissTooltip = options.dismissTooltip;
    this.onAction = options.onAction;
    this.view = new ContextMenuView({
      onAction: (_actionId, action) => this.choose(action),
      onDismiss: () => this.handleDismissed(),
      document: options.document,
      window: options.window,
      anchor: options.anchor,
    });
  }

  /** Whether the menu is currently painted. */
  get isOpen(): boolean {
    return this.view.isOpen;
  }

  /**
   * Suppress the native context menu on the game canvas.
   *
   * Re-attaching releases the previous listener first, so a repeated call can
   * never stack handlers; a headless host without a canvas is a no-op.
   */
  attach(canvas: EventTarget | null | undefined): void {
    this.releaseCanvas?.();
    this.releaseCanvas = suppressCanvasContextMenu(canvas);
  }

  /**
   * Opt in to opening the menu from a touch/pen long-press.
   *
   * The engine observes `target` (the game canvas in production) through
   * {@link createLongPressGesture} and, when a primary touch/pen press is held
   * still for `holdMs` (default 500 ms, within a `slopPx` radius, default
   * 10 px), it calls `resolveRequest(pressX, pressY)`. A non-null result is
   * passed verbatim to {@link show}, so the event-time request bookkeeping,
   * dismissal paths and action routing are reused with no second code path. A
   * `null` result means "that press point means nothing": no menu opens and no
   * tooltip is dismissed.
   *
   * **At most one open per contact.** The gesture fires once and stays consumed
   * until the pointer is released, and the controller keeps cancelling the
   * native `contextmenu` for the rest of that contact — so a platform that also
   * fires a synthetic `contextmenu` during or after the hold cannot paint a
   * second (browser) menu. The host's right-click/pen opening keeps its own
   * existing pointer path; this opt-in adds a second input route to the same
   * `show()`, not a second menu.
   *
   * **Default off.** A controller that never calls this method installs no
   * gesture listeners at all; `attach(canvas)` is unchanged. Re-attaching
   * releases the previous gesture (and any contact cancellation) first, so
   * repeated calls never stack listeners. A headless host without a target is a
   * no-op. {@link destroy} tears the gesture down (timer, listeners and the
   * suppression window) before the view.
   */
  attachLongPress(
    target: EventTarget | null | undefined,
    resolveRequest: ContextMenuLongPressResolver<TTarget>,
    options: ContextMenuLongPressOptions = {},
  ): void {
    this.detachLongPress();
    if (!target || typeof target.addEventListener !== 'function') return;

    const gesture = createLongPressGesture({
      target,
      holdMs: options.holdMs,
      slopPx: options.slopPx,
      onLongPress: (payload) => {
        // The contact is consumed from here until the pointer is released: keep
        // cancelling the platform's synthetic `contextmenu` so it cannot open a
        // second, native menu over ours (an outright `null` resolution included
        // — the press still means "no browser menu").
        this.releaseConsumedContact?.();
        this.releaseConsumedContact = suppressContextMenuUntilRelease(target);

        const request = resolveRequest(payload.screenX, payload.screenY);
        if (!request) return;
        // Reuse the one open path verbatim: dismissal-first, request retained,
        // view painted. There is no second bookkeeping code path.
        this.show(request);
      },
    });

    this.releaseLongPress = () => gesture.destroy();
  }

  /**
   * Release the opt-in gesture and any contact cancellation it left open.
   * Idempotent; the controller stays usable with `attach`/`show`.
   */
  private detachLongPress(): void {
    this.releaseLongPress?.();
    this.releaseLongPress = null;
    this.releaseConsumedContact?.();
    this.releaseConsumedContact = null;
  }

  /**
   * Open (or repaint) the menu for an event-time request.
   *
   * The tooltip is dismissed **first and synchronously**, so the menu opens
   * immediately and supersedes any visible tooltip for the pressed target
   * rather than waiting out the hover dwell. The request is retained for the
   * menu's lifetime so a chosen action targets the pressed entity.
   */
  show(request: ContextMenuRequest<TTarget>): void {
    this.dismissTooltip();
    this.request = request;
    this.view.show(request.content, request.screenX, request.screenY);
  }

  /**
   * Close the menu without an action (repaint, stale target, Escape, outside
   * click, blur/hidden).
   *
   * The request is dropped with the menu, so a stale action can never dispatch
   * afterwards. Idempotent.
   */
  dismiss(): void {
    this.request = null;
    this.view.dismiss();
  }

  /**
   * Forward a chosen descriptor against the event-time request and close.
   *
   * Public so the unit spec can exercise the routing directly; production
   * callers reach it through the view's action callback. A descriptor that
   * arrives with no open request is a no-op — the menu's request was already
   * cleared by a dismissal.
   */
  choose(action: ContextMenuAction): void {
    if (!this.request) return;
    // Close before forwarding: the menu must never outlive the choice (the
    // host's dispatch may itself repaint, which dismisses again — idempotently).
    this.dismiss();
    this.onAction(action);
  }

  /**
   * Remove the canvas listener, the opt-in long-press gesture and the overlay
   * (scene shutdown).
   *
   * The gesture goes first, so its timer, listeners and suppression window are
   * torn down before the view; then the canvas suppression and the overlay.
   * Leaves no node, listener, pending timer or retained request behind.
   * Idempotent, and not a dismissal — the tooltip hook is not invoked.
   */
  destroy(): void {
    this.detachLongPress();
    this.request = null;
    this.releaseCanvas?.();
    this.releaseCanvas = null;
    this.view.destroy();
  }

  /** Every view dismissal clears the request and the superseded tooltip. */
  private handleDismissed(): void {
    this.request = null;
    this.dismissTooltip();
  }
}

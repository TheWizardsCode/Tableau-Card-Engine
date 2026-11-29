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
 * This first slice establishes the module's contract types and its pure
 * positioning, so the markup view and the scene-lifecycle controller can be
 * added on top without redefining either.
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

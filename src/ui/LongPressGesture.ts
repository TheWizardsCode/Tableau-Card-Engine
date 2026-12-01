/**
 * LongPressGesture — touch/pen long-press recognition with injected seams.
 *
 * Turns a primary touch or pen press held still for {@link
 * DEFAULT_LONG_PRESS_HOLD_MS} into exactly one `onLongPress` callback, and
 * cancels cleanly on movement beyond {@link DEFAULT_LONG_PRESS_SLOP_PX},
 * release, `pointercancel`/`pointerleave` and a window/document `scroll`.
 *
 * ## Ownership boundary
 *
 * The module owns **recognition only**: it observes pointer events on an
 * injected `target` (the game canvas in production) and reports the press
 * point. It never calls `preventDefault`, installs native-menu/callout
 * suppression, opens a menu or interprets the gesture — those belong to the
 * consuming controller (the shared `ContextMenuSceneController` wiring and the
 * native-menu suppression are separate slices of CG-0MX3TFCUA003TPAA).
 *
 * ## Injected seams
 *
 * `target`, `onLongPress`, `holdMs`/`slopPx`, `document`/`window` (scroll
 * cancellation) and the timer functions are all injected so the module is a
 * total no-op without a DOM and is driven deterministically by fake timers in
 * a plain Node spec. A mouse pointer never arms: only a primary touch/pen
 * press can start an open.
 *
 * ## Node-safety
 *
 * The module imports nothing — no Phaser, no `./ContextMenu`, no `./Tooltip`,
 * no `@ui` barrel — so Node/unit tests import this deep path directly (it is
 * listed in `src/ui/node-safe-modules.ts`).
 *
 * @module ui/LongPressGesture
 */

/** Default hold duration (ms) before a still touch/pen press opens. */
export const DEFAULT_LONG_PRESS_HOLD_MS = 500;

/** Default movement tolerance (px) that keeps an open press armed. */
export const DEFAULT_LONG_PRESS_SLOP_PX = 10;

/** Payload reported by {@link LongPressGestureOptions.onLongPress}. */
export interface LongPressGesturePayload {
  /** Press-point X in screen coordinates (stable under a still finger). */
  readonly screenX: number;
  /** Press-point Y in screen coordinates. */
  readonly screenY: number;
  /** The pointer family that opened the press. */
  readonly pointerType: 'touch' | 'pen';
  /** The originating `pointerdown` event. */
  readonly originalEvent: Event;
}

/** Options for {@link createLongPressGesture}. */
export interface LongPressGestureOptions {
  /** The event target to observe (the game canvas in production). */
  readonly target: EventTarget;
  /** Called at most once per open press, when the hold threshold elapses. */
  readonly onLongPress: (payload: LongPressGesturePayload) => void;
  /** Hold duration in ms. Default {@link DEFAULT_LONG_PRESS_HOLD_MS}. */
  readonly holdMs?: number;
  /** Movement tolerance in px. Default {@link DEFAULT_LONG_PRESS_SLOP_PX}. */
  readonly slopPx?: number;
  /**
   * Scroll-cancellation source, defaulting to `globalThis.document`.
   * Pass `null` to skip it (the gesture still arms and fires).
   */
  readonly document?: EventTarget | null;
  /**
   * Scroll-cancellation source, defaulting to `globalThis.window`.
   * Pass `null` to skip it (the gesture still arms and fires).
   */
  readonly window?: EventTarget | null;
  /** Timer seam so fake timers drive the spec; defaults to `setTimeout`. */
  readonly setTimeout?: typeof setTimeout;
  /** Timer seam matching {@link LongPressGestureOptions.setTimeout}. */
  readonly clearTimeout?: typeof clearTimeout;
}

/** A live long-press recogniser. */
export interface LongPressGesture {
  /** `true` while a press is pending (armed), `false` once fired/cancelled. */
  isArmed(): boolean;
  /** Cancel the pending open (no callback); safe to call when idle. */
  cancel(): void;
  /** Cancel, remove every listener and stay inert. Idempotent. */
  destroy(): void;
}

/** Minimal structural shape of the pointer-event fields this module reads. */
interface PointerLikeEvent {
  readonly pointerType?: string;
  readonly isPrimary?: boolean;
  readonly button?: number;
  readonly screenX?: number;
  readonly screenY?: number;
}

/** One listener registration, kept so `destroy()` removes exactly what it added. */
interface ListenerRegistration {
  readonly target: EventTarget;
  readonly type: string;
  readonly handler: EventListener;
  readonly capture: boolean;
}

/**
 * Normalise a hold duration: a non-finite or non-positive value falls back to
 * the documented default rather than throwing (the `normalizeTooltipDelay`
 * precedent).
 */
function normalizeHold(holdMs: number | undefined): number {
  if (typeof holdMs !== 'number' || !Number.isFinite(holdMs) || holdMs <= 0) {
    return DEFAULT_LONG_PRESS_HOLD_MS;
  }
  return holdMs;
}

/** Normalise a slop radius the same way as {@link normalizeHold}. */
function normalizeSlop(slopPx: number | undefined): number {
  if (typeof slopPx !== 'number' || !Number.isFinite(slopPx) || slopPx <= 0) {
    return DEFAULT_LONG_PRESS_SLOP_PX;
  }
  return slopPx;
}

/** Read a finite coordinate, defaulting to `0` for a malformed event. */
function coordinate(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Decide whether a `pointerdown` may arm the gesture: only a primary touch or
 * pen press with the primary button. A mouse pointer never arms.
 */
function isLongPressPress(event: PointerLikeEvent): boolean {
  if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return false;
  if (event.isPrimary === false) return false;
  return (event.button ?? 0) === 0;
}

/**
 * Create a long-press recogniser observing {@link
 * LongPressGestureOptions.target}.
 */
export function createLongPressGesture(
  options: LongPressGestureOptions,
): LongPressGesture {
  const holdMs = normalizeHold(options.holdMs);
  const slopPx = normalizeSlop(options.slopPx);
  const schedule: typeof setTimeout = options.setTimeout ?? globalThis.setTimeout;
  const unschedule: typeof clearTimeout =
    options.clearTimeout ?? globalThis.clearTimeout;

  const registrations: ListenerRegistration[] = [];
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let armed = false;
  let destroyed = false;
  let pressX = 0;
  let pressY = 0;
  let pressPointerType: 'touch' | 'pen' = 'touch';
  let pressEvent: Event | null = null;

  function addListener(
    target: EventTarget | null | undefined,
    type: string,
    handler: EventListener,
    capture = false,
  ): void {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler, capture);
    registrations.push({ target, type, handler, capture });
  }

  function clearPending(): void {
    if (pendingTimer !== null) {
      unschedule(pendingTimer);
      pendingTimer = null;
    }
    armed = false;
  }

  function fire(): void {
    pendingTimer = null;
    const originalEvent = pressEvent;
    if (!armed || destroyed || originalEvent === null) return;
    // Disarm before the callback so a re-entrant press can never produce a
    // second callback for this open (`fires once`).
    armed = false;
    options.onLongPress({
      screenX: pressX,
      screenY: pressY,
      pointerType: pressPointerType,
      originalEvent,
    });
  }

  function onPointerDown(event: Event): void {
    if (destroyed) return;
    const pointer = event as unknown as PointerLikeEvent;
    if (!isLongPressPress(pointer)) return;

    // A new press supersedes any still-pending open.
    clearPending();

    pressX = coordinate(pointer.screenX);
    pressY = coordinate(pointer.screenY);
    pressPointerType = pointer.pointerType === 'pen' ? 'pen' : 'touch';
    pressEvent = event;
    armed = true;
    pendingTimer = schedule(fire, holdMs);
  }

  function onPointerMove(event: Event): void {
    if (destroyed || !armed) return;
    const pointer = event as unknown as PointerLikeEvent;
    const dx = coordinate(pointer.screenX) - pressX;
    const dy = coordinate(pointer.screenY) - pressY;
    if (dx * dx + dy * dy > slopPx * slopPx) clearPending();
  }

  function onPointerEnd(): void {
    clearPending();
  }

  function onScroll(): void {
    clearPending();
  }

  addListener(options.target, 'pointerdown', onPointerDown);
  addListener(options.target, 'pointermove', onPointerMove);
  addListener(options.target, 'pointerup', onPointerEnd);
  addListener(options.target, 'pointercancel', onPointerEnd);
  addListener(options.target, 'pointerleave', onPointerEnd);

  // `scroll` does not bubble, so the document listener uses capture to see
  // element scrolls; the window listener sees document/window scrolls.
  const documentSource =
    options.document === undefined
      ? ((globalThis as { document?: EventTarget }).document ?? null)
      : options.document;
  const windowSource =
    options.window === undefined
      ? ((globalThis as { window?: EventTarget }).window ?? null)
      : options.window;

  if (documentSource && documentSource !== windowSource) {
    addListener(documentSource, 'scroll', onScroll, true);
  }
  addListener(windowSource, 'scroll', onScroll, true);

  return {
    isArmed(): boolean {
      return armed;
    },
    cancel(): void {
      clearPending();
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      clearPending();
      pressEvent = null;
      for (const registration of registrations.splice(0)) {
        registration.target.removeEventListener(
          registration.type,
          registration.handler,
          registration.capture,
        );
      }
    },
  };
}

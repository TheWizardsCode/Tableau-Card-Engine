/**
 * LongPressGesture — touch/pen long-press recognition with injected seams.
 *
 * Turns a primary touch or pen press held still for {@link
 * DEFAULT_LONG_PRESS_HOLD_MS} into exactly one `onLongPress` callback, and
 * cancels cleanly on movement beyond {@link DEFAULT_LONG_PRESS_SLOP_PX},
 * release, `pointercancel`/`pointerleave`, a window/document `scroll`, a window
 * `blur` or a hidden document. A further contact (multi-touch) while a press is
 * in progress is ignored, and the gesture is re-armable once that contact ends.
 *
 * ## Ownership boundary
 *
 * The module owns **recognition and its own suppression window**: it observes
 * pointer events on an injected `target` (the game canvas in production),
 * reports the press point, and while a press is armed it suppresses the native
 * browser context menu on that target and the platform touch callout (see
 * {@link LONG_PRESS_SUPPRESSION_STYLES}). It never opens a menu or interprets
 * the gesture — that belongs to the consuming controller (the shared
 * `ContextMenuSceneController` opt-in is a separate slice of
 * CG-0MX3TFCUA003TPAA). It never calls `preventDefault` on `pointerdown`, so a
 * host's own press/drag handling is untouched.
 *
 * Every listener and style mutation is owned by one teardown path, so each exit
 * path (cancel, open, `destroy()`) restores exactly the previous state and
 * `destroy()` stays idempotent and leak-free.
 *
 * ## Injected seams
 *
 * `target`, `onLongPress`, `holdMs`/`slopPx`, `document`/`window` (scroll,
 * blur and hidden-document cancellation) and the timer functions are all
 * injected so the module is a total no-op without a DOM and is driven
 * deterministically by fake timers in a plain Node spec. A mouse pointer never
 * arms: only a primary touch/pen press can start an open.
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

/**
 * Inline-style properties suppressed for the armed window, applied only when
 * the target exposes an inline style (`HTMLElement`-like; never assumed).
 *
 * - `touch-action: none` — the browser must not start a pan/zoom gesture from
 *   the finger that is holding still.
 * - `-webkit-touch-callout: none` — iOS/WebKit must not raise its own callout
 *   (share/copy sheet) on the held element.
 */
export const LONG_PRESS_SUPPRESSION_STYLES = [
  'touch-action',
  '-webkit-touch-callout',
] as const;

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
   * Scroll- and hidden-document-cancellation source, defaulting to
   * `globalThis.document`. Pass `null` to skip it (the gesture still arms and
   * fires). A `visibilityState` of `'hidden'` cancels the pending open.
   */
  readonly document?: EventTarget | null;
  /**
   * Scroll- and blur-cancellation source, defaulting to `globalThis.window`.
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

/** Minimal structural shape of an inline `style` (`HTMLElement.style`-like). */
interface StyleLike {
  getPropertyValue(property: string): string;
  setProperty(property: string, value: string): void;
  removeProperty?(property: string): string;
}

/** A captured inline-style value, restored verbatim on every exit path. */
interface StyleSnapshot {
  readonly style: StyleLike;
  readonly previous: readonly { readonly property: string; readonly value: string }[];
}

/** Read a target's inline style, or `null` when it exposes none usable. */
function resolveStyle(target: EventTarget): StyleLike | null {
  const candidate = (target as { style?: unknown }).style;
  if (!candidate || typeof candidate !== 'object') return null;
  const style = candidate as Partial<StyleLike>;
  if (typeof style.getPropertyValue !== 'function') return null;
  if (typeof style.setProperty !== 'function') return null;
  return candidate as StyleLike;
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
  let suppressionListeners: ListenerRegistration[] = [];
  let suppressionStyles: StyleSnapshot | null = null;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let armed = false;
  let contactActive = false;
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
  ): ListenerRegistration | null {
    if (!target || typeof target.addEventListener !== 'function') return null;
    target.addEventListener(type, handler, capture);
    const registration: ListenerRegistration = { target, type, handler, capture };
    registrations.push(registration);
    return registration;
  }

  function removeListener(registration: ListenerRegistration): void {
    const index = registrations.indexOf(registration);
    if (index >= 0) registrations.splice(index, 1);
    registration.target.removeEventListener(
      registration.type,
      registration.handler,
      registration.capture,
    );
  }

  function clearPending(): void {
    if (pendingTimer !== null) {
      unschedule(pendingTimer);
      pendingTimer = null;
    }
    armed = false;
  }

  /**
   * Cancel the native menu on the target and apply the suppression styles.
   * Installed on arm only, so nothing is suppressed before a press begins.
   */
  function armSuppression(): void {
    if (suppressionStyles !== null || suppressionListeners.length > 0) return;

    const registration = addListener(options.target, 'contextmenu', onContextMenu);
    if (registration) suppressionListeners.push(registration);

    const style = resolveStyle(options.target);
    if (style) {
      const previous: { property: string; value: string }[] = [];
      for (const property of LONG_PRESS_SUPPRESSION_STYLES) {
        previous.push({ property, value: style.getPropertyValue(property) });
        style.setProperty(property, 'none');
      }
      suppressionStyles = { style, previous };
    }
  }

  /** Restore exactly the previous listener/style state (idempotent). */
  function releaseSuppression(): void {
    for (const registration of suppressionListeners.splice(0)) {
      removeListener(registration);
    }

    const snapshot = suppressionStyles;
    suppressionStyles = null;
    if (!snapshot) return;

    for (const { property, value } of snapshot.previous) {
      if (value === '' && typeof snapshot.style.removeProperty === 'function') {
        snapshot.style.removeProperty(property);
      } else {
        snapshot.style.setProperty(property, value);
      }
    }
  }

  /**
   * End the current contact: clear the timer, restore the suppression state and
   * allow a fresh press to arm again (`pointerup`/`pointercancel`/cancel paths).
   */
  function endContact(): void {
    contactActive = false;
    clearPending();
    releaseSuppression();
  }

  function fire(): void {
    pendingTimer = null;
    const originalEvent = pressEvent;
    if (!armed || destroyed || originalEvent === null) return;
    // Disarm before the callback so a re-entrant press can never produce a
    // second callback for this open (`fires once`). The contact itself stays
    // active until the pointer is released, so a second contact is ignored.
    armed = false;
    releaseSuppression();
    options.onLongPress({
      screenX: pressX,
      screenY: pressY,
      pointerType: pressPointerType,
      originalEvent,
    });
  }

  function onPointerDown(event: Event): void {
    if (destroyed) return;
    // A further contact during an in-progress press (multi-touch) is ignored:
    // it neither re-arms nor re-points the pending open.
    if (contactActive) return;
    const pointer = event as unknown as PointerLikeEvent;
    if (!isLongPressPress(pointer)) return;

    contactActive = true;
    pressX = coordinate(pointer.screenX);
    pressY = coordinate(pointer.screenY);
    pressPointerType = pointer.pointerType === 'pen' ? 'pen' : 'touch';
    pressEvent = event;
    armed = true;
    armSuppression();
    pendingTimer = schedule(fire, holdMs);
  }

  function onPointerMove(event: Event): void {
    if (destroyed || !armed) return;
    const pointer = event as unknown as PointerLikeEvent;
    const dx = coordinate(pointer.screenX) - pressX;
    const dy = coordinate(pointer.screenY) - pressY;
    if (dx * dx + dy * dy > slopPx * slopPx) {
      // The drag itself keeps the contact active until it is released, but the
      // open (and its suppression window) is over.
      clearPending();
      releaseSuppression();
    }
  }

  function onPointerEnd(): void {
    endContact();
  }

  function onScroll(): void {
    endContact();
  }

  function onBlur(): void {
    endContact();
  }

  function onVisibilityChange(): void {
    const source = documentSource as { visibilityState?: string } | null;
    if (source && source.visibilityState === 'hidden') endContact();
  }

  function onContextMenu(event: Event): void {
    if (destroyed || !armed) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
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
  addListener(windowSource, 'blur', onBlur);
  addListener(documentSource, 'visibilitychange', onVisibilityChange);

  return {
    isArmed(): boolean {
      return armed;
    },
    cancel(): void {
      endContact();
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      endContact();
      pressEvent = null;
      for (const registration of registrations.splice(0)) {
        removeListener(registration);
      }
    },
  };
}

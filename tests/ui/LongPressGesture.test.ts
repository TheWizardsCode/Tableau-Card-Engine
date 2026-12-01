/**
 * Headless spec for the touch/pen long-press recogniser.
 *
 * Slice 1 (CG-0MX3V6A9C0064D45) covers arm/fire/cancel; slice 2
 * (CG-0MX3V6G8N007IER1) adds native-menu suppression, callout-style
 * suppression with exact restoration, blur/hidden-document cancellation and
 * multi-touch rejection.
 *
 * No Phaser and no real DOM: a minimal fake `EventTarget` stands in for the
 * canvas/document/window and `vi.useFakeTimers()` drives the hold, following
 * the injected-DOM precedent in `tests/ui/ContextMenu.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLongPressGesture,
  DEFAULT_LONG_PRESS_HOLD_MS,
  DEFAULT_LONG_PRESS_SLOP_PX,
  LONG_PRESS_SUPPRESSION_STYLES,
  type LongPressGestureOptions,
  type LongPressGesturePayload,
} from '../../src/ui/LongPressGesture';

interface StoredListener {
  readonly handler: EventListener;
  readonly capture: boolean;
}

/** A minimal fake inline `style` that records every mutation. */
function createFakeStyle(initial: Record<string, string> = {}) {
  const values = new Map<string, string>(Object.entries(initial));
  return {
    getPropertyValue: vi.fn((property: string) => values.get(property) ?? ''),
    setProperty: vi.fn((property: string, value: string) => {
      values.set(property, value);
    }),
    removeProperty: vi.fn((property: string) => {
      const previous = values.get(property) ?? '';
      values.delete(property);
      return previous;
    }),
    /** Current readable value (what a host would observe after the gesture). */
    read(property: string): string {
      return values.get(property) ?? '';
    },
  };
}

type FakeStyle = ReturnType<typeof createFakeStyle>;

/** A minimal fake `EventTarget` that records and can tear down its listeners. */
function createFakeTarget(style?: FakeStyle) {
  const listeners = new Map<string, StoredListener[]>();
  const target = {
    style,
    addEventListener(
      type: string,
      handler: EventListener,
      options?: boolean | AddEventListenerOptions,
    ): void {
      const capture =
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      const registered = listeners.get(type) ?? [];
      registered.push({ handler, capture });
      listeners.set(type, registered);
    },
    removeEventListener(
      type: string,
      handler: EventListener,
      options?: boolean | EventListenerOptions,
    ): void {
      const capture =
        typeof options === 'boolean' ? options : Boolean(options?.capture);
      const remaining = (listeners.get(type) ?? []).filter(
        (listener) => listener.handler !== handler || listener.capture !== capture,
      );
      // Drop the key entirely when its last listener goes, so
      // `listenerTypes()` reports what is actually registered.
      if (remaining.length === 0) listeners.delete(type);
      else listeners.set(type, remaining);
    },
    /** Dispatch `type` to every registered handler (no bubbling needed). */
    emit(type: string, event: unknown): void {
      for (const { handler } of [...(listeners.get(type) ?? [])]) {
        handler(event as Event);
      }
    },
    /** Total listeners registered, across every event type. */
    listenerCount(): number {
      let total = 0;
      for (const registered of listeners.values()) total += registered.length;
      return total;
    },
    listenerTypes(): string[] {
      return [...listeners.keys()].sort();
    },
  };
  return target;
}

type FakeTarget = ReturnType<typeof createFakeTarget>;

/** A `PointerEvent`-shaped object; real browser events are not available. */
function pointerEvent(
  type: string,
  overrides: Record<string, unknown> = {},
): Event & { preventDefault: ReturnType<typeof vi.fn> } {
  return {
    type,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    screenX: 120,
    screenY: 240,
    preventDefault: vi.fn(),
    ...overrides,
  } as unknown as Event & { preventDefault: ReturnType<typeof vi.fn> };
}

interface Harness {
  readonly target: FakeTarget;
  readonly documentTarget: FakeTarget;
  readonly windowTarget: FakeTarget;
  readonly onLongPress: ReturnType<typeof vi.fn<(p: LongPressGesturePayload) => void>>;
  readonly gesture: ReturnType<typeof createLongPressGesture>;
}

function setup(
  overrides: Partial<LongPressGestureOptions> = {},
  harnessOptions: { style?: FakeStyle } = {},
): Harness {
  const target = createFakeTarget(harnessOptions.style);
  const documentTarget = createFakeTarget();
  const windowTarget = createFakeTarget();
  const onLongPress = vi.fn<(p: LongPressGesturePayload) => void>();
  const gesture = createLongPressGesture({
    target: target as unknown as EventTarget,
    onLongPress,
    document: documentTarget as unknown as EventTarget,
    window: windowTarget as unknown as EventTarget,
    ...overrides,
  });
  return { target, documentTarget, windowTarget, onLongPress, gesture };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('documented defaults', () => {
  it('ships a 500 ms hold and a 10 px slop radius', () => {
    expect(DEFAULT_LONG_PRESS_HOLD_MS).toBe(500);
    expect(DEFAULT_LONG_PRESS_SLOP_PX).toBe(10);
  });
});

describe('open path', () => {
  it('fires exactly once at the hold threshold, with the pressed point', () => {
    const { target, onLongPress } = setup();
    const down = pointerEvent('pointerdown', { screenX: 321, screenY: 654 });

    target.emit('pointerdown', down);
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS - 1);
    expect(onLongPress).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress).toHaveBeenCalledWith({
      screenX: 321,
      screenY: 654,
      pointerType: 'touch',
      originalEvent: down,
    });

    // The same press can never fire twice, however long the timer runs on.
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 10);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('reports a pen press as `pen`', () => {
    const { target, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown', { pointerType: 'pen' }));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress.mock.calls[0][0].pointerType).toBe('pen');
  });

  it('is armed from pointerdown until it fires', () => {
    const { target, gesture } = setup();
    expect(gesture.isArmed()).toBe(false);

    target.emit('pointerdown', pointerEvent('pointerdown'));
    expect(gesture.isArmed()).toBe(true);

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(gesture.isArmed()).toBe(false);
  });

  it('never calls preventDefault on pointerdown', () => {
    const { target, onLongPress } = setup();
    const down = pointerEvent('pointerdown');
    target.emit('pointerdown', down);

    expect(down.preventDefault).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(down.preventDefault).not.toHaveBeenCalled();
  });
});

describe('cancellation', () => {
  it('cancels when movement exceeds the slop radius', () => {
    const { target, onLongPress, gesture } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 100, screenY: 100 }));
    target.emit('pointermove', pointerEvent('pointermove', { screenX: 111, screenY: 100 }));

    expect(gesture.isArmed()).toBe(false);
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('keeps an open press alive for movement inside the slop radius', () => {
    const { target, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 100, screenY: 100 }));
    // Exactly at the radius (strictly-greater cancellation) and inside it.
    target.emit('pointermove', pointerEvent('pointermove', { screenX: 110, screenY: 100 }));
    target.emit('pointermove', pointerEvent('pointermove', { screenX: 104, screenY: 103 }));

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('cancels on release before the threshold', () => {
    const { target, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS - 1);
    target.emit('pointerup', pointerEvent('pointerup'));

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('cancels on pointercancel', () => {
    const { target, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    target.emit('pointercancel', pointerEvent('pointercancel'));

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('cancels on pointerleave', () => {
    const { target, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    target.emit('pointerleave', pointerEvent('pointerleave'));

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('cancels on a document scroll', () => {
    const { target, documentTarget, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    documentTarget.emit('scroll', { type: 'scroll' });

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('cancels on a window scroll', () => {
    const { target, windowTarget, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    windowTarget.emit('scroll', { type: 'scroll' });

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('cancels on a hidden document but not when it becomes visible', () => {
    const { target, documentTarget, onLongPress, gesture } = setup();
    (documentTarget as unknown as { visibilityState?: string }).visibilityState = 'visible';
    target.emit('pointerdown', pointerEvent('pointerdown'));

    documentTarget.emit('visibilitychange', { type: 'visibilitychange' });
    expect(gesture.isArmed()).toBe(true);

    (documentTarget as unknown as { visibilityState?: string }).visibilityState = 'hidden';
    documentTarget.emit('visibilitychange', { type: 'visibilitychange' });
    expect(gesture.isArmed()).toBe(false);

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('cancels on a window blur', () => {
    const { target, windowTarget, onLongPress, gesture } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    windowTarget.emit('blur', { type: 'blur' });

    expect(gesture.isArmed()).toBe(false);
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('is re-armable after a cancellation', () => {
    const { target, documentTarget, onLongPress } = setup();
    (documentTarget as unknown as { visibilityState?: string }).visibilityState = 'hidden';
    target.emit('pointerdown', pointerEvent('pointerdown'));
    documentTarget.emit('visibilitychange', { type: 'visibilitychange' });

    (documentTarget as unknown as { visibilityState?: string }).visibilityState = 'visible';
    target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 30, screenY: 60 }));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress.mock.calls[0][0]).toMatchObject({ screenX: 30, screenY: 60 });
  });

  it('cancels on an explicit cancel() without firing', () => {
    const { target, onLongPress, gesture } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    gesture.cancel();

    expect(gesture.isArmed()).toBe(false);
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it('ignores a second contact during the hold (neither re-arms nor doubles the open)', () => {
    const { target, onLongPress, gesture } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 10, screenY: 10 }));
    vi.advanceTimersByTime(250);

    // A second finger lands mid-hold: it must not re-point or re-time the open.
    target.emit(
      'pointerdown',
      pointerEvent('pointerdown', { isPrimary: false, screenX: 300, screenY: 300 }),
    );
    expect(gesture.isArmed()).toBe(true);

    vi.advanceTimersByTime(249);
    expect(onLongPress).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(onLongPress.mock.calls[0][0]).toMatchObject({ screenX: 10, screenY: 10 });

    // Long after the open, the ignored contact still cannot produce a second one.
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 4);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('is re-armable after release, opening once more at the new point', () => {
    const { target, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 10, screenY: 10 }));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);

    // A contact that opened keeps further contacts ignored until it is released.
    target.emit(
      'pointerdown',
      pointerEvent('pointerdown', { isPrimary: false, screenX: 40, screenY: 50 }),
    );
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).toHaveBeenCalledTimes(1);

    target.emit('pointerup', pointerEvent('pointerup'));
    target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 40, screenY: 50 }));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);

    expect(onLongPress).toHaveBeenCalledTimes(2);
    expect(onLongPress.mock.calls[1][0]).toMatchObject({ screenX: 40, screenY: 50 });
  });
});

describe('arming gate', () => {
  it.each([
    ['a mouse pointer', { pointerType: 'mouse' }],
    ['a secondary button', { button: 2 }],
    ['a non-primary contact', { isPrimary: false }],
    ['an unknown pointer family', { pointerType: undefined }],
  ])('never arms on %s', (_label, overrides) => {
    const { target, onLongPress, gesture } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown', overrides));

    expect(gesture.isArmed()).toBe(false);
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });
});

describe('configurable timing', () => {
  it('honours a per-call holdMs', () => {
    const { target, onLongPress } = setup({ holdMs: 120 });
    target.emit('pointerdown', pointerEvent('pointerdown'));
    vi.advanceTimersByTime(119);
    expect(onLongPress).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('honours a per-call slopPx', () => {
    const { target, onLongPress } = setup({ slopPx: 25 });
    target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 0, screenY: 0 }));
    target.emit('pointermove', pointerEvent('pointermove', { screenX: 20, screenY: 0 }));

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])(
    'normalises an invalid holdMs (%s) to the documented default',
    (holdMs) => {
      const { target, onLongPress } = setup({ holdMs });
      target.emit('pointerdown', pointerEvent('pointerdown'));
      vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS - 1);
      expect(onLongPress).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onLongPress).toHaveBeenCalledTimes(1);
    },
  );

  it.each([0, -5, Number.NaN, Number.NEGATIVE_INFINITY])(
    'normalises an invalid slopPx (%s) to the documented default',
    (slopPx) => {
      const { target, onLongPress } = setup({ slopPx });
      target.emit('pointerdown', pointerEvent('pointerdown', { screenX: 0, screenY: 0 }));
      // 11 px would cancel with the default 10 px radius — proving the
      // invalid value fell back to the documented default rather than 0.
      target.emit('pointermove', pointerEvent('pointermove', { screenX: 11, screenY: 0 }));

      vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
      expect(onLongPress).not.toHaveBeenCalled();
    },
  );
});

describe('injected seams', () => {
  it('runs without document/window (no scroll cancellation, still fires)', () => {
    const { target, onLongPress } = setup({ document: null, window: null });
    expect(() => target.emit('pointerdown', pointerEvent('pointerdown'))).not.toThrow();
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('drives the pending timer through the injected timer functions', () => {
    const fakeSetTimeout = vi.fn(
      (handler: () => void, ms: number): ReturnType<typeof setTimeout> =>
        setTimeout(handler, ms),
    );
    const fakeClearTimeout = vi.fn((handle: ReturnType<typeof setTimeout>) =>
      clearTimeout(handle),
    );
    const { target } = setup({
      setTimeout: fakeSetTimeout as unknown as typeof setTimeout,
      clearTimeout: fakeClearTimeout as unknown as typeof clearTimeout,
    });

    target.emit('pointerdown', pointerEvent('pointerdown'));
    expect(fakeSetTimeout).toHaveBeenCalledTimes(1);
    expect(fakeSetTimeout.mock.calls[0][1]).toBe(DEFAULT_LONG_PRESS_HOLD_MS);
    target.emit('pointerup', pointerEvent('pointerup'));
    expect(fakeClearTimeout).toHaveBeenCalledTimes(1);
  });
});

describe('native context menu suppression', () => {
  it('prevents the native menu on the target while the press is armed', () => {
    const { target } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));

    const nativeMenu = pointerEvent('contextmenu');
    target.emit('contextmenu', nativeMenu);
    expect(nativeMenu.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('installs no target listener and prevents nothing before arming', () => {
    const { target } = setup();
    expect(target.listenerTypes()).not.toContain('contextmenu');

    const nativeMenu = pointerEvent('contextmenu');
    target.emit('contextmenu', nativeMenu);
    expect(nativeMenu.preventDefault).not.toHaveBeenCalled();
  });

  it.each([
    ['an explicit cancel', (h: Harness) => h.gesture.cancel()],
    ['release before the threshold', (h: Harness) => h.target.emit('pointerup', { type: 'pointerup' })],
    [
      'movement beyond the slop radius',
      (h: Harness) =>
        h.target.emit(
          'pointermove',
          pointerEvent('pointermove', { screenX: 120, screenY: 400 }),
        ),
    ],
    ['a window blur', (h: Harness) => h.windowTarget.emit('blur', { type: 'blur' })],
    ['a scroll', (h: Harness) => h.windowTarget.emit('scroll', { type: 'scroll' })],
  ])('removes the suppression after %s', (_label, cancelPress) => {
    const harness = setup();
    harness.target.emit('pointerdown', pointerEvent('pointerdown'));
    cancelPress(harness);

    expect(harness.target.listenerTypes()).not.toContain('contextmenu');
    const nativeMenu = pointerEvent('contextmenu');
    harness.target.emit('contextmenu', nativeMenu);
    expect(nativeMenu.preventDefault).not.toHaveBeenCalled();
  });

  it('removes the suppression once the press opens', () => {
    const { target, onLongPress } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);

    expect(target.listenerTypes()).not.toContain('contextmenu');
    const nativeMenu = pointerEvent('contextmenu');
    target.emit('contextmenu', nativeMenu);
    expect(nativeMenu.preventDefault).not.toHaveBeenCalled();
  });

  it('removes the suppression on destroy()', () => {
    const { target, gesture } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    gesture.destroy();

    const nativeMenu = pointerEvent('contextmenu');
    target.emit('contextmenu', nativeMenu);
    expect(nativeMenu.preventDefault).not.toHaveBeenCalled();
  });
});

describe('callout/touch-action style suppression', () => {
  it('ships the documented suppression properties', () => {
    expect(LONG_PRESS_SUPPRESSION_STYLES).toEqual([
      'touch-action',
      '-webkit-touch-callout',
    ]);
  });

  it('applies both styles on arm and restores each previous value on cancel', () => {
    const style = createFakeStyle({
      'touch-action': 'pan-y',
      '-webkit-touch-callout': 'default',
    });
    const { target, gesture } = setup({}, { style });

    target.emit('pointerdown', pointerEvent('pointerdown'));
    expect(style.read('touch-action')).toBe('none');
    expect(style.read('-webkit-touch-callout')).toBe('none');

    gesture.cancel();
    expect(style.read('touch-action')).toBe('pan-y');
    expect(style.read('-webkit-touch-callout')).toBe('default');
  });

  it('restores the styles once the press opens', () => {
    const style = createFakeStyle({ 'touch-action': 'manipulation' });
    const { target, onLongPress } = setup({}, { style });

    target.emit('pointerdown', pointerEvent('pointerdown'));
    expect(style.read('touch-action')).toBe('none');

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    expect(style.read('touch-action')).toBe('manipulation');
  });

  it('restores the styles on destroy() while armed', () => {
    const style = createFakeStyle({ 'touch-action': 'auto' });
    const { target, gesture } = setup({}, { style });

    target.emit('pointerdown', pointerEvent('pointerdown'));
    gesture.destroy();
    expect(style.read('touch-action')).toBe('auto');
    expect(style.read('-webkit-touch-callout')).toBe('');
  });

  it('removes previously-unset properties rather than leaving an empty value', () => {
    const style = createFakeStyle();
    const { target, gesture } = setup({}, { style });

    target.emit('pointerdown', pointerEvent('pointerdown'));
    gesture.cancel();

    expect(style.removeProperty).toHaveBeenCalledWith('touch-action');
    expect(style.removeProperty).toHaveBeenCalledWith('-webkit-touch-callout');
    expect(style.read('touch-action')).toBe('');
    expect(style.read('-webkit-touch-callout')).toBe('');
  });

  it('works when the target exposes no style at all (no throw, still fires)', () => {
    const { target, onLongPress } = setup();
    expect(() => target.emit('pointerdown', pointerEvent('pointerdown'))).not.toThrow();
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
  });

  it('works when the target style lacks the property methods (no throw)', () => {
    const target = setup().target;
    (target as unknown as { style?: unknown }).style = { color: 'red' };

    expect(() => target.emit('pointerdown', pointerEvent('pointerdown'))).not.toThrow();
    expect(() => target.emit('pointerup', { type: 'pointerup' })).not.toThrow();
  });
});

describe('destroy', () => {
  it('clears the pending timer so nothing fires afterwards', () => {
    const { target, onLongPress, gesture } = setup();
    target.emit('pointerdown', pointerEvent('pointerdown'));
    gesture.destroy();

    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
    expect(gesture.isArmed()).toBe(false);
  });

  it('removes every listener it added (target, document and window)', () => {
    const { target, documentTarget, windowTarget, gesture } = setup();
    expect(target.listenerTypes()).toEqual([
      'pointercancel',
      'pointerdown',
      'pointerleave',
      'pointermove',
      'pointerup',
    ]);
    expect(documentTarget.listenerTypes()).toEqual(['scroll', 'visibilitychange']);
    expect(windowTarget.listenerTypes()).toEqual(['blur', 'scroll']);

    target.emit('pointerdown', pointerEvent('pointerdown'));
    expect(target.listenerTypes()).toContain('contextmenu');

    gesture.destroy();

    expect(target.listenerCount()).toBe(0);
    expect(documentTarget.listenerCount()).toBe(0);
    expect(windowTarget.listenerCount()).toBe(0);
  });

  it('is idempotent and leaves the gesture inert', () => {
    const { target, onLongPress, gesture } = setup();
    gesture.destroy();
    expect(() => gesture.destroy()).not.toThrow();

    target.emit('pointerdown', pointerEvent('pointerdown'));
    expect(gesture.isArmed()).toBe(false);
    vi.advanceTimersByTime(DEFAULT_LONG_PRESS_HOLD_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
    expect(target.listenerCount()).toBe(0);
  });
});

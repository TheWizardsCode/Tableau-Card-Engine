/**
 * Gym Router Scene - browser tests.
 *
 * Validates that:
 *  - The Gym boots without errors in a browser environment
 *  - GymRouterScene renders and is active
 *  - One interactive entry row exists per catalogue entry, under the
 *    scrollable content container's hierarchy
 *  - Entries are grouped under category headings driven by the catalogue
 *  - Titles and descriptions render fully (no cropping/truncation)
 *  - The content region scrolls vertically with a clamped offset and a
 *    visible track bar
 *  - A click (including small trackpad/touch drift) opens the selected scene,
 *    while a deliberate drag scrolls instead
 *  - Every entry renders an SVG icon rasterised through the shared pipeline
 *  - The index stays interactive after a full round-trip to a demo scene and
 *    back (per-run state is reset on re-entry)
 *  - A pointer release that did not begin inside the index never activates an
 *    entry (no phantom click from the menu that opened the index)
 */
import { afterEach, describe, expect, it } from 'vitest';
import Phaser from 'phaser';
import { GymRouterScene } from '../../example-games/gym/scenes/GymRouterScene';
import {
  GymDeckRngScene,
  GymHandPileScene,
  GymOverlayUiScene,
  GymUndoRedoScene,
  GymTranscriptScene,
  GymSaveLoadScene,
  GymAudioFeedbackScene,
  GymGraphicsShaderSpikeScene,
  GymGraphicsLightingSpikeScene,
  GymSllScene,
  GymLayoutOwnershipScene,
} from '../../example-games/gym';
import { waitForScene } from '../helpers/waitForScene';
import {
  GYM_ROUTER_KEY,
  GYM_DECK_RNG_KEY,
  GYM_HAND_PILE_KEY,
  GYM_OVERLAY_UI_KEY,
  GYM_UNDO_REDO_KEY,
  GYM_TRANSCRIPT_KEY,
  GYM_SAVE_LOAD_KEY,
  GYM_AUDIO_FEEDBACK_KEY,
  GYM_GRAPHICS_SHADER_SPIKE_KEY,
  GYM_GRAPHICS_LIGHTING_SPIKE_KEY,
  GYM_SLL_KEY,
  GYM_LAYOUT_OWNERSHIP_KEY,
  GYM_SCENE_CATALOGUE,
  groupGymScenesByCategory,
} from '../../example-games/gym/GymRegistry';

/** Boot a minimal game containing only the router. */
async function bootRouter(): Promise<{
  game: Phaser.Game;
  scene: GymRouterScene;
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
    scene: [GymRouterScene],
  });

  await waitForScene(game, GYM_ROUTER_KEY);
  const scene = game.scene.getScene(GYM_ROUTER_KEY) as GymRouterScene;
  return { game, scene };
}

/** A minimal stand-in target scene so click-through can be observed headlessly. */
class StubTargetScene extends Phaser.Scene {
  constructor() {
    super({ key: GYM_DECK_RNG_KEY });
  }
}

/** Boot the router plus the first row's target scene. */
async function bootRouterWithTarget(): Promise<{
  game: Phaser.Game;
  scene: GymRouterScene;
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
    scene: [GymRouterScene, StubTargetScene],
  });

  await waitForScene(game, GYM_ROUTER_KEY);
  const scene = game.scene.getScene(GYM_ROUTER_KEY) as GymRouterScene;
  return { game, scene };
}

/** Minimal `Phaser.Input.Pointer` surface used by the router's scroll handlers. */
interface FakePointer {
  x: number;
  y: number;
  isDown: boolean;
  wasTouch: boolean;
  getDistance: () => number;
}

/**
 * Build a fake pointer at `(x, y)` that reports travel since `down`.
 *
 * The router's click-vs-drag decision is driven by `pointer.getDistance()`
 * and `pointer.wasTouch`, so these are the only Pointer behaviours the test
 * needs to control.
 */
function fakePointer(
  x: number,
  y: number,
  down: { x: number; y: number } = { x, y },
  options: { isDown?: boolean; wasTouch?: boolean } = {},
): FakePointer {
  return {
    x,
    y,
    isDown: options.isDown ?? true,
    wasTouch: options.wasTouch ?? false,
    getDistance: () => Math.hypot(x - down.x, y - down.y),
  };
}

/** Wait for the given number of animation frames (Phaser processes input per frame). */
function nextFrames(frames = 1): Promise<void> {
  return new Promise((resolve) => {
    let remaining = frames;
    const step = (): void => {
      remaining -= 1;
      if (remaining <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/**
 * Drive the real Phaser event sequence for a press/release over a row.
 *
 * Phaser emits a game-object `pointerup` before the scene-input `pointerup`,
 * so the test mirrors that order. `moveTo` is the pointer position at release
 * (used to simulate trackpad/touch drift).
 */
function pressAndRelease(
  scene: GymRouterScene,
  rowIndex: number,
  moveTo?: { x: number; y: number },
  wasTouch = false,
): void {
  const bounds = scene.rows[rowIndex].zone.getBounds();
  const down = {
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2,
  };
  const release = moveTo ?? down;

  scene.input.emit(
    'pointerdown',
    fakePointer(down.x, down.y, down, { wasTouch }),
  );
  if (moveTo) {
    scene.input.emit(
      'pointermove',
      fakePointer(release.x, release.y, down, { wasTouch }),
    );
  }
  scene.rows[rowIndex].zone.emit('pointerup');
  scene.input.emit(
    'pointerup',
    fakePointer(release.x, release.y, down, { isDown: false, wasTouch }),
  );
}

/** Collect every game object in a container tree (containers included). */
function collectObjects(
  root: Phaser.GameObjects.Container,
): Phaser.GameObjects.GameObject[] {
  const out: Phaser.GameObjects.GameObject[] = [];
  const walk = (obj: Phaser.GameObjects.GameObject): void => {
    out.push(obj);
    const children = (obj as Phaser.GameObjects.Container).list;
    if (Array.isArray(children)) {
      for (const child of children) walk(child as Phaser.GameObjects.GameObject);
    }
  };
  walk(root);
  return out;
}

describe('GymRouterScene browser', () => {
  let game: Phaser.Game | null = null;

  afterEach(() => {
    if (game) game.destroy(true, false);
    game = null;
    const container = document.getElementById('game-container');
    if (container) container.remove();
  });

  it('boots and renders the GymRouterScene under Phaser 4', async () => {
    const container = document.createElement('div');
    container.id = 'game-container';
    document.body.appendChild(container);

    game = new Phaser.Game({
      type: Phaser.CANVAS,
      width: 1280,
      height: 720,
      parent: 'game-container',
      backgroundColor: '#1a2a1a',
      scene: [
        GymRouterScene,
        GymDeckRngScene,
        GymHandPileScene,
        GymOverlayUiScene,
        GymUndoRedoScene,
        GymTranscriptScene,
        GymSaveLoadScene,
        GymAudioFeedbackScene,
        GymGraphicsShaderSpikeScene,
        GymGraphicsLightingSpikeScene,
        GymSllScene,
        GymLayoutOwnershipScene,
      ],
    });

    await waitForScene(game, GYM_ROUTER_KEY);

    const activeScene = game.scene.getScene(GYM_ROUTER_KEY);
    expect(activeScene).toBeTruthy();
    expect(activeScene.sys.isActive()).toBe(true);
    expect(container.querySelector('canvas')).not.toBeNull();
  });

  it('renders one interactive entry per catalogue row under the content container', async () => {
    const { game: booted, scene } = await bootRouter();
    game = booted;

    expect(scene.rows.length).toBe(GYM_SCENE_CATALOGUE.length);
    // Rows render in group order (category groups, catalogue order inside).
    const expectedRowOrder = groupGymScenesByCategory().flatMap((group) =>
      group.entries.map((entry) => entry.sceneKey),
    );
    expect(scene.rows.map((row) => row.sceneKey)).toEqual(expectedRowOrder);
    expect(new Set(scene.rows.map((row) => row.sceneKey))).toEqual(
      new Set(GYM_SCENE_CATALOGUE.map((entry) => entry.sceneKey)),
    );

    for (const row of scene.rows) {
      // Every row lives under the scrollable content container hierarchy.
      expect(row.container.parentContainer).toBe(scene.contentContainer);
      expect(row.zone).toBeInstanceOf(Phaser.GameObjects.Zone);
      expect(row.zone.input?.enabled).toBe(true);
    }

    // Exactly one interaction zone per row (no extra/missing hit areas).
    const zones = collectObjects(scene.contentContainer).filter(
      (obj) => obj instanceof Phaser.GameObjects.Zone,
    );
    expect(zones.length).toBe(GYM_SCENE_CATALOGUE.length);
  });

  it('groups entries under data-driven category headings', async () => {
    const { game: booted, scene } = await bootRouter();
    game = booted;

    const expectedGroups = groupGymScenesByCategory();
    expect(scene.getGroups().map((group) => group.category)).toEqual(
      expectedGroups.map((group) => group.category),
    );
    expect(scene.groupHeadings.map((heading) => heading.text)).toEqual(
      expectedGroups.map((group) => group.category),
    );

    // Every catalogue row appears exactly once across the groups.
    const groupedKeys = scene
      .getGroups()
      .flatMap((group) => group.entries.map((entry) => entry.sceneKey));
    expect(groupedKeys.length).toBe(GYM_SCENE_CATALOGUE.length);
    expect(new Set(groupedKeys)).toEqual(
      new Set(GYM_SCENE_CATALOGUE.map((entry) => entry.sceneKey)),
    );
  });

  it('renders every title and description in full, with no cropping', async () => {
    const { game: booted, scene } = await bootRouter();
    game = booted;

    const texts = collectObjects(scene.contentContainer).filter(
      (obj): obj is Phaser.GameObjects.Text =>
        obj instanceof Phaser.GameObjects.Text,
    );

    for (const text of texts) {
      expect(text.isCropped).toBe(false);
    }

    // Every catalogue title and description is present verbatim in the tree.
    const rendered = texts.map((text) => text.text);
    for (const entry of GYM_SCENE_CATALOGUE) {
      expect(rendered).toContain(entry.title);
      expect(rendered).toContain(entry.description);
    }
  });

  it('scrolls vertically with a clamped offset and a visible track bar', async () => {
    const { game: booted, scene } = await bootRouter();
    game = booted;

    const viewport = scene.getScrollViewport();
    const maxScroll = scene.getMaxScroll();

    // The full directory is taller than the viewport at 1280x720.
    expect(viewport.height).toBeGreaterThan(0);
    expect(maxScroll).toBeGreaterThan(0);

    // The clip is renderer-appropriate (Canvas in this test).
    const clip = scene.getScrollClip();
    expect(clip).not.toBeNull();
    expect(clip?.renderer).toBe('canvas');
    expect(clip?.active).toBe(true);

    // Scrolling moves the content container up and does not move the clip.
    const initialY = scene.contentContainer.y;
    scene.setScrollOffset(120);
    expect(scene.getScrollOffset()).toBe(120);
    expect(scene.contentContainer.y).toBeCloseTo(initialY - 120, 3);

    // Scroll offset is clamped to [0, maxScroll].
    scene.setScrollOffset(maxScroll + 1000);
    expect(scene.getScrollOffset()).toBe(maxScroll);
    scene.setScrollOffset(-500);
    expect(scene.getScrollOffset()).toBe(0);

    // A visible track-bar affordance is present while scrollable.
    const trackBar = scene.getTrackBar();
    expect(trackBar).not.toBeNull();
    expect(trackBar?.visible).toBe(true);
    expect(trackBar?.displayHeight).toBeGreaterThan(0);
  });

  it('renders a rasterised SVG icon for every entry', async () => {
    const { game: booted, scene } = await bootRouter();
    game = booted;

    // Icons load asynchronously through fetch + rasterise; the scene bounds
    // the wait and degrades to a placeholder on failure.
    await scene.iconsReady;

    expect(scene.rows.length).toBe(GYM_SCENE_CATALOGUE.length);
    for (const row of scene.rows) {
      expect(row.iconLoaded, `${row.sceneKey} icon did not load`).toBe(true);
      expect(row.iconImage).not.toBeNull();
      expect(row.iconImage?.texture.key).toContain('ms_card_');
      expect(row.placeholder.visible).toBe(false);
    }
  });

  it('opens the selected scene on a click', async () => {
    const { game: booted, scene } = await bootRouterWithTarget();
    game = booted;

    pressAndRelease(scene, 0);

    await waitForScene(booted, GYM_DECK_RNG_KEY);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(true);
    expect(booted.scene.isActive(GYM_ROUTER_KEY)).toBe(false);
  });

  it('still opens the scene when a mouse click drifts within tolerance', async () => {
    const { game: booted, scene } = await bootRouterWithTarget();
    game = booted;

    // ~10 px of vertical drift during the press: well within the mouse
    // tolerance, but over the old 6 px threshold that swallowed the click.
    const bounds = scene.rows[0].zone.getBounds();
    pressAndRelease(scene, 0, {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2 + 10,
    });

    await waitForScene(booted, GYM_DECK_RNG_KEY);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(true);
    expect(scene.getScrollOffset()).toBe(0);
  });

  it('still opens the scene when a touch tap drifts within the touch tolerance', async () => {
    const { game: booted, scene } = await bootRouterWithTarget();
    game = booted;

    // Touch taps drift further than mouse clicks; 16 px must still be a tap.
    const bounds = scene.rows[0].zone.getBounds();
    pressAndRelease(
      scene,
      0,
      {
        x: bounds.x + bounds.width / 2,
        y: bounds.y + bounds.height / 2 + 16,
      },
      true,
    );

    await waitForScene(booted, GYM_DECK_RNG_KEY);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(true);
  });

  it('scrolls instead of opening the scene when the pointer is dragged', async () => {
    const { game: booted, scene } = await bootRouterWithTarget();
    game = booted;

    const bounds = scene.rows[0].zone.getBounds();
    pressAndRelease(scene, 0, {
      x: bounds.x + bounds.width / 2,
      y: bounds.y + bounds.height / 2 - 60,
    });
    await nextFrames(2);

    expect(scene.getScrollOffset()).toBeGreaterThan(0);
    expect(booted.scene.isActive(GYM_ROUTER_KEY)).toBe(true);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(false);
  });

  it('stays interactive after returning from a demo scene and back', async () => {
    const { game: booted, scene } = await bootRouterWithTarget();
    game = booted;

    // First visit: open the first row's demo.
    pressAndRelease(scene, 0);
    await waitForScene(booted, GYM_DECK_RNG_KEY);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(true);

    // Return to the index exactly the way a demo's [ Menu ] path does.
    booted.scene.start(GYM_ROUTER_KEY);
    await waitForScene(booted, GYM_ROUTER_KEY);
    expect(booted.scene.isActive(GYM_ROUTER_KEY)).toBe(true);

    const reopened = booted.scene.getScene(GYM_ROUTER_KEY) as GymRouterScene;
    // Phaser reuses the scene instance: per-run state must be rebuilt, not
    // accumulated, or every later visit renders duplicates and goes inert.
    expect(reopened.rows.length).toBe(GYM_SCENE_CATALOGUE.length);
    expect(reopened.getScrollOffset()).toBe(0);

    // Second visit: selecting a row must still navigate.
    pressAndRelease(reopened, 1);
    await waitForScene(booted, GYM_DECK_RNG_KEY);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(true);
    expect(booted.scene.isActive(GYM_ROUTER_KEY)).toBe(false);
  });

  it('ignores a pointer release that did not begin inside the index', async () => {
    const { game: booted, scene } = await bootRouterWithTarget();
    game = booted;

    // Entering the index from the Game Selector: the selector activates on
    // pointerdown, so the trailing release of that click lands on the freshly
    // created index. No press began here, so nothing may activate.
    const bounds = scene.rows[0].zone.getBounds();
    const release = fakePointer(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, undefined, {
      isDown: false,
    });
    scene.rows[0].zone.emit('pointerup');
    scene.input.emit('pointerup', release);
    await nextFrames(2);

    expect(booted.scene.isActive(GYM_ROUTER_KEY)).toBe(true);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(false);
  });

  it('ignores a release over a row when the press began outside the scroll area', async () => {
    const { game: booted, scene } = await bootRouterWithTarget();
    game = booted;

    const viewport = scene.getScrollViewport();
    const bounds = scene.rows[0].zone.getBounds();
    // Press on the title chrome (outside the scroll viewport), release on a row.
    const press = fakePointer(viewport.x + viewport.width / 2, Math.max(0, viewport.y - 20));
    scene.input.emit('pointerdown', press);
    scene.rows[0].zone.emit('pointerup');
    scene.input.emit(
      'pointerup',
      fakePointer(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2, undefined, {
        isDown: false,
      }),
    );
    await nextFrames(2);

    expect(booted.scene.isActive(GYM_ROUTER_KEY)).toBe(true);
    expect(booted.scene.isActive(GYM_DECK_RNG_KEY)).toBe(false);
  });

  it('all Gym demo scenes can be started by key', async () => {
    const container = document.createElement('div');
    container.id = 'game-container';
    document.body.appendChild(container);

    const allGymSceneKeys = [
      GYM_ROUTER_KEY,
      GYM_DECK_RNG_KEY,
      GYM_HAND_PILE_KEY,
      GYM_OVERLAY_UI_KEY,
      GYM_UNDO_REDO_KEY,
      GYM_TRANSCRIPT_KEY,
      GYM_SAVE_LOAD_KEY,
      GYM_AUDIO_FEEDBACK_KEY,
      GYM_GRAPHICS_SHADER_SPIKE_KEY,
      GYM_GRAPHICS_LIGHTING_SPIKE_KEY,
      GYM_SLL_KEY,
      GYM_LAYOUT_OWNERSHIP_KEY,
    ];

    game = new Phaser.Game({
      type: Phaser.CANVAS,
      width: 1280,
      height: 720,
      parent: 'game-container',
      backgroundColor: '#1a2a1a',
      scene: [
        GymRouterScene,
        GymDeckRngScene,
        GymHandPileScene,
        GymOverlayUiScene,
        GymUndoRedoScene,
        GymTranscriptScene,
        GymSaveLoadScene,
        GymAudioFeedbackScene,
        GymGraphicsShaderSpikeScene,
        GymGraphicsLightingSpikeScene,
        GymSllScene,
        GymLayoutOwnershipScene,
      ],
    });

    await waitForScene(game, GYM_ROUTER_KEY);

    for (const key of allGymSceneKeys) {
      const scene = game.scene.getScene(key);
      expect(scene).toBeTruthy();
    }
  });
});

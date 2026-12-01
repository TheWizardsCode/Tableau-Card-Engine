/**
 * GymRouterScene -- Landing page for the Gym that displays all registered
 * demo scenes as a grouped, scrollable, icon-led directory and navigates to
 * the selected scene.
 *
 * Layout is declared in `example-games/gym/layouts/gym-router.layout.json`
 * (Screen Layout Language) — there are no hardcoded page pixel positions
 * here; every zone/anchor comes from the SLL document (with a
 * viewport-relative fallback if the document is unreadable).
 *
 * Catalogue entries are grouped by `GymSceneEntry.category` (see
 * `groupGymScenesByCategory`), so adding or re-grouping a scene is a
 * registry-data change, never a layout-code change.
 *
 * The content region scrolls vertically with wheel, drag and touch input and
 * is clipped through the renderer-aware `createContainerClip` helper (Canvas
 * `GeometryMask` / WebGL Mask filter — never a bare `setMask`). A visible
 * track bar shows the scroll position. A press that drifts only a few pixels
 * (trackpad jitter, touch-tap drift) is still treated as a click; only a
 * deliberate drag past the tolerance scrolls. Row activation also requires
 * that the press began inside this index run (`pressOwned`), so the trailing
 * release of the menu click that opened the index can never activate a row,
 * and every per-run field is reset in `create()` because Phaser reuses the
 * scene instance across `scene.start` (a stale navigation latch would leave
 * later visits inert). The "Animate Transitions"
 * toggle controls whether navigation uses an animated fade; that fade and all
 * other programmatic motion honour the reduced-motion preference (dragging and
 * wheel scrolling are direct manipulation of user input, not animation).
 *
 * Icons are rasterised at runtime through the shared SVG pipeline
 * (`fetchSvgText` → `getOrCreateTexture` → `rasteriseSvgToTexture`); a
 * missing or unreadable icon degrades to a placeholder glyph, never a crash.
 *
 * @module example-games/gym/scenes/GymRouterScene
 */

import Phaser from 'phaser';
import { GAME_W, GAME_H } from '../../../src/ui/constants';
import { createSceneMenuButton } from '../../../src/ui/SceneHeader';
import { runSceneTransition } from '../../../src/ui/sceneTransition';
import { createHudText } from '../../../src/ui/Renderer';
import { createContainerClip } from '../../../src/ui/ContainerClip';
import type { ContainerClip } from '../../../src/ui/ContainerClip';
import { anchorPoint, getZoneRect } from '../../../src/ui/screen-layout';
import { parseScreenLayoutDocument } from '../../../src/ui/screen-layout-schema';
import type { ScreenLayoutDocument } from '../../../src/ui/screen-layout-schema';
import {
  fetchSvgText,
  getOrCreateTexture,
  makeTextureKey,
  markSceneInvalid,
  markSceneValid,
  rasteriseSvgToTexture,
} from '../../../src/core-engine/SvgHelpers';
import { COMMON_SFX_KEYS, safePlaySound } from '../../../src/core-engine/SoundManager';
import { getReducedMotion } from '../../../src/ui/SettingsStore';
import {
  GYM_ROUTER_KEY,
  getGymSceneIconPath,
  groupGymScenesByCategory,
} from '../GymRegistry';
import type { GymSceneCategory, GymSceneEntry, GymSceneGroup } from '../GymRegistry';
import gymRouterLayoutJson from '../layouts/gym-router.layout.json';

// ── SLL layout ─────────────────────────────────────────────

interface ViewportSize {
  width: number;
  height: number;
}

interface RouterRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Parse the router SLL layout once at module load. */
const ROUTER_LAYOUT: ScreenLayoutDocument | null = (() => {
  const parsed = parseScreenLayoutDocument(gymRouterLayoutJson);
  return parsed.valid ? parsed.layout : null;
})();

function currentViewport(scene: Phaser.Scene): ViewportSize {
  return {
    width: scene.scale?.width || GAME_W,
    height: scene.scale?.height || GAME_H,
  };
}

/** Resolve an SLL anchor to pixels, falling back to the viewport centre. */
function resolveRouterAnchor(
  zone: string,
  anchor: string,
  viewport: ViewportSize,
): { x: number; y: number } {
  if (ROUTER_LAYOUT) {
    try {
      return anchorPoint(ROUTER_LAYOUT, zone, anchor, viewport, 1);
    } catch {
      /* fall through to the relative fallback */
    }
  }
  return { x: viewport.width / 2, y: viewport.height / 2 };
}

/** Resolve an SLL zone rectangle, falling back to a relative rectangle. */
function resolveRouterRect(
  zone: string,
  viewport: ViewportSize,
  fallback: (viewport: ViewportSize) => RouterRect,
): RouterRect {
  if (ROUTER_LAYOUT) {
    try {
      const rect = getZoneRect(ROUTER_LAYOUT, zone, viewport, 1);
      if (rect.width !== undefined && rect.height !== undefined) {
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      }
    } catch {
      /* fall through to the relative fallback */
    }
  }
  return fallback(viewport);
}

// ── Styling / sizing (no absolute page positions) ──────────

const TITLE_FONT_SIZE = '28px';
const SUBTITLE_FONT_SIZE = '13px';
const TOGGLE_FONT_SIZE = '12px';
const HEADING_FONT_SIZE = '15px';
const ROW_TITLE_FONT_SIZE = '16px';
const ROW_DESC_FONT_SIZE = '13px';
const OPEN_FONT_SIZE = '13px';

const ROW_RADIUS = 10;
const ROW_PAD_X = 14;
const ROW_PAD_Y = 12;
const ROW_GAP = 10;
const ICON_SIZE = 36;
const ICON_GAP = 14;
const OPEN_RESERVE_W = 84;
/** Cap the row width so long descriptions stay readable on wide viewports. */
const MAX_CONTENT_WIDTH = 1080;
/** Gap between the entry column and the scroll track bar. */
const CONTENT_RIGHT_GUTTER = 22;

const TRACK_WIDTH = 8;
const TRACK_MIN_HEIGHT = 28;
const TRACK_INSET = 2;

const HEADING_GAP_BELOW = 8;
const GROUP_GAP = 18;
const HEADING_LINE_HEIGHT = 1;

const WHEEL_STEP = 64;
/**
 * Pointer travel (px) tolerated during a press before it becomes a scroll
 * drag. Trackpad clicks and touch taps routinely drift a few pixels, so a
 * small drift must still count as a click; a deliberate scroll clearly
 * exceeds this. Touch gets a larger tolerance than a mouse.
 */
const MOUSE_DRAG_THRESHOLD = 12;
const TOUCH_DRAG_THRESHOLD = 18;

const CARD_BG = 0x162216;
const CARD_BG_HOVER = 0x264a26;
const CARD_BORDER = 0x3a7a3a;
const CARD_BORDER_HOVER = 0x88ff88;
const CARD_TITLE_COLOR = '#ffffff';
const CARD_TITLE_HOVER = '#ccffcc';
const CARD_DESC_COLOR = '#aaddaa';
const OPEN_COLOR = '#88ff88';
const OPEN_HOVER = '#bbffbb';
const HEADING_COLOR = '#88ff88';
const PLACEHOLDER_COLOR = '#3a7a3a';

const ROUTER_EXIT_TRANSITION_MS = 200;
/** Safety valve: iconsReady resolves even if a fetch/rasterise never settles. */
const ICON_LOAD_TIMEOUT_MS = 15000;

/** Enable animated transitions when navigating to demo scenes. */
let animateTransitions = false;

// ── Public row model (exposed for tests/handoff) ───────────

/** One rendered catalogue entry row. */
export interface GymRouterRow {
  /** Scene key the row opens. */
  sceneKey: string;
  /** Group heading this row sits under. */
  category: GymSceneCategory;
  /** Row container (all row objects are parented here). */
  container: Phaser.GameObjects.Container;
  /** Full-row interaction zone. */
  zone: Phaser.GameObjects.Zone;
  /** Placeholder glyph shown until the icon rasterises. */
  placeholder: Phaser.GameObjects.Text;
  /** Icon image once rasterised (null while the placeholder is showing). */
  iconImage: Phaser.GameObjects.Image | null;
  /** True once the SVG icon texture has been applied. */
  iconLoaded: boolean;
}

// ── Scene ───────────────────────────────────────────────────

export class GymRouterScene extends Phaser.Scene {
  static readonly KEY = GYM_ROUTER_KEY;

  /** Rendered content container (scrolled and clipped). */
  contentContainer!: Phaser.GameObjects.Container;

  /** One row per catalogue entry, in catalogue order. */
  readonly rows: GymRouterRow[] = [];

  /** Group headings in render order. */
  readonly groupHeadings: Phaser.GameObjects.Text[] = [];

  /** Resolves when every icon has loaded or degraded to its placeholder. */
  iconsReady: Promise<void> = Promise.resolve();

  private groups: GymSceneGroup[] = [];

  private scrollViewport: RouterRect = { x: 0, y: 0, width: 0, height: 0 };
  private contentHeight = 0;
  private scrollOffset = 0;
  private maxScroll = 0;
  private scrollClip: ContainerClip | null = null;
  private trackBar: Phaser.GameObjects.Rectangle | null = null;
  private trackHeight = TRACK_MIN_HEIGHT;

  private reducedMotion = false;
  private opening = false;
  private iconLoads: Promise<void>[] = [];

  // Drag state (wheel/drag/touch scrolling; click-vs-drag discrimination).
  private pointerStartY: number | null = null;
  private pointerStartScroll = 0;
  private dragging = false;
  private justDragged = false;
  /**
   * True only while the current press began inside this index run's scroll
   * viewport. Phaser reuses the scene instance across `scene.start`, and the
   * press that opened the index (e.g. the Game Selector's `pointerdown`) is
   * never seen here — so a release with no owned press must not activate a
   * row.
   */
  private pressOwned = false;

  constructor() {
    super({ key: GYM_ROUTER_KEY });
  }

  create(): void {
    // Phaser reuses the scene instance across `scene.start`, so every per-run
    // field is reset here. Without this the one-way navigation latch in
    // `openEntry` would leave every later visit inert and the row/heading
    // arrays would accumulate duplicated objects.
    this.resetRunState();

    this.cameras.main.setBackgroundColor('#1a2a1a');
    this.reducedMotion = readReducedMotion();

    // Texture operations require the scene to be marked valid (the shared
    // SvgHelpers pipeline skips rasterisation for invalid scenes).
    markSceneValid(this);
    this.events.once('shutdown', () => markSceneInvalid(this));

    const viewport = currentViewport(this);
    this.createChrome(viewport);
    this.buildDirectory(viewport);
    this.setupScrolling();
    this.registerScrollInput();
  }

  /**
   * Reset every per-run field so a fresh visit starts clean and interactive.
   * Called at the top of `create()`, before any object is rebuilt.
   */
  private resetRunState(): void {
    this.rows.length = 0;
    this.groupHeadings.length = 0;
    this.groups = [];
    this.iconLoads = [];
    this.iconsReady = Promise.resolve();
    this.scrollViewport = { x: 0, y: 0, width: 0, height: 0 };
    this.contentHeight = 0;
    this.scrollOffset = 0;
    this.maxScroll = 0;
    this.scrollClip = null;
    this.trackBar = null;
    this.trackHeight = TRACK_MIN_HEIGHT;
    this.opening = false;
    this.pointerStartY = null;
    this.pointerStartScroll = 0;
    this.dragging = false;
    this.justDragged = false;
    this.pressOwned = false;
  }

  // ── Chrome ────────────────────────────────────────────────

  private createChrome(viewport: ViewportSize): void {
    // Menu button (returns to the Game Selector) — positioned from SLL.
    const menu = resolveRouterAnchor('menuButton', 'origin', viewport);
    createSceneMenuButton(this, { x: menu.x, y: menu.y }).setDepth(10);

    const title = resolveRouterAnchor('title', 'center', viewport);
    createHudText(this, title.x, title.y, 'TCE Gym', '#88ff88', {
      fontSize: TITLE_FONT_SIZE,
    })
      .setOrigin(0.5)
      .setDepth(10);

    const subtitle = resolveRouterAnchor('subtitle', 'center', viewport);
    createHudText(
      this,
      subtitle.x,
      subtitle.y,
      'Browse engine-feature demos by subsystem — scroll for more',
      '#669966',
      { fontSize: SUBTITLE_FONT_SIZE },
    )
      .setOrigin(0.5)
      .setDepth(10);

    this.createTransitionsToggle(viewport);
  }

  private createTransitionsToggle(viewport: ViewportSize): void {
    const anchor = resolveRouterAnchor('transitionsToggle', 'right', viewport);
    const toggleBtn = createHudText(
      this,
      anchor.x,
      anchor.y,
      this.transitionsLabel(),
      animateTransitions ? '#88ff88' : '#666666',
      { fontSize: TOGGLE_FONT_SIZE, originX: 1, originY: 0 },
    )
      .setInteractive({ useHandCursor: true })
      .setDepth(10);

    toggleBtn.on('pointerdown', () => {
      animateTransitions = !animateTransitions;
      toggleBtn.setText(this.transitionsLabel());
      toggleBtn.setColor(animateTransitions ? '#88ff88' : '#666666');
    });
    toggleBtn.on('pointerover', () => toggleBtn.setColor('#bbffbb'));
    toggleBtn.on('pointerout', () =>
      toggleBtn.setColor(animateTransitions ? '#88ff88' : '#666666'),
    );
  }

  private transitionsLabel(): string {
    return `Transitions: ${animateTransitions ? 'ON' : 'OFF'}`;
  }

  // ── Directory content ─────────────────────────────────────

  private buildDirectory(viewport: ViewportSize): void {
    const scrollRect = this.resolveScrollRect(viewport);
    this.scrollViewport = scrollRect;
    this.iconLoads = [];

    // Cap the readable column width and centre it inside the scroll viewport.
    const availableWidth = scrollRect.width - CONTENT_RIGHT_GUTTER;
    const contentWidth = Math.min(MAX_CONTENT_WIDTH, availableWidth);
    const contentX = scrollRect.x + (availableWidth - contentWidth) / 2;

    this.contentContainer = this.add.container(contentX, scrollRect.y);
    this.contentContainer.setDepth(1);

    this.groups = groupGymScenesByCategory();

    let y = 0;
    for (const group of this.groups) {
      y = this.buildGroupHeading(group, y, contentWidth);
      for (const entry of group.entries) {
        y = this.buildEntryRow(entry, y, contentWidth);
      }
      y += GROUP_GAP;
    }

    this.contentHeight = Math.max(0, y - GROUP_GAP);
  }

  private buildGroupHeading(
    group: GymSceneGroup,
    top: number,
    contentWidth: number,
  ): number {
    const heading = this.add.text(0, top, group.category, {
      fontSize: HEADING_FONT_SIZE,
      fontStyle: 'bold',
      color: HEADING_COLOR,
      fontFamily: 'monospace',
    });
    heading.setOrigin(0, 0);
    this.contentContainer.add(heading);
    this.groupHeadings.push(heading);

    const lineY = top + heading.height + HEADING_GAP_BELOW / 2;
    const line = this.add.rectangle(
      contentWidth / 2,
      lineY,
      contentWidth,
      HEADING_LINE_HEIGHT,
      CARD_BORDER,
      0.6,
    );
    this.contentContainer.add(line);

    return lineY + HEADING_LINE_HEIGHT / 2 + HEADING_GAP_BELOW;
  }

  private buildEntryRow(
    entry: GymSceneEntry,
    top: number,
    contentWidth: number,
  ): number {
    const row = this.add.container(0, top);

    // Type layout is built first so the row height fits the full description
    // (no cropping/truncation at any viewport width).
    const textX = ROW_PAD_X + ICON_SIZE + ICON_GAP;
    const descWidth = Math.max(
      120,
      contentWidth - textX - OPEN_RESERVE_W - ROW_PAD_X,
    );

    const title = this.add.text(textX, ROW_PAD_Y, entry.title, {
      fontSize: ROW_TITLE_FONT_SIZE,
      fontStyle: 'bold',
      color: CARD_TITLE_COLOR,
      fontFamily: 'monospace',
    });
    const description = this.add.text(textX, 0, entry.description, {
      fontSize: ROW_DESC_FONT_SIZE,
      color: CARD_DESC_COLOR,
      fontFamily: 'monospace',
      wordWrap: { width: descWidth },
      lineSpacing: 2,
    });

    const textBlockHeight = title.height + 4 + description.height;
    const rowHeight = Math.max(
      ICON_SIZE + ROW_PAD_Y * 2,
      textBlockHeight + ROW_PAD_Y * 2,
      64,
    );

    // Vertically centre the text block in the row.
    const textTop = Math.max(ROW_PAD_Y, (rowHeight - textBlockHeight) / 2);
    title.setY(textTop);
    description.setY(textTop + title.height + 4);

    const bg = this.add.graphics();
    this.drawRowBackground(bg, contentWidth, rowHeight, CARD_BG, CARD_BORDER);

    const iconX = ROW_PAD_X + ICON_SIZE / 2;
    const iconY = rowHeight / 2;
    const placeholder = this.add
      .text(iconX, iconY, '◇', {
        fontSize: '24px',
        color: PLACEHOLDER_COLOR,
        fontFamily: 'monospace',
      })
      .setOrigin(0.5);

    const open = this.add
      .text(contentWidth - ROW_PAD_X, rowHeight / 2, '[ Open ]', {
        fontSize: OPEN_FONT_SIZE,
        color: OPEN_COLOR,
        fontFamily: 'monospace',
      })
      .setOrigin(1, 0.5);

    const zone = this.add
      .zone(contentWidth / 2, rowHeight / 2, contentWidth, rowHeight)
      .setInteractive({ useHandCursor: true });

    row.add([bg, placeholder, title, description, open, zone]);
    this.contentContainer.add(row);

    const rowModel: GymRouterRow = {
      sceneKey: entry.sceneKey,
      category: entry.category,
      container: row,
      zone,
      placeholder,
      iconImage: null,
      iconLoaded: false,
    };
    this.rows.push(rowModel);

    zone.on('pointerover', () => {
      this.drawRowBackground(bg, contentWidth, rowHeight, CARD_BG_HOVER, CARD_BORDER_HOVER);
      title.setColor(CARD_TITLE_HOVER);
      open.setColor(OPEN_HOVER);
    });
    zone.on('pointerout', () => {
      this.drawRowBackground(bg, contentWidth, rowHeight, CARD_BG, CARD_BORDER);
      title.setColor(CARD_TITLE_COLOR);
      open.setColor(OPEN_COLOR);
    });
    zone.on('pointerup', () => {
      // Only a release whose press began inside this index run may activate a
      // row, and a scroll drag must never open a scene.
      if (!this.pressOwned || this.dragging || this.justDragged) return;
      this.openEntry(entry);
    });

    // Kick off icon rasterisation (fire-and-forget; tracked by iconsReady).
    this.iconLoads.push(
      this.loadIcon(entry, rowModel, iconX, iconY),
    );

    return top + rowHeight + ROW_GAP;
  }

  private drawRowBackground(
    graphics: Phaser.GameObjects.Graphics,
    width: number,
    height: number,
    fill: number,
    stroke: number,
  ): void {
    graphics.clear();
    graphics.fillStyle(fill, 1);
    graphics.fillRoundedRect(0, 0, width, height, ROW_RADIUS);
    graphics.lineStyle(1.5, stroke, 1);
    graphics.strokeRoundedRect(0, 0, width, height, ROW_RADIUS);
  }

  // ── Icons ─────────────────────────────────────────────────

  /**
   * Rasterise one entry's icon through the shared SVG pipeline.
   *
   * Any failure (missing file, malformed SVG, rasteriser error, timeout) is
   * swallowed: the placeholder glyph keeps showing, so a missing icon never
   * crashes the index.
   */
  private loadIcon(
    entry: GymSceneEntry,
    row: GymRouterRow,
    iconX: number,
    iconY: number,
  ): Promise<void> {
    const slug = entry.iconKey ?? entry.sceneKey;
    const dpr =
      (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const cachedKey = makeTextureKey(slug, ICON_SIZE, ICON_SIZE, dpr);
    if (this.textures.exists(cachedKey)) {
      this.presentIcon(row, cachedKey, iconX, iconY);
      return Promise.resolve();
    }

    const load = fetchSvgText(resolveAssetUrl(getGymSceneIconPath(entry)))
      .then(async (svgText) => {
        const op = getOrCreateTexture(this, slug, svgText, ICON_SIZE, ICON_SIZE);
        if (!op.ready && op.promise) {
          await op.promise;
        }
        if (!this.textures.exists(op.key)) {
          // The shared texture cache can hold a promise created by a previous
          // scene instance whose texture manager was destroyed (e.g. a scene
          // restart or a test boot). Re-rasterise into THIS scene's texture
          // manager instead of trusting the stale cache entry.
          await rasteriseSvgToTexture(this, op.key, svgText, ICON_SIZE, ICON_SIZE);
        }
        this.presentIcon(row, op.key, iconX, iconY);
      })
      .catch(() => {
        /* keep the placeholder — never a crash */
      });

    return Promise.race([load, delay(ICON_LOAD_TIMEOUT_MS)]).then(() => undefined);
  }

  private presentIcon(
    row: GymRouterRow,
    textureKey: string,
    iconX: number,
    iconY: number,
  ): void {
    if (row.iconLoaded || !this.sys.isActive() || !row.container.active) return;
    if (!this.textures.exists(textureKey)) return;
    row.iconImage = this.add
      .image(iconX, iconY, textureKey)
      .setDisplaySize(ICON_SIZE, ICON_SIZE);
    row.container.add(row.iconImage);
    row.placeholder.setVisible(false);
    row.iconLoaded = true;
  }

  // ── Scrolling ─────────────────────────────────────────────

  private resolveScrollRect(viewport: ViewportSize): RouterRect {
    return resolveRouterRect('scrollArea', viewport, (vp) => ({
      x: vp.width * 0.04,
      y: vp.height * 0.12,
      width: vp.width * 0.92,
      height: vp.height * 0.85,
    }));
  }

  private setupScrolling(): void {
    this.iconsReady = Promise.all(this.iconLoads).then(() => undefined);

    const rect = this.scrollViewport;
    this.maxScroll = Math.max(0, this.contentHeight - rect.height);

    // Renderer-aware clip (Canvas GeometryMask / WebGL Mask filter).
    this.scrollClip = createContainerClip(this, this.contentContainer);
    if (this.maxScroll > 0) {
      this.applyClip();
    } else {
      // A zero-area clip hides everything under the WebGL mask filter, so
      // clear it when no scrolling is needed.
      this.scrollClip.clear();
    }

    if (this.maxScroll <= 0) return;

    this.trackHeight = Math.max(
      TRACK_MIN_HEIGHT,
      (rect.height / this.contentHeight) * rect.height,
    );
    this.trackBar = this.add.rectangle(
      rect.x + rect.width - TRACK_WIDTH / 2 - TRACK_INSET,
      rect.y,
      TRACK_WIDTH,
      this.trackHeight,
      0x88ff88,
      0.5,
    );
    this.trackBar.setOrigin(0.5, 0);
    this.trackBar.setDepth(2);
    this.updateTrackBar();
  }

  private applyClip(): void {
    if (!this.scrollClip) return;
    const rect = this.scrollViewport;
    this.scrollClip.setRect({
      x: rect.x,
      y: rect.y,
      w: rect.width,
      h: rect.height,
    });
  }

  private registerScrollInput(): void {
    this.input.on('wheel', this.handleWheel);
    this.input.on('pointerdown', this.handlePointerDown);
    this.input.on('pointermove', this.handlePointerMove);
    this.input.on('pointerup', this.handlePointerUp);
    this.events.once('shutdown', () => {
      this.input.off('wheel', this.handleWheel);
      this.input.off('pointerdown', this.handlePointerDown);
      this.input.off('pointermove', this.handlePointerMove);
      this.input.off('pointerup', this.handlePointerUp);
      this.scrollClip?.destroy();
      this.scrollClip = null;
    });
  }

  private readonly handleWheel = (
    _pointer: Phaser.Input.Pointer,
    _objects: Phaser.GameObjects.GameObject[],
    _deltaX: number,
    deltaY: number,
  ): void => {
    if (this.maxScroll <= 0) return;
    const step = deltaY > 0 ? WHEEL_STEP : -WHEEL_STEP;
    this.setScrollOffset(this.scrollOffset + step);
  };

  private readonly handlePointerDown = (pointer: Phaser.Input.Pointer): void => {
    this.justDragged = false;
    // Own the whole gesture: a press outside the scroll viewport (or no press
    // at all, e.g. the release of the click that opened the index) never
    // activates a row.
    this.pressOwned = this.isInsideScrollViewport(pointer);
    if (!this.pressOwned) return;
    this.pointerStartY = pointer.y;
    this.pointerStartScroll = this.scrollOffset;
    this.dragging = false;
  };

  private readonly handlePointerMove = (pointer: Phaser.Input.Pointer): void => {
    if (this.pointerStartY === null || !pointer.isDown) return;
    if (this.maxScroll <= 0) return;

    const delta = pointer.y - this.pointerStartY;
    if (!this.dragging && pointer.getDistance() > this.dragThreshold(pointer)) {
      this.dragging = true;
    }
    if (this.dragging) {
      this.setScrollOffset(this.pointerStartScroll - delta);
    }
  };

  /** Pointer-travel tolerance before a press is treated as a scroll drag. */
  private dragThreshold(pointer: Phaser.Input.Pointer): number {
    return pointer.wasTouch ? TOUCH_DRAG_THRESHOLD : MOUSE_DRAG_THRESHOLD;
  }

  private readonly handlePointerUp = (): void => {
    this.justDragged = this.dragging;
    this.dragging = false;
    this.pointerStartY = null;
    this.pressOwned = false;
  };

  private isInsideScrollViewport(pointer: Phaser.Input.Pointer): boolean {
    const rect = this.scrollViewport;
    return (
      pointer.x >= rect.x &&
      pointer.x <= rect.x + rect.width &&
      pointer.y >= rect.y &&
      pointer.y <= rect.y + rect.height
    );
  }

  /**
   * Scroll to `offset` (clamped to `[0, maxScroll]`). Immediate — this is
   * direct manipulation of user input, so it is not animated; the reduced
   * motion preference governs the navigation fade instead.
   */
  setScrollOffset(offset: number): void {
    const clamped = Phaser.Math.Clamp(offset, 0, this.maxScroll);
    this.scrollOffset = clamped;
    if (this.contentContainer) {
      this.contentContainer.setY(this.scrollViewport.y - clamped);
    }
    this.updateTrackBar();
  }

  private updateTrackBar(): void {
    if (!this.trackBar) return;
    const rect = this.scrollViewport;
    const range = Math.max(0, rect.height - this.trackHeight);
    const ratio = this.maxScroll > 0 ? this.scrollOffset / this.maxScroll : 0;
    this.trackBar.setDisplaySize(TRACK_WIDTH, this.trackHeight);
    this.trackBar.setY(rect.y + ratio * range);
  }

  getScrollOffset(): number {
    return this.scrollOffset;
  }

  getMaxScroll(): number {
    return this.maxScroll;
  }

  getScrollViewport(): RouterRect {
    return { ...this.scrollViewport };
  }

  /** The renderer-aware clip driving the scroll region (null before setup). */
  getScrollClip(): ContainerClip | null {
    return this.scrollClip;
  }

  /** The visible scroll-position affordance (null when content fits). */
  getTrackBar(): Phaser.GameObjects.Rectangle | null {
    return this.trackBar;
  }

  getGroups(): GymSceneGroup[] {
    return this.groups;
  }

  // ── Navigation ────────────────────────────────────────────

  private openEntry(entry: GymSceneEntry): void {
    if (this.opening) return;
    this.opening = true;

    const clickKey = COMMON_SFX_KEYS.UI_CLICK;
    if (this.cache?.audio?.exists?.(clickKey)) {
      safePlaySound(this, clickKey);
    }

    if (!animateTransitions) {
      this.scene.start(entry.sceneKey);
      return;
    }

    runSceneTransition({
      scene: this,
      mode: 'exit',
      type: 'fade',
      duration: ROUTER_EXIT_TRANSITION_MS,
      reducedMotion: this.reducedMotion,
    }).then(() => this.scene.start(entry.sceneKey));
  }
}

// ── Helpers ─────────────────────────────────────────────────

function readReducedMotion(): boolean {
  const stored = getReducedMotion();
  const dom =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return stored || dom;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setTimeout === 'function') setTimeout(resolve, ms);
    else resolve();
  });
}

/**
 * Resolve a `public/`-relative asset path against the app base URL.
 *
 * A bare relative path would resolve against the current document URL (which
 * is a test-module URL under Vitest browser mode, and a nested route in the
 * built app); the Vite base guarantees `public/` assets are found everywhere.
 */
function resolveAssetUrl(assetPath: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return `${base.replace(/\/+$/, '')}/${assetPath.replace(/^\/+/, '')}`;
}

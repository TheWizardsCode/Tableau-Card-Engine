/**
 * GymContextMenuScene -- Demonstrates the shared right-click context menu
 * component against a simple set of menu actions.
 *
 * The scene is the **host half** of the component's boundary
 * (`src/ui/ContextMenu.ts`): the engine owns the painting, positioning, focus,
 * dismissal and teardown of the menu — it never owns what the menu says or
 * what its entries do. This demo composes the detail lines, owns what each
 * action does, and calls the controller's `dismiss()` from its repaint path
 * (`refreshAll`), so a board repaint always closes an open menu.
 *
 * The demo target (a "Sea Fort") opens the menu **at the pointer** on a
 * secondary-button press, and — through the controller's opt-in
 * `attachLongPress` gesture — on a touch/pen press held still (~500 ms);
 * hovering it feeds the scene's own DOM tooltip,
 * which the controller's `dismissTooltip` hook supersedes on open. The action
 * list is derived by the demo itself — no rule evaluation happens inside the
 * component call — and each enabled action has a visible, audible effect
 * (status line, action-log line, `popTextOrIcon` pop plus a
 * `COMMON_SFX_KEYS.CARD_SWAP` sound through the scene's SoundManager), while
 * the disabled action carries its reason in the data.
 *
 * Dismissal is fully exercised: Escape, a left/right press outside the menu,
 * window `blur`, a hidden document, the scene's own repaint path and scene
 * teardown (`shutdown` → `destroy()` + canvas suppression release) all close
 * the menu without dispatching any action.
 *
 * @module example-games/gym/scenes/GymContextMenuScene
 */

import { GymSceneBase } from './GymSceneBase';
import { GYM_CONTEXT_MENU_KEY } from '../GymRegistry';
import { DEFAULT_VIEWPORT } from './GymConstants';
import { createHudText } from '../../../src/ui/Renderer';
import { GAME_W } from '../../../src/ui/constants';
import { anchorPoint } from '../../../src/ui/screen-layout';
import {
  parseScreenLayoutDocument,
  type PixelPoint,
  type ScreenLayoutDocument,
} from '../../../src/ui/screen-layout-schema';
import {
  ContextMenuSceneController,
  TooltipManager,
  type ContextMenuAction,
  type ContextMenuRequest,
} from '../../../src/ui';
import { popTextOrIcon } from '../../../src/ui/popTextOrIcon';
import { COMMON_SFX_KEYS, SoundManager } from '../../../src/core-engine';
import type { CommonSfxKey, SoundPlayer } from '../../../src/core-engine';
import gymContextMenuLayoutJson from '../layouts/gym-context-menu.layout.json';

// ── Scene-local presentation tokens ─────────────────────────

const TARGET_WIDTH = 260;
const TARGET_HEIGHT = 150;
const TARGET_FILL = 0x2a2438;
const TARGET_BORDER_IDLE = 0x5577aa;
const TARGET_BORDER_HOVER = 0x88ccff;
const TARGET_NAME_FONT_SIZE = '20px';
const TARGET_SUB_FONT_SIZE = '13px';
const PROMPT_FONT_SIZE = '14px';
const STATUS_FONT_SIZE = '15px';
const LOG_HEADER_FONT_SIZE = '12px';
const LOG_FONT_SIZE = '11px';
const LOG_MAX_LINES = 8;
const LOG_LINE_HEIGHT = 17;
const LOG_BASE_Y_OFFSET = 24;
const POP_STYLE = { fontSize: '18px', color: '#ffdd99' };

/** The host's stable identity for the pressed target. */
const SEA_FORT_ID = 'sea-fort';

// ── SLL layout ──────────────────────────────────────────────

// Parse the shared Context Menu scene layout once at module load.
const CONTEXT_MENU_LAYOUT: ScreenLayoutDocument | null = (() => {
  const parsed = parseScreenLayoutDocument(gymContextMenuLayoutJson);
  return parsed.valid ? parsed.layout : null;
})();

/**
 * Resolve an anchor from the Context Menu SLL layout.
 * Falls back to the default viewport if no layout is available.
 */
function resolveAnchor(
  zone: string,
  anchor: string,
  viewport = DEFAULT_VIEWPORT,
): PixelPoint {
  if (!CONTEXT_MENU_LAYOUT) {
    return { x: GAME_W / 2, y: 320 };
  }
  return anchorPoint(CONTEXT_MENU_LAYOUT, zone, anchor, viewport, 1);
}

export class GymContextMenuScene extends GymSceneBase {
  /** The scene-lifecycle owner of the right-click menu (the host seam). */
  readonly contextMenu: ContextMenuSceneController<string>;
  /**
   * Centre of the demo target in game coordinates (mutable: dragging the
   * fort — or the programmatic `moveTarget` used by the corner-clamp spec —
   * keeps it current).
   */
  targetAnchor: PixelPoint;
  /** Every action id the demo dispatched, in order (observed by the spec). */
  readonly dispatchedActions: string[] = [];

  private tooltipManager!: TooltipManager;
  private statusText!: Phaser.GameObjects.Text;
  private logTexts: Phaser.GameObjects.Text[] = [];
  private eventLog: string[] = [];
  private targetRoot!: Phaser.GameObjects.Container;
  private targetBg!: Phaser.GameObjects.Rectangle;
  private soundManager: SoundManager | null = null;

  constructor() {
    super({ key: GYM_CONTEXT_MENU_KEY });
    this.targetAnchor = resolveAnchor('target', 'center');
    this.contextMenu = new ContextMenuSceneController<string>({
      // The engine never imports a game tooltip: hide the scene's own.
      dismissTooltip: () => this.tooltipManager.hide(),
      // The demo owns every verb — the engine hands the descriptor back.
      onAction: (action) => this.handleAction(action),
    });
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#1a1a2e');
    this.initHeader('Right-Click Context Menu');
    this.addDivider();
    this.initReducedMotion();

    this.initHelp([
      {
        heading: 'Features',
        body: 'Demonstrates the shared ContextMenuSceneController: the engine paints, positions and dismisses a right-click menu; the scene owns the content and the verbs. The demo target opens the menu AT THE POINTER on a secondary-button press, with data-only detail lines and an ordered action list derived by the scene. The same menu also opens from a TOUCH/PEN LONG-PRESS via the controller\'s opt-in attachLongPress gesture: the engine owns the hold timing (~500 ms), the movement/release cancellation and the native-menu suppression, while the scene resolves the press point to a target (a press on empty board resolves to null and opens nothing). The browser\'s native context menu is suppressed on the canvas only. The boundary is: content and verbs stay in the game — the engine performs no rule evaluation and never invents an entry. The engine also owns a full WAI-ARIA menu contract: role="menu"/"menuitem", a single roving tabindex, aria-disabled on unavailable entries, aria-describedby for the detail block, focus moved into the menu on open and restored to the invoker on close, arrow/Home/End/type-ahead navigation, and no focus trap.'
      },
      {
        heading: 'Controls',
        body: 'Right-click the Sea Fort to open its menu at the cursor.\nPress and hold the fort (touch/pen) for ~0.5 s to open her menu — drag or lift early to cancel.\nHover the fort: a DOM tooltip describes it; opening the menu supersedes it (the controller dismisses the scene tooltip).\nKeyboard once open: focus lands on the first available action. Up/Down move with wrap-around, Home/End jump to the first/last action, typing a letter jumps to the next action starting with it, Enter/Space activates, Escape closes, Tab leaves the menu (no focus trap). Unavailable actions are announced as disabled and skipped. Closing returns focus to the element that invoked the menu.\nBrowser route: the Menu key / Shift+F10 raises the canvas `contextmenu` event on the focused element; a host that opens the menu from that event inherits this same keyboard model (this demo opens from the right-click pointer path).\n[ Cast cannons at the fort ]: an enabled action — dispatches once, closes the menu, and shows an animated + audible effect (log/status line, pop and CARD_SWAP sfx).\n[ Study the battlements ]: a second enabled action with its own effect.\n[ Offer a truce ]: a disabled action carrying its reason ("The fort does not negotiate") — it is marked aria-disabled, skipped by the keyboard and never dispatches.\nEscape, a left/right press outside the menu, window blur, a hidden tab, the [ Repaint ] button and scene teardown all close the menu WITHOUT dispatching.\n[ Repaint ]: the scene\'s refresh path — closes any open menu so a stale menu can never act after a board repaint.'
      },
      {
        heading: 'Usage Example',
        body: 'In a card game, right-clicking a card or a stack opens a menu of things the player may do with it (inspect it, compare it, discard it). The game builds the menu model for the pressed entity and receives the chosen action back — the engine renders exactly that list, in that order, and keeps it fully inside the viewport at every edge. A keyboard or screen-reader player gets the same actions: focus enters the menu, arrows/Home/End/type-ahead move through the enabled entries, unavailable entries are announced and skipped, and closing returns focus to what invoked the menu.'
      },
      {
        heading: 'Test Plan',
        body: '1. Hover the Sea Fort → a tooltip appears; move away → it disappears\n2. Right-click the Sea Fort → the menu opens AT the cursor with the fort\'s detail lines and 3 actions in order; focus lands on the first available action\n2a. Press and hold the Sea Fort with a touch/pen for ~0.5 s → exactly one menu opens at the pressed point, with the same detail lines and actions as the right-click path\n2b. Press and hold the fort, then drag away or lift before ~0.5 s → no menu opens\n3. The "Offer a truce" entry is disabled: it carries aria-disabled, is skipped by the arrow keys/type-ahead and shows its reason in the status line\n4. Press Down/Up → focus wraps between the two available actions, skipping the disabled one; Home/End jump to the first/last available action\n5. Type "c" → focus moves to "Cast cannons at the fort"; Enter → dispatches exactly once, menu closes, status/log show the effect, a pop + CARD_SWAP sfx play\n6. Open again, press Escape → menu closes, nothing dispatched, focus returns to the invoking element\n7. Open, click an empty canvas spot (left or right) → menu closes, nothing dispatched\n8. Right-click near the bottom-right viewport corner → the menu stays fully inside the viewport\n9. Open, press [ Repaint ] → menu closes without dispatching\n10. Switch scenes → no menu node or listener survives'
      }
    ]);

    const headerAnchor = resolveAnchor('header', 'center');
    const promptAnchor = resolveAnchor('prompt', 'center');
    const statusAnchor = resolveAnchor('status', 'center');
    const logAnchor = resolveAnchor('log', 'center');

    // One bar row with the repo's only deterministic-repaint control.
    this.initButtonBar(headerAnchor.y);
    this.buttonBar!.addButton('[ Repaint ]', () => this.refreshAll(), { zone: 'center' });

    // Interaction prompt.
    createHudText(
      this,
      promptAnchor.x,
      promptAnchor.y,
      'Hover the fort for a tooltip — right-click it for her options',
      '#88aacc',
      { fontSize: PROMPT_FONT_SIZE },
    ).setOrigin(0.5);

    // The demo target.
    this.createTarget(this.targetAnchor);

    // Status line (named so specs can find it).
    this.statusText = createHudText(
      this,
      statusAnchor.x,
      statusAnchor.y,
      'Right-click the Sea Fort for her options.',
      '#aabbcc',
      { fontSize: STATUS_FONT_SIZE },
    ).setOrigin(0.5).setName('statusText');

    // Action log header + lines.
    createHudText(
      this,
      logAnchor.x,
      logAnchor.y,
      '── Action Log ──',
      '#6699aa',
      { fontSize: LOG_HEADER_FONT_SIZE },
    ).setOrigin(0.5);

    // The scene owns a DOM tooltip; the controller's dismissTooltip hook
    // hides it whenever the menu opens or closes.
    this.tooltipManager = new TooltipManager(this);

    // Wire the controller: install the canvas-scoped native-menu suppression.
    this.contextMenu.attach(this.game.canvas);
    // Opt in to the touch/pen long-press gesture. The engine owns the timing,
    // cancellation and suppression; the scene resolves the press point to a
    // target (a miss is `null`, so a touch on empty board opens nothing).
    this.contextMenu.attachLongPress(
      this.game.canvas,
      (screenX, screenY) => this.resolveFortAt(screenX, screenY),
    );

    // SoundManager drives the animated-and-audible action rule.
    this.soundManager = this.createSoundManager();
  }

  // ── Demo target ───────────────────────────────────────────

  /** Build the interactive Sea Fort the menu opens for. */
  private createTarget(at: PixelPoint): void {
    this.targetRoot = this.add.container(at.x, at.y);

    this.targetBg = this.add.rectangle(
      0, 0, TARGET_WIDTH, TARGET_HEIGHT, TARGET_FILL, 1,
    );
    this.targetBg.setStrokeStyle(3, TARGET_BORDER_IDLE);

    const name = createHudText(
      this, 0, -18, '🏰 Sea Fort', '#ffffff',
      { fontSize: TARGET_NAME_FONT_SIZE },
    ).setOrigin(0.5);
    const sub = createHudText(
      this, 0, 26, 'Defence 3 · Range 2 · Crew 12/12', '#aabbcc',
      { fontSize: TARGET_SUB_FONT_SIZE },
    ).setOrigin(0.5);

    this.targetRoot.add([this.targetBg, name, sub]);

    // The fort is a grabbed object too: dragging it anywhere on the board is
    // the natural way a demo verifies the menu clamps at a viewport corner —
    // right-press it wherever you dragged it and the menu opens there. The bg
    // is the draggable seed; the drag moves the whole container.
    this.targetBg.setInteractive({ draggable: true, useHandCursor: true });
    let dragOffset = { x: 0, y: 0 };
    this.targetBg.on('dragstart', (pointer: Phaser.Input.Pointer) => {
      dragOffset = {
        x: pointer.worldX - this.targetRoot.x,
        y: pointer.worldY - this.targetRoot.y,
      };
    });
    this.targetBg.on('drag', (pointer: Phaser.Input.Pointer) => {
      this.moveTarget(pointer.worldX - dragOffset.x, pointer.worldY - dragOffset.y);
    });

    // The target itself is interactive: hover feeds the scene tooltip, a
    // secondary-button press opens the menu at the pointer.
    this.targetBg.setInteractive({ useHandCursor: true });

    this.targetBg.on('pointerover', (pointer: Phaser.Input.Pointer) => {
      this.targetBg.setStrokeStyle(3, TARGET_BORDER_HOVER);
      this.tooltipManager.show(
        'Sea Fort — right-click for her options.',
        pointer.x,
        pointer.y,
      );
    });

    this.targetBg.on('pointerout', () => {
      this.targetBg.setStrokeStyle(3, TARGET_BORDER_IDLE);
      this.tooltipManager.hide();
    });

    this.targetBg.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      // Only a secondary button opens the menu; a left press is a drag grab.
      if (pointer.button !== 2) return;
      this.openMenuForTarget(pointer.x, pointer.y);
    });
  }

  /**
   * Reposition the demo target (the drag route; also the programmatic path
   * the corner-clamp browser spec uses before pressing it).
   */
  moveTarget(x: number, y: number): void {
    this.targetRoot.setPosition(x, y);
    this.targetAnchor = { x, y };
  }

  // ── Menu model (the host half of the boundary) ────────────

  /**
   * Open the menu for the fort at a game-space pointer position.
   *
   * The scene composes the detail lines and the ordered action list itself —
   * no rule evaluation happens inside the component call. Coordinates are
   * converted from canvas space to viewport (client) space so the menu opens
   * exactly where the press landed.
   */
  private openMenuForTarget(x: number, y: number): void {
    const client = this.toClient(x, y);
    this.contextMenu.show(this.buildFortRequest(client.x, client.y));
    this.logEvent('Menu open — "Offer a truce" is disabled: the fort does not negotiate');
    this.paintStatus();
  }

  /**
   * The long-press resolver: map a viewport (client) press point back to game
   * space, hit-test the fort's rectangle and build the same request the
   * secondary-button path builds.
   *
   * The engine deliberately knows nothing about game objects, so the scene
   * supplies the hit test. A miss returns `null` — the demo opens nothing when
   * the player holds an empty part of the board, teaching the documented
   * `null` contract rather than snapping to the nearest target.
   */
  resolveFortAt(screenX: number, screenY: number): ContextMenuRequest<string> | null {
    if (!this.targetRoot) return null;
    const point = this.toGame(screenX, screenY);
    const insideX = Math.abs(point.x - this.targetRoot.x) <= TARGET_WIDTH / 2;
    const insideY = Math.abs(point.y - this.targetRoot.y) <= TARGET_HEIGHT / 2;
    if (!insideX || !insideY) return null;
    return this.buildFortRequest(screenX, screenY);
  }

  /** Compose the fort's event-time request for a viewport (client) point. */
  private buildFortRequest(screenX: number, screenY: number): ContextMenuRequest<string> {
    return {
      content: {
        detailLines: [
          'Sea Fort',
          'Defence 3 · Range 2 · Crew 12/12',
        ],
        actions: this.buildFortActions(),
      },
      screenX,
      screenY,
      target: SEA_FORT_ID,
    };
  }

  /** The fort's ordered actions, derived by the demo. */
  private buildFortActions(): ContextMenuAction[] {
    return [
      { id: 'attack', label: 'Cast cannons at the fort' },
      { id: 'scout', label: 'Study the battlements' },
      {
        id: 'truce',
        label: 'Offer a truce',
        enabled: false,
        reason: 'The fort does not negotiate',
      },
    ];
  }

  // ── Host verbs ─────────────────────────────────────────────

  /**
   * The demo's dispatch seam: it owns what each action does.
   *
   * Every enabled action gets an animated AND audible effect (the engine's
   * action-feedback rule): a log + status line, a `popTextOrIcon` pop and a
   * `COMMON_SFX_KEYS.CARD_SWAP` through the SoundManager. The repaint path
   * then closes the menu (idempotent — the controller already dismissed it).
   */
  private handleAction(action: ContextMenuAction): void {
    this.dispatchedActions.push(action.id);

    let effect = '';
    switch (action.id) {
      case 'attack':
        effect = '⚔ Cannons fire on the Sea Fort!';
        break;
      case 'scout':
        effect = '🔭 The scouts report the fort\'s weak north wall.';
        break;
      default:
        effect = `Action "${action.label}" carried out.`;
        break;
    }

    this.logEvent(`Action: ${action.label}`);
    this.playSfx(COMMON_SFX_KEYS.CARD_SWAP);
    void popTextOrIcon({
      scene: this,
      x: this.statusText.x,
      y: this.statusText.y - 8,
      label: effect,
      reducedMotion: this.reducedMotion,
      style: POP_STYLE,
    });

    // The board effect is live: repaint closes the menu (idempotent), then
    // the effect copy lands on the status line.
    this.refreshAll();
    this.statusText.setText(effect);
    this.statusText.setColor('#ffff99');
  }

  /**
   * The scene's repaint/refresh path — always closes an open menu (AC4).
   *
   * A board repaint invalidates any menu built from the board it described, so
   * the event-time request can never dispatch afterwards. Idempotent: the
   * controller's `dismiss()` is a no-op when nothing is open.
   */
  refreshAll(): void {
    this.contextMenu.dismiss();
    this.paintStatus();
  }

  // ── Status / log ───────────────────────────────────────────

  private paintStatus(): void {
    const open = this.contextMenu.isOpen;
    this.statusText.setText(
      open
        ? 'Menu open — 3 actions (2 available, 1 disabled)'
        : 'Right-click the Sea Fort for her options.',
    );
    this.statusText.setColor(open ? '#88ff88' : '#aabbcc');
  }

  private logEvent(msg: string): void {
    this.eventLog.push(msg);
    if (this.eventLog.length > LOG_MAX_LINES) this.eventLog.shift();
    for (const t of this.logTexts) t.destroy();
    this.logTexts = [];
    const logAnchor = resolveAnchor('log', 'center');
    const baseY = logAnchor.y + LOG_BASE_Y_OFFSET;
    for (let i = 0; i < this.eventLog.length; i++) {
      const txt = createHudText(
        this,
        GAME_W / 2,
        baseY + i * LOG_LINE_HEIGHT,
        this.eventLog[i],
        '#aabbcc',
        { fontSize: LOG_FONT_SIZE },
      ).setOrigin(0.5);
      this.logTexts.push(txt);
    }
  }

  // ── Audio ──────────────────────────────────────────────────

  /** Build the scene's `SoundManager` (null when there is no audio backend). */
  private createSoundManager(): SoundManager | null {
    if (!this.sound || typeof this.sound.play !== 'function') return null;
    const phaserSound = this.sound;
    const player: SoundPlayer = {
      play: (key: string) => {
        try { phaserSound.play(key); } catch (_) { /* ignore missing assets */ }
      },
      stop: (key: string) => {
        try { (phaserSound as unknown as { stopByKey?: (k: string) => void }).stopByKey?.(key); } catch (_) { /* ignore */ }
      },
      setVolume: (v: number) => {
        try { (phaserSound as unknown as { volume: number }).volume = v; } catch (_) { /* ignore */ }
      },
      setMute: (m: boolean) => {
        try { (phaserSound as unknown as { mute: boolean }).mute = m; } catch (_) { /* ignore */ }
      },
    };
    const manager = new SoundManager(player, { storage: null });
    manager.register(COMMON_SFX_KEYS.CARD_SWAP);
    return manager;
  }

  /** Play an SFX through the SoundManager, respecting reduced motion. */
  private playSfx(key: CommonSfxKey): void {
    if (this.reducedMotion) return;
    this.soundManager?.play(key);
  }

  // ── Coordinate mapping ─────────────────────────────────────

  /** Convert canvas-game coordinates to viewport (client) coordinates. */
  private toClient(x: number, y: number): { x: number; y: number } {
    const rect = this.game.canvas?.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    return { x: left + x, y: top + y };
  }

  /**
   * Convert viewport (client) coordinates to canvas-game coordinates — the
   * inverse of {@link toClient}.
   *
   * The rect offset handles a canvas that is not at the viewport origin; the
   * game-size / rect-size ratio handles a CSS-scaled canvas (a responsive
   * `Scale.FIT` shell), so a hold on the painted fort still hit-tests the
   * fort's game-space rectangle. A zero-sized rect (headless) falls back to a
   * 1:1 mapping.
   */
  private toGame(screenX: number, screenY: number): PixelPoint {
    const rect = this.game.canvas?.getBoundingClientRect();
    const left = rect?.left ?? 0;
    const top = rect?.top ?? 0;
    const gameSize = this.scale.gameSize;
    const scaleX = rect && rect.width > 0 ? gameSize.width / rect.width : 1;
    const scaleY = rect && rect.height > 0 ? gameSize.height / rect.height : 1;
    return { x: (screenX - left) * scaleX, y: (screenY - top) * scaleY };
  }

  // ── Teardown ───────────────────────────────────────────────

  shutdown(): void {
    // Release the canvas suppression and remove the menu overlay, so no
    // listener or DOM node survives a scene switch (AC4).
    this.contextMenu.destroy();
    this.tooltipManager.destroy();
  }
}

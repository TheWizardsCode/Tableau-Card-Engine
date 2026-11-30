/**
 * GymRegistry -- Central registry for all Gym demo scenes.
 *
 * Each Gym scene registers itself here with a key, title, and
 * description so the GymRouter scene can build a navigation surface.
 *
 * @module example-games/gym/GymRegistry
 */

/**
 * Logical subsystem a Gym scene belongs to.
 *
 * The order of groups on the router index page is driven by
 * {@link GYM_SCENE_CATEGORY_ORDER}; add a new category when a new engine
 * subsystem gains its first Gym scene (registry data change only — no
 * layout-code change).
 */
export type GymSceneCategory =
  | 'Cards & State'
  | 'UI & Layout'
  | 'Rules & Boards'
  | 'AI & Systems'
  | 'Graphics & Assets'
  | 'Storyline & Narrative';

/**
 * Display order for the grouped router index. Unknown/new categories are
 * appended in catalogue-encounter order by {@link groupGymScenesByCategory}.
 */
export const GYM_SCENE_CATEGORY_ORDER: readonly GymSceneCategory[] = [
  'Cards & State',
  'UI & Layout',
  'Rules & Boards',
  'AI & Systems',
  'Graphics & Assets',
  'Storyline & Narrative',
];

/** A single entry in the Gym scene catalogue. */
export interface GymSceneEntry {
  /** The Phaser scene key used to start the scene. */
  sceneKey: string;
  /** Short display title shown on the navigation card. */
  title: string;
  /** One-line description of what the scene demonstrates. */
  description: string;
  /** Logical group heading under which the entry is listed. */
  category: GymSceneCategory;
  /**
   * Icon slug for `public/assets/gym-icons/<iconKey>.svg`.
   * Optional: when absent the icon path falls back to the scene key.
   */
  iconKey?: string;
}

/** A group of catalogue entries sharing one `category`. */
export interface GymSceneGroup {
  /** The group heading text (the shared category). */
  category: GymSceneCategory;
  /** Entries in this group, in catalogue order. */
  entries: GymSceneEntry[];
}

/**
 * Group the catalogue by `category`, honouring `GYM_SCENE_CATEGORY_ORDER`.
 *
 * Groups with no entries are omitted. A category present in the catalogue but
 * missing from the order list is appended in catalogue-encounter order, so a
 * newly introduced group still renders without layout-code changes.
 *
 * @param catalogue  Entries to group (defaults to the full catalogue).
 */
export function groupGymScenesByCategory(
  catalogue: readonly GymSceneEntry[] = GYM_SCENE_CATALOGUE,
): GymSceneGroup[] {
  const groups: GymSceneGroup[] = [];
  const seen = new Set<GymSceneCategory>();
  for (const category of GYM_SCENE_CATEGORY_ORDER) {
    const entries = catalogue.filter((entry) => entry.category === category);
    if (entries.length > 0) {
      groups.push({ category, entries });
      seen.add(category);
    }
  }
  // Append any category the order list does not know about yet.
  const listed = GYM_SCENE_CATEGORY_ORDER as readonly string[];
  for (const entry of catalogue) {
    if (seen.has(entry.category) || listed.includes(entry.category)) continue;
    groups.push({
      category: entry.category,
      entries: catalogue.filter((e) => e.category === entry.category),
    });
    seen.add(entry.category);
  }
  return groups;
}

/**
 * Resolve the icon asset path for a catalogue entry.
 *
 * Falls back to the scene key when the entry carries no explicit
 * `iconKey` (so a missing icon pointer degrades, never crashes).
 */
export function getGymSceneIconPath(entry: GymSceneEntry): string {
  const slug = entry.iconKey ?? entry.sceneKey;
  return `assets/gym-icons/${slug}.svg`;
}

// ── Scene key constants ────────────────────────────────────

/** The router/menu scene key. */
export const GYM_ROUTER_KEY = 'GymRouterScene';

/** Deck & Seeded RNG demo scene key. */
export const GYM_DECK_RNG_KEY = 'GymDeckRngScene';

/** Hand/Pile Interaction demo scene key. */
export const GYM_HAND_PILE_KEY = 'GymHandPileScene';

/** Overlay & UI Configuration demo scene key. */
export const GYM_OVERLAY_UI_KEY = 'GymOverlayUiScene';

/** Undo/Redo Workflow demo scene key. */
export const GYM_UNDO_REDO_KEY = 'GymUndoRedoScene';

/** Transcript Recording demo scene key. */
export const GYM_TRANSCRIPT_KEY = 'GymTranscriptScene';

/** Save/Load State demo scene key. */
export const GYM_SAVE_LOAD_KEY = 'GymSaveLoadScene';

/** Audio & Feedback Configuration demo scene key. */
export const GYM_AUDIO_FEEDBACK_KEY = 'GymAudioFeedbackScene';

/** I18n / Localisation demo scene key. */
export const GYM_I18N_KEY = 'GymI18nScene';

/** AI Strategy Framework demo scene key. */
export const GYM_AI_STRATEGY_KEY = 'GymAiStrategyScene';

/** Graphics Shader Spike scene key. */
export const GYM_GRAPHICS_SHADER_SPIKE_KEY = 'GymGraphicsShaderSpikeScene';

/** Graphics Lighting Spike scene key. */
export const GYM_GRAPHICS_LIGHTING_SPIKE_KEY = 'GymGraphicsLightingSpikeScene';

/** Screen Layout Language (SLL) demo scene key. */
export const GYM_SLL_KEY = 'GymSllScene';

/** Tooltip demo scene key. */
export const GYM_TOOLTIP_KEY = 'GymTooltipScene';

/** HUD Components demo scene key. */
export const GYM_HUD_COMPONENTS_KEY = 'GymHudComponentsScene';

/** Layout Ownership demo scene key. */
export const GYM_LAYOUT_OWNERSHIP_KEY = 'GymLayoutOwnershipScene';

/** Parameterized Overlay demo scene key. */
export const GYM_PARAMETERIZED_OVERLAY_KEY = 'GymParameterizedOverlayScene';

/** SvgHelpers (SVG Rasterisation Pipeline) demo scene key. */
export const GYM_SVG_HELPERS_KEY = 'GymSvgHelpersScene';

/** DPR Resolution Comparison demo scene key. */
export const GYM_DPR_RESOLUTION_KEY = 'GymDprResolutionScene';

/** Market Offer Engine demo scene key. */
export const GYM_MARKET_OFFER_ENGINE_KEY = 'GymMarketOfferEngineScene';

/** SpatialRules (Grid + pathfinding) demo scene key. */
export const GYM_SPATIAL_RULES_KEY = 'GymSpatialRulesScene';

/** TokenPileView demo scene key. */
export const GYM_TOKEN_PILE_VIEW_KEY = 'GymTokenPileViewScene';

/** Rule Engine demo scene key. */
export const GYM_RULE_ENGINE_KEY = 'GymRuleEngineScene';

/** In-game DLC gate proof scene key. */
export const GYM_DLC_UNLOCK_KEY = 'GymDlcUnlockScene';

/** Generic story-line (branching narrative) demo scene key. */
export const GYM_STORYLINE_KEY = 'GymStorylineScene';

/** The Long Erasure (full story-line spike) scene key. */
export const GYM_LONG_ERASURE_KEY = 'GymLongErasureScene';

/** Right-click Context Menu demo scene key. */
export const GYM_CONTEXT_MENU_KEY = 'GymContextMenuScene';

// ── Registry ──────────────────────────────────────────────

/**
 * Ordered catalogue of all Gym demo scenes.
 *
 * Add new entries here when a new Gym scene is created.
 * The GymRouterScene reads this array to build navigation cards.
 */
export const GYM_SCENE_CATALOGUE: GymSceneEntry[] = [
  {
    sceneKey: GYM_DECK_RNG_KEY,
    category: 'Cards & State',
    iconKey: 'deck-rng',
    title: 'Deck & Seeded RNG',
    description:
      'Displays all 52 cards face-up in a compact grid. Shuffle with a deterministic seed to see reproducible card arrangements.',
  },
  {
    sceneKey: GYM_HAND_PILE_KEY,
    category: 'Cards & State',
    iconKey: 'hand-pile',
    title: 'Hand & Pile Interactions',
    description:
      'Move cards between hand and piles. Test legal/illegal actions and observe feedback animations.',
  },
  {
    sceneKey: GYM_OVERLAY_UI_KEY,
    category: 'UI & Layout',
    iconKey: 'overlay-ui',
    title: 'Overlay & UI Config',
    description:
      'Open and close help/settings overlays. Toggle feedback intensity and observe live UI changes.',
  },
  {
    sceneKey: GYM_STORYLINE_KEY,
    category: 'Storyline & Narrative',
    iconKey: 'storyline',
    title: 'Storyline',
    description:
      'Deal a branching narrative from the generic @story-line module: draw a card, pick an option, and watch the choice determine the next card until the chain ends.',
  },
  {
    sceneKey: GYM_LONG_ERASURE_KEY,
    category: 'Storyline & Narrative',
    iconKey: 'long-erasure',
    title: 'The Long Erasure',
    description:
      'Play a complete three-act branching narrative with a pressure clock, a resource-gated branch, a terminal abandon option and a scored reset epilogue — the full story-line spike, rendered with SLL and wired to the shared SFX stack.',
  },
  {
    sceneKey: GYM_UNDO_REDO_KEY,
    category: 'Cards & State',
    iconKey: 'undo-redo',
    title: 'Undo / Redo',
    description:
      'Execute actions, undo them, and redo them. Verify history stack semantics and boundary conditions.',
  },
  {
    sceneKey: GYM_TRANSCRIPT_KEY,
    category: 'Cards & State',
    iconKey: 'transcript',
    title: 'Transcript Recording',
    description:
      'Record a transcript of game events and inspect the captured output. Verify schema and ordering with fixed seeds.',
  },
  {
    sceneKey: GYM_SAVE_LOAD_KEY,
    category: 'Cards & State',
    iconKey: 'save-load',
    title: 'Save / Load State',
    description:
      'Save game state to persistent storage and restore it. Handle malformed payloads safely.',
  },
  {
    sceneKey: GYM_AUDIO_FEEDBACK_KEY,
    category: 'AI & Systems',
    iconKey: 'audio-feedback',
    title: 'Audio & Feedback Config',
    description:
      'Toggle mute, switch sound mappings at runtime, and adjust feedback intensity. Validate event-to-sound resolution.',
  },
  {
    sceneKey: GYM_I18N_KEY,
    category: 'UI & Layout',
    iconKey: 'i18n',
    title: 'I18n / Localisation',
    description:
      'Register locale bundles (en, fr, de), switch locales interactively, observe live UI text updates, missing-key fallback, and locale reset via the core-engine I18n module.',
  },
  {
    sceneKey: GYM_AI_STRATEGY_KEY,
    category: 'AI & Systems',
    iconKey: 'ai-strategy',
    title: 'AI Strategy Framework',
    description:
      'Define numeric AI strategies (Highest, Lowest, Random), wrap them in AiPlayer with seeded RNG, and explore pickRandom/pickBest with tie-breaking.',
  },
  {
    sceneKey: GYM_GRAPHICS_SHADER_SPIKE_KEY,
    category: 'Graphics & Assets',
    iconKey: 'shader-spike',
    title: 'Shader & Blend Spike',
    description:
      'Experimental: demonstrates sprite tinting, blend modes, and shader feasibility evaluation. Separate spike scene.',
  },
  {
    sceneKey: GYM_GRAPHICS_LIGHTING_SPIKE_KEY,
    category: 'Graphics & Assets',
    iconKey: 'lighting-spike',
    title: 'Lighting Spike',
    description:
      'Experimental: evaluates Phaser lighting pipeline for card-glow and shadow effects. Feasibility spike with fallback.',
  },
  {
    sceneKey: GYM_SLL_KEY,
    category: 'UI & Layout',
    iconKey: 'sll',
    title: 'Screen Layout Language (SLL)',
    description:
      'Parses and validates SLL JSON, maps zones/anchors to pixels across viewport+DPR profiles, and visualizes layout overlays interactively.',
  },
  {
    sceneKey: GYM_LAYOUT_OWNERSHIP_KEY,
    category: 'UI & Layout',
    iconKey: 'layout-ownership',
    title: 'Layout Ownership',
    description:
      'Demonstrates the VisibilityOwnershipController: register objects to shell/scene/shared/ungrouped groups and toggle visibility by mode.',
  },
  {
    sceneKey: GYM_TOOLTIP_KEY,
    category: 'UI & Layout',
    iconKey: 'tooltip',
    title: 'Tooltip Manager',
    description:
      'Demonstrate the shared TooltipManager in both DOM-overlay and Phaser GameObject modes. Toggle tooltips via the Settings panel.',
  },
  {
    sceneKey: GYM_HUD_COMPONENTS_KEY,
    category: 'UI & Layout',
    iconKey: 'hud-components',
    title: 'HUD Components',
    description:
      'Interact with the shared HUD component library: open/close HelpPanel, SettingsPanel, and observe depth layering and toggle controls.',
  },
  {
    sceneKey: GYM_PARAMETERIZED_OVERLAY_KEY,
    category: 'UI & Layout',
    iconKey: 'parameterized-overlay',
    title: 'Parameterized Overlay',
    description:
      'Open game-over, round-end, and confirmation overlays built with createParameterizedOverlay(). Demonstrate declarative config, button callbacks, and overlayCenterY offset positioning.',
  },
  {
    sceneKey: GYM_SVG_HELPERS_KEY,
    category: 'Graphics & Assets',
    iconKey: 'svg-helpers',
    title: 'SVG Rasterisation Pipeline',
    description:
      'Fetch SVG text from an asset URL, rasterise it to a Phaser texture at configurable sizes, verify texture caching via getOrCreateTexture, and toggle scene validity with markSceneValid/markSceneInvalid.',
  },
  {
    sceneKey: GYM_DPR_RESOLUTION_KEY,
    category: 'Graphics & Assets',
    iconKey: 'dpr-resolution',
    title: 'DPR Resolution Comparison',
    description:
      'Rasterise the same card SVG at DPR 1, 2 and 3 side by side, showing the resolved quality scale and canvas dimensions for each. Toggle a 2x zoom/crop to compare fine detail.',
  },
  {
    sceneKey: GYM_MARKET_OFFER_ENGINE_KEY,
    category: 'Rules & Boards',
    iconKey: 'market-offer',
    title: 'Market Offer Engine',
    description:
      'Create market rows with configurable slots, purchase cards, refill from a deck, and lock/unlock slots. Demonstrates the MarketOfferEngine API.',
  },
  {
    sceneKey: GYM_SPATIAL_RULES_KEY,
    category: 'Rules & Boards',
    iconKey: 'spatial-rules',
    title: 'Spatial Rules: Grid & Pathfinding',
    description:
      'Configurable grid with interactive cells, A* pathfinding with distance metrics (Manhattan/Chebyshev/Euclidean), adjacency bonus computation, and blockable cells for obstacle testing.',
  },
  {
    sceneKey: GYM_TOKEN_PILE_VIEW_KEY,
    category: 'Rules & Boards',
    iconKey: 'token-pile',
    title: 'Token Pile View',
    description:
      'Demonstrates the TokenPileView reusable component with four different renderers (simple tokens, card-back tokens, custom shapes, feudalism-style). Add/remove tokens interactively and observe live count updates.',
  },
  {
    sceneKey: GYM_RULE_ENGINE_KEY,
    category: 'Rules & Boards',
    iconKey: 'rule-engine',
    title: 'Rule Engine: LegalityResult + EconomyLedger',
    description:
      'Interactively explore the LegalityResult discriminated union pattern (legal/illegal actions) and EconomyLedger resource tracking with constraint enforcement.',
  },
  {
    sceneKey: GYM_DLC_UNLOCK_KEY,
    category: 'AI & Systems',
    iconKey: 'dlc-unlock',
    title: 'In-game DLC Gate',
    description:
      'Gate a DLC content item on the unified action-reward unlock state with the pure DlcGate helper. The content stays locked until the action is verified, then becomes reachable (locked → verified → reachable).',
  },
  {
    sceneKey: GYM_CONTEXT_MENU_KEY,
    category: 'UI & Layout',
    iconKey: 'context-menu',
    title: 'Right-Click Context Menu',
    description:
      'Right-click the Sea Fort to open the shared ContextMenuSceneController at the pointer: data-only detail lines, an ordered action list the scene derives itself, and every dismissal path (Escape, outside press, blur, hidden tab, repaint, teardown) closing without dispatching.',
  },
];

// ── Navigation helpers ──────────────────────────────────────

/**
 * Get the adjacent Gym scene key for Prev/Next navigation.
 *
 * Resolves the current scene's key against `GYM_SCENE_CATALOGUE` to find its
 * index, then returns the previous or next entry.  Wraps around at both ends
 * (first → last when going prev, last → first when going next).
 *
 * @param currentKey  The Phaser scene key of the current scene.
 * @param direction   'prev' for previous scene, 'next' for next scene.
 * @returns The scene key of the adjacent scene.
 * @throws If `currentKey` is not found in `GYM_SCENE_CATALOGUE`.
 */
export function getAdjacentGymSceneKey(
  currentKey: string,
  direction: 'prev' | 'next',
): string {
  const idx = GYM_SCENE_CATALOGUE.findIndex(
    (entry) => entry.sceneKey === currentKey,
  );
  if (idx === -1) {
    throw new Error(
      `Scene key "${currentKey}" not found in GYM_SCENE_CATALOGUE`,
    );
  }
  const count = GYM_SCENE_CATALOGUE.length;
  const offset = direction === 'prev' ? -1 : 1;
  return GYM_SCENE_CATALOGUE[
    (idx + offset + count) % count
  ].sceneKey;
}
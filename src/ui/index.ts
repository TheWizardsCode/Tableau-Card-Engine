/**
 * UI Module
 *
 * Provides reusable UI components such as buttons, menus,
 * overlays, and the shared HUD layer that can be customized
 * for different tableau card game themes.
 *
 * ## HUD Layer
 *
 * - `initHUDContainer()` on `CardGameScene` creates a shared container
 *   at depth 1000 for help/settings panels and buttons.
 * - `OverlayManager` provides lifecycle management for game-state
 *   overlays (win, loss, game-over, round-end) at depth 2000.
 * - `createOverlayBackground()` and `createParameterizedOverlay()`
 *   provide reusable overlay UI primitives.
 *
 * See docs/HUD-LAYER-MIGRATION.md for migration guide.
 *
 * ## Node tests must not import this barrel (`CG-0MVS9HBN3009HIQN`)
 *
 * This barrel is **intentionally Phaser-bearing**: it re-exports
 * `CardGameScene`, which `extends Phaser.Scene`, so importing it evaluates
 * Phaser and crashes in a plain Node unit test with
 * `ReferenceError: window is not defined` (`CG-0MVQQ2M8E003FQMZ`).
 *
 * Node/unit tests must import the **deep, Phaser-free path** instead. The
 * authoritative list of modules guaranteed importable without Phaser is the
 * node-safe manifest `src/ui/node-safe-modules.ts` (`uiNodeSafeModules`) —
 * look it up there; if a module is not listed, treat it as Phaser-bearing.
 * The promise is enforced by `scripts/check-ui-node-surface.ts`
 * (`npm run check:ui-node-surface`, wired as `prebuild`) and by
 * `tests/ui/phaser-free-imports.test.ts`.
 */
export const UI_VERSION = '0.1.0';

// Card game scene base class
export { CardGameScene, audioPathWithFallback } from './CardGameScene';

// Phase state machine
export { PhaseManager } from './PhaseManager';
export type { PhaseManagerConfig } from './PhaseManager';

// Card flip animation
export { flipCard } from './flipCard';
export type { FlipCardOptions } from './flipCard';

// Illegal move shake animation + reason toast
// (`shakeIllegalMove` renders `reason` as a transient toast independently of
// the shake branch — see docs/ui-animations.md)
export { shakeIllegalMove } from './shakeIllegalMove';
export type { ShakeIllegalMoveOptions, IllegalMoveTarget } from './shakeIllegalMove';
export { IllegalMoveToastModel } from './illegalMoveToast';
export type { IllegalMoveToastModelOptions } from './illegalMoveToast';
export {
  showIllegalMoveToast,
  dismissIllegalMoveToast,
} from './illegalMoveToastView';
export type {
  ShowIllegalMoveToastOptions,
  IllegalMoveToastHandle,
} from './illegalMoveToastView';

// Renderer-aware container clipping (GeometryMask on Canvas, Mask filter on
// WebGL — Phaser 4 removed `setMask` support in WebGL). See the module doc.
export { createContainerClip, isWebGLRenderer } from './ContainerClip';
export type { ContainerClip, ClipRect, ClipRenderer } from './ContainerClip';

// Canvas-compatible persistent card highlight (selection/target marker)
export { createCardHighlight } from './cardHighlight';
export type { CardHighlight, CardHighlightOptions } from './cardHighlight';

// Touch/pen long-press recognition (Phaser-free, injected pointer/timer seams)
export {
  createLongPressGesture,
  DEFAULT_LONG_PRESS_HOLD_MS,
  DEFAULT_LONG_PRESS_SLOP_PX,
  LONG_PRESS_SUPPRESSION_STYLES,
} from './LongPressGesture';
export type {
  LongPressGesture,
  LongPressGestureOptions,
  LongPressGesturePayload,
} from './LongPressGesture';

// Reusable drag-and-drop lifecycle module
// (extracted from Beleaguered Castle; consumed by Main Street drag-to-buy)
export {
  createDragDropManager,
  DEFAULT_DRAG_DEPTH,
  DEFAULT_SNAP_BACK_DURATION,
  DEFAULT_DRAG_DISTANCE_THRESHOLD,
} from './dragDrop';
export type {
  DragDropManager,
  DragDropManagerConfig,
  DragDropObjectConfig,
  DragDropZoneConfig,
  DragDropPayload,
  CardDragStartedPayload,
  CardDragEndedPayload,
  CardDroppedPayload,
} from './dragDrop';

// Positional movement animation
export { moveGameObject } from './moveGameObject';
export type { MoveGameObjectOptions } from './moveGameObject';

// Card deal animation
export {
  dealCard,
  DEFAULT_DEAL_DURATION,
  DEFAULT_DEAL_ARC_HEIGHT,
  DEFAULT_DEAL_EASE,
  DEAL_ARC_PEAK_PROGRESS,
  DEAL_MIN_INTERIOR_SPEED_RATIO,
  dealArcProfile,
  evaluateDealPath,
} from './dealCard';
export type { DealCardOptions, DealCardEase, DealPathGeometry, DealPathPoint } from './dealCard';

// Card place animation
export { placeCard, DEFAULT_PLACE_DURATION } from './placeCard';
export type { PlaceCardOptions } from './placeCard';

// Card discard animation
export { discardCard, DEFAULT_DISCARD_DURATION } from './discardCard';
export type { DiscardCardOptions } from './discardCard';

// Re-export shared card-event payloads from core-engine
export type {
  BaseCardEventPayload,
  CardDealtPayload,
  CardPlacedPayload,
  CardDiscardedPayload,
  CardFlippedPayload,
} from '../core-engine';

// Event / transition animation helpers
export { popTextOrIcon } from './popTextOrIcon';
export type { PopTextOrIconOptions } from './popTextOrIcon';

// Progressive narration reveal (animated prose + shared SFX, CG-0MWO7CULE001IWU1)
// See docs/ui-animations.md → revealNarration
export {
  revealNarration,
  planNarrationReveal,
  resolveNarrationSfxKey,
  resolveNarrationTextWriter,
  NARRATION_REVEAL_MS_PER_CHARACTER,
  NARRATION_REVEAL_MIN_STEP_MS,
  NARRATION_REVEAL_MAX_STEP_MS,
  NARRATION_REVEAL_MIN_TOTAL_MS,
  NARRATION_REVEAL_MAX_TOTAL_MS,
  NARRATION_REVEAL_DEFAULT_SFX,
} from './narration-reveal';
export type {
  NarrationRevealHandle,
  NarrationRevealPlan,
  NarrationRevealPlanOptions,
  NarrationRevealScheduler,
  NarrationRevealTarget,
  NarrationRevealTimer,
  NarrationSfxSelection,
  NarrationSoundPlayer,
  NarrationTextWriter,
  RevealNarrationOptions,
} from './narration-reveal';
export {
  paginateProse,
  DEFAULT_PROSE_PAGE_CHARS,
} from './prose-pagination';
export type { ProsePagination } from './prose-pagination';

// Shared keyboard navigation for choice lists and modal overlay focus
// (CG-0MWR0BKIT0084ZID; GDD G11 / gap B7). See docs/DEVELOPER.md →
// Keyboard navigation helpers.
export {
  attachChoiceNavigation,
  attachOverlayFocus,
  isManagedOverlayOpen,
  managedOverlayDepth,
  resolveChoiceKeyAction,
  resolveOverlayKeyAction,
  wrapIndex,
} from './keyboard-navigation';
export type {
  ChoiceKeyAction,
  ChoiceKeyGroups,
  ChoiceNavigationOptions,
  KeyboardSeam,
  LifecycleSeam,
  OverlayFocusable,
  OverlayFocusOptions,
  OverlayKeyAction,
  OverlayKeyModifiers,
} from './keyboard-navigation';
export { runSceneTransition } from './sceneTransition';
export type { SceneTransitionOptions, SceneTransitionMode, SceneTransitionType } from './sceneTransition';

// Act/scene exit presentation (banner + outcome + route, CG-0MWR0BJBU005TDTT)
// See docs/ui-animations.md → presentSceneExit
export {
  presentSceneExit,
  planSceneExitPresentation,
  resolveSceneExitSfxKey,
  playSceneExitSfx,
  SCENE_EXIT_STEP_MS,
  SCENE_EXIT_AUTO_ADVANCE_MS,
  SCENE_EXIT_TEXT_SEPARATOR,
  SCENE_EXIT_ACT_CLOSED_SFX,
  SCENE_EXIT_SCENE_CLOSED_SFX,
  SCENE_EXIT_PRESENTATION_DEPTH,
  SCENE_EXIT_OUTCOME_COLOURS,
} from './scene-exit-presentation';
export type {
  PresentSceneExitOptions,
  SceneExitAnchors,
  SceneExitAnchorName,
  SceneExitAnchorPoint,
  SceneExitAnchorResolver,
  SceneExitOutcome,
  SceneExitPlan,
  SceneExitPlanOptions,
  SceneExitPresentationHandle,
  SceneExitPresentationScheduler,
  SceneExitPresentationTimer,
  SceneExitSfxOptions,
  SceneExitSfxSelection,
  SceneExitSoundPlayer,
  SceneExitStep,
  SceneExitStepKey,
} from './scene-exit-presentation';

// Card layout helpers
export { layoutCardPositions } from './layoutCardPositions';
export type {
  LayoutCardPositionsOptions,
  LayoutCardPositionsResult,
} from './layoutCardPositions';

// Screen layout language (SLL)
export {
  SCREEN_LAYOUT_SCHEMA,
  validateScreenLayoutDocument,
  parseScreenLayoutDocument,
} from './screen-layout-schema';
export type {
  PixelPoint,
  PixelRect,
  NormalizedPoint,
  NormalizedRect,
  ScreenLayoutZone,
  ScreenLayoutDocument,
  ScreenLayoutValidationError,
  ScreenLayoutValidationResult,
  ScreenLayoutParseResult,
} from './screen-layout-schema';
export {
  normalizedToPixels,
  pixelToNormalized,
  getZoneRect,
  anchorPoint,
  adaptLayoutWithFallback,
  ScreenLayoutMappingError,
} from './screen-layout';
export type {
  LayoutViewport,
  ResolvedZone,
  ResolvedScreenLayout,
  ScreenLayoutIssueCode,
  ScreenLayoutIssue,
  ScreenLayoutIssueReporter,
  LegacyLayoutAdapterOptions,
} from './screen-layout';
export {
  composeResolvedLayouts,
} from './screen-layout-compose';
export type {
  ComposeResolvedLayoutsPolicy,
  ComposeResolvedLayoutsIssueCode,
  ComposeResolvedLayoutsIssue,
  ComposeResolvedLayoutsIssueReporter,
  ComposeResolvedLayoutsOptions,
} from './screen-layout-compose';

// Reduced motion utility
export { getEffectiveReducedMotion } from './ReducedMotion';

// Card game factory helper
export { createCardGame } from './createCardGame';
export type { CardGameOptions } from './createCardGame';

// Card selection helpers
export {
  createSelectionState,
  attachSelection,
  createSingleSelectionManager,
} from './selection';
export type {
  SelectionController,
  SelectionState,
  AttachSelectionOptions,
  SingleSelectionManager,
} from './selection';

export { HelpPanel, DEPTH_HELP_BUTTON } from './HelpPanel';
export type { HelpSection, HelpPanelConfig, HelpButtonPosition } from './HelpPanel';

export { HelpButton } from './HelpButton';
export type { HelpButtonConfig } from './HelpButton';

export { SettingsPanel, DEPTH_SETTINGS_BUTTON } from './SettingsPanel';
export {
  TooltipManager,
  clampTooltipToBounds,
  computeViewportTooltipPosition,
  TOOLTIP_BOUNDS_MARGIN,
  TOOLTIP_HOVER_OFFSET,
} from './Tooltip';
export type {
  TooltipRenderContext,
  PhaserTooltipRenderFn,
  TooltipManagerConfig,
  TooltipInputType,
  TooltipPosition,
  ViewportTooltipPositionOptions,
} from './Tooltip';

// Shared right-click context menu (DOM overlay + scene-lifecycle controller).
// The barrel is Phaser-bearing as a whole; Node unit specs import the deep
// path (`src/ui/ContextMenu`) — see the module doc's node-safety note.
export {
  ContextMenuView,
  ContextMenuSceneController,
  suppressCanvasContextMenu,
  computeContextMenuPosition,
} from './ContextMenu';
export type {
  ContextMenuAction,
  ContextMenuRequest,
  ContextMenuViewContent,
} from './ContextMenu';
export type {
  ExtraToggleConfig,
  SettingsPanelConfig,
  SettingsButtonPosition,
} from './SettingsPanel';

export { SettingsButton } from './SettingsButton';
export type { SettingsButtonConfig } from './SettingsButton';

export { GameSelectorScene, REGISTRY_KEY_GAMES } from './GameSelectorScene';
export type { GameEntry } from './GameSelectorScene';

// Runtime game plugin manifest parsing + core-version compatibility
export {
  parseGameManifest,
  splitByCompatibility,
  DEFAULT_ENGINE_VERSION,
} from './game-manifest';
export type {
  GameManifest,
  GameManifestEntry,
  GameManifestParseResult,
  GameManifestParseSuccess,
  GameManifestParseFailure,
  CompatibilitySplit,
  IncompatibleGame,
} from './game-manifest';

// Runtime game asset URL resolution (scoped tce-games:// scheme)
export {
  resolveGameAssetUrl,
  GameAssetUrlError,
  GAME_ASSET_URL_SCHEME,
} from './game-asset-url';
export type { GameAssetUrlErrorCode } from './game-asset-url';

// Card-pack asset URL resolution (scoped tce-packs:// scheme)
export {
  resolveCardPackAssetUrl,
  CardPackUrlError,
  CARD_PACK_URL_SCHEME,
} from './card-pack-url';
export type { CardPackUrlErrorCode } from './card-pack-url';

// Card-pack renderer loader (F6, CG-0MUZIS2VF006NY3T)
export {
  loadCardPacks,
  PACKS_DIRNAME,
  MANIFEST_FILENAME as CARD_PACK_MANIFEST_FILENAME,
  MANIFEST_ERROR_ID as CARD_PACK_MANIFEST_ERROR_ID,
} from './CardPackLoader';
export type {
  CardPackLoaderOptions,
  CardPackLoadResult,
  CardPackLoadError,
  CardPackManifestFetcher,
  CardPackCsvFetcher,
  CardPackModuleImporter,
  CardPackEntitlementResolver,
  LoadedCardPack,
  LockedCardPack,
} from './CardPackLoader';

// Card-pack entitlement read client (F6, CG-0MUZIS2VF006NY3T)
export {
  createCardPackClient,
  cardPackClientFromWindow,
  PACK_LOCK_REASON_STEAM_UNAVAILABLE,
  PACK_LOCK_REASON_BRIDGE_UNAVAILABLE,
} from './card-pack-client';
export type {
  CardPackBridge,
  CardPackClient,
  CardPackStatusRef,
  CardPackDlcCatalogLike,
  CardPackDlcCatalogEntryLike,
  PackEntitlementStateLike,
  PackEntitlementStatusLike,
} from './card-pack-client';

// Card-pack listing (F6, CG-0MUZIS2VF006NY3T)
export {
  CardPackListing,
  CARD_PACK_LISTING_LAYOUT,
  createCardPackListingState,
  toggleCardPack,
  isCardPackEnabled,
  enabledCardPackIds,
  planCardPackListing,
} from './CardPackListing';
export type {
  CardPackListingOptions,
  CardPackListingRow,
  CardPackListingState,
  CardPackListingRowLayout,
  CardPackListingLayoutPlan,
  CardPackRowState,
} from './CardPackListing';

// Version display
export {
  createVersionLabel,
  VERSION_LABEL_TEXT,
  VERSION_FONT_SIZE,
  VERSION_FONT_FAMILY,
  VERSION_COLOR,
  VERSION_ALPHA,
  VERSION_X,
  VERSION_Y,
  VERSION_DEPTH,
} from './versionDisplay';

// Shared constants
export { CARD_W, CARD_H, GAME_W, GAME_H, FONT_FAMILY } from './constants';

// Card texture helpers
export {
  rankFileName,
  cardTextureKey,
  cardFileName,
  getCardTexture,
  preloadCardAssets,
} from './CardTextureHelpers';

// Overlay system
export {
  createOverlayButton,
  OVERLAY_BUTTON_COLOR,
  OVERLAY_BUTTON_HOVER_COLOR,
  OVERLAY_BUTTON_FONT_SIZE,
} from './OverlayButton';
export type { OverlayButtonConfig } from './OverlayButton';

export { createOverlayBackground, dismissOverlay, createOverlayDialog } from './Overlay';
export type {
  OverlayBackgroundOptions,
  OverlayBoxOptions,
  OverlayResult,
  OverlayDialogOptions,
  OverlayDialogHandle,
} from './Overlay';

export { createOverlayMenuButton } from './MenuButton';
export { OverlayManager, type OverlayConfig, type OverlayType } from './OverlayManager';
export {
  createParameterizedOverlay,
  overlayCenterY,
  dismissParameterizedOverlay,
} from './ParameterizedOverlay';
export type {
  ParameterizedOverlayConfig,
  ParameterizedOverlayButton,
} from './ParameterizedOverlay';

export {
  createGameOverOverlay,
  computeAutoScaleFontSize,
} from './GameOverOverlay';
export type {
  GameOverExtraButton,
  GameOverOverlayConfig,
  GameOverOverlayResult,
} from './GameOverOverlay';

// HandView – reusable hand-of-cards display component
export { HandView } from './HandView';
export type {
  HandViewOptions,
  AddCardOptions,
  AnimateAddCardOptions,
  RemoveCardOptions,
  AnimatedSortOptions,
  HandViewEvents,
  CardReorderPayload,
  DragSourceRange,
  DragMovePayload,
  DragEndPayload,
  CardTextureResolver,
  RenderCardFn,
} from './HandView';

// PileView – reusable card-pile display component
export { PileView } from './PileView';
export type {
  PileViewOptions,
  PileViewEvents,
  CardPile,
  CardTextureResolver as PileViewCardTextureResolver,
} from './PileView';

// TokenPileView – reusable token-pile display for non-standard card models
export { TokenPileView, createSimpleTokenRenderer, createCardBackTokenRenderer } from './TokenPileView';
export type {
  TokenPileViewOptions,
  TokenPileViewEvents,
  TokenRenderer,
} from './TokenPileView';

// Hi-DPI text rendering (side-effect import for patching)
export { TEXT_DPR } from './hiDpiText';

// Scene header scaffolding
export {
  createSceneTitle,
  createSceneMenuButton,
  createSceneHeader,
  SCENE_HEADER_Y,
  SCENE_MENU_BUTTON_X,
  SCENE_TITLE_FONT_SIZE,
  SCENE_TITLE_COLOR,
  SCENE_MENU_BUTTON_FONT_SIZE,
  SCENE_MENU_BUTTON_COLOR,
  SCENE_MENU_BUTTON_HOVER_COLOR,
} from './SceneHeader';
export type {
  SceneTitleConfig,
  SceneMenuButtonConfig,
  SceneHeaderResult,
} from './SceneHeader';

// ALPHA badge (marks every surface as an unreleased ALPHA build)
export {
  createAlphaBadge,
  computeAlphaBadgeY,
  ALPHA_BADGE_LABEL,
  ALPHA_BADGE_TEXT_PREFIX,
  ALPHA_BADGE_FILL,
  ALPHA_BADGE_TEXT_COLOR,
  ALPHA_BADGE_FONT_SIZE,
  ALPHA_BADGE_HEIGHT,
  ALPHA_BADGE_PADDING_X,
  ALPHA_BADGE_CHAR_WIDTH,
  ALPHA_BADGE_MIN_Y,
  ALPHA_BADGE_OVERLAP,
  ALPHA_BADGE_DEPTH,
  ALPHA_BADGE_DEFAULT_TITLE_FONT_SIZE,
} from './AlphaBadge';
export type { AlphaBadgeConfig, AlphaBadgeResult } from './AlphaBadge';

// Shared Renderer API – container, HUD, tooltip, and button helpers
export {
  createHudContainer,
  createGameZone,
  createHudText,
  attachHudTooltipZone,
  createActionButton,
  renderCardSvg,
  applyEnsuredTexture,
  markHudTransient,
  clearTransientHud,
} from './Renderer';
export type {
  ActionButtonOptions,
  HudTextOptions,
  RenderCardSvgOptions,
  MakeTextureKeyFn,
  RequestTextureFn,
  EnsureTextureResult,
} from './Renderer';

// Debug tools registry
// @module @ui/debug/DebugToolsRegistry
export { isDevMode, resolveDebugToolDescription } from './debug/DebugToolsRegistry';
export type { DebugToolsEntry } from './debug/DebugToolsRegistry';
export {
  createToneForgeStatusTool,
  withToneForgeStatusTool,
  TONEFORGE_DEBUG_TOOL_LABEL,
  TONEFORGE_UNAVAILABLE_DESCRIPTION,
} from './debug/ToneForgeStatusTool';
export type {
  SynthIntegrationLoad,
  SynthIntegrationLoader,
  ToneForgeStatusToolOptions,
} from './debug/ToneForgeStatusTool';

// Game Events overlay + its pure, game-agnostic colour-styling helpers.
// A game declares its own palettes and passes them to
// `createGameEventLogTool`; core owns only these generic types/helpers.
export { createGameEventLogTool } from './debug/GameEventLogOverlay';
export type { GameEventLogToolOptions } from './debug/GameEventLogOverlay';
export {
  CIRCULAR_PAYLOAD_PLACEHOLDER,
  EVENT_LOG_PAYLOAD_COLOUR,
  EVENT_LOG_TAG_COLOUR,
  EVENT_LOG_TIMESTAMP_COLOUR,
  NEUTRAL_EVENT_LOG_PALETTE,
  formatEventLogEntry,
  formatEventLogName,
  formatEventLogPayload,
  formatEventLogTimestamp,
  resolveEventStyle,
  stringifyPayloadSafe,
  widestLineLength,
} from './debug/formatEventLog';
export type {
  EventLogEntry,
  EventLogPalette,
  EventLogStyle,
} from './debug/formatEventLog';

// Slider – reusable horizontal slider widget
export { Slider } from './Slider';
export type { SliderOptions } from './Slider';

// UIComponentBase – shared lifecycle for reusable UI components
export { UIComponentBase, mergeDefaults } from './UIComponentBase';

// Shared Gym scene utilities – event log, deck grid
// These helpers extract common rendering patterns from Gym demo scenes.
export {
  createEventLog,
  createDeckGrid,
} from './GymSceneUtils';
export type {
  EventLogOptions,
  EventLogResult,
  DeckGridOptions,
  DeckGridResult,
} from './GymSceneUtils';

// GymButtonBar – reusable button bar with zones and wrapping
export { GymButtonBar } from './GymButtonBar';
export type { ButtonZone, GymButtonOpts, GymButtonBarConfig } from './GymButtonBar';

// HighlightManager – reusable highlight zone manager
export { HighlightManager } from './HighlightManager';
export type { HighlightZoneConfig, HighlightStyle } from './HighlightManager';

// HintBar – shared hint/instruction text component
export { HintBar } from './HintBar';
export type { HintBarOptions } from './HintBar';

// ResourceHud – declared resource-set HUD (one labelled item per declared key)
export {
  RESOURCE_HUD_MARKERS,
  ResourceHud,
  formatResourceAmount,
  formatResourceLabel,
  readResourceBounds,
  readResourceValue,
  resolveResourceState,
} from './ResourceHud';
export type {
  ResourceHudAlign,
  ResourceHudBounds,
  ResourceHudItem,
  ResourceHudOptions,
  ResourceHudSoundPlayer,
  ResourceHudState,
  ResourceHudStyle,
} from './ResourceHud';

// Layout ownership / visibility controller
// Re-exported from core-engine for convenience: SLL consumers can import
// ownership helpers directly from the UI barrel without reaching into
// src/core-engine/.
export {
  VisibilityOwnershipController,
} from '../core-engine/VisibilityOwnership';
export type {
  VisibilityMode,
  VisibilityModeRuleSet,
  VisibilityTarget,
  VisibilityOwnershipIssue,
  VisibilityOwnershipIssueCode,
  VisibilityOwnershipIssueReporter,
  VisibilityOwnershipControllerOptions,
} from '../core-engine/VisibilityOwnership';

// Steam achievement renderer client (F6, CG-0MUNC7EXO001LITF)
export type {
  AchievementUnlockReason,
  AchievementUnlockResult,
  AchievementResyncResult,
  SteamAchievementsBridge,
  SteamAchievementsClient,
} from './steam-achievements-client';
export {
  createSteamAchievementsClient,
  createSteamAchievementSink,
  steamAchievementsClientFromWindow,
} from './steam-achievements-client';

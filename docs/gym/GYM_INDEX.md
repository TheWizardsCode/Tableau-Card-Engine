# TCE Gym -- Scene Index

This page is the centralized index for all Gym demo scenes. Each entry links to the scene's source code and describes the core-engine features it demonstrates.

## Running the Gym

```bash
npm install
npm run dev
```

Open `http://localhost:3000` and select **Gym** from the game selector. Use the router scene to navigate between demos.

## Running Tests

```bash
# Full suite (unit + browser)
npm test

# Gym unit tests only
npx vitest run tests/gym/*.test.ts

# Gym browser smoke tests only
npx vitest run --project browser tests/gym/*.browser.test.ts
```

## Router Index Layout

The router (`GymRouterScene`) presents the catalogue as a **grouped, scrollable,
icon-led directory** rather than a fixed grid:

- Entries are grouped by `GymSceneEntry.category` and rendered under category
  headings in `GYM_SCENE_CATEGORY_ORDER` order. Adding a scene to an existing
  group needs only a catalogue entry; re-grouping is a `category` change.
- Each row shows an SVG icon (`public/assets/gym-icons/<iconKey>.svg`), the
  full title, the **full untruncated description**, and an `[ Open ]`
  affordance. A missing icon degrades to a placeholder glyph.
- The content region scrolls with wheel, drag and touch input, is clipped
  through the renderer-aware `createContainerClip` helper, and shows a visible
  track bar. The page layout is declared in
  [`gym-router.layout.json`](../../example-games/gym/layouts/gym-router.layout.json)
  (SLL) — no hardcoded page pixel positions.
- The `[ Menu ]` button, title/subtitle and the **Animate Transitions** toggle
  are preserved; the fade honours the reduced-motion preference.
- Row activation owns the whole pointer gesture: a row opens only when the
  press began inside the index's scroll viewport, so the trailing release of
  the click that opened the index (the Game Selector activates on
  `pointerdown`) can never activate a row. A few pixels of drift still count
  as a click (12 px mouse / 18 px touch); a deliberate drag scrolls instead.
- Every visit starts clean: per-run state (navigation latch, scroll offset,
  rows, headings, clip, track bar) is reset in `create()`, because Phaser
  reuses the scene instance across `scene.start` — leaving and returning (e.g.
  via a demo's `[ Menu ]` button) keeps the index fully interactive.

Groups (catalogue order within each group):

| Group | Scenes |
|---|---|
| **Cards & State** | Deck & Seeded RNG, Hand & Pile Interactions, Undo / Redo, Transcript Recording, Save / Load State |
| **UI & Layout** | Overlay & UI Config, I18n / Localisation, Screen Layout Language (SLL), Layout Ownership, Tooltip Manager, HUD Components, Parameterized Overlay, Right-Click Context Menu |
| **Rules & Boards** | Market Offer Engine, Spatial Rules: Grid & Pathfinding, Token Pile View, Rule Engine: LegalityResult + EconomyLedger |
| **AI & Systems** | Audio & Feedback Config, AI Strategy Framework, In-game DLC Gate |
| **Graphics & Assets** | Shader & Blend Spike, Lighting Spike, SVG Rasterisation Pipeline, DPR Resolution Comparison |
| **Storyline & Narrative** | Storyline, The Long Erasure |

The grouping lives in [`GymRegistry.ts`](../../example-games/gym/GymRegistry.ts)
(`category` + `GYM_SCENE_CATEGORY_ORDER`, grouped by
`groupGymScenesByCategory()`), and the icon path comes from
`getGymSceneIconPath()`. Icons are original in-house CC0 artwork — see
`public/assets/CREDITS.md`.

## Demo Scenes

| Scene | Key | Core APIs | Source | Tests |
|---|---|---|---|---|
| Deck & Seeded RNG | `GymDeckRngScene` | `createStandardDeck`, `shuffleArray`, `createSeededRng` | [`scenes/GymDeckRngScene.ts`](../../example-games/gym/scenes/GymDeckRngScene.ts) | [`GymDeckRngGrid.smoke.browser.test.ts`](../../tests/gym/GymDeckRngGrid.smoke.browser.test.ts), [`GymHeadlessDeterminism.test.ts`](../../tests/gym/GymHeadlessDeterminism.test.ts) |
| Hand & Pile Interactions | `GymHandPileScene` | `Pile`, `createStandardDeck`, `createSeededRng`, `HandView.setMaxRotationDegrees`, `HandView.setSelectionLift`, `HandView.setShowPositionOutlines`, `HandView.setMaxSlots`, `HandView.setReorderEnabled` (drag-to-reorder, `cardreorder` + `sfx-card-swap`), `HandView.commitReorder` / `HandView.previewReorder` / `HandView.isPointerInHandRowBand` (external drag-manager integration), `SoundManager` | [`scenes/GymHandPileScene.ts`](../../example-games/gym/scenes/GymHandPileScene.ts) | [`GymRegistry.test.ts`](../../tests/gym/GymRegistry.test.ts), [`GymHandPile.test.ts`](../../tests/gym/GymHandPile.test.ts), [`handPileScene.animation.test.ts`](../../tests/gym/handPileScene.animation.test.ts), [`handView.reorder.test.ts`](../../tests/ui/handView.reorder.test.ts), [`gym-handpile-outlines.browser.test.ts`](../../tests/handView/gym-handpile-outlines.browser.test.ts), [`gym-handpile-reorder.browser.test.ts`](../../tests/handView/gym-handpile-reorder.browser.test.ts) |
| Overlay & UI Config | `GymOverlayUiScene` | `createOverlayBackground`, `dismissOverlay`, [`createContainerClip`](../ui/renderer-aware-clipping.md) (renderer-aware: Canvas `GeometryMask` / WebGL Mask filter) | [`scenes/GymOverlayUiScene.ts`](../../example-games/gym/scenes/GymOverlayUiScene.ts) | [`GymOverlayUiScene.browser.test.ts`](../../tests/gym/GymOverlayUiScene.browser.test.ts), [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |
| Undo / Redo | `GymUndoRedoScene` | `UndoRedoManager`, `CompoundCommand` | [`scenes/GymUndoRedoScene.ts`](../../example-games/gym/scenes/GymUndoRedoScene.ts) | [`GymUndoRedo.test.ts`](../../tests/gym/GymUndoRedo.test.ts) |
| Transcript Recording | `GymTranscriptScene` | `TranscriptRecorderBase`, `createSeededRng` | [`scenes/GymTranscriptScene.ts`](../../example-games/gym/scenes/GymTranscriptScene.ts) | [`GymTranscript.test.ts`](../../tests/gym/GymTranscript.test.ts) |
| Save / Load State | `GymSaveLoadScene` | `SaveLoadStore`, `serializeWithVersion`, `deserializeWithVersion`, `RenderTexture.saveTexture()`, `RenderTexture.snapshot()`, snapshot persistence via base64 data URL | [`scenes/GymSaveLoadScene.ts`](../../example-games/gym/scenes/GymSaveLoadScene.ts) | [`GymSaveLoad.test.ts`](../../tests/gym/GymSaveLoad.test.ts) |
| Audio & Feedback Config | `GymAudioFeedbackScene` | `SoundManager`, `GameEventEmitter`, `EventSoundMapping` | [`scenes/GymAudioFeedbackScene.ts`](../../example-games/gym/scenes/GymAudioFeedbackScene.ts) | [`GymHeadlessDeterminism.test.ts`](../../tests/gym/GymHeadlessDeterminism.test.ts) |
| Shader & Blend Spike | `GymGraphicsShaderSpikeScene` | Sprite tinting, blend modes, shader feasibility | [`scenes/GymGraphicsShaderSpikeScene.ts`](../../example-games/gym/scenes/GymGraphicsShaderSpikeScene.ts) | [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |
| Lighting Spike | `GymGraphicsLightingSpikeScene` | Point light, shadow evaluation, WebGL fallback | [`scenes/GymGraphicsLightingSpikeScene.ts`](../../example-games/gym/scenes/GymGraphicsLightingSpikeScene.ts) | [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |
| Screen Layout Language (SLL) | `GymSllScene` | `validateScreenLayoutDocument`, `parseScreenLayoutDocument`, `normalizedToPixels`, `getZoneRect`, `anchorPoint` | [`scenes/GymSllScene.ts`](../../example-games/gym/scenes/GymSllScene.ts) | [`GymSllLayout.test.ts`](../../tests/gym/GymSllLayout.test.ts), [`GymSllScene.browser.test.ts`](../../tests/gym/GymSllScene.browser.test.ts) |
| SVG Rasterisation Pipeline | `GymSvgHelpersScene` | `fetchSvgText`, `rasteriseSvgToTexture`, `getOrCreateTexture`, `makeTextureKey`, `markSceneValid`, `markSceneInvalid` | [`scenes/GymSvgHelpersScene.ts`](../../example-games/gym/scenes/GymSvgHelpersScene.ts) | [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |
| DPR Resolution Comparison | `GymDprResolutionScene` | `rasteriseSvgToTexture`, `makeTextureKey`, `MIN_QUALITY_SCALE`, `markSceneValid`, `markSceneInvalid`, SLL `anchorPoint` | [`scenes/GymDprResolutionScene.ts`](../../example-games/gym/scenes/GymDprResolutionScene.ts) | [`GymDprResolutionScene.browser.test.ts`](../../tests/gym/GymDprResolutionScene.browser.test.ts) |
| Tooltip Modes & Hover Intent | `GymTooltipScene` | `TooltipManager` (DOM + Phaser render modes, `clampTooltipToBounds`, viewport clamping), hover-intent delay (`delayMs` / `touchDelayMs`, opt-in non-zero demo so the dwell is observable by hand), `SettingsStore.getTooltips` / `setTooltips` suppression | [`scenes/GymTooltipScene.ts`](../../example-games/gym/scenes/GymTooltipScene.ts) | [`TooltipManager.test.ts`](../../tests/ui/TooltipManager.test.ts), [`TooltipManager.browser.test.ts`](../../tests/ui/TooltipManager.browser.test.ts), [`GymTooltipToggle.browser.test.ts`](../../tests/gym/GymTooltipToggle.browser.test.ts), [`GymTooltipLayout.test.ts`](../../tests/gym/GymTooltipLayout.test.ts) |
| Card Type Index & Synergy Groups *(moved)* | `GymCardIndexScene` | Main Street template getters (`getBusinessTemplates`, `getCommunitySpaceTemplates`, `getEventTemplates`, `getUpgradeTemplates`, `getStaffCardTemplates`), `buildCardTooltipInfo`, `TooltipManager`, `createOverlayDialog`, SLL `anchorPoint` — it browses the Main Street card pool, not a core feature | *Moved to the Main Street game repo* (`example-games/main-street/gym/` in `tce-main-street`; see [multi-repo architecture](../dev/multi-repo-architecture.md#4-coregame-coupling-resolution-f2)) | *Moved with the scene* (Main Street repo) |
| In-game DLC Gate | `GymDlcUnlockScene` | `createDlcGate` (`DlcGate`, `DlcUnlockReader`), `contentUnlockClientFromWindow` (F5 total read client), SLL `anchorPoint` | [`scenes/GymDlcUnlockScene.ts`](../../example-games/gym/scenes/GymDlcUnlockScene.ts) | [`DlcGate.test.ts`](../../tests/core-engine/DlcGate.test.ts), [`GymDlcUnlock.browser.test.ts`](../../tests/gym/GymDlcUnlock.browser.test.ts), [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |
| Storyline | `GymStorylineScene` | `createStorylineSystem`, `compileStorylineFromEvent`, `resolveStorylineOption`, `createPendingStorylineChoice`, `defaultStorylineUiAdapter`; authored prose (`context` column + `#says=` option outcomes) through `revealNarration`; CSV-driven catalogue + transitions (`demoCardsFromCsv`, `createDemoState`, `createDemoEngine`, `createDemoRuntime`, `startDemo`, `drawDemoCard`, `applyDemoChoice`) in [`GymStorylineDemo.ts`](../../example-games/gym/GymStorylineDemo.ts) | [`scenes/GymStorylineScene.ts`](../../example-games/gym/scenes/GymStorylineScene.ts), [`GymStorylineDemo.ts`](../../example-games/gym/GymStorylineDemo.ts) | [`GymStorylineDemo.test.ts`](../../tests/gym/GymStorylineDemo.test.ts), [`GymStorylineContent.test.ts`](../../tests/gym/GymStorylineContent.test.ts) (authored prose + frozen mechanics), [`GymStorylineScene.browser.test.ts`](../../tests/gym/GymStorylineScene.browser.test.ts) (context panel, outcome narration), [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |
| The Long Erasure | `GymLongErasureScene` | Full story-line spike: `createLongErasureRun`, `availableOptions`, `chooseOption`, `advanceClock`, `isComplete`, `runJournal`, `scoreRun` / `buildEpilogue` (all in [`GymLongErasureGame.ts`](../../example-games/gym/GymLongErasureGame.ts)); **`ResourceHud`** (declared resource-set HUD — one labelled item per key, `value / max` bounds, printed `full`/`empty`/`irreversible` markers with secondary colour cues, animated + SFX value pops, reduced-motion snap — fed from the committed episode manifest's `declared`/`labels`/`bounds`/`irreversible` and the run's values via `setResources`); SLL `anchorPoint` over [`gym-long-erasure.layout.json`](../../example-games/gym/layouts/gym-long-erasure.layout.json); `revealNarration` (authored outcome prose, animated + SFX), `paginateProse` (the `[ more… ]` narrative panel) and `presentSceneExit` (the act-boundary banner — closing act → outcome word → route ahead, from the layout's `sceneBanner` zone, `ROUND_END` on an act close, instant under reduced motion); `SoundManager` + `COMMON_SFX_KEYS`; `shakeIllegalMove` reason toast; `popTextOrIcon` score pop | [`scenes/GymLongErasureScene.ts`](../../example-games/gym/scenes/GymLongErasureScene.ts), [`GymLongErasureGame.ts`](../../example-games/gym/GymLongErasureGame.ts) | [`GymLongErasureGame.test.ts`](../../tests/gym/GymLongErasureGame.test.ts), [`GymLongErasureScene.browser.test.ts`](../../tests/gym/GymLongErasureScene.browser.test.ts), [`GymLongErasureLayout.test.ts`](../../tests/gym/GymLongErasureLayout.test.ts), [`LongErasureContent.test.ts`](../../tests/gym/LongErasureContent.test.ts) (structure + prohibited-term scan), [`LongErasureProse.test.ts`](../../tests/gym/LongErasureProse.test.ts) (prose contract on real content), [`narration-reveal.test.ts`](../../tests/ui/narration-reveal.test.ts) / [`narration-reveal.browser.test.ts`](../../tests/ui/narration-reveal.browser.test.ts), [`prose-pagination.test.ts`](../../tests/ui/prose-pagination.test.ts), [`resourceHud.test.ts`](../../tests/ui/resourceHud.test.ts) (the HUD the scene adopts), [`scene-exit-presentation.test.ts`](../../tests/ui/scene-exit-presentation.test.ts) / [`scene-exit-presentation.browser.test.ts`](../../tests/ui/scene-exit-presentation.browser.test.ts) (the act-boundary banner the scene adopts), [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |
| Right-Click Context Menu | `GymContextMenuScene` | `ContextMenuSceneController` (scene-lifecycle owner: `attach`/`show`/`dismiss`/`destroy` + canvas-scoped `suppressCanvasContextMenu`), `ContextMenuView` (DOM overlay at the pointer), `computeContextMenuPosition` (shared tooltip clamp, zero offset), `TooltipManager` (the host tooltip the controller supersedes), `popTextOrIcon` + `COMMON_SFX_KEYS` (animated-and-audible action feedback), SLL `anchorPoint` — the host half of the boundary: content and verbs stay in the scene | [`scenes/GymContextMenuScene.ts`](../../example-games/gym/scenes/GymContextMenuScene.ts) | [`GymContextMenu.browser.test.ts`](../../tests/gym/GymContextMenu.browser.test.ts), [`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) |


The Long Erasure is the full story-line spike: a three-act authored narrative
with a pressure clock, resource-gated branches, a deliberate terminal
"abandon the voyage" option and a journal-derived journey score on the reset
epilogue. Its complete game design — the scene beat sheet, economy,
presentation contract, engine-gap backlog and v1 scope — is the
[Long Erasure GDD](../design/storyline-game-gdd.md); the spike's measurements
are recorded in the [observation log](./long-erasure-observation-log.md) with
the re-measurement in the
[playtest evaluation](../design/storyline-playtest-evaluation.md). Its content
lives in
[`example-games/gym/content/long-erasure.csv`](../../example-games/gym/content/long-erasure.csv),
its rules in the Phaser-free
[`example-games/gym/GymLongErasureGame.ts`](../../example-games/gym/GymLongErasureGame.ts)
(unit-tested by `tests/gym/GymLongErasureGame.test.ts`), and the scene only
renders that state and forwards the player's choice. Every cost, extra effect
and conditional successor in that file is authored in the CSV itself
(`#cost` / `#extra` / `#when` option attributes) with no TypeScript
registration — the authoring workflow is documented in
[Authoring options in CSV](../core-engine/story-line.md#authoring-options-in-csv).

The scene renders the authored **prose** surfaces the story-line content model
carries: the beat's `context` paragraph above the options (paged behind a
visible `[ more… ]` control when it exceeds the panel budget, via
`paginateProse()`), the chosen option's `#says=` outcome narrated through
`revealNarration()`, and the terminal card's `epilogue` on the closing screen
(falling back to the pre-prose framing line when none is authored). See
[docs/ui-animations.md](../ui-animations.md#paginateprose-prose-panels).
The setting is original
and carries no third-party IP; the prohibited-term constraint is checked
mechanically by `tests/gym/LongErasureContent.test.ts`.

The Storyline demo's generic engine is documented in
[`docs/core-engine/story-line.md`](../core-engine/story-line.md) (module API,
engine/UI adapters and this demo). Its content is
[`storylines.csv`](../../example-games/gym/content/storylines.csv), which
authors a `context` paragraph on every card and a `#says=` outcome on the
first-beat options, so the demo shows the prose surfaces alongside the Long
Erasure. The scene plays that CSV directly: `GymStorylineScene` imports it with
Vite's `?raw` suffix and projects it through `demoCardsFromCsv`, so an edit made
in `npm run storylines:editor` changes the demo with no code change — there is
no hand-maintained card catalogue to keep in step. The pure draw/choice
transitions live in the Phaser-free
[`example-games/gym/GymStorylineDemo.ts`](../../example-games/gym/GymStorylineDemo.ts)
and are unit-tested by `tests/gym/GymStorylineDemo.test.ts` — the scene only
renders what those transitions return, so the demo can be verified without a
browser. A card's authored `cost` column is a **real payment**: it is shown on
the scene's card line (`Public Investment — Gain 120 coins (costs 100 coins)`)
and charged when the beat resolves, settled together with that beat's own coin
delta, so the invest branch is a +20 trade rather than an unrewarded cost.
[`GymStorylineContent.test.ts`](../../tests/gym/GymStorylineContent.test.ts)
proves the scene catalogue is the CSV projection (deltas and the beat `cost`)
and freezes the mechanics (the author-editable prose columns are deliberately
not pinned).

## Scene Navigation

All Gym demo scenes that extend `GymSceneBase` include `[ < Prev ]` and `[ Next > ]` buttons in the header bar, positioned to the right of the `[ Menu ]` button. These cycle through the `GYM_SCENE_CATALOGUE` with wrap-around navigation.

The `getAdjacentGymSceneKey()` helper in `GymRegistry.ts` provides the scene key for the previous or next scene. Unit tests in `GymSceneHeaderNavigation.test.ts` verify wrap-around behaviour and that the Router scene is excluded.

## Deterministic Headless Tests

All Gym scenes are validated by deterministic headless smoke tests in [`GymHeadlessDeterminism.test.ts`](../../tests/gym/GymHeadlessDeterminism.test.ts), which assert:

- **Seeded RNG**: Same seed produces identical shuffle/draw sequences; different seeds produce different sequences.
- **Pile lifecycle**: LIFO push/pop order, clear, isEmpty, size, peek.
- **Hand/Pile interaction**: Drawing, discarding, and recalling cards between zones with deterministic outcomes.
- **Undo/Redo**: Execute → undo → redo round-trips, compound commands, redo stack invalidation.
- **Transcript recording**: Same seed produces identical event sequences; TranscriptRecorderBase captures and finalizes correctly.
- **Sound mapping**: Event-to-sound mapping produces consistent call ordering; mute suppresses all playback.
- **Save/Load**: Round-trip with versioned serialization; version mismatch throws; missing saves return null.

## Browser Smoke Tests

[`GymSceneSmoke.browser.test.ts`](../../tests/gym/GymSceneSmoke.browser.test.ts) verifies that every Gym scene boots without errors in a headless Chromium environment and renders an active canvas.

[`GymRouterScene.browser.test.ts`](../../tests/gym/GymRouterScene.browser.test.ts) verifies the router renders one interactive entry per catalogue row under the scrollable content container, groups entries under data-driven category headings, renders full untruncated titles/descriptions, scrolls with a clamped offset and visible track bar, rasterises an SVG icon per entry, opens a row on a click (including small trackpad/touch drift) while a drag scrolls instead, stays interactive after a round-trip to a demo scene and back, ignores a pointer release that did not begin inside the index, and that all scene keys resolve to registered Phaser scenes.

[`GymSllScene.browser.test.ts`](../../tests/gym/GymSllScene.browser.test.ts) verifies the SLL scene publishes a deterministic scene-ready marker and that anchor-derived UI elements land within expected pixel ranges.

## Adding a New Scene

1. Create a new scene class in `example-games/gym/scenes/` extending `GymSceneBase`.
2. Add a scene key constant to `example-games/gym/GymRegistry.ts`.
3. Add a `GymSceneEntry` to the `GYM_SCENE_CATALOGUE` array in `GymRegistry.ts` with a `category` (one of `GYM_SCENE_CATEGORY_ORDER`) and an `iconKey`.
4. Add the icon `public/assets/gym-icons/<iconKey>.svg` and credit it in `public/assets/CREDITS.md`.
5. Export the scene class from `example-games/gym/index.ts`.
6. Register the scene in `main.ts`.
7. Add unit tests in `tests/gym/`.
8. Add a browser smoke test entry in `tests/gym/GymSceneSmoke.browser.test.ts`.
9. Add a headless deterministic test entry in `tests/gym/GymHeadlessDeterminism.test.ts` (if applicable).
10. Update this index page (add the scene to its group table above).
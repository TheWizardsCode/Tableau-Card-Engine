/**
 * Gym Shell & Router - smoke tests.
 *
 * Validates:
 *  - Gym boots without runtime errors
 *  - Scene registration integrity
 *  - GymRouterScene catalogue matches registered scenes
 *  - All Gym scenes can be started by key
 */
import { describe, expect, it } from 'vitest';
import {
  GYM_ROUTER_KEY,
  GYM_DECK_RNG_KEY,
  GYM_HAND_PILE_KEY,
  GYM_OVERLAY_UI_KEY,
  GYM_UNDO_REDO_KEY,
  GYM_TRANSCRIPT_KEY,
  GYM_SAVE_LOAD_KEY,
  GYM_AUDIO_FEEDBACK_KEY,
  GYM_I18N_KEY,
  GYM_SLL_KEY,
  GYM_LAYOUT_OWNERSHIP_KEY,
  GYM_SVG_HELPERS_KEY,
  GYM_DPR_RESOLUTION_KEY,
  GYM_AI_STRATEGY_KEY,
  GYM_TOKEN_PILE_VIEW_KEY,
  GYM_RULE_ENGINE_KEY,
  GYM_STORYLINE_KEY,
  GYM_LONG_ERASURE_KEY,
  GYM_SCENE_CATALOGUE,
  GYM_SCENE_CATEGORY_ORDER,
  getGymSceneIconPath,
  groupGymScenesByCategory,
} from '../../example-games/gym/GymRegistry';
import type { GymSceneEntry } from '../../example-games/gym/GymRegistry';

describe('GymRegistry', () => {
  it('exports valid scene keys', () => {
    expect(GYM_ROUTER_KEY).toBe('GymRouterScene');
    expect(GYM_DECK_RNG_KEY).toBe('GymDeckRngScene');
    expect(GYM_HAND_PILE_KEY).toBe('GymHandPileScene');
    expect(GYM_OVERLAY_UI_KEY).toBe('GymOverlayUiScene');
    expect(GYM_UNDO_REDO_KEY).toBe('GymUndoRedoScene');
    expect(GYM_TRANSCRIPT_KEY).toBe('GymTranscriptScene');
    expect(GYM_SAVE_LOAD_KEY).toBe('GymSaveLoadScene');
    expect(GYM_AUDIO_FEEDBACK_KEY).toBe('GymAudioFeedbackScene');
    expect(GYM_I18N_KEY).toBe('GymI18nScene');
    expect(GYM_SLL_KEY).toBe('GymSllScene');
    expect(GYM_LAYOUT_OWNERSHIP_KEY).toBe('GymLayoutOwnershipScene');
    expect(GYM_SVG_HELPERS_KEY).toBe('GymSvgHelpersScene');
    expect(GYM_DPR_RESOLUTION_KEY).toBe('GymDprResolutionScene');
    expect(GYM_AI_STRATEGY_KEY).toBe('GymAiStrategyScene');
    expect(GYM_STORYLINE_KEY).toBe('GymStorylineScene');
    expect(GYM_LONG_ERASURE_KEY).toBe('GymLongErasureScene');
  });

  it('catalogue contains all demo scene entries', () => {
    const catalogueKeys = GYM_SCENE_CATALOGUE.map((e: GymSceneEntry) => e.sceneKey);
    expect(catalogueKeys).toContain(GYM_DECK_RNG_KEY);
    expect(catalogueKeys).toContain(GYM_HAND_PILE_KEY);
    expect(catalogueKeys).toContain(GYM_OVERLAY_UI_KEY);
    expect(catalogueKeys).toContain(GYM_UNDO_REDO_KEY);
    expect(catalogueKeys).toContain(GYM_TRANSCRIPT_KEY);
    expect(catalogueKeys).toContain(GYM_SAVE_LOAD_KEY);
    expect(catalogueKeys).toContain(GYM_AUDIO_FEEDBACK_KEY);
    expect(catalogueKeys).toContain(GYM_I18N_KEY);
    expect(catalogueKeys).toContain(GYM_SLL_KEY);
    expect(catalogueKeys).toContain(GYM_LAYOUT_OWNERSHIP_KEY);
    expect(catalogueKeys).toContain(GYM_SVG_HELPERS_KEY);
    expect(catalogueKeys).toContain(GYM_DPR_RESOLUTION_KEY);
    expect(catalogueKeys).toContain(GYM_AI_STRATEGY_KEY);
    expect(catalogueKeys).toContain(GYM_TOKEN_PILE_VIEW_KEY);
    expect(catalogueKeys).toContain(GYM_RULE_ENGINE_KEY);
    expect(catalogueKeys).toContain(GYM_STORYLINE_KEY);
    expect(catalogueKeys).toContain(GYM_LONG_ERASURE_KEY);
  });

  it('catalogue entry for The Long Erasure describes the full story-line spike', () => {
    const entry = GYM_SCENE_CATALOGUE.find(
      (e: GymSceneEntry) => e.sceneKey === GYM_LONG_ERASURE_KEY,
    );
    expect(entry).toBeDefined();
    expect(entry?.title).toBe('The Long Erasure');
    expect(entry?.description.length).toBeGreaterThan(40);
  });

  it('every catalogue entry has a non-empty title and description', () => {
    for (const entry of GYM_SCENE_CATALOGUE) {
      expect(entry.title.length).toBeGreaterThan(0);
      expect(entry.description.length).toBeGreaterThan(0);
    }
  });

  it('catalogue keys are unique', () => {
    const keys = GYM_SCENE_CATALOGUE.map((e: GymSceneEntry) => e.sceneKey);
    const uniqueKeys = new Set(keys);
    expect(uniqueKeys.size).toBe(keys.length);
  });

  it('every catalogue entry declares a known category and a unique icon key', () => {
    const iconKeys = new Set<string>();
    for (const entry of GYM_SCENE_CATALOGUE) {
      expect(GYM_SCENE_CATEGORY_ORDER).toContain(entry.category);
      expect(entry.iconKey, `${entry.sceneKey} is missing iconKey`).toBeTruthy();
      expect(entry.iconKey?.length).toBeGreaterThan(0);
      // Icon keys map one-to-one onto assets — no two entries share one.
      expect(iconKeys.has(entry.iconKey as string)).toBe(false);
      iconKeys.add(entry.iconKey as string);
    }
  });

  it('groups the catalogue by category without losing or reordering entries', () => {
    const groups = groupGymScenesByCategory();

    // Every non-empty category appears exactly once, in declared order.
    const groupNames = groups.map((group) => group.category);
    expect(groupNames).toEqual(
      GYM_SCENE_CATEGORY_ORDER.filter((category) =>
        GYM_SCENE_CATALOGUE.some((entry) => entry.category === category),
      ),
    );

    // Concatenating the groups keeps every entry exactly once (grouped by
    // category, so global order is the group order, not catalogue order).
    const flattened = groups.flatMap((group) => group.entries);
    expect(flattened.length).toBe(GYM_SCENE_CATALOGUE.length);
    expect(new Set(flattened.map((entry) => entry.sceneKey))).toEqual(
      new Set(GYM_SCENE_CATALOGUE.map((entry) => entry.sceneKey)),
    );

    // Within a group, catalogue order is preserved (relative subsequence).
    const catalogueOrder = GYM_SCENE_CATALOGUE.map((entry) => entry.sceneKey);
    for (const group of groups) {
      const groupOrder = group.entries.map((entry) => entry.sceneKey);
      const indices = groupOrder.map((key) => catalogueOrder.indexOf(key));
      expect(indices).toEqual([...indices].sort((a, b) => a - b));
    }

    // Every group carries at least one entry and only that category.
    for (const group of groups) {
      expect(group.entries.length).toBeGreaterThan(0);
      for (const entry of group.entries) {
        expect(entry.category).toBe(group.category);
      }
    }
  });

  it('resolves each icon asset path from its icon key', () => {
    for (const entry of GYM_SCENE_CATALOGUE) {
      expect(getGymSceneIconPath(entry)).toBe(
        `assets/gym-icons/${entry.iconKey}.svg`,
      );
    }
  });

  it('falls back to the scene key when an entry has no icon key', () => {
    const entry: GymSceneEntry = {
      sceneKey: GYM_DECK_RNG_KEY,
      title: 'Fallback',
      description: 'No icon configured.',
      category: 'Cards & State',
    };
    expect(getGymSceneIconPath(entry)).toBe(
      `assets/gym-icons/${GYM_DECK_RNG_KEY}.svg`,
    );
  });
});
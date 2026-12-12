/**
 * Deterministic story-line manifest builder and Mermaid renderer.
 *
 * The manifest is the **view model source** for every authoring surface: a
 * flat, timestamp-free description of the story-line graph (nodes, option
 * edges, story-line ids/titles and cycles) that validates against
 * [`schemas/story-line-manifest.schema.json`](../../../schemas/story-line-manifest.schema.json).
 *
 * Determinism is a hard requirement — the committed artefacts are guarded by a
 * `--check` drift comparison. All output ordering derives from sorted card
 * ids, option declaration order and candidate index; there is no RNG,
 * timestamp or wall-clock input, so regenerating from the same content always
 * produces byte-identical output.
 *
 * Cycles are a first-class shape: they are reported and their edges are marked
 * in both the manifest and the Mermaid render, never treated as an error here
 * (the validator decides whether cycles fail a build).
 *
 * This module is Phaser-free and game-import-free.
 *
 * @module
 */

import {
  cardsFromCsv,
  compileContentOptions,
  optionSuccessorIds,
  parseCsv,
} from './csv';
import { baseIdOf, type ContentAdapter, type ContentCard } from './types';
import type { StorylineOption } from '../types';
import { findCycles } from './validate';

/**
 * Canonical repository-relative path of the generic manifest JSON schema.
 *
 * Shared by the authoring toolchain and the editor test harness so a schema
 * move is caught loudly (the derived path stops resolving) instead of silently
 * validating against a stale copy.
 */
export const DEFAULT_MANIFEST_SCHEMA_PATH = 'schemas/story-line-manifest.schema.json' as const;

// ── Manifest types ──────────────────────────────────────────

/** One ordered declarative successor rule, as it appears in the manifest. */
export interface ManifestConditionalSuccessor {
  /** Declarative condition evaluated against the current resources. */
  readonly when: {
    /** Declared resource the condition tests. */
    readonly field: string;
    /** Comparison applied between the current resource and {@link value}. */
    readonly op: '>=' | '<=' | '>' | '<' | '==';
    /** Numeric threshold the current resource is compared against. */
    readonly value: number;
  };
  /** Base card id pushed when the rule matches; `null` ends the chain. */
  readonly successorId: string | null;
}

/** One option of a choice node, as it appears in the manifest. */
export interface ManifestOption {
  /** Player-visible option label. */
  readonly label: string;
  /** Ordered candidate successor base card ids; empty means "chain ends". */
  readonly successorIds: readonly string[];
  /** Whether the card's own effect applies when the option is chosen. */
  readonly effectPolicy: 'apply' | 'skip';
  /**
   * Declared affordability cost, keyed by resource (keys sorted for
   * determinism), or `null` when the option declares none.
   */
  readonly cost: Readonly<Record<string, number>> | null;
  /**
   * Declared resource gain applied on resolution, keyed by resource (keys
   * sorted for determinism), or `null` when the option declares none.
   */
  readonly extraEffect: Readonly<Record<string, number>> | null;
  /**
   * Ordered declarative successor rules (first match wins at resolution time;
   * they consume no RNG draw). Empty when the option declares none.
   */
  readonly conditionalSuccessors: readonly ManifestConditionalSuccessor[];
}

/** One card node in the manifest. */
export interface ManifestNode {
  /** Base card id. */
  readonly id: string;
  /** Display name. */
  readonly name: string;
  /** Story-line id, or null when the card belongs to no story-line. */
  readonly storylineId: string | null;
  /** Story-line title, or null. */
  readonly storylineTitle: string | null;
  /**
   * Derived: `true` when the card presents a choice, i.e. when it has at least
   * one compiled option. Computed purely from the card's compiled options —
   * never read from a content field.
   */
  readonly isChoice: boolean;
  /** Number of options (0 for plain incidents). */
  readonly optionCount: number;
  /** Ordered option list (empty for plain incidents). */
  readonly options: readonly ManifestOption[];
  /** Human-readable effect text. */
  readonly effect: string;
  /**
   * The beat's authored situation paragraph, verbatim. Absent (never `null`)
   * when the adapter maps no prose column or the cell is blank, so content
   * without prose produces byte-identical output.
   */
  readonly context?: string | null;
  /**
   * The terminal card's authored closing prose, verbatim. Absent under the
   * same rule as {@link ManifestNode.context}.
   */
  readonly epilogue?: string | null;
  /** Adapter-provided game impact description (`''` when the adapter has none). */
  readonly impact: string;
  /** Every game-specific column for this card, keyed by CSV column name. */
  readonly fields: Readonly<Record<string, string>>;
}

/** One graph edge: an option (and candidate index) leaving a card. */
export interface ManifestEdge {
  /** Source base card id. */
  readonly from: string;
  /** Option label. */
  readonly label: string;
  /** Target base card id, or null when the chain ends. */
  readonly to: string | null;
  /** True when this edge is one of several random-branch candidates. */
  readonly random: boolean;
  /** 0-based index of this candidate within the option's candidate set. */
  readonly candidateIndex: number;
  /** True when this edge participates in a cycle. */
  readonly cycle: boolean;
  /** Whether the source card's own effect applies when this option is chosen. */
  readonly effectPolicy: 'apply' | 'skip';
}

/** The complete deterministic story-line manifest. */
export interface StorylineManifest {
  /** Manifest schema version. */
  readonly version: number;
  /** Generator provenance (deterministic — no timestamp). */
  readonly source: string;
  /** The adapter's game id. */
  readonly gameId: string;
  /** Sorted story-line ids present. */
  readonly storylineIds: readonly string[];
  /** Sorted graph nodes. */
  readonly nodes: readonly ManifestNode[];
  /** Sorted graph edges. */
  readonly edges: readonly ManifestEdge[];
  /** Detected cycles (first-class); each entry is a path of base ids. */
  readonly cycles: readonly (readonly string[])[];
}

/** Options controlling {@link buildStorylineManifest}. */
export interface ManifestBuildOptions {
  /** Overrides the deterministic `source` provenance string. */
  readonly source?: string;
}

// ── Build ───────────────────────────────────────────────────

/** Compares two strings for deterministic (codepoint) ordering. */
function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Removes duplicate base ids, keeping the first (file-order) occurrence. */
function dedupeByBaseId(
  cards: readonly ContentCard[],
  adapter: ContentAdapter,
): Map<string, ContentCard> {
  const byBase = new Map<string, ContentCard>();
  for (const card of cards) {
    const base = baseIdOf(adapter, card.id);
    if (!byBase.has(base)) byBase.set(base, card);
  }
  return byBase;
}

/**
 * Normalises a sparse declarative resource delta into a key-sorted record.
 *
 * Keys are sorted so the manifest is deterministic regardless of the order the
 * author happened to declare them, and a delta with no entries becomes `null`
 * (an authored-but-empty attribute is the same as none).
 */
function manifestResourceDelta(
  delta: Readonly<Record<string, number | undefined>> | undefined,
): Record<string, number> | null {
  if (!delta) return null;
  const keys = Object.keys(delta)
    .filter((key) => delta[key] !== undefined)
    .sort(byString);
  if (keys.length === 0) return null;
  const out: Record<string, number> = {};
  for (const key of keys) out[key] = delta[key] as number;
  return out;
}

/**
 * Copies an option's ordered conditional-successor rules into manifest form.
 *
 * Successor ids are base-id normalised through the adapter, exactly like the
 * candidate `successorIds`, so an editor can resolve every branch to a node.
 */
function manifestConditionalRules(
  option: StorylineOption<unknown>,
  adapter: ContentAdapter,
): ManifestConditionalSuccessor[] {
  return (option.conditionalSuccessors ?? []).map((rule) => ({
    when: { field: rule.when.field, op: rule.when.op, value: rule.when.value },
    successorId: rule.successorId === null ? null : baseIdOf(adapter, rule.successorId),
  }));
}

/**
 * Builds the story-line manifest from content cards.
 *
 * @param cards   Content cards (from `cardsFromCsv` or a fixture).
 * @param adapter The game content adapter.
 * @param options Build options (source provenance override).
 * @returns A deterministic manifest.
 */
export function buildStorylineManifest(
  cards: readonly ContentCard[],
  adapter: ContentAdapter,
  options: ManifestBuildOptions = {},
): StorylineManifest {
  const byBase = dedupeByBaseId(cards, adapter);
  const bases = [...byBase.keys()].sort(byString);

  const storylineIds = new Set<string>();
  const nodes: ManifestNode[] = [];
  const edges: ManifestEdge[] = [];

  for (const base of bases) {
    const card = byBase.get(base) as ContentCard;
    if (card.storylineId) storylineIds.add(card.storylineId);
    const compiledOptions = compileContentOptions(card);
    // A node is a choice node only when its compiled options branch. The flag
    // is derived from the compiled options alone, so it can never disagree
    // with `optionCount`.
    const isChoice = compiledOptions.length > 0;

    nodes.push({
      id: base,
      name: card.name,
      storylineId: card.storylineId,
      storylineTitle: card.storylineTitle,
      isChoice,
      optionCount: compiledOptions.length,
      options: compiledOptions.map((option) => ({
        label: option.label,
        successorIds: optionSuccessorIds(option, adapter),
        effectPolicy: option.effectPolicy,
        cost: manifestResourceDelta(option.cost),
        extraEffect: manifestResourceDelta(option.extraEffect),
        conditionalSuccessors: manifestConditionalRules(option, adapter),
      })),
      effect: card.effect,
      ...(card.context ? { context: card.context } : {}),
      ...(card.epilogue ? { epilogue: card.epilogue } : {}),
      impact: adapter.describeImpact ? adapter.describeImpact(card) : '',
      fields: card.fields,
    });

    for (const option of compiledOptions) {
      const targets = optionSuccessorIds(option, adapter);
      if (targets.length === 0) {
        // Terminal option: a single chain-end edge, never a dangling link.
        edges.push({
          from: base,
          label: option.label,
          to: null,
          random: false,
          candidateIndex: 0,
          cycle: false,
          effectPolicy: option.effectPolicy,
        });
        continue;
      }
      // One edge per candidate so random branches of the same option stay
      // visible; `random` + `candidateIndex` distinguish them.
      targets.forEach((to, candidateIndex) => {
        edges.push({
          from: base,
          label: option.label,
          to,
          random: targets.length > 1,
          candidateIndex,
          cycle: false,
          effectPolicy: option.effectPolicy,
        });
      });
    }
  }

  // ── Cycle detection over the choice graph ──
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    if (!edge.to) continue;
    const list = adjacency.get(edge.from) ?? [];
    list.push(edge.to);
    adjacency.set(edge.from, list);
  }
  const cycles = findCycles(adjacency)
    .map((cycle) => [...cycle].sort(byString))
    .sort((a, b) => byString(a.join('|'), b.join('|')));

  const cycleNodeSets = cycles.map((cycle) => new Set(cycle));
  const markedEdges = edges.map((edge) => {
    const to = edge.to;
    if (to === null) return edge;
    const inCycle = cycleNodeSets.some((set) => set.has(edge.from) && set.has(to));
    return inCycle ? { ...edge, cycle: true } : edge;
  });

  // Deterministic edge ordering: from, label, candidate index, target.
  markedEdges.sort((a, b) => {
    const from = byString(a.from, b.from);
    if (from !== 0) return from;
    const label = byString(a.label, b.label);
    if (label !== 0) return label;
    if (a.candidateIndex !== b.candidateIndex) return a.candidateIndex - b.candidateIndex;
    return byString(a.to ?? '', b.to ?? '');
  });

  return {
    version: 1,
    source:
      options.source ??
      `Generated from the ${adapter.gameId} content CSV via the story-line content adapter (deterministic).`,
    gameId: adapter.gameId,
    storylineIds: [...storylineIds].sort(byString),
    nodes,
    edges: markedEdges,
    cycles,
  };
}

/**
 * Builds the manifest directly from content CSV text.
 *
 * @param csvText Raw content CSV text.
 * @param adapter The game content adapter.
 * @param options Build options (source provenance override).
 * @returns A deterministic manifest.
 */
export function buildStorylineManifestFromCsv(
  csvText: string,
  adapter: ContentAdapter,
  options: ManifestBuildOptions = {},
): StorylineManifest {
  return buildStorylineManifest(cardsFromCsv(parseCsv(csvText), adapter), adapter, options);
}

/** Serialises a manifest to stable, pretty-printed JSON (trailing newline). */
export function serialiseManifest(manifest: StorylineManifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

// ── Mermaid rendering ───────────────────────────────────────

/** Escapes a card id into a Mermaid-safe node id. */
function mermaidId(base: string): string {
  return base.replace(/[^A-Za-z0-9_]/g, '_');
}

/** Returns a brief (first-sentence, length-capped) form of an effect text. */
export function briefEventDescription(effect: string, max = 64): string {
  const trimmed = effect.trim();
  if (!trimmed) return '';
  const stop = trimmed.indexOf('. ');
  const first = stop >= 0 ? trimmed.slice(0, stop + 1) : trimmed;
  return first.length <= max ? first : `${first.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Builds a multi-line node label for a diagram: name, id, brief effect text
 * and the adapter-provided impact description.
 *
 * @param node The manifest node.
 * @returns The `<br/>`-joined label.
 */
export function nodeLabel(node: ManifestNode): string {
  const lines = [node.name, node.id];
  const brief = briefEventDescription(node.effect);
  if (brief) lines.push(brief);
  if (node.impact) lines.push(node.impact);
  return lines.join('<br/>');
}

/**
 * Describes a node's game impact (`''` when the adapter supplies none).
 *
 * @param node The manifest node.
 * @returns The impact description, or `''`.
 */
export function describeEventImpact(node: ManifestNode): string {
  return node.impact;
}

/**
 * Renders a declarative resource delta as `coins 5, goodwill 1`.
 *
 * Keys keep the record's own (sorted) order, so the text is deterministic and
 * a diff against the manifest stays readable.
 *
 * @param delta The delta record (or `null` when the option declares none).
 * @returns The readable delta, or `''`.
 */
export function describeResourceDelta(
  delta: Readonly<Record<string, number>> | null,
): string {
  if (!delta) return '';
  return Object.keys(delta)
    .map((key) => `${key} ${delta[key]}`)
    .join(', ');
}

/**
 * Describes an option's declarative price, extra effect and conditional
 * branches in one concise annotation for an authoring surface.
 *
 * Only what the option actually declares is included: a plain option renders
 * `''`, so a surface can append the annotation unconditionally.
 *
 * @param option   The manifest option.
 * @param nameById Display names for successor ids (falls back to the id).
 * @returns The ` · `-joined annotation, or `''`.
 */
export function describeOptionModifiers(
  option: ManifestOption,
  nameById: ReadonlyMap<string, string>,
): string {
  const parts: string[] = [];
  const cost = describeResourceDelta(option.cost);
  if (cost) parts.push(`cost ${cost}`);
  const extraEffect = describeResourceDelta(option.extraEffect);
  if (extraEffect) parts.push(`+${extraEffect}`);
  for (const rule of option.conditionalSuccessors) {
    const target = rule.successorId
      ? (nameById.get(rule.successorId) ?? rule.successorId)
      : 'chain ends';
    parts.push(`when ${rule.when.field} ${rule.when.op} ${rule.when.value} → ${target}`);
  }
  return parts.join(' · ');
}

/**
 * Describes how a card routes through its options (apply/skip and successor),
 * or that it resolves immediately when it has no choice.
 *
 * @param node     The node.
 * @param edges    All manifest edges (filtered to this node's outgoing edges).
 * @param nameById Display names for successor ids.
 * @returns A readable routing summary.
 */
export function describeChoiceRouting(
  node: ManifestNode,
  edges: readonly ManifestEdge[],
  nameById: ReadonlyMap<string, string>,
): string {
  const outgoing = edges.filter((edge) => edge.from === node.id);
  if (outgoing.length === 0) return 'Resolves immediately (no choice)';
  return outgoing
    .map((edge) => {
      const action = edge.effectPolicy === 'apply' ? 'effect applies' : 'effect skipped';
      const target = edge.to ? (nameById.get(edge.to) ?? edge.to) : 'chain ends';
      return `${edge.label}: ${action} → ${target}`;
    })
    .join(' · ');
}

/**
 * Renders the story-line graph as a Mermaid flowchart.
 *
 * Choice cards render as diamonds, plain incidents as rounded rectangles.
 * Random-branch candidate edges render dotted, cycle edges thickened (`==>`),
 * and terminal options get an explicit `end` node so the shape is visible.
 * Deterministic: node and edge order follow the manifest's sorted order.
 *
 * @param manifest The manifest to render.
 * @returns Mermaid flowchart text (trailing newline).
 */
export function renderMermaid(manifest: StorylineManifest): string {
  const lines: string[] = [];
  lines.push('%%{ init: { "flowchart": { "curve": "basis" } } }%%');
  lines.push('flowchart TD');

  for (const node of manifest.nodes) {
    const id = mermaidId(node.id);
    const label = nodeLabel(node);
    if (node.isChoice) {
      lines.push(`  ${id}{"${label}"}`);
    } else {
      lines.push(`  ${id}("${label}")`);
    }
  }
  lines.push('');

  for (const edge of manifest.edges) {
    const arrow = edge.cycle ? '==>' : edge.random ? '-.->' : '-->';
    const from = mermaidId(edge.from);
    if (edge.to) {
      lines.push(`  ${from} ${arrow}|${edge.label}| ${mermaidId(edge.to)}`);
    } else {
      const endId = `${from}_${edge.label.replace(/[^A-Za-z0-9_]/g, '_')}_end`;
      lines.push(`  ${endId}(["end"])`);
      lines.push(`  ${from} ${arrow}|${edge.label}| ${endId}`);
    }
  }

  if (manifest.cycles.length > 0) {
    lines.push('');
    lines.push('  %% Intentional cycle(s):');
    for (const cycle of manifest.cycles) {
      lines.push(`  %% ${cycle.join(' -> ')} -> ${cycle[0]}`);
    }
  }

  lines.push('');
  return lines.join('\n');
}

// ── Per-storyline views ─────────────────────────────────────

/**
 * Restricts a manifest to a single story-line's cards, edges and cycles.
 *
 * Used to render one readable diagram per story-line instead of the combined
 * graph. Edges are kept when both endpoints are members (a terminal edge from
 * a member is kept — it has no target to reject).
 *
 * @param manifest    The full manifest.
 * @param storylineId The story-line id to keep.
 * @returns A manifest containing only that story-line.
 */
export function filterManifestByStoryline(
  manifest: StorylineManifest,
  storylineId: string,
): StorylineManifest {
  const nodeIds = new Set(
    manifest.nodes
      .filter((node) => node.storylineId === storylineId)
      .map((node) => node.id),
  );
  return {
    ...manifest,
    storylineIds: [storylineId],
    nodes: manifest.nodes.filter((node) => nodeIds.has(node.id)),
    edges: manifest.edges.filter(
      (edge) => nodeIds.has(edge.from) && (edge.to === null || nodeIds.has(edge.to)),
    ),
    cycles: manifest.cycles.filter((cycle) => cycle.every((id) => nodeIds.has(id))),
  };
}

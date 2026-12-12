/**
 * Story-line manifest and Mermaid rendering tests.
 *
 * The manifest is the editor's view-model source and its committed artefacts
 * are drift-guarded, so the important properties are: the documented shape,
 * byte-identical determinism (including input-order independence), cycle
 * marking, per-story-line filtering, and agreement between the generator and
 * the committed artefacts / JSON schema.
 *
 * @module
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import Ajv from 'ajv';
import { afterAll, describe, expect, it } from 'vitest';

import { GYM_CONTENT_ADAPTER } from '../../../src/story-line/content/adapters';
import { cardsFromCsv, parseCsv } from '../../../src/story-line/content/csv';
import {
  briefEventDescription,
  buildStorylineManifest,
  buildStorylineManifestFromCsv,
  describeChoiceRouting,
  describeEventImpact,
  describeOptionModifiers,
  filterManifestByStoryline,
  nodeLabel,
  renderMermaid,
  serialiseManifest,
} from '../../../src/story-line/content/manifest';
import { runStorylineGraphCli } from '../../../scripts/storyline-graph';
import { TAVERN_CONTENT_ADAPTER, PROSE_CONTENT_ADAPTER } from './fixture-adapter';
import {
  GYM_CONTENT_PATH,
  MANIFEST_SCHEMA_PATH,
  makeTempDir,
  readFixture,
  readProseFixture,
  readText,
  captureOutput,
} from './test-support';

const gymManifest = buildStorylineManifestFromCsv(
  readText(GYM_CONTENT_PATH),
  GYM_CONTENT_ADAPTER,
);

const tempDir = makeTempDir();
afterAll(() => tempDir.cleanup());

describe('buildStorylineManifest', () => {
  it('produces the documented node/edge/story-line shape', () => {
    expect(gymManifest.version).toBe(1);
    expect(gymManifest.gameId).toBe('gym');
    expect(gymManifest.storylineIds).toEqual(['gym-story']);
    expect(gymManifest.cycles).toEqual([]);

    expect(gymManifest.nodes.map((node) => node.id)).toEqual([
      'gym-story-end',
      'gym-story-ignore',
      'gym-story-invest',
      'gym-story-start',
    ]);

    const start = gymManifest.nodes.find((node) => node.id === 'gym-story-start');
    // The authored prose columns are read off the card under test (a content
    // edit may change them); everything else here is structure or mechanics.
    const startCard = cardsFromCsv(
      parseCsv(readText(GYM_CONTENT_PATH)),
      GYM_CONTENT_ADAPTER,
    ).find((card) => card.id === 'gym-story-start');
    expect(startCard, 'gym-story-start is in the content').toBeDefined();
    expect(start).toMatchObject({
      name: startCard!.name,
      effect: startCard!.effect,
      storylineId: 'gym-story',
      storylineTitle: 'Gym Storyline',
      isChoice: true,
      optionCount: 2,
      impact: '−50 coins',
    });
    // The shipped demo authors the full declarative surface on `Invest`:
    // a price, an extra effect and a state-gated branch over the candidate.
    expect(start?.options).toEqual([
      {
        label: 'Invest',
        successorIds: ['gym-story-invest'],
        effectPolicy: 'apply',
        cost: { coins: 5 },
        extraEffect: { reputation: 2 },
        conditionalSuccessors: [
          { when: { field: 'coins', op: '>=', value: 100 }, successorId: 'gym-story-end' },
        ],
      },
      {
        label: 'Ignore',
        successorIds: ['gym-story-ignore'],
        effectPolicy: 'apply',
        cost: null,
        extraEffect: null,
        conditionalSuccessors: [],
      },
    ]);

    const end = gymManifest.nodes.find((node) => node.id === 'gym-story-end');
    expect(end).toMatchObject({ isChoice: false, optionCount: 0, impact: '+60 reputation' });

    // One edge per candidate; terminal options become a null-target edge.
    expect(gymManifest.edges).toHaveLength(6);
    expect(gymManifest.edges.filter((edge) => edge.to === null)).toHaveLength(2);
    expect(
      gymManifest.edges.filter((edge) => edge.from === 'gym-story-start').map((edge) => [
        edge.label,
        edge.to,
        edge.random,
      ]),
    ).toEqual([
      ['Ignore', 'gym-story-ignore', false],
      ['Invest', 'gym-story-invest', false],
    ]);
  });

  it('derives the choice flag from the compiled options alone', () => {
    for (const node of gymManifest.nodes) {
      expect(node.isChoice, `node ${node.id} choice flag`).toBe(node.options.length > 0);
      expect(node.isChoice).toBe(node.optionCount > 0);
    }
    // The generated shape carries the derived flag, never a content field.
    expect(gymManifest.nodes.find((node) => node.id === 'gym-story-start')?.isChoice).toBe(true);
    expect(gymManifest.nodes.find((node) => node.id === 'gym-story-end')?.isChoice).toBe(false);
  });

  it('marks random candidate branches', () => {
    const csv = [
      'id,name,effect,options,storylineId,storylineTitle,trigger,cost,coinDelta,reputationDelta',
      'evt-a,Event A,Text,"Gamble|evt-b,evt-c",arc,Arc,Incident,0,0,0',
      'evt-b,Event B,Text,,arc,Arc,Incident,0,0,0',
      'evt-c,Event C,Text,,arc,Arc,Incident,0,0,0',
    ].join('\n');
    const manifest = buildStorylineManifestFromCsv(`${csv}\n`, GYM_CONTENT_ADAPTER);
    const branches = manifest.edges.filter((edge) => edge.from === 'evt-a');
    expect(branches.map((edge) => [edge.to, edge.random, edge.candidateIndex])).toEqual([
      ['evt-b', true, 0],
      ['evt-c', true, 1],
    ]);
  });

  it('is deterministic and independent of input card order', () => {
    const first = serialiseManifest(gymManifest);
    const second = serialiseManifest(
      buildStorylineManifestFromCsv(readText(GYM_CONTENT_PATH), GYM_CONTENT_ADAPTER),
    );
    expect(second).toBe(first);

    const reversed = cardsFromCsv(parseCsv(readText(GYM_CONTENT_PATH)), GYM_CONTENT_ADAPTER).reverse();
    expect(serialiseManifest(buildStorylineManifest(reversed, GYM_CONTENT_ADAPTER))).toBe(first);
  });

  it('records cycles as a first-class shape and marks their edges', () => {
    const manifest = buildStorylineManifestFromCsv(
      readFixture('tavern-cycle.csv'),
      TAVERN_CONTENT_ADAPTER,
    );
    expect(manifest.cycles).toEqual([['tav-loop-a', 'tav-loop-b']]);
    expect(manifest.edges.every((edge) => edge.cycle)).toBe(true);
    expect(manifest.edges.map((edge) => edge.label).sort()).toEqual(['Again', 'Back']);
  });
});

describe('filterManifestByStoryline', () => {
  it('keeps only the requested story-line nodes, edges and cycles', () => {
    const filtered = filterManifestByStoryline(gymManifest, 'gym-story');
    expect(filtered.storylineIds).toEqual(['gym-story']);
    expect(filtered.nodes).toHaveLength(gymManifest.nodes.length);
    expect(filtered.edges).toHaveLength(gymManifest.edges.length);
    expect(filtered.cycles).toEqual([]);
  });

  it('returns an empty graph for an unknown story-line', () => {
    const filtered = filterManifestByStoryline(gymManifest, 'no-such-arc');
    expect(filtered.nodes).toEqual([]);
    expect(filtered.edges).toEqual([]);
    expect(filtered.storylineIds).toEqual(['no-such-arc']);
  });
});

describe('authored prose in the manifest', () => {
  const manifest = buildStorylineManifestFromCsv(
    readProseFixture('prose-basic.csv'),
    PROSE_CONTENT_ADAPTER,
  );

  it('carries the authored context and epilogue verbatim on the node', () => {
    const open = manifest.nodes.find((node) => node.id === 'prose-open');
    expect(open?.context).toBe(
      'You step off the last coach of the evening. The harbour is quiet, but the lamps are lit, and someone has left a note under your door: "Do not take the morning boat."',
    );
    expect(open?.epilogue).toBeUndefined();

    const end = manifest.nodes.find((node) => node.id === 'prose-end');
    expect(end?.epilogue).toBe(
      'The boat slips its mooring before you have found a seat. Behind you the lamps go out one by one; by the time you look again, the town is not there.',
    );
    expect(end?.context).toBeUndefined();
  });

  it('adds no prose keys when the adapter maps no prose column', () => {
    const tavernManifest = buildStorylineManifestFromCsv(
      readFixture('tavern-storylines.csv'),
      TAVERN_CONTENT_ADAPTER,
    );
    for (const node of tavernManifest.nodes) {
      expect('context' in node, `node ${node.id}`).toBe(false);
      expect('epilogue' in node, `node ${node.id}`).toBe(false);
    }
  });

  it('carries the Gym demo’s authored context, since that adapter opted in', () => {
    const start = gymManifest.nodes.find((node) => node.id === 'gym-story-start');
    expect(start?.context).toContain('The town meets in the hall above the market');
  });

  it('validates a prose-bearing manifest against the schema', () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validate = ajv.compile(JSON.parse(readText(MANIFEST_SCHEMA_PATH)));
    expect(validate(JSON.parse(serialiseManifest(manifest)))).toBe(true);
    expect(validate.errors).toBeNull();
  });
});

describe('declarative option modifiers', () => {
  const MODIFIER_COLUMNS =
    'id,name,effect,options,storylineId,storylineTitle,trigger,cost,coinDelta,reputationDelta';
  const modifierCsv = [
    MODIFIER_COLUMNS,
    'evt-a,Event A,Text,"Buy|evt-b#cost=goods:1,coins:5#extra=reputation:2#when=coins>=10>evt-c;Leave|",arc,Arc,Incident,0,0,0',
    'evt-b,Event B,Text,,arc,Arc,Incident,0,0,0',
    'evt-c,Event C,Text,,arc,Arc,Incident,0,0,0',
  ].join('\n');

  const modifierManifest = buildStorylineManifestFromCsv(
    `${modifierCsv}\n`,
    GYM_CONTENT_ADAPTER,
  );

  it('exports cost, extraEffect and conditionalSuccessors for a compiled option', () => {
    const node = modifierManifest.nodes.find((candidate) => candidate.id === 'evt-a');
    expect(node, 'evt-a is in the fixture content').toBeDefined();
    expect(node?.options).toEqual([
      {
        label: 'Buy',
        successorIds: ['evt-b'],
        effectPolicy: 'apply',
        cost: { coins: 5, goods: 1 },
        extraEffect: { reputation: 2 },
        conditionalSuccessors: [
          { when: { field: 'coins', op: '>=', value: 10 }, successorId: 'evt-c' },
        ],
      },
      {
        label: 'Leave',
        successorIds: [],
        effectPolicy: 'apply',
        cost: null,
        extraEffect: null,
        conditionalSuccessors: [],
      },
    ]);
  });

  it('sorts delta keys so output does not depend on declaration order', () => {
    const reversed = modifierCsv.replace('goods:1,coins:5', 'coins:5,goods:1');
    const manifest = buildStorylineManifestFromCsv(`${reversed}\n`, GYM_CONTENT_ADAPTER);
    const buy = manifest.nodes
      .find((node) => node.id === 'evt-a')
      ?.options.find((option) => option.label === 'Buy');
    expect(Object.keys(buy?.cost ?? {})).toEqual(['coins', 'goods']);
    expect(serialiseManifest(manifest)).toBe(serialiseManifest(modifierManifest));
  });

  it('base-id normalises a conditional successor id like the candidate list', () => {
    const instanceAdapter = {
      ...GYM_CONTENT_ADAPTER,
      baseId: (id: string) => id.replace(/-\d+$/, ''),
    };
    const csv = [
      MODIFIER_COLUMNS,
      'evt-a,Event A,Text,"Go|evt-b-2#when=coins>=10>evt-c-3",arc,Arc,Incident,0,0,0',
      'evt-b,Event B,Text,,arc,Arc,Incident,0,0,0',
      'evt-c,Event C,Text,,arc,Arc,Incident,0,0,0',
    ].join('\n');
    const manifest = buildStorylineManifestFromCsv(`${csv}\n`, instanceAdapter);
    const go = manifest.nodes
      .find((node) => node.id === 'evt-a')
      ?.options.find((option) => option.label === 'Go');
    expect(go?.successorIds).toEqual(['evt-b']);
    expect(go?.conditionalSuccessors).toEqual([
      { when: { field: 'coins', op: '>=', value: 10 }, successorId: 'evt-c' },
    ]);
  });

  it('describes the modifiers for an editor annotation', () => {
    const node = modifierManifest.nodes.find((candidate) => candidate.id === 'evt-a');
    const buy = node?.options.find((option) => option.label === 'Buy');
    const nameById = new Map(modifierManifest.nodes.map((item) => [item.id, item.name]));
    expect(buy && describeOptionModifiers(buy, nameById)).toBe(
      'cost coins 5, goods 1 · +reputation 2 · when coins >= 10 → Event C',
    );

    const leave = node?.options.find((option) => option.label === 'Leave');
    expect(leave && describeOptionModifiers(leave, nameById)).toBe('');
  });
});

describe('rendering helpers', () => {
  it('renders choice cards as diamonds, plain cards as rounded boxes and terminal ends', () => {
    const mermaid = renderMermaid(gymManifest);
    const start = gymManifest.nodes.find((node) => node.id === 'gym-story-start');
    expect(start, 'gym-story-start is in the manifest').toBeDefined();
    expect(mermaid).toContain('flowchart TD');
    // The label carries the authored name; the shape is the structural claim.
    expect(mermaid).toContain(`gym_story_start{"${start!.name}<br/>gym-story-start`);
    expect(mermaid).toMatch(/gym_story_end\("/);
    expect(mermaid).toContain('gym_story_start -->|Invest| gym_story_invest');
    expect(mermaid).toContain('_end(["end"])');
    expect(mermaid).not.toContain('Intentional cycle');
  });

  it('marks cycle edges with a thickened arrow and lists the cycle', () => {
    const manifest = buildStorylineManifestFromCsv(
      readFixture('tavern-cycle.csv'),
      TAVERN_CONTENT_ADAPTER,
    );
    const mermaid = renderMermaid(manifest);
    expect(mermaid).toContain('tav_loop_a ==>|Again| tav_loop_b');
    expect(mermaid).toContain('%% Intentional cycle(s):');
    expect(mermaid).toContain('%% tav-loop-a -> tav-loop-b -> tav-loop-a');
  });

  it('builds a node label from the name, id, brief effect and impact', () => {
    const node = gymManifest.nodes.find((entry) => entry.id === 'gym-story-start');
    expect(node, 'gym-story-start is in the manifest').toBeDefined();
    // The composition is the contract; the parts are read off the node, so an
    // author's rename or rewritten effect prose cannot break this assertion.
    expect(nodeLabel(node!).split('<br/>')).toEqual([
      node!.name,
      node!.id,
      briefEventDescription(node!.effect),
      describeEventImpact(node!),
    ]);
    // The impact is a mechanics figure, not prose: still pinned.
    expect(describeEventImpact(node!)).toBe('−50 coins');
  });

  it('truncates a long effect at the first sentence or the length cap', () => {
    expect(briefEventDescription('Short effect')).toBe('Short effect');
    expect(briefEventDescription('First sentence. Second sentence.')).toBe('First sentence.');
    expect(briefEventDescription('x'.repeat(80))).toHaveLength(64);
    expect(briefEventDescription('x'.repeat(80)).endsWith('…')).toBe(true);
    expect(briefEventDescription('   ')).toBe('');
  });

  it('describes choice routing, including a chain-end option', () => {
    const nameById = new Map(gymManifest.nodes.map((node) => [node.id, node.name]));
    const invest = gymManifest.nodes.find((node) => node.id === 'gym-story-invest');
    const routing = invest
      ? describeChoiceRouting(invest, gymManifest.edges, nameById)
      : '';
    expect(routing).toBe(
      'Celebrate: effect applies → Transport Infrastructure · Double down: effect applies → chain ends',
    );

    const end = gymManifest.nodes.find((node) => node.id === 'gym-story-end');
    expect(end && describeChoiceRouting(end, gymManifest.edges, nameById)).toBe(
      'Resolves immediately (no choice)',
    );
  });
});

describe('manifest JSON schema', () => {
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(JSON.parse(readText(MANIFEST_SCHEMA_PATH)));

  it('accepts the generated manifest', () => {
    expect(validate(JSON.parse(serialiseManifest(gymManifest)))).toBe(true);
    expect(validate.errors).toBeNull();
  });

  it('rejects a manifest missing a required node field', () => {
    const broken = JSON.parse(serialiseManifest(gymManifest));
    delete broken.nodes[0].impact;
    expect(validate(broken)).toBe(false);
  });

  it('accepts declarative option modifiers and rejects a malformed rule', () => {
    const csv = [
      'id,name,effect,options,storylineId,storylineTitle,trigger,cost,coinDelta,reputationDelta',
      'evt-a,Event A,Text,"Buy|evt-b#cost=coins:5#extra=reputation:2#when=coins>=10>evt-c",arc,Arc,Incident,0,0,0',
      'evt-b,Event B,Text,,arc,Arc,Incident,0,0,0',
      'evt-c,Event C,Text,,arc,Arc,Incident,0,0,0',
    ].join('\n');
    const manifest = JSON.parse(
      serialiseManifest(buildStorylineManifestFromCsv(`${csv}\n`, GYM_CONTENT_ADAPTER)),
    );
    expect(validate(manifest)).toBe(true);
    expect(validate.errors).toBeNull();

    delete manifest.nodes[0].options[0].conditionalSuccessors[0].when;
    expect(validate(manifest)).toBe(false);
  });
});

describe('storyline-graph CLI', () => {
  it('reports the committed Gym manifest as up to date (--check)', () => {
    const { code, stdout } = captureOutput(() =>
      runStorylineGraphCli(['--format', 'json', '--csv', GYM_CONTENT_PATH, '--check']),
    );
    expect(code).toBe(0);
    expect(stdout).toContain('is up to date');
  });

  it('reports the committed Gym Mermaid artefact as up to date (--check)', () => {
    const { code } = captureOutput(() =>
      runStorylineGraphCli(['--format', 'mermaid', '--csv', GYM_CONTENT_PATH, '--check']),
    );
    expect(code).toBe(0);
  });

  it('detects drift against a differing artefact', () => {
    const out = join(tempDir.path, 'drifted.json');
    writeFileSync(out, '{"version": 1}\n', 'utf-8');
    const { code, stderr } = captureOutput(() =>
      runStorylineGraphCli(['--format', 'json', '--csv', GYM_CONTENT_PATH, '--out', out, '--check']),
    );
    expect(code).toBe(1);
    expect(stderr).toContain('drift detected');
  });

  it('fails --check when the committed artefact is missing', () => {
    const { code, stderr } = captureOutput(() =>
      runStorylineGraphCli([
        '--format',
        'json',
        '--csv',
        GYM_CONTENT_PATH,
        '--out',
        join(tempDir.path, 'absent.json'),
        '--check',
      ]),
    );
    expect(code).toBe(1);
    expect(stderr).toContain('missing committed artefact');
  });

  it('writes the artefact when --check is absent', () => {
    const out = join(tempDir.path, 'written.json');
    const { code } = captureOutput(() =>
      runStorylineGraphCli(['--format', 'json', '--csv', GYM_CONTENT_PATH, '--out', out]),
    );
    expect(code).toBe(0);
    expect(readText(out)).toBe(serialiseManifest(gymManifest));
  });

  it('rejects an unknown adapter id and prints usage for --help', () => {
    const bad = captureOutput(() =>
      runStorylineGraphCli(['--game', 'nope', '--csv', GYM_CONTENT_PATH]),
    );
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('unknown --game');

    const help = captureOutput(() => runStorylineGraphCli(['--help']));
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('storyline-graph');
  });
});

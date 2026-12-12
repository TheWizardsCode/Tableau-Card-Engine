# Story-line Editor — developer and content-designer walkthrough

The **story-line editor** is a local, plain-DOM authoring tool for the
branching story-line mechanic. It loads a game's content CSV through a
**content adapter**, renders the arc as an interactive graph, and lets a
content designer make **guided, validated edits** — rename a card, retarget a
successor, add a card, regroup a story-line — without touching CSV internals.

It is part of the core authoring toolkit
([`src/story-line/content/`](../../src/story-line/content/) and
[`src/story-line/editor/`](../../src/story-line/editor/)) and is **not** a
shipped game feature: it has its own Vite root and config
(`tools/storyline-editor/`, `vite.editor.config.ts`), is excluded from the
production game and Electron builds (asserted by
`tests/story-line/editor/build-exclusion.test.ts`), and adds no runtime
dependency.

See also:

- [Core: Generic Story-Line System](../core-engine/story-line.md) — the runtime
  and authoring seams this tool drives (adapter contract, validator codes,
  manifest shape, author API).
- [The Long Erasure GDD — writer content pipeline](../design/storyline-game-gdd.md#29-writer-content-pipeline-csv-authoring-and-the-review-gate)
  — the writer-facing gate this tool sits inside: the column table, the worked
  rows, the validator/guard/artefact sequence and who signs off.
- `tests/story-line/editor/` — the viewer and round-trip browser tests that pin
  everything documented below.

---

## 1. Quick start (Gym content)

From the core repo root:

```bash
npm run storylines:editor
```

This serves the Gym demo content
(`example-games/gym/content/storylines.csv`) on `http://127.0.0.1:5174`
(loopback by default). Stop it with `Ctrl-C`.

To expose the editor beyond this machine, run it with a **valueless** `--host` —
following Vite's own convention, a bare `--host` binds all interfaces
(`0.0.0.0`) instead of failing:

```bash
npm run storylines:editor -- --host
```

On startup the CLI prints **every resolved URL** (Vite's `server.resolvedUrls`):
the local/loopback URL(s) always, plus each network URL when a non-loopback
interface was bound, so an operator who ran `--host` can copy the LAN/Tailscale
address into their browser. A non-loopback bind also prints a warning that the
tool is reachable from the network and can write the loaded content CSV (it has
no authentication) — binding `0.0.0.0` is a deliberate, visible choice, not a
silent default.

```bash
npm run storylines:editor -- --help        # all flags and exit codes
```

The command exits `0` when the server is up (and on `--help`), and `1` on a bad
option, an unknown adapter, unreadable content or a host failure.

## 2. What the editor surfaces

Three surfaces share one conservative workflow — **draft, preview, apply,
discard**:

| Surface | Purpose |
|---|---|
| **Viewer** | The manifest-driven graph: one block per story-line group (a large group wraps into side-by-side sub-columns), choice cards as diamonds, plain incidents as rounded rectangles, cycle edges/members highlighted, option labels on every link. Opens fitted to the pane; drag to pan, wheel/toolbar to zoom, click a node to inspect its links and metadata. Each outgoing option is annotated with its declared price, extra effect and state-conditional branches, so authoring surfaces match what the manifest exports and the runtime resolves. |
| **Card forms** | **Edit card** (the selected node's form) and **Add card** (guided add form). Fields come from the adapter's **field descriptors**, so a game's columns appear as plain fields without core knowing what they mean. |
| **Story-line management** | **Manage story-lines** lists, creates, renames and reassigns groups. A story-line exists through its member cards, so every operation is one validated **batch** edit of those cards' story-line fields. |

Every operation previews a **diff** and runs the **validator** before anything
is written, then writes through the single transactional author API
(`applyContentEditToFile` in `src/story-line/content/author.ts`). The editor
page never writes the content CSV itself; that property is asserted by the
write-path guard (`tests/story-line/editor/write-path-guard.test.ts`).

### Viewer navigation

The graph is a fixed-size pane, not a page: the editor shell fills the browser
window and the graph region takes the remaining space, so the document itself
never scrolls and the SVG never grows past its pane.

- **Opens fitted.** The whole arc is on screen at launch, whatever its size
  (fit is computed from the pane's real pixel size, with padding).
- **One scale only.** The SVG declares no `viewBox`, so graph units and CSS
  pixels are 1:1 and the pan/zoom transform is the only scaling; a card is
  never drawn at a second, hidden scale.
- **Zoom is anchored.** The wheel zooms around the pointer and the toolbar
  buttons zoom around the pane centre, so the card you are looking at stays
  put. The toolbar shows the live zoom percentage.
- **Reset vs fit.** **Reset view** returns to 100% centred on the graph;
  **Fit view** restores the whole-arc view after panning or zooming away.
- **Large groups wrap.** A story-line block stacks at most ten cards and then
  wraps into side-by-side sub-columns inside the same block, so a big group
  (for example Main Street's 160+ ungrouped cards) stays a fittable block
  instead of one very tall column.

## 3. Supplying a content adapter

The editor is game-agnostic: it reads a game's content through a
**`ContentAdapter`** — declarative data that maps the game's CSV columns onto
the generic story-line fields. Only `id` and `name` mappings are required.

```ts
// my-game-adapter.ts
import type { ContentAdapter } from '@story-line/content';

export const TAVERN_ADAPTER: ContentAdapter = {
  gameId: 'tavern',
  columns: ['card_key', 'card_name', 'flavour', 'arc', 'arc_name', 'choices', 'payoff'],
  fields: {
    id: 'card_key',
    name: 'card_name',
    effect: 'flavour',
    options: 'choices',
    storylineId: 'arc',
    storylineTitle: 'arc_name',
  },
  editableColumns: ['payoff'],
  newCardDefaults: { flavour: '', choices: '', payoff: '0' },
  // Optional: a human-readable impact label for manifest nodes/diagrams.
  describeImpact: (card) => (card.fields.payoff ? `payoff ${card.fields.payoff}` : ''),
};
```

Notes on the contract (`ContentAdapter` in
[`src/story-line/content/types.ts`](../../src/story-line/content/types.ts)):

- **Required:** `gameId`, `columns` (the CSV's columns in file order) and the
  `fields` mapping with at least `id` and `name`.
- **Optional mappings:** `effect`, `options`, `storylineId`, `storylineTitle`,
  `resources`. Omit a field mapping when the game has no such column — omitting
  means "no such column", never an error. The `resources` mapping declares the
  card's resource keys; it is the vocabulary the editor validates an option's
  `#cost` / `#extra` / `#when` attributes against (blank → the default
  `coins` / `reputation` projection).
- **The manifest's `isChoice` node flag is derived, not mapped.** It is `true`
  exactly when the card has at least one compiled option (`optionCount > 0`),
  so it can never disagree with the option list; no content column feeds it.
- **Every column not in `fields`** lands in `ContentCard.fields`, keyed by
  column name. Those game columns are editable/inspectable by default (coin and
  reputation deltas, renown, payoff, …) without core knowing what they mean.
- **`editableColumns`** — an explicit allow-list of extra columns the forms may
  edit; default is every non-mapped column.
- **`newCardDefaults`** — per-column defaults for a newly authored card row.
- **Optional hooks:** `baseId` (strip a chain-instance serial such as
  `evt-x-3` → `evt-x`; identity by default) and `describeImpact` (impact text
  shown on manifest labels/diagrams).

Core ships one adapter (the Gym demo, `GYM_CONTENT_ADAPTER`) as the default.
Tests also exercise a differently shaped adapter, proving the seam is not
shaped around one game. A shipped game-side example is Main Street's
[`MainStreetStorylineContentAdapter.ts`](../../../tce-main-street/src/MainStreetStorylineContentAdapter.ts)
— see [the worked example](#worked-example-main-street) below.

## 4. Running the editor against your game's content

```bash
npm run storylines:editor -- --content path/to/storylines.csv \
  --adapter ./my-game-adapter.ts
```

- `--content` is the game's content CSV.
- `--adapter` is a **shipped adapter id** (`gym`, the default) or a module
  path/specifier whose default (or `adapter` / `contentAdapter`) export is a
  `ContentAdapter` — the same declarative mapping the CLIs use. Relative
  paths resolve against the core repo root.
- `--port` / `--host` default to `5174` and `127.0.0.1` (loopback). A
  **valueless** `--host` binds all interfaces (`0.0.0.0`, Vite's convention),
  so LAN/Tailscale users can run `--host` and see the resolved network URL in
  the startup banner. Start the editor locally first, and keep it loopback
  (`--host 127.0.0.1`) when you are not deliberately sharing it.
- `--artefact-json` / `--artefact-mermaid` choose where an accepted edit writes
  and verifies the generated artefacts (default: the committed Gym artefacts).
  Point them at **your game's** paths so an edit never rewrites the Gym's
  (see [Artefact paths](#artefact-paths--what-the-editor-writes) below).

The host builds the deterministic manifest from that CSV + adapter at launch
and serves it from memory (`GET /manifest.json`), so the graph the designer
sees is exactly the manifest the `storylines:graph` CLI would write.

### Worked example: Main Street

Main Street ships `src/MainStreetStorylineContentAdapter.ts`, a plain-data
`ContentAdapter` over its single `src/card-data.csv`. Its story-line rows (11
cards across the 5 arcs `storyline-tax`, `storyline-health`,
`storyline-economy`, `storyline-labor`, `storyline-restaurant`) form the graph;
its ~164 business/upgrade/staff/community-space cards appear in the editor's
**Ungrouped** bucket, so pointing the editor at the whole file neither crashes
nor drops a row.

```bash
# from the Tableau-Card-Engine repo root (the tce-main-street sibling checked out at ../tce-main-street)
npm run storylines:editor -- \
  --content ../tce-main-street/src/card-data.csv \
  --adapter ../tce-main-street/src/MainStreetStorylineContentAdapter.ts \
  --artefact-json ../tce-main-street/docs/dev/assets/storyline-editor-manifest.json \
  --artefact-mermaid ../tce-main-street/docs/dev/assets/storyline-editor-graph.mmd
```

The adapter is **plain data** and imports only the core `ContentAdapter` type
(erased at compile time), so the core CLI can `import()` it by path across the
repository boundary — the game's `@story-line/*` alias is not needed at runtime.

**Why a separate artefact pair.** Main Street's committed
`docs/dev/assets/storyline-manifest.json` and `storyline-graph.mmd` are produced
by the game's own bespoke, schema-validated graph CLI
(`npm run storylines:graph`) in a different shape, and a drift guard
(`--check`) owns them. Pointing the core editor at those files would overwrite
them in the core-editor format and break that guard, so the recipe above targets
a **separate `storyline-editor-*` pair**: the game's own artefacts stay owned by
its graph CLI, and the editor pair records what the core editor produced.

### Artefact paths — what the editor writes

After an **accepted** edit the bridge regenerates the committed Mermaid and
JSON artefacts, then re-reads them to verify (`writeArtefacts` → `checkArtefacts`
in `src/story-line/content/artefacts.ts`). The paths default to the committed
**Gym** artefacts (`DEFAULT_ARTEFACT_PATHS`) and are settable from the CLI:

```bash
npm run storylines:editor -- --content ../tce-my-game/content/storylines.csv \
  --adapter ./my-game-adapter.ts \
  --artefact-json ../tce-my-game/docs/storyline-manifest.json \
  --artefact-mermaid ../tce-my-game/docs/storyline-graph.mmd
```

`--artefact-json` / `--artefact-mermaid` are resolved once, default **each path
independently** when omitted (so supplying one keeps the Gym default for the
other), and forwarded as `loadEditorSession({ artefactPaths })` — which means the
**served page's** accepted edits write and verify the game's own files, not the
Gym's. A game with generated artefacts of its own should always pass both.

The same pair can be set in the headless `--apply` JSON payload (see §7); a
payload `artefactPaths` wins over the CLI flags.

So:

- For content that lives in the core repo with artefacts at the default paths
  (the Gym demo), the served editor is the complete workflow.
- For a game whose artefacts live elsewhere, pass `--artefact-json` /
  `--artefact-mermaid` (served **and** headless), or regenerate the game's
  artefacts with its own `storylines:graph` (or `storylines:graph-svg`)
  invocation afterwards and let its `--check` drift guard gate the result.

A flag given without a value fails closed (`exit 1`, usage printed) instead of
writing a file literally named `true`.

## 5. Edit workflow, step by step

1. **Select a card** in the graph, then open **Edit card** (or **Add card**).
   The form is built from the adapter's field descriptors: core fields first
   (id read-only when editing), then every adapter column.
2. **Change fields.** The change is a *pending draft*; nothing is written. The
   **Options** field authors the whole option model — `label|target;label2|target2`
   plus `#cost=…`, `#extra=…` and `#when=…` attributes — and **Declared
   resources** declares the keys those attributes may name (both carry the
   syntax in their field hints). See
   [Authoring options in CSV](../core-engine/story-line.md#authoring-options-in-csv).
3. **Preview** — post the derived edit to the bridge; it applies the edit **in
   memory**, validates it and diffs the affected rows (column by column,
   before → after). The preview panel renders the diff **and** the validator's
   report (the same text/JSON the `storylines:validate` CLI renders).
4. **Apply** — previews again first (an apply can never happen without a fresh,
   valid preview), then writes the content CSV atomically through the author
   API and regenerates the artefacts.
5. **Discard** — drops the draft; the content file is untouched.

An invalid edit is **refused**: the panel shows the validation errors
(attributed to the offending field, marked inline), nothing is written, and the
draft stays pending so the author fixes exactly that field.

### Adding a card and linking it into a story-line

The **Add card** form guides both decisions:

- **Story-line** — pick an existing group (which fills the id/title fields) or
  author a new one.
- **Incoming link** — optionally choose the existing card that leads to the new
  card. This makes the form emit a single transactional `add-linked-card` edit:
  the card is appended **and** the predecessor gains an option pointing at it,
  validated once and written once. The edit delegates to the shared
  `addLinkedContentCard` in `src/story-line/content/mutate.ts` — the same
  function the CLI's `add-linked-card` command uses — so the editor and the
  command line author a forward reference identically.

A new card that nothing links to in a story-line is refused by the validator
(`unreachable-card`) — the guided form makes the missing-link case obvious
before the write.

## 6. Story-line management

A story-line has no declaration file of its own: it exists through the cards
that declare its `storylineId`/`storylineTitle`. **Manage story-lines** lists
every group the generated manifest reports, plus any group created in the
session, and drives:

- **Create** — register a new id/title group. With member cards selected the
  grouping is written immediately as one validated batch; without members it
  stays in-session (**pending**, dashed outline) until cards are moved into it —
  there is nothing to write yet.
- **Rename** — retitle (and optionally re-id) a group by applying the new
  story-line fields to every member card in one batch.
- **Reassign** — move selected member cards into another group.

Every operation is one `set-storyline-batch` edit: combined members validated
**once** and written **once** — renaming a four-member group is a single
author-API call, never one write per member.

## 7. Headless edits (`--apply`)

Scripted or CI edits use the same write bridge without a dev server:

```bash
npm run storylines:editor -- --content path/to/storylines.csv \
  --adapter ./my-game-adapter.ts \
  --apply '{"edit":{"kind":"update-card","spec":{"id":"evt-tax","name":"Tax Audit · revised"}}}'
```

The payload is `{ "edit": { "kind", "spec" }, "expectedChecksum"?, "dryRun"?,
"artefactPaths"? }`. Edit kinds: `add-card`, `add-linked-card`, `update-card`,
`set-storyline`, `set-storyline-batch`. `--dry-run` previews and validates
without writing; `--apply @file.json` reads the payload from a file. The command
prints the JSON result and exits `0` on success and `1` on a refused edit
(invalid or **stale** content — see below).

A game's own committed artefacts are passed explicitly, either with the CLI
flags (which also cover the served page) or in the payload:

```bash
npm run storylines:editor -- --content path/to/storylines.csv \
  --adapter ./my-game-adapter.ts \
  --artefact-json docs/dev/assets/storyline-manifest.json \
  --artefact-mermaid docs/dev/assets/storyline-graph.mmd \
  --apply '{"edit":{"kind":"update-card","spec":{"id":"evt-x","name":"X"}}}'
```

```bash
npm run storylines:editor -- --content path/to/storylines.csv \
  --adapter ./my-game-adapter.ts \
  --apply '{"edit":{"kind":"update-card","spec":{"id":"evt-x","name":"X"}},
            "artefactPaths":{"json":"docs/dev/assets/storyline-manifest.json",
                             "mermaid":"docs/dev/assets/storyline-graph.mmd"}}'
```

After any write, run the game's artefact drift guards to confirm nothing is out
of step (`npm run storylines:graph -- --format json --check`, Mermaid
`--check`, and any game-side generated-doc `--check`).

### Prose without an editor session

Prose has **CLI parity**: the editor's `context` and `epilogue` fields are
authored from the command line too, so no editor session is needed.

```bash
# add a beat with its situation paragraph
npm run storylines:author -- add-card --id evt-x --name "X" \
  --context "Rain on the road; the toll house is shuttered." \
  --storyline-id storyline-x --storyline-title "X Arc"

# rewrite a card's closing prose, or clear it entirely
npm run storylines:author -- update-card --id evt-x \
  --epilogue "The gate closes behind you."
npm run storylines:author -- update-card --id evt-x --clear-epilogue
```

`add-card` and `update-card` both accept `--context <text>` and
`--epilogue <text>`; `update-card` adds `--clear-context` / `--clear-epilogue`
to null-clear a field. A prose column the adapter does not map is simply not
written. Use the dedicated flags, not `--field`: `--field context=…` is refused
as a **mapped story-line column**.

Authored prose is checked against the adapter's adopted prose budget
(`src/story-line/content/prose.ts`: `context` 400, `epilogue` 600 characters).
An over-budget paragraph is a **warning, never a refusal** — the edit still
applies, and the `prose-budget` warning is written to **stderr** (so the
candidate CSV a `--dry-run` prints on stdout stays machine-readable), matching
the warning `storylines:validate` and the editor's preview panel report.

## 8. Concurrency guard and manual documentation

- **Stale content is never clobbered.** The session captures the content
  checksum at load; the writer compares its own read against that token and
  refuses (HTTP 409, `stale-content`) when the CSV changed on disk since the
  page loaded, returning a reload instruction instead of overwriting a
  concurrent edit.
- **Manual documentation is reported, not rewritten.** Generated artefacts
  (manifest/Mermaid) are regenerated automatically, but hand-written
  documentation is not machine-generated. An edit touching a row that a
  documented section describes by hand returns an explicit **"manual
  documentation update required"** result naming the check that now fails. The
  registry is `src/story-line/editor/manual-docs.ts`; the shipped entry is the
  Gym demo's hand-maintained card catalogue.

After an accepted edit the artefacts are regenerated and **verified** (the
post-write drift check re-reads them), so a "regenerated" claim is never
assumed.

## 9. Route-space guard (is the branch actually playable?)

The editor and `storylines:validate` both prove an edit is **well formed**. A
branch can still be *unplayable*: a cost gate can leave it reachable but
unwinnable, an ending can be orphaned behind a gate, and a "consequential"
choice can quietly rejoin its alternative one beat later (the slideshow shape).
The route-space guard checks exactly those three things:

```bash
npm run storylines:guard                 # every CI target (configs/storyline-guard.json)
npm run storylines:guard -- --csv path/to/storylines.csv --game gym \
  --initial coins=3 --json
```

| Invariant | What a writer needs to do |
|---|---|
| `gated-branch-survivable` | Give every `#cost` / `#when`-gated option at least one affordable route to an ending. |
| `ending-reachable` | Make every ending reachable on a playable route. |
| `consequential-rejoin` | Either let a marked choice's branches stay apart for the minimum number of beats, or stop marking it. |

**Tell the guard what matters.** Two ordinary content columns carry the
authoring intent (the runtime ignores them, and `storylines:validate` does not
require them):

- `consequential` — the option label(s) whose consequence must persist, e.g.
  `Chart the reef` or `Chart the reef|Take the helm`, or `*` for every option on
  the card. Leave it blank on cosmetic choices: the guard only checks what is
  marked.
- `ending` — `yes` on a card that ends a route (needed when an ending loops back
  to the start, as a reset ending does). With no marked cards, endings default
  to the cards that have no outgoing successor.

An ad-hoc file can also name its entries/endings on the command line
(`--entry`, `--endings`) and set the threshold (`--min-rejoin`, default `2`
beats). A mark naming an option the card does not offer is itself reported, so
a `consequential` cell cannot drift from the content.

**Bounds and honesty.** The guard bounds its search (`--max-depth`,
`--max-states`) and **fails closed**: if a bound is hit it says so and exits
non-zero rather than claiming an invariant it could not check. A cycle that
grows a resource forever is unbounded — keep such cycles resource-neutral or
mark their endings.

The guard models declared resources only. A game-specific budget that is not a
declared resource (Long Erasure's pressure clock, for example) is outside it;
that game keeps its own playtest harness. See
[Core: Generic Story-Line System → Route-space guard](../core-engine/story-line.md#route-space-guard)
for the full contract.

### 9.1 Prohibited-term (IP) scan (are the words the setting's own?)

The validator proves a row is well formed; the route-space guard proves it is
playable. Neither looks at whether a word belongs to someone else. The IP scan
does, over the guarded set in `configs/storyline-ip-scan.json` with the term
list in `tests/fixtures/story-line/ip-prohibited-terms.json`:

```bash
npm run storylines:ip-scan                            # every configured target
npm run storylines:ip-scan -- path/to/candidate.csv   # one ad-hoc candidate
npm run storylines:ip-scan -- --json                  # machine-readable report
```

It exits `0` only when every target is readable and clean; a match is reported
with its file, line and term. The term list may carry a **narrow, case-sensitive
allowance** for a technical homograph (the engine framework's own name), never a
general exemption — a narrative use of the same word is still caught, and the
unit tests pin that. Add a new content file to the guarded set in the same
change. The Long Erasure GDD records the scan, the trademark read and the
carried-forward review step ([scan record](../design/storyline-game-gdd.md#43-prohibited-term-scan-record),
[gate](../design/storyline-game-gdd.md#45-the-prohibited-term-gate-and-how-a-writer-runs-it)).

## 10. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `unknown --adapter "…"` | Use a shipped id (`gym`) or a module path/specifier whose default/`adapter`/`contentAdapter` export is a `ContentAdapter`. Check the export name. |
| `cannot read <path>` | `--content` did not resolve; paths are relative to the core repo root. |
| The page loads but forms are disabled / a "no editable content" note | The host middleware is absent (e.g. Vite was run directly on `vite.editor.config.ts` without the editor host). Launch via `npm run storylines:editor`. |
| Apply is refused with `stale-content` | The CSV changed on disk since load (maybe a branch switch or an external edit). Reload the page and retry. |
| An edit is refused with a validator error | Read the report (and the inline-attributed field). Typical causes: `unknown-successor`, `unreachable-card`, malformed `options` encoding, `missing-storyline-id` on a new choice card. |
| Port already in use | `npm run storylines:editor -- --port 5180`. |
| The server won't bind | Check the port is free (`--port 5180`) and the host resolves. The editor defaults to loopback (`127.0.0.1`); a **valueless `--host`** binds all interfaces (`0.0.0.0`), and an explicit `--host <addr>` binds that address. A non-loopback bind prints a warning: the editor is reachable from the network and can write the loaded content CSV (no authentication). |

## 11. Testing

The editor's renderers are plain-DOM modules, so the core `browser` project
drives them **directly** in Vitest's real Chromium document — no second dev
server, page boot or game loop. See the "Testing" section of
[Core: Generic Story-Line System](../core-engine/story-line.md) for the full
list (`tests/story-line/editor/`): view-model fidelity against the manifest,
bridge/host/CLI behaviour, concurrency, preview-validate refusals, edit
round-trips, story-line batch writes, build exclusion and the manifest schema
guard.

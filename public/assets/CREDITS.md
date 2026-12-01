# Asset Credits

All assets in this directory are licensed for free commercial use.

## Canonical card art (project standard)

- Orientation: portrait
- Canonical pixel size (source SVGs): 140 × 190 px

Rendering guidance: The project's canonical card art is 140×190 (portrait). All runtime renderers should preserve aspect ratio (fit-inside) when deriving thumbnails for market slots, street slots, hand sprites, and UI components. See `docs/main-street/card-dimensions.md` for recommended mappings and Phaser examples.

## Application Icon — Tableau Emblem

The application icon (favicon, Apple touch icon, web app manifest, and packaged
desktop/installer icon) is the **tableau emblem**:

- **Source**: `public/favicon.svg` — original in-house SVG (single source of truth for every variant)
- **License**: CC0-1.0 / Public Domain (original in-house artwork, no external assets used)
- **Generator**: Run `npm run generate:icons` (`scripts/generate-app-icons.ts`) to rasterise every web and desktop variant from the SVG
- **Variants**: `public/icon-32.png`, `public/icon-192.png`, `public/icon-512.png`, `public/apple-touch-icon.png`, and the gitignored `build/icon.png` (electron-builder derives `.ico`/`.icns` from it)

See `docs/DEVELOPER.md` (Application icon) and `CG-0MUTTXRWZ009NUB9`.

## Playing Card Assets

52 card face SVGs and 1 card back SVG sourced from:

- **Source**: [saulspatz/SVGCards](https://github.com/saulspatz/SVGCards)
- **Deck**: Vertical2
- **License**: Public Domain
- **Modifications**: Resized from 210x315px to 140x190px; renamed to `rank_of_suit.svg` convention.

Files: `ace_of_clubs.svg` through `king_of_spades.svg` (52 card faces) and `card_back.svg`.

## Alternative Playing Card Assets (Webisso)

52 card face SVGs and 1 card back SVG for the alternative "Modern" card design:

- **Source**: [webisso/playing-cards](https://github.com/webisso/playing-cards)
- **License**: MIT License
- **Modifications**: Downloaded as-is from upstream; card back created in-house to match the design style.

Files (in `cards/alternative/webisso/`): `ace_of_clubs.svg` through `king_of_spades.svg` (52 card faces) and `card_back.svg`.

## Audio Sound Effects — Golf Game

8 synthesized WAV sound effects generated for the Golf solitaire game:

- **Source**: Procedurally generated using `scripts/generate-sfx.mjs`
- **License**: CC0 / Public Domain (original procedural synthesis, no external samples used)
- **Format**: 16-bit PCM WAV, 22050 Hz, mono
- **Generator**: Run `node scripts/generate-sfx.mjs` to regenerate

Files (in `audio/`):
- `card-draw.wav` — card being drawn from pile (swoosh)
- `card-flip.wav` — card flipping face-up (snap/click)
- `card-swap.wav` — card being swapped into grid (slide out + in)
- `card-discard.wav` — card being discarded (soft thud)
- `turn-change.wav` — turn transition (two-tone chime)
- `round-end.wav` — end of round (three-note fanfare)
- `score-reveal.wav` — score display (sparkle arpeggio)
- `ui-click.wav` — generic UI button click

## Card Art Sprites — Main Street

Main Street's card art comes from **73 non-upgrade base source sprites**
(1024×1024 PNGs, including the `Fallback` art) and **32 per-upgrade copies**
(of 39 upgrade cards). The base card-art map embeds **63 distinct bitmaps**
(256×256, including `Fallback`) that fill each card's 64×64 art zone (a layout
dimension — the embedded bitmap is 256×256):

- **Source**: Project-generated art (per-card `art_notes` descriptions in
  `src/card-data.csv`). Source files:
  `src/sprites/<Name>_1024_x_1024.png` (73 non-upgrade files at the time of
  writing).
- **License**: CC0 / Public Domain (project-owned, permissive)
- **Per-upgrade copies**: each of the 39 upgrade cards owns its own
  `<newDisplayName>_upgrade_level<#>` source sprite — a byte-identical copy of
  its `targetBusiness` business art (the `#` is the upgrade's `requiredLevel`).
  These are duplicates of project-owned art and introduce **no new licensed
  material** (CC0, same as their targets). 32 of the 39 copies exist at the
  time of writing; the remaining 7 keep falling back to their target business
  art until an artist supplies them: `Garden` → Park, `Dry Cleaners` →
  Laundromat, `Roastery` → Cafe, `Community Hub` → Library, `Adventure Park` →
  Playground, `Grand Fountain` → Town Fountain, `Health Center` → Health
  Kiosk.
- **Derived (CG-0MTORJ5FS006B0UN, CG-0MUCM36EQ008YP4R)**:
  `src/scripts/generate-main-street-card-art.mjs` downscales each 1024×1024 source
  to 256×256 and re-encodes it as lossy WebP (quality 90), then writes
  `src/card-art-map.json` (base64 data URIs) that both
  the runtime TS generator and the static SVG generator embed inline in the
  card art zone. Each shared bitmap is embedded **once**: a per-upgrade copy is
  recorded in `src/card-art-map.json` `spriteAliases` as an alias of its
  `targetBusiness` bitmap, so 105 source sprites resolve to 63 distinct
  embedded bitmaps and the map stays small (≈ 0.62 MB at the time of writing)
  while filling the 4× rasterised art zone at 1:1. The old 64×64 PNG map
  (~0.34 MB) was stretched 4× and looked pixelated. Cards without a dedicated
  sprite use the `Fallback` art. The `_64_x_64.png` files are superseded
  legacy thumbnails.

## Audio Sound Effects — Main Street

Minimal set of SFX and a short background loop added for the Main Street game:

- **Source**: Procedurally generated using `scripts/generate-sfx.mjs` and copied into the Main Street game audio folder
- **License**: CC0 / Public Domain (procedural synthesis, no external samples used)
- **Format**: 16-bit PCM WAV, 22050 Hz, mono
- **Generator**: Run `node scripts/generate-sfx.mjs` to regenerate, then copy or symlink required files into `public/assets/games/main-street/audio/`
- **Replacement workflow**: See `docs/main-street/prd-milestone-4.md` for the placeholder-to-final audio replacement runbook and validation commands.

Files (in `games/main-street/audio/`):
- `deal.wav` — card deal / draw swoosh
- `place.wav` — card placement snap
- `discard.wav` — card discard thud
- `coin-pop.wav` — coin / coin-pop reward sound
- `click.wav` — generic UI click
- `loop.wav` — short background loop (use sparingly; may be gated behind user interaction)

## Audio Sound Effects — Beleaguered Castle

14 medieval/castle-themed WAV sound effects generated for the Beleaguered Castle solitaire game:

- **Source**: Procedurally generated using `example-games/beleaguered-castle/scripts/generate-castle-sfx.mjs` with Tone.js frequency utilities
- **License**: CC0 / Public Domain (original procedural synthesis, no external samples used)
- **Format**: 16-bit PCM WAV, 22050 Hz, mono
- **Generator**: Run `node example-games/beleaguered-castle/scripts/generate-castle-sfx.mjs` to regenerate

Files (in `audio/beleaguered-castle/`):
- `card-pickup.wav` — stone scrape / heavy lift when picking up a card
- `card-to-foundation.wav` — metallic bell chime when placing a card on a foundation
- `card-to-tableau.wav` — stone thud when placing a card on a tableau column
- `card-snap-back.wav` — wooden clunk when an invalid move snaps back
- `deal-card.wav` — quick stone slide during deal animation
- `win-fanfare.wav` — triumphant brass-like ascending fanfare on victory
- `loss-sound.wav` — deep descending tone / heavy gate closing on defeat
- `auto-complete-start.wav` — ascending sparkle when auto-complete begins
- `auto-complete-card.wav` — quick bright chime for each auto-completed card
- `undo.wav` — reverse swoosh when undoing a move
- `redo.wav` — forward swoosh when redoing a move
- `card-select.wav` — soft metallic click when selecting a card (click-to-move)
- `card-deselect.wav` — softer inverse click when deselecting a card
- `ui-click.wav` — castle-themed button press (stone/iron)

## Lost Cities Card Assets

61 SVG card images (60 expedition cards + 1 card back) generated for the Lost Cities game:

- **Source**: Procedurally generated using `example-games/lost-cities/scripts/generate-lost-cities-cards.ts`
- **License**: MIT (original procedural generation, no external assets used)
- **Format**: SVG, 140x190px
- **Generator**: Run `npx tsx example-games/lost-cities/scripts/generate-lost-cities-cards.ts` to regenerate

Files (in `cards/lost-cities/`):
- `lc-{color}-{2-10}.svg` — numbered expedition cards (45 total, 9 per color)
- `lc-{color}-inv{1-3}.svg` — investment/wager cards (15 total, 3 per color)
- `lc-back.svg` — card back with expedition theme
- Colors: yellow (compass), blue (ship), white (mountain), green (torch), red (crystal)

## Sushi Go! Icons (in-house)

- **Source**: In-house authored SVG icons for Sushi Go! example game
- **Files**: `public/assets/sushi-go/icon-*.svg`
- **License**: MIT (see project LICENSE)

Notes: Icons are vector SVGs authored for the project. See `public/assets/sushi-go/STYLE.md` for style and regeneration notes.

## Gym Index Icons (in-house)

One monochrome line icon per Gym demo scene, shown on the Gym router index page
(`GymRouterScene`) so each engine-feature demo is recognisable at a glance.

- **Source**: Original in-house authored SVGs (no external assets or tracing)
- **Files**: `public/assets/gym-icons/*.svg` (one per catalogue entry), plus `placeholder.svg` for a missing icon
- **License**: CC0-1.0 / Public Domain (original in-house artwork)
- **Style**: 32×32 viewBox, 2 px `#aaddaa` stroke, round caps/joins, no fills except tiny accent dots
- **Wiring**: `GymSceneEntry.iconKey` in `example-games/gym/GymRegistry.ts`; the path helper is `getGymSceneIconPath()` and the router rasterises icons through `fetchSvgText` → `rasteriseSvgToTexture` → `getOrCreateTexture` (`src/core-engine/SvgHelpers.ts`)

Adding a scene icon: drop `<iconKey>.svg` into `public/assets/gym-icons/`, set
`iconKey` on the catalogue entry, and credit it above.

## Audio Sound Effects — Lost Cities

12 expedition-themed WAV sound effects generated for the Lost Cities game:

- **Source**: Procedurally generated using `example-games/lost-cities/scripts/generate-lost-cities-sfx.mjs` with Tone.js frequency utilities
- **License**: CC0 / Public Domain (original procedural synthesis, no external samples used)
- **Format**: 16-bit PCM WAV, 22050 Hz, mono
- **Generator**: Run `node example-games/lost-cities/scripts/generate-lost-cities-sfx.mjs` to regenerate

Files (in `audio/lost-cities/`):
- `card-select.wav` — compass click when selecting a card from hand
- `card-deselect.wav` — soft click when deselecting a card
- `card-play.wav` — map stamp when playing a card to an expedition
- `card-discard.wav` — parchment toss when discarding a card
- `card-draw.wav` — scroll unfurl when drawing a card
- `illegal-move.wav` — locked chest rattle for invalid moves
- `turn-change.wav` — ship's bell for turn transitions
- `round-end.wav` — journal close when a round ends
- `match-win.wav` — discovery fanfare on match victory
- `match-lose.wav` — sandstorm loss on match defeat
- `score-reveal.wav` — artifact chimes when scores are displayed
- `ui-click.wav` — map pin click for UI button presses

## Audio Sound Effects — Game Win / Game Lost (shared default)

Shared game-outcome sounds used by games that play a distinct victory/defeat tone on game completion (e.g. Golf's `sfx-game-win` / `sfx-game-lost`):

- **Source**: Copied from the Lost Cities procedural synth set (see below; originally generated with `example-games/lost-cities/scripts/generate-lost-cities-sfx.mjs`)
- **License**: CC0 / Public Domain (original procedural synthesis, no external samples used)
- **Format**: 16-bit PCM WAV, 22050 Hz, mono

Files (in `audio/default/`, mirrored into game dirs as needed):
- `game-win.wav` — discovery fanfare on victory (copy of `match-win.wav`)
- `game-lost.wav` — sandstorm loss on defeat (copy of `match-lose.wav`)

## Game Thumbnails

Thumbnail images displayed on the Game Selector landing page:

- **Source**: Screenshots captured from the project's own example games via the replay pipeline or manual capture
- **License**: MIT (screenshots of the project's own games, no external content)
- **Format**: PNG, 120x68px (16:9 aspect ratio)
- **Generator**: Run `npx tsx scripts/generate-thumbnail.ts <game-name>` to regenerate from replay screenshots

Files (in `games/<game-name>/`):
- `games/golf/thumbnail.png` — Mid-game screenshot of 9-Card Golf

## Feudalism Crop Icons

Programmatic crop-themed icons drawn on resource tokens in the Feudalism game:

- **Source**: Drawn at runtime using Phaser 3 Graphics primitives in `example-games/feudalism/scenes/CropIconRenderer.ts`
- **License**: MIT (original procedural art, no external assets used)
- **Format**: Generated as in-memory Phaser textures (no static image files)
- **Icons**: Oats (grain heads), Flax (five-petal flower), Wheat (chevron ear), Barley (awned ear), Turnip (root bulb), Mead (honeycomb)

## Historical Sources — 1916: The Rising

_1916: The Rising_ is a commemorative example game whose spirit roster is
drawn from published, citable histories. The canonical, machine-readable
citation table lives in `../tce-the-rising/src/data/sources.json` (exposed as
`SOURCES` by `../tce-the-rising/src/TheRisingContent.ts`); the entries below
mirror it for attribution.

Every spirit card cites at least one primary reference and every first-person
testimony is attributed to a source. Authors, titles and dates are those of the
works consulted; any errors of interpretation are the game's own, and the
framing is commemorative rather than partisan.

### Card art and audio

- **Card art** — the spirit cards render over the project's canonical card back
  (`cards/card_back.svg`; see **Canonical card art (project standard)** above)
  plus procedurally drawn text labels. The game ships no bespoke card
  illustrations and no third-party artwork.
- **Audio** — the nine SFX in `audio/the-rising/` (`card-draw`, `card-flip`,
  `card-swap`, `illegal-move`, `score-reveal`, `turn-change`, `ui-click`,
  `game-win`, `game-lost`) are copies of the shared procedurally generated
  default set; see **Audio Sound Effects — Lost Cities** and **Audio Sound
  Effects — Game Win / Game Lost (shared default)** above. Regenerate with
  `node scripts/generate-sfx.mjs`.
- **Thumbnail** — `games/the-rising/thumbnail.png` is an in-house placeholder
  generated for this repository; no third-party art is used.

### Books and reference works

- **Grace O'Malley: The Biography of Ireland's Pirate Queen 1530-1603** — Anne Chambers, Gill & Macmillan (revised edition Gill Books, 2018), 1979 (`chambers-grace-omalley`)
- **Constance Markievicz: Irish Revolutionary** — Anne Haverty, Pandora, 1988 (`haverty-markievicz`)
- **A New History of Ireland, Vol. II: Medieval Ireland 1169-1534** — Art Cosgrove (editor), Oxford University Press, 1987 (`new-history-ireland-2`)
- **Annals of the Famine in Ireland, in 1847, 1848, and 1849** — Asenath Nicholson, E. French, New York (reissued Irish Academic Press, 1998), 1851 (`nicholson-annals`)
- **Easter 1916: The Irish Rebellion** — Charles Townshend, Allen Lane / Penguin, 2005 (`townshend-easter-1916`)
- **This Great Calamity: The Irish Famine 1845-52** — Christine Kinealy, Gill & Macmillan, 1994 (`kinealy-great-calamity`)
- **James Connolly: A Full Life** — Donal Nevin, Gill & Macmillan, 2005 (`nevin-connolly`)
- **Land and Popular Politics in Ireland: County Mayo from the Plantation to the Land War** — Donald E. Jordan Jr., Cambridge University Press, 1994 (`jordan-land-popular-politics`)
- **Charles Stewart Parnell** — F. S. L. Lyons, Collins, 1977 (`lyons-parnell`)
- **The Rising: Ireland: Easter 1916** — Fearghal McGarry, Oxford University Press, 2010 (`mcgarry-the-rising`)
- **Tyrone's Rebellion: The Outbreak of the Nine Years War in Tudor Ireland** — Hiram Morgan, Boydell Press, 1993 (`morgan-tyrones-rebellion`)
- **Jacobite Ireland 1685-91** — J. G. Simms, Routledge & Kegan Paul, 1969 (`simms-jacobite-ireland`)
- **Dictionary of Irish Biography** — James McGuire and James Quinn (general editors), Royal Irish Academy / Cambridge University Press, 2009. https://www.dib.ie (`dib`)
- **Patrick Pearse: The Making of a Revolutionary** — Joost Augusteijn, Palgrave Macmillan, 2010 (`augusteijn-pearse`)
- **Jonathan Swift: His Life and His World** — Leo Damrosch, Yale University Press, 2013 (`damrosch-swift`)
- **Maud Gonne: Ireland's Joan of Arc** — Margaret Ward, Pandora, 1990 (`ward-maud-gonne`)
- **Wolfe Tone: Prophet of Irish Independence** — Marianne Elliott, Yale University Press, 1989 (`elliott-wolfe-tone`)
- **Irish Society, Anglo-Norman Settlers, Angevin Kingship: Interactions in Ireland in the Late Twelfth Century** — Marie Therese Flanagan, Oxford University Press, 1989 (`flanagan-anglo-norman`)
- **Confederate Ireland 1642-1649: A Constitutional and Political Analysis** — Micheál Ó Siochrú, Four Courts Press, 1999 (`ohart-confederate-ireland`)
- **The United Irishmen: Popular Politics in Ulster and Dublin, 1791-1798** — Nancy J. Curtin, Clarendon Press, 1994 (`curtin-united-irishmen`)
- **O'Connell: The Life of Daniel O'Connell 1775-1847** — Oliver MacDonagh, Weidenfeld & Nicolson, 1991 (`macdonagh-oconnell`)
- **The Fenians in Context: Irish Politics and Society 1848-82** — R. V. Comerford, Wolfhound Press, 1985 (`comerford-fenians`)
- **The Norman Invasion of Ireland** — Richard Roche, Anvil Books, 1970 (`roche-norman-invasion`)
- **The Oxford Companion to Irish History** — S. J. Connolly (editor), Oxford University Press, 2007 (`oxford-companion-irish-history`)
- **A New History of Ireland, Vol. IV: Eighteenth-Century Ireland 1691-1800** — T. W. Moody and W. E. Vaughan (editors), Oxford University Press, 1986 (`new-history-ireland-4`)
- **A New History of Ireland, Vol. III: Early Modern Ireland 1534-1691** — T. W. Moody, F. X. Martin and F. J. Byrne (editors), Oxford University Press, 1976 (`new-history-ireland-3`)
- **A New History of Ireland, Vol. V: Ireland under the Union, I: 1801-1870** — W. E. Vaughan (editor), Oxford University Press, 1989 (`new-history-ireland-5`)
- **A New History of Ireland, Vol. VI: Ireland under the Union, II: 1870-1921** — W. E. Vaughan (editor), Oxford University Press, 1996 (`new-history-ireland-6`)

### Scholarly papers and chapters

- **Gaelic society and economy in the high Middle Ages** — Kenneth Nicholls, Oxford University Press (chapter in A New History of Ireland, Vol. II), 1987 (`nicholls-gaelic-recovery`)

### Archives and exhibitions

- **1916: The Easter Rising - online exhibition and digitised collections** — National Library of Ireland, National Library of Ireland, 2016. https://www.nli.ie/1916 (`nli-1916`)

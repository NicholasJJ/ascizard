# Sketches

Rough designs, drawn by hand in the sketch editors, to be turned into the real
thing. The game doesn't use anything in here (except to walk round a level).

With the dev server running (`npm run dev`), open
[localhost:5173/editor.html](http://localhost:5173/editor.html): `#level`,
`#board` or `#map`. Save writes a file here; what you are in the middle of is
also kept in the browser.

**Handing one over:** save it, then say which one, e.g. "build
sketches/levels/spider-cellar". Notes are the important part: anything the
squares can't say (mood, what happens, why a room is there) goes in a note, an
area's note, or the "what it is" box.

All of them are JSON with a line to each thing in them. Boards and maps have the
drawing as `rows`, one line of text per row, north (or up) first.

## levels/ - a level blocked out in 3D

The level starts as solid rock. `blocks` are taken in order: one of `air` digs
a space out, one of `rock` fills some in again, and the last to cover a point
wins. So a room is one block, a doorway is another that joins two rooms, and a
building is an open-sky space, a lump of rock in it, and rooms dug out of that.
Everything else is a thing standing in those spaces, made of something spells
can act on.

Positions are metres: x east, y up, z south. `x`, `y`, `z` is a block's west,
bottom, north corner; `w`, `h`, `d` its size east, up and south.

| | |
|---|---|
| `blocks` | `of`: air, rock, stone, wood, dirt, iron, web or water. `shape`: ramp, stairs, round, spire, roof, bars (nothing: a box). `turn`: degrees anticlockwise; ramps and stairs climb north before turning. `look` (for air): stone, cave, wood, or sky for no roof |
| ...held up | by whatever it touches; or `held`: foot, top, ends (either), loose (free to move). Cut away what holds something and it falls, with whatever it was holding. Blocks with the same `group` are one piece |
| ...moving | `when`: the name of a weight plate (moves while there is weight on it) or of another block (moves for good once that is cut or burnt), by `dx`, `dy`, `dz` metres in `secs` seconds |
| `things` | `kind`, `x`, `y`, `z`, `yaw` in degrees (0 faces south, 90 east), `note`. A weight plate has a `name` and the tonnes it `needs` (a person counts 0.1; a stone written from 12 m off is about 0.07) |
| `paths` | `points` is a list of [x, y, z]. A `patrol` that starts beside a goblin is walked |
| `knows` | the glyphs the wizard starts with |
| `sea` | if it is an island: how high the sea is. The land then stops at the floor of its open spaces, and a shore is grown round it (`src/level/isle.js`). `sun`: [bearing, height] in degrees, if the usual one won't do. Put a jetty out over the water, the player start at the end of it, and a `boat` beside it to leave by |
| `view` | where it was last looked at from |

"Walk it" builds it in the game (`src/level/sketch.js`; what holds things up and
moves them is `src/level/works.js`; what blocks mean is `src/level/blocks.js`).
There, a creature whose note says "asleep" is, and a spiderling whose note says
"on the wall" is on it; an npc whose note has the name of a file in `dialogue/`
talks; triggers, notes and the names of spaces are read out as you reach them.
`/editor.html?open=NAME#level` links straight to one.

Files in the older form, a plan in rows of characters like
`src/level/escape.layout.json`, still open: they are turned into blocks.

To put a level on the chart, so that it can be sailed to from the ship
(`?scene=ship`), add it to `CHART` in `src/level/voyage.js`, and something to see
it by to `landmarks()` in `src/level/ship.js`.
An entry can also say `gives: '@'` (taking its prize teaches that glyph) and
`meets: 'kraken'` (that is what comes up out of the sea on the way there, the
first time). Nothing is ever locked: glyphs only make places easier.

`knows` in a level file is only for trying the level out on its own. Arriving
by ship, you have whatever you have found so far (localStorage
`ascizard.glyphs`; `?reset` forgets it, with the prizes and the kraken).

### Three to start from

| | borrowed from | the idea |
|---|---|---|
| `the-standing-keep` | Deus Ex's Liberty Island; the Zelda tower whose pillars you knock out | the goal is held up by other things: go up to it, or bring it down |
| `the-counting-house` | Deus Ex and Thief bank jobs; Dishonored 2's Clockwork Mansion | one vault, seen from the front door, beaten from the front, above, below or behind |
| `the-drowned-temple` | Zelda's Water Temple, and its hub with legs | weights bring the water up, and the rafts with it |

## boards/ - the cave the foo falls through

`rows` is drawn in the cave's characters: space open, `.` dirt, `@` stone, `o`
foo, `=` bedrock. Columns and rows count from 0 at the top left. Open cells in
the bottom row are holes to the jar (column 24 is the one it stands under);
open cells in the first and last column are drains.

- `sources`: `rate` is foo a second, dripping from the cell below
- `cups`: `stat` is the one it feeds (`maxHp`, `maxMagic`, `magicRegen`), `x` its middle, `width` how many cells

## maps/ - the country outside

Positions are metres, as in `src/level/overworld.js`: x east, z south, the cave
mouth at x 20, z 0. `cell` is the size of a square and `x0`, `z0` the map's
north-west corner.

- `kinds`: what each character is, with a `note` if it needs one
- `places`: `name`, `kind`, `x`, `z`, `note`
- `paths`: roads, rivers, flights and routes: `points` is a list of [x, z]

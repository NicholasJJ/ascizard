# Models

The starter dungeon's rock, masonry and stone furniture are made in Blender.

| File | What it is |
|---|---|
| `dungeon.py` | Builds it all from the floor plan, `src/level/escape.layout.json`. |
| `kit.py` | Helpers: hollowing rooms out of rock, arches, rough rocks, saving for the game. |
| `escape.blend` | What `dungeon.py` built last, to open and look at or change by hand. |
| `export.py` | Writes the game's file from `escape.blend`. |

Either way the result is `src/level/escape.art.json`, which `src/level/art.js` loads.

- **`npm run art`** runs `dungeon.py` (about half a minute). It starts from
  nothing, so it overwrites `escape.blend` and anything changed in it by hand.
- **`npm run art:export`** takes `escape.blend` as it stands.

- **`npm run art:kraken`** runs `kraken.py`, which builds the kraken (head, eyes,
  siphon, and one arm that the game uses six times) into `kraken.blend` and
  `src/level/kraken.art.json`. `src/level/kraken.js` brings it to life.

- **`npm run art:deep`** runs `deep.py`: the sunken shrine's cliff (with the
  cave hollowed out of it) and its idol, into `deep.blend` and
  `src/level/deep.art.json`. The rest of that place is laid out in
  `src/level/deep.js`. About a minute and a half.

All of them expect Blender in `/Applications`; set `BLENDER` to its path if it is elsewhere.

## What the game does with it

- An object with a `role` property is a **shell**: scenery, drawn and walked on
  as it is, and impossible to cut. `cave` is rock (faint level lines follow its
  shape), `stone` the cut-stone rooms, `ribs` arches and mouldings, `bricks` the
  odd block or flagstone, drawn faintly and only from close by.
- An object with a `kind` property is a **thing**: each separate lump of it must
  be convex, and spells can cut it. What each kind is made of is decided in
  `src/level/escape.js`.

Judge it in the game, never in Blender. At 110 characters across, big shapes,
silhouettes and empty space read well; fine detail turns to noise.

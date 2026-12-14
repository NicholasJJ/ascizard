// A small dungeon crawl to try combat in: a cell to start in, a guard room of
// goblins, a webbed passage to a spider den, and a hall beyond.
//
// The layout is a tile map; north is up the page and -z in the world. The
// rock itself can't be un-written, but most of what stands in it can.
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, ellipsoidPoints, offsetPoints as at, mulberry32 } from '../world/shapes.js';
import { barrel } from './models.js';
import { spawn, GOBLIN, GIANT_SPIDER, SPIDERLING } from '../combat/creatures.js';
import { COLOR } from '../config.js';

const TILE = 2; // metres
const HEIGHT = 4; // floor to ceiling
const DOOR_H = 2.6;

// # rock   . floor   D door (in a north-south passage)   w / W web (across an east-west / north-south passage)
const MAP = [
  '#####################', //  0
  '#.......#############', //  1  hall
  '#.......#############', //  2
  '#.......###.......###', //  3          spider den
  '#.......###.......###', //  4
  '#.......###.......###', //  5
  '###.#######.......###', //  6
  '###.#######.......###', //  7
  '#.......###.......###', //  8  guard room
  '#.......#####W#######', //  9
  '#..........w..#######', // 10
  '#.......#############', // 11
  '#.......#############', // 12
  '###.#################', // 13
  '###D#################', // 14
  '##...################', // 15  cell
  '##...################', // 16
  '##...################', // 17
  '#####################', // 18
];
const X = (col) => (col - 3) * TILE;
const Z = (row) => (row - 16) * TILE;
const open = (col, row) => (MAP[row]?.[col] ?? '#') !== '#';

const part = (name, points) => { points.part = name; return points; };

// what things are made of: toughness = magic per cubic metre to un-write
const WOOD = { toughness: 8, flammable: 1, density: 0.6 };
const STONE = { toughness: 25, flammable: 0, density: 2.4 };
const IRON = { toughness: 300, flammable: 0, density: 7 };

export function buildDungeon(world, game) {
  const rng = mulberry32(5);
  const cols = MAP[0].length, rows = MAP.length;
  const w = cols * TILE, d = rows * TILE;
  const cx = X(0) - TILE / 2 + w / 2, cz = Z(0) - TILE / 2 + d / 2;

  world.addConvex({
    name: 'floor',
    pieces: [boxPoints(w, 1, d, cx, -0.5, cz)],
    cuboid: [w / 2, 0.5, d / 2, cx, -0.5, cz],
    sliceable: false,
    backdrop: true,
    flags: FLAG.NO_DEPTH | FLAG.DOTS,
  });
  world.addConvex({
    name: 'ceiling',
    pieces: [boxPoints(w, 1, d, cx, HEIGHT + 0.5, cz)],
    cuboid: [w / 2, 0.5, d / 2, cx, HEIGHT + 0.5, cz],
    sliceable: false,
    backdrop: true,
    flags: FLAG.NO_DEPTH,
  });

  // rock: only the tiles that face a floor tile need to exist; runs along a row become one block
  const rock = [];
  const faces = (c, r) => {
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (open(c + i, r + j)) return true;
    return false;
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (open(c, r) || !faces(c, r)) continue;
      let e = c;
      while (e + 1 < cols && !open(e + 1, r) && faces(e + 1, r)) e++;
      rock.push(boxPoints((e - c + 1) * TILE, HEIGHT, TILE, (X(c) + X(e)) / 2, HEIGHT / 2, Z(r)));
      c = e;
    }
  }
  // the rock above each doorway
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (MAP[r][c] === 'D') rock.push(boxPoints(TILE, HEIGHT - DOOR_H, TILE, X(c), (HEIGHT + DOOR_H) / 2, Z(r)));
    }
  }
  world.addConvex({ name: 'rock wall', pieces: rock, sliceable: false });

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const t = MAP[r][c];
      if (t === 'D') {
        world.addConvex({ name: 'oak door', position: [X(c), 0, Z(r)], pieces: [boxPoints(TILE, DOOR_H, 0.14, 0, DOOR_H / 2, 0)], ...WOOD, toughness: 12 });
      } else if (t === 'w' || t === 'W') {
        // a sheet of web right across the passage
        const across = t === 'w' ? boxPoints(0.06, HEIGHT, TILE, 0, HEIGHT / 2, 0) : boxPoints(TILE, HEIGHT, 0.06, 0, HEIGHT / 2, 0);
        world.addConvex({ name: 'spider web', position: [X(c), 0, Z(r)], pieces: [across], toughness: 5, flammable: 4, fill: 'x', color: COLOR.DIM, anchored: false });
      }
    }
  }

  // ---- the cell you start in -----------------------------------------------------
  world.addConvex({
    name: 'practice dummy',
    position: [-1.8, 0, -1.6],
    ...WOOD,
    pieces: [
      prismPoints(0.09, 0.09, 1.5, 8, 0),
      boxPoints(1.1, 0.12, 0.12, 0, 1.2, 0),
      at(ellipsoidPoints(0.18, 0.2, 0.18), 0, 1.65, 0),
      boxPoints(0.5, 0.08, 0.5, 0, 0.04, 0),
    ],
  });
  crate(world, 1.9, 0, -2.2);
  crate(world, 2.0, 0.7, -2.15);

  // ---- guard room: x -5..9, z -17..-7 ----------------------------------------------
  table(world, 3, -12);
  // two goblins at the table with their backs to the way in (yaw pi = facing north)
  spawn(world, GOBLIN, 2.3, -10.9, Math.PI);
  spawn(world, GOBLIN, 3.9, -10.9, Math.PI - 0.3);
  candelabra(world, 3, -12, 1.5);
  candelabra(world, 0, -9.2, 1.3);
  oilBarrel(world, -3.9, -15.9);
  oilBarrel(world, -3.0, -16.1);
  oilBarrel(world, 8.0, -8.1);
  crate(world, 7.6, 0, -16);
  crate(world, 8.3, 0, -15.4);
  crate(world, 7.9, 0.7, -15.8);
  crate(world, -4.0, 0, -8.2);

  // ---- spider den: x 15..29, z -27..-15 ---------------------------------------------
  // the giant one in the middle of its den, facing the way in; its young about the edges
  spawn(world, GIANT_SPIDER, 22.5, -21.5, 0.35);
  spawn(world, SPIDERLING, 27, -17.5, Math.PI);
  spawn(world, SPIDERLING, 17, -25, 1);
  spawn(world, SPIDERLING, 27, -25.5, -0.6);
  for (let i = 0; i < 7; i++) {
    const x = 16 + rng() * 12, z = -26.3 + rng() * 2.2, s = 0.3 + rng() * 0.25;
    world.addConvex({ name: 'egg sac', position: [x, 0, z], pieces: [at(ellipsoidPoints(s, s * 1.2, s), 0, s * 1.1, 0)], toughness: 12, flammable: 2, density: 0.4, type: 'dynamic' });
  }
  oilBarrel(world, 28, -16);

  // ---- the hall: x -5..9, z -31..-21 -------------------------------------------------
  brazier(world, -2, -24);
  brazier(world, 6, -24);
  candelabra(world, 2, -27, 1.4);
  // one watches the way in from the far end, one is busy at the table; the braziers give cover
  spawn(world, GOBLIN, 3, -29, 0);
  spawn(world, GOBLIN, -2.6, -28.4, Math.PI);
  spawn(world, SPIDERLING, 7.5, -29.5, -1.2);
  table(world, -3, -29.5);
  crate(world, 8, 0, -22);
  let found = false;
  world.addConvex({
    name: 'chest',
    position: [2, 0, -30.4],
    ...WOOD,
    toughness: 40,
    pieces: [boxPoints(1.1, 0.55, 0.6, 0, 0.275, 0), boxPoints(1.16, 0.18, 0.66, 0, 0.64, 0)],
    update(ent, dt, wld) {
      if (found) return;
      const p = wld.game.player.position;
      if (Math.hypot(p.x - 2, p.z + 30.4) < 1.6) {
        found = true;
        wld.game.say('The chest at the end of the hall. That is as far as this dungeon goes, for now.', 10);
      }
    },
  });

  for (const g of ['#', '@', '~', '^']) game.glyphs.add(g);
  return {
    start: { x: 0, y: 0, z: 1.2 },
    yaw: 0,
    intro: 'A cell, an oak door, goblins beyond. They have not heard you yet: C to sneak. ~ is oil, ^ a fire bolt.',
  };
}

function crate(world, x, y, z) {
  return world.addConvex({ name: 'crate', type: 'dynamic', pieces: [boxPoints(0.7, 0.7, 0.7)], position: [x, y + 0.36, z], ...WOOD });
}

function table(world, x, z) {
  const leg = (sx, sz) => boxPoints(0.12, 0.8, 0.12, sx * 1.0, 0.4, sz * 0.45);
  return world.addConvex({
    name: 'table',
    position: [x, 0, z],
    ...WOOD,
    pieces: [boxPoints(2.4, 0.1, 1.2, 0, 0.84, 0), leg(-1, -1), leg(1, -1), leg(-1, 1), leg(1, 1)],
  });
}

/** A barrel of lamp oil: cut it open (or burn it through) and the oil runs out. */
function oilBarrel(world, x, z) {
  const spill = (ent, chunks, wld) => {
    if (ent.spilt) return;
    ent.spilt = true;
    const p = ent.removed ? { x, y: 0.4, z } : ent.body.translation();
    wld.game.fire.spill({ x: p.x, y: p.y + 0.2, z: p.z }, 26);
    wld.game.say('Lamp oil runs out across the floor.', 4);
  };
  const ent = world.addConvex({ name: 'oil barrel', type: 'dynamic', position: [x, 0.02, z], pieces: barrel(), ...WOOD, density: 0.9, onCut: spill });
  ent.onBurnt = (e, wld) => spill(e, [], wld);
  return ent;
}

/**
 * A ring of candles on a chain. Held up by the top of the chain: cut the chain
 * and the rest comes down, still alight.
 */
function candelabra(world, x, z, drop) {
  const y = -drop;
  const pieces = [
    part('chain', boxPoints(0.06, drop, 0.06, 0, y / 2, 0)),
    prismPoints(0.12, 0.12, 0.16, 8, y - 0.1),
    boxPoints(1.3, 0.06, 0.09, 0, y - 0.02, 0),
    boxPoints(0.09, 0.06, 1.3, 0, y - 0.02, 0),
  ];
  for (const [sx, sz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    pieces.push(part('candle', boxPoints(0.08, 0.24, 0.08, sx * 0.6, y + 0.11, sz * 0.6)));
    pieces.push(part('flame', boxPoints(0.05, 0.08, 0.05, sx * 0.6, y + 0.25, sz * 0.6)));
  }
  return world.addConvex({ name: 'candelabra', position: [x, HEIGHT, z], pieces, ...IRON, hang: true, lit: true, fine: true });
}

/** A stone pillar with a bowl of fire on top. */
function brazier(world, x, z) {
  return world.addConvex({
    name: 'brazier',
    position: [x, 0, z],
    ...STONE,
    lit: true,
    pieces: [
      prismPoints(0.38, 0.32, 2.3, 10, 0),
      prismPoints(0.3, 0.5, 0.28, 10, 2.3),
      part('flame', boxPoints(0.5, 0.12, 0.5, 0, 2.62, 0)),
    ],
  });
}

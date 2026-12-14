// The start of the game proper: a short, forgiving dungeon that teaches by
// leaving more than one way through everything.
//
//   the cell       where the game begins (the opening itself is page/Home.js,
//                  set up here by cell.js). The wizard faces the dirt wall
//                  between their cell and the peddler's, with a hole in it to
//                  talk through. Then: out. Dirt is cheap to un-write: through
//                  that wall into the peddler's cell, and through the dirt wall
//                  on its far side into a side corridor. (Or the iron bars of
//                  the wizard's own doorway, which are dear, or cut through at
//                  both ends, which is cheap.)
//   the passage    an old prisoner behind bars, with advice. Up the corridor,
//                  two guards talking at their post. They can be fought, or
//                  never met at all: what they are saying gives away a coal
//                  chute behind the crates in the store room...
//   the mess hall  ...which comes out on a gallery over two more goblins, a lamp
//                  on a rusty chain, and barrels of lamp oil. (Fire is up there too.)
//   the caves      a pool, a dead adventurer, and a webbed-up crevice that goes
//                  round the den
//   the den        a giant spider, asleep. It can be crept past, burnt, or have
//                  the roof dropped on it
//   the way out    a cave mouth high on a mountainside, the whole country below,
//                  and a dragon going home (see overworld.js)
//
// North is up the page and -z in the world. The world's origin is where the
// wizard stands in the cell, east-west; the cave mouth is at z = 0.
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, ellipsoidPoints, rockPoints, offsetPoints as at, mulberry32 } from '../world/shapes.js';
import * as model from './models.js';
import { spawn, GOBLIN, GIANT_SPIDER, SPIDERLING } from '../combat/creatures.js';
import { crate, table, oilBarrel, candelabra, brazier, web, pickup, WOOD, STONE } from './props.js';
import { furnishCell, wallFrame, dirtWall } from './cell.js';
import { buildOverworld, dragonFlyover, CLIFF, MOUTH_X } from './overworld.js';
import { COLOR } from '../config.js';

const TILE = 2;
const LOW = 3.2; // ceiling of passages and small rooms
const CELL = 4; // ...of the cell the game starts in (what the opening was drawn for)
const DOOR = 2.6; // ...of its doorway
const TALL = 7; // ...of the mess hall and the den
const LEDGE = 2.6; // floor of the gallery
const COLS = 21, ROWS = 35;
const HOME = 5, EXIT = 15; // the columns the starting cell and the cave mouth are in
const X = (col) => (col - HOME) * TILE; // centre of a tile
const Z = (row) => row * TILE + 1;

// '#' rock   '.' floor under a low ceiling   ':' under a high one   'G' gallery (a platform, under a high one)
// 'c' the starting cell   'D' its doorway
function layout() {
  const grid = Array.from({ length: ROWS }, () => new Array(COLS).fill('#'));
  const dig = (c0, r0, c1, r1, kind = '.') => {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[r][c] = kind;
  };
  dig(EXIT, 0, EXIT, 4); // the way out
  dig(4, 3, EXIT - 1, 3); // the crevice: round the north of the den...
  dig(4, 4, 4, 8); // ...and up from the pool
  dig(10, 5, 18, 10, ':'); // the den
  dig(7, 9, 9, 9); // into the den
  dig(3, 9, 6, 11); // the pool cavern
  dig(5, 12, 6, 12); dig(6, 13, 6, 13); // down from the mess hall
  dig(5, 14, 10, 19, ':'); // the mess hall
  dig(11, 14, 12, 19, 'G'); dig(12, 20, 12, 20, 'G'); // its gallery
  dig(12, 21, 12, 23, ':'); // the coal chute: a ramp up to the gallery...
  dig(12, 24, 12, 25); // ...from the store room
  dig(8, 20, 8, 20); // door between guard post and mess hall
  dig(7, 21, 10, 24); // the guard post
  dig(8, 25, 8, 27); // the corridor down to the cells
  dig(1, 28, 10, 28); // the passage along the cells
  dig(1, 29, 1, 32); // ...and a side corridor down the far side of the peddler's cell
  dig(11, 26, 13, 28); // the store room, at its east end
  dig(HOME - 1, 30, HOME + 1, 32, 'c'); dig(HOME, 29, HOME, 29, 'D'); // the cell the game starts in, and its door
  dig(HOME - 3, 30, HOME - 2, 32, 'c'); // the peddler's cell, west of it: only a wall of dirt between the two, and no door
  dig(8, 30, 9, 32); dig(8, 29, 8, 29); // the old prisoner's, to the east
  return grid;
}

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const yawQuat = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });

export function buildEscape(world, game) {
  const rng = mulberry32(8);
  const rand = (a, b) => a + rng() * (b - a);
  const grid = layout();
  const kind = (c, r) => grid[r]?.[c] ?? '#';
  const open = (c, r) => kind(c, r) !== '#';

  buildOverworld(world);

  // ---- the rock -------------------------------------------------------------------------
  const floor = world.addConvex({
    name: 'floor',
    pieces: [boxPoints(COLS * TILE, 1, ROWS * TILE, X(0) - 1 + COLS, -0.5, ROWS)],
    cuboid: [COLS, 0.5, ROWS, X(0) - 1 + COLS, -0.5, ROWS],
    sliceable: false,
    backdrop: true,
    flags: FLAG.NO_DEPTH | FLAG.DOTS,
  });
  const rock = [];
  const faces = (c, r) => {
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (open(c + i, r + j)) return true;
    return false;
  };
  /** One block for each run along a row of tiles that `test` picks out. */
  const runs = (test, y0, y1) => {
    // the rock right at the cave mouth is shaped to the cliff instead (below)
    const pick = (c, r) => test(c, r) && !(r <= 2 && Math.abs(X(c) - MOUTH_X) < 5);
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!pick(c, r)) continue;
        let e = c;
        while (e + 1 < COLS && pick(e + 1, r)) e++;
        rock.push(boxPoints((e - c + 1) * TILE, y1 - y0, TILE, (X(c) + X(e)) / 2, (y0 + y1) / 2, Z(r)));
        c = e;
      }
    }
  };
  runs((c, r) => !open(c, r) && faces(c, r), 0, TALL); // walls
  runs((c, r) => kind(c, r) === '.', LOW, TALL); // the rock over a low ceiling
  runs((c, r) => kind(c, r) === 'c', CELL, TALL);
  runs((c, r) => kind(c, r) === 'D', DOOR, TALL);
  runs((c, r) => kind(c, r) === ':' || kind(c, r) === 'G', TALL, TALL + 0.6); // a high ceiling
  runs((c, r) => kind(c, r) === 'G', 0, LEDGE); // the gallery itself
  // the gallery's parapet, and the chute's ramp up to it
  rock.push(boxPoints(0.25, 0.9, 12, X(11) - 1 + 0.125, LEDGE + 0.45, Z(16) + 1));
  const rampS = Z(23) + 1, rampN = Z(21) - 1;
  rock.push([X(12) - 1, X(12) + 1].flatMap((x) => [V(x, 0, rampS), V(x, 0, rampN), V(x, LEDGE, rampN)]));
  // The cave mouth: the land has a gap in its cliff here (see overworld.js), and
  // the rock fills it to the same slope, leaving the passage through.
  const slope = CLIFF / 5;
  const wedge = (x0, x1, y0) => [x0, x1].flatMap((x) => [V(x, y0, y0 / slope), V(x, y0, 6.2), V(x, CLIFF + 1.2, 5.2), V(x, CLIFF + 1.2, 6.2)]);
  rock.push(wedge(MOUTH_X - 5.2, MOUTH_X - 1, 0), wedge(MOUTH_X + 1, MOUTH_X + 5.2, 0), wedge(MOUTH_X - 1, MOUTH_X + 1, LOW));
  world.addConvex({ name: 'rock', pieces: rock, sliceable: false });

  // ---- the cell the game begins in --------------------------------------------------------
  // The wizard starts rooted in front of its west wall, three metres back and
  // square on (see cell.js and page/Home.js). That wall is dirt, with a small
  // hole the peddler in the next cell talks through; the jar and its spout stand
  // against it. Nothing else may stand between the wizard and that wall, and the
  // bars of the doorway are in the north wall, out of sight to the right.
  const north = Z(30) - 1; // the inside face of the cells' north wall
  const west = X(HOME) - 3; // ...and of the wizard's west wall: the peddler's cell is beyond it
  const frame = wallFrame({ x: west, z: Z(31) }, 'west');
  const hole = { u: 1.0, y: 1.47, w: 0.34, h: 0.24 }; // at eye height, right of centre
  dirtWall(world, frame, { u0: -3, u1: 3, height: CELL, hole });
  dirtWall(world, frame, { u0: -3, u1: 3, height: CELL, v: -(2 * TILE - 0.3) }); // the peddler's far wall: the corridor is behind it
  const holeAt = frame.world(hole.u, hole.y, 0);
  const home = furnishCell(world, {
    wall: { x: west, z: Z(31) },
    facing: 'west',
    ceiling: CELL,
    // slumped in the corner of his cell, against its south wall: heard through the hole, never seen through
    // it, and clear of anywhere the wizard might cut their way in (all but the last half metre of the wall)
    peddlerAt: { ...frame.world(-2.62, 0, -0.95), yaw: Math.PI },
    knockAt: { x: holeAt.x, y: hole.y, z: holeAt.z }, // where his voice comes from
    outside: { x: X(1), z: Z(31) }, // in the side corridor
  });
  // The doorway has iron bars, flush with the north wall and set in the stone
  // top and bottom. Un-writing them whole costs a lot of magic; a cut through
  // each end costs very little. (The dirt walls are the easy way out.)
  {
    const bars = [];
    for (let i = 0; i < 8; i++) bars.push(prismPoints(0.03, 0.03, DOOR, 6, 0).map((p) => p.set(p.x - 0.875 + i * 0.25, p.y, p.z)));
    // (the rails stop short of the jambs: a section cut free must be able to fall, not wedge in the doorway)
    bars.push(boxPoints(TILE - 0.14, 0.06, 0.05, 0, 0.6, 0), boxPoints(TILE - 0.14, 0.06, 0.05, 0, 2.1, 0));
    world.addConvex({ name: 'cell bars', position: [X(HOME), 0, north - 0.07], pieces: bars, toughness: 170, density: 7, anchored: 'ends' });
  }
  // somewhere to have slept (against the east wall, behind the wizard)
  world.addConvex({ name: 'pallet', position: [X(HOME) + 1.9, 0, Z(32) + 0.4], pieces: [boxPoints(1.9, 0.18, 0.9, 0, 0.09, 0)], ...WOOD });
  world.addConvex({ name: 'bucket', type: 'dynamic', position: [X(HOME) + 2.5, 0.02, Z(30) - 0.4], pieces: [prismPoints(0.16, 0.2, 0.34, 8, 0)], ...WOOD });
  world.addConvex({ name: 'pallet', position: [X(HOME - 2) - 0.3, 0, Z(32) + 0.4], pieces: [boxPoints(1.9, 0.18, 0.9, 0, 0.09, 0)], ...WOOD }); // the peddler's

  // ---- the old prisoner, behind bars across the passage ------------------------------------
  // Bars are set in the stone at both ends: one cut leaves them hanging.
  const pieces = [];
  for (let i = 0; i < 8; i++) pieces.push(prismPoints(0.03, 0.03, LOW, 6, 0).map((p) => p.set(p.x - 0.875 + i * 0.25, p.y, p.z)));
  pieces.push(boxPoints(TILE, 0.06, 0.05, 0, 0.6, 0), boxPoints(TILE, 0.06, 0.05, 0, 2.5, 0));
  world.addConvex({ name: 'cell bars', position: [X(8), 0, Z(29)], pieces, toughness: 170, density: 7, anchored: 'ends' });
  world.addConvex({
    name: 'the old prisoner',
    type: 'dynamic',
    upright: true,
    fine: true,
    position: [X(8) + 0.3, 0.02, Z(30) + 0.4],
    rotation: yawQuat(Math.PI - 0.2), // at his bars, looking out
    pieces: model.human(mulberry32(3)),
    talk: 'prisoner',
    toughness: 950,
  });

  // ---- the store room, and the chute behind its crates --------------------------------------
  const sx = X(12) - 0.1, sz = Z(26) - 0.6; // the chute opens in the north wall
  for (const dx of [-0.72, 0, 0.72]) { crate(world, sx + dx, 0, sz); crate(world, sx + dx * 0.98, 0.72, sz + 0.02); }
  crate(world, X(13) + 0.4, 0, Z(28) + 0.4);
  oilBarrel(world, X(13) + 0.3, Z(27) - 0.4);
  oilBarrel(world, X(13) + 0.4, Z(27) + 0.5);
  world.addConvex({ name: 'shelf', position: [X(11) - 0.1, 0, Z(26) - 0.75], pieces: [boxPoints(1.6, 0.06, 0.4, 0, 1.0, 0), boxPoints(1.6, 0.06, 0.4, 0, 1.6, 0), boxPoints(0.06, 1.7, 0.4, -0.8, 0.85, 0), boxPoints(0.06, 1.7, 0.4, 0.8, 0.85, 0)], ...WOOD });
  pickup(world, '~', [X(12), 1.1, Z(27) + 0.3]);

  // ---- the guard post: two goblins with nothing to do but talk ---------------------------------
  // They stand at their brazier with their backs to the cells, and the door to the mess hall in plain view.
  const fire = { x: X(9) + 0.6, z: Z(21) + 0.6 };
  brazier(world, fire.x, fire.z, 1.0);
  const facing = (x, z) => Math.atan2(fire.x - x, fire.z - z);
  const gruk = spawn(world, GOBLIN, fire.x - 1.2, fire.z + 1.6, facing(fire.x - 1.2, fire.z + 1.6));
  const snag = spawn(world, GOBLIN, fire.x + 1.2, fire.z + 1.6, facing(fire.x + 1.2, fire.z + 1.6));
  crate(world, X(10) + 0.4, 0, Z(24) + 0.4);
  world.addConvex({ name: 'stool', type: 'dynamic', position: [X(7), 0.02, Z(23)], pieces: [prismPoints(0.2, 0.2, 0.45, 8, 0)], ...WOOD });

  // ---- the mess hall, under the gallery ---------------------------------------------------------
  const tx = X(8), tz = Z(16) + 1;
  table(world, tx, tz);
  const dice1 = spawn(world, GOBLIN, tx - 1.75, tz, Math.PI / 2); // facing east across the table
  const dice2 = spawn(world, GOBLIN, tx + 1.75, tz, -Math.PI / 2); // back to the gallery
  candelabra(world, tx, TALL, tz, 3.7);
  oilBarrel(world, tx - 0.4, tz + 1.0); // right by the table, under the lamp
  oilBarrel(world, tx + 0.5, tz - 1.0);
  oilBarrel(world, X(5), Z(19) + 0.3);
  crate(world, X(5) - 0.3, 0, Z(14));
  crate(world, X(5) + 0.45, 0, Z(14) - 0.2);
  crate(world, X(10) + 0.2, 0, Z(19) + 0.3);
  // the gallery: the reward for finding it is fire, and somewhere to use it from
  pickup(world, '^', [X(12) - 0.3, LEDGE + 1.1, Z(15)]);
  crate(world, X(12) + 0.4, LEDGE, Z(14) - 0.3);

  // ---- the caves ---------------------------------------------------------------------------------
  for (const [c, r, dx, dz, s] of [[3, 9, -0.5, -0.4, 0.7], [6, 11, 0.4, 0.5, 0.6], [5, 12, -0.6, 0.2, 0.5], [9, 9, 0.2, 0.6, 0.45], [3, 11, -0.4, 0.5, 0.8], [13, 3, 0, 0.5, 0.4], [4, 4, 0.5, 0, 0.4]]) {
    world.addConvex({ name: 'boulder', position: [X(c) + dx, -0.1, Z(r) + dz], pieces: [rockPoints(rng, s, s * 0.8, s * 0.9)], ...STONE });
  }
  const pool = { x: X(4) - 0.2, z: Z(10) + 0.3 };
  world.addConvex({
    name: 'pool', position: [pool.x, 0, pool.z], pieces: [prismPoints(1.7, 1.7, 0.05, 14, 0)],
    sliceable: false, backdrop: true, fill: '~', color: COLOR.WATER, flags: FLAG.FLAT | FLAG.NO_DEPTH,
  });
  pickup(world, '#', [pool.x, 1.0, pool.z]);
  // someone got this far before: what they carried is still here
  const dead = { x: X(6) + 0.3, z: Z(9) + 0.2 };
  world.addConvex({
    name: 'dead adventurer', position: [dead.x, 0, dead.z], rotation: yawQuat(0.7), toughness: 60,
    pieces: [boxPoints(0.45, 0.22, 0.7, 0, 0.11, 0), boxPoints(0.16, 0.16, 0.8, -0.12, 0.08, -0.75), boxPoints(0.16, 0.16, 0.8, 0.13, 0.08, -0.72), at(ellipsoidPoints(0.12, 0.12, 0.13), 0, 0.12, 0.5)],
  });
  pickup(world, '^', [dead.x + 0.2, 1.0, dead.z - 0.3]);
  // the crevice round the den is webbed shut, and something small lives in it
  web(world, X(4), Z(8), 'x', LOW);
  web(world, X(4), Z(5), 'x', LOW);
  web(world, X(10), Z(3), 'z', LOW);
  spawn(world, SPIDERLING, X(7), Z(3), -Math.PI / 2);

  // ---- the den -------------------------------------------------------------------------------------
  const nest = { x: X(16), z: Z(8) }; // over against the east wall: the way round is by the north one
  const giant = spawn(world, GIANT_SPIDER, nest.x, nest.z, 2.2, 0, { asleep: true });
  // the roof over it is rotten with stalactites: held by their roots
  for (const [dx, dz, len, r] of [[0.2, -0.2, 3.4, 0.55], [-1.1, 0.9, 2.8, 0.45], [1.2, 0.8, 3.0, 0.5], [3.6, -2.4, 2.2, 0.35], [-4.4, 1.8, 2.5, 0.4]]) {
    world.addConvex({ name: 'stalactite', position: [nest.x + dx, TALL, nest.z + dz], pieces: [prismPoints(0.05, r, len, 8, -len)], ...STONE, toughness: 12, hang: true }); // rotten: cheap to cut
  }
  spawn(world, SPIDERLING, X(12), Z(10), 1.2, 0, { asleep: true });
  spawn(world, SPIDERLING, X(14), Z(10) + 0.3, -0.4, 0, { asleep: true });
  for (let i = 0; i < 6; i++) {
    const s = rand(0.3, 0.5);
    world.addConvex({ name: 'egg sac', position: [X(16) - 1 + i * 0.85 + rand(-0.1, 0.1), 0, Z(10) + rand(-0.5, 0.5)], pieces: [at(ellipsoidPoints(s, s * 1.2, s), 0, s * 1.1, 0)], toughness: 12, flammable: 2, density: 0.4 });
  }
  world.addConvex({ name: 'bones', position: [X(11), 0, Z(7)], pieces: [boxPoints(0.7, 0.08, 0.08, 0, 0.04, 0), boxPoints(0.08, 0.08, 0.6, 0.2, 0.04, 0.2), at(ellipsoidPoints(0.11, 0.1, 0.12), -0.5, 0.1, 0.1)], toughness: 60 });

  // ---- talk, and things that happen as you go -----------------------------------------------------
  const post = chatter(game, gruk, snag, [
    [0, 'Cold as a witch\'s cellar down here.'],
    [1, 'Could be worse. Could be on spider duty.'],
    [0, 'Don\'t. Krag went down the caves last week. Only his boots came back.'],
    [1, 'The big one sleeps, mostly. Long as nobody goes stamping about.'],
    [0, 'Boss wants that old coal chute in the store room bricked up.'],
    [1, 'The one behind the crates? Comes out on the gallery over the mess hall.'],
    [0, 'Anyone could creep up there and drop the lamp on our heads.'],
    [1, 'Who? The prisoners? They can\'t get through a bit of iron.'],
  ]);
  const mess = chatter(game, dice1, dice2, [
    [0, 'Seven. Pay up.'],
    [1, 'Those are my dice. You\'ve swapped them.'],
    [0, 'Mind your pipe near those barrels. That\'s lamp oil.'],
    [1, 'And that lamp chain\'s rusted near through. I keep saying.'],
    [0, 'Roll.'],
  ]);

  const once = [
    [(p) => (p.z < north - 2 && p.z > Z(27)) || p.x < X(1) + 0.9, () => game.say('Out. Voices, up the corridor to the north. C to go quietly: running is heard a long way off.', 9)],
    [(p) => p.z < Z(13) + 1 && p.z > Z(11) && p.x < X(8), () => game.say('The cut stone ends. Beyond is cave, and the smell of something that is not goblin.', 8)],
    [(p) => p.x > X(7) - 1 && p.z < Z(10) && p.z > Z(8), () => game.say('It opens out ahead. Something very large is asleep in there. It hears better than it sees.', 10)],
    [(p) => p.z < Z(2), () => game.say('Daylight.', 4)],
    [(p) => p.z < -2, () => dragonFlyover(world, game)],
    [(p) => p.z < -13, () => game.say('The whole country lies below you: a lake, a village, a castle on its hill, and far out on the water an island that is all one mountain. The dragon went home to it.', 14)],
  ];
  floor.update = (ent, dt) => {
    if (game.home?.rooted) return; // the opening is still going on in the cell: nothing out here has started
    // without the opening (?home=off) nobody takes down the blank sheet it hangs behind the bars
    if (!game.home && home.blind) { world.remove(home.blind); home.blind = null; }
    post(dt);
    mess(dt);
    const p = game.player.position;
    for (let i = once.length - 1; i >= 0; i--) {
      if (once[i][0](p)) { once[i][1](); once.splice(i, 1); }
    }
    // waking the giant is worth a word
    if (giant.creature.awake && !floor.woke) { floor.woke = true; game.say('The giant spider unfolds itself. It is awake.', 6); }
  };

  return {
    home, // the opening happens in the cell (page/Home.js); without it (?home=off) you just start there
    start: { x: X(HOME), y: 0, z: Z(31) },
    yaw: Math.PI / 2, // facing the dirt wall and the hole in it
    intro: 'A cell: dirt to the west, iron bars to the north. E lets you lay hands on the text of the world: drag across it, press Delete. It costs magic.',
  };
}

/**
 * Two creatures talking to each other, turn and turn about, for as long as
 * neither has anything else on its mind. Returns the function that keeps it
 * going. lines: [who (0 or 1), what they say]
 */
function chatter(game, a, b, lines) {
  let i = 0, wait = 2.5, talking = false;
  const idle = (g) => !g.creature.dead && !g.creature.awake && g.creature.aware < 0.3 && !g.creature.investigate;
  return (dt) => {
    if (!idle(a) || !idle(b)) {
      // something has their attention: the talk stops, and takes a while to start again
      if (talking) { game.fx.hush(a); game.fx.hush(b); talking = false; }
      wait = 5;
      return;
    }
    // no point in saying it if the player can't hear
    const p = game.player.position, t = a.body.translation();
    if (Math.hypot(p.x - t.x, p.z - t.z) > 24) return;
    if ((wait -= dt) > 0) return;
    const [who, text] = lines[i % lines.length];
    game.fx.say(who ? b : a, text, 1.75);
    talking = true;
    wait = 2.4 + text.length * 0.06;
    if (++i % lines.length === 0) wait += 6;
  };
}

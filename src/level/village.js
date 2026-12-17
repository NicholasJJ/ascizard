// Visual test scene: a small medieval village tucked into the mountains, with a
// market square, a castle on a knoll at the head of the valley, and forested
// cliffs all round. The player starts on the road in, looking down the valley.
//
// It is also the test bed for icons: most things here say what they should be
// drawn as once they are too small on screen to read as outlines.
import {
  boxPoints, prismPoints, icoPoints, rockPoints, gablePoints, pyramidPoints, offsetPoints, mulberry32, fbm, smoothstep,
} from '../world/shapes.js';
import { FLAG, makeIcons } from '../world/World.js';
import * as model from './models.js';

/**
 * Icons, largest first. One string per text row; spaces are see-through.
 * A thing is drawn as its icon once it is smaller on screen than the icon,
 * steps down the list as it shrinks further, and finally isn't drawn at all.
 */
const ICON = {
  pine: [[' ^ ', '/^\\', '/^\\', ' | '], ['^', '^', '|'], ['^', '|'], ['^']],
  oak: [[' _ ', '(_)', ' | '], ['o', '|'], ['o']],
  house: [
    ['  ____  ', ' /    \\ ', '/______\\', '|_[]_n_|'],
    [' __ ', '/__\\', '|__|'],
    ['/\\', '[]'],
    ['n'],
  ],
  chapel: [
    ['   +   ', '   A   ', '  /_\\  ', ' _|_|__', '/      \\', '|_n__[]|'],
    [' + ', ' A ', '/_\\', '|_|'],
    ['+', 'A'],
    ['t'],
  ],
  castle: [
    [
      '           |>          ',
      '    _     _|_     _    ',
      '   /_\\   |___|   /_\\   ',
      ' __|_|___|   |___|_|__ ',
      ' |_|_|_|_|   |_|_|_|_| ',
      ' |       |___|       | ',
      ' |_______|/^\\|_______| ',
    ],
    ['     |>    ', ' A  _|_  A ', '[_]_| |_[_]', '|___|^|___|'],
    ['A_n_A', '|_^_|'],
    ['M'],
  ],
  person: [['  o  ', ' /|\\ ', '/ | \\', ' / \\ ', '/   \\'], [' o ', '/|\\', '/ \\'], ['o', 'A'], ['i']],
  cat: [['cat']],
  dog: [['dog']],
  hen: [['hen']],
  ewe: [['ewe']],
  barrel: [['()']],
  crate: [['[]']],
  stall: [['.--.', '|  |'], ['m']],
  well: [[' _ ', '(_)'], ['u']],
  cart: [['__', 'oo']],
  hay: [['(=)']],
  sign: [['T']],
  rock: [['.-.'], [',']],
  cloud: [
    ['    .--.     ', ' .-(    ).-. ', '(___.__)____)'],
    [' .--. ', '(____)'],
    ['~~'],
  ],
  // birds flap: their icon alternates between these two sets
  dragon: [['\\\\_/^\\_//', '    V~~   '], ['~^v^~'], ['w']],
  birdUp: [['\\v/'], ['v']],
  birdDown: [['-v-'], ['-']],
};

const SQUARE = { x: 0, z: 22 };
const CASTLE = { x: 0, z: -40, top: 9, flat: 17, foot: 34 };

const yawQuat = (a) => ({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
const makeBirdIcons = (spec) => makeIcons(spec);

/** How far from the centre the valley floor reaches in a given direction. */
function valleyRadius(ang) {
  return 58 + 10 * Math.sin(ang * 3 + 1) + 6 * Math.sin(ang * 5 + 2.1);
}

/** 1 along the road that leaves the valley to the south, 0 away from it. */
function pass(x, z) {
  return Math.exp(-((x / 15) ** 2)) * smoothstep(26, 44, z); // fully open before the cliffs begin
}

function height(x, z) {
  const r = Math.hypot(x, z), ang = Math.atan2(z, x);
  const R = valleyRadius(ang);
  let h = 0;
  h += smoothstep(R, R + 7, r) * 14; // the cliffs around the valley floor
  h += smoothstep(R + 7, R + 45, r) * 6; // a wooded shelf above them
  const R2 = R + 44 + 8 * Math.sin(ang * 4 + 0.5);
  h += smoothstep(R2, R2 + 9, r) * 24; // a second, higher band of cliffs
  const m = Math.max(0, r - R2 - 9);
  h += m * (0.32 + 0.45 * fbm(x * 0.008 + 7, z * 0.008 - 3)); // the mountains proper (low enough to leave some sky)
  h += (fbm(x * 0.02, z * 0.02) - 0.5) * 30 * smoothstep(0, 50, m); // ...with ridges and gullies
  h += (fbm(x * 0.05 + 2, z * 0.05) - 0.5) * 4 * smoothstep(R + 7, R + 16, r); // rough ground on the shelf
  // the road out: a notch through the southern cliffs, climbing gently
  const p = pass(x, z);
  h = h * (1 - 0.97 * p) + p * Math.max(0, z - 52) * 0.09;
  // the valley floor rolls a little, so it isn't a featureless plane
  h += (fbm(x * 0.035 + 3, z * 0.035 + 11) - 0.5) * 1.5 * (1 - smoothstep(R - 6, R + 2, r) * (1 - p));
  // the castle's knoll
  const dc = Math.hypot(x - CASTLE.x, z - CASTLE.z);
  return Math.max(h, CASTLE.top * (1 - smoothstep(CASTLE.flat, CASTLE.foot, dc)));
}

/** Where the ground is bare earth rather than grass: the roads, the square, the castle yard. */
function surface(x, z) {
  const wobble = (fbm(x * 0.2, z * 0.2, 2) - 0.5) * 1.6;
  if (Math.hypot(x - SQUARE.x, z - SQUARE.z) < 11 + wobble) return 1;
  if (Math.abs(x - wobble) < 2.4 && z > CASTLE.z + 11 && z < 140) return 1; // the road, castle gate to the pass
  if (Math.abs(x - CASTLE.x) < 11.5 && Math.abs(z - CASTLE.z) < 11.5) return 1;
  return 0;
}

export function buildVillage(world, game) {
  const rng = mulberry32(1337);
  const rand = (a, b) => a + rng() * (b - a);
  const terrain = world.addTerrain({ name: 'the valley', size: 560, segments: 140, height, surface });
  const H = terrain.heightAt;
  const slope = (x, z) => Math.hypot(H(x + 1.5, z) - H(x - 1.5, z), H(x, z + 1.5) - H(x, z - 1.5)) / 3;
  const onFloor = (x, z, margin = 0) => Math.hypot(x, z) < valleyRadius(Math.atan2(z, x)) - margin;
  const nearCastle = (x, z, d) => Math.hypot(x - CASTLE.x, z - CASTLE.z) < d;

  // Keep things from being placed on top of each other: a list of claimed discs.
  const claimed = [];
  const free = (x, z, r) => claimed.every((c) => Math.hypot(c.x - x, c.z - z) > c.r + r);
  const claim = (x, z, r) => claimed.push({ x, z, r });

  // ---- props ---------------------------------------------------------------

  const pine = (x, z, s) => world.addConvex({
    name: 'pine',
    position: [x, H(x, z), z],
    pieces: [prismPoints(0.22 * s, 0.16 * s, 2.2 * s, 6, -0.5), prismPoints(1.4 * s, 0, 5 * s, 12, 1.6 * s)],
    icons: ICON.pine,
  });
  const oak = (x, z, s) => world.addConvex({
    name: 'oak',
    position: [x, H(x, z), z],
    pieces: [prismPoints(0.3 * s, 0.24 * s, 2.6 * s, 6, -0.5), offsetPoints(icoPoints(1.9 * s, 1), 0, 3.6 * s, 0)],
    icons: ICON.oak,
  });
  const house = (x, z, yaw) => {
    const w = rand(5, 7.5), d = rand(6, 8.5), tall = rng() < 0.3, hh = (tall ? 5.2 : 3.2) + rng() * 0.6, rh = rand(2.4, 3.6);
    claim(x, z, Math.hypot(w, d) / 2 + 0.5);
    return world.addConvex({
      name: 'house',
      position: [x, H(x, z), z],
      rotation: yawQuat(yaw),
      pieces: [
        boxPoints(w, hh + 0.5, d, 0, hh / 2 - 0.25, 0),
        gablePoints(w, d, rh, hh),
        boxPoints(0.7, rh * 0.5 + 1.2, 0.7, w * 0.22, hh + rh * 0.75 + 0.3, d * 0.2), // chimney
      ],
      icons: ICON.house,
    });
  };
  const loose = (name, x, z, pieces, icons, extra = {}) => world.addConvex({
    name, type: 'dynamic', position: [x, H(x, z) + (extra.lift ?? 0.02), z], pieces, icons, iconCull: 0.2, fine: true, ...extra,
  });
  // living things keep their feet under them
  const creature = (name, x, z, yaw, pieces, icons, extra = {}) => loose(name, x, z, pieces, icons, { rotation: yawQuat(yaw), upright: true, ...extra });
  // `talk` names the script in /dialogue this person speaks from
  const person = (name, talk, x, z, yaw = 0) => creature(name, x, z, yaw, model.human(rng), ICON.person, { talk });
  const barrel = (x, z) => loose('barrel', x, z, model.barrel(), ICON.barrel);
  const crate = (x, z, y = 0) => loose('crate', x, z, [boxPoints(0.7, 0.7, 0.7, 0, 0.35, 0)], ICON.crate, { lift: y + 0.02, density: 0.6 });
  const stall = (x, z, yaw) => {
    claim(x, z, 2);
    return world.addConvex({
      name: 'market stall',
      position: [x, H(x, z), z],
      rotation: yawQuat(yaw),
      pieces: [
        boxPoints(2.4, 0.9, 1.1, 0, 0.45, 0),
        ...[[-1.15, -0.5], [1.15, -0.5], [-1.15, 0.5], [1.15, 0.5]].map(([px, pz]) => boxPoints(0.12, 2.2, 0.12, px, 1.1, pz)),
        gablePoints(2.4, 1.1, 0.7, 2.2, 0.25),
      ],
      icons: ICON.stall,
    });
  };

  // ---- the market square ------------------------------------------------------

  claim(SQUARE.x, SQUARE.z, 11); // keep buildings off the square itself
  world.addConvex({
    name: 'well',
    position: [SQUARE.x, H(SQUARE.x, SQUARE.z), SQUARE.z],
    pieces: [
      prismPoints(1.1, 1.1, 1.3, 10, -0.4),
      boxPoints(0.16, 2.3, 0.16, -0.9, 1.15, 0),
      boxPoints(0.16, 2.3, 0.16, 0.9, 1.15, 0),
      gablePoints(2.2, 1.2, 0.8, 2.3, 0.2),
    ],
    icons: ICON.well,
  });
  for (const [dx, dz, yaw] of [[-6, -4, 0.2], [6, -5, -0.3], [-7, 4, 1.4], [7, 5, -1.5], [2, 8, 0.1]]) stall(SQUARE.x + dx, SQUARE.z + dz, yaw);
  for (const [dx, dz] of [[-4.4, -4.6], [-4.0, -3.7], [7.6, -4.2], [3.8, 7.6], [-7.6, 6.2], [8.2, 6.6]]) barrel(SQUARE.x + dx, SQUARE.z + dz);
  for (const [dx, dz, y] of [[4.3, -5.6, 0], [5.0, -6.0, 0], [4.6, -5.8, 0.72], [-8.4, 2.4, 0], [0.4, 9.4, 0]]) crate(SQUARE.x + dx, SQUARE.z + dz, y);
  for (const [name, talk, dx, dz, yaw] of [
    ['the mayor', 'mayor', -1.5, 2.2, 1],
    ['the gossip', 'gossip', 1.2, 3.1, -2],
    ['the merchant', 'merchant', -5.2, -2.6, 0.3],
    ['a villager', 'villager', 5.2, -3.4, -0.4],
    ['a villager', 'villager', -6.2, 5.6, 1.6],
    ['a villager', 'villager', 3.2, 6.2, 0],
    ['a villager', 'villager', 0.5, -6.5, 3],
  ]) person(name, talk, SQUARE.x + dx, SQUARE.z + dz, yaw);
  creature('the cat', SQUARE.x + 1.6, SQUARE.z - 0.6, 2.2, model.cat(), ICON.cat, { talk: 'cat' });
  creature('dog', SQUARE.x - 3.2, SQUARE.z + 7.4, -0.8, model.dog(), ICON.dog);
  for (const [dx, dz, yaw] of [[9.5, 0.5, 0.3], [10.2, 1.4, 2], [9.2, 2.2, -1.2], [10.8, 0.2, 3.6]]) creature('hen', SQUARE.x + dx, SQUARE.z + dz, yaw, model.hen(), ICON.hen);
  loose('cart', SQUARE.x - 2.5, SQUARE.z + 13, model.cart(), ICON.cart, { rotation: yawQuat(0.4) });

  // ---- houses in two rough rings around the square, a chapel among them --------

  const place = (ang, radius) => [SQUARE.x + Math.cos(ang) * radius, SQUARE.z + Math.sin(ang) * radius];
  const deg = Math.PI / 180;
  for (const a of [18, 52, 128, 162, 198, 232, 308, 342]) {
    const ang = (a + rand(-5, 5)) * deg;
    const [x, z] = place(ang, rand(16.5, 18.5));
    house(x, z, -ang + rand(-0.15, 0.15));
  }
  const chapelAt = place(176 * deg, 31);
  claim(chapelAt[0], chapelAt[1], 9);
  world.addConvex({
    name: 'chapel',
    position: [chapelAt[0], H(chapelAt[0], chapelAt[1]), chapelAt[1]],
    rotation: yawQuat(0.12),
    pieces: [
      boxPoints(7, 6.5, 12, 0, 2.75, 0),
      gablePoints(7, 12, 3.6, 6),
      boxPoints(3.6, 14, 3.6, 0, 6.5, -7.6),
      pyramidPoints(4.2, 4.2, 5.5, 13.5, 0, -7.6),
    ],
    icons: ICON.chapel,
  });
  for (const a of [4, 36, 66, 114, 144, 206, 238, 300, 330]) {
    const ang = (a + rand(-6, 6)) * deg;
    const [x, z] = place(ang, rand(28, 32));
    if (!onFloor(x, z, 9) || nearCastle(x, z, CASTLE.foot + 5) || !free(x, z, 5)) continue;
    house(x, z, rng() * Math.PI);
  }
  // hay by the outer houses, a signpost where the road comes in
  for (const [x, z] of [[-24, 44], [-25.4, 44.6], [-24.6, 43.0], [26, 41]]) loose('hay bale', x, z, [boxPoints(1.2, 0.9, 0.9, 0, 0.45, 0)], ICON.hay);
  world.addConvex({
    name: 'signpost',
    position: [3.5, H(3.5, 56), 56],
    pieces: [boxPoints(0.14, 2.1, 0.14, 0, 1.05, 0), boxPoints(1.0, 0.36, 0.08, 0.3, 1.85, 0)],
    icons: ICON.sign,
  });

  // ---- a pasture -------------------------------------------------------------------

  const fence = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0), along = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const pieces = [0.5, 0.95].map((y) => (along ? boxPoints(len, 0.1, 0.08, 0, y, 0) : boxPoints(0.08, 0.1, len, 0, y, 0)));
    // posts are long enough to reach the ground where it dips
    for (let t = 0; t <= len + 0.01; t += len / Math.round(len / 2.4)) {
      pieces.push(along ? boxPoints(0.14, 1.9, 0.14, t - len / 2, 0.2, 0) : boxPoints(0.14, 1.9, 0.14, 0, 0.2, t - len / 2));
    }
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    world.addConvex({ name: 'fence', position: [mx, H(mx, mz), mz], pieces });
  };
  const P = { x0: 34, z0: 6, x1: 48, z1: 20 };
  claim((P.x0 + P.x1) / 2, (P.z0 + P.z1) / 2, 11);
  fence(P.x0, P.z0, P.x1, P.z0);
  fence(P.x0, P.z1, P.x1, P.z1);
  fence(P.x1, P.z0, P.x1, P.z1);
  fence(P.x0, P.z0, P.x0, P.z0 + 9); // a gap by the corner for a gate
  for (const [x, z, yaw] of [[38, 10, 0.4], [43, 13, 2.1], [40, 16.5, -1], [45, 9, 1.2], [37.5, 15, 0]]) {
    creature('sheep', x, z, yaw, model.sheep(), ICON.ewe);
  }
  person('the shepherd', 'shepherd', P.x0 - 1.4, P.z0 + 11, -1.4); // by the pasture gate

  // ---- the castle ------------------------------------------------------------------

  const cy = CASTLE.top;
  const at = (x, z) => [CASTLE.x + x, cy, CASTLE.z + z];
  const merlon = (x, z) => boxPoints(1.2, 0.9, 1.2, x, 6.45, z);
  const walls = [
    boxPoints(24, 7, 1.2, 0, 2.5, -12),
    boxPoints(1.2, 7, 24, -12, 2.5, 0),
    boxPoints(1.2, 7, 24, 12, 2.5, 0),
    boxPoints(9.6, 7, 1.2, -7.2, 2.5, 12),
    boxPoints(9.6, 7, 1.2, 7.2, 2.5, 12),
    boxPoints(4.8, 1.6, 1.2, 0, 5.2, 12), // over the gate
  ];
  for (let t = -9.6; t <= 9.61; t += 2.4) walls.push(merlon(t, -12), merlon(t, 12), merlon(-12, t), merlon(12, t));
  // the wall's icon stands for the whole castle, so it is measured against the whole castle
  const castle = world.addConvex({
    name: 'castle', position: at(0, 0), density: 2, pieces: walls, icons: ICON.castle, iconBox: [-15, -1, -15, 15, 18, 15],
  });
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    world.addConvex({
      name: 'castle tower',
      position: at(sx * 12, sz * 12),
      density: 2,
      hideWith: castle,
      pieces: [prismPoints(2.5, 2.5, 10.5, 12, -1.5), prismPoints(3.0, 0, 3.6, 12, 9)],
    });
  }
  for (const sx of [-1, 1]) {
    world.addConvex({
      name: 'gatehouse',
      position: at(sx * 3.7, 12.7),
      density: 2,
      hideWith: castle,
      pieces: [boxPoints(2.4, 9.5, 2.6, 0, 3.75, 0), pyramidPoints(3, 3.2, 2.4, 8.5)],
    });
  }
  world.addConvex({
    name: 'keep',
    position: at(0, -4.5),
    density: 2,
    hideWith: castle,
    pieces: [
      boxPoints(9, 13, 8, 0, 5.5, 0),
      ...[[-3.8, -3.3], [3.8, -3.3], [-3.8, 3.3], [3.8, 3.3], [0, -3.3], [0, 3.3]].map(([x, z]) => boxPoints(1.4, 1.2, 1.4, x, 12.6, z)),
      boxPoints(0.14, 4.4, 0.14, 0, 14.2, 0), // flagpole
      boxPoints(1.5, 0.8, 0.06, 0.8, 15.9, 0),
    ],
  });
  claim(CASTLE.x, CASTLE.z, CASTLE.foot);
  person('the guard', 'guard', CASTLE.x + 3.4, CASTLE.z + 15.4, 0.2); // outside the gate

  // ---- forest: thick on the shelves above the cliffs, a few trees on the valley floor ---

  const taken = new Set();
  let trees = 0;
  for (let i = 0; i < 9000 && trees < 440; i++) {
    const x = rand(-235, 235), z = rand(-235, 235), r = Math.hypot(x, z);
    if (r > 225 || onFloor(x, z, -8) || pass(x, z) > 0.25 || slope(x, z) > 0.55) continue;
    if (fbm(x * 0.03 + 9, z * 0.03) < 0.36 + r * 0.0006) continue; // clumps and clearings, thinning with distance
    const key = `${Math.round(x / 3.2)},${Math.round(z / 3.2)}`;
    if (taken.has(key)) continue;
    taken.add(key);
    const high = H(x, z) > 62;
    if (high || rng() < 0.72) pine(x, z, rand(0.8, 1.5) * (high ? 0.85 : 1));
    else oak(x, z, rand(0.9, 1.4));
    trees++;
  }
  for (let i = 0, n = 0; i < 400 && n < 16; i++) {
    const x = rand(-70, 70), z = rand(-66, 62);
    if (!onFloor(x, z, 4) || onFloor(x, z, 15) || pass(x, z) > 0.15 || !free(x, z, 3)) continue;
    claim(x, z, 3);
    oak(x, z, rand(0.9, 1.3));
    n++;
  }
  // boulders fallen from the cliffs
  for (let i = 0, n = 0; i < 400 && n < 14; i++) {
    const x = rand(-72, 72), z = rand(-66, 62);
    if (!onFloor(x, z, 1) || onFloor(x, z, 7) || pass(x, z) > 0.1 || !free(x, z, 2.5)) continue;
    claim(x, z, 2.5);
    const s = rand(0.6, 1.7);
    world.addConvex({ name: 'boulder', position: [x, H(x, z) - 0.1, z], pieces: [rockPoints(rng, s, s * 0.7, s * 0.9)], icons: ICON.rock });
    n++;
  }

  // ---- the sky: drifting clouds, and birds circling over the valley -----------------

  // most of the clouds ride above the far peaks, where they show from the valley; a few pass overhead
  for (let i = 0; i < 14; i++) {
    const wind = rand(2, 4);
    const far = i < 10, ang = rand(0, Math.PI * 2), dist = far ? rand(380, 680) : rand(60, 300);
    world.addConvex({
      name: 'cloud',
      position: [Math.cos(ang) * dist, far ? rand(240, 330) : rand(300, 380), Math.sin(ang) * dist],
      pieces: model.cloud(rng),
      anchored: false, // a cut-off piece of cloud stays where it is
      flags: FLAG.FLAT, // just its silhouette
      icons: ICON.cloud,
      noShadow: true,
      update(ent, dt, w) {
        const t = ent.body.translation();
        ent.body.setTranslation({ x: t.x > 720 ? t.x - 1440 : t.x + wind * dt, y: t.y, z: t.z }, false);
        w._syncOne(ent);
      },
    });
  }
  const up = makeBirdIcons(ICON.birdUp), down = makeBirdIcons(ICON.birdDown);
  for (const flock of [{ x: 8, z: 14, r: 34, y: 46, n: 5 }, { x: -40, z: -30, r: 52, y: 70, n: 4 }]) {
    for (let i = 0; i < flock.n; i++) {
      const radius = flock.r + rand(-9, 9), alt = flock.y + rand(-7, 7), speed = rand(8, 11), beat = rand(0.28, 0.4);
      let a = rand(0, Math.PI * 2), clock = rand(0, 1);
      world.addConvex({
        name: 'bird',
        position: [flock.x, alt, flock.z],
        pieces: model.bird(),
        fine: true,
        anchored: false,
        icons: ICON.birdUp,
        iconCull: 0.05,
        noShadow: true,
        update(ent, dt, w) {
          a += (speed / radius) * dt;
          clock += dt;
          ent.body.setTranslation({ x: flock.x + Math.cos(a) * radius, y: alt + Math.sin(a * 2) * 3, z: flock.z + Math.sin(a) * radius }, false);
          ent.body.setRotation(yawQuat(-a), false); // nose along the circle
          if (ent.icons) ent.icons = Math.floor(clock / beat) % 2 ? down : up;
          w._syncOne(ent);
        },
      });
    }
  }

  let da = 2.2;
  model.flap(world.addConvex({
    name: 'the dragon',
    position: [0, 150, -150],
    pieces: model.dragon(),
    anchored: false,
    icons: ICON.dragon,
    iconCull: 0.03,
    noShadow: true,
    update(ent, dt, w) {
      da += (17 / 190) * dt;
      ent.body.setTranslation({ x: Math.cos(da) * 190, y: 150 + Math.sin(da * 3) * 12, z: -140 + Math.sin(da) * 150 }, false);
      ent.body.setRotation(yawQuat(Math.atan2(-Math.sin(da) * 190, Math.cos(da) * 150)), false); // nose along its path
      w._syncOne(ent);
    },
  }));

  // every glyph is available here: this scene is for looking at, not for finding things
  game.glyphs.add('#');
  game.glyphs.add('@');
  return {
    start: { x: 0, y: H(0, 88), z: 88 },
    yaw: 0,
    intro: 'The road comes down into the village. To talk to someone: E, click near them, type, Enter.',
  };
}

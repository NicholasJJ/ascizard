// The crag's spring: cherry trees in blossom, grass the wind runs across, and
// petals on the wind (level/crag.js; ?pines for the forest as it was).
//
// Nothing here is in the world's physics but the trees. The grass and the
// petals are drawn straight into the text after the world is (view.post), so
// they cost nothing to step and spells can't touch them:
//   - the grass: on open ground, a tuft in most cells, tied to places in the
//     world. Gusts are patches of a noise field that move downwind; where one
//     is passing, the tufts lean over with it, flatten, and turn gold.
//   - the crowns of the cherries: outlined in pink, with blossom marks inside,
//     tied to places on them so they hold still as you move.
//   - petals: a few hundred, shaken off the nearest cherries, fluttering down
//     and carried off downwind, harder in a gust.
import * as THREE from 'three';
import { COLOR } from '../config.js';
import { FLAG } from '../world/World.js';
import { ellipsoidPoints, offsetPoints as at, fbm, smoothstep } from '../world/shapes.js';
import { spar } from './seaside.js';

export const WIND = { x: -0.92, z: -0.39, speed: 7 }; // (from the sea in the south-east, inland and along the cliff)
const GUST_SCALE = 0.02; // the size of a gust: 1/metres
const PETALS = 450;
const PETAL_RANGE = 55; // metres: petals come off the cherries this near you
const GRASS_CHARS = [39, 44, 34, 96, 46]; // ' , " ` .
const BLOOM_CHARS = [42, 39, 46, 111, 44, 42, 34, 46]; // * ' . o , * " .
const PETAL_CHARS = [39, 44, 46, 96, 42]; // ' , . ` *

/**
 * A cherry, standing on 0: a crooked trunk that forks, and a wide, flat crown
 * of clumps at the branches' ends. Returns { trunk, crown } (lists of pieces).
 */
export function cherry(rng, tall) {
  const fork = tall * (0.32 + rng() * 0.1), lean = rng() * 6.3, dx = Math.cos(lean) * tall * 0.07, dz = Math.sin(lean) * tall * 0.07;
  const r = 0.12 + tall * 0.022;
  const trunk = [spar([0, -0.3, 0], [dx, fork, dz], r * 1.25, r, 6)];
  const crown = [];
  const n = 3 + Math.floor(rng() * 2);
  for (let i = 0; i < n; i++) {
    const a = lean + (i / n) * Math.PI * 2 + rng() * 0.8, out = tall * (0.22 + rng() * 0.16), top = tall * (0.7 + rng() * 0.22);
    const end = [dx + Math.cos(a) * out, top, dz + Math.sin(a) * out];
    trunk.push(spar([dx, fork - 0.2, dz], end, r * 0.7, r * 0.3, 5));
    const w = tall * (0.2 + rng() * 0.08);
    crown.push(at(ellipsoidPoints(w, w * 0.55, w * (0.85 + rng() * 0.3), 1), end[0], end[1] + w * 0.15, end[2]));
  }
  const w = tall * 0.24; // and one over the middle, holding the clumps together
  crown.push(at(ellipsoidPoints(w, w * 0.5, w, 1), dx, tall * 0.88, dz));
  return { trunk, crown };
}

/** A cherry, far off, as it was: filled in. (?sprites=filled) */
export const CHERRY_FILLED = [
  ['   .*o*o*.   ', ' .*o*o*o*o*. ', '*o*o*o*o*o*o*', ' *o*o*o*o*o* ', '   `*o*o*`   ', '     \\|/     ', '      |      '],
  ['  .*o*o*.  ', '.*o*o*o*o*.', '*o*o*o*o*o*', ' `*o*o*o*` ', '    \\|/    ', '     |     '],
  [' .*o*o*. ', '*o*o*o*o*', ' *o*o*o* ', '   \\|/   ', '    |    '],
  [' .*o*. ', '*o*o*o*', ' `*o*` ', '   |   '],
  [' .*. ', '*o*o*', '  |  '],
  ['.*.', '*o*', ' | '],
  ['*o*'],
  ['*'],
];

/** A cherry, far off: drawn as it is up close, the outlines of its clumps and a few blossoms inside. */
export const CHERRY_OUTLINE = [
  ['  .-~-. .-.  ', ' (  \'  `   ) ', '(  *   .  \' )', ' `-._.-.__.\' ', '    \\ | /    ', '     \\|/     ', '      |      '],
  ['  .-~-.-.  ', ' (  \'  * ) ', '( *  .   \')', ' `-._.-.-\' ', '   \\ | /   ', '     |     '],
  [' .-~-.-. ', '( \' *  \')', ' `-.__.\' ', '   \\|/   ', '    |    '],
  [' .-~-. ', '( * \' )', ' `-.-\' ', '   |   '],
  [' .-. ', '( \' )', ' `|\' '],
  ['(*)', ' | '],
  ['*'],
];

/** Plant one cherry: its trunk in ink, its crown in pink. Returns the crown. */
export function plantCherry(world, rng, x, y, z, tall, rotation, wood, icons = CHERRY_OUTLINE) {
  const { trunk, crown } = cherry(rng, tall);
  const trunkEnt = world.addConvex({ name: 'a cherry tree', position: [x, y, z], rotation, pieces: trunk, ...wood, toughness: 5, flags: FLAG.FLAT | FLAG.RIMS, noMirror: true });
  const ent = world.addConvex({ name: 'cherry blossom', position: [x, y, z], rotation, pieces: crown, toughness: 0.5, flammable: 2, density: 0.1, flags: FLAG.FLAT | FLAG.RIMS, color: COLOR.BLOSSOM, noMirror: true, sliceable: false, icons, iconSolid: false });
  ent.tall = tall;
  trunkEnt.hideWith = ent; // (its icon has the trunk in it)
  return ent;
}

/**
 * Put the grass, the blossom and the petals into the view.
 * terrain: the ground (its surface: 0 grass, 1 earth, 2 sand); H(x, z): its height; crowns: the cherries' crowns.
 */
export function addBloom(world, game, { terrain, H, crowns }) {
  const view = game.view;
  const crownIds = new Set(crowns.map((c) => c.id));
  const crownAt = crowns.map((c) => { const p = c.body.translation(); return { x: p.x, y: p.y, z: p.z, tall: c.tall ?? 8 }; });
  const petals = [];
  let last = game.time, near = [], nearAge = 99;
  const gust = (x, z, t) => fbm((x - WIND.x * WIND.speed * t) * GUST_SCALE + 7, (z - WIND.z * WIND.speed * t) * GUST_SCALE - 3, 3);
  const hash = (a, b, c) => {
    let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  };
  const right = new THREE.Vector3();

  function step(dt, t) {
    const cam = view.camera.position;
    // the cherries near enough to shed on you, found again now and then
    if ((nearAge += dt) > 1) {
      nearAge = 0;
      near = crownAt.filter((c) => Math.hypot(c.x - cam.x, c.z - cam.z) < PETAL_RANGE);
    }
    let k = 0;
    for (const p of petals) {
      if ((p.life -= dt) <= 0 || p.y < H(p.x, p.z) - 0.2) continue;
      const g = smoothstep(0.45, 0.75, gust(p.x, p.z, t));
      const blow = WIND.speed * (0.25 + 0.9 * g);
      // (they chase the wind, and flutter about it)
      p.vx += (WIND.x * blow - p.vx) * dt * 1.5 + Math.sin(t * 3.1 + p.seed) * dt * 1.2;
      p.vz += (WIND.z * blow - p.vz) * dt * 1.5 + Math.cos(t * 2.7 + p.seed * 1.3) * dt * 1.2;
      p.vy += (-0.55 + g * 0.9 * Math.sin(t * 1.7 + p.seed) - p.vy) * dt * 2;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      petals[k++] = p;
    }
    petals.length = k;
    // new ones, mostly where a gust is shaking the trees
    for (let tries = 0; tries < 30 && petals.length < PETALS && near.length; tries++) {
      const c = near[Math.floor(Math.random() * near.length)];
      if (Math.random() > 0.35 + smoothstep(0.45, 0.7, gust(c.x, c.z, t))) continue;
      const a = Math.random() * 6.3, r = Math.random() * 4.5;
      petals.push({ x: c.x + Math.cos(a) * r, y: c.y + c.tall * (0.55 + Math.random() * 0.4), z: c.z + Math.sin(a) * r, vx: 0, vy: 0, vz: 0, life: 6 + Math.random() * 10, seed: Math.random() * 100 });
    }
  }

  view.post.push((v, screen) => {
    const t = game.time, dt = Math.min(0.1, Math.max(0, t - last));
    last = t;
    step(dt, t);
    const { cols, rows, owner, ownerDepth, charId, iconId } = v;
    const { chars, fg } = screen;
    const stride = screen.cols;
    const m = v.camera.matrixWorld.elements;
    right.set(m[0], m[1], m[2]);
    const across = WIND.x * right.x + WIND.z * right.z; // + : the wind blows to the right of the screen
    const lean = across > 0 ? 47 : 92; // / or \ (a blade's top goes the way the wind does)
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const cell = cy * cols + cx, o = cy * stride + cx;
      if (iconId[cell]) continue;
      const own = owner[cell], ch = chars[o], col = fg[o];
      const d = ownerDepth[cell];
      if (!(d > 0 && d < 1e5)) continue;
      if (own === terrain.id && (ch === 32 || col === COLOR.FAINT || col === COLOR.DIM)) {
        // ---- the grass ----
        const p = v._cellWorld(cx, cy, d), x = p.x, z = p.z, y = p.y;
        if (y < 1.9 || terrain.surface(x, z) !== 0) continue;
        const slope = Math.hypot(H(x + 1, z) - H(x - 1, z), H(x, z + 1) - H(x, z - 1)) / 2;
        if (slope > 0.75) continue;
        const oct = Math.max(0, Math.ceil(Math.log2(v.cellWidthAt(d) / 0.12))), s = 0.12 * 2 ** oct; // (a tuft about a cell wide, wherever it is: and a whole power of two, so they stay put as you move)
        const h = hash(Math.floor(x / s), Math.floor(z / s), oct + 3), u = (h >>> 8) / 16777216;
        const lush = smoothstep(0.28, 0.62, fbm(x * 0.03 + 40, z * 0.03 - 12, 2));
        const g = smoothstep(0.5, 0.72, gust(x, z, t));
        if (u > 0.45 + 0.4 * lush + 0.3 * g) { if (col === COLOR.FAINT || col === COLOR.DIM) chars[o] = 32; continue; }
        const sway = Math.sin((x * WIND.x + z * WIND.z) * 0.7 - t * 4.5 + (h & 255) * 0.03); // (the ripple of each blade, in and out of time with the next)
        let c;
        if (g > 0.55) c = (h & 7) < 2 ? 126 : (h & 7) < 3 ? GRASS_CHARS[h % 5] : lean; // ~ : flattened
        else if (g > 0.15 || sway > 0.75) c = (h & 3) ? lean : GRASS_CHARS[h % 5];
        else c = sway < -0.6 && (h & 3) === 0 ? 124 : GRASS_CHARS[h % 5]; // |
        chars[o] = c;
        fg[o] = g > 0.3 ? COLOR.GUST : COLOR.GRASS;
      } else if (crownIds.has(own) && ch === 32 && !charId[cell]) {
        // ---- blossom ----
        const p = v._cellWorld(cx, cy, d);
        const oct = Math.max(0, Math.ceil(Math.log2(v.cellWidthAt(d) / 0.1))), s = 0.1 * 2 ** oct; // (as the grass)
        const h = hash(Math.floor(p.x / s), Math.floor(p.y / s) * 31 + Math.floor(p.z / s), oct + 11);
        if ((h >>> 8) / 16777216 > 0.34) continue;
        chars[o] = BLOOM_CHARS[h & 7];
        fg[o] = COLOR.BLOSSOM;
      }
    }
    // ---- petals ----
    for (const p of petals) {
      const a = v.project(p);
      if (!a || a.depth > 70) continue;
      const c = Math.floor(a.c), r = Math.floor(a.r);
      if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
      if (a.depth > v.cellFar[r * cols + c] * 1.02 + 0.3) continue;
      chars[r * stride + c] = a.depth < 5 ? 42 : PETAL_CHARS[Math.floor(p.seed + t * 2.3) % 4];
      fg[r * stride + c] = COLOR.BLOSSOM;
    }
  });
}

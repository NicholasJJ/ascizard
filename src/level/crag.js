// The crag: a kobold fort on top of a cliff, on an island of cherry trees.
//
//   ?scene=crag        &from=x,y,z to start somewhere else in it
//                      &pines: the forest as it was, of pines, with no wind in the grass
//                      &sprites=outline|filled: how far-off trees are drawn (see sprites())
//                      &via=ship: come in by sea, aboard your ship (level/aboard.js)
//                      &finale=NAME: how the getting away goes (level/finale.js)
//
// The way through, and the ways round:
//   the cove       your ship comes in to a jetty on the south shore. A path goes
//                  north from the beach into the trees
//   the forest     cherry trees in blossom, a meadow in the wind between them and
//                  the beach (level/bloom.js), and three watchtowers on legs, each with an archer on
//                  top who sees a long way. Trees are cover. A tower's legs are
//                  wood, and cheap to cut: the top comes down, and so does whoever
//                  is on it. It makes a noise, though
//   the crag       seventy metres of cliff, with the fort on top. Three ways up:
//     the hoist      at the foot of the cliff, the kobolds' lift: a platform tied
//                    down to a ring in a boulder, with its counterweight hung up
//                    top. Cut the rope, and up it goes, with whoever is on it, to a
//                    gantry on the south wall (where its keeper is asleep)
//     the drain      a slope of fallen rock at the west end goes up to a ledge
//                    along the face, and the ledge to the mouth of an old drain, a
//                    rusted grate across it. It comes up in a cellar deep under the
//                    keep, and a stairwell goes on up through the rock into it
//     the road       on the shallower east side, a spur of ground comes up
//                    against the rock. The road climbs it, through the kobolds'
//                    camp halfway up, fenced, to the fort's gate
//   the fort       a curtain wall with towers, a gate in the east side, barracks
//                  along the west wall, and the keep: hall, armoury, and at the
//                  top, the strongroom, where the warlord sleeps with the war chest
//   the getting away   take the chest and run for the ship (level/finale.js)
//   the town       off the path from the jetty, east across the meadow: the kobolds who were here
//                  first, who know the ways in; and under old Grisk's yard, her cellar of rats,
//                  with the rat king in it (level/koboldtown.js)
//
// The rock is modelled in Blender (art/crag.py); everything else is made here.
// North is -z, x is east, y is up; the sea is at y = 0 and the rock's top at TOP.
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, ellipsoidPoints, rockPoints, rotatePoints, gablePoints, pyramidPoints, offsetPoints as at, fbm, smoothstep, mulberry32 } from '../world/shapes.js';
import { loadArt } from './art.js';
import { CLEAN, inkLight, paddling, yawQuat } from './coast.js';
import { spar, chest } from './seaside.js';
import { barrel } from './models.js';
import { WOOD, STONE, IRON, oilBarrel, table, candelabra } from './props.js';
import { spawn, disturb, KOBOLD, KOBOLD_ARCHER } from '../combat/creatures.js';
import { CHART, known, takePrize, travelled } from './voyage.js';
import { berth, atJetty } from './aboard.js';
import { addSea } from '../world/sea.js';
import ART from './crag.art.json?url';
import { COLOR } from '../config.js';
import { plantCherry, addBloom, CHERRY_OUTLINE, CHERRY_FILLED } from './bloom.js';
import { buildTown, townHeight, townSurface, inCellar, TOWN_CLEAR, LANE } from './koboldtown.js';

export const ID = 'the-crag';
export const TOP = 80, LEDGE = 42, CELLAR = 57; // (art/crag.py)
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** The kobolds' chieftain, asleep by the war chest: a kobold, half as big again, and as hard to kill as two. */
const BIG = 1.35;
const CHIEFTAIN = {
  ...KOBOLD, kind: 'kobold chieftain', hp: 70, eye: KOBOLD.eye * BIG, speed: KOBOLD.speed * 1.1,
  shouts: ['MY CHEST!', 'Thief! THIEF!', 'Guards! Yip! Guards!'],
  attack: { ...KOBOLD.attack, reach: KOBOLD.attack.reach * BIG, damage: 6, text: "The chieftain's spear goes right through you." },
  model: () => KOBOLD.model().map((pts) => { for (const p of pts) p.multiplyScalar(BIG); return pts; }),
};
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const ramp = (a, b, x) => clamp((x - a) / (b - a), 0, 1);

// ---- where things are -------------------------------------------------------------------------
const ISLE = { x: 10, z: 0, rx: 140, rz: 135 }; // the lowland: roughly an oval
const FLOOR = 9; // the forest floor at the foot of the cliff
const JETTY = { x: -30, z0: 116, z1: 142, top: 1.7 };
const HOIST = { x: 1, z: -69, low: FLOOR, high: TOP + 9 }; // the platform: where it is, and its deck at the bottom and the top
const WALL = { x0: -50, x1: 32, z0: -140, z1: -76, thick: 2.4, top: TOP + 9 }; // the fort's walls: outside faces, and the height of the walk along them
const GATE = { z0: -128, z1: -124, top: TOP + 6 };
const KEEP = { x0: -32, x1: -10, z0: -136, z1: -114, thick: 2, floors: [TOP, TOP + 7, TOP + 14, TOP + 21] }; // (the last: its roof)
const TOWERS = [{ x: 26, z: 50, yaw: 2.6 }, { x: -50, z: 6, yaw: 3.3 }, { x: 56, z: -16, yaw: 3.9 }];
/** The paths, as lines of points: the one from the jetty to the kobolds' road, and the one off it to the foot of the hoist. */
const PATHS = [
  [[-30, 118], [-22, 96], [-4, 66], [16, 36], [40, 10], [64, -8], [84, -18], [88, -44], [87, -74], [86, -90], [85, -112], [82, -134], [66, -141], [46, -134], [32, -126]],
  [[-4, 66], [-8, 30], [-4, 0], [0, -30], [1, -60]],
  LANE, // (to the kobolds' town: level/koboldtown.js)
];
// The kobolds' road climbs a long spur of ground, round the east side of the crag: up from the forest at a steady
// slope to their camp, level through it, and up again at the same slope to the top. (Points of PATHS[0]:)
const ROAD = PATHS[0], CLIMB = 3, CAMP_IN = 7, CAMP_OUT = 8, ON_TOP = 12, ROAD_FOOT = 5;
const ARC = ROAD.reduce((a, p, i) => (i ? [...a, a[i - 1] + Math.hypot(p[0] - ROAD[i - 1][0], p[1] - ROAD[i - 1][1])] : [0]), []);
const CAMP = { x0: 63, x1: 108, z0: -72, z1: -46, y: ROAD_FOOT + ((TOP - ROAD_FOOT) * (ARC[CAMP_IN] - ARC[CLIMB])) / (ARC[CAMP_IN] - ARC[CLIMB] + ARC[ON_TOP] - ARC[CAMP_OUT]) };
/** How high the road is, so far along it. */
function roadY(s) {
  const a = ARC[CLIMB], b = ARC[CAMP_IN], c = ARC[CAMP_OUT], d = ARC[ON_TOP];
  return s < a ? -Infinity : s < b ? lerp(ROAD_FOOT, CAMP.y, (s - a) / (b - a)) : s < c ? CAMP.y : s < d ? lerp(CAMP.y, TOP, (s - c) / (d - c)) : TOP;
}

function pathDist(x, z) {
  let best = Infinity;
  for (const line of PATHS) for (let i = 1; i < line.length; i++) {
    const [ax, az] = line[i - 1], [bx, bz] = line[i];
    const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** The spur the road is on: its height here (the road's, falling away steeply either side of it), or -Infinity. */
function spur(x, z) {
  let best = Infinity, s = 0;
  for (let i = CLIMB + 1; i <= ON_TOP; i++) { // (once it is up on the rock, the rock is under it)
    const [ax, az] = ROAD[i - 1], [bx, bz] = ROAD[i];
    const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
    if (d < best) { best = d; s = ARC[i - 1] + (ARC[i] - ARC[i - 1]) * t; }
  }
  const out = Math.hypot(Math.max(0, CAMP.x0 - x, x - CAMP.x1), Math.max(0, CAMP.z0 - z, z - CAMP.z1)); // (and the camp's terrace)
  const steep = 0.85 + 0.7 * fbm(x * 0.045 + 3, z * 0.045 - 8, 3); // (its sides steep, broken ground: buttresses and gullies)
  return Math.max(roadY(s) - Math.max(0, best - 5) * steep, CAMP.y - out * steep);
}
const inCamp = (x, z, by = 0) => x > CAMP.x0 - by && x < CAMP.x1 + by && z > CAMP.z0 - by && z < CAMP.z1 + by;

/** The ground: the lowland, the spur, the slope of fallen rock under the ledge, and the sea bed round it all. */
function height(x, z) {
  const d = Math.hypot((x - ISLE.x) / ISLE.rx, (z - ISLE.z) / ISLE.rz) + (fbm(x * 0.012 + 7, z * 0.012) - 0.5) * 0.16;
  let h = 1.6 + 7.4 * smoothstep(112, -58, z) + (fbm(x * 0.025, z * 0.025 + 5) - 0.5) * 3.2 * smoothstep(116, 92, z) * (1 - smoothstep(-40, -60, z));
  h = lerp(h, -9, smoothstep(0.93, 1.1, d));
  h = inCamp(x, z) ? CAMP.y : Math.max(h, spur(x, z)); // (out past the shore, on the east: a headland)
  // under the rock, and round its seaward sides: down to the sea bed
  if (z < -60 && (x < -60 || z < -140)) h = Math.min(h, lerp(h, -9, smoothstep(-150, -165, z) + smoothstep(-90, -100, x) * smoothstep(-60, -80, z)));
  // the fallen rock along the foot of the face: a long slope, up westwards to the ledge
  if (z > -70 && x > -104 && x < -8) {
    const up = ramp(-12, -91, x), face = x < -70 ? lerp(-62, -66, (x + 96) / 26) : -65.5;
    const top = FLOOR + (LEDGE - 0.2 - FLOOR) * up, off = Math.max(0, z - face - 9 - up * 3);
    const scree = top - off * 0.75 - Math.max(0, -95 - x) * 2.5;
    h = Math.max(h, scree);
  }
  // the landing at the foot of the hoist: trodden flat
  h = lerp(h, FLOOR, 1 - smoothstep(6, 14, Math.hypot(x - HOIST.x, (z - HOIST.z) * 0.8)));
  // the camp's terrace, and the path: a little worn down
  h -= 0.25 * (1 - smoothstep(1.5, 3.5, pathDist(x, z)));
  // the town: level round its square, and the cellar under Grisk's yard
  return townHeight(x, z, h);
}

// ---- pieces -----------------------------------------------------------------------------------
/** A box from corner to corner, in the world. */
const P = (x0, x1, y0, y1, z0, z1) => boxPoints(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
/** Merlons along the top of a wall: `along` 'x' or 'z', from a0 to a1, on the line `c` (the other way), standing on y. */
function merlons(along, a0, a1, c, y, { w = 1.2, gap = 1, h = 1.4, d = 0.6, skip = null } = {}) {
  const out = [], n = Math.max(1, Math.floor((a1 - a0 + gap) / (w + gap))), left = (a1 - a0 - n * w - (n - 1) * gap) / 2;
  for (let i = 0; i < n; i++) {
    const m0 = a0 + left + i * (w + gap), m1 = m0 + w;
    if (skip && m1 > skip[0] && m0 < skip[1]) continue;
    out.push(along === 'x' ? P(m0, m1, y, y + h, c - d / 2, c + d / 2) : P(c - d / 2, c + d / 2, y, y + h, m0, m1));
  }
  return out;
}
/** A wall along x or z, with holes in it (doors, windows: [{ a0, a1, y0, y1 }]), as boxes. */
function holed(along, a0, a1, c0, c1, y0, y1, holes = []) {
  const cuts = [...new Set([a0, a1, ...holes.flatMap((h) => [h.a0, h.a1])])].filter((a) => a >= a0 && a <= a1).sort((p, q) => p - q);
  const out = [];
  const box = (b0, b1, ya, yb) => (yb - ya > 0.01 && b1 - b0 > 0.01 ? out.push(along === 'x' ? P(b0, b1, ya, yb, c0, c1) : P(c0, c1, ya, yb, b0, b1)) : 0);
  for (let i = 1; i < cuts.length; i++) {
    const b0 = cuts[i - 1], b1 = cuts[i], mid = (b0 + b1) / 2;
    const over = holes.filter((h) => mid > h.a0 && mid < h.a1).sort((p, q) => p.y0 - q.y0);
    let y = y0;
    for (const h of over) { box(b0, b1, y, h.y0); y = Math.max(y, h.y1); }
    box(b0, b1, y, y1);
  }
  return out;
}
/** A floor with holes in it (stairwells: [{ x0, x1, z0, z1 }]), as boxes. */
function slab(x0, x1, z0, z1, y0, y1, holes = []) {
  const xs = [...new Set([x0, x1, ...holes.flatMap((h) => [h.x0, h.x1])])].filter((v) => v >= x0 && v <= x1).sort((a, b) => a - b);
  const zs = [...new Set([z0, z1, ...holes.flatMap((h) => [h.z0, h.z1])])].filter((v) => v >= z0 && v <= z1).sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < xs.length; i++) {
    let start = null;
    for (let j = 1; j <= zs.length; j++) { // (runs of cells along z, joined)
      const solid = j < zs.length && !holes.some((h) => (xs[i - 1] + xs[i]) / 2 > h.x0 && (xs[i - 1] + xs[i]) / 2 < h.x1 && (zs[j - 1] + zs[j]) / 2 > h.z0 && (zs[j - 1] + zs[j]) / 2 < h.z1);
      if (solid && start === null) start = zs[j - 1];
      if (!solid && start !== null) { out.push(P(xs[i - 1], xs[i], y0, y1, start, zs[j - 1])); start = null; }
    }
  }
  return out;
}
/** A flight of steps, each a solid block down to `base`: from (a0, y0) to (a1, y1) along x or z, between c0 and c1 the other way. */
function flight(along, a0, a1, c0, c1, y0, y1, base = y0 - 0.3) {
  const n = Math.max(1, Math.round((y1 - y0) / 0.3)), out = [];
  for (let i = 0; i < n; i++) {
    const s0 = a0 + ((a1 - a0) * i) / n, s1 = a0 + ((a1 - a0) * (i + 1)) / n, top = y0 + ((y1 - y0) * (i + 1)) / n;
    out.push(along === 'x' ? P(Math.min(s0, s1), Math.max(s0, s1), base, top, c0, c1) : P(c0, c1, base, top, Math.min(s0, s1), Math.max(s0, s1)));
  }
  return out;
}

/** A pine: a trunk, and tiers of branches, each narrower than the one under it. Standing on 0. */
export function pine(rng, tall) {
  const tiers = tall > 12 ? 4 : 3, sides = 7;
  const pieces = [prismPoints(0.16 + tall * 0.016, 0.1, tall * 0.5, 6, 0)];
  for (let k = 0; k < tiers; k++) {
    const y = tall * (0.2 + (k * 0.62) / tiers), r = tall * (0.24 - k * 0.045) * (0.9 + rng() * 0.2);
    pieces.push(prismPoints(r, 0, tall * 0.27, sides, y)); // (short enough that each stands well out over the one under it: its rim is drawn)
  }
  return pieces;
}

/** A pine, far off, as it was: filled in with needles. (?sprites=filled) */
const PINE_FILLED = [
  ['      ^      ', '     /^\\     ', '    /^^^\\    ', '   /^^^^^\\   ', '    /^^^\\    ', '   /^^^^^\\   ', '  /^^^^^^^\\  ', ' /^^^^^^^^^\\ ', '/^^^^^^^^^^^\\', '      |      ', '      |      '],
  ['     ^     ', '    /^\\    ', '   /^^^\\   ', '  /^^^^^\\  ', '   /^^^\\   ', '  /^^^^^\\  ', ' /^^^^^^^\\ ', '/^^^^^^^^^\\', '     |     '],
  ['    ^    ', '   /^\\   ', '  /^^^\\  ', '   /^\\   ', '  /^^^\\  ', ' /^^^^^\\ ', '/^^^^^^^\\', '    |    '],
  ['   ^   ', '  /^\\  ', ' /^^^\\ ', '/^^^^^\\', '   |   '],
  ['  ^  ', ' /^\\ ', '/^^^\\', '  |  '],
  [' ^ ', '/^\\', ' | '],
  [' ^ ', '/^\\'],
  ['^'],
];

/** A pine, far off: drawn as it is up close, its outline and the rim of each tier. */
export const PINE_OUTLINE = [
  ['      ^      ', '     / \\     ', '    /___\\    ', '    /   \\    ', '   /     \\   ', '  /_______\\  ', '  /       \\  ', ' /         \\ ', '/___________\\', '      |      '],
  ['     ^     ', '    / \\    ', '   /___\\   ', '   /   \\   ', '  /_____\\  ', '  /     \\  ', ' /       \\ ', '/_________\\', '     |     '],
  ['    ^    ', '   / \\   ', '  /___\\  ', '  /   \\  ', ' /     \\ ', '/_______\\', '    |    '],
  ['   ^   ', '  /_\\  ', ' /   \\ ', '/_____\\', '   |   '],
  ['  ^  ', ' /_\\ ', '/___\\', '  |  '],
  [' ^ ', '/_\\', ' | '],
  [' ^ ', '/_\\'],
  ['^'],
];

/**
 * The trees' far-off sprites (?sprites=). By default, late: drawn as themselves until only a few cells
 * wide, and only then as an outline sprite. ?sprites=outline: the outline sprites from as soon as they
 * fit (the whole set); ?sprites=filled: as they were, filled in.
 */
export function sprites(kind, outline, filled) {
  if (kind === 'filled') return filled;
  if (kind === 'outline') return outline;
  return outline.slice(outline.findIndex((i) => i[0].length <= 7));
}

/** A watchtower on four legs, standing on 0: a platform at 10 m, a rail round it, a roof over it. Returns { pieces, deck }. */
export function watchtower() {
  const L = 1.8, D = 10, pieces = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pieces.push(spar([sx * L, 0, sz * L], [sx * L * 0.82, D, sz * L * 0.82], 0.24, 0.2, 6)); // legs, splayed
  for (const [y0, y1] of [[1, 5.4], [5.4, 9.6]]) for (const s of [-1, 1]) { // braces, crossed, on every side
    const k0 = L * (1 - 0.18 * (y0 / D)), k1 = L * (1 - 0.18 * (y1 / D));
    pieces.push(spar([s * k0, y0, -k0], [s * k1, y1, k1], 0.07), spar([s * k0, y0, k0], [s * k1, y1, -k1], 0.07));
    pieces.push(spar([-k0, y0, s * k0], [k1, y1, s * k1], 0.07), spar([k0, y0, s * k0], [-k1, y1, s * k1], 0.07));
  }
  pieces.push(P(-2.4, 2.4, D, D + 0.3, -2.4, 2.4)); // the platform
  for (const s of [-1, 1]) pieces.push(P(-2.4, 2.4, D + 1, D + 1.12, s * 2.35 - 0.06, s * 2.35 + 0.06), P(s * 2.35 - 0.06, s * 2.35 + 0.06, D + 1, D + 1.12, -2.4, 2.4)); // rails
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) pieces.push(P(sx * 2.3 - 0.08, sx * 2.3 + 0.08, D + 0.3, D + 2.8, sz * 2.3 - 0.08, sz * 2.3 + 0.08)); // posts
  pieces.push(pyramidPoints(5.8, 5.8, 1.9, D + 2.8));
  // a ladder up one side: it hangs from the platform, and doesn't reach the ground
  const lz = 2.55;
  for (const x of [-0.35, 0.35]) pieces.push(P(x - 0.05, x + 0.05, 0.6, D + 0.2, lz - 0.05, lz + 0.05));
  for (let y = 1; y < D; y += 0.6) pieces.push(P(-0.35, 0.35, y, y + 0.05, lz - 0.04, lz + 0.04));
  return { pieces, deck: D + 0.3 };
}

// ---- the scene --------------------------------------------------------------------------------

export async function buildCrag(world, game) {
  const rng = mulberry32(19), rand = (a, b) => a + rng() * (b - a);
  const q = new URLSearchParams(location.search);
  const art = await loadArt(ART);
  const view = game.view;

  // ---- the land and the sea ----
  const terrain = world.addTerrain({
    name: 'the ground', size: 640, segments: 320, height,
    surface: (x, z) => townSurface(x, z) ?? (height(x, z) < 1.8 ? 2 : pathDist(x, z) < 2.2 || Math.hypot(x - HOIST.x, z - HOIST.z) < 9 ? 1 : 0),
  });
  const H = (x, z) => terrain.heightAt(x, z);
  const seaOpts = { level: 0, sun: [0.3, 0.9, 0.45], terrain, size: 640 };
  const sea = addSea(world, seaOpts);
  inkLight(game, sea, 60);
  const rockShell = art.shells.find((s) => s.role === 'rock');
  const rock = world.addMesh({ name: 'the crag', geometry: rockShell.geometry, flags: FLAG.TONE, hatch: '.' }); // (its creases drawn as any stone's are: the faint level lines of living rock were too faint, this far off)

  /** Something made of pieces given in the world's own coordinates: it is put at their middle. */
  const make = (name, pieces, o = {}) => {
    const box = new THREE.Box3();
    for (const pts of pieces) for (const p of pts) box.expandByPoint(p);
    const c = box.getCenter(V());
    for (const pts of pieces) for (const p of pts) p.sub(c);
    return world.addConvex({ name, position: [c.x, c.y, c.z], pieces, flags: CLEAN, ...o });
  };
  const stone = (name, pieces, o = {}) => make(name, pieces, { ...STONE, ...o });
  const wood = (name, pieces, o = {}) => make(name, pieces, { ...WOOD, ...o });

  // ---- the cove ----
  const J = JETTY;
  wood('the jetty', [P(J.x - 1.6, J.x + 1.6, J.top - 0.25, J.top, J.z0, J.z1)], { sliceable: false, hatch: '=' });
  const posts = [];
  for (let z = J.z0 + 2; z <= J.z1; z += 4) for (const s of [-1, 1]) posts.push(P(J.x + s * 1.5 - 0.15, J.x + s * 1.5 + 0.15, -4, J.top + (z > J.z1 - 1 ? 0.8 : 0.1), z - 0.15, z + 0.15));
  wood('jetty posts', posts, { sliceable: false });
  const dock = atJetty({ x: J.x, z: J.z1 }, [0, 1], J.top);

  // ---- the forest ----
  const trees = [], crowns = [], bloom = !q.has('pines');
  const PINE_ICONS = sprites(q.get('sprites'), PINE_OUTLINE, PINE_FILLED), CHERRY_ICONS = sprites(q.get('sprites'), CHERRY_OUTLINE, CHERRY_FILLED);
  const keepClear = [...TOWERS.map((t) => ({ x: t.x, z: t.z, r: 7 })), { x: HOIST.x, z: HOIST.z + 6, r: 13 }, { x: -88, z: -52, r: 15 }, { x: J.x, z: 112, r: 9 }, ...TOWN_CLEAR];
  const planted = [];
  // a clear line from the path to each watchtower: you can see it coming, and it can see you
  const sightlines = TOWERS.map((t) => {
    let best = null;
    for (const line of PATHS) for (const [x, z] of line) { const d = Math.hypot(x - t.x, z - t.z); if (!best || d < best.d) best = { x, z, d }; }
    return { ax: t.x, az: t.z, bx: best.x, bz: best.z };
  });
  const onSightline = (x, z) => sightlines.some(({ ax, az, bx, bz }) => {
    const dx = bx - ax, dz = bz - az, k = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1);
    return Math.hypot(x - ax - dx * k, z - az - dz * k) < 4.5;
  });
  for (let tries = 0; planted.length < 520 && tries < 20000; tries++) {
    const x = rand(-128, 130), z = rand(-62, 118), h0 = H(x, z);
    if (h0 < 2.6 || (z < -40 && (x < 52 && x > -100)) || pathDist(x, z) < 4.5 || (x < -30 && z < -40 && h0 > FLOOR + 1.5)) continue;
    if (inCamp(x, z, 7) || h0 > CAMP.y - 6) continue; // (up the flanks of the spur, but not round the camp, nor above it)
    if (keepClear.some((c) => Math.hypot(x - c.x, z - c.z) < c.r) || onSightline(x, z)) continue;
    const thick = fbm(x * 0.03 + 11, z * 0.03 - 4, 3); // groves and clearings
    if (thick < 0.3) continue;
    if (planted.some((p) => Math.hypot(p.x - x, p.z - z) < p.r)) continue;
    if (z > 70 && rng() > 0.06) continue; // (open ground behind the beach: the forest is a belt between it and the cliff, so from the shore the cliff stands up over it)
    if (bloom) { // (cherries: wider and lower than pines, and taller as they go in)
      const tall = z > 40 ? rand(5.5, 7.5) : z > 8 ? rand(6.5, 9.5) : rand(8, 11.5);
      planted.push({ x, z, r: 3.2 + tall * 0.22 }); // (close: their crowns run into each other)
      crowns.push(plantCherry(world, rng, x, h0 - 0.1, z, tall, yawQuat(rand(0, 6.3)), WOOD, CHERRY_ICONS));
      continue;
    }
    const tall = z > 40 ? rand(6, 9.5) : z > 8 ? rand(8, 12.5) : rand(10.5, 17); // (taller as it goes in)
    planted.push({ x, z, r: 2.7 + tall * 0.08 }); // (close: their tiers overlap)
    trees.push(world.addConvex({ name: 'pine', position: [x, h0 - 0.3, z], rotation: yawQuat(rand(0, 6.3)), pieces: pine(rng, tall), ...WOOD, toughness: 6, flags: FLAG.FLAT | FLAG.RIMS, noMirror: true, icons: PINE_ICONS }));
  }
  if (bloom) addBloom(world, game, { terrain, H, crowns });
  // boulders here and there, and the fallen rock under the ledge
  for (let i = 0; i < 26; i++) {
    const x = rand(-120, 120), z = rand(-55, 110);
    if (pathDist(x, z) < 4 || H(x, z) < 2 || TOWN_CLEAR.some((c) => Math.hypot(x - c.x, z - c.z) < c.r)) continue;
    const s = rand(0.8, 2.4);
    world.addConvex({ name: 'a boulder', position: [x, H(x, z) - 0.3, z], pieces: [rockPoints(rng, s * 1.3, s, s * 1.1, 14)], ...STONE, sliceable: false, flags: CLEAN });
  }
  for (let i = 0; i < 24; i++) {
    const x = rand(-92, -20), z = (x < -70 ? lerp(-62, -66, (x + 96) / 26) : -65.5) + 9 + ramp(-12, -91, x) * 3 + rand(0.5, 7); // (down its side: the way up, along its top by the face, stays clear)
    const s = rand(0.6, 2.2);
    world.addConvex({ name: 'fallen rock', position: [x, H(x, z) - 0.25, z], pieces: [rockPoints(rng, s * 1.4, s * 0.9, s * 1.2, 12)], ...STONE, sliceable: false, flags: CLEAN });
  }

  // ---- the watchtowers ----
  const towers = TOWERS.map((t, i) => {
    const y = H(t.x, t.z);
    const { pieces, deck } = watchtower();
    const ent = world.addConvex({ name: 'a watchtower', position: [t.x, y - 0.2, t.z], rotation: yawQuat(t.yaw), pieces, ...WOOD, toughness: 6, flags: CLEAN });
    const archer = spawn(world, KOBOLD_ARCHER, t.x, t.z, t.yaw, y - 0.2 + deck);
    return { ...t, ent, archer, pieces: ent.pieces, down: false, n: i };
  });

  // ---- the hoist, at the foot of the cliff ----
  const hx = HOIST.x, hz = HOIST.z;
  const platform = wood('the hoist', [
    P(hx - 1.7, hx + 1.7, HOIST.low - 0.25, HOIST.low, hz - 1.7, hz + 1.7),
    ...[-1, 1].flatMap((s) => [P(hx + s * 1.65 - 0.06, hx + s * 1.65 + 0.06, HOIST.low, HOIST.low + 1.05, hz - 1.7, hz + 1.7), P(hx + s * 1.65 - 0.06, hx + s * 1.65 + 0.06, HOIST.low + 0.95, HOIST.low + 1.07, hz - 1.7, hz + 1.7)]),
    ...[-1, 1].flatMap((s) => [-1, 1].map((t) => spar([hx + s * 1.6, HOIST.low + 1.05, hz + t * 1.6], [hx, HOIST.low + 4.2, hz], 0.03))),
  ], { sliceable: false, hatch: '=' });
  const platformY = platform.body.translation().y;
  const tie = make('the tie-down rope', [spar([hx - 1.62, HOIST.low + 0.95, hz + 1.62], [hx - 2.55, HOIST.low + 0.55, hz + 2.95], 0.07)], { toughness: 1, flammable: 2, color: COLOR.DANGER, fine: true, flags: FLAG.FLAT });
  world.addConvex({ name: 'a boulder, with an iron ring in it', position: [hx - 2.9, H(hx - 2.9, hz + 3.4) - 0.4, hz + 3.4], pieces: [rockPoints(rng, 1.1, 0.8, 1, 12)], ...STONE, sliceable: false, flags: CLEAN });
  // the rope it goes up by: from the jib's pulley down to the platform's bridle (drawn as long as it needs to be)
  const rope = world.addConvex({ name: 'the hoist rope', position: [hx, HOIST.high + 5.2, hz], pieces: [P(-0.04, 0.04, -1, 0, -0.04, 0.04)], sliceable: false, fine: true, flags: FLAG.FLAT, color: COLOR.SOFT, toughness: 99 });
  for (const piece of rope.pieces) piece.collider.setEnabled(false);
  // stores waiting to go up, and the one who is meant to be loading them
  for (const [x, z] of [[hx + 4, hz + 6], [hx + 4.8, hz + 6.9], [hx + 4.4, hz + 6.4], [hx - 5, hz + 7], [hx + 6, hz + 3]]) world.addConvex({ name: 'crate', type: 'dynamic', pieces: [boxPoints(0.9, 0.9, 0.9)], position: [x, H(x, z) + 0.46, z], ...WOOD });
  oilBarrel(world, hx - 5.5, hz + 5.6, H(hx - 5.5, hz + 5.6));
  spawn(world, KOBOLD, hx + 5.5, hz + 9, 0.4, H(hx + 5.5, hz + 9), { asleep: true });

  // ---- the fort ----
  const W = WALL, T = W.thick, y0 = TOP - 0.4;
  const walls = [];
  const wallSeg = (name, along, a0, a1, c0, c1, o = {}) => {
    const outer = o.outer, list = [...holed(along, a0, a1, c0, c1, y0, W.top, o.holes ?? [])];
    list.push(...merlons(along, a0, a1, outer, W.top, { skip: o.skip }));
    const ent = stone(name, list, { hatch: ':' });
    walls.push(ent);
    return ent;
  };
  const split = (a0, a1, n) => Array.from({ length: n }, (_, i) => [a0 + ((a1 - a0) * i) / n, a0 + ((a1 - a0) * (i + 1)) / n]);
  for (const [a, b] of split(W.x0 + 4, W.x1 - 4, 7)) wallSeg('the south wall', 'x', a, b, W.z1 - T, W.z1, { outer: W.z1 - 0.3, skip: a < HOIST.x && b > HOIST.x ? [HOIST.x - 2, HOIST.x + 2] : null });
  for (const [a, b] of split(W.x0 + 4, W.x1 - 4, 7)) wallSeg('the north wall', 'x', a, b, W.z0, W.z0 + T, { outer: W.z0 + 0.3 });
  for (const [a, b] of split(W.z0 + 4, W.z1 - 4, 5)) wallSeg('the west wall', 'z', a, b, W.x0, W.x0 + T, { outer: W.x0 + 0.3 });
  for (const [a, b, n] of [[W.z0 + 4, GATE.z0 - 3, 1], [GATE.z1 + 3, W.z1 - 4, 4]]) for (const [p, r] of split(a, b, n)) wallSeg('the east wall', 'z', p, r, W.x1 - T, W.x1, { outer: W.x1 - 0.3 });
  // over the gate: the wall goes on, with the way through under it
  wallSeg('the gatehouse', 'z', GATE.z0 - 3, GATE.z1 + 3, W.x1 - T - 1, W.x1 + 1, { outer: W.x1 + 0.7, holes: [{ a0: GATE.z0, a1: GATE.z1, y0: y0 - 1, y1: GATE.top }] });
  for (const [z0, z1] of [[GATE.z0 - 7, GATE.z0 - 0.5], [GATE.z1 + 0.5, GATE.z1 + 7]]) {
    const top = W.top + 4;
    stone('a gate tower', [P(W.x1 - T - 1.5, W.x1 + 2.5, y0, top, z0, z1), ...merlons('z', z0, z1, W.x1 + 2.2, top), ...merlons('x', W.x1 - T - 1.5, W.x1 + 2.5, z0 + 0.3, top), ...merlons('x', W.x1 - T - 1.5, W.x1 + 2.5, z1 - 0.3, top)], { hatch: ':' });
  }
  const leaves = [-1, 1].map((s) => wood('the gate', [P(W.x1 - 0.6, W.x1 - 0.25, TOP, GATE.top - 0.05, (GATE.z0 + GATE.z1) / 2 + (s < 0 ? -2 : 0), (GATE.z0 + GATE.z1) / 2 + (s < 0 ? 0 : 2))], { hatch: '=' }));
  const bar = wood('the gate bar', [P(W.x1 - 0.95, W.x1 - 0.6, TOP + 2.2, TOP + 2.5, GATE.z0 - 0.3, GATE.z1 + 0.3)]);
  /** The gate, thrown open (when the whole fort turns out after you): each leaf swings in on its hinge. */
  const gate = {
    k: -1,
    open() { if (this.k < 0) { this.k = 0; if (!bar.removed) world.remove(bar); } },
    update(dt) {
      if (this.k < 0 || this.k >= 1) return;
      this.k = Math.min(1, this.k + dt / 1.6);
      const a = (Math.PI / 2) * this.k * this.k * (3 - 2 * this.k);
      leaves.forEach((leaf, i) => {
        if (leaf.removed || leaf.pieces !== leaf._shut) return; // (cut, or burnt: it stays as it is)
        const s = i ? 1 : -1, hinge = { x: W.x1 - 0.42, z: i ? GATE.z1 : GATE.z0 }, th = s * a;
        leaf.body.setTranslation({ x: hinge.x + Math.sin(th) * -s, y: leaf.body.translation().y, z: hinge.z + Math.cos(th) * -s }, true);
        leaf.body.setRotation({ x: 0, y: Math.sin(th / 2), z: 0, w: Math.cos(th / 2) }, true);
        world._syncOne(leaf);
      });
    },
  };
  for (const leaf of leaves) leaf._shut = leaf.pieces;
  // round towers at the corners
  for (const [x, z] of [[W.x0, W.z0], [W.x1, W.z0], [W.x0, W.z1], [W.x1, W.z1]]) {
    const r = 4.6, top = W.top + 6, ring = [];
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; ring.push(at(boxPoints(1.2, 1.3, 0.6), x + Math.cos(a) * (r - 0.3), top + 0.65, z + Math.sin(a) * (r - 0.3))); }
    stone('a tower', [at(prismPoints(r, r * 0.94, top - y0, 14, 0), x, y0, z), ...ring], { hatch: ':' });
    stone('a tower roof', [at(prismPoints(r + 0.4, 0, 7.5, 14, 0), x, top + 1.3, z)], { flammable: 1, toughness: 8, hatch: '=' });
  }
  // steps up to the wall walks
  stone('steps', flight('x', 15, 4, W.z1 - T - 2.2, W.z1 - T, TOP, W.top), { sliceable: false });
  stone('steps', flight('z', -88, -98, W.x1 - T - 2.2, W.x1 - T, TOP, W.top), { sliceable: false });
  stone('steps', flight('z', W.z0 + T + 13, W.z0 + T + 3, W.x0 + T, W.x0 + T + 2.2, TOP, W.top), { sliceable: false });

  // the hoist's top: a jib out over the cliff, and a gantry from the wall walk to where the platform stops
  const gz = W.z1, gy = HOIST.high;
  wood('the gantry', [
    P(hx - 1.7, hx + 1.7, gy - 0.25, gy, hz + 1.75, gz - 0.1),
    ...[-1, 1].map((s) => P(hx + s * 1.65 - 0.06, hx + s * 1.65 + 0.06, gy + 0.95, gy + 1.07, hz + 1.8, gz)),
    ...[-1, 1].map((s) => spar([hx + s * 1.5, TOP - 0.3, gz - 1], [hx + s * 1.5, gy - 0.25, hz + 2], 0.12)),
    spar([hx, gy, gz - 0.5], [hx, gy + 5.8, gz - 0.5], 0.18), // the jib's post
    spar([hx, gy + 5.5, gz - 0.6], [hx, gy + 5.5, hz], 0.14), // the jib
    spar([hx, gy + 3, gz - 0.5], [hx, gy + 5.4, hz + 2], 0.06), // its brace
    at(rotatePoints(prismPoints(0.35, 0.35, 0.2, 10, -0.1), 'z', Math.PI / 2), hx, gy + 5.3, hz), // the pulley
  ], { hatch: '=' });
  const weight = stone('the counterweight', [P(hx - 0.9, hx + 0.9, gy - 1.2, gy + 0.6, gz - T - 2.6, gz - T - 1)], { sliceable: false, hatch: ':' });
  /**
   * Cut the rope that ties it down, and the platform goes up (and the counterweight down). Moved by hand, step by
   * step, carrying whoever is standing on it: as the ship does (aboard.js).
   */
  const lift = {
    k: 0, going: false, tied: tie.pieces,
    update(dt) {
      if (this.going) for (const e of [platform, weight]) world._syncOne(e); // (where the last step left them)
      if (!this.going && (tie.removed || tie.pieces !== this.tied)) {
        this.going = true;
        for (const e of [platform, weight]) e.body.setBodyType(world.R.RigidBodyType.KinematicPositionBased, true);
      }
      if (!this.going || this.k >= 1) return;
      const was = this.k;
      this.k = Math.min(1, this.k + dt / 18);
      const ease = (k) => k * k * (3 - 2 * k); // (it gets going, and slows at the top)
      const dy = (ease(this.k) - ease(was)) * (HOIST.high - HOIST.low);
      for (const [e, by] of [[platform, dy], [weight, -dy * (gy - 1.2 - TOP) / (HOIST.high - HOIST.low)]]) {
        const p = e.body.translation();
        e.body.setNextKinematicTranslation({ x: p.x, y: p.y + by, z: p.z });
      }
      const pl = game.player, f = pl.position;
      const deck = platform.body.translation().y - platformY + HOIST.low;
      if (Math.abs(f.x - hx) < 1.9 && Math.abs(f.z - hz) < 1.9 && f.y - 0.85 > deck - 0.4 && f.y - 0.85 < deck + 1.2) {
        const n = pl.body.nextTranslation();
        pl.body.setNextKinematicTranslation({ x: n.x, y: Math.max(n.y, deck + 0.86) + dy, z: n.z });
        pl.vy = Math.max(pl.vy, 0);
      }
      if (this.k >= 1) for (const e of [platform, weight]) e.body.setBodyType(world.R.RigidBodyType.Fixed, true);
    },
  };
  wood('the hoist hut', [P(hx + 3, hx + 7, gy, gy + 2.6, gz - T + 0.1, gz - 0.2), gablePoints(4.4, 2.6, 1.2, gy + 2.6, 0.2).map((p) => p.add(V(hx + 5, 0, gz - 1.2)))].map((p, i) => (i ? rotatePoints(p.map((v) => v.clone().sub(V(hx + 5, 0, gz - 1.2))), 'y', Math.PI / 2).map((v) => v.add(V(hx + 5, 0, gz - 1.2))) : p)), { hatch: '=' });
  const keeper = spawn(world, KOBOLD, hx + 2.2, gz - 1.2, Math.PI, gy, { asleep: true });

  // the barracks, along the west wall: a long timber hall
  const BX0 = W.x0 + T, BX1 = W.x0 + T + 9, BZ0 = -114, BZ1 = -86, by = TOP, bh = 4;
  wood('the barracks', [
    ...holed('z', BZ0, BZ1, BX1 - 0.3, BX1, by, by + bh, [{ a0: -101, a1: -99, y0: by - 1, y1: by + 2.6 }, { a0: -92, a1: -91, y0: by + 1.5, y1: by + 2.5 }, { a0: -108, a1: -107, y0: by + 1.5, y1: by + 2.5 }]),
    P(BX0, BX1, by, by + bh, BZ0, BZ0 + 0.3), P(BX0, BX1, by, by + bh, BZ1 - 0.3, BZ1),
  ], { hatch: '=' });
  wood('the barracks roof', [gablePoints(9, 28, 3, 0, 0.5).map((p) => p.add(V((BX0 + BX1) / 2, by + bh, (BZ0 + BZ1) / 2)))], { hatch: '=' });
  for (let z = BZ0 + 2.5; z < BZ1 - 2; z += 3.4) wood('a bunk', [P(BX0 + 0.2, BX0 + 2.2, by, by + 0.5, z - 0.5, z + 0.5)]);
  // the keep
  const K = KEEP, kt = K.thick, [f0, f1, f2, roof] = K.floors;
  const door = { a0: -23, a1: -19, y0: f0 - 1, y1: f0 + 4.4 };
  const slit = (a, y) => ({ a0: a - 0.35, a1: a + 0.35, y0: y + 1.4, y1: y + 3.4 });
  const keep = [];
  const band = (name, y, yy, holes) => {
    keep.push(stone(name, holed('x', K.x0, K.x1, K.z1 - kt, K.z1, y, yy, holes.s ?? []), { hatch: ':' }));
    keep.push(stone(name, holed('x', K.x0, K.x1, K.z0, K.z0 + kt, y, yy, holes.n ?? []), { hatch: ':' }));
    keep.push(stone(name, holed('z', K.z0 + kt, K.z1 - kt, K.x0, K.x0 + kt, y, yy, holes.w ?? []), { hatch: ':' }));
    keep.push(stone(name, holed('z', K.z0 + kt, K.z1 - kt, K.x1 - kt, K.x1, y, yy, holes.e ?? []), { hatch: ':' }));
  };
  band('the keep', y0, f1, { s: [door, slit(-28, f0), slit(-14, f0)], w: [slit(-125, f0)], e: [slit(-125, f0)], n: [slit(-21, f0)] });
  band('the keep', f1, f2, { s: [slit(-27, f1), slit(-21, f1), slit(-15, f1)], w: [slit(-120, f1), slit(-130, f1)], e: [slit(-120, f1), slit(-130, f1)], n: [slit(-24, f1), slit(-18, f1)] });
  band('the keep', f2, roof, { s: [{ a0: -22.2, a1: -19.8, y0: f2 + 1.2, y1: f2 + 4 }, slit(-28, f2), slit(-14, f2)], w: [slit(-125, f2)], e: [slit(-125, f2)], n: [slit(-21, f2)] });
  const IX0 = K.x0 + kt, IX1 = K.x1 - kt, IZ0 = K.z0 + kt, IZ1 = K.z1 - kt; // inside
  // floors, with their stairwells; the stairs
  const well1 = { x0: IX0, x1: IX0 + 2.4, z0: IZ1 - 11, z1: IZ1 - 1 }, well2 = { x0: IX1 - 2.4, x1: IX1, z0: IZ0 + 1, z1: IZ0 + 11 }, well3 = { x0: IX1 - 14.5, x1: IX1 - 4, z0: IZ0, z1: IZ0 + 2.4 };
  keep.push(wood('a floor', slab(IX0, IX1, IZ0, IZ1, f1 - 0.35, f1, [well1]), { sliceable: false, hatch: '=' }));
  keep.push(wood('a floor', slab(IX0, IX1, IZ0, IZ1, f2 - 0.35, f2, [well2]), { sliceable: false, hatch: '=' }));
  keep.push(stone('the keep roof', slab(K.x0, K.x1, K.z0, K.z1, roof - 0.4, roof, [well3]), { sliceable: false }));
  keep.push(wood('stairs', flight('z', IZ1 - 1, IZ1 - 11, IX0, IX0 + 2.4, f0, f1, f0 - 0.1), { sliceable: false }));
  keep.push(wood('stairs', flight('z', IZ0 + 1, IZ0 + 11, IX1 - 2.4, IX1, f1, f2, f1 - 0.4), { sliceable: false }));
  keep.push(wood('stairs', flight('x', IX1 - 4, IX1 - 14.5, IZ0, IZ0 + 2.4, f2, roof, f2 - 0.4), { sliceable: false }));
  // battlements round the roof, and a turret at each corner
  keep.push(stone('the keep', [...merlons('x', K.x0, K.x1, K.z0 + 0.3, roof), ...merlons('x', K.x0, K.x1, K.z1 - 0.3, roof), ...merlons('z', K.z0, K.z1, K.x0 + 0.3, roof), ...merlons('z', K.z0, K.z1, K.x1 - 0.3, roof)], { hatch: ':' }));
  for (const [x, z] of [[K.x0, K.z0], [K.x1, K.z0], [K.x0, K.z1], [K.x1, K.z1]]) {
    keep.push(stone('a turret', [at(prismPoints(1.7, 1.9, 6, 10, 0), x, roof - 3, z)], { hatch: ':' }));
    keep.push(wood('a turret roof', [at(prismPoints(2.1, 0, 3.6, 10, 0), x, roof + 3, z)], { hatch: '=' }));
  }
  keep.push(wood('a banner pole', [spar([(K.x0 + K.x1) / 2, roof, (K.z0 + K.z1) / 2], [(K.x0 + K.x1) / 2, roof + 9, (K.z0 + K.z1) / 2], 0.1)]));
  const banner = world.addConvex({ name: 'the banner', position: [(K.x0 + K.x1) / 2, roof + 8.6, (K.z0 + K.z1) / 2], pieces: [[V(0, 0, 0), V(0, -2.4, 0), V(4.5, -0.4, 0.2), V(4.5, -1.8, -0.2)]], flags: FLAG.FLAT, color: COLOR.DANGER, toughness: 0.2, flammable: 2, noShadow: true, fine: true });
  // the stairwell up from the cellar, through the rock into the keep's hall: four flights, to and fro either side of a wall
  const SW = { x0: -19, mid: -16, x1: -13, z0: -134.6, n: -132.6, s: -123.4, z1: -121.4 }, rise = (TOP - CELLAR) / 4;
  for (let i = 0; i < 4; i++) {
    const [c0, c1] = i % 2 ? [SW.x0, SW.mid - 0.1] : [SW.mid + 0.1, SW.x1], ya = CELLAR + rise * i, yb = ya + rise;
    stone('steps', flight('z', i % 2 ? SW.n : SW.s, i % 2 ? SW.s : SW.n, c0, c1, ya, yb, i ? ya - 0.3 : CELLAR - 0.2), { sliceable: false });
    if (i < 3) stone('a landing', [P(SW.x0, SW.x1, yb - 0.3, yb, ...(i % 2 ? [SW.s, SW.z1] : [SW.z0, SW.n]))], { sliceable: false });
  }
  stone('the stairwell', [P(SW.mid - 0.1, SW.mid + 0.1, CELLAR, TOP - 0.4, SW.n, SW.s), ...slab(SW.x0, SW.x1, SW.z0, SW.z1, TOP - 0.4, TOP, [{ x0: SW.x0, x1: SW.mid - 0.1, z0: SW.n, z1: SW.s }])], { sliceable: false }); // (its middle wall, and the hall's floor over it, but for the top flight)
  // in the hall: a long table, braziers; upstairs, the armoury; at the top, the strongroom
  const hallY = f0;
  table(world, -22, -124, hallY);
  for (const [x, z] of [[-23.8, -121], [-23.8, -127], [-20.2, -121], [-20.2, -127]]) wood('a bench', [P(x - 0.9, x + 0.9, hallY, hallY + 0.45, z - 0.2, z + 0.2)]);
  const fireBowl = (x, z, y, tall = 1.1) => world.addConvex({ name: 'brazier', position: [x, y, z], ...IRON, lit: true, pieces: [prismPoints(0.18, 0.14, tall, 8, 0), prismPoints(0.3, 0.5, 0.28, 10, tall), Object.assign(boxPoints(0.5, 0.12, 0.5, 0, tall + 0.32, 0), { part: 'flame' })] });
  fireBowl(-24.6, -117.8, hallY); fireBowl(-17.4, -117.8, hallY);
  fireBowl(-25.5, -113, TOP, 2); fireBowl(-16.5, -113, TOP, 2); // either side of the keep's door
  fireBowl(W.x1 - 6, GATE.z0 - 2.5, TOP, 2); fireBowl(W.x1 - 6, GATE.z1 + 2.5, TOP, 2); fireBowl(W.x1 + 5, GATE.z0 - 3, TOP, 2); fireBowl(W.x1 + 5, GATE.z1 + 3, TOP, 2);
  for (const [x, z] of [[-22, -133.3], [-21, -133.5], [-23.1, -133.2]]) world.addConvex({ name: 'barrel', type: 'dynamic', position: [x, hallY + 0.02, z], pieces: barrel(), ...WOOD });
  for (const x of [-26, -22, -18]) wood('a weapon rack', [P(x - 1, x + 1, f1, f1 + 1.8, IZ0 + 0.1, IZ0 + 0.4), ...[-0.7, -0.2, 0.3, 0.8].map((d) => P(x + d - 0.03, x + d + 0.03, f1 + 0.3, f1 + 2.1, IZ0 + 0.5, IZ0 + 0.56))]);
  for (const z of [-118, -121.5]) wood('a bunk', [P(IX1 - 5.5, IX1 - 3.3, f1, f1 + 0.5, z - 0.5, z + 0.5)]);
  // the strongroom: the chest on a dais, the warlord asleep by it
  const CH = { x: -21, y: f2 + 0.4, z: -128 };
  stone('a dais', [P(CH.x - 2, CH.x + 2, f2 - 0.1, f2 + 0.4, CH.z - 1.6, CH.z + 1.6)], { sliceable: false });
  const box = chest();
  const chestParts = [box.box, box.lid, box.gold].map((pieces, i) => world.addConvex({ name: 'the war chest', position: [CH.x, CH.y, CH.z], rotation: yawQuat(Math.PI), pieces: pieces.map((pts) => pts.map((p) => p.clone())), ...(i === 2 ? { flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '$', color: COLOR.SUN } : { ...WOOD, flags: CLEAN }), sliceable: false }));
  candelabra(world, CH.x, roof - 0.4, CH.z, 2.2);
  const warlord = spawn(world, CHIEFTAIN, CH.x + 3.4, CH.z + 2.6, -2.4, f2, { asleep: true });

  // the courtyard: a well, the stores by the hoist, a cart
  stone('the well', [at(prismPoints(1.3, 1.3, 0.9, 12, 0), -2, TOP, -100), ...[-1, 1].map((s) => P(-2 + s * 1.1 - 0.1, -2 + s * 1.1 + 0.1, TOP + 0.9, TOP + 2.6, -100.1, -99.9)), P(-3.3, -0.7, TOP + 2.6, TOP + 2.8, -100.15, -99.85)]);
  for (const [x, z] of [[10, -82], [11, -83.2], [9.8, -83.4], [12.4, -82.2], [20, -84], [21, -84.5]]) world.addConvex({ name: 'crate', type: 'dynamic', pieces: [boxPoints(0.9, 0.9, 0.9)], position: [x, TOP + 0.46, z], ...WOOD });
  for (const [x, z] of [[16, -82.4], [16.8, -83.3], [16.2, -84.2]]) oilBarrel(world, x, z, TOP);
  wood('a cart', [P(-10, -7, TOP + 0.7, TOP + 0.9, -92, -90.4), ...[-1, 1].map((s) => at(rotatePoints(prismPoints(0.55, 0.55, 0.1, 10, -0.05), 'x', Math.PI / 2), -8.5, TOP + 0.55, -91.2 + s * 0.85))]);

  // ---- the camp, halfway up the spur ----
  const C = CAMP, cy = C.y;
  const palisade = (x0, z0, x1, z1, gap = null) => {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.floor(len / 0.55), list = [];
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n, z = z0 + ((z1 - z0) * i) / n;
      if (gap && x > gap[0] && x < gap[1] && Math.abs(z - z0) < 0.1 + Math.abs(z1 - z0)) continue;
      const g = H(x, z), tall = 3.6 + ((i * 7) % 5) * 0.12;
      list.push(at(prismPoints(0.26, 0.24, tall, 6, 0), x, g - 0.6, z), at(prismPoints(0.24, 0, 0.6, 6, tall), x, g - 0.6, z));
    }
    for (let k = 0; k < list.length; k += 24) wood('the stockade', list.slice(k, k + 24), { toughness: 6 });
  };
  palisade(C.x0, C.z1, C.x1 + 5, C.z1, [82, 90]);
  palisade(C.x0, C.z0, C.x1 + 5, C.z0, [80, 88]);
  palisade(C.x0, C.z0, C.x0, C.z1);
  for (const [x, z, yaw] of [[70, -52, 0.2], [72, -64, -0.1], [101, -55, 1.7]]) {
    world.addConvex({ name: 'a tent', position: [x, cy - 0.1, z], rotation: yawQuat(yaw), pieces: [gablePoints(3.6, 4.6, 2.6, 0, 0.1)], flammable: 2, toughness: 1, density: 0.2, flags: CLEAN, color: COLOR.SOFT });
  }
  // the fire in the middle, and who is round it
  const fire = { x: 88, z: -58 };
  stone('a ring of stones', Array.from({ length: 9 }, (_, i) => { const a = (i / 9) * Math.PI * 2; return at(rockPoints(rng, 0.3, 0.22, 0.3, 8), fire.x + Math.cos(a) * 1.1, cy, fire.z + Math.sin(a) * 1.1); }), { sliceable: false });
  world.addConvex({ name: 'the campfire', position: [fire.x, cy, fire.z], ...WOOD, lit: true, pieces: [spar([-0.7, 0.1, -0.2], [0.7, 0.3, 0.2], 0.1), spar([-0.2, 0.1, 0.7], [0.2, 0.3, -0.7], 0.1), Object.assign(boxPoints(0.7, 0.2, 0.7, 0, 0.45, 0), { part: 'flame' })] });
  for (const [x, z] of [[96, -66], [96.8, -66.8], [95.6, -67.4]]) oilBarrel(world, x, z, cy);
  wood('a woodpile', Array.from({ length: 8 }, (_, i) => spar([104, cy + 0.25 + Math.floor(i / 4) * 0.45, -68 + (i % 4) * 0.5], [107, cy + 0.25 + Math.floor(i / 4) * 0.45, -68 + (i % 4) * 0.5], 0.22)));

  // ---- the drain ----
  const grate = make('a rusted grate', Array.from({ length: 7 }, (_, i) => P(-27.5 + i * 0.52, -27.5 + i * 0.52 + 0.09, LEDGE - 0.3, LEDGE + 2.9, -74.05, -73.95)).concat([P(-27.6, -24.3, LEDGE + 1.6, LEDGE + 1.7, -74.08, -73.92)]), { ...IRON, toughness: 60, fine: true, color: COLOR.DIM, onCut: (ent, chunks) => { for (const c of chunks) { c.body.setAngvel({ x: -1.4, y: 0, z: 0 }, true); c.body.setLinvel({ x: 0, y: 0, z: -0.8 }, true); } } }); // (rusted through at the top: held by its foot alone. Cut, it goes over, into the drain)
  // in the cellar: what is kept down here
  for (const [x, z] of [[-29, -116], [-29, -117.2], [-28, -116.6], [-29.2, -118.4], [-12.6, -114], [-13.8, -114]]) world.addConvex({ name: 'barrel', type: 'dynamic', position: [x, CELLAR + 0.02, z], pieces: barrel(), ...WOOD });
  const powder = [];
  for (const [x, z] of [[-24, -136.6], [-22.8, -136.6], [-21.6, -136.6], [-23.4, -135.5], [-22.2, -135.5]]) powder.push(world.addConvex({ name: 'a keg of black powder', type: 'dynamic', position: [x, CELLAR + 0.02, z], pieces: barrel(), ...WOOD, flammable: 3, color: COLOR.DANGER }));

  // ---- the kobolds ----
  const g = (x, z, yaw, o = {}) => spawn(world, o.def ?? KOBOLD, x, z, yaw, o.y ?? H(x, z), o);
  const R = (pts, y) => pts.map(([x, z]) => ({ x, y: y ?? H(x, z), z }));
  // in the camp
  g(86.8, -59.4, 0.8, { y: cy }); g(89.4, -56.8, -2.4, { y: cy });
  g(70, -52, 0, { y: cy, asleep: true }); g(72.5, -64, Math.PI, { y: cy, asleep: true });
  g(85, -47.5, 0.1, { y: cy, route: R([[85, -47.5], [100, -48.5], [100, -70], [86, -70], [70, -70], [70, -48]], cy) });
  // on the road up, and at the gate
  g(W.x1 + 4, GATE.z0 - 1.5, Math.PI / 2, { y: TOP }); g(W.x1 + 4, GATE.z1 + 1.5, Math.PI / 2, { y: TOP });
  g(W.x1 - 4, (GATE.z0 + GATE.z1) / 2, -Math.PI / 2, { y: TOP });
  // on the walls
  g(-44, W.z1 - 1.2, 0, { y: W.top, route: R([[-44, W.z1 - 1.2], [24, W.z1 - 1.2]], W.top) });
  g(24, W.z0 + 1.2, 0, { y: W.top, route: R([[24, W.z0 + 1.2], [-44, W.z0 + 1.2]], W.top) });
  g(W.x0 + 1.2, -128, Math.PI / 2, { y: W.top, def: KOBOLD_ARCHER });
  // in the courtyard: one on rounds between the gate and the keep, two at the keep door
  g(20, -108, 0, { y: TOP, route: R([[20, -108], [-4, -110], [-4, -88], [20, -88]], TOP) });
  g(-24.5, -111.5, 0.2, { y: TOP }); g(-17.5, -111.5, -0.2, { y: TOP });
  // asleep in the barracks
  for (const z of [BZ0 + 2.5, BZ0 + 9.3, BZ0 + 16.1]) g(BX0 + 1.2, z, Math.PI / 2, { y: by + 0.5, asleep: true });
  // in the keep
  g(-22, -119, Math.PI, { y: hallY, route: R([[-22, -119], [-22, -131], [-27, -131], [-27, -119]], hallY) });
  g(-18, -128, -1.2, { y: f1, asleep: true });
  g(-21, -122, 0, { y: roof, def: KOBOLD_ARCHER });

  // ---- the kobolds' town, and Grisk's cellar ----
  const town = buildTown(world, game, { H, rng: mulberry32(77), make, stone, wood, P, holed, slab, flight });

  // ---- your ship ----
  const here = CHART.find((c) => c.id === ID) ?? { id: ID, name: 'the crag', about: '' };
  const moor = berth(world, game, { sea, berth: dock, here, arrive: 'She comes alongside the jetty, and the plank goes down. Up ahead, over the trees, the crag: and on top of it, somebody\'s fort.' });
  game.vessel = moor.vessel;
  const paddle = paddling(game, (x, z, y) => (y > 0.3 ? -1 : -H(x, z)));
  for (const ch of (travelled() && known()) || '#~^') game.glyphs.add(ch);

  // ---- as it goes ----
  let t = 0, wasInside = null, won = false, fallV = 0;
  const said = new Set();
  const once = (key, when, text, secs = 7) => { if (!said.has(key) && when) { said.add(key); game.say(text, secs); } };
  const SUN = new THREE.Vector3(...seaOpts.sun).normalize(), BELOW = new THREE.Vector3(0.3, 0.8, 0.5).normalize();
  const finale = { kind: q.get('finale') ?? null, run: null };
  terrain.update = (ent, dt) => {
    t += dt;
    lift.update(dt);
    gate.update(dt);
    paddle();
    const pl = game.player;
    const me = pl?.position;
    if (!me) return;
    const eye = pl.eye;
    // the rope the hoist hangs by: from the pulley down to the platform, however far that is
    const top = HOIST.low + 4.2 + platform.body.translation().y - platformY;
    const len = Math.max(0.1, HOIST.high + 5.2 - top);
    rope.group.scale.set(1, len, 1);
    rope.group.updateMatrixWorld();
    // In the drain and the cellar there is no daylight: what light there is comes in from the ledge, or down the stair
    const inside = (eye.y < TOP - 1 && eye.y > LEDGE - 1 && eye.z < -73 && eye.x > -33 && eye.x < -9) || inCellar(eye);
    if (inside !== wasInside) {
      wasInside = inside;
      view.aimSun(inside ? BELOW : SUN, 60);
      view.toned = inside;
    }
    // water trickles out of the drain, and down the face
    if (Math.random() < dt * 30) (game.fx.bit({ x: -26 + (Math.random() - 0.5) * 1.6, y: LEDGE - 0.1, z: -65.5 }, Math.random() < 0.5 ? '|' : ':', COLOR.WATER, 1.6, { x: 0, y: -2, z: 0.4 }, 0, 9));
    // a long fall hurts
    if (fallV < -16.5 && pl.grounded) game.combat.hurtPlayer(Math.round((-fallV - 16) * 1.6), 'You land hard.');
    fallV = pl.grounded ? 0 : pl.vy;
    // the watchtowers: one whose top has come down makes a noise that carries
    for (const tw of towers) {
      if (tw.down || tw.ent.pieces === tw.pieces) continue;
      const a = tw.archer.body.translation();
      if (tw.archer.creature.dead || a.y < H(tw.x, tw.z) + 6) {
        tw.down = true;
        game.shake = Math.max(game.shake, 0.3);
        for (const other of game.combat.creatures) {
          if (other === tw.archer || other.creature.dead) continue;
          const o = other.body.translation();
          if (Math.hypot(o.x - tw.x, o.z - tw.z) < 32) disturb(other, game, 0.45, { x: tw.x, z: tw.z }, true);
        }
        once(`tower${tw.n}`, true, 'The tower goes over with a crash you could hear from the ship. Something on top of it goes over too.', 6);
      }
    }
    // the hoist
    once('hoist', Math.hypot(me.x - hx, me.z - hz) < 8 && me.y < FLOOR + 4, 'The kobolds\' lift: a platform, with a rope going up from it to the top of the cliff. It is tied down to a ring in a boulder. Up there, something heavy is pulling at the other end.', 9);
    if (lift.k > 0) once('rising', true, 'The rope parts. Far above, the counterweight drops, and the platform goes up the face of the cliff like a cork.', 7);
    if (lift.k >= 1 && !said.has('up')) {
      said.add('up');
      disturb(keeper, game, 0.35, { x: hx, z: hz });
      game.say('It stops with a bang against the gantry. In the little hut on the wall, somebody snorts in their sleep.', 7);
    }
    once('scree', me.x < -40 && me.z > -70 && me.z < -45 && me.y > FLOOR + 4, 'A slope of fallen rock, up to a ledge along the face of the cliff. Water is coming down from somewhere along it.', 8);
    once('drain', me.y > LEDGE - 0.5 && me.y < LEDGE + 3 && me.x > -34 && me.x < -18 && me.z < -62, 'The mouth of an old drain, with a grate across it. The bars are thin with rust.', 7);
    once('cellar', inside && me.z < -112, 'A cellar, deep under the keep. Barrels, and kegs of something marked with skulls. A stair goes up, and up.', 7);
    once('camp', me.x > C.x0 - 6 && me.z < C.z1 + 8 && me.z > C.z0 - 4 && me.y > FLOOR + 6, 'A camp, fenced with sharpened stakes. The road goes up through it, to the fort.', 6);
    once('fort', me.y > TOP - 1 && me.x > W.x0 && me.x < W.x1 && me.z > W.z0 && me.z < W.z1, 'Inside the walls. The keep stands at the back, its door between two fires.', 6);
    once('strongroom', Math.abs(me.y - 0.9 - f2) < 1.5 && me.x > IX0 && me.x < IX1 && me.z > IZ0 && me.z < IZ1, 'The top of the keep. A chest on a dais, its lid thrown back, gold in it; and next to it, asleep in a chair too small for it, a kobold half as big again as the others, its tail curled round the chair\'s legs.', 10);
    // the chest
    if (!won && Math.hypot(me.x - CH.x, me.z - CH.z) < 1.6 && Math.abs(me.y - 0.9 - f2) < 1.2) {
      won = true;
      takePrize(ID);
      for (const p of chestParts.slice(2)) world.dead.push(p);
      const gift = here.gives;
      if (gift && !game.glyphs.has(gift)) game.learn(gift);
      game.say(`You scoop the gold out of the war chest. ${gift ? `Under it, burnt into the wood of the bottom, the glyph ${gift}.` : ''} Now: back to the ship.`, 9);
      if (finale.kind !== 'none') import('./finale.js').then((m) => { finale.run = m.begin(finale.kind, { world, game, moor, sea, seaOpts, height: H, prize: { x: CH.x, y: f2, z: CH.z }, top: TOP, warlord, keep, walls, towers, trees, powder, tents: [[70, -52], [72, -64], [101, -55]].map(([x, z]) => ({ x, y: cy, z })), barracks: { x: BX1 + 1.5, y: TOP, z: -100 }, gate: { x: W.x1 + 3, y: TOP, z: (GATE.z0 + GATE.z1) / 2 }, path: PATHS[0], jetty: { x: J.x, y: J.top, z: J.z0 + 4 }, opens: () => gate.open() }); });
    }
    finale.run?.update(dt);
    town.update(dt);
  };

  game.refuse = null;
  const from = q.get('from')?.split(',').map(Number);
  if (from?.length === 3 && from.every(Number.isFinite)) return { start: { x: from[0], y: from[1], z: from[2] }, yaw: Number(q.get('yaw') ?? 0), pitch: 0, intro: 'The crag.' };
  if (moor.start) return { start: moor.start, yaw: moor.yaw, pitch: moor.pitch, intro: `Land ahead: an island of ${bloom ? 'cherry trees in blossom' : 'pine forest'}, and standing up out of it, a crag with a fort on top.` };
  return { start: { x: J.x, y: J.top, z: J.z0 + 6 }, yaw: 0, pitch: 0.05, intro: `The crag: a kobold fort on a cliff, over ${bloom ? 'a forest of cherry blossom' : 'a pine forest'}. Your ship is at the jetty behind you.` };
}

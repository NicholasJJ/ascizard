// The deck of your ship: where you choose which island to go to next.
//
//   ?scene=ship        &via=ID if you have just come from that island
//                      &meet=kraken to have it happen here and now (&meet=kraken,24: from 24 seconds in)
//
// Look at an island and press F, or say where you are bound (E, then type its
// name), and the ship turns and sails there. It doesn't really: the deck never
// moves, so that you can walk about on it in peace. The ocean, with the islands
// and the sun, turns and slides past it instead (world/sea.js has the ship's
// place on it, and everything on the ocean hangs from one group that is moved
// the opposite way). What there is to sail to is the chart, in voyage.js.
//
// You begin at the bow, with nothing in the way of the view; the helm and the rest
// of her are behind you. On board, forward is north (-z) and the deck's planks are at y = DECK.
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { addSea } from '../world/sea.js';
import { boxPoints, prismPoints, ellipsoidPoints, rotatePoints, rockPoints, offsetPoints as at, fbm, smoothstep, mulberry32 } from '../world/shapes.js';
import { CHART, dealtWith, go, known, met, prizes, prompt } from './voyage.js';
import { Kraken } from './kraken.js';
import { CLEAN, inkLight, sunAt, yawQuat } from './coast.js';
import { spar, lighthouse, cottage, palm, chest } from './seaside.js';
import { barrel, bird, cat, cloud } from './models.js';
import { WOOD, STONE, IRON } from './props.js';
import { COLS, VIEW_ROWS, COLOR } from '../config.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const RAD = Math.PI / 180;
const OCEAN = 900; // metres across
const DECK = 3, HELM = 5.1, FORE = 4.1; // the main deck, the quarterdeck you steer from, and the forecastle
const SUN = [41, 13]; // bearing, and height
const SPEED = 24, TURN = 0.55; // metres a second; radians a second at most
const LAND = 92; // this near an island, the wave comes up
const AIM = 9 * RAD; // how nearly you have to be looking at an island to mean it

const place = ([bearing, d]) => ({ x: Math.sin(bearing * RAD) * d, z: -Math.cos(bearing * RAD) * d });
const ISLES = CHART.map((c) => ({ ...c, ...place(c.at) }));

// ---- the ocean --------------------------------------------------------------------------------

/** How high each island stands, and how far out it reaches. */
const LIE = { 'quiet-shore': [5, 52], 'the-standing-keep': [8, 56], 'the-counting-house': [5, 62], 'the-drowned-temple': [3.4, 50], 'the-sunken-shrine': [0.8, 26] };

function height(x, z) {
  let h = -9;
  for (const isle of ISLES) {
    const [top, r] = LIE[isle.id], dx = x - isle.x, dz = z - isle.z;
    const d = Math.hypot(dx, dz) / r + (fbm(x * 0.03 + 5, z * 0.03) - 0.5) * 0.5;
    h = Math.max(h, (top + 9 + (fbm(x * 0.05, z * 0.05 + 8) - 0.5) * 4) * (1 - smoothstep(0.45, 1.05, d)) - 9);
  }
  return h;
}

/** What stands on each island, seen from the sea: [pieces, options] each, about its middle. Half as big again as life, so that it can be made out. */
function landmarks(id, rng) {
  const teeth = (x0, x1, z, y, n, h = 2.4) => Array.from({ length: n }, (_, i) => boxPoints(((x1 - x0) / n) * 0.55, h, 2, x0 + ((i + 0.5) / n) * (x1 - x0), y + h / 2, z));
  if (id === 'the-standing-keep') return [
    [[boxPoints(34, 30, 32, 0, 13, 0), ...teeth(-17, 17, 15, 28, 6)], {}],
    [[boxPoints(5, 9, 0.6, 0, 15, 16.2)], { hatch: '#' }], // the tall window
    [[boxPoints(5, 6, 5, 9, 31, -6), prismPoints(3.8, 0, 5, 4, 34).map((p) => p.add(V(9, 0, -6)))], {}],
    [[boxPoints(1, 22, 1, -27, 10, 4), boxPoints(1, 22, 1, -27, 10, 10), boxPoints(1, 1, 8, -27, 21, 7)], {}],
    [[boxPoints(14, 7, 12, 34, 4, 14), boxPoints(16, 1, 14, 34, 8, 14)], { hatch: '=' }],
  ];
  if (id === 'the-counting-house') {
    const house = (x, z, w, h, d) => [boxPoints(w, h, d, x, h / 2 - 1, z), [V(x - w / 2 - 1, h - 1, z - d / 2 - 1), V(x + w / 2 + 1, h - 1, z - d / 2 - 1), V(x - w / 2 - 1, h - 1, z + d / 2 + 1), V(x + w / 2 + 1, h - 1, z + d / 2 + 1), V(x - w / 2 - 1, h + w * 0.4, z), V(x + w / 2 + 1, h + w * 0.4, z)]];
    return [
      [[boxPoints(44, 20, 30, 0, 9, -4), boxPoints(47, 2, 33, 0, 19.5, -4)], {}],
      [[[V(-13, 21, 12), V(13, 21, 12), V(0, 28, 12), V(-13, 21, 9), V(13, 21, 9), V(0, 28, 9)], boxPoints(26, 1.6, 4, 0, 20.5, 12.5)], {}],
      [Array.from({ length: 5 }, (_, i) => prismPoints(1.1, 0.9, 20, 8, 0).map((p) => p.add(V(-10 + i * 5, 0, 13)))), {}],
      [house(-36, 8, 13, 9, 11), {}], [house(34, 12, 12, 8, 12), {}], [house(-29, 22, 10, 7, 9), {}],
    ];
  }
  if (id === 'the-sunken-shrine') { // nothing of it above water but the tops of some stones, standing in a ring, and one leaning out of it
    const stones = Array.from({ length: 9 }, (_, i) => { const a = (i / 9) * Math.PI * 2, r = 24 + rng() * 4, h = 3 + rng() * 5; return [boxPoints(3, h, 2, Math.cos(a) * r, h / 2 - 1, Math.sin(a) * r).map((p) => p.add(V(p.y * 0.12, 0, 0)))]; });
    return [...stones.map((p) => [p, { hatch: '#' }]), [[boxPoints(3.5, 22, 2.4, 0, 9, 0).map((p) => p.add(V(p.y * 0.45, 0, p.y * 0.1)))], { hatch: '#' }]];
  }
  if (id === 'the-drowned-temple') {
    const column = (x, z, h, lean = 0) => [prismPoints(2, 1.7, h, 10, -6).map((p) => p.set(p.x + x + (p.y + 6) * lean, p.y, p.z + z)), boxPoints(5, 1.2, 5, x + h * lean, h - 5.6, z)];
    const dome = ellipsoidPoints(17, 15, 17, 2).filter((p) => p.y > -0.5);
    return [
      [[prismPoints(19, 19, 12, 16, -4)], {}], [[at(dome, 0, 8, 0)], {}], [[prismPoints(3, 3, 4, 8, 22), prismPoints(4, 0, 5, 8, 26)], {}],
      ...[[-30, 12, 17], [-22, 22, 20], [-9, 28, 20], [9, 28, 12], [22, 22, 20, 0.12], [31, 10, 15]].map(([x, z, h, lean]) => [column(x, z, h, lean), {}]),
      [[boxPoints(16, 2.4, 5, -15.5, 15.6, 25).map((p) => p.applyAxisAngle(V(0, 1, 0), 0))], {}],
    ];
  }
  const light = lighthouse();
  const big = (list) => list.map((pts) => pts.map((p) => p.multiplyScalar(1.35)));
  return [
    [big(light.tower), {}], [big(light.bands), { flags: FLAG.FLAT, fill: '#', color: COLOR.DANGER }], [big(light.top), {}],
    [cottage().map((pts) => at(pts, -18, 0, 2)), {}],
    ...[[20, 8, 10], [26, 2, 13], [13, 14, 9], [-30, 10, 11]].map(([x, z, t]) => [palm(rng, t, 2.5, 6, 2).map((pts) => at(pts, x, -1, z)), { flags: 0, fine: true }]),
  ];
}

// ---- the ship ---------------------------------------------------------------------------------

/** Half the width of the deck at each point along it. */
const beam = (z) => (z < -3 ? 4.3 * Math.sqrt(Math.max(0, 1 - ((-3 - z) / 18.5) ** 2)) : z > 6 ? 4.3 - (z - 6) * 0.09 : 4.3);
/** A slab of deck between two points along the ship, its top at y. */
const slab = (z0, z1, y, thick = 0.3) => [z0, z1].flatMap((z) => [-1, 1].flatMap((s) => [V(s * Math.max(0.08, beam(z)), y, z), V(s * Math.max(0.08, beam(z)), y - thick, z)]));
/** A stretch of the ship's side on one hand (s = -1 or 1), from y0 up to y1, `out` metres outside the deck's edge. */
const side = (s, z0, z1, y0, y1, thick = 0.14, out = 0) => [z0, z1].flatMap((z) => [0, thick].flatMap((t) => [y0, y1].map((y) => V(s * (Math.max(0.05, beam(z)) + out + t), y, z))));
const cross = (w, r) => rotatePoints(prismPoints(r, r * 0.8, w, 7, -w / 2), 'z', Math.PI / 2); // a yard

/** Build the ship. Returns { furled, set }: the sails rolled up, and the sails drawing, one lot of which shows at a time. */
function rigShip(world) {
  const part = (name, pieces, o = {}) => world.addConvex({ name, pieces, ...WOOD, flags: CLEAN, anchored: false, ...o });
  const along = (from, to, n) => Array.from({ length: n }, (_, i) => [from + ((to - from) * i) / n, from + ((to - from) * (i + 1)) / n]);

  // decks and sides. The decks are the ground here, so they can't be cut from under you.
  const deck = { sliceable: false, backdrop: true, flags: FLAG.FLAT | FLAG.INDOORS, noShadow: true };
  // (no shadows on it either: there would be more shadow than deck, and you have to be able to read what is on it)
  part('deck', along(5.2, -12, 4).map(([a, b]) => slab(a, b, DECK)), deck);
  part('deck', [slab(5, 14, HELM)], deck);
  part('deck', along(-12, -21.2, 4).map(([a, b]) => slab(a, b, FORE)), deck);
  part('bulkhead', [boxPoints(8.4, HELM - DECK, 0.16, 0, (HELM + DECK) / 2 - 0.15, 5.1), boxPoints(beam(-12) * 2, FORE - DECK, 0.16, 0, (FORE + DECK) / 2 - 0.15, -12.06)], { hatch: '=' });
  // seams between planks, running away to the bow
  for (const [y, z0, z1] of [[DECK, 4.9, -11.9], [HELM, 13.8, 5.2], [FORE, -12.3, -17]]) {
    part('seam', [-3.3, -2.2, -1.1, 0, 1.1, 2.2, 3.3].filter((x) => Math.abs(x) < beam(z1) - 0.2).map((x) => boxPoints(0.035, 0.012, Math.abs(z1 - z0), x, y + 0.006, (z0 + z1) / 2)), { flags: FLAG.FLAT, color: COLOR.FAINT, sliceable: false, backdrop: true, noShadow: true, fine: true });
  }
  for (const s of [-1, 1]) {
    const runs = [...along(5, -12, 4).map((r) => [...r, DECK]), ...along(-12, -21.2, 4).map((r) => [...r, FORE]), [14, 5, HELM]];
    part('hull', runs.map(([a, b, y]) => side(s, a, b, -1.2, y)), { hatch: '=', noShadow: true });
    part('bulwark', runs.map(([a, b, y]) => side(s, a, b, y, y + 0.85)));
    part('rail', runs.map(([a, b, y]) => side(s, a, b, y + 0.85, y + 0.97, 0.3, -0.08)));
  }
  part('taffrail', [boxPoints(7.3, 0.85, 0.16, 0, HELM + 0.42, 14), boxPoints(7.5, 0.13, 0.34, 0, HELM + 0.91, 14)]);
  part('stern', [boxPoints(7.1, HELM + 1.2, 0.2, 0, HELM / 2 - 0.6, 14.1)], { hatch: '=', noShadow: true });
  part('stern lantern', [boxPoints(0.1, 1.1, 0.1, 0, HELM + 1.4, 14), prismPoints(0.2, 0.26, 0.5, 6, HELM + 1.95).map((p) => p.add(V(0, 0, 14))), prismPoints(0.32, 0, 0.3, 6, HELM + 2.45).map((p) => p.add(V(0, 0, 14)))], IRON);

  // steps down from the quarterdeck on either side, and up to the forecastle; a balustrade between them
  const stair = (x, z0, z1, y0, y1, n) => Array.from({ length: n }, (_, i) => { const a = z0 + ((z1 - z0) * i) / n, b = z0 + ((z1 - z0) * (i + 1)) / n, y = y0 + ((y1 - y0) * (i + 1)) / n; return boxPoints(1.15, y - DECK, Math.abs(b - a), x, (y + DECK) / 2, (a + b) / 2); });
  for (const x of [-3.5, 3.5]) part('steps', stair(x, 1.9, 5, DECK, HELM, 8), { noShadow: true });
  part('steps', stair(0, -10.2, -12, DECK, FORE, 4), { noShadow: true });
  part('balustrade', [boxPoints(5.6, 0.12, 0.2, 0, HELM + 0.92, 5.15), ...[-2.75, 2.75].map((x) => boxPoints(0.13, 0.86, 0.13, x, HELM + 0.43, 5.15))]);

  // the wheel
  const rim = [], hub = V(0, HELM + 1.02, 7.7);
  for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, b = ((i + 1) * Math.PI) / 6, p = (t) => [Math.cos(t) * 0.62, Math.sin(t) * 0.62, 0]; rim.push(spar(p(a), p(b), 0.055)); }
  const spokes = Array.from({ length: 4 }, (_, i) => { const a = (i * Math.PI) / 4 + 0.2; return spar([Math.cos(a) * -0.84, Math.sin(a) * -0.84, 0], [Math.cos(a) * 0.84, Math.sin(a) * 0.84, 0], 0.04); });
  const wheel = part('the wheel', [...rim, ...spokes, rotatePoints(prismPoints(0.12, 0.12, 0.16, 8, -0.08), 'x', Math.PI / 2)], { position: hub, fine: true });
  part('wheel stand', [boxPoints(0.16, 0.95, 0.3, 0, HELM + 0.47, 7.45), boxPoints(0.9, 0.12, 0.4, 0, HELM + 0.06, 7.45)]);

  // masts and rigging
  const furled = [], set = [];
  const bellied = (z, top, foot, w0, w1, belly) => { // a sail filled from behind: its middle swells forward
    const pts = [];
    for (const [f, k] of [[0, 0], [0.4, 0.9], [0.75, 1], [1, 0.55]]) for (const u of [-1, -0.55, 0.55, 1]) pts.push(V((u * (w0 + (w1 - w0) * f)) / 2, top + (foot - top) * f, z - 0.2 - belly * k * (1 - u * u * 0.8)));
    return pts;
  };
  for (const [name, z, base, yards] of [['mainmast', -2, DECK, [[13.6, 13, 9.4], [21, 9.6, 14.2]]], ['foremast', -10.5, DECK, [[12.6, 11, 9], [19, 8, 13.2]]]]) {
    const top = yards[1][0] + 5;
    part(name, [prismPoints(0.36, 0.3, 14.5, 9, base).map((p) => p.add(V(0, 0, z))), prismPoints(0.2, 0.1, top - base - 13.5, 7, base + 13.5).map((p) => p.add(V(0, 0, z)))], { hatch: ':' });
    part('top', [prismPoints(1, 1.25, 0.35, 10, base + 13.6).map((p) => p.add(V(0, 0, z)))]);
    yards.forEach(([y, w, foot], i) => {
      part('yard', [at(cross(w, 0.15), 0, y, z - 0.42)], { noShadow: true });
      furled.push(part('furled sail', Array.from({ length: 7 }, (_, k) => at(ellipsoidPoints(w / 12, 0.3 + (k % 2) * 0.07, 0.3), ((k - 3) / 7) * w * 0.94, y - 0.36, z - 0.42)), { noShadow: true, toughness: 2, flammable: 2 }));
      set.push(part('sail', [bellied(z - 0.4, y - 0.1, foot, w * 0.94, (i ? yards[0][1] : w * 1.02) * 0.95, i ? 1.5 : 2)], { noShadow: true, toughness: 0.1, flammable: 2, density: 0.05 }));
    });
    part('pennant', [[V(0, top, z), V(0, top - 1.2, z), V(0.05, top - 0.45, z - 4.5), V(-0.05, top - 0.75, z - 4.5)]], { color: COLOR.DANGER, noShadow: true });
    // shrouds: ropes from the rail to the mast
    for (const x of [-1, 1]) part('shrouds', [-0.2, 1.5].map((k) => spar([x * (beam(z + k) + 0.15), base + 0.9, z + k], [x * 0.35, base + 13.4, z + k * 0.15], 0.035)), { color: COLOR.DIM, noShadow: true, fine: true, flags: FLAG.FLAT, toughness: 4 });
  }
  part('bowsprit', [spar([0, FORE + 0.5, -18.5], [0, FORE + 5, -30], 0.28, 0.12, 8)]);
  part('stays', [spar([0, 23.5, -10.6], [0, FORE + 5, -29.8], 0.035), spar([0, 16, -10.6], [0, FORE + 3, -25], 0.035), spar([0, 25.5, -2], [0, 17, -10.4], 0.035)], { color: COLOR.SOFT, noShadow: true, flags: FLAG.FLAT });

  // about the deck
  for (const s of [-1, 1]) for (const z of [-5, -8.2]) {
    const x = s * (beam(z) - 0.75);
    part('cannon', [rotatePoints(prismPoints(0.2, 0.13, 1.5, 8, -0.6), 'z', -s * Math.PI / 2).map((p) => p.add(V(x, DECK + 0.62, z)))], IRON);
    part('gun carriage', [boxPoints(0.95, 0.3, 0.6, x - s * 0.15, DECK + 0.3, z), ...[-1, 1].map((k) => boxPoints(0.26, 0.26, 0.72, x - s * 0.15 + k * 0.32, DECK + 0.13, z))]);
  }
  for (const [x, z] of [[-3.4, -10.9], [-2.7, -11.3], [3.1, -11.1]]) world.addConvex({ name: 'barrel', type: 'dynamic', position: [x, DECK + 0.02, z], pieces: barrel(), ...WOOD, flags: CLEAN });
  return { furled, set, wheel };
}

// ---- the scene --------------------------------------------------------------------------------

export function buildShip(world, game) {
  const rng = mulberry32(12);
  let fled = 0; // how far the gulls have gone
  const q = new URLSearchParams(location.search);
  const won = prizes();
  for (const g of known() ?? '#~^@') game.glyphs.add(g); // (opened on its own, to try it: the lot)

  // the ocean: everything in this group is where it is on the chart; the group is then moved round the ship
  const ocean = new THREE.Group();
  world.scene.add(ocean);
  const lost = []; // [something on the ocean, how thick a mist hides it]
  const afar = (ent, mist = 0.3) => { ocean.add(ent.group); lost.push([ent, mist]); return ent; };
  const terrain = afar(world.addTerrain({ name: 'an island', size: OCEAN, segments: 225, height, surface: () => 0 }), 0.8);
  const far = { sliceable: false, backdrop: true, anchored: false, noShadow: true, ...STONE };
  for (const isle of ISLES) {
    const y = height(isle.x, isle.z) - 1, face = Math.atan2(-isle.x, -isle.z); // their fronts towards the middle of the ocean
    for (const [pieces, o] of landmarks(isle.id, rng)) afar(world.addConvex({ name: isle.name, position: [isle.x, y, isle.z], rotation: yawQuat(face), pieces, flags: CLEAN, ...far, ...o }), { 'the-counting-house': 0.4, 'the-standing-keep': 0.55, 'quiet-shore': 0.65, 'the-drowned-temple': 0.8 }[isle.id]);
    isle.top = y + { 'quiet-shore': 45, 'the-standing-keep': 42, 'the-counting-house': 32, 'the-drowned-temple': 34, 'the-sunken-shrine': 24 }[isle.id];
  }
  // and a mountain standing in the sea beyond them all, that there is no sailing to yet
  afar(world.addConvex({ name: 'a mountain, far out', position: [10, -14, -640], pieces: [prismPoints(150, 22, 120, 9, 0), prismPoints(62, 5, 95, 7, 95).map((p) => p.add(V(8, 0, 0))), prismPoints(70, 8, 70, 7, 0).map((p) => p.add(V(-120, 0, 10))), prismPoints(60, 6, 50, 7, 0).map((p) => p.add(V(135, 0, 0)))], ...far, hatch: '.', color: COLOR.SOFT, flags: CLEAN }));
  for (let i = 0; i < 16; i++) { // skerries round the islands
    const isle = ISLES[i % ISLES.length], a = rng() * 6.28, r = LIE[isle.id][1] * (1.02 + rng() * 0.3), s = 1.5 + rng() * 3.4;
    afar(world.addConvex({ name: 'rock', position: [isle.x + Math.cos(a) * r, -0.8, isle.z + Math.sin(a) * r], pieces: [rockPoints(rng, s * 1.6, s * 1.3, s, 14)], flags: CLEAN, ...far }));
  }
  for (const [b, d, y, s] of [[-40, 560, 150, 1], [6, 520, 190, 0.9], [70, 560, 130, 1.1], [130, 520, 170, 1], [-120, 540, 140, 1.2]]) {
    const p = place([b, d]);
    afar(world.addConvex({ name: 'cloud', position: [p.x, y, p.z], rotation: yawQuat(-b * RAD), pieces: cloud(rng).map((pts) => pts.map((v) => v.set(v.x * s, Math.max(v.y, 0) * s, v.z * s))), ...far, flags: FLAG.FLAT, color: COLOR.SOFT }));
  }

  const sea = addSea(world, { level: 0, sun: sunAt(...SUN), terrain, size: OCEAN, tide: 0.2 });
  inkLight(game, sea, 34);
  const { furled, set, wheel } = rigShip(world);

  // what you have brought back so far, where you can see it
  const hoard = chest();
  const box = (pieces, o = {}) => world.addConvex({ name: 'your chest', position: [-2.3, HELM, 13.1], rotation: yawQuat(Math.PI - 0.3), pieces, ...WOOD, flags: CLEAN, anchored: false, ...o });
  box(hoard.box); box(hoard.lid);
  if (won.size) box([ellipsoidPoints(0.14 + 0.1 * won.size, 0.06 + 0.06 * won.size, 0.3, 1).map((p) => p.add(V(0, 0.62, 0)))], { name: 'treasure', flags: FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH, fill: '$', color: COLOR.SUN });
  world.addConvex({ name: 'the ship\'s cat', type: 'dynamic', upright: true, fine: true, position: [-2.2, HELM + 0.02, 7.2], rotation: yawQuat(2.6), pieces: cat(), talk: 'cat', toughness: 950 });
  for (let i = 0; i < 4; i++) {
    let t = rng() * 60;
    const r = 13 + rng() * 10, y = 13 + rng() * 8, w = 0.2 + rng() * 0.15;
    world.addConvex({ name: 'gull', position: [r, y, 0], pieces: bird(), anchored: false, fine: true, noShadow: true, icons: [['\\v/'], ['v']], iconCull: 0.1,
      update(ent, dt, wd) { t += dt; const a = t * w; const off = fled * 60; if (fled > 0.98) { ent.body.setTranslation({ x: 0, y: -60, z: 0 }, false); wd._syncOne(ent); return; } ent.body.setTranslation({ x: Math.cos(a) * (r + off), y: y + off * 0.6 + Math.sin(t * 0.8) * 0.9, z: -8 + Math.sin(a) * (r * 1.3 + off) }, false); ent.body.setRotation(yawQuat(-a), false); wd._syncOne(ent); } });
  }

  // ---- under way -----------------------------------------------------------------------------
  // Where the ship is on the ocean, and which way she is heading (radians, clockwise from north).
  const from = ISLES.find((i) => i.id === q.get('via'));
  const ship = from ? { x: from.x * 0.42, z: from.z * 0.42, heading: 0, speed: 0 } : { x: 0, z: 0, heading: 0, speed: 0 };
  let bound = null, watching = false, litAt = 99, spray = 0, beast = null, sailed = 0, tries = 0;

  const sails = (up) => { for (const s of furled) if (!s.removed) s.group.visible = !up; for (const s of set) if (!s.removed) s.group.visible = up; };
  sails(false);

  function settle() {
    const c = Math.cos(ship.heading), s = Math.sin(ship.heading);
    sea.ship.set(ship.x, ship.z, ship.heading);
    ocean.rotation.y = ship.heading;
    ocean.position.set(-(ship.x * c + ship.z * s), 0, ship.x * s - ship.z * c);
    ocean.updateMatrixWorld(true);
    sea.sun.set(...sunAt(SUN[0] - ship.heading / RAD, SUN[1]));
    if (Math.abs(ship.heading - litAt) > 0.06) { litAt = ship.heading; inkLight(game, sea, 34); } // (the shadows have to be drawn again)
  }
  settle();

  /** `looking`: the player has an eye on it, and keeps it there while the ship comes round. */
  function sail(isle, looking) {
    if (beast && !beast.ended) { game.say('There is no wind.', 3); return; }
    if (game.wave || bound === isle) return;
    sailed = 0;
    bound = isle;
    watching = looking;
    sails(true);
    game.say(`The sails drop and fill, and the ship comes round for ${isle.name}.`, 6);
  }

  const deckAt = (z) => (z > 5.1 ? HELM : z < -12 ? FORE : DECK);

  /** Something comes up out of the sea, on the way to somewhere. */
  function meet(at = 0) {
    let drawing = true;
    beast = game.beast = new Kraken(world, game, {
      sea, beam, deckAt,
      calm(k) { // the wind goes, and the way goes off her
        fled += Math.max(-0.01, Math.min(0.01, k - fled));
        ship.speed *= 1 - k * 0.05;
        for (const [ent, mist] of lost) ent.group.visible = k < mist;
        if ((k < 0.5) !== drawing) { drawing = k < 0.5; sails(drawing && !!bound); }
      },
      over(won) {
        if (won) dealtWith('kraken');
        sailed = -1e9;
        if (won) { if (bound) sails(true); return; }
        // it has got you: you are back where you set out from, and can go some other way instead
        bound = null; ship.x = ship.z = ship.speed = 0; sails(false); settle();
        game.say('You die. The page turns back: the ship lies at anchor, the sea is flat, and nothing has happened yet.', 8);
      },
    }, at);
  }
  game.onDeath = () => { if (beast && !beast.ended) beast.end(false); };
  const asked = q.get('meet')?.split(',');
  if (asked?.[0] === 'kraken') meet(Number(asked[1] ?? 0));

  terrain.update = (ent, dt) => {
    const me = game.player?.position;
    if (me && me.y < 1) { // over the side
      const z = Math.max(-16, Math.min(12, me.z));
      game.player.moveTo({ x: 0, y: deckAt(z), z });
      game.say('You go over the side, and come back up it, dripping.', 4);
      if (beast && !beast.ended) game.combat.hurtPlayer(3, 'Something has a good feel of you before you get back aboard.');
    }
    if (beast && !beast.ended && me) beast.update(dt);
    if (!bound) return;
    if (beast && !beast.ended && ship.speed < 0.3) return;
    sailed += ship.speed * dt;
    if ((!beast || beast.ended) && bound.meets === 'kraken' && sailed > 38 && !met().has('kraken')) meet(tries++ ? 13 : 0); // (it doesn't make such a business of it the second time)
    const dx = bound.x - ship.x, dz = bound.z - ship.z, dist = Math.hypot(dx, dz);
    const off = Math.atan2(Math.sin(Math.atan2(dx, -dz) - ship.heading), Math.cos(Math.atan2(dx, -dz) - ship.heading));
    const turn = Math.max(-TURN, Math.min(TURN, off * 1.1));
    ship.heading += turn * dt;
    if (watching && Math.abs(off) > 0.03) game.player.look(turn * dt, 0); else watching = false;
    if (!beast || beast.ended) ship.speed += ((Math.abs(off) < 0.5 ? SPEED : SPEED * 0.25) - ship.speed) * Math.min(1, dt * 0.6);
    ship.x += Math.sin(ship.heading) * ship.speed * dt;
    ship.z -= Math.cos(ship.heading) * ship.speed * dt;
    if (!wheel.removed) { wheel.spin = (wheel.spin ?? 0) - turn * dt * 5; wheel.body.setRotation({ x: 0, y: 0, z: Math.sin(wheel.spin / 2), w: Math.cos(wheel.spin / 2) }, false); world._syncOne(wheel); }
    settle();
    // spray off the bow
    if ((spray -= dt) <= 0) {
      spray = 0.05;
      for (const s of [-1, 1]) game.fx.bit({ x: s * (1 + Math.random() * 2), y: 0.5 + Math.random(), z: -19 + Math.random() * 3 }, "'.,`"[(Math.random() * 4) | 0], COLOR.SHALLOW, 0.9, { x: s * (2 + Math.random() * 3), y: 2.5 + Math.random() * 3, z: ship.speed * 0.5 });
    }
    if (dist < LAND) go(game, `${bound.scene}&via=ship`);
  };

  // ---- choosing --------------------------------------------------------------------------------
  const spot = new THREE.Vector3(), ahead = new THREE.Vector3();
  const seen = (isle) => ocean.localToWorld(spot.set(isle.x, isle.top + 6, isle.z));
  /** The island being looked at, if any: near enough the middle of the view, up and down not mattering much. */
  function sighted() {
    game.camera.getWorldDirection(ahead);
    let best = null, least = AIM;
    for (const isle of ISLES) {
      const p = seen(isle), a = Math.atan2(p.x - game.camera.position.x, -(p.z - game.camera.position.z)) - Math.atan2(ahead.x, -ahead.z), off = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      if (off < least && Math.abs(ahead.y) < 0.55) { least = off; best = isle; }
    }
    return best;
  }
  game.use = () => { const isle = beast && !beast.ended ? null : sighted(); if (isle) sail(isle, true); else game.say('Nothing but sea that way.', 3); };
  game.hear = (text) => {
    const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
    const isle = ISLES.find((i) => words.some((w) => i.hear.includes(w)));
    if (isle) sail(isle, false);
    return !!isle;
  };
  game.drawn.push((screen) => {
    if (game.wave || (beast && !beast.ended)) return;
    const aim = bound ?? (game.mode === 'walk' ? sighted() : null);
    for (const isle of ISLES) {
      const p = game.view.project(seen(isle));
      if (!p || p.c < -20 || p.c > COLS + 20) continue;
      const on = isle === aim, name = `${won.has(isle.id) ? '$ ' : ''}${isle.name}`, text = on ? `[ ${name} ]` : name;
      const c = Math.round(p.c - text.length / 2), r = Math.max(1, Math.min(VIEW_ROWS - 4, Math.floor(p.r)));
      if (c + text.length < 1 || c >= COLS) continue;
      if (on) { screen.write(Math.round(p.c - isle.about.length / 2), r - 1, isle.about, COLOR.SOFT); }
      screen.write(c, r, text, on ? COLOR.INK : COLOR.SOFT);
      if (p.c >= 0 && p.c < COLS) screen.write(Math.round(p.c), r + 1, '|', on ? COLOR.INK : COLOR.DIM);
    }
    if (aim && !bound) prompt(screen, `F: sail for ${aim.name}`);
  });

  const [fx, fz, yaw, pitch] = (q.get('from') ?? '0,-16.9,0,1').split(',').map(Number);
  return {
    start: { x: fx, y: (fz > 5.1 ? HELM : fz < -12 ? FORE : DECK) + 0.05, z: fz }, yaw: yaw * RAD, pitch: pitch * RAD,
    intro: q.get('via') === 'escape' ? 'Nobody comes up on deck. Nobody shouts. She is yours, then. There are islands all round: look at one and press F to sail there.' : from ? `Back aboard. ${won.size ? `${won.size} of ${ISLES.length - 1} prizes in the chest.` : ''} Look at an island and press F to sail there.` : 'Your ship, at anchor among the islands. Look at one and press F to sail there, or press E and say its name.',
  };
}

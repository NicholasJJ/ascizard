// Outside the prison: the cove at the foot of its mountain, where the goblins
// keep their ship.
//
// The cave mouth opens on a ledge (at MOUTH_X, 0, 0, looking north, as in
// overworld.js, whose mountain this still is: the dungeon's rock is cut to match
// it). From the ledge a path goes down between cliffs to a shingle beach, a
// jetty, and the ship lying at the end of it. Beyond the mouth of the cove
// there is nothing but the sea: what else there is in the world is on the
// ship's chart, a long way off (level/aboard.js).
import { FLAG } from '../world/World.js';
import { boxPoints, prismPoints, gablePoints, rockPoints, fbm, smoothstep, mulberry32 } from '../world/shapes.js';
import { addSea } from '../world/sea.js';
import { height as mountain, MOUTH_X } from './overworld.js';
import { CLEAN, sunAt, yawQuat } from './coast.js';
import { rowingBoat } from './seaside.js';
import { barrel, cloud } from './models.js';
import { crate, WOOD, STONE, IRON } from './props.js';
import { atJetty } from './aboard.js';
import { COLOR } from '../config.js';

const SIZE = 1000, SEGMENTS = 200; // squares of 5 m: the cave mouth is laid out on that grid
/** The sea. */
export const WATER = -16;
/** The jetty: down the middle of the cove, from the beach out to its end, its planks this high. */
export const JETTY = { x: MOUTH_X, z0: -62, z1: -86, w: 3, top: WATER + 0.6 };

/** Half the width of the cove, at each distance out from the ledge. */
const wide = (z) => 16 + 46 * smoothstep(-16, -100, z) + 60 * smoothstep(-100, -260, z);

/** Height of the land. z > 0 is the mountain the prison is in. */
export function height(x, z) {
  if (z >= 0) return mountain(x, z);
  const dx = Math.abs(x - MOUTH_X);
  // down the middle: the ledge, the path down, the shingle, and the sea bed
  let floor;
  if (z > -16) floor = 0;
  else if (z > -60) floor = (WATER + 1.4) * ((-16 - z) / 44);
  else if (z > -66) floor = WATER + 1.4 - ((-60 - z) / 6) * 1.6;
  else floor = Math.max(WATER - 22, WATER - 0.2 - (-66 - z) * 0.16);
  floor += (fbm(x * 0.05, z * 0.05) - 0.5) * 1.2 * smoothstep(-58, -40, z) * smoothstep(-2, -14, z); // (stony, on the way down)
  // the cliffs either side, as far as the headlands; past them, the open sea
  const w = wide(z), out = 1 - smoothstep(-235, -290, z);
  const cliff = WATER + (34 + (fbm(x * 0.02 + 7, z * 0.02) - 0.5) * 26) * smoothstep(w, w + 24, dx) * out;
  const back = Math.hypot(x - MOUTH_X, z * 0.8) > 330 ? smoothstep(330, 420, Math.hypot(x - MOUTH_X, z * 0.8)) : 0; // and round the island, the sea again
  return Math.max(floor, cliff - back * 60);
}

export function buildHarbour(world) {
  const rng = mulberry32(17);
  const rand = (a, b) => a + rng() * (b - a);
  const terrain = world.addTerrain({
    name: 'the land', size: SIZE, segments: SEGMENTS, height,
    surface: (x, z) => (height(x, z) < WATER + 1.6 && z < -58 ? 2 : 0),
    hole: (x, z) => Math.abs(x - MOUTH_X) < 5 && z > 0 && z < 5, // the two squares of cliff the cave mouth comes out through
  });
  const H = (x, z) => terrain.heightAt(x, z);
  // None of it can be seen from in the mountain, so it sleeps until you come out (escape.js).
  const sea = addSea(world, { level: WATER, sun: sunAt(-13, 15), terrain, size: SIZE });
  sea.sleep(true);

  // ---- the jetty ------------------------------------------------------------------------------
  const J = JETTY, mid = (J.z0 + J.z1) / 2, len = J.z0 - J.z1;
  world.addConvex({ name: 'the jetty', position: [J.x, J.top - 0.12, mid], pieces: [boxPoints(J.w, 0.24, len, 0, 0, 0)], ...WOOD, flags: CLEAN, hatch: '=', sliceable: false, backdrop: true });
  const posts = [];
  for (let z = J.z0 - 3; z >= J.z1 - 0.2; z -= 4) for (const s of [-1, 1]) posts.push(boxPoints(0.26, 7, 0.26, s * (J.w / 2 - 0.1), -3.5, z - mid));
  world.addConvex({ name: 'jetty post', position: [J.x, J.top - 0.24, mid], pieces: posts, ...WOOD, flags: CLEAN });
  world.addConvex({ name: 'a lantern post', position: [J.x - 1.2, J.top, J.z1 + 1.2], pieces: [boxPoints(0.14, 2.6, 0.14, 0, 1.3, 0), boxPoints(0.7, 0.1, 0.1, 0.3, 2.55, 0), prismPoints(0.14, 0.18, 0.35, 6, 2.1).map((p) => p.set(p.x + 0.6, p.y, p.z))], ...IRON, flags: CLEAN });
  // what the goblins left lying about
  crate(world, J.x + 0.7, J.top, J.z0 - 4);
  crate(world, J.x + 0.75, J.top + 0.72, J.z0 - 4.05);
  crate(world, J.x - 0.8, J.top, J.z0 - 9);
  for (const [dx, dz] of [[0.9, -14], [0.4, -14.8]]) world.addConvex({ name: 'barrel', type: 'dynamic', position: [J.x + dx, J.top + 0.02, J.z0 + dz], pieces: barrel(), ...WOOD, flags: CLEAN });
  // a boat pulled up on the shingle, and a hut to keep the nets in
  const boat = rowingBoat();
  for (const part of [...boat.sides, boat.floor, boat.fittings]) world.addConvex({ name: 'rowing boat', position: [J.x + 9, H(J.x + 9, -61) - 0.05, -61], rotation: yawQuat(0.4), pieces: part, flags: CLEAN, ...WOOD, toughness: 8, flammable: 1 });
  const hx = J.x - 14, hz = -55;
  world.addConvex({ name: 'a hut', position: [hx, H(hx, hz) - 0.3, hz], rotation: yawQuat(0.25), pieces: [boxPoints(5, 3, 4, 0, 1.5, 0), gablePoints(5.4, 4.4, 1.6, 3)], ...WOOD, flags: CLEAN, hatch: '=' });

  // ---- rocks along the cove, and the sky --------------------------------------------------------
  for (let i = 0; i < 26; i++) {
    const z = rand(-30, -170), side = rng() < 0.5 ? -1 : 1, x = MOUTH_X + side * (wide(z) + rand(-3, 8));
    const s = rand(1, 3.5), h = H(x, z);
    if (Math.abs(x - MOUTH_X) < 56) continue; // (not where the ship goes)
    world.addConvex({ name: 'rock', position: [x, Math.max(h, WATER - 1) - 0.4, z], pieces: [rockPoints(rng, s * 1.4, s, s * 1.2, 14)], ...STONE, flags: CLEAN });
  }
  for (const [x, y, z, s] of [[-180, 150, -520, 1.1], [120, 190, -560, 0.9], [330, 130, -480, 1.2], [-380, 170, -440, 1]]) {
    world.addConvex({ name: 'cloud', position: [x, y, z], pieces: cloud(rng).map((pts) => pts.map((v) => v.set(v.x * s, Math.max(v.y, 0) * s, v.z * s))), anchored: false, flags: FLAG.FLAT, noShadow: true, color: COLOR.SOFT, sliceable: false, backdrop: true });
  }
  return { terrain, H, sea, dock: atJetty({ x: J.x, z: J.z1 }, [0, -1], J.top) };
}

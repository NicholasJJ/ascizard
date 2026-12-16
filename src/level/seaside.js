// Models for the coast: ships, boats, a lighthouse, a castle on a cliff, palms.
// Like models.js: arrays of point clouds, one convex piece each, standing on
// y = 0 (ships: floating at it) and facing +z.
import * as THREE from 'three';
import { boxPoints, prismPoints, ellipsoidPoints, rotatePoints, offsetPoints as at } from '../world/shapes.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

/** A round spar from a to b ([x, y, z]), tapering from r0 to r1. */
export function spar(a, b, r0, r1 = r0, sides = 5) {
  const A = V(...a), B = V(...b), len = A.distanceTo(B);
  const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), B.sub(A).normalize());
  return prismPoints(r0, r1, len, sides, 0).map((p) => p.applyQuaternion(q).add(A));
}

/** A hull, as slices from stern to bow. ribs: [z, half its width at the rail, the rail's height, the keel's depth] */
function hull(ribs, flare = 0.72) {
  const ring = ([z, b, top, keel]) => [V(-b, top, z), V(b, top, z), V(-b * 0.96, top * 0.4, z), V(b * 0.96, top * 0.4, z), V(-b * flare, keel * 0.6, z), V(b * flare, keel * 0.6, z), V(0, keel, z)];
  return ribs.slice(1).map((rib, i) => [...ring(ribs[i]), ...ring(rib)]);
}

/**
 * A square sail hung from a yard at height `top`: w0 wide there and w1 at the
 * foot, `tall`, bellied out forwards by the wind.
 */
function sail(z, top, tall, w0, w1, belly) {
  const pts = [];
  for (const [f, k] of [[0, 0], [0.35, 0.9], [0.7, 1], [1, 0.45]]) {
    const w = w0 + (w1 - w0) * f;
    for (const x of [-1, -0.5, 0.5, 1]) pts.push(V((x * w) / 2, top - tall * f, z + belly * k * (1 - Math.abs(x) * 0.6)));
  }
  return pts;
}

/**
 * A two-masted ship, 32 m from stern to bow, in parts that each want an
 * outline of their own: { hull, deck, rig, sails: [...] }. Its yards are braced
 * round, so its sails show from the side.
 */
export function brig() {
  const body = [
    ...hull([[-14, 2.9, 5.2, -1.2], [-8, 3.9, 3.6, -2], [2, 4.1, 2.9, -2], [8, 3.3, 3.4, -1.8], [12.5, 1.5, 4.4, -0.8], [15, 0.15, 5.2, 1.2]]),
    boxPoints(5.6, 3.4, 6, 0, 5.8, -11.4), boxPoints(4.4, 1.4, 4, 0, 4.4, 9.6),
  ];
  const deck = [boxPoints(6.1, 0.5, 6.6, 0, 7.6, -11.4), boxPoints(8.3, 0.5, 13, 0, 3.4, 0), boxPoints(0.8, 1.3, 0.7, 0, 9, -14)];
  for (const z of [-5, -2.4, 0.2, 2.8, 5.4]) deck.push(boxPoints(8.4, 0.75, 0.9, 0, 1.75, z)); // gun ports
  const rig = [spar([0, 4.6, 13], [0, 8.6, 22], 0.3, 0.14)], sails = [];
  for (const [z, top, k] of [[-5.5, 28, 1.12], [6.5, 25, 1]]) {
    rig.push(spar([0, 2, z], [0, top, z], 0.36, 0.16, 6));
    rig.push([V(0, top + 0.1, z), V(0, top - 1.5, z), V(0.05, top - 0.5, z + 4.4 * k), V(-0.05, top - 0.8, z + 4.4 * k)]); // a pennant
    const braced = (pts) => { for (const p of pts) { const x = p.x, dz = p.z - z; p.x = x * 0.5 + dz * 0.87; p.z = z + dz * 0.5 - x * 0.87; } return pts; };
    sails.push(braced(sail(z + 0.3, top * 0.6, top * 0.36, 8.6 * k, 9.6 * k, 2.2 * k)), braced(sail(z + 0.3, top * 0.9, top * 0.25, 6 * k, 8 * k, 1.6 * k)));
  }
  sails.push([V(-0.04, 8.6, 21.4), V(0.04, 8.6, 21.4), V(-0.04, 18.5, 12.4), V(0.04, 18.5, 12.4), V(0.5, 8.2, 14.4), V(0.4, 8.2, 14.4)]); // the jib
  return { hull: body, deck, rig, sails };
}

/** A small boat with one slanting sail: { hull, sails }. */
export function fishingBoat() {
  return { hull: [
    ...hull([[-3, 0.75, 1, -0.2], [-1.2, 1.1, 0.8, -0.5], [1.2, 1, 0.85, -0.45], [3.3, 0.08, 1.35, 0.3]]),
    spar([0, 0.4, 0.5], [0, 6.4, 0.2], 0.1, 0.05),
    spar([0, 1.5, 0.45], [0, 1.6, -3.4], 0.06),
    boxPoints(0.4, 0.9, 0.3, 0, 1.4, -1.9), at(ellipsoidPoints(0.17, 0.19, 0.17), 0, 2, -1.9), // somebody at the tiller
  ], sails: [[V(0.04, 6.4, 0.15), V(-0.04, 6.4, 0.15), V(0.5, 1.7, 0.4), V(0.45, 1.75, -3.6), V(0.8, 3, -0.9)]] };
}

/** A rowing boat drawn up on the sand, in parts: { sides: [port, starboard], floor, fittings }. */
export function rowingBoat() {
  const ribs = [[-2.2, 0.55, 0.78, 0.2], [-1, 0.85, 0.7, 0.04], [0.2, 0.92, 0.7, 0], [1.4, 0.66, 0.8, 0.08], [2.5, 0.05, 1.12, 0.45]];
  const t = 0.06, sides = [[], []], floor = [];
  for (let i = 0; i + 1 < ribs.length; i++) {
    const [z0, b0, h0, k0] = ribs[i], [z1, b1, h1, k1] = ribs[i + 1];
    [-1, 1].forEach((s, n) => sides[n].push([V(s * b0, h0, z0), V(s * (b0 - t), h0, z0), V(s * b0 * 0.6, k0, z0), V(s * (b0 * 0.6 - t), k0, z0), V(s * b1, h1, z1), V(s * Math.max(0.01, b1 - t), h1, z1), V(s * b1 * 0.6, k1, z1), V(s * Math.max(0, b1 * 0.6 - t), k1, z1)]));
    floor.push([V(-b0 * 0.6, k0, z0), V(b0 * 0.6, k0, z0), V(-b1 * 0.6, k1, z1), V(b1 * 0.6, k1, z1), V(0, k0 - 0.05, z0), V(0, k1 - 0.05, z1)]);
  }
  floor.push([V(-0.55, 0.78, -2.2), V(0.55, 0.78, -2.2), V(-0.33, 0.2, -2.2), V(0.33, 0.2, -2.2), V(-0.55, 0.78, -2.27), V(0.55, 0.78, -2.27), V(-0.33, 0.2, -2.27), V(0.33, 0.2, -2.27)]);
  const fittings = [boxPoints(1.6, 0.07, 0.34, 0, 0.55, -0.9), boxPoints(1.7, 0.07, 0.34, 0, 0.55, 0.5), spar([-0.2, 0.62, -2.6], [0.75, 0.98, 2], 0.045)];
  return { sides, floor, fittings };
}

/** A lighthouse 31 m tall, in parts: { tower, bands (painted), top }. */
export function lighthouse() {
  const r = (y) => 3.7 - y * 0.07, band = (y0, y1, out = 0) => prismPoints(r(y0) + out, r(y1) + out, y1 - y0, 14, y0);
  return {
    tower: [band(0, 23), boxPoints(1.4, 2.6, 0.6, 0, 1.3, 3.6)],
    bands: [band(4.6, 9.2, 0.3), band(13.8, 18.4, 0.3)],
    top: [prismPoints(3.3, 3.3, 0.8, 14, 23), prismPoints(1.7, 1.7, 3.2, 10, 23.8), prismPoints(2.5, 0, 3, 10, 27), spar([0, 29.5, 0], [0, 31.4, 0], 0.12)],
  };
}

/** The cottage at its foot. */
export function cottage() {
  return [boxPoints(8, 3.2, 5, 0, 1.6, 0), [V(-4.4, 3.2, -2.9), V(4.4, 3.2, -2.9), V(-4.4, 3.2, 2.9), V(4.4, 3.2, 2.9), V(-4.4, 6, 0), V(4.4, 6, 0)], boxPoints(0.9, 2.2, 0.9, 2.6, 5.8, 0.6)];
}

/** A castle, 56 m along its front, in parts: each wall and tower of it is a list of pieces. Nearest last. */
export function castle() {
  const out = [];
  const teeth = (x0, x1, z, y, n) => Array.from({ length: n }, (_, i) => boxPoints(((x1 - x0) / n) * 0.55, 1.9, 1, x0 + ((i + 0.5) / n) * (x1 - x0), y + 0.95, z));
  const tower = (x, z, r, h, cap = 0) => {
    const t = [prismPoints(r * 1.06, r, h + 3, 12, -3), prismPoints(r * 1.2, r * 1.2, 1.8, 12, h)];
    if (cap) t.push(prismPoints(r * 1.35, 0, cap, 12, h + 1.8), spar([0, h + cap, 0], [0, h + cap + 4, 0], 0.14), [V(0, h + cap + 4, 0), V(0, h + cap + 2.4, 0), V(4, h + cap + 2.9, 0), V(4, h + cap + 3.3, 0.1)]);
    else for (const dx of [-0.95, 0, 0.95]) t.push(boxPoints(r * 0.5, 1.7, r * 2, dx * r, h + 2.6, 0));
    out.push(t.map((pts) => at(pts, x, 0, z)));
  };
  tower(24, -14, 3.8, 20, 9);
  tower(-12, -5, 3.4, 33, 11);
  out.push([boxPoints(17, 30, 14, -2, 12, -4), ...teeth(-10.5, 6.5, 2.6, 27, 5)]); // the keep
  tower(8, 3, 3, 22, 8);
  out.push([boxPoints(52, 13, 2.4, 0, 3.5, 14), ...teeth(-26, 26, 14.8, 10, 14)]);
  tower(-27, 14, 4.2, 16, 9); tower(27, 14, 4.4, 14);
  out.push([boxPoints(9, 15, 4, 0, 4.5, 14.5), ...teeth(-4.5, 4.5, 16, 12, 3)]); // the gatehouse
  out.push([prismPoints(1.9, 1.9, 0.4, 10, -0.2).map((p) => V(p.x, p.z * 1.7 + 1.2, p.y + 16.6))]);
  return out;
}

/** A palm `tall` metres high, leaning `lean` metres towards +x as it goes up. Fewer `fronds`, in fewer `lengths`, for where there are many. */
export function palm(rng, tall = 7, lean = 2, fronds = 9, lengths = 4) {
  const out = [];
  const bend = (f) => [lean * f ** 1.7, tall * f, 0.25 * Math.sin(f * 3)];
  const n = 7;
  for (let i = 0; i < n; i++) { const r = 0.2 - 0.012 * i; out.push(spar(bend(i / n), bend((i + 1) / n + 0.01), r * 0.85, r * 1.1, 7)); } // each ring of the trunk flares into the next
  const [cx, cy, cz] = bend(1);
  for (let k = 0; k < fronds; k++) {
    const a = (k / fronds) * Math.PI * 2 + rng() * 0.4, len = tall * (0.4 + rng() * 0.12), rise = 0.5 + rng() * 0.5;
    const ca = Math.cos(a), sa = Math.sin(a);
    // a blade, arching up and over, in a few lengths; each is a ridge with its two sides hanging
    const rib = (f) => V(cx + ca * len * f, cy + rise * 2.2 * f - rise * 3.9 * f * f - (rise * 0.4) * f ** 4, cz + sa * len * f);
    const wide = (f) => 0.07 + 0.42 * Math.sin(Math.min(1, f * 1.15 + 0.12) * Math.PI) * (tall / 7);
    for (let i = 0; i < lengths; i++) {
      const f0 = i / lengths, f1 = (i + 1) / lengths, p = rib(f0), q = rib(f1);
      for (const s of [-1, 1]) {
        const side = (v, f) => V(v.x - sa * s * wide(f), v.y - wide(f) * 0.55, v.z + ca * s * wide(f));
        out.push([p, q, side(p, f0), side(q, f1), p.clone().add(V(0, 0.03, 0)), q.clone().add(V(0, 0.03, 0)), side(p, f0).add(V(0, 0.03, 0)), side(q, f1).add(V(0, 0.03, 0))]);
      }
    }
  }
  for (let i = 0; i < 3; i++) out.push(at(ellipsoidPoints(0.13, 0.15, 0.13), cx + Math.cos(i * 2.1) * 0.2, cy - 0.2, cz + Math.sin(i * 2.1) * 0.2));
  return out;
}

/** A chest with its lid thrown back, in parts: { box, lid, gold }. */
export function chest() {
  const lid = [];
  for (const x of [-0.6, 0.6]) for (const [y, z] of [[0, 0], [0, 0.74], [0.22, 0.63], [0.32, 0.37], [0.22, 0.11]]) lid.push(V(x, y, z));
  return { box: [boxPoints(1.2, 0.6, 0.74, 0, 0.3, 0)], lid: [at(rotatePoints(lid, 'x', -1.35), 0, 0.62, -0.37)], gold: [at(ellipsoidPoints(0.52, 0.2, 0.3), 0, 0.62, 0)] };
}

/** A tussock of the long grass that grows on dunes: thin blades, bent by the wind. */
export function tussock(rng, n = 16, tall = 1) {
  return Array.from({ length: n }, () => {
    const a = rng() * 6.28, r = rng() * 0.22, x = Math.cos(a) * r, z = Math.sin(a) * r, h = tall * (0.55 + rng() * 0.55), w = 0.016;
    const lean = (x * 2.2 + 0.22 + (rng() - 0.5) * 0.5) * h, back = z * 1.5 * h;
    return [V(x - w, -0.1, z), V(x + w, -0.1, z), V(x, -0.1, z + w), V(x + lean * 0.35 - w, h * 0.6, z + back * 0.4), V(x + lean * 0.35 + w, h * 0.6, z + back * 0.4), V(x + lean, h, z + back), V(x + lean + 0.004, h, z + back + 0.004)];
  });
}

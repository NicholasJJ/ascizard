// What a blocked-out level is made of. Shared by the level editor, which draws
// it, and level/sketch.js, which builds it in the game.
//
// A level starts as solid rock. `blocks` are then taken in order: a block of
// air digs a space out of it, a block of rock fills some of it in again (so a
// building is a space open to the sky, a lump of rock in it, and rooms dug out
// of that). Whatever is left between two spaces is a wall. Every other block is
// a thing standing in those spaces that spells can act on, made of its material.
//
//   { of, x, y, z, w, h, d, ... }   metres: its west, bottom, north corner; its size
//                                   east, up and south. x is east, y up, z south.
//   shape  box (nothing said), ramp, stairs, round, spire, roof, bars
//   turn   degrees it is turned about its middle, anticlockwise seen from above.
//          Ramps and stairs go up to the north before turning. Spaces and plain
//          blocks of rock are always square to the grid.
//   look   for a space: what sort of place it is ('sky' has no roof)
//   held   what keeps it up: nothing said = whatever it touches; 'foot', 'top',
//          'ends', or 'loose' = nothing, it is free to move
//   name, note
//   (a level with a `sea` has no rock rising round its open spaces: the land stops at their floor, and beyond it is a
//   shore, and water at that height. See isle.js.)
//   (a level with `land` - an island whose ground was drawn in the editor, land.js - does not start as solid rock at
//   all. Its ground is that land; blocks of rock are lumps standing on it or sunk in it, and spaces are dug out of
//   those. Where a space dug out of a lump comes up through the ground, the ground is open.)
//   when, dx, dy, dz, secs   machinery: it moves that far while the named plate
//          has weight on it, or for good once the named block has been cut or burnt
import * as THREE from 'three';
import { patches, rampUp, rectangles, tileAt } from '../editor/plan.js';
import { landOf } from './land.js';

const round = (v) => Math.round(v * 1000) / 1000;
const RAD = Math.PI / 180;
const ROCKFACE = 1.5; // how much rock is kept beyond the outermost space, metres

/** toughness: the magic it takes to un-write a cubic metre. `density`: tonnes to the cubic metre (under 1, it floats). */
export const MATERIALS = {
  air: { name: 'space', about: 'digs a room, passage or shaft out of the rock', dug: true },
  rock: { name: 'solid rock', about: 'fills a space in again; spells can\'t touch it', dug: true, fill: '#8d887a' },
  stone: { name: 'masonry', about: 'pillars, slabs, walls that can be cut, dearly', toughness: 25, flammable: 0, density: 2.4, fill: '#bdb7a6' },
  wood: { name: 'wood', about: 'cheap to cut, burns, floats', toughness: 8, flammable: 1, density: 0.6, fill: '#d2a670' },
  dirt: { name: 'packed dirt', about: 'next to nothing to dig through', toughness: 2, flammable: 0, density: 1.5, fill: '#b08d62' },
  iron: { name: 'iron', about: 'very dear: cut it where it is thin', toughness: 170, flammable: 0, density: 7, fill: '#7c8894' },
  web: { name: 'spider web', about: 'blocks the way until it is cut or burnt', toughness: 20, flammable: 4, density: 0.2, fill: '#e9e9ee' },
  water: { name: 'water', about: 'you wade along the bottom; wood floats on it; fire goes out in it', fill: '#8fbbe0' },
};
export const SHAPES = ['box', 'ramp', 'stairs', 'round', 'spire', 'roof', 'bars'];
export const LOOKS = { stone: 'cut stone', cave: 'cave', wood: 'panelled', sky: 'open sky' };

/** Is this one of the blocks the rock itself is shaped by? */
export const isDug = (b) => b.of === 'air' || (b.of === 'rock' && (b.shape ?? 'box') === 'box');
const isSky = (b) => b.of === 'air' && b.look === 'sky';

/** What the wizard can do unaided. From player/Player.js: if that changes, so must these. */
export const BODY = { step: 0.35, jump: 1, height: 1.65, run: 13.8, leap: 6.5, gravity: 20, slope: 42 };

// ---- the rock ----------------------------------------------------------------------------

/**
 * Work out what is rock and what is space. The level is cut up by every side of
 * every block into a grid of unequal cells, so the answer is exact.
 * `shore`: the land is an island (see above). `land`: its ground was drawn (see above): there is no rock but what
 * blocks of rock put there, and `dug` says which cells of space were dug out of that (or lie over a shaft that was).
 * Returns { xs, ys, zs (the cuts), nx, ny, nz, solid (per cell), by (the block that settled it, or -1) }.
 */
export function dig(blocks, shore = false, land = false) {
  const dug = blocks.map((b, i) => ({ b, i })).filter(({ b }) => isDug(b) && b.w > 0 && b.h > 0 && b.d > 0);
  if (land) return digLand(dug);
  if (!dug.some(({ b }) => b.of === 'air')) return null;
  const skies = dug.filter(({ b }) => isSky(b));
  const ground = skies.length ? round(Math.max(...skies.map(({ b }) => (shore ? b.y : b.y + b.h)))) : Infinity; // where the rock round an open space stops
  const cuts = [new Set(), new Set(), new Set()];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const sides = ({ x, y, z, w, h, d }) => [[round(x), round(x + w)], [round(y), round(y + h)], [round(z), round(z + d)]];
  for (const { b } of dug) {
    sides(b).forEach(([p, q], a) => { cuts[a].add(p); cuts[a].add(q); lo[a] = Math.min(lo[a], p); hi[a] = Math.max(hi[a], q); });
  }
  if (ground < Infinity) cuts[1].add(ground);
  const [xs, ys, zs] = cuts.map((set, a) => [round(lo[a] - ROCKFACE), ...[...set].sort((p, q) => p - q), round(hi[a] + ROCKFACE)]);
  const nx = xs.length - 1, ny = ys.length - 1, nz = zs.length - 1;
  const solid = new Uint8Array(nx * ny * nz).fill(1), by = new Int16Array(nx * ny * nz).fill(-1);
  if (ground < Infinity) {
    const j0 = ys.indexOf(ground);
    for (let k = 0; k < nz; k++) for (let j = j0; j < ny; j++) solid.fill(0, (k * ny + j) * nx, (k * ny + j + 1) * nx);
  }
  for (const { b, i } of dug) {
    const [[x0, x1], [y0, y1], [z0, z1]] = sides(b);
    const i0 = xs.indexOf(x0), i1 = xs.indexOf(x1), j0 = ys.indexOf(y0), j1 = isSky(b) ? ny : ys.indexOf(y1), k0 = zs.indexOf(z0), k1 = zs.indexOf(z1);
    const v = b.of === 'air' ? 0 : 1;
    for (let k = k0; k < k1; k++) for (let j = j0; j < j1; j++) { const row = (k * ny + j) * nx; solid.fill(v, row + i0, row + i1); by.fill(i, row + i0, row + i1); }
  }
  return { xs, ys, zs, nx, ny, nz, solid, by, open: ground < Infinity, shore };
}

/** The rock of a level whose ground was drawn: only its lumps, and what has been dug out of them. */
function digLand(dug) {
  if (!dug.length) return { xs: [0, 1], ys: [0, 1], zs: [0, 1], nx: 1, ny: 1, nz: 1, solid: new Uint8Array(1), by: new Int16Array(1).fill(-1), dug: new Uint8Array(1), open: true, shore: true, land: true };
  const cuts = [new Set(), new Set(), new Set()];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const sides = ({ x, y, z, w, h, d }) => [[round(x), round(x + w)], [round(y), round(y + h)], [round(z), round(z + d)]];
  for (const { b } of dug) sides(b).forEach(([p, q], a) => { cuts[a].add(p); cuts[a].add(q); lo[a] = Math.min(lo[a], p); hi[a] = Math.max(hi[a], q); });
  const [xs, ys, zs] = cuts.map((set, a) => [round(lo[a] - ROCKFACE), ...[...set].sort((p, q) => p - q), round(hi[a] + ROCKFACE)]);
  const nx = xs.length - 1, ny = ys.length - 1, nz = zs.length - 1;
  const solid = new Uint8Array(nx * ny * nz), by = new Int16Array(nx * ny * nz).fill(-1), out = new Uint8Array(nx * ny * nz);
  for (const { b, i } of dug) {
    const [[x0, x1], [y0, y1], [z0, z1]] = sides(b);
    const i0 = xs.indexOf(x0), i1 = xs.indexOf(x1), j0 = ys.indexOf(y0), j1 = isSky(b) ? ny : ys.indexOf(y1), k0 = zs.indexOf(z0), k1 = zs.indexOf(z1);
    const air = b.of === 'air';
    for (let k = k0; k < k1; k++) for (let c = i0; c < i1; c++) {
      let any = false;
      for (let j = j0; j < j1; j++) {
        const at = (k * ny + j) * nx + c;
        if (air && solid[at]) { out[at] = 1; any = true; } else if (!air) out[at] = 0;
        solid[at] = air ? 0 : 1;
        by[at] = i;
      }
      // a shaft open to the sky is open all the way up, through whatever ground lies over the lump
      if (any && isSky(b)) for (let j = j0; j < ny; j++) if (!solid[(k * ny + j) * nx + c]) out[(k * ny + j) * nx + c] = 1;
    }
  }
  return { xs, ys, zs, nx, ny, nz, solid, by, dug: out, open: true, shore: true, land: true };
}

/** On drawn land: is this point in a space dug out of a lump of rock (so that there is no ground there, whatever the land says)? */
export function dugAt(rock, x, y, z) {
  const i = rock.dug ? cellAt(rock, x, y, z) : -1;
  return i >= 0 && !!rock.dug[i];
}
/** Is a point solid: in the rock, or (on drawn land: `land` from landOf()) under the ground? */
export const solidAt = (rock, land, x, y, z) => rockAt(rock, x, y, z) || (!!land && y < land.at(x, z) && !dugAt(rock, x, y, z));

const cellIn = (cuts, v) => { let a = 0, b = cuts.length - 1; if (v < cuts[0] || v >= cuts[b]) return -1; while (b - a > 1) { const m = (a + b) >> 1; if (cuts[m] <= v) a = m; else b = m; } return a; };

/** The cell a point is in, as an index into `solid` and `by`; -1 outside. */
export function cellAt(rock, x, y, z) {
  const i = cellIn(rock.xs, x), j = cellIn(rock.ys, y), k = cellIn(rock.zs, z);
  return i < 0 || j < 0 || k < 0 ? -1 : (k * rock.ny + j) * rock.nx + i;
}
export function rockAt(rock, x, y, z) {
  const i = cellAt(rock, x, y, z);
  if (rock.land) return i >= 0 && !!rock.solid[i];
  if (i < 0 && rock.shore && (cellIn(rock.xs, x) < 0 || cellIn(rock.zs, z) < 0)) return false; // out over the sea
  return i < 0 ? !(rock.open && y >= rock.ys[rock.ny]) : !!rock.solid[i];
}
/** Does a box ([x0, y0, z0, x1, y1, z1]) overlap any rock? */
export function rockIn(rock, [x0, y0, z0, x1, y1, z1]) {
  const span = (cuts, a, b) => { let i = 0; while (i < cuts.length - 2 && cuts[i + 1] <= a) i++; let j = i; while (j < cuts.length - 2 && cuts[j + 1] < b) j++; return [i, j]; };
  const [i0, i1] = span(rock.xs, x0, x1), [j0, j1] = span(rock.ys, y0, y1), [k0, k1] = span(rock.zs, z0, z1);
  for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (rock.solid[(k * rock.ny + j) * rock.nx + i]) return true;
  return false;
}

/**
 * The rock's surface, seen from the spaces: flat rectangles, each
 * { axis (0 x, 1 y, 2 z), at, dir (+1 or -1: which way it faces), u0, u1, v0, v1, by (the space it is the wall of) }.
 * u and v are the other two axes, in x, y, z order.
 */
export function surfaces(rock) {
  const { xs, ys, zs, nx, ny, nz, solid, by } = rock;
  const cuts = [xs, ys, zs], n = [nx, ny, nz], stride = [1, nx, nx * ny];
  const out = [];
  for (let a = 0; a < 3; a++) {
    const [u, v] = [0, 1, 2].filter((x) => x !== a);
    const mask = new Int32Array(n[u] * n[v]);
    for (let s = 1; s <= n[a]; s++) { // (the last one is the top of the rock, where there is sky above it)
      if (s === n[a] && !(a === 1 && rock.open)) continue;
      for (let q = 0; q < n[v]; q++) for (let p = 0; p < n[u]; p++) {
        const i = s * stride[a] + p * stride[u] + q * stride[v];
        const back = solid[i - stride[a]], front = s === n[a] ? 0 : solid[i];
        // + the surface faces up the axis, - down it; the space's number (from 1) keeps unlike places apart
        mask[q * n[u] + p] = back === front ? 0 : back ? (s === n[a] ? 1 : by[i] + 2) : -(by[i - stride[a]] + 2);
      }
      for (let q = 0; q < n[v]; q++) for (let p = 0; p < n[u]; p++) {
        const m = mask[q * n[u] + p];
        if (!m) continue;
        let p1 = p + 1, q1 = q + 1;
        while (p1 < n[u] && mask[q * n[u] + p1] === m) p1++;
        grow: while (q1 < n[v]) { for (let x = p; x < p1; x++) if (mask[q1 * n[u] + x] !== m) break grow; q1++; }
        for (let y = q; y < q1; y++) mask.fill(0, y * n[u] + p, y * n[u] + p1);
        out.push({ axis: a, at: cuts[a][s], dir: Math.sign(m), u0: cuts[u][p], u1: cuts[u][p1], v0: cuts[v][q], v1: cuts[v][q1], by: Math.abs(m) - 2 });
      }
    }
  }
  return out;
}

/** The corners of one of those rectangles, in order round it, so that it faces the right way. */
export function corners({ axis, at, dir, u0, u1, v0, v1 }) {
  const ring = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => (axis === 0 ? [at, u, v] : axis === 1 ? [u, at, v] : [u, v, at]));
  return (dir > 0) === (axis === 1) ? ring.reverse() : ring; // (x cross z points down, the other two pairs up their axis)
}

/** The surface as triangles. `paint(face)` gives each one's colour, if it is to have any. */
export function surfaceGeometry(faces, paint = null) {
  const pos = [], nor = [], col = [], idx = [];
  for (const f of faces) {
    const n = pos.length / 3;
    const c = paint?.(f);
    for (const p of corners(f)) {
      pos.push(...p);
      nor.push(f.axis === 0 ? f.dir : 0, f.axis === 1 ? f.dir : 0, f.axis === 2 ? f.dir : 0);
      if (c) col.push(c.r, c.g, c.b);
    }
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  if (paint) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Where the rock has an edge (two of its faces meeting), as straight lines:
 * [{ a: [x, y, z], b, n1, n2 }], n1 and n2 being the ways the two faces look.
 */
export function rockEdges(rock) {
  const { nx, ny, nz, solid } = rock;
  const cuts = [rock.xs, rock.ys, rock.zs], n = [nx, ny, nz], stride = [1, nx, nx * ny];
  const out = [];
  const inside = (v, a) => Math.max(0, Math.min(n[a] - 1, v));
  const at = (c) => (c[1] >= ny ? (rock.open ? 0 : 1) : solid[inside(c[0], 0) + inside(c[1], 1) * stride[1] + inside(c[2], 2) * stride[2]]); // (off the sides it goes on as it is)
  for (let a = 0; a < 3; a++) {
    const [u, v] = [0, 1, 2].filter((x) => x !== a);
    for (let q = 0; q <= n[v]; q++) for (let p = 0; p <= n[u]; p++) {
      let run = null;
      for (let s = 0; s <= n[a]; s++) {
        let key = 0;
        if (s < n[a]) {
          const c = []; c[a] = s;
          const look = (du, dv) => { c[u] = p + du; c[v] = q + dv; return at(c); };
          const m = look(-1, -1) | (look(0, -1) << 1) | (look(-1, 0) << 2) | (look(0, 0) << 3);
          if (![0, 15, 3, 12, 5, 10].includes(m)) key = m;
        }
        if (run && run.key !== key) { run.to = s; out.push(run); run = null; }
        if (key && !run) run = { a, u, v, p, q, from: s, key };
      }
    }
  }
  return out.map(({ a: axis, u, v, p, q, from, to, key }) => {
    const point = (s) => { const c = []; c[axis] = cuts[axis][s]; c[u] = cuts[u][p]; c[v] = cuts[v][q]; return c; };
    // one quarter unlike the other three: the two faces look away from the solid side of it
    const bits = [key & 1, key & 2, key & 4, key & 8].map(Boolean), count = bits.filter(Boolean).length;
    const odd = count === 1 ? bits.indexOf(true) : count === 3 ? bits.indexOf(false) : 0;
    const su = odd & 1 ? 1 : -1, sv = odd & 2 ? 1 : -1, k = count === 3 ? 1 : -1;
    const n1 = [0, 0, 0], n2 = [0, 0, 0];
    n1[u] = su * k; n2[v] = sv * k;
    return { a: point(from), b: point(to), n1, n2, both: count === 2 };
  });
}

/** The rock near any space, as boxes to bump into: [x0, y0, z0, x1, y1, z1]. None is merged past `max` metres. */
export function rockBoxes(rock, max = 14) {
  const { xs, ys, zs, nx, ny, nz, solid } = rock;
  const id = (i, j, k) => (k * ny + j) * nx + i;
  const want = new Uint8Array(solid.length);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (solid[id(i, j, k)]) continue;
    for (let c = Math.max(0, k - 1); c <= Math.min(nz - 1, k + 1); c++) for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++) for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) {
      if (solid[id(a, b, c)]) want[id(a, b, c)] = 1;
    }
  }
  const out = [];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!want[id(i, j, k)]) continue;
    const all = (i1, j1, k1, i0 = i, j0 = j, k0 = k) => { for (let c = k0; c <= k1; c++) for (let b = j0; b <= j1; b++) for (let a = i0; a <= i1; a++) if (!want[id(a, b, c)]) return false; return true; };
    let i1 = i, j1 = j, k1 = k;
    while (i1 + 1 < nx && xs[i1 + 2] - xs[i] <= max && want[id(i1 + 1, j, k)]) i1++;
    while (k1 + 1 < nz && zs[k1 + 2] - zs[k] <= max && all(i1, j, k1 + 1, i, j, k1 + 1)) k1++;
    while (j1 + 1 < ny && ys[j1 + 2] - ys[j] <= max && all(i1, j1 + 1, k1, i, j1 + 1, k)) j1++;
    for (let c = k; c <= k1; c++) for (let b = j; b <= j1; b++) for (let a = i; a <= i1; a++) want[id(a, b, c)] = 0;
    out.push([xs[i], ys[j], zs[k], xs[i1 + 1], ys[j1 + 1], zs[k1 + 1]]);
  }
  return out;
}

// ---- everything else -----------------------------------------------------------------------

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const box = (x0, y0, z0, x1, y1, z1) => [x0, x1].flatMap((x) => [y0, y1].flatMap((y) => [z0, z1].map((z) => V(x, y, z))));
export const middle = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, z: b.z + b.d / 2 });
/** A level direction in the block's own frame, as the world sees it. */
export const turned = (b, x, z) => { const t = isDug(b) ? 0 : (b.turn ?? 0) * RAD, c = Math.cos(t), s = Math.sin(t); return [x * c + z * s, z * c - x * s]; };
const unturned = (b, x, z) => { const t = isDug(b) ? 0 : (b.turn ?? 0) * RAD, c = Math.cos(t), s = Math.sin(t); return [x * c - z * s, z * c + x * s]; };
const stepsOf = (b) => Math.max(1, Math.ceil(b.h / 0.3 - 1e-6));
/** Which way across is it thin? A web, a set of bars: 'x' (spans north to south), 'y' (lies flat) or 'z'. */
const thin = (b) => (b.h <= b.w && b.h <= b.d ? 'y' : b.d <= b.w ? 'z' : 'x');

/** How steep a ramp or a flight of stairs is, in degrees (null for anything else). */
export const steepness = (b) => (b.shape === 'ramp' || b.shape === 'stairs' ? Math.atan2(b.h, b.d) / RAD : null);

/** A block as convex pieces (point clouds) about its middle, already turned. */
export function piecesOf(b) {
  const hw = b.w / 2, hh = b.h / 2, hd = b.d / 2;
  let out;
  switch (b.shape) {
    case 'ramp': out = [[V(-hw, -hh, hd), V(hw, -hh, hd), V(-hw, -hh, -hd), V(hw, -hh, -hd), V(-hw, hh, -hd), V(hw, hh, -hd)]]; break;
    case 'stairs': {
      const n = stepsOf(b);
      out = Array.from({ length: n }, (_, i) => box(-hw, -hh, hd - ((i + 1) * b.d) / n, hw, -hh + ((i + 1) * b.h) / n, hd - (i * b.d) / n));
      break;
    }
    case 'round': case 'spire': {
      const pts = [];
      for (let i = 0; i < 12; i++) {
        const a = ((i + 0.5) * Math.PI) / 6, x = Math.cos(a) * hw, z = Math.sin(a) * hd;
        pts.push(V(x, -hh, z));
        if (b.shape === 'round') pts.push(V(x, hh, z));
      }
      if (b.shape === 'spire') pts.push(V(0, hh, 0));
      out = [pts];
      break;
    }
    case 'roof': out = [[V(-hw, -hh, -hd), V(hw, -hh, -hd), V(-hw, -hh, hd), V(hw, -hh, hd), V(0, hh, -hd), V(0, hh, hd)]]; break;
    case 'bars': {
      // upright bars along the longer side with two rails across them (or, lying flat, a grating)
      const t = thin(b), long = t === 'x' ? b.d : b.w, tall = t === 'y' ? b.d : b.h;
      const n = Math.max(2, Math.round(long / 0.25)), r = 0.03;
      const put = (u0, v0, u1, v1) => (t === 'z' ? box(u0, v0, -r, u1, v1, r) : t === 'x' ? box(-r, v0, u0, r, v1, u1) : box(u0, -r, v0, u1, r, v1));
      out = Array.from({ length: n }, (_, i) => { const u = ((i + 0.5) / n - 0.5) * long; return put(u - r, -tall / 2, u + r, tall / 2); });
      for (const v of tall > 1 ? [-tall / 2 + 0.6, tall / 2 - 0.5] : [0]) out.push(put(-long / 2 + 0.07, v - r, long / 2 - 0.07, v + r));
      break;
    }
    default: out = [box(-hw, -hh, -hd, hw, hh, hd)];
  }
  if (!isDug(b) && b.turn) for (const pts of out) for (const p of pts) { const [x, z] = turned(b, p.x, p.z); p.x = x; p.z = z; }
  return out;
}

/** The part of a vertical line at (x, z) that is inside a block: [bottom, top] or null. (Bars count as a solid sheet.) */
export function spanAt(b, x, z, grow = 0) {
  const m = middle(b);
  const [lx, lz] = unturned(b, x - m.x, z - m.z);
  const hw = b.w / 2 + grow, hd = b.d / 2 + grow;
  if (Math.abs(lx) > hw || Math.abs(lz) > hd) return null;
  const up = (b.d / 2 - lz) / b.d; // how far up a ramp: 0 at the south, 1 at the north
  const clamp = (v) => Math.max(0, Math.min(1, v));
  switch (b.shape) {
    case 'ramp': return [b.y, b.y + b.h * clamp(up)];
    case 'stairs': { const n = stepsOf(b); return [b.y, b.y + (b.h * Math.max(1, Math.min(n, Math.ceil(up * n - 1e-9)))) / n]; }
    case 'round': return (lx / hw) ** 2 + (lz / hd) ** 2 > 1 ? null : [b.y, b.y + b.h];
    case 'spire': { const r = Math.hypot(lx / hw, lz / hd); return r > 1 ? null : [b.y, b.y + b.h * (1 - r)]; }
    case 'roof': return [b.y, b.y + b.h * (1 - clamp(Math.abs(lx) / (b.w / 2)))];
    default: return [b.y, b.y + b.h];
  }
}

/** Magic to cut a slice `thick` metres deep right across a block the cheapest way (across its longest side). */
export function sliceCost(b, thick = 0.25) {
  const m = MATERIALS[b.of];
  if (!m?.toughness) return null;
  let area;
  if (b.shape === 'bars') area = Math.round((thin(b) === 'x' ? b.d : b.w) / 0.25) * 0.0036;
  else if (b.of === 'web') return m.toughness * 0.016 * Math.min(b.w > b.d ? b.w : b.d, b.h) * thick;
  else { const s = [b.w, b.h, b.d].sort((p, q) => p - q); area = s[0] * s[1] * (b.shape === 'round' ? 0.78 : 1); }
  return m.toughness * area * thick;
}

// ---- getting about --------------------------------------------------------------------------

/**
 * Everywhere the wizard can get to from (x, y, z) without casting anything:
 * walking, stepping up, jumping, dropping, and running leaps. Rough (it tries
 * standing on a half-metre grid), and it knows nothing of machinery or guards.
 * `extra` are more blocks to count as solid (crates). Returns { spots: [[x, y, z]], at(x, y, z) => boolean }.
 */
export function reach(level, start, extra = []) {
  const land = landOf(level.land), sea = level.sea ?? 0;
  const rock = dig(level.blocks, level.sea !== undefined, !!land);
  if (!rock) return { spots: [], at: () => false };
  const S = land ? 1 : 0.5;
  const things = [...level.blocks.filter((b) => !isDug(b) && b.of !== 'water'), ...extra];
  // (a jetty goes out beyond the rock)
  const edge = land ? land.size / 2 : -Infinity;
  const x0 = Math.min(rock.xs[0], -edge, ...things.map((b) => b.x)), z0 = Math.min(rock.zs[0], -edge, ...things.map((b) => b.z));
  const nx = Math.ceil((Math.max(rock.xs[rock.nx], edge, ...things.map((b) => b.x + b.w)) - x0) / S), nz = Math.ceil((Math.max(rock.zs[rock.nz], edge, ...things.map((b) => b.z + b.d)) - z0) / S);
  const bounds = things.map((b) => { const m = middle(b), r = b.turn ? Math.hypot(b.w, b.d) / 2 : 0, rx = (r || b.w / 2) + 0.25, rz = (r || b.d / 2) + 0.25; return [m.x - rx, m.z - rz, m.x + rx, m.z + rz]; });
  // the gaps a body fits in, column by column: [floor, roof]
  const gaps = new Map();
  const none = [];
  const gapsAt = (i, k) => {
    if (i < 0 || k < 0 || i >= nx || k >= nz) return none;
    const key = k * nx + i;
    let g = gaps.get(key);
    if (g) return g;
    g = [];
    gaps.set(key, g);
    const x = x0 + (i + 0.5) * S, z = z0 + (k + 0.5) * S;
    const a = cellIn(rock.xs, x), c = cellIn(rock.zs, z);
    const full = [], out = a < 0 || c < 0;
    if (out && !rock.open) return g;
    if (!out) for (let j = 0; j < rock.ny; j++) if (rock.solid[(c * rock.ny + j) * rock.nx + a]) full.push([j ? rock.ys[j] : -1e3, rock.ys[j + 1]]);
    if (!rock.open) full.push([rock.ys[rock.ny], 1e3]);
    if (land) {
      // the ground, less whatever has been dug out of a lump in it; too far out in the water there is no standing
      const top = land.at(x, z);
      let spans = [[-1e3, top]];
      if (!out) for (let j = 0; j < rock.ny; j++) if (rock.dug[(c * rock.ny + j) * rock.nx + a]) spans = spans.flatMap(([lo, hi]) => [[lo, Math.min(hi, rock.ys[j])], [Math.max(lo, rock.ys[j + 1]), hi]].filter(([p, q]) => q > p));
      full.push(...spans);
      if (top < sea - 0.9 && !things.some((b, n) => { const q = bounds[n]; return x >= q[0] && x <= q[2] && z >= q[1] && z <= q[3]; })) return g;
    }
    things.forEach((b, n) => {
      const q = bounds[n];
      if (x < q[0] || x > q[2] || z < q[1] || z > q[3]) return;
      const s = spanAt(b, x, z, b.shape === 'ramp' || b.shape === 'stairs' ? 0 : 0.2); // (something thinner than the grid still stops you)
      if (s) full.push(s);
    });
    full.sort((p, q) => p[0] - q[0]);
    let top = -Infinity;
    for (const [lo, hi] of full) { if (top > -Infinity && lo - top >= BODY.height) g.push([top, lo]); top = Math.max(top, hi); }
    if (top > -Infinity && top < 1e3) g.push([top, 1e3]);
    return g;
  };
  const seen = new Map(); // "i,k,floor" -> [i, k, floor, roof]
  const todo = [];
  const visit = (i, k, gap) => { const key = `${i},${k},${gap[0].toFixed(2)}`; if (!seen.has(key)) { const s = [i, k, gap[0], gap[1]]; seen.set(key, s); todo.push(s); } };
  const ci = Math.floor((start.x - x0) / S), ck = Math.floor((start.z - z0) / S);
  for (const gap of gapsAt(ci, ck)) if (start.y >= gap[0] - 0.4 && start.y < gap[1]) { visit(ci, ck, gap); break; }
  /** The gap in column (i, k) that a body at height y (feet) is in, with room to stand. */
  const through = (i, k, y) => gapsAt(i, k).find((g) => y >= g[0] - 1e-3 && y + BODY.height <= g[1]);
  while (todo.length) {
    const [i, k, y, roof] = todo.pop();
    let edge = false;
    for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (const g of gapsAt(i + di, k + dk)) {
        const up = Math.max(y, g[0]);
        if (g[0] - y <= BODY.jump && g[1] - up >= BODY.height && roof - up >= BODY.height) visit(i + di, k + dk, g);
        if (g[0] < y - 0.6 && g[1] - y >= BODY.height) edge = true;
      }
    }
    if (!edge) continue;
    // a running leap off the edge, in any direction, as far as it carries
    for (let n = 0; n < 24; n++) {
      const a = (n * Math.PI) / 12, dx = Math.cos(a), dz = Math.sin(a);
      for (let s = S; s < 26; s += S) {
        const t = s / BODY.run, h = y + BODY.leap * t - (BODY.gravity / 2) * t * t;
        const g = through(Math.floor(i + 0.5 + (dx * s) / S), Math.floor(k + 0.5 + (dz * s) / S), h);
        if (!g) {
          // came down on something, or ran into it
          const i1 = Math.floor(i + 0.5 + (dx * s) / S), k1 = Math.floor(k + 0.5 + (dz * s) / S);
          const on = gapsAt(i1, k1).find((q) => q[0] > h && q[0] - h < 0.5 && q[1] - q[0] >= BODY.height);
          if (on && BODY.leap - BODY.gravity * t < 0) visit(i1, k1, on);
          break;
        }
      }
    }
  }
  const spots = [...seen.values()].map(([i, k, y]) => [x0 + (i + 0.5) * S, y, z0 + (k + 0.5) * S]);
  const where = new Map();
  for (const s of spots) { const key = `${Math.round(s[0] / S)},${Math.round(s[2] / S)}`; if (!where.has(key)) where.set(key, []); where.get(key).push(s[1]); }
  return {
    spots,
    at(x, y, z, near = 0.8) {
      for (let a = -2; a <= 2; a++) for (let c = -2; c <= 2; c++) if (where.get(`${Math.round(x / S) + a},${Math.round(z / S) + c}`)?.some((h) => Math.abs(h - y) < near)) return true;
      return false;
    },
  };
}

// ---- things that stand about ------------------------------------------------------------------

/** How much room things take up: [wide, tall, deep]. */
export const SIZE = {
  'player start': [0.6, 1.6, 0.6], goblin: [0.7, 1.4, 0.7], 'giant spider': [4, 2, 4], spiderling: [1.8, 0.9, 1.8], npc: [0.6, 1.75, 0.5],
  kobold: [0.7, 1.6, 0.7], 'kobold archer': [0.7, 1.6, 0.7], 'kobold villager': [0.7, 1.6, 0.7], rat: [0.5, 0.45, 1], 'rat king': [3.4, 1.2, 3.4],
  'cherry tree': [1.2, 7, 1.2], pine: [1.2, 10, 1.2], palm: [0.8, 8, 0.8], watchtower: [5, 13, 5], ship: [8.6, 6, 36],
  candelabra: [1.3, 0.5, 1.3], brazier: [0.9, 1.4, 0.9], 'oil barrel': [0.74, 0.96, 0.74], crate: [0.7, 0.7, 0.7], table: [2.4, 0.9, 1.2],
  stalactite: [0.8, 2, 0.8], boulder: [1.3, 1, 1.3], 'weight plate': [1.4, 0.1, 1.4], prize: [0.6, 0.45, 0.4], boat: [1.8, 0.8, 4.6],
};
/** Things solid enough to stand on, as blocks. */
export function asBlocks(things) {
  return things.filter((t) => ['crate', 'oil barrel', 'table', 'boulder'].includes(t.kind)).map((t) => { const [w, h, d] = SIZE[t.kind]; return { of: 'wood', x: t.x - w / 2, y: t.y ?? 0, z: t.z - d / 2, w, h, d, turn: t.yaw }; });
}

// ---- levels drawn as a plan of tiles ---------------------------------------------------------

/**
 * Turn a tile plan (rows of characters, like level/escape.layout.json and
 * sketches made before the editor was 3D) into blocks.
 */
export function fromPlan(json) {
  const { rows, kinds, tile = 2 } = json;
  const W = Math.max(...rows.map((r) => r.length)), D = rows.length;
  const blocks = [];
  const kind = (c, r) => tileAt(rows, kinds, c, r);
  const base = Math.min(0, ...Object.values(kinds).filter((k) => !k.solid).map((k) => k.floor ?? 0));
  const tall = Math.max(4, ...Object.values(kinds).map((k) => (k.solid ? 0 : k.ceiling ?? 0)));
  const at = (b, y, h) => ({ x: b.c0 * tile, y, z: b.r0 * tile, w: (b.c1 - b.c0 + 1) * tile, h, d: (b.r1 - b.r0 + 1) * tile });
  for (const b of rectangles(W, D, (c, r) => (kind(c, r).solid && !kind(c, r).look ? null : rows[r][c]), 99)) {
    const k = kinds[b.key];
    if (k.solid) {
      // a wall that can be dug: a space, with a block of dirt or wood filling it
      blocks.push({ of: 'air', ...at(b, base, tall - base), name: '' }, { of: k.look === 'wood' ? 'wood' : 'dirt', ...at(b, base, tall - base), name: k.name });
      continue;
    }
    const sky = k.look === 'sky' || !k.ceiling;
    const y = k.look === 'water' ? (k.floor ?? 0) : k.floor ?? 0;
    blocks.push({ of: 'air', ...at(b, y, (sky ? tall : k.ceiling) - y), name: '', look: sky ? 'sky' : k.look === 'cave' ? 'cave' : k.look === 'wood' ? 'wood' : 'stone' });
    if (k.look === 'water') blocks.push({ of: 'water', ...at(b, y, 0.35) });
  }
  for (const p of patches(rows)) {
    const k = kinds[p.ch];
    if (!k?.rise || k.solid) continue;
    const turn = { n: 0, w: 90, s: 180, e: 270 }[rampUp(rows, kinds, p)];
    const r = at(p, k.floor ?? 0, k.rise);
    const swap = turn % 180 ? { x: r.x + (r.w - r.d) / 2, z: r.z + (r.d - r.w) / 2, w: r.d, d: r.w } : {};
    blocks.push({ of: 'rock', shape: 'ramp', ...r, ...swap, turn });
  }
  const floorAt = (x, z) => { const k = kind(Math.floor(x), Math.floor(z)); return k.solid ? 0 : (k.floor ?? 0) + (k.rise ?? 0) / 2; };
  const point = ({ x, z, y, ...it }) => ({ ...it, x: x * tile, y: round(floorAt(x, z) + (y ?? 0)), z: z * tile });
  // a room's name belongs to the space it was written over
  const named = [...(json.areas ?? [])];
  for (const a of named) {
    const mid = [((a.x0 + a.x1) / 2) * tile, ((a.z0 + a.z1) / 2) * tile];
    const home = blocks.filter((b) => b.of === 'air' && b.x <= mid[0] && b.x + b.w >= mid[0] && b.z <= mid[1] && b.z + b.d >= mid[1]).sort((p, q) => p.w * p.d - q.w * q.d)[0];
    if (home) { home.name = a.name; if (a.note) home.note = a.note; }
  }
  return {
    name: json.name ?? '', about: json.about ?? '', blocks,
    things: (json.things ?? []).map((t) => (t.kind === 'web' || t.kind === 'bars' || t.kind === 'door' ? null : point(t))).filter(Boolean),
    paths: (json.paths ?? []).map((p) => ({ ...p, points: p.points.map(([x, z]) => [x * tile, round(floorAt(x, z)), z * tile]) })),
    notes: (json.notes ?? []).map(point),
    ...withSheets(json, tile, floorAt, kind, blocks),
  };
}

/** Webs, bars and doors used to be things; now they are blocks like any other. */
function withSheets(json, tile, floorAt, kind, blocks) {
  for (const t of json.things ?? []) {
    if (t.kind !== 'web' && t.kind !== 'bars' && t.kind !== 'door') continue;
    const across = Math.abs(Math.cos((t.yaw ?? 0) * RAD)) > 0.7;
    const k = kind(Math.floor(t.x), Math.floor(t.z));
    const y = floorAt(t.x, t.z), thick = t.kind === 'door' ? 0.12 : 0.06;
    const h = t.kind === 'door' ? Math.min(2.6, (k.ceiling ?? 3) - y) : (k.ceiling ?? 3.2) - y;
    const b = { x: t.x * tile - (across ? tile : thick) / 2, y, z: t.z * tile - (across ? thick : tile) / 2, w: across ? tile : thick, h, d: across ? thick : tile, name: t.note ?? '' };
    blocks.push(t.kind === 'web' ? { of: 'web', ...b } : t.kind === 'bars' ? { of: 'iron', shape: 'bars', ...b, held: 'ends' } : { of: 'wood', ...b, held: 'foot' });
  }
  return { blocks };
}

/** Any level file, old or new, as blocks. */
export const asLevel = (json) => (json.blocks ? json : fromPlan(json));

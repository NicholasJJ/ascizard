// The land of an island drawn in the level editor: a square grid of heights,
// one every CELL metres, with the island's middle at x = 0, z = 0. Shared by
// the editor, which sculpts it, and level/isle.js, which makes ground of it.
//
// In a level file:
//   "land": { "size": 240,                  metres across (and deep)
//             "rows": ["-9 -9 -8.5 ...", ], heights in metres, north row first, west to east
//             "cover": ["  cc pp ..", ] }   what grows at each point: c cherries, p pines, m palms, . bare earth (a path)
//
// The ground between the points is a smooth curve through them (at()). Outside
// the grid, and round its edge, it is sea bed. On drawn land the level does not
// start as solid rock: blocks of `rock` stand on it or in it, and spaces are dug
// out of those (see blocks.js).
import { fbm, smoothstep, mulberry32 } from '../world/shapes.js';

export const CELL = 4; // metres between points
export const BED = -9; // the sea bed, out beyond the island
export const SIZES = [160, 240, 320, 400];
export const COVER = { c: 'cherry trees', p: 'pines', m: 'palms', '.': 'bare earth: a path' };
const EDGE = 2; // points in from the edge that stay sea bed
const LOW = -12, HIGH = 140;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const round = (v) => Math.round(v * 20) / 20;

/**
 * A land to work on, from a level's `land`: as it is in a file (rows of text), or as the editor keeps it
 * ({ size, h: [numbers], cover: [rows] }, which is used as it is, not copied, so that edits to it show).
 * Returns { size, n (points a side), h, cover, at(x, z), coverAt(x, z), index(x, z) }, or null.
 */
export function landOf(src) {
  if (!src || !(src.size > 0)) return null;
  const n = Math.round(src.size / CELL) + 1, half = src.size / 2;
  const h = src.h ?? src.rows.flatMap((row) => row.trim().split(/\s+/).map(Number));
  if (h.length !== n * n) throw new Error(`the land should have ${n} rows of ${n} heights`);
  const cover = src.cover ?? null;
  const H = (i, j) => h[clamp(j, 0, n - 1) * n + clamp(i, 0, n - 1)];
  // Catmull-Rom, both ways: a smooth surface through every point
  const cubic = (a, b, c, d, t) => b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  return {
    size: src.size, n, h, cover,
    at(x, z) {
      const fx = (x + half) / CELL, fz = (z + half) / CELL;
      if (fx <= 0 || fz <= 0 || fx >= n - 1 || fz >= n - 1) return BED;
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const row = (jj) => cubic(H(i - 1, jj), H(i, jj), H(i + 1, jj), H(i + 2, jj), u);
      return cubic(row(j - 1), row(j), row(j + 1), row(j + 2), v);
    },
    /** What grows at the point nearest (x, z): one of COVER's letters, or ' '. */
    coverAt(x, z) {
      const i = Math.round((x + half) / CELL), j = Math.round((z + half) / CELL);
      return i < 0 || j < 0 || i >= n || j >= n ? ' ' : cover?.[j]?.[i] ?? ' ';
    },
  };
}

/** As it goes in a file. */
export function landToFile(land) {
  const n = Math.round(land.size / CELL) + 1;
  const rows = Array.from({ length: n }, (_, j) => land.h.slice(j * n, (j + 1) * n).map((v) => String(Math.round(v * 10) / 10)).join(' '));
  const cover = (land.cover ?? []).map((row) => row.replace(/\s+$/, ''));
  return { size: land.size, rows, ...(cover.some(Boolean) ? { cover } : null) };
}
/** ...and as the editor keeps it. */
export function landFromFile(json) {
  const land = landOf(json);
  return { size: json.size, h: Array.from(land.h), cover: Array.from({ length: land.n }, (_, j) => (json.cover?.[j] ?? '').padEnd(land.n).slice(0, land.n)) };
}

/** A first island to start from: a low oval with a beach round it, rougher inland. */
export function firstIsland(size = 240, seed = 3) {
  const n = Math.round(size / CELL) + 1, half = size / 2, h = [];
  const ox = seed * 17.3, oz = seed * 5.1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = -half + i * CELL, z = -half + j * CELL;
    const d = Math.hypot(x / (half * 0.62), z / (half * 0.56)) + (fbm(x * 0.013 + ox, z * 0.013 + oz, 3) - 0.5) * 0.35; // 1 at the shore
    const inland = smoothstep(1, 0.55, d);
    let y = d > 1 ? Math.max(BED, -(d - 1) * 26) : 0.25 + 2.3 * smoothstep(1, 0.86, d) + inland * (2 + 5 * fbm(x * 0.02 + oz, z * 0.02 + ox, 3));
    if (i < EDGE || j < EDGE || i >= n - EDGE || j >= n - EDGE) y = BED;
    h.push(round(y));
  }
  return { size, h, cover: Array.from({ length: n }, () => ' '.repeat(n)) };
}

/** The same land on a bigger or smaller grid: what was there stays where it was, about the middle. */
export function resized(land, size) {
  const old = landOf(land), n = Math.round(size / CELL) + 1, half = size / 2, h = [], cover = [];
  for (let j = 0; j < n; j++) {
    let row = '';
    for (let i = 0; i < n; i++) {
      const x = -half + i * CELL, z = -half + j * CELL;
      const edge = i < EDGE || j < EDGE || i >= n - EDGE || j >= n - EDGE;
      h.push(edge ? BED : round(old.at(x, z)));
      row += old.coverAt(x, z);
    }
    cover.push(row);
  }
  return { size, h, cover };
}

/**
 * Work on the land with a round brush at (x, z), `r` metres across its radius.
 * mode: raise, lower (by `amount` metres at its middle), smooth, level (towards `to` metres, by the share `amount`).
 * Returns whether anything changed.
 */
export function sculpt(land, mode, x, z, r, amount, to = 0) {
  const n = Math.round(land.size / CELL) + 1, half = land.size / 2, { h } = land;
  const i0 = Math.max(EDGE, Math.ceil((x - r + half) / CELL)), i1 = Math.min(n - 1 - EDGE, Math.floor((x + r + half) / CELL));
  const j0 = Math.max(EDGE, Math.ceil((z - r + half) / CELL)), j1 = Math.min(n - 1 - EDGE, Math.floor((z + r + half) / CELL));
  const was = mode === 'smooth' ? h.slice() : h;
  let changed = false;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const d = Math.hypot(-half + i * CELL - x, -half + j * CELL - z) / r;
    if (d >= 1) continue;
    const w = (1 - d * d) ** 2, k = j * n + i;
    let v = h[k];
    if (mode === 'raise') v += amount * w;
    else if (mode === 'lower') v -= amount * w;
    else if (mode === 'level') v += (to - v) * Math.min(1, amount * (d < 0.6 ? 1 : w * 2.4));
    else v += ((was[k - 1] + was[k + 1] + was[k - n] + was[k + n]) / 4 - v) * Math.min(1, amount * w);
    v = clamp(v, LOW, HIGH);
    if (v !== h[k]) { h[k] = v; changed = true; }
  }
  return changed;
}

/** Set what grows (one of COVER's letters, or ' ' for nothing) within `r` metres of (x, z). */
export function plant(land, what, x, z, r) {
  const n = Math.round(land.size / CELL) + 1, half = land.size / 2;
  land.cover ??= Array.from({ length: n }, () => ' '.repeat(n));
  let changed = false;
  for (let j = Math.max(0, Math.ceil((z - r + half) / CELL)); j <= Math.min(n - 1, Math.floor((z + r + half) / CELL)); j++) {
    const row = (land.cover[j] ?? '').padEnd(n).split('');
    for (let i = Math.max(0, Math.ceil((x - r + half) / CELL)); i <= Math.min(n - 1, Math.floor((x + r + half) / CELL)); i++) {
      if (Math.hypot(-half + i * CELL - x, -half + j * CELL - z) > r || row[i] === what) continue;
      row[i] = what; changed = true;
    }
    land.cover[j] = row.join('');
  }
  return changed;
}

/** Heights are kept to the nearest 5 cm. */
export function tidyLand(land) { for (let k = 0; k < land.h.length; k++) land.h[k] = round(land.h[k]); }

const TREES = { c: { gap: 6.5, tall: [6, 10.5] }, p: { gap: 4.6, tall: [7, 15] }, m: { gap: 8, tall: [7, 11] } };
const MOST = 650;

/**
 * The trees that grow where the land's cover says: [{ kind: 'c' | 'p' | 'm', x, z, tall }], the same every time.
 * `sea`: nothing grows within a metre of it. `clear(x, z)`: not here (something is built there).
 */
export function trees(land, sea = 0, clear = null) {
  if (!land.cover) return [];
  const rng = mulberry32(23), half = land.size / 2, out = [], near = new Map();
  const cellOf = (x, z) => `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
  const points = [];
  for (let j = 0; j < land.n; j++) for (let i = 0; i < land.n; i++) { const c = land.cover[j]?.[i]; if (TREES[c]) points.push([i, j, c]); }
  const share = Math.min(1, (MOST * 1.6) / Math.max(1, points.length)); // (a very big forest is thinner, not slower)
  for (const [i, j, c] of points) {
    if (rng() > share) continue;
    const t = TREES[c], x = -half + (i + rng() - 0.5) * CELL, z = -half + (j + rng() - 0.5) * CELL;
    if (land.at(x, z) < sea + 1 || clear?.(x, z)) continue;
    let crowded = false;
    for (let a = -1; a <= 1 && !crowded; a++) for (let b = -1; b <= 1 && !crowded; b++) {
      for (const o of near.get(`${Math.floor(x / 8) + a},${Math.floor(z / 8) + b}`) ?? []) if (Math.hypot(o.x - x, o.z - z) < (t.gap + TREES[o.kind].gap) / 2) { crowded = true; break; }
    }
    if (crowded) continue;
    const tree = { kind: c, x, z, tall: t.tall[0] + rng() * (t.tall[1] - t.tall[0]) };
    out.push(tree);
    const key = cellOf(x, z);
    if (!near.has(key)) near.set(key, []);
    near.get(key).push(tree);
    if (out.length >= MOST) break;
  }
  return out;
}

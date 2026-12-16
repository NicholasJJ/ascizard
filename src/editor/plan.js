// Reading a level drawn as a plan of tiles, the way level/escape.layout.json is:
// level/blocks.js uses this to turn one into blocks for the level editor. `rows` is an array of strings (or of arrays
// of characters), `kinds` says what each character is.

const SIDES = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
const OPPOSITE = { n: 's', e: 'w', s: 'n', w: 'e' };

/** What a tile is. Off the edge of the plan, and anything unknown, is solid rock. */
export const tileAt = (rows, kinds, c, r) => kinds[rows[r]?.[c]] ?? { solid: true };

/** Connected patches of the same character: [{ ch, tiles: [[c, r]], c0, r0, c1, r1 }] */
export function patches(rows) {
  const out = [];
  const seen = rows.map((row) => new Uint8Array(row.length));
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < rows[r].length; c++) {
      if (seen[r][c]) continue;
      const ch = rows[r][c];
      const p = { ch, tiles: [], c0: c, r0: r, c1: c, r1: r };
      const todo = [[c, r]];
      seen[r][c] = 1;
      while (todo.length) {
        const [x, y] = todo.pop();
        p.tiles.push([x, y]);
        p.c0 = Math.min(p.c0, x); p.c1 = Math.max(p.c1, x);
        p.r0 = Math.min(p.r0, y); p.r1 = Math.max(p.r1, y);
        for (const [dx, dy] of Object.values(SIDES)) {
          const a = x + dx, b = y + dy;
          if (rows[b]?.[a] !== ch || seen[b][a]) continue;
          seen[b][a] = 1;
          todo.push([a, b]);
        }
      }
      out.push(p);
    }
  }
  return out;
}

/**
 * Which way a patch of ramp goes up: the side where the floor outside it is
 * nearest the ramp's top (or opposite the side where it is nearest the foot).
 * A kind can settle it by naming a side itself: `up`.
 */
export function rampUp(rows, kinds, patch) {
  const kind = kinds[patch.ch];
  if (SIDES[kind.up]) return kind.up;
  const foot = kind.floor ?? 0, top = foot + kind.rise;
  const score = { n: 0, e: 0, s: 0, w: 0 };
  for (const [c, r] of patch.tiles) {
    for (const [side, [dx, dy]] of Object.entries(SIDES)) {
      if (rows[r + dy]?.[c + dx] === patch.ch) continue;
      const next = tileAt(rows, kinds, c + dx, r + dy);
      if (next.solid) continue;
      const f = next.floor ?? 0;
      if (Math.abs(f - top) < Math.abs(f - foot)) score[side] += 100; // (a ramp often has low floor along its sides as well)
      else score[OPPOSITE[side]]++;
    }
  }
  return Object.keys(score).reduce((a, b) => (score[b] > score[a] ? b : a));
}

/** Cover the tiles that `test` picks out with as few rectangles as is easy: [{ c0, r0, c1, r1 }]. `key` keeps unlike tiles apart. */
export function rectangles(cols, rowCount, key, max = 16) {
  const done = new Uint8Array(cols * rowCount);
  const out = [];
  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < cols; c++) {
      const k = key(c, r);
      if (k === null || done[r * cols + c]) continue;
      let c1 = c, r1 = r;
      const free = (x, y) => !done[y * cols + x] && key(x, y) === k;
      while (c1 + 1 < cols && c1 - c + 1 < max && free(c1 + 1, r)) c1++;
      grow: while (r1 + 1 < rowCount && r1 - r + 1 < max) {
        for (let x = c; x <= c1; x++) if (!free(x, r1 + 1)) break grow;
        r1++;
      }
      for (let y = r; y <= r1; y++) done.fill(1, y * cols + c, y * cols + c1 + 1);
      out.push({ c0: c, r0: r, c1, r1, key: k });
    }
  }
  return out;
}

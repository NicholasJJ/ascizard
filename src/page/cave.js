// The cave above the page: a grid of characters in which orbs of foo fall,
// slide and pool like a liquid, one cell per tick. No drawing and no browser
// APIs in here, so it can be run and tested alone.
//
// Foo comes from sources, and leaves either through the hole in the floor (into
// the jar on the page below) or off the side of the map down a drain (lost).
// The cave starts with one trickle that reaches the hole on its own and two
// bigger sources whose basins overflow into drains: digging a channel from a
// basin to the shaft is how the player gets more.
//
// Lower down are three small springs, each stopped up in its own pocket, and
// three cups: one for each of the wizard's stats (stats.js). A cup swallows any
// foo that falls on it, and its stat follows how fast it is fed. Which spring
// (or basin) feeds which cup, and which goes to the jar instead, is the
// player's to dig.
import { COLS, COLOR } from '../config.js';
import { STATS } from './stats.js';

// ROCK is the soft stuff the cave is made of (dirt: cheap to erase). STONE is
// hard: erasing it costs a great deal, so it is slid out of the way instead
// (see slide()).
export const EMPTY = 0, ROCK = 1, BEDROCK = 2, FOO = 3, HOLD = 4, SOURCE = 5, SINK = 6, STONE = 7;
export const CAVE_W = COLS;
export const CAVE_H = 80;
export const HOLE_X = 24; // the column of the hole in the floor: the jar stands under it
export const TICK = 1 / 22; // seconds per step: foo falls 22 rows a second
/** An erased cell stays blank but solid this long before the cave reacts ("coyote time", as in the 3D game). */
export const COYOTE_TIME = 0.5;
/** A cup's rate is its intake smoothed over about this many seconds. */
const RATE_TIME = 8;

const CH = { o: 111, dot: 46, dash: 45, bar: 124, slash: 47, back: 92, plus: 43, eq: 61, V: 86, U: 85, at: 64 };

export class Cave {
  constructor(saved = null) {
    this.w = CAVE_W;
    this.h = CAVE_H;
    this.cells = new Uint8Array(this.w * this.h);
    this.dir = new Int8Array(this.w * this.h); // which way each orb is drifting
    this.stamp = new Uint32Array(this.w * this.h); // tick an orb last moved in, so none moves twice
    this.tickN = 0;
    this.acc = 0;
    this.out = 0; // orbs that have fallen through the hole and not yet been collected (see take())
    this.lost = 0; // orbs gone down a drain
    this.holds = []; // erased cells in their coyote time: { i, t }
    this.sources = [];
    this.sinks = []; // the stat cups: { id, label, x, y (where the label goes), rate (orbs / s), n }
    this.sinkAt = new Int8Array(this.w * this.h).fill(-1);
    this.build();
    if (saved && typeof saved.cells === 'string' && saved.cells.length === this.cells.length) {
      for (let i = 0; i < this.cells.length; i++) {
        const v = saved.cells.charCodeAt(i) - 48;
        // sources and bedrock are where build() put them, whatever the save says
        if (this.cells[i] === SOURCE || this.cells[i] === BEDROCK || this.cells[i] === SINK) continue;
        this.cells[i] = v === ROCK || v === FOO || v === STONE ? v : EMPTY;
      }
      for (const sink of this.sinks) {
        const r = saved.rates?.[sink.id];
        if (Number.isFinite(r) && r >= 0) sink.rate = r;
      }
    } else {
      for (let i = 0; i < 200; i++) this.step(); // let the trickle reach the hole before anyone looks
      this.out = 0;
      this.lost = 0;
    }
  }

  at(x, y) { return this.cells[y * this.w + x]; }

  /** The cave as it is at the start. */
  build() {
    const { w, h, cells } = this;
    const set = (x0, y0, x1, y1, v) => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[y * w + x] = v;
    };
    const source = (x, y, every) => {
      cells[y * w + x] = SOURCE;
      this.sources.push({ i: (y + 1) * w + x, every, t: every });
    };
    set(0, 0, w - 1, h - 1, ROCK);
    set(0, 0, w - 1, 0, BEDROCK);
    set(0, h - 1, w - 1, h - 1, BEDROCK);
    set(0, 0, 0, h - 1, BEDROCK);
    set(w - 1, 0, w - 1, h - 1, BEDROCK);

    // the trickle: a source over a long shaft, a small chamber, and the hole
    set(HOLE_X - 1, 9, HOLE_X + 1, 71, EMPTY);
    set(HOLE_X - 5, 72, HOLE_X + 5, 78, EMPTY);
    cells[(h - 1) * w + HOLE_X] = EMPTY;
    source(HOLE_X, 8, 1);

    // the near basin, ten characters of rock from the shaft, overflowing down a drain to the right
    set(36, 48, 48, 56, EMPTY);
    set(36, 51, 48, 56, FOO);
    source(42, 47, 1 / 3);
    for (let x = 49; x < w; x++) {
      const y = 49 + Math.floor((x - 49) / 8);
      set(x, y, x, y + 1, EMPTY);
    }

    // the far basin, higher up, with its own drain...
    set(70, 11, 92, 24, EMPTY);
    set(70, 15, 92, 24, FOO);
    source(81, 10, 1 / 8);
    for (let x = 93; x < w; x++) {
      const y = 13 + Math.floor((x - 93) / 6);
      set(x, y, x, y + 1, EMPTY);
    }
    // ...and a dry tunnel climbing from the shaft that stops fifteen characters short of it
    for (let x = HOLE_X + 2; x <= 54; x++) {
      const y = 34 - Math.floor((x - HOLE_X - 2) / 3);
      set(x, y - 1, x, y, EMPTY);
    }

    // three stopped-up springs, bigger from left to right, and a cup for each stat
    STATS.forEach((stat, k) => {
      const x = 50 + k * 20;
      set(x - 2, 61, x + 2, 63, FOO);
      source(x, 60, 1 / [1, 2, 4][k]);
      const cx = x - 4; // nine characters of rock, straight down from the pocket's corner
      set(cx - 2, 73, cx + 2, 75, EMPTY);
      for (let sx = cx - 2; sx <= cx + 2; sx++) {
        cells[76 * w + sx] = SINK;
        this.sinkAt[76 * w + sx] = k;
      }
      this.sinks.push({ id: stat.id, label: stat.label, x: cx, y: 77, rate: 0, n: 0 });
      // ...and a slab of stone between them. Dug straight down, the way to the
      // cup meets it at x - 2; there is one character of dirt between each
      // slab and the next.
      set(x - 10, 68, x + 8, 68, STONE);
    });

    // boulders scattered through the dirt (the same ones every time), kept
    // clear of open space and of the two short digs that open up the basins
    let seed = 12345;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const clear = (x0, y0, x1, y1) => {
      for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) if (cells[y * w + x] !== ROCK) return false;
      return !(x1 >= 26 && x0 <= 35 && y1 >= 46 && y0 <= 58) && !(x1 >= 55 && x0 <= 69 && y1 >= 20 && y0 <= 28);
    };
    for (let n = 0; n < 60; n++) {
      const bw = 2 + rnd(5), bh = 1 + rnd(2);
      const x0 = 2 + rnd(w - 4 - bw), y0 = 2 + rnd(h - 4 - bh);
      if (clear(x0, y0, x0 + bw - 1, y0 + bh - 1)) set(x0, y0, x0 + bw - 1, y0 + bh - 1, STONE);
    }
  }

  /** Orbs a second into each cup: { maxHp, maxMagic, magicRegen }. */
  rates() {
    return Object.fromEntries(this.sinks.map((s) => [s.id, s.rate]));
  }

  // ---- the simulation ---------------------------------------------------------

  update(dt) {
    this.acc = Math.min(this.acc + dt, 0.25);
    while (this.acc >= TICK) { this.acc -= TICK; this.step(); }
  }

  /** Collect the orbs that have fallen through the hole since the last call. */
  take() {
    const n = this.out;
    this.out = 0;
    return n;
  }

  step() {
    const { w, h, cells, dir, stamp } = this;
    const n = ++this.tickN;

    if (this.holds.length) {
      for (const hold of this.holds) {
        if ((hold.t -= TICK) <= 0 && cells[hold.i] === HOLD) cells[hold.i] = EMPTY;
      }
      this.holds = this.holds.filter((hold) => hold.t > 0);
    }

    for (const s of this.sources) {
      if ((s.t -= TICK) > 0) continue;
      if (cells[s.i] === EMPTY) { cells[s.i] = FOO; dir[s.i] = 0; s.t += s.every; }
      else s.t = 0; // backed up: try again next tick
    }

    for (const sink of this.sinks) {
      sink.rate += (sink.n / TICK - sink.rate) * (TICK / RATE_TIME);
      if (sink.rate < 0.005) sink.rate = 0;
      sink.n = 0;
    }

    // bottom row first, so a column of orbs falls together; alternate the
    // sweep so nothing drifts to one side
    const ltr = n & 1;
    for (let y = h - 1; y >= 0; y--) {
      for (let k = 0; k < w; k++) {
        const x = ltr ? k : w - 1 - k;
        const i = y * w + x;
        if (cells[i] !== FOO || stamp[i] === n) continue;
        if (y === h - 1) { cells[i] = EMPTY; this.out++; continue; }
        if (x === 0 || x === w - 1) { cells[i] = EMPTY; this.lost++; continue; }
        if (cells[i + w] === SINK) { cells[i] = EMPTY; this.sinks[this.sinkAt[i + w]].n++; continue; }
        let d = dir[i] || (Math.random() < 0.5 ? -1 : 1);
        let j = -1;
        if (cells[i + w] === EMPTY) j = i + w; // fall
        else if (cells[i + d] === EMPTY && cells[i + w + d] === EMPTY) j = i + w + d; // slide down a slope
        else if (cells[i - d] === EMPTY && cells[i + w - d] === EMPTY) { d = -d; j = i + w + d; }
        else if (cells[i + d] === EMPTY) j = i + d; // spread sideways, like a liquid
        else if (cells[i - d] === EMPTY) { d = -d; j = i + d; }
        if (j < 0) { dir[i] = d; continue; }
        cells[i] = EMPTY;
        cells[j] = FOO;
        dir[j] = d;
        stamp[j] = n;
      }
    }
  }

  // ---- editing ------------------------------------------------------------------

  /** What a rectangle of the cave holds: { rock, stone, foo, fixed } counts. */
  survey(x0, y0, x1, y1) {
    const out = { rock: 0, stone: 0, foo: 0, fixed: 0 };
    for (let y = Math.max(0, y0); y <= Math.min(this.h - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(this.w - 1, x1); x++) {
        const v = this.at(x, y);
        if (v === ROCK) out.rock++;
        else if (v === STONE) out.stone++;
        else if (v === FOO) out.foo++;
        else if (v === BEDROCK || v === SOURCE || v === SINK) out.fixed++;
      }
    }
    return out;
  }

  /**
   * Erase a rectangle: rock and foo in it are gone. The cells show blank at
   * once but stay solid for COYOTE_TIME, so it reads as a text edit first.
   */
  erase(x0, y0, x1, y1) {
    for (let y = Math.max(0, y0); y <= Math.min(this.h - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(this.w - 1, x1); x++) {
        const i = y * this.w + x;
        if (this.cells[i] !== ROCK && this.cells[i] !== FOO && this.cells[i] !== STONE) continue;
        this.cells[i] = HOLD;
        this.holds.push({ i, t: COYOTE_TIME });
      }
    }
  }

  /**
   * Work out an indent: what Tab (dir +1) or Shift+Tab (dir -1) would do to a
   * rectangle. As in a text editor, a space is put in where the selection
   * starts and the rest of the line is pushed along to make room, as far as
   * the first gap, which closes up. So a line only moves if there is a gap for
   * it to move into, and nothing fixed in the way.
   * @returns {{ rows: {y, s, e}[], solid: number, blocked: boolean }}
   *   rows: on line y the cells from s up to (not including) e move one along,
   *   into the gap at e. solid: how many characters of dirt and stone move.
   */
  planSlide(x0, y0, x1, y1, dir) {
    const { w, h, cells } = this;
    const movable = (v) => v === ROCK || v === STONE || v === FOO;
    const plan = { rows: [], solid: 0, blocked: false };
    [x0, x1] = [Math.max(0, x0), Math.min(w - 1, x1)];
    for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
      // the first thing in the selection, coming from the side the space goes in
      let s = dir > 0 ? x0 : x1;
      while (s >= x0 && s <= x1 && !movable(cells[y * w + s])) s += dir;
      if (s < x0 || s > x1) continue; // nothing on this line to move
      let e = s, solid = 0;
      while (e >= 0 && e < w && movable(cells[y * w + e])) {
        if (cells[y * w + e] !== FOO) solid++;
        e += dir;
      }
      const into = e >= 0 && e < w ? cells[y * w + e] : BEDROCK;
      if (into !== EMPTY && into !== HOLD) { plan.blocked = true; continue; }
      plan.rows.push({ y, s, e });
      plan.solid += solid;
    }
    return plan;
  }

  /** Carry out a plan from planSlide(). The space left behind has the same coyote time as an erasure. */
  slide(plan, dir) {
    const { w, cells } = this;
    for (const { y, s, e } of plan.rows) {
      for (let x = e; x !== s; x -= dir) {
        cells[y * w + x] = cells[y * w + x - dir];
        this.dir[y * w + x] = this.dir[y * w + x - dir];
      }
      cells[y * w + s] = HOLD;
      this.holds.push({ i: y * w + s, t: COYOTE_TIME });
    }
  }

  // ---- drawing --------------------------------------------------------------------

  /**
   * The character and colour for a cell. Rock is drawn as an outline: plain
   * strokes where it meets open space, faint dots inside.
   */
  glyph(x, y) {
    const { w, h, cells } = this;
    const v = cells[y * w + x];
    if (v === EMPTY || v === HOLD) return null;
    if (v === FOO) return [CH.o, COLOR.INK];
    if (v === SOURCE) return [CH.V, COLOR.INK];
    if (v === SINK) return [CH.U, COLOR.INK];
    if (v === STONE) return [CH.at, COLOR.INK];
    if (v === BEDROCK) return [CH.eq, COLOR.DIM];
    const open = (xx, yy) => {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) return false;
      const c = cells[yy * w + xx];
      return c === EMPTY || c === FOO || c === HOLD;
    };
    const a = open(x, y - 1), b = open(x, y + 1), l = open(x - 1, y), r = open(x + 1, y);
    if (!a && !b && !l && !r) return [CH.dot, COLOR.FAINT];
    let ch = CH.plus;
    if (!l && !r) ch = CH.dash;
    else if (!a && !b) ch = CH.bar;
    else if (l !== r && a !== b) ch = (a && l) || (b && r) ? CH.slash : CH.back;
    return [ch, COLOR.SOFT];
  }

  save() {
    let s = '';
    for (let i = 0; i < this.cells.length; i++) s += this.cells[i] === HOLD ? EMPTY : this.cells[i];
    return { cells: s, rates: this.rates() };
  }
}

// The cave above the page: a grid of characters in which orbs of foo fall,
// roll and pool, one cell per tick at most. No drawing and no browser APIs in
// here, so it can be run and tested alone.
//
// Orbs carry momentum. Rolling down a slope speeds one up; on the flat it rolls
// on, slowing; going fast it can climb a few cells up a slope, and off the top
// of one it is thrown up into the air and flies in an arc. Slow orbs on the
// ground pool and spread like a liquid, as they always did. (The numbers are
// under MOTION.)
//
// The cave is three screens wide and scrolls both ways (CaveScreen.js). Foo
// leaves through the hole in its floor (into the jar on the page below), or is
// lost: down a bottomless pit, or off either side. From left to right:
//   the start    a trickle that reaches the hole by itself, and two basins
//                that overflow into a pit: dig a channel from each to the
//                trickle's shaft for more (the near one is ten characters off)
//   the gap      a spring stopped up over a cavern; dig it out and its foo runs
//                along the floor and down a pit, with the hp cup on the far
//                side. Type dirt in across the pit for a bridge
//   the slope    a spring high up, a long slope down, a short floor, and a pit
//                too wide to bridge cheaply, with the magic cup beyond: put a
//                ramp at the end of the floor and the foo jumps it
//   the bowl     a spring stopped up in rock above a pit, with the recharge
//                cup on a ledge the far side, lower down. Flowed straight out,
//                it drops in. Dig the way out as a slope down and a lip up,
//                and it rolls down and up and across
//   the chambers sealed in bedrock until an upgrade opens them (abilities.js)
// LAYOUT has the numbers, and solve() the answers (for the ?at= cheats, and tests).
//
// Sealed chambers (abilities.js) hold sources of bar, which falls as foo does
// but remembers which source it came from. Bar that reaches the hole or a cup
// counts there as foo, and keeps that source's ability going.
import { COLS, COLOR } from '../config.js';
import { STATS } from './stats.js';
import { ABILITIES } from './abilities.js';

// ROCK is the soft stuff the cave is made of (dirt: cheap to erase, and what
// typing puts down). STONE is hard: erasing it costs a great deal, so it is
// slid out of the way instead (see slide()).
export const EMPTY = 0, ROCK = 1, BEDROCK = 2, FOO = 3, HOLD = 4, SOURCE = 5, SINK = 6, STONE = 7, BAR = 8;
const FLOWS = (v) => v === FOO || v === BAR; // (what falls and pools)
export const CAVE_W = COLS * 3;
export const CAVE_H = 64;
export const HOLE_X = 24; // the middle column of the hole in the floor: the jar stands under it
export const HOLE_R = 3; // and how far it reaches each side: seven wide, wider than the shaft above, so it never backs up
export const TICK = 1 / 22; // seconds per step: foo falls at most 22 rows a second
/** An erased cell stays blank but solid this long before the cave reacts ("coyote time", as in the 3D game). */
export const COYOTE_TIME = 0.5;
/** A cup's rate is its intake smoothed over about this many seconds. */
const RATE_TIME = 8;

/** How orbs move. Speeds are in cells a tick; no orb goes more than one cell a tick either way. */
export const MOTION = {
  G: 0.14, // falling: added to the speed down each tick in the air
  SLOPE: 0.14, // added to the speed along for each step down a slope
  FRICTION: 0.975, // of its speed an orb on the ground keeps each tick
  POOL: 0.12, // slower than this on the ground, it pools like a liquid
  CLIMB: 0.3, // as fast as this to step up a cell...
  CLIMB_COST: 0.05, // ...losing this much speed each time
  LAUNCH: 1.5, // off the top of a slope: thrown up at this times its speed along
  BOUNCE: 0.25, // into a wall: back off it at this times its speed
  PASS: 0.85, // into a slower orb: of its speed, this much goes on into that one
};

/** Where the parts of the cave are (see the top of this file). */
export const LAYOUT = {
  shaft: { x0: HOLE_X - 1, x1: HOLE_X + 1, y0: 9, y1: 55 },
  near: { x0: 36, x1: 48, y0: 36, y1: 44, dig: [26, 43, 35, 43] },
  far: { x0: 70, x1: 92, y0: 8, y1: 18, dig: [55, 17, 69, 17] },
  gap: { room: [62, 128, 30, 49], floor: 50, pit: [88, 97], pocket: [64, 68, 24, 26], spring: [66, 23], cup: 112 },
  slope: { x0: 133, ledge: [134, 140, 10], foot: 172, floor: 42, pit: [176, 186], far: 212, cup: 200, spring: [137, 3] },
  bowl: { rock: [216, 250], pocket: [226, 230, 18, 20], spring: [228, 17], pit: [251, 258], ledge: [259, 271, 28], cup: 265 },
  pits: [], // [x0, x1]: open to the bottom of the cave (filled in by build())
};

const CH = { o: 111, dot: 46, dash: 45, bar: 124, slash: 47, back: 92, plus: 43, eq: 61, V: 86, U: 85, at: 64, star: 42 };

export class Cave {
  /** unlocked: the ids of the abilities whose chambers are open (abilities.js) */
  constructor(saved = null, unlocked = []) {
    this.unlocked = new Set(unlocked);
    this.w = CAVE_W;
    this.h = CAVE_H;
    this.cells = new Uint8Array(this.w * this.h);
    this.dir = new Int8Array(this.w * this.h); // which way each orb is drifting
    this.stamp = new Uint32Array(this.w * this.h); // tick an orb last moved in, so none moves twice
    this.abilities = ABILITIES.map((a) => ({ id: a.id, rate: 0, n: 0 })); // how fast each one's bar is reaching a sink
    this.tickN = 0;
    this.acc = 0;
    this.out = 0; // orbs that have fallen through the hole and not yet been collected (see take())
    this.lost = 0; // orbs gone down a pit or a drain
    this.holds = []; // erased cells in their coyote time: { i, t }
    this.sources = [];
    this.sinks = []; // the stat cups: { id, label, x, y (where the label goes), rate (orbs / s), n }
    this.sinkAt = new Int8Array(this.w * this.h).fill(-1);
    this.pits = null; // the cave's own: which columns of the bottom row are pits (anything else open there is the hole)
    this.build();
    // (sized after build(), which may have changed the size: see editor/board.js)
    const n = this.w * this.h;
    this.from = new Uint8Array(n); // for bar: 1 + the index in ABILITIES of the source it came from
    this.vx = new Float32Array(n); // each orb's speed, along and down (cells a tick)...
    this.vy = new Float32Array(n);
    this.ax = new Float32Array(n); // ...how far it has got towards its next cell...
    this.ay = new Float32Array(n);
    this.lift = new Uint8Array(n); // ...and whether its last move was a step up a slope
    if (saved && typeof saved.cells === 'string' && saved.cells.length === this.cells.length) {
      const from = typeof saved.from === 'string' && saved.from.length === this.cells.length ? saved.from : null;
      for (let i = 0; i < this.cells.length; i++) {
        const v = saved.cells.charCodeAt(i) - 48, built = this.cells[i];
        // sources and bedrock are where build() put them, whatever the save says
        if (built === SOURCE || built === BEDROCK || built === SINK) continue;
        // (and a chamber opened since the save was made is as build() made it)
        if (v === BEDROCK) continue;
        const k = from ? from.charCodeAt(i) - 48 : 0;
        this.cells[i] = v === ROCK || v === FOO || v === STONE || (v === BAR && k > 0) ? v : EMPTY;
        if (this.cells[i] === BAR) this.from[i] = k;
      }
      for (const sink of [...this.sinks, ...this.abilities]) {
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
    const L = LAYOUT;
    const set = (x0, y0, x1, y1, v) => {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[y * w + x] = v;
    };
    const source = (x, y, every) => {
      cells[y * w + x] = SOURCE;
      this.sources.push({ i: (y + 1) * w + x, every, t: every });
    };
    const pit = (x0, x1, y0) => { set(x0, y0, x1, h - 1, EMPTY); this.pits.fill(1, x0, x1 + 1); L.pits.push([x0, x1]); };
    const cup = (k, x0, x1, y) => {
      for (let x = x0; x <= x1; x++) { cells[y * w + x] = SINK; this.sinkAt[y * w + x] = k; }
      this.sinks.push({ id: STATS[k].id, label: STATS[k].label, x: (x0 + x1) >> 1, y: y + 1, rate: 0, n: 0 });
    };
    this.pits = new Uint8Array(w);
    L.pits.length = 0;
    set(0, 0, w - 1, h - 1, ROCK);
    set(0, 0, w - 1, 0, BEDROCK);
    set(0, h - 1, w - 1, h - 1, BEDROCK);
    set(0, 0, 0, h - 1, BEDROCK);
    set(w - 1, 0, w - 1, h - 1, BEDROCK);

    // ---- the start: the trickle, a source over a long shaft, a small chamber, and the hole
    const S = L.shaft;
    set(S.x0, S.y0, S.x1, S.y1, EMPTY);
    set(HOLE_X - 5, S.y1 + 1, HOLE_X + 5, h - 2, EMPTY);
    set(HOLE_X - HOLE_R, h - 1, HOLE_X + HOLE_R, h - 1, EMPTY);
    source(HOLE_X, S.y0 - 1, 1);
    // the near basin, ten characters of rock from the shaft, overflowing over its right lip into a pit
    const N = L.near;
    set(N.x0, N.y0, N.x1, N.y1, EMPTY);
    set(N.x0, N.y0 + 3, N.x1, N.y1, FOO);
    source((N.x0 + N.x1) >> 1, N.y0 - 1, 1 / 3);
    set(N.x1 + 1, N.y0, N.x1 + 3, N.y0 + 1, EMPTY);
    pit(N.x1 + 4, N.x1 + 5, N.y0);
    // the far basin, higher up, overflowing down a shaft into the cavern's pit...
    const F = L.far;
    set(F.x0, F.y0, F.x1, F.y1, EMPTY);
    set(F.x0, F.y0 + 4, F.x1, F.y1, FOO);
    source((F.x0 + F.x1) >> 1, F.y0 - 1, 1 / 8);
    set(F.x1 + 1, F.y0, F.x1 + 2, L.gap.room[2] - 1, EMPTY);
    // ...and a dry tunnel climbing from the shaft that stops fifteen characters short of it
    for (let x = S.x1 + 1; x <= F.dig[0] - 1; x++) {
      const y = 26 - Math.floor((x - S.x1 - 1) / 3);
      set(x, y - 1, x, y, EMPTY);
    }

    // ---- the gap: a cavern, a pit in its floor, a spring stopped up over it, the hp cup on the far side
    const G = L.gap, [rx0, rx1, ry0, ry1] = G.room;
    set(rx0, ry0, rx1, ry1, EMPTY);
    pit(G.pit[0], G.pit[1], G.floor);
    set(G.pocket[0], G.pocket[2], G.pocket[1], G.pocket[3], FOO);
    source(G.spring[0], G.spring[1], 1);
    cup(0, G.cup - 2, G.cup + 2, G.floor);

    // ---- the slope: a spring over a ledge, a long slope down to a short floor, a wide pit, the magic cup beyond
    const P = L.slope, [lx0, lx1, ly] = P.ledge;
    const ground = (x) => (x <= lx1 ? ly : x < P.foot ? ly + (x - lx1) : P.floor); // (the top of the dirt)
    for (let x = lx0; x <= P.far; x++) set(x, 3, x, ground(x) - 1, EMPTY);
    pit(P.pit[0], P.pit[1], 3);
    source(P.spring[0], P.spring[1] - 1, 1 / 2);
    cells[P.spring[1] * w + P.spring[0]] = EMPTY;
    cup(1, P.cup - 2, P.cup + 2, P.floor);

    // ---- the bowl: a spring stopped up in rock, a pit, and the recharge cup on a ledge beyond, lower down
    const B = L.bowl, [bx0, bx1, by] = B.ledge;
    set(B.pocket[0], B.pocket[2], B.pocket[1], B.pocket[3], FOO);
    source(B.spring[0], B.spring[1], 1 / 2);
    set(B.pit[0], 20, bx1, by - 1, EMPTY); // (open air over the pit and the ledge)
    pit(B.pit[0], B.pit[1], by);
    cup(2, B.cup - 2, B.cup + 2, by);

    // the sealed chambers, and in the open ones a source of bar; and the pits in their way
    for (const a of ABILITIES) if (a.pit) pit(...a.pit);
    ABILITIES.forEach((a, k) => this._chamber(a, k, this.unlocked.has(a.id)));

    // boulders scattered through the dirt (the same ones every time), kept
    // clear of open space and of the digs each puzzle is meant to take
    const keep = [[S.x1 + 1, N.dig[1] - 3, N.x0, N.dig[1] + 3], [F.dig[0] - 2, F.dig[1] - 3, F.x0, F.dig[1] + 3], [G.spring[0] - 3, G.pocket[3], G.spring[0] + 3, ry0],
      [B.pocket[1], B.pocket[2] - 2, B.pit[0], by + 3], ...ABILITIES.flatMap((a) => [a.dig, ...(a.digs ?? []), ...(a.bridge ? [a.bridge] : [])].map((d) => [d[0] - 2, d[1] - 3, d[2] + 2, d[3] + 3]))];
    let seed = 12345;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const clear = (x0, y0, x1, y1) => {
      for (let y = y0 - 1; y <= y1 + 1; y++) for (let x = x0 - 1; x <= x1 + 1; x++) if (cells[y * w + x] !== ROCK) return false;
      return !keep.some(([a, b, c, d]) => x1 >= a && x0 <= c && y1 >= b && y0 <= d);
    };
    for (let n = 0; n < 150; n++) {
      const bw = 2 + rnd(5), bh = 1 + rnd(2);
      const x0 = 2 + rnd(w - 4 - bw), y0 = 2 + rnd(h - 4 - bh);
      if (clear(x0, y0, x0 + bw - 1, y0 + bh - 1)) set(x0, y0, x0 + bw - 1, y0 + bh - 1, STONE);
    }
  }

  /**
   * The answer to a part of the cave, carried out on it (no foo paid): for the
   * ?at= cheats (page/Home.js) and for testing. 'basins', 'gap', 'slope', 'bowl',
   * or an ability's id.
   */
  solve(part) {
    const L = LAYOUT;
    const ab = ABILITIES.find((a) => a.id === part);
    if (ab) {
      for (const d of [ab.dig, ...(ab.digs ?? [])]) this.erase(...d);
      if (ab.bridge) this.place(...ab.bridge);
      return;
    }
    if (part === 'basins') { this.erase(...L.near.dig); this.erase(...L.far.dig); }
    if (part === 'gap') {
      const G = L.gap;
      this.erase(G.spring[0], G.pocket[3] + 1, G.spring[0], G.room[2] - 1);
      this.place(G.pit[0], G.floor, G.pit[1], G.floor); // a bridge
    }
    if (part === 'slope') {
      // a ramp at the end of the floor, three cells high: / with dirt under it
      const P = L.slope, e = P.pit[0] - 1;
      for (let k = 0; k < 3; k++) this.place(e - 2 + k, P.floor - 1 - k, e, P.floor - 1 - k);
    }
    if (part === 'bowl') {
      // out of the pocket along, then a slope down and straight up again (a V: nothing for the foo to
      // pool in), the lip of it at the edge of the pit. f(x) is the top of the dirt the channel runs
      // on, and two cells over it are dug out
      const B = L.bowl, [, px1, , py1] = B.pocket, e = B.pit[0] - 1, f0 = py1 + 1;
      const down = 9, up = 4, x1 = e - up; // (the bottom of the V)
      const f = (x) => (x <= x1 - down ? f0 : x <= x1 ? f0 + (x - (x1 - down)) : f0 + down - (x - x1));
      for (let x = px1 + 1; x <= e; x++) this.erase(x, f(x) - 2, x, f(x) - 1);
    }

  }

  /** Seal an ability's chamber in bedrock, or open it: dirt, a pocket, and its source of bar over the pocket. */
  _chamber(a, k, open) {
    const { w, cells } = this;
    const { chamber: c, pocket: p, source: s } = a;
    for (let y = c.y0; y <= c.y1; y++) for (let x = c.x0; x <= c.x1; x++) cells[y * w + x] = open ? ROCK : BEDROCK;
    if (!open) return;
    for (let y = p.y0; y <= p.y1; y++) for (let x = p.x0; x <= p.x1; x++) cells[y * w + x] = EMPTY;
    cells[s.y * w + s.x] = SOURCE;
    this.sources.push({ i: (s.y + 1) * w + s.x, every: s.every, t: s.every, bar: k + 1 });
  }

  /** An upgrade has been won: open its chamber. Returns whether it was shut. */
  unlock(id) {
    const k = ABILITIES.findIndex((a) => a.id === id);
    if (k < 0 || this.unlocked.has(id)) return false;
    this.unlocked.add(id);
    this._chamber(ABILITIES[k], k, true);
    return true;
  }

  /** Orbs of bar a second from this ability's source reaching a sink: while it is above 0, the ability is the wizard's. */
  abilityRate(id) {
    return this.abilities.find((a) => a.id === id)?.rate ?? 0;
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
      if (cells[s.i] === EMPTY) {
        cells[s.i] = s.bar ? BAR : FOO;
        this.from[s.i] = s.bar ?? 0;
        dir[s.i] = 0;
        this.vx[s.i] = this.vy[s.i] = this.ax[s.i] = this.ay[s.i] = this.lift[s.i] = 0;
        s.t += s.every;
      } else s.t = 0; // backed up: try again next tick
    }

    for (const sink of [...this.sinks, ...this.abilities]) {
      sink.rate += (sink.n / TICK - sink.rate) * (TICK / RATE_TIME);
      if (sink.rate < 0.005) sink.rate = 0;
      sink.n = 0;
    }

    // bottom row first, so a column of orbs falls together; alternate the
    // sweep so nothing drifts to one side
    const ltr = n & 1, from = this.from, abilities = this.abilities;
    const arrive = (i) => { if (cells[i] === BAR) abilities[from[i] - 1].n++; }; // (bar into a sink: its ability goes on)
    for (let y = h - 1; y >= 0; y--) {
      for (let k = 0; k < w; k++) {
        const x = ltr ? k : w - 1 - k;
        const i = y * w + x;
        const v = cells[i];
        if (!FLOWS(v) || stamp[i] === n) continue;
        if (y === h - 1) {
          // out of the bottom: through the hole, into the jar (bar is as good as foo there), or down a pit
          if (this.pits?.[x]) this.lost++;
          else { arrive(i); this.out++; }
          cells[i] = EMPTY;
          continue;
        }
        if (x === 0 || x === w - 1) { cells[i] = EMPTY; this.lost++; continue; }
        if (cells[i + w] === SINK) { arrive(i); cells[i] = EMPTY; this.sinks[this.sinkAt[i + w]].n++; continue; }
        const j = this._move(i);
        if (j < 0) continue;
        cells[j] = v;
        cells[i] = EMPTY;
        from[j] = from[i];
        this.dir[j] = this.dir[i];
        this.vx[j] = this.vx[i]; this.vy[j] = this.vy[i];
        this.ax[j] = this.ax[i]; this.ay[j] = this.ay[i];
        this.lift[j] = this.lift[i];
        stamp[j] = n;
      }
    }
  }

  /** An orb going at vx runs into a slower one at j: most of its speed goes into that one, as in a row of marbles. Returns what it keeps. */
  _shove(j, vx) {
    if (Math.abs(this.vx[j]) >= Math.abs(vx)) return vx * 0.5;
    this.vx[j] = vx * MOTION.PASS;
    this.ax[j] = 0;
    return vx * (1 - MOTION.PASS);
  }

  /**
   * Where the orb at i goes this tick (-1: it stays), its speed and the rest
   * worked out on the way and left at i for the caller to carry with it.
   */
  _move(i) {
    const { w, cells, dir } = this;
    const M = MOTION;
    const free = (j) => cells[j] === EMPTY;
    let vx = this.vx[i], vy = this.vy[i], ax = this.ax[i], ay = this.ay[i], lift = 0, to = -1;
    let d = Math.sign(vx) || dir[i] || (Math.random() < 0.5 ? -1 : 1);
    const clampV = (u) => Math.max(-1, Math.min(1, u));
    if (!free(i + w) && vy >= 0) {
      // ---- on the ground (or on other orbs; rising, it is in the air whatever is under it)
      vy = 0; ay = 0;
      const fast = Math.abs(vx) >= M.POOL;
      if (this.lift[i] && fast && free(i + d)) { to = i + d; vy = -Math.abs(vx) * M.LAUNCH; ay = 0; } // over the lip of a slope it climbed: thrown up
      else if (free(i + d) && free(i + w + d)) { to = i + w + d; vx = clampV(vx + M.SLOPE * d); } // down a slope, speeding up
      else if (!fast && free(i - d) && free(i + w - d)) { d = -d; to = i + w + d; vx = clampV(vx + M.SLOPE * d); }
      else if (fast) {
        vx *= M.FRICTION;
        ax += vx;
        if (Math.abs(ax) >= 1) {
          d = Math.sign(ax);
          ax -= d;
          const ahead = cells[i + d];
          if (ahead === EMPTY) to = i + d;
          else if (FLOWS(ahead)) { vx = this._shove(i + d, vx); ax = 0; } // (another orb in the way: it is shoved on)
          else if (Math.abs(vx) >= M.CLIMB && free(i - w + d) && free(i - w)) { to = i - w + d; vx -= M.CLIMB_COST * d; lift = 1; } // up a step
          else { vx = -vx * M.BOUNCE; ax = 0; } // into a wall
        }
      } else {
        // slow: it spreads like a liquid
        vx = 0; ax = 0;
        if (free(i + d)) to = i + d;
        else if (free(i - d)) { d = -d; to = i + d; }
      }
    } else {
      // ---- in the air: falling, and carried along by its speed
      vy = Math.min(vy + M.G, 1);
      ax += vx;
      ay += vy;
      const sx = Math.abs(ax) >= 1 ? Math.sign(ax) : 0, sy = ay >= 1 ? 1 : ay <= -1 ? -1 : 0;
      if (sx || sy) {
        if (free(i + sy * w + sx)) { to = i + sy * w + sx; ax -= sx; ay -= sy; }
        else if (sy && free(i + sy * w)) { to = i + sy * w; ay -= sy; vx = FLOWS(cells[i + sx]) ? vx : -vx * M.BOUNCE; ax = 0; }
        else if (sx && free(i + sx)) { to = i + sx; ax -= sx; vy = 0; ay = 0; }
        else {
          if (sy) { vy = 0; ay = 0; }
          if (sx) { vx = FLOWS(cells[i + sx]) ? this._shove(i + sx, vx) : -vx * M.BOUNCE; ax = 0; }
        }
      }
      if (sx) d = sx;
    }
    dir[i] = d;
    this.vx[i] = vx; this.vy[i] = vy; this.ax[i] = ax; this.ay[i] = ay; this.lift[i] = lift;
    return to;
  }

  // ---- editing ------------------------------------------------------------------

  /** What a rectangle of the cave holds: { rock, stone, foo, fixed } counts. */
  survey(x0, y0, x1, y1) {
    const out = { rock: 0, stone: 0, foo: 0, fixed: 0, empty: 0 };
    for (let y = Math.max(0, y0); y <= Math.min(this.h - 1, y1); y++) {
      for (let x = Math.max(0, x0); x <= Math.min(this.w - 1, x1); x++) {
        const v = this.at(x, y);
        if (v === ROCK) out.rock++;
        else if (v === STONE) out.stone++;
        else if (FLOWS(v)) out.foo++;
        else if (v === BEDROCK || v === SOURCE || v === SINK) out.fixed++;
        else if (v === EMPTY) out.empty++;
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
        if (this.cells[i] !== ROCK && !FLOWS(this.cells[i]) && this.cells[i] !== STONE) continue;
        this.cells[i] = HOLD;
        this.holds.push({ i, t: COYOTE_TIME });
      }
    }
  }

  /** Put dirt down in the open cells of a rectangle (what typing in the cave does), over any foo or bar falling through. Returns how many. */
  place(x0, y0, x1, y1) {
    let n = 0;
    for (let y = Math.max(1, y0); y <= Math.min(this.h - 2, y1); y++) {
      for (let x = Math.max(1, x0); x <= Math.min(this.w - 2, x1); x++) {
        const i = y * this.w + x;
        if (this.cells[i] !== EMPTY && !FLOWS(this.cells[i])) continue;
        this.cells[i] = ROCK;
        n++;
      }
    }
    return n;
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
    const movable = (v) => v === ROCK || v === STONE || FLOWS(v);
    const plan = { rows: [], solid: 0, blocked: false };
    [x0, x1] = [Math.max(0, x0), Math.min(w - 1, x1)];
    for (let y = Math.max(0, y0); y <= Math.min(h - 1, y1); y++) {
      // the first thing in the selection, coming from the side the space goes in
      let s = dir > 0 ? x0 : x1;
      while (s >= x0 && s <= x1 && !movable(cells[y * w + s])) s += dir;
      if (s < x0 || s > x1) continue; // nothing on this line to move
      let e = s, solid = 0;
      while (e >= 0 && e < w && movable(cells[y * w + e])) {
        if (!FLOWS(cells[y * w + e])) solid++;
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
        this.from[y * w + x] = this.from[y * w + x - dir];
        this.vx[y * w + x] = this.vy[y * w + x] = this.ax[y * w + x] = this.ay[y * w + x] = 0; // (pushed along: it starts again from rest)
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
    if (v === BAR) return [CH.star, COLOR.BAR];
    if (v === SOURCE) return [CH.V, COLOR.INK];
    if (v === SINK) return [CH.U, COLOR.INK];
    if (v === STONE) return [CH.at, COLOR.INK];
    if (v === BEDROCK) return [CH.eq, COLOR.DIM];
    const open = (xx, yy) => {
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) return false;
      const c = cells[yy * w + xx];
      return c === EMPTY || FLOWS(c) || c === HOLD;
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
    let s = '', f = '';
    for (let i = 0; i < this.cells.length; i++) {
      s += this.cells[i] === HOLD ? EMPTY : this.cells[i];
      f += String.fromCharCode(48 + (this.cells[i] === BAR ? this.from[i] : 0));
    }
    const rates = this.rates();
    for (const a of this.abilities) rates[a.id] = a.rate;
    return { cells: s, from: f, rates };
  }
}

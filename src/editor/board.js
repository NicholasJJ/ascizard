// Sketching the 2D board: the cave the foo falls through (page/cave.js).
//
// Painted in the cave's own characters and drawn by its own rules, so what you
// see is what the game would show. Play runs the game's real simulation on the
// board, and you can dig in it while it runs; Reset puts the board back.
import { NOTES, AREAS, INK, RED, SOFT, DIM, BLUE, MONO } from './Sketch.js';
import { h, toast } from './ui.js';
import { tidy } from './format.js';
import { Cave, EMPTY, ROCK, BEDROCK, FOO, HOLD, SOURCE, SINK, STONE, CAVE_W, CAVE_H, HOLE_X, HOLE_R, TICK } from '../page/cave.js';
import { STATS } from '../page/stats.js';
import { PALETTE } from '../config.js';

const KINDS = {
  ' ': { name: 'open', about: 'foo falls through it' },
  '.': { name: 'dirt', about: 'cheap to erase' },
  '@': { name: 'stone', about: 'dear to erase: meant to be slid aside with Tab' },
  o: { name: 'foo', about: 'lying there from the start' },
  '=': { name: 'bedrock', about: 'cannot be touched' },
};
const CODE = { ' ': EMPTY, '.': ROCK, '@': STONE, o: FOO, '=': BEDROCK };
const CHAR = { [EMPTY]: ' ', [HOLD]: ' ', [ROCK]: '.', [STONE]: '@', [FOO]: 'o', [BEDROCK]: '=', [SOURCE]: '.', [SINK]: '.' };
const FILL = { ' ': '#f4f1e8', '.': '#ddd5c0', '@': '#c4c0b4', o: '#d8e6f2', '=': '#8d887a' };
const CUP_W = 5;
const SMOOTH = 4; // seconds the foo-a-second counts are averaged over

/** The cave's simulation, on a board of our own instead of the one it would dig for itself. */
class BoardCave extends Cave {
  build() {
    const { doc, stats } = BoardCave.next; // (the constructor calls this before there is anywhere else to leave it)
    this.w = doc.cells[0].length;
    this.h = doc.cells.length;
    const n = this.w * this.h;
    this.cells = new Uint8Array(n);
    this.dir = new Int8Array(n);
    this.stamp = new Uint32Array(n);
    this.sinkAt = new Int8Array(n).fill(-1);
    doc.cells.forEach((row, y) => row.forEach((ch, x) => { this.cells[y * this.w + x] = CODE[ch] ?? EMPTY; }));
    for (const s of doc.lists.sources) {
      const x = Math.floor(s.x), y = Math.floor(s.y);
      if (!this._inside(x, y)) continue;
      this.cells[y * this.w + x] = SOURCE;
      const every = 1 / Math.max(0.01, s.rate);
      this.sources.push({ i: (y + 1) * this.w + x, every, t: every });
    }
    for (const c of doc.lists.cups) {
      const k = this.sinks.length;
      const x = Math.floor(c.x), y = Math.floor(c.y), half = (c.width - 1) >> 1;
      for (let i = x - half; i < x - half + c.width; i++) {
        if (!this._inside(i, y)) continue;
        this.cells[y * this.w + i] = SINK;
        this.sinkAt[y * this.w + i] = k;
      }
      this.sinks.push({ id: c.stat, label: stats[c.stat]?.label ?? c.stat, x, y: y + 1, rate: 0, n: 0 });
    }
  }

  _inside(x, y) { return x >= 0 && y >= 0 && x < this.w && y < this.h - 1; }
}

const statOf = Object.fromEntries(STATS.map((s) => [s.id, s]));
function simulate(doc) {
  BoardCave.next = { doc, stats: statOf };
  // handing it a "save" of its own starting state stops it running on by itself before anyone has looked
  let cells = '';
  for (const row of doc.cells) for (const ch of row) cells += CODE[ch] ?? EMPTY;
  return new BoardCave({ cells });
}

/** The board as it stands, as something Cave's drawing rules can read. */
function still(doc) {
  const { w, h: hh, cells, sinkAt } = simulate(doc);
  return { w, h: hh, cells, sinkAt };
}

export const board = {
  id: 'board', dir: 'boards', one: 'board', aspect: 2, empty: ' ', frame: 1, firstKind: ' ',
  lists: {
    sources: {
      type: 'point', one: 'source', tool: 'source', key: 's', whole: true, radius: 0.6,
      help: 'click to put a source in the dirt: foo drips from the cell under it',
      make: () => ({ rate: 1, note: '' }),
      fields: () => [{ key: 'rate', label: 'foo a second', type: 'number', step: 0.25, first: true }, { key: 'note', label: 'note', type: 'area' }],
      title: (it) => `${it.rate} a second${it.note ? `: ${it.note}` : ''}`,
      draw: (ctx, s, it, on) => mark(ctx, s, it, on, `${it.rate}/s`, 0.5, -1.1),
    },
    cups: {
      type: 'point', one: 'cup', tool: 'cup', key: 'c', whole: true, radius: 1.5, kinds: STATS.map((s) => ({ id: s.id })),
      help: 'click to put down a cup: it swallows the foo that falls on it, and its stat follows how fast it is fed',
      make: (stat) => ({ stat, width: CUP_W, note: '' }),
      fields: () => [{ key: 'stat', label: 'feeds', type: 'select', options: STATS.map((s) => [s.id, s.label]) }, { key: 'width', label: 'width', type: 'number', step: 1 }, { key: 'note', label: 'note', type: 'area', first: true }],
      title: (it) => `${statOf[it.stat]?.label ?? it.stat}${it.note ? `: ${it.note}` : ''}`,
      draw: (ctx, s, it, on) => mark(ctx, s, it, on, statOf[it.stat]?.label ?? it.stat, (it.width ?? 1) / 2, 1.1),
    },
    areas: AREAS,
    notes: NOTES,
  },

  blank() {
    const cells = Array.from({ length: CAVE_H }, (_, y) => Array.from({ length: CAVE_W }, (_, x) => this.filler(x, y, CAVE_W, CAVE_H)));
    for (let x = HOLE_X - HOLE_R; x <= HOLE_X + HOLE_R; x++) cells[CAVE_H - 1][x] = ' ';
    return { name: '', about: '', kinds: structuredClone(KINDS), cells, lists: { sources: [], cups: [], areas: [], notes: [] } };
  },
  seeds: [['open the current cave', () => {
    const cave = new Cave();
    cave.build(); // as it is dug, before any foo has run
    const doc = board.blank();
    doc.name = 'the cave, copied';
    doc.about = 'A copy of the cave as the game has it.';
    doc.cells = Array.from({ length: cave.h }, (_, y) => Array.from({ length: cave.w }, (_, x) => CHAR[cave.at(x, y)]));
    const n = cave.sources.length / 2; // (build() has now run twice over)
    doc.lists.sources = cave.sources.slice(0, n).map((s) => ({ x: (s.i % cave.w) + 0.5, y: Math.floor(s.i / cave.w) - 0.5, rate: tidy(1 / s.every), note: '' }));
    doc.lists.cups = cave.sinks.slice(0, cave.sinks.length / 2).map((s) => ({ stat: s.id, width: CUP_W, x: s.x + 0.5, y: s.y - 0.5, note: '' }));
    return doc;
  }]],

  fromFile(json) {
    const width = Math.max(3, ...json.rows.map((r) => r.length));
    return {
      name: json.name ?? '', about: json.about ?? '', kinds: structuredClone(KINDS),
      cells: json.rows.map((r) => [...r.padEnd(width, ' ')].map((ch) => (KINDS[ch] ? ch : ' '))),
      lists: {
        sources: (json.sources ?? []).map(({ x, y, ...s }) => ({ note: '', ...s, x: x + 0.5, y: y + 0.5 })),
        cups: (json.cups ?? []).map(({ x, y, ...c }) => ({ note: '', ...c, x: x + 0.5, y: y + 0.5 })),
        areas: structuredClone(json.areas ?? []),
        notes: structuredClone(json.notes ?? []),
      },
    };
  },
  toFile(doc) {
    const { lists } = doc;
    const cell = (it) => ({ x: Math.floor(it.x), y: Math.floor(it.y) });
    return {
      name: doc.name, about: doc.about ?? '',
      legend: Object.fromEntries(Object.entries(KINDS).map(([ch, k]) => [ch, k.name])),
      rows: doc.cells.map((r) => r.join('')),
      sources: lists.sources.map((s) => ({ ...cell(s), rate: s.rate ?? 1, note: s.note || undefined })),
      cups: lists.cups.map((c) => ({ stat: c.stat, ...cell(c), width: c.width ?? CUP_W, note: c.note || undefined })),
      areas: lists.areas.map(({ name, note, x0, y0, x1, y1 }) => ({ name, note: note || undefined, x0, y0, x1, y1 })),
      notes: lists.notes.map(({ text, x, y }) => ({ text, x: tidy(x), y: tidy(y) })),
    };
  },
  /** New lines of cells are dirt, inside the bedrock that frames the board. */
  filler: (x, y, w, hh) => (x === 0 || y === 0 || x === w - 1 || y === hh - 1 ? '=' : '.'),
  sizeNote: () => ' characters',

  swatch: (k) => ({ fill: FILL[Object.keys(KINDS).find((ch) => KINDS[ch].name === k.name)] ?? '#f4f1e8', ink: INK }),
  where(doc, p, k) {
    const x = Math.floor(p.x), y = Math.floor(p.y);
    const edge = k?.name === 'open' ? (y === doc.cells.length - 1 ? '   a hole: foo that gets here is caught' : x === 0 || x === doc.cells[0].length - 1 ? '   a drain: foo that gets here is lost' : '') : '';
    return `column ${x}, row ${y}   ${k?.name ?? ''}${edge}${Math.abs(x - HOLE_X) <= HOLE_R ? '   (the jar stands under this column)' : ''}`;
  },

  /** The board has been edited (or an edit undone): whatever was running on the old one is over. */
  changed() { this.stop(); },

  // ---- playing it --------------------------------------------------------------------

  sim: null, // the simulation, from the first Play until Reset
  playing: false,
  speed: 1,
  get busy() { return !!this.sim; }, // the board can't be painted while the simulation has it

  play(s) {
    if (!this.sim) {
      this.sim = simulate(s.doc);
      this.time = 0;
      this.acc = 0;
      this.count = { hole: 0, lost: 0 };
      this.rate = { hole: 0, lost: 0 };
      this.dig = null;
    }
    this.playing = !this.playing;
    s.panels();
  },
  stop() { this.sim = null; this.playing = false; this.dig = null; this.picture = null; },

  tick(dt) {
    if (!this.playing) return false;
    const { sim, count, rate } = this;
    for (this.acc = Math.min(this.acc + dt * this.speed, 0.5); this.acc >= TICK; this.acc -= TICK) {
      const lost = sim.lost;
      sim.step();
      this.time += TICK;
      const got = { hole: sim.take(), lost: sim.lost - lost };
      for (const k of ['hole', 'lost']) { count[k] += got[k]; rate[k] += (got[k] / TICK - rate[k]) * (TICK / SMOOTH); }
    }
    if ((this.readT = (this.readT ?? 0) - dt) <= 0) { this.readT = 0.25; this._read(); }
    return true;
  },

  _read() {
    if (!this.counts || !this.sim) return;
    const { sim, count, rate } = this;
    this.counts.textContent = [
      `after ${this.time.toFixed(0)} s:`,
      `  jar    ${rate.hole.toFixed(2)} a second  (${count.hole})`,
      ...sim.sinks.map((k) => `  ${k.label}  ${k.rate.toFixed(2)} a second`),
      `  lost   ${rate.lost.toFixed(2)} a second  (${count.lost})`,
    ].join('\n');
  },

  panel(s) {
    this.counts = h('pre', { class: 'counts' }, this.sim ? '' : 'Play runs the real simulation. Counts appear here.');
    if (this.sim) this._read();
    return h('div', {},
      h('h3', {}, 'try it'),
      h('div', { class: 'row' },
        h('button', { onclick: () => this.play(s) }, this.playing ? 'pause' : 'play'),
        h('button', { onclick: () => { this.stop(); s.panels(); } }, 'reset'),
        [1, 4, 16].map((k) => h('button', { class: this.speed === k && 'on', onclick: () => { this.speed = k; s.panels(); } }, `${k}x`))),
      this.counts,
      h('p', { class: 'dim' }, this.sim
        ? 'While it runs you are digging, not painting: drag a box, then Delete to erase it or Tab / Shift-Tab to slide it. Reset puts the board back as you painted it.'
        : `Open cells along the bottom row let foo out to the jar (it stands under column ${HOLE_X}, marked below the board); open cells at either side are drains.`));
  },

  /** Digging in the running simulation, with the same two edits as the game. */
  mouseDown(p, e) {
    if (!this.sim) return false;
    if (e.button !== 0) return true;
    const at = { x: Math.floor(p.x), y: Math.floor(p.y) };
    this.dig = { a: at, b: at, down: true };
    return true;
  },
  mouseMove(p) {
    if (!this.dig?.down) return false;
    this.dig.b = { x: Math.floor(p.x), y: Math.floor(p.y) };
    return true;
  },
  mouseUp() {
    if (!this.dig?.down) return false;
    this.dig.down = false;
    return true;
  },
  key(e) {
    if (e.key === ' ') return false;
    if (!this.sim || !this.dig) return false;
    const { a, b } = this.dig;
    const box = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
    if (e.key === 'Backspace' || e.key === 'Delete') this.sim.erase(...box);
    else if (e.key === 'Tab') {
      const dir = e.shiftKey ? -1 : 1;
      const plan = this.sim.planSlide(...box, dir);
      if (!plan.rows.length) toast('Nothing there can slide that way.');
      this.sim.slide(plan, dir);
    } else if (e.key === 'Escape') this.dig = null;
    else return false;
    return true;
  },

  // ---- drawing -------------------------------------------------------------------------

  drawGrid(ctx, s, seen) {
    const { c0, c1, r0, r1 } = seen;
    const H = s.cellH, { z } = s.view;
    const cave = this.sim ?? (this.picture ??= still(s.doc));
    // a wash behind each material, so the shapes read even zoomed far out
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const ch = CHAR[cave.cells[r * cave.w + c]];
        let e = c;
        while (e < c1 && CHAR[cave.cells[r * cave.w + e + 1]] === ch) e++;
        ctx.fillStyle = FILL[ch];
        if (ch !== ' ') ctx.fillRect(s.px(c), s.py(r), (e - c + 1) * z + 0.5, H + 0.5);
        c = e;
      }
    }
    if (z >= 4) {
      // the characters the game would draw, a line and a colour at a time
      ctx.font = `100px ${MONO}`;
      ctx.font = `${(z * 100) / ctx.measureText('M').width}px ${MONO}`;
      ctx.textAlign = 'left';
      for (let r = r0; r <= r1; r++) {
        const lines = new Map();
        for (let c = c0; c <= c1; c++) {
          const g = Cave.prototype.glyph.call(cave, c, r);
          if (!g) continue;
          if (!lines.has(g[1])) lines.set(g[1], new Array(c1 - c0 + 1).fill(' '));
          lines.get(g[1])[c - c0] = String.fromCharCode(g[0]);
        }
        for (const [color, line] of lines) {
          ctx.fillStyle = PALETTE.fg[color] === '#cdc8b9' ? DIM : PALETTE.fg[color];
          ctx.fillText(line.join(''), s.px(c0), s.py(r + 0.5));
        }
      }
    }
    s.gridLines(ctx, seen);
  },

  drawOver(ctx, s) {
    // what leaves the board, and where the jar is
    const last = s.rows - 1;
    const x = s.px(HOLE_X + 0.5), y = s.py(last + 1);
    s.tag(ctx, '|_| the jar', x - 10, y + 12, { color: BLUE });
    const open = s.doc.cells;
    for (let c = 0; c < s.cols; c++) if (open[last][c] === ' ' && Math.abs(c - HOLE_X) > HOLE_R) s.tag(ctx, 'v', s.px(c + 0.5), y + 12, { color: BLUE, align: 'center', back: null });
    for (const [c, side] of [[0, -1], [s.cols - 1, 1]]) {
      for (let r = 0; r < last; r++) if (open[r][c] === ' ' && open[r - 1]?.[c] !== ' ') s.tag(ctx, 'drain', side < 0 ? s.px(0) - 40 : s.px(s.cols) + 8, s.py(r + 0.5), { color: RED });
    }
    if (this.dig) {
      const { a, b } = this.dig;
      const c = Math.min(a.x, b.x), r = Math.min(a.y, b.y);
      const w = (Math.abs(a.x - b.x) + 1) * s.view.z, hh = (Math.abs(a.y - b.y) + 1) * s.cellH;
      ctx.fillStyle = 'rgba(28,27,24,0.25)';
      ctx.fillRect(s.px(c), s.py(r), w, hh);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(s.px(c), s.py(r), w, hh);
    }
  },
};

/** A source or a cup: the grid already shows its character, so this only labels it. */
function mark(ctx, s, it, on, text, half, dy) {
  const x = s.px(it.x), y = s.py(it.y);
  ctx.strokeStyle = on ? RED : SOFT;
  ctx.lineWidth = on ? 2.5 : 1.5;
  ctx.strokeRect(x - half * s.view.z, y - s.cellH / 2, half * 2 * s.view.z, s.cellH);
  if (s.view.z > 5 || on) s.tag(ctx, text, x, y + dy * Math.max(s.cellH, 12), { color: on ? RED : INK, align: 'center', size: 10 });
}

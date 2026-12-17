// The ship's chart, full size: the islands round about, drawn where they lie,
// and a course plotted from where she is to the one you choose. It is what F
// at the chart table puts up (level/aboard.js). Arrow keys or the mouse to
// choose, Enter or a click to plot a course, Esc to roll it up again.
//
// Nothing on it is to scale but where things are: each island is a little
// drawing, so that it can be told from the others.
import { COLS, VIEW_ROWS, COLOR } from '../config.js';
import { CHART, PRISON, MOUNTAIN, CHART_SPAN, chartPos, met, prizes } from '../level/voyage.js';

const L = 3, R = COLS - 4, T = 1, B = VIEW_ROWS - 2; // the edges of the sheet
const ART = {
  'the-crag': [' n#n ', '*|_|*', '*o*o*'],
  'quiet-shore': ['  !  ', ' _|_ ', '/_#_\\'],
  'the-standing-keep': [' n_n ', ' |#| ', '/___\\'],
  'the-counting-house': ['  _  ', ' /$\\ ', '/___\\'],
  'the-drowned-temple': ['  o  ', ' |:| ', '~/_\\~'],
  'the-sunken-shrine': ['     ', ' i i ', 'i ~ i'],
  'the-dons-prison': ['  _  ', ' /#\\ ', '/___\\'],
};
const SHIP = ['_|\\_', '\\__/'];

export class ChartScreen {
  /**
   * o: { here: the chart entry of where she lies (null at sea), at: { x, z } where she is on it if at sea,
   *      choose(id), close() }
   */
  constructor(game, o) {
    this.game = game;
    this.o = o;
    this.won = prizes();
    this.monsters = !met().has('kraken');
    // what can be sailed to, west to east
    this.places = CHART.filter((c) => c !== o.here).sort((a, b) => chartPos(a).x - chartPos(b).x);
    const first = this.places.find((c) => !this.won.has(c.id)) ?? this.places[0];
    this.pick = this.places.indexOf(first);
    this.t = 0;
  }

  /** The cell of the screen a place on the chart is drawn at. */
  cell(p) {
    const [x0, x1, z0, z1] = CHART_SPAN;
    return { c: Math.round(L + 6 + ((p.x - x0) / (x1 - x0)) * (R - L - 12)), r: Math.round(T + 4 + ((p.z - z0) / (z1 - z0)) * (B - T - 9)) };
  }

  key(e) {
    const n = this.places.length;
    if (e.code === 'Escape' || e.code === 'KeyE' || e.code === 'Tab') { this.o.close(); return true; }
    if (['ArrowLeft', 'ArrowUp', 'KeyA', 'KeyW'].includes(e.code)) { this.pick = (this.pick + n - 1) % n; return true; }
    if (['ArrowRight', 'ArrowDown', 'KeyD', 'KeyS'].includes(e.code)) { this.pick = (this.pick + 1) % n; return true; }
    if (['Enter', 'Space', 'KeyF'].includes(e.code) && !e.repeat) { this.o.choose(this.places[this.pick].id); return true; }
    return true; // (nothing else gets through while the chart is up)
  }

  /** The place under a cell of the screen, if any. */
  hit({ c, r }) {
    return this.places.findIndex((p) => { const q = this.cell(chartPos(p)); return Math.abs(c - q.c) <= Math.max(4, Math.ceil(p.name.length / 2) + 2) && r >= q.r - 2 && r <= q.r + 2; });
  }

  mouse(at, down) {
    const i = this.hit(at);
    if (i >= 0) this.pick = i;
    if (down && i >= 0) this.o.choose(this.places[i].id);
  }

  overlay(screen, dt) {
    this.t += dt;
    const put = (c, r, s, color) => { if (r > T && r < B) screen.write(Math.max(L + 1, Math.min(R - s.length, c)), r, s, color); };
    // the sheet: an edge, and the sea on it
    for (let r = 0; r < VIEW_ROWS; r++) {
      const i0 = r * COLS;
      screen.chars.fill(32, i0, i0 + COLS);
      screen.fg.fill(COLOR.FAINT, i0, i0 + COLS);
      screen.shade.fill(0, i0, i0 + COLS);
      screen.inv.fill(0, i0, i0 + COLS);
      if (r < T || r > B) continue;
      for (let c = L; c <= R; c++) {
        const edge = r === T || r === B, side = c === L || c === R;
        const ch = edge && side ? '+' : edge ? '-' : side ? '|' : (c * 7 + r * 13) % 23 === 0 ? '~' : ' ';
        screen.chars[i0 + c] = ch.charCodeAt(0);
        screen.fg[i0 + c] = edge || side ? COLOR.SOFT : COLOR.WATER;
      }
    }
    put(L + 3, T + 1, 'A CHART OF THE ISLANDS ROUND ABOUT', COLOR.SOFT);
    // the compass
    const cr = { c: R - 10, r: B - 7 };
    ['   N', '   |', 'W--+--E', '   |', '   S'].forEach((s, k) => put(cr.c, cr.r + k, s, COLOR.SOFT));

    const pick = this.places[this.pick];
    const from = this.o.here ? this.cell(chartPos(this.o.here)) : this.o.at ? this.cell(this.o.at) : null, to = this.cell(chartPos(pick));
    // the course, pencilled in
    if (from) {
      const n = Math.max(Math.abs(to.c - from.c), Math.abs(to.r - from.r) * 2);
      for (let k = 2; k < n - 2; k++) {
        const c = Math.round(from.c + ((to.c - from.c) * k) / n), r = Math.round(from.r + ((to.r - from.r) * k) / n);
        if (screen.chars[r * COLS + c] === 32 || screen.chars[r * COLS + c] === 126) put(c, r, k % 2 ? '.' : ' ', COLOR.INK);
      }
    }
    // somewhere on the way to the temple, something
    if (this.monsters) {
      const a = chartPos(CHART.find((c) => c.meets === 'kraken')), m = this.cell({ x: a.x * 0.62, z: a.z * 0.62 + 30 });
      const k = Math.floor(this.t * 2) % 2;
      put(m.c - 4, m.r, k ? ' _  _   ' : '  _  _  ', COLOR.DIM);
      put(m.c - 4, m.r + 1, k ? '/ \\/ \\~<' : '_/ \\/ \\<', COLOR.DIM);
      put(m.c - 7, m.r + 2, 'here be monsters', COLOR.FAINT);
    }
    // where the dragon went: off the top of the chart
    const d = this.cell({ x: chartPos(MOUNTAIN).x, z: CHART_SPAN[2] });
    put(d.c - 1, T + 1, '/^\\', COLOR.DIM);
    put(d.c + 3, T + 1, "the dragon's mountain: off the chart", COLOR.FAINT);

    for (const p of [PRISON, ...CHART]) {
      const at = this.cell(chartPos(p)), on = p === pick, here = p === this.o.here, art = ART[p.id] ?? ['  *  '];
      art.forEach((s, k) => put(at.c - 2, at.r - 2 + k, s, on ? COLOR.INK : here || p === PRISON ? COLOR.SOFT : COLOR.DIM));
      const name = `${this.won.has(p.id) ? '$ ' : ''}${p.name}`;
      const label = on ? `[ ${name} ]` : name;
      put(at.c - (label.length >> 1), at.r + 1, label, on ? COLOR.INK : COLOR.SOFT);
      if (on) put(at.c - (p.about.length >> 1), at.r + 2, p.about, COLOR.SOFT);
      if (here) SHIP.forEach((s, k) => put(at.c + 4, at.r - 1 + k, s, COLOR.INK));
    }
    if (!this.o.here && from) SHIP.forEach((s, k) => put(from.c - 2, from.r - 1 + k, s, COLOR.INK));
    const help = 'arrows: choose   Enter: plot a course   Esc: roll it up';
    put(Math.round((COLS - help.length) / 2), B - 1, help, COLOR.SOFT);
  }
}

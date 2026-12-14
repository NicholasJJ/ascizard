// The cave, full screen: the one part of the game that really is flat. It is
// reached with the cave button (see Home.js) from wherever the player is.
//
// It shows a window onto the cave's grid (cave.js) that scrolls up and down,
// and edits it as text: a selection is erased with Delete or slid along its
// lines with Tab, both paid for in foo.
import { COLS, ROWS, COLOR } from '../config.js';
import { DIG_COST, STONE_COST, SLIDE_COST } from './economy.js';
import { CAVE_H } from './cave.js';
import { statsFromRates } from './stats.js';

const HUD_R = ROWS - 1; // the bottom row is kept for hints
const VIEW = HUD_R; // rows of cave on screen
const MAX_TOP = CAVE_H - VIEW;
const BACK = '[ back ]';

export class CaveScreen {
  constructor({ econ, cave }) {
    this.econ = econ;
    this.cave = cave;
    this.top = MAX_TOP; // the cave row at the top of the screen: it opens on the bottom of the cave
    this.wheelAcc = 0;
    this.time = 0;
    this.note = ''; // a passing remark on the hint row
    this.noteT = 0;
    this.caret = { c: 40, r: 18 };
    this.anchor = null; // the other corner of the selection, when there is one
    this.dragging = false;
  }

  // ---- scrolling ----------------------------------------------------------------

  /** Scroll up the cave (positive) or back down. */
  scrollBy(rows) {
    const to = Math.max(0, Math.min(MAX_TOP, this.top - rows));
    if (to === this.top) return;
    this.top = to;
    this.anchor = null;
  }

  wheel(deltaY) {
    this.wheelAcc -= deltaY;
    const rows = Math.trunc(this.wheelAcc / 24);
    if (rows) { this.wheelAcc -= rows * 24; this.scrollBy(rows); }
  }

  // ---- selecting, erasing, sliding ------------------------------------------------

  get hasSelection() {
    const { anchor: a, caret: c } = this;
    return !!a && (a.c !== c.c || a.r !== c.r);
  }

  /** The selected cave cells (just the caret's, with no selection): { x0, y0, x1, y1 }. */
  get rect() {
    const a = this.anchor ?? this.caret, c = this.caret;
    return {
      x0: Math.min(a.c, c.c), y0: Math.min(a.r, c.r) + this.top,
      x1: Math.max(a.c, c.c), y1: Math.max(a.r, c.r) + this.top,
    };
  }

  /** What erasing the selection would take: { rock, stone, foo, fixed, solid (rock + stone), cost }. */
  quote(r = this.rect) {
    const found = this.cave.survey(r.x0, r.y0, r.x1, r.y1);
    return { ...found, solid: found.rock + found.stone, cost: found.rock * DIG_COST + found.stone * STONE_COST };
  }

  /** What Tab (dir 1) or Shift+Tab (dir -1) would do: a plan from Cave.planSlide, with its cost. */
  slideQuote(dir, r = this.rect) {
    const plan = this.cave.planSlide(r.x0, r.y0, r.x1, r.y1, dir);
    return { ...plan, cost: plan.solid * SLIDE_COST };
  }

  erase(r = this.rect) {
    const q = this.quote(r);
    if (!q.solid && !q.foo) {
      if (q.fixed) this.remark('That will not erase.');
      return false;
    }
    if (!this.econ.spend(q.cost)) {
      this.remark(`Erasing ${count(q.solid)} takes ${q.cost} foo${q.stone ? ` (stone is ${STONE_COST} each; Tab slides it)` : ''}. You have ${this.econ.foo}.`);
      return false;
    }
    this.cave.erase(r.x0, r.y0, r.x1, r.y1);
    return true;
  }

  /** Indent: push the selected text one place along its lines. All the lines move or none do, so a slab stays in one piece. */
  indent(dir, r = this.rect) {
    const plan = this.slideQuote(dir, r);
    if (!plan.rows.length && !plan.blocked) return false;
    if (plan.blocked) {
      this.remark('There is no gap on that line for it to slide into. Erase a character of dirt to make one.');
      return false;
    }
    if (!this.econ.spend(plan.cost)) {
      this.remark(`Sliding ${count(plan.solid)} takes ${plan.cost} foo. You have ${this.econ.foo}.`);
      return false;
    }
    this.cave.slide(plan, dir);
    return true;
  }

  remark(text, seconds = 3.5) {
    this.note = text;
    this.noteT = seconds;
  }

  // ---- input ------------------------------------------------------------------

  /** @returns whether the key was used */
  key(e) {
    const { caret } = this;
    const move = (dc, dr) => {
      if (e.shiftKey) this.anchor ??= { ...caret };
      else this.anchor = null;
      if (dr < 0 && caret.r === 0) { this.scrollBy(1); return true; }
      if (dr > 0 && caret.r === VIEW - 1) { this.scrollBy(-1); return true; }
      caret.c = Math.max(0, Math.min(COLS - 1, caret.c + dc));
      caret.r = Math.max(0, Math.min(VIEW - 1, caret.r + dr));
      return true;
    };
    switch (e.key) {
      case 'ArrowLeft': return move(-1, 0);
      case 'ArrowRight': return move(1, 0);
      case 'ArrowUp': return move(0, -1);
      case 'ArrowDown': return move(0, 1);
      case 'PageUp': this.scrollBy(20); return true;
      case 'PageDown': this.scrollBy(-20); return true;
      case 'Tab': {
        const dir = e.shiftKey ? -1 : 1;
        if (this.indent(dir)) {
          // the selection rides along with the text it is pushing, as in any editor
          const ride = (p) => { p.c = Math.max(0, Math.min(COLS - 1, p.c + dir)); };
          ride(caret);
          if (this.anchor) ride(this.anchor);
        }
        return true;
      }
      case 'Delete':
      case 'Backspace': {
        const selected = this.hasSelection;
        const r = this.rect;
        // with no selection Backspace eats the cell to the left, Delete the one under the caret
        if (!selected && e.key === 'Backspace') {
          if (caret.c === 0) return true;
          r.x0 = r.x1 = caret.c - 1;
        }
        if (this.erase(r) || !selected) {
          this.anchor = null;
          this.caret = { c: r.x0, r: r.y0 - this.top };
        }
        return true;
      }
    }
    return false;
  }

  _cell(cell) {
    return { c: Math.max(0, Math.min(COLS - 1, cell.c)), r: Math.max(0, Math.min(VIEW - 1, cell.r)) };
  }

  /** @returns 'back' if the click was on the way out, else nothing */
  mouseDown(cell) {
    if (cell.r === HUD_R && cell.c >= COLS - BACK.length - 1) return 'back';
    this.caret = this._cell(cell);
    this.anchor = { ...this.caret };
    this.dragging = true;
    return null;
  }

  mouseMove(cell) {
    if (this.dragging) this.caret = this._cell(cell);
  }

  mouseUp() {
    this.dragging = false;
    if (!this.hasSelection) this.anchor = null;
  }

  // ---- per frame --------------------------------------------------------------

  update(dt) {
    this.time += dt;
    this.noteT -= dt;
  }

  /** The hint row: [text, colour]. */
  hint() {
    const { econ } = this;
    if (this.noteT > 0) return [this.note, COLOR.INK];
    // what the selection would cost; with no selection, only when the caret is on stone (a dear mistake)
    const q = this.quote();
    if (this.hasSelection ? q.solid : q.stone) {
      const can = q.cost <= econ.foo;
      const slide = this.slideQuote(1);
      const tab = slide.blocked ? 'Tab: no gap on the line to slide into.' : `Tab slides it along for ${slide.cost} (Shift+Tab: back).`;
      return [`Delete erases ${count(q.solid)} for ${q.cost} foo.${can ? '' : ` You have ${econ.foo}.`}  ${tab}`, can ? COLOR.INK : COLOR.DANGER];
    }
    return [`${econ.foo} foo  |  drag to select  |  Delete erases: dirt ${DIG_COST}, stone @ ${STONE_COST}  |  Tab slides a line: ${SLIDE_COST} each`, COLOR.SOFT];
  }

  draw(screen) {
    const { cave, top } = this;
    screen.clearRows(0, ROWS - 1);
    screen.inv.fill(0);
    screen.invTone = 0;
    screen.invBox = null;

    for (let r = 0; r < VIEW; r++) {
      for (let x = 0; x < COLS; x++) {
        const g = cave.glyph(x, top + r);
        if (!g) continue;
        screen.chars[r * COLS + x] = g[0];
        screen.fg[r * COLS + x] = g[1];
      }
    }

    // each cup's name and what it comes to, and under that how fast it is being fed
    const stats = statsFromRates(cave.rates());
    for (const sink of cave.sinks) {
      const color = sink.rate > 0 ? COLOR.INK : COLOR.SOFT;
      const centred = (y, text) => {
        const r = y - top;
        if (r >= 0 && r < VIEW) screen.write(sink.x - Math.floor(text.length / 2), r, text, color);
      };
      centred(sink.y, ` ${sink.label} ${stats[sink.id]} `);
      centred(sink.y + 1, ` ${sink.rate.toFixed(1)} foo/s `);
    }

    const [text, color] = this.hint();
    screen.write(2, HUD_R, text.slice(0, COLS - BACK.length - 5), color);
    screen.write(COLS - BACK.length - 1, HUD_R, BACK, COLOR.INK);

    if (this.hasSelection) {
      const { x0, y0, x1, y1 } = this.rect;
      for (let y = y0; y <= y1; y++) screen.inv.fill(1, (y - top) * COLS + x0, (y - top) * COLS + x1 + 1);
    } else if (this.time % 1 < 0.55) {
      screen.inv[this.caret.r * COLS + this.caret.c] = 1;
    }
  }
}

const count = (n) => (n === 1 ? '1 character' : `${n} characters`);

// The cave, full screen: the one part of the game that really is flat. It is
// reached with the cave button (see Home.js) from wherever the player is.
//
// It shows a window onto the cave's grid (cave.js) that scrolls up and down and
// side to side (the wheel, Shift+wheel or a sideways swipe, and the arrows at
// the edges), and edits it as text: a selection is erased with Delete or slid
// along its lines with Tab, and typing puts dirt down (over a selection, all of
// it at once), all paid for in foo.
import { COLS, ROWS, COLOR } from '../config.js';
import { DIG_COST, STONE_COST, SLIDE_COST, PLACE_COST } from './economy.js';
import { CAVE_W, CAVE_H, LAYOUT } from './cave.js';
import { statsFromRates } from './stats.js';
import { ABILITIES } from './abilities.js';

const HUD_R = ROWS - 1; // the bottom row is kept for hints
const VIEW = HUD_R; // rows of cave on screen
const MAX_TOP = CAVE_H - VIEW;
const MAX_LEFT = CAVE_W - COLS;
const BACK = '[ back (Esc) ]';

export class CaveScreen {
  constructor({ econ, cave }) {
    this.econ = econ;
    this.cave = cave;
    this.top = MAX_TOP; // the cave row at the top of the screen: it opens on the bottom of the cave...
    this.left = 0; // ...and its left end, with the hole the jar stands under (the cell lines up with it: level/cell.js)
    this.wheelAcc = 0;
    this.panAcc = 0;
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

  /** Scroll along the cave: positive, to the right. */
  panBy(cols) {
    const to = Math.max(0, Math.min(MAX_LEFT, this.left + cols));
    if (to === this.left) return;
    this.left = to;
    this.anchor = null;
  }

  /** The wheel scrolls up and down; Shift+wheel, or a sideways swipe, along. */
  wheel(deltaY, deltaX = 0, shift = false) {
    if (shift && !deltaX) [deltaX, deltaY] = [deltaY, 0];
    this.wheelAcc -= deltaY;
    const rows = Math.trunc(this.wheelAcc / 24);
    if (rows) { this.wheelAcc -= rows * 24; this.scrollBy(rows); }
    this.panAcc += deltaX;
    const cols = Math.trunc(this.panAcc / 12);
    if (cols) { this.panAcc -= cols * 12; this.panBy(cols); }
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
      x0: Math.min(a.c, c.c) + this.left, y0: Math.min(a.r, c.r) + this.top,
      x1: Math.max(a.c, c.c) + this.left, y1: Math.max(a.r, c.r) + this.top,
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

  /** Type dirt in: into the open cells of the selection (or the caret's). Foo or bar falling through is buried. */
  place(r = this.rect) {
    const q = this.quote(r);
    const n = q.empty + q.foo;
    if (!n) return false;
    const cost = n * PLACE_COST;
    if (!this.econ.spend(cost)) {
      this.remark(`Putting down ${count(n)} of dirt takes ${cost} foo (${PLACE_COST} each). You have ${this.econ.foo}.`);
      return false;
    }
    this.cave.place(r.x0, r.y0, r.x1, r.y1);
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
      if (dc < 0 && caret.c === 0) { this.panBy(-1); return true; }
      if (dc > 0 && caret.c === COLS - 1) { this.panBy(1); return true; }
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
      case 'Home': this.panBy(-COLS); return true;
      case 'End': this.panBy(COLS); return true;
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
          r.x0 = r.x1 = this.left + caret.c - 1;
        }
        if (this.erase(r) || !selected) {
          this.anchor = null;
          this.caret = { c: r.x0 - this.left, r: r.y0 - this.top };
        }
        return true;
      }
    }
    // typing: dirt, where it is typed (a space just moves on, as overtyping a space would)
    if (e.key.length === 1 && !e.altKey) {
      const selected = this.hasSelection;
      if (e.key !== ' ') this.place();
      if (!selected) caret.c = Math.min(COLS - 1, caret.c + 1);
      return true;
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
    if (this.hasSelection && q.empty + q.foo) return [`Typing fills it with dirt: ${count(q.empty + q.foo)} for ${(q.empty + q.foo) * PLACE_COST} foo.`, (q.empty + q.foo) * PLACE_COST <= econ.foo ? COLOR.INK : COLOR.DANGER];
    return [`${econ.foo} foo | Del: erase ${DIG_COST} (stone ${STONE_COST}) | Tab: slide ${SLIDE_COST} | type: dirt ${PLACE_COST} | Shift+wheel: sideways`, COLOR.SOFT];
  }

  draw(screen) {
    const { cave, top } = this;
    screen.clearRows(0, ROWS - 1);
    screen.inv.fill(0);
    screen.invTone = 0;
    screen.invBox = null;

    const { left } = this;
    for (let r = 0; r < VIEW; r++) {
      for (let x = 0; x < COLS; x++) {
        const g = cave.glyph(left + x, top + r);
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
        if (r >= 0 && r < VIEW) screen.write(sink.x - left - Math.floor(text.length / 2), r, text, color);
      };
      centred(sink.y, ` ${sink.label} ${stats[sink.id]} `);
      centred(sink.y + 1, ` ${sink.rate.toFixed(1)} foo/s `);
    }

    // each chamber: sealed, or what its bar is for and whether any is reaching a sink
    for (const a of ABILITIES) {
      const { x0, x1, y0, y1 } = a.chamber, mid = (x0 + x1 + 1) >> 1;
      const centred = (y, text, color) => {
        const r = y - top;
        if (r >= 0 && r < VIEW) screen.write(mid - left - (text.length >> 1), r, text, color);
      };
      if (!cave.unlocked.has(a.id)) { centred((y0 + y1) >> 1, ' sealed ', COLOR.DIM); continue; }
      const on = cave.abilityRate(a.id) > 0;
      centred(y0, ` ${a.name} `, on ? COLOR.BAR : COLOR.SOFT);
      centred(y0 + 1, on ? ' yours ' : ' to a sink ', on ? COLOR.INK : COLOR.SOFT);
    }

    // the bottomless pits, at the bottom of each; and which way there is more cave
    for (const [x0, x1] of LAYOUT.pits) {
      const r = CAVE_H - 1 - top, text = x1 - x0 >= 9 ? 'bottomless' : 'v';
      if (r >= 0 && r < VIEW) screen.write(((x0 + x1 + 1) >> 1) - left - (text.length >> 1), r, text, COLOR.DANGER);
    }
    const mid = VIEW >> 1;
    if (left > 0) screen.write(0, mid, '<', COLOR.INK);
    if (left < MAX_LEFT) screen.write(COLS - 1, mid, '>', COLOR.INK);

    const [text, color] = this.hint();
    screen.write(2, HUD_R, text.slice(0, COLS - BACK.length - 5), color);
    screen.write(COLS - BACK.length - 1, HUD_R, BACK, COLOR.INK);

    if (this.hasSelection) {
      const { x0, y0, x1, y1 } = this.rect;
      // (the rect is in the cave's own cells: back to the screen's)
      const c0 = Math.max(0, x0 - left), c1 = Math.min(COLS - 1, x1 - left);
      for (let y = y0; y <= y1; y++) if (c0 <= c1) screen.inv.fill(1, (y - top) * COLS + c0, (y - top) * COLS + c1 + 1);
    } else if (this.time % 1 < 0.55) {
      screen.inv[this.caret.r * COLS + this.caret.c] = 1;
    }
  }
}

const count = (n) => (n === 1 ? '1 character' : `${n} characters`);

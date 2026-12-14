// The page: the flat game the player starts in.
//
// At first it is only words: "You have 3 foo." A peddler knocks and sells
// things through a slot in the wall, bought by talking. Eyes make the page
// draw what it describes: the jar, and the orbs of foo dripping into it from a
// hole in the ceiling. A ladder lets the page be scrolled up into the cave the
// foo comes from (cave.js), where erasing dirt, and sliding lines of stone
// aside with Tab, re-routes it.
//
// World layout: the room is ROWS rows tall, and its top row is the bottom row
// of the cave (the bedrock with the hole in it), so the cave stacks directly on
// top. `scroll` is how many rows of cave are showing above the room.
//
// It only knows about a text grid (AsciiScreen) and a set of flags, so the 3D
// game can later host it as the wall of the player's house.
import { COLS, ROWS, COLOR } from '../config.js';
import { parseScript } from '../dialogue/parse.js';
import peddlerText from '/dialogue/peddler.txt?raw';
import { Economy, ITEMS, DIG_COST, STONE_COST, SLIDE_COST } from './economy.js';
import { Cave, CAVE_H, HOLE_X } from './cave.js';
import { Talk } from './Talk.js';
import { STATS, statsFromRates, writeStats } from './stats.js';

const ORB = 'o'.charCodeAt(0);
const JAR_C = HOLE_X; // the column the foo falls down
const JAR_HALF = 3; // jar interior is 2 * JAR_HALF + 1 wide
const JAR_W = JAR_HALF * 2 + 1;
const FLOOR = ROWS - 4; // row of the jar's base
const TEXT_C = 2;
const HUD_R = ROWS - 1; // the bottom row of the screen is kept for hints
const SLOT = { c: 62, r: 12 }; // the slot in the wall the peddler talks (and trades) through
const SLOT_ART = [' .------------------.', ' | [==============] |', " '------------------'"];
const LADDER_C = 50;
const KNOCK_AT = 5; // foo caught before the peddler turns up
const HEAR_SCROLL = 12; // scrolled further up than this, the peddler can't hear you
const GRAVITY = 30, MAX_FALL = 26; // rows / s^2, rows / s
const MAX_SCROLL = CAVE_H - 1;
const SAVE_EVERY = 5;
export const SAVE_KEY = 'ascizard.page.3';
// the cells of one jar row in the order they fill: the middle first, like a pile
const FILL_ORDER = Array.from({ length: JAR_W }, (_, i) => (i % 2 ? -1 : 1) * Math.ceil(i / 2));
const ASKS_PRICE = /\b(how much|price|cost|what does|what do)\b/i;

export class Page {
  /**
   * @param storage anything with getItem / setItem (localStorage), or null to play without saving
   * @param onWalk  called when the player, having legs, steps away from the wall
   */
  constructor({ flags = new Set(), storage = null, onWalk = null } = {}) {
    this.flags = flags;
    this.storage = storage;
    this.onWalk = onWalk;
    this.econ = new Economy();
    this.cave = null; // made in load(), from the save if there is one
    this.drops = []; // orbs falling through the room: { x, y, vx, vy, spilt }
    this.scroll = 0; // rows of cave showing above the room
    this.wheelAcc = 0;
    this.time = 0;
    this.saveT = SAVE_EVERY;
    this.note = ''; // a passing remark on the hint row
    this.noteT = 0;
    this.caret = { c: 40, r: 18 }; // screen cells
    this.anchor = null; // the other corner of the selection, when there is one
    this.dragging = false;
    this.talk = new Talk({
      script: parseScript(peddlerText, 'peddler'),
      flags,
      cols: COLS,
      rows: HUD_R,
      source: { c: SLOT.c + 10, r: SLOT.r - 1 },
      replyAt: { c: SLOT.c + 1, r: SLOT.r + 3 },
      respond: (topic, lines, said) => this.respond(topic, lines, said),
      moveCaret: (c, r) => { this.caret = { c, r }; },
      unheard: () => { if (this.flags.has('knocked')) this.remark('No one can hear you from up here. The peddler is down by the jar.'); },
    });
    this.load();
  }

  // ---- saving -----------------------------------------------------------------

  save() {
    if (!this.storage) return;
    const data = { econ: this.econ.save(), cave: this.cave.save(), flags: [...this.flags], heard: [...this.talk.heard] };
    try { this.storage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* private mode, or full */ }
    writeStats(this.storage, this.stats);
  }

  load() {
    let data = null;
    try { data = JSON.parse(this.storage?.getItem(SAVE_KEY) ?? 'null'); } catch { /* a save that can't be read is the same as none */ }
    this.cave = new Cave(data?.cave);
    if (!data) return;
    this.econ.load(data.econ ?? {});
    for (const f of data.flags ?? []) this.flags.add(f);
    this.talk.heard = new Map(data.heard ?? []);
  }

  /** The wizard's stats as the cups make them right now: { maxHp, maxMagic, magicRegen }. */
  get stats() { return statsFromRates(this.cave.rates()); }

  /** Step away from the wall, into the 3D game. Needs legs. */
  walk() {
    if (!this.econ.owned.legs) return false;
    this.save();
    this.onWalk?.(this.stats);
    return true;
  }

  // ---- the jar ----------------------------------------------------------------

  get eyes() { return this.econ.owned.eyes > 0; }
  get jarRows() { return 3 + this.econ.owned.jar; }

  /** How many of the jar's cells hold foo. */
  get filled() {
    const { foo, capacity } = this.econ;
    const cells = JAR_W * this.jarRows;
    if (foo <= 0) return 0;
    if (foo >= capacity) return cells;
    return Math.max(1, Math.min(cells - 1, Math.round((foo / capacity) * cells)));
  }

  /** The room row where a falling orb comes to rest: the lowest empty cell under the hole. */
  get landingRow() {
    // the middle cell of a row is the first to fill, so any part row is already occupied there
    return FLOOR - 1 - Math.ceil(this.filled / JAR_W);
  }

  // ---- buying -----------------------------------------------------------------

  /** Turn what the script says into what is said: purchases are made here, and {numbers} filled in. */
  respond(topic, lines, said) {
    const { econ } = this;
    const id = topic.meta?.buy;
    let cost = null;
    if (id) {
      cost = econ.price(id);
      if (cost === null) {
        lines = [topic.meta.gone ?? 'I have no more of those.'];
      } else if (ASKS_PRICE.test(said)) {
        lines = [topic.meta.quote ?? '{cost} foo.']; // asking what it costs is not buying it
      } else if (econ.buy(id) === 'ok') {
        this.flags.add(`bought-${id}`);
        lines = topic.responses[Math.min(econ.owned[id] - 1, topic.responses.length - 1)];
        this.save();
      } else {
        lines = [topic.meta.else ?? 'That is {cost} foo. You have {foo}.'];
      }
    }
    const values = { foo: econ.foo, cost, short: cost === null ? null : cost - econ.foo, holds: econ.capacity };
    for (const item of Object.keys(ITEMS)) values[item] = econ.price(item) ?? 'sold out';
    return lines.map((line) => line.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all));
  }

  // ---- scrolling ----------------------------------------------------------------

  /** Scroll up (positive) into the cave, or back down. Needs the ladder. */
  scrollBy(rows) {
    const max = this.econ.owned.ladder ? MAX_SCROLL : 0;
    const to = Math.max(0, Math.min(max, this.scroll + rows));
    if (to === this.scroll) return;
    this.scroll = to;
    this.anchor = null;
    this.talk.listening = this.flags.has('knocked') && to < HEAR_SCROLL;
    if (to >= 10) this.flags.add('climbed');
  }

  wheel(deltaY) {
    this.wheelAcc -= deltaY;
    const rows = Math.trunc(this.wheelAcc / 24);
    if (rows) { this.wheelAcc -= rows * 24; this.scrollBy(rows); }
  }

  // ---- selecting and erasing ------------------------------------------------------

  get hasSelection() {
    const { anchor: a, caret: c } = this;
    return !!a && (a.c !== c.c || a.r !== c.r);
  }

  /** The selected screen cells (just the caret's, with no selection). */
  get rect() {
    const a = this.anchor ?? this.caret, c = this.caret;
    return { c0: Math.min(a.c, c.c), r0: Math.min(a.r, c.r), c1: Math.max(a.c, c.c), r1: Math.max(a.r, c.r) };
  }

  /** The cave cells under a rectangle of the screen, or null if it is all room. */
  caveRect({ c0, r0, c1, r1 }) {
    if (!this.eyes || r0 > this.scroll) return null;
    const y = (r) => Math.min(r, this.scroll) - this.scroll + CAVE_H - 1;
    return { x0: c0, y0: y(r0), x1: c1, y1: y(r1) };
  }

  /**
   * What erasing these screen cells would take, or null if there is no cave
   * there: { rock, stone, foo, fixed, solid (rock + stone), cost }.
   */
  quote(rect = this.rect) {
    const cr = this.caveRect(rect);
    if (!cr) return null;
    const found = this.cave.survey(cr.x0, cr.y0, cr.x1, cr.y1);
    return { ...found, solid: found.rock + found.stone, cost: found.rock * DIG_COST + found.stone * STONE_COST };
  }

  /** What Tab (dir 1) or Shift+Tab (dir -1) would do to these screen cells: a plan from Cave.planSlide with its cost, or null. */
  slideQuote(dir, rect = this.rect) {
    const cr = this.caveRect(rect);
    if (!cr) return null;
    const plan = this.cave.planSlide(cr.x0, cr.y0, cr.x1, cr.y1, dir);
    return { ...plan, cost: plan.solid * SLIDE_COST };
  }

  /**
   * Indent: push the selected text one place along its lines. All the lines
   * move or none do, so a slab stays in one piece.
   */
  indent(dir, rect = this.rect) {
    const plan = this.slideQuote(dir, rect);
    if (!plan || (!plan.rows.length && !plan.blocked)) return false;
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

  erase(rect) {
    const q = this.quote(rect);
    const cr = this.caveRect(rect);
    if (!q || (!q.solid && !q.foo)) {
      if (q?.fixed) this.remark('That will not erase.');
      return false;
    }
    if (!this.econ.spend(q.cost)) {
      this.remark(`Erasing ${count(q.solid)} takes ${q.cost} foo${q.stone ? ` (stone is ${STONE_COST} each; Tab slides it)` : ''}. You have ${this.econ.foo}.`);
      return false;
    }
    this.cave.erase(cr.x0, cr.y0, cr.x1, cr.y1);
    return true;
  }

  remark(text, seconds = 3.5) {
    this.note = text;
    this.noteT = seconds;
  }

  // ---- input ------------------------------------------------------------------

  /** @returns whether the key was used */
  key(e) {
    const { talk, caret } = this;
    const move = (dc, dr) => {
      if (e.shiftKey) this.anchor ??= { ...caret };
      else this.anchor = null;
      if (dr < 0 && caret.r === 0) { this.scrollBy(1); return true; }
      if (dr > 0 && caret.r === HUD_R - 1) { this.scrollBy(-1); return true; }
      caret.c = Math.max(0, Math.min(COLS - 1, caret.c + dc));
      caret.r = Math.max(0, Math.min(HUD_R - 1, caret.r + dr));
      return true;
    };
    switch (e.key) {
      case 'ArrowLeft': return move(-1, 0);
      case 'ArrowRight': return move(1, 0);
      case 'ArrowUp': return move(0, -1);
      case 'ArrowDown': return move(0, 1);
      case 'PageUp': this.scrollBy(20); return true;
      case 'PageDown': this.scrollBy(-20); return true;
      case 'Enter': this.say(); return true;
      case 'Escape': return this.walk();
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
        if (talk.draftEndsAt(caret)) {
          // still typing: take back a letter of speech
          const at = talk.backspace();
          if (at) this.caret = at;
          return true;
        }
        const selected = this.hasSelection;
        const rect = this.rect;
        // with no selection Backspace eats the cell to the left, Delete the one under the caret
        if (!selected && e.key === 'Backspace') {
          if (caret.c === 0) return true;
          rect.c0 = rect.c1 = caret.c - 1;
        }
        if (this.erase(rect) || !selected) {
          this.anchor = null;
          this.caret = { c: rect.c0, r: rect.r0 };
        }
        return true;
      }
    }
    if (e.key.length === 1 && talk.speakable(e.key)) {
      if (this.hasSelection) this.caret = { c: this.rect.c0, r: this.rect.r0 };
      this.anchor = null;
      const next = talk.type(e.key, this.caret);
      if (next) this.caret = next;
      return true;
    }
    return false;
  }

  _cell(cell) {
    return { c: Math.max(0, Math.min(COLS - 1, cell.c)), r: Math.max(0, Math.min(HUD_R - 1, cell.r)) };
  }

  mouseDown(cell) {
    this.caret = this._cell(cell);
    this.anchor = { ...this.caret };
    this.dragging = true;
  }

  mouseMove(cell) {
    if (this.dragging) this.caret = this._cell(cell);
  }

  mouseUp() {
    this.dragging = false;
    if (!this.hasSelection) this.anchor = null;
  }

  say() {
    if (this.talk.send() && this.talk.listening) this.flags.add('peddler-met');
  }

  // ---- per frame --------------------------------------------------------------

  update(dt) {
    const { econ, talk, cave } = this;
    this.time += dt;
    this.noteT -= dt;

    // what falls through the hole in the cave floor falls into the room
    cave.update(dt);
    for (let n = cave.take(); n > 0; n--) {
      if (this.drops.length > 300) { econ.catch(); continue; }
      this.drops.push({ x: JAR_C, y: 1 - (n - 1) * 0.6, vx: 0, vy: 8, spilt: false });
    }
    for (const d of this.drops) {
      d.vy = Math.min(MAX_FALL, d.vy + GRAVITY * dt);
      d.y += d.vy * dt;
      d.x += d.vx * dt;
      if (d.spilt) {
        if (d.y >= FLOOR) d.gone = true;
      } else if (d.y >= this.landingRow) {
        if (econ.catch()) d.gone = true;
        else {
          // the jar is full: it bounces off the heap and is lost
          d.spilt = true;
          d.y = this.landingRow;
          d.vy = -(7 + Math.random() * 4);
          d.vx = (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 5);
        }
      }
    }
    this.drops = this.drops.filter((d) => !d.gone);

    if (econ.full) this.flags.add('seen-full');
    if (econ.earned >= KNOCK_AT) this.flags.add('knocked');
    talk.listening = this.flags.has('knocked') && this.scroll < HEAR_SCROLL;
    const before = talk.draft;
    talk.update(dt);
    if (before && !talk.draft && talk.listening) this.flags.add('peddler-met'); // said after a pause

    if ((this.saveT -= dt) <= 0) { this.saveT = SAVE_EVERY; this.save(); }
  }

  /** What the page says about itself, top left: [text, colour] rows. */
  story() {
    const { econ, flags } = this;
    const lines = [[`You have ${econ.foo} foo.`, COLOR.INK]];
    if (flags.has('seen-full') || econ.owned.jar) {
      lines.push([`The jar holds ${econ.capacity}.${econ.full ? ' It is full.' : ''}`, COLOR.INK]);
    }
    if (econ.owned.ladder) lines.push(['A ladder goes up past the top of the page.', COLOR.INK]);
    if (flags.has('climbed')) {
      const stats = this.stats;
      lines.push(['', 0]);
      for (const s of STATS) lines.push([`${s.label}: ${stats[s.id]}`, COLOR.INK]);
    }
    if (econ.owned.legs) {
      lines.push(['', 0]);
      lines.push(['You have legs. Esc steps away from the wall.', COLOR.INK]);
    }
    return lines;
  }

  /** The hint row: [text, colour]. */
  hint() {
    const { econ, flags } = this;
    if (this.noteT > 0) return [this.note, COLOR.INK];
    {
      // what the selection would cost; with no selection, only when the caret is on stone (a dear mistake)
      const q = this.quote();
      if (this.hasSelection ? q?.solid : q?.stone) {
        const can = q.cost <= econ.foo;
        const slide = this.slideQuote(1);
        const tab = slide.blocked ? 'Tab: no gap on the line to slide into.' : `Tab slides it along for ${slide.cost} (Shift+Tab: back).`;
        return [`Delete erases ${count(q.solid)} for ${q.cost} foo.${can ? '' : ` You have ${econ.foo}.`}  ${tab}`, can ? COLOR.INK : COLOR.DANGER];
      }
    }
    if (flags.has('knocked') && !flags.has('peddler-met')) {
      return ['Someone is knocking. Type to answer them; Enter says it.', COLOR.SOFT];
    }
    if (econ.owned.ladder && !flags.has('climbed')) {
      return ['Climb the ladder: scroll up with the mouse wheel or PgUp.', COLOR.SOFT];
    }
    if (econ.owned.legs && this.scroll === 0) return ['Esc: step away from the wall and walk.', COLOR.SOFT];
    if (this.scroll > 0) {
      return [`${econ.foo} foo  |  Delete erases (dirt ${DIG_COST}, stone @ ${STONE_COST})  |  Tab slides a line along (${SLIDE_COST} a character)  |  PgUp/PgDn`, COLOR.SOFT];
    }
    return null;
  }

  draw(screen) {
    const { econ, flags, scroll, eyes } = this;
    screen.clearRows(0, ROWS - 1);
    screen.inv.fill(0);
    screen.invTone = 0;
    screen.invBox = null;
    /** Write into the room: its rows move down the screen as the page is scrolled up. */
    const put = (c, r, text, color = COLOR.INK) => {
      if (r + scroll >= 0 && r + scroll < ROWS) screen.write(c, r + scroll, text, color);
    };

    if (eyes) {
      // the cave: its bottom row is the room's ceiling
      for (let r = Math.min(scroll, ROWS - 1); r >= 0; r--) {
        const y = r - scroll + CAVE_H - 1;
        for (let x = 0; x < COLS; x++) {
          const g = this.cave.glyph(x, y);
          if (!g) continue;
          screen.chars[r * COLS + x] = g[0];
          screen.fg[r * COLS + x] = g[1];
        }
      }

      // each cup's name, how fast it is being fed and what that comes to
      const stats = this.stats;
      for (const sink of this.cave.sinks) {
        const r = sink.y - (CAVE_H - 1) + scroll;
        if (r < 0 || r > scroll) continue;
        const color = sink.rate > 0 ? COLOR.INK : COLOR.SOFT;
        const centred = (row, text) => { if (row <= scroll) screen.write(sink.x - Math.floor(text.length / 2), row, text, color); };
        centred(r, ` ${sink.label} ${stats[sink.id]} `);
        centred(r + 1, ` ${sink.rate.toFixed(1)} foo/s `);
      }

      // the jar and what is in it
      const top = FLOOR - this.jarRows;
      for (let r = top; r < FLOOR; r++) {
        put(JAR_C - JAR_HALF - 1, r, '|');
        put(JAR_C + JAR_HALF + 1, r, '|');
      }
      put(JAR_C - JAR_HALF - 1, FLOOR, `+${'-'.repeat(JAR_W)}+`);
      for (let i = 0, n = this.filled; i < n; i++) {
        put(JAR_C + FILL_ORDER[i % JAR_W], FLOOR - 1 - Math.floor(i / JAR_W), 'o');
      }

      if (econ.owned.ladder) for (let r = 1; r <= FLOOR; r++) put(LADDER_C, r, '|-|', COLOR.SOFT);

      for (const d of this.drops) {
        const c = Math.round(d.x), r = Math.floor(d.y) + scroll;
        if (c < 0 || c >= COLS || d.y < 1 || d.y > FLOOR || r >= ROWS) continue;
        const i = r * COLS + c;
        if (screen.chars[i] !== 32) continue; // behind the jar
        screen.chars[i] = ORB;
        screen.fg[i] = d.spilt ? COLOR.DIM : COLOR.INK;
      }

      SLOT_ART.forEach((row, i) => put(SLOT.c, SLOT.r - 1 + i, row));
    }

    this.story().forEach(([text, color], i) => put(TEXT_C, 2 + i, text, color));
    if (flags.has('knocked') && !flags.has('peddler-met') && this.time % 3 < 1.5) {
      put(SLOT.c + 5, SLOT.r - 3, 'knock knock', COLOR.VOICE);
    }

    this.talk.overlay(screen, scroll);

    screen.clearRows(HUD_R, HUD_R);
    const hint = this.hint();
    if (hint) screen.write(TEXT_C, HUD_R, hint[0].slice(0, COLS - TEXT_C), hint[1]);

    if (this.hasSelection) {
      const { c0, r0, c1, r1 } = this.rect;
      for (let r = r0; r <= r1; r++) screen.inv.fill(1, r * COLS + c0, r * COLS + c1 + 1);
    } else if (this.time % 1 < 0.55) {
      screen.inv[this.caret.r * COLS + this.caret.c] = 1;
    }
  }
}

const count = (n) => (n === 1 ? '1 character' : `${n} characters`);

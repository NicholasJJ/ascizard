// Talking to people.
//
// In edit mode, ordinary letters typed onto the screen are speech. Each
// keystroke makes a little splash; when you stop (Enter, or a pause) the words
// fade and whoever you were talking to answers in a speech bubble, typed out a
// remark at a time. What they say comes from plain-text scripts in /dialogue
// (see README.md there): each character listens for keywords.
//
// After a few seconds of silence the keywords a character is listening for
// come up round them in thought bubbles, as a hint.
//
// Everything here is drawn in screen space, over the view: it is talk, not
// part of the world's text, so spells don't touch it.
import { COLS, VIEW_ROWS, COLOR } from '../config.js';
import { wrap, bubbleSize, placeBubble, drawBubble } from '../ascii/bubble.js';
import { parseScript, matchTopic } from './parse.js';

// every script file, by character id (its file name)
const FILES = import.meta.glob('/dialogue/*.txt', { as: 'raw', eager: true });

const SPEAKABLE = /^[a-z0-9 .,!?'-]$/i;
const SEND_AFTER = 2.4; // seconds without a keystroke before your words are said (Enter says them at once)
const HEAR_RANGE = 14; // metres
const NEAR_RANGE = 7; // someone this close is who you are talking to even if you typed elsewhere
const REPLY_DELAY = 0.45;
const TYPE_SPEED = 34; // characters per second of a reply
const REPLY_WIDTH = 38;
const REPLY_ROWS = 16; // as tall as a speech bubble gets: after that the top of it scrolls away
const BEAT = 0.55; // pause between one remark and the next
const YOUR_HOLD = 0.5, FADE = 1.3;
const HINT_AFTER = 3.5; // seconds of silence before keywords start to come up
const HINT_EVERY = 1.3;
const HINT_LIFE = 7;
const HINTS = 3; // most of them up at once
// where a hint's bubble may go, measured from whoever is thinking it to the bubble's near corner:
// [columns, rows up], to the left of them if negative. The first one that is free is used.
const HINT_SLOTS = [[2, 5], [-2, 5], [4, 9], [-4, 9], [14, 6], [-14, 6], [0, 13], [8, 2], [-8, 2]];

export class Dialogue {
  constructor(game) {
    this.game = game;
    this.scripts = new Map();
    for (const [path, text] of Object.entries(FILES)) {
      const id = path.split('/').pop().replace(/\.txt$/, '');
      this.scripts.set(id, parseScript(text, id));
    }
    this.memory = new Map(); // entity id -> Map(topic -> times heard)
    this.draft = null; // what you are typing: { c, r, rows: [string], idle }
    this.lines = []; // what you said, fading: { c, r, text, t }
    this.bubbles = new Map(); // entity -> what they are saying (see _speak)
    this.sparks = []; // the splash from each keystroke
    this.hints = []; // keywords in thought bubbles: { ent, text, w, dc, dr, phase, age, life }
    this.partner = null; // who answered last
    this.silence = 0;
    this.hintTimer = 0;
    this.hintIndex = 0;
  }

  // ---- typing --------------------------------------------------------------

  speakable(ch) {
    return SPEAKABLE.test(ch);
  }

  /** Is the caret sitting at the end of what is being typed? */
  draftEndsAt(caret) {
    const d = this.draft;
    if (!d) return false;
    const last = d.rows.length - 1;
    return caret.r === d.r + last && caret.c === d.c + d.rows[last].length;
  }

  /** Type one character of speech at the caret. Returns where the caret goes next. */
  type(ch, caret) {
    if (this.draft && !this.draftEndsAt(caret)) this.send(); // the caret was moved: that was a finished thought
    if (!this.draft) {
      if (ch === ' ') return null;
      this.draft = { c: Math.min(caret.c, COLS - 12), r: caret.r, rows: [''], idle: 0 };
      this.lines = this.lines.filter((l) => Math.abs(l.r - caret.r) > 1); // the last thing said makes way
    }
    const d = this.draft;
    d.idle = 0;
    let last = d.rows.length - 1;
    if (d.c + d.rows[last].length >= COLS - 1) {
      // out of room: carry on underneath
      if (d.r + last + 1 >= VIEW_ROWS) this._scroll(1);
      d.rows.push('');
      last++;
    }
    d.rows[last] += ch;
    const c = d.c + d.rows[last].length, r = d.r + last;
    if (ch !== ' ') this._splash(c - 1, r);
    this.silence = 0;
    return { c, r };
  }

  /** Take back the last character. Returns where the caret goes. */
  backspace() {
    const d = this.draft;
    if (!d) return null;
    d.idle = 0;
    let last = d.rows.length - 1;
    if (d.rows[last] === '' && last > 0) { d.rows.pop(); last--; }
    d.rows[last] = d.rows[last].slice(0, -1);
    const caret = { c: d.c + d.rows[last].length, r: d.r + last };
    if (d.rows.length === 1 && d.rows[0] === '') this.draft = null;
    return caret;
  }

  /** A keystroke's splash: three flecks thrown up and out from the character. */
  _splash(c, r) {
    for (const dir of [-1, 0, 1]) {
      this.sparks.push({
        x: c + 0.5, y: r, dir,
        vx: dir * (6 + Math.random() * 4), vy: -(5 + Math.random() * 3),
        life: 0.3 + Math.random() * 0.14, age: 0,
      });
    }
  }

  // ---- saying it, and being answered -----------------------------------------

  /** Say what has been typed. */
  send() {
    const d = this.draft;
    if (!d) return;
    this.draft = null;
    const text = d.rows.join('').trim();
    if (!text) return;
    d.rows.forEach((row, i) => this.lines.push({ c: d.c, r: d.r + i, text: row, t: 0 }));
    this._caretTo(d.c, d.r); // the next thing you say goes where this was
    if (this.game.hear?.(text)) return; // (a scene may be listening for something itself: where to sail to)
    const listener = this._listener(d.c, d.c + d.rows[0].length, d.r);
    if (!listener) {
      this.game.say('Your words drift off. No one is close enough to hear.');
      return;
    }
    this.partner = listener;
    this.silence = 0;
    for (const h of this.hints) h.life = Math.min(h.life, h.age + 0.3); // the hints clear when talk starts
    this._speak(listener, this._reply(listener, text), [{ c0: d.c - 1, r0: d.r, c1: d.c + Math.max(d.rows[0].length, 16), r1: d.r + d.rows.length - 1 }]);
  }

  /**
   * Someone says some remarks, one after the other, in one bubble. Its place is
   * settled here, for all of it, so that it doesn't jump about as it fills.
   */
  _speak(ent, remarks, avoid = []) {
    const paras = remarks.map((line) => wrap(line, REPLY_WIDTH)).filter((rows) => rows.length);
    if (!paras.length) return;
    const all = paras.flat();
    const w = Math.max(...all.map((row) => row.length));
    const total = all.reduce((n, row) => n + row.length, 0);
    const full = Math.min(REPLY_ROWS, all.length + paras.length - 1);
    const at = this._mouth(ent);
    const size = bubbleSize(w, full);
    const spot = placeBubble(size, at, [...avoid, ...(this.game.keepClear ?? [])]);
    this.bubbles.set(ent, {
      paras, w, full, side: spot.side,
      dc: spot.c - at.c, dr: spot.r - at.r, // from whoever is speaking to the bubble's corner
      n: 0, shown: 0, wait: REPLY_DELAY, // how many remarks are done, how much of the next has been said, and the pause before it
      state: 'typing', t: 0, hold: 3 + total * 0.055,
    });
  }

  _caretTo(c, r) {
    const { editor } = this.game;
    if (this.game.mode !== 'edit') return;
    editor.anchor = null;
    editor.caret = { c: Math.min(c, COLS - 1), r: Math.max(0, Math.min(VIEW_ROWS - 1, r)) };
  }

  /** The point on screen someone's words come from, in cells. Someone out of view speaks from the edge of it. */
  _mouth(ent) {
    const { view, player } = this.game;
    const v = ent.voiceAt, t = ent.body.translation();
    const p = v ? { x: v.x, y: v.y + 0.14, z: v.z } : { x: t.x, y: t.y + (ent.box ? ent.box.max.y : 1.6) + 0.08, z: t.z };
    const at = view.project(p);
    if (at && at.c >= 0 && at.c < COLS && at.r >= -3 && at.r < VIEW_ROWS) return at;
    const m = view.camera.matrixWorld.elements, e = player.eye;
    const right = (p.x - e.x) * m[0] + (p.y - e.y) * m[1] + (p.z - e.z) * m[2];
    return { c: right < 0 ? 0 : COLS - 1, r: at ? Math.max(8, Math.min(VIEW_ROWS - 4, at.r)) : VIEW_ROWS / 2, depth: 1 };
  }

  /** Move what is being typed up, to make room at the bottom. */
  _scroll(n) {
    for (const line of this.lines) line.r -= n;
    this.lines = this.lines.filter((line) => line.r >= 0);
    if (this.draft) this.draft.r -= n;
  }

  /** Everyone who can be talked to, with where they are on screen. */
  _talkers() {
    const { view, world, player } = this.game;
    const out = [];
    const eye = player.eye;
    for (const ent of world.entities.values()) {
      if (!ent.talk || !ent.body) continue;
      // someone heard but not seen (through a hole in a wall) is spoken to where their voice comes from
      const v = ent.voiceAt;
      const p = v ? { x: v.x, y: v.y - 0.15, z: v.z } : ent.body.translation();
      const dist = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
      if (dist > HEAR_RANGE) continue;
      const height = v ? 0.3 : ent.box ? ent.box.max.y : 1.6;
      const top = view.project({ x: p.x, y: p.y + height, z: p.z });
      const foot = view.project({ x: p.x, y: p.y, z: p.z });
      if (!top || !foot || top.c < 0 || top.c >= COLS || top.r >= VIEW_ROWS || foot.r < 0) continue;
      // roughly how wide they are on screen: a third of their height, and a column is half a row
      const half = Math.max(1, (foot.r - top.r) * 0.33);
      out.push({ ent, dist, c: top.c, c0: top.c - half, c1: top.c + half, top: top.r, bottom: foot.r });
    }
    return out;
  }

  /**
   * Who hears words typed on row r from column c0 to c1: whoever the words are
   * nearest on screen (nearer people winning close calls), or failing that
   * whoever is standing closest.
   */
  _listener(c0, c1, r) {
    let best = null, bestScore = 12;
    let near = null, nearDist = NEAR_RANGE;
    for (const t of this._talkers()) {
      // gap between the words and the person's outline, in rows (a column is half a row wide)
      const dx = Math.max(0, t.c0 - c1, c0 - t.c1) / 2, dy = Math.max(0, t.top - r, r - t.bottom);
      const score = Math.hypot(dx, dy) + t.dist * 0.2;
      if (score < bestScore) { best = t.ent; bestScore = score; }
      if (t.dist < nearDist) { near = t.ent; nearDist = t.dist; }
    }
    return best ?? near;
  }

  /** Topics a character will respond to right now. */
  _available(script) {
    const flags = this.game.flags;
    return script.topics.filter((t) => t.needs.every((f) => (f.startsWith('!') ? !flags.has(f.slice(1)) : flags.has(f))));
  }

  /** What a character says back: a list of lines of speech. */
  _reply(ent, text) {
    const script = this.scripts.get(ent.talk);
    if (!script) return ['...'];
    const heard = this.memory.get(ent.id) ?? this.memory.set(ent.id, new Map()).get(ent.id);
    const topic = matchTopic(this._available(script), text) ?? script.fallback;
    const n = heard.get(topic) ?? 0;
    heard.set(topic, n + 1);
    let lines;
    if (topic !== script.fallback) {
      this.game.flags.add(`${script.id}.${topic.keywords[0]}`);
      for (const f of topic.sets) this.game.flags.add(f);
      // later answers stick on the last one; the fallback goes round and round
      lines = topic.responses[Math.min(n, topic.responses.length - 1)];
    } else {
      lines = topic.responses[n % topic.responses.length];
    }
    // someone who does more than talk (a shopkeeper) can change what is said: see page/Home.js
    return ent.respond?.(topic, lines, text) ?? lines;
  }

  // ---- keyword hints ------------------------------------------------------------

  /** Who the hints rise from: whoever you last spoke to if still about, else someone standing close. */
  _focus() {
    const talkers = this._talkers();
    const partner = talkers.find((t) => t.ent === this.partner);
    if (partner) return partner;
    this.partner = null;
    let near = null;
    for (const t of talkers) if (t.dist < NEAR_RANGE && (!near || t.dist < near.dist)) near = t;
    return near;
  }

  _hint(focus) {
    const script = this.scripts.get(focus.ent.talk);
    if (!script) return;
    const heard = this.memory.get(focus.ent.id);
    const open = this._available(script).filter((t) => !t.hidden);
    // things not yet talked about first
    const fresh = open.filter((t) => !heard?.get(t));
    const up = new Set(this.hints.map((h) => h.text));
    const pool = (fresh.length ? fresh : open).filter((t) => !up.has(t.keywords[0]));
    if (!pool.length || this.hints.length >= HINTS) return;
    const text = pool[this.hintIndex++ % pool.length].keywords[0];
    const { w, h } = bubbleSize(text.length, 1);
    const at = this._mouth(focus.ent);
    const taken = [...(this.game.keepClear ?? []), ...this.hints.map((o) => this._hintBox(o, at))];
    for (const [ent, b] of this.bubbles) taken.push(this._bubbleBox(ent, b));
    for (const [dx, up] of HINT_SLOTS) {
      const hint = { ent: focus.ent, text, w, dc: dx < 0 ? dx - w : dx === 0 ? -w / 2 : dx, dr: -up, phase: Math.random() * 6.28, age: 0, life: HINT_LIFE };
      const box = this._hintBox(hint, at);
      if (box.c0 < 0 || box.c1 >= COLS || box.r0 < 0 || box.r0 + h > VIEW_ROWS) continue;
      if (taken.some((t) => box.c0 <= t.c1 && box.c1 >= t.c0 && box.r0 <= t.r1 && box.r1 >= t.r0)) continue;
      this.hints.push(hint);
      return;
    }
  }

  /** The cells a hint keeps to itself: its bubble, and the row either side that it bobs into. */
  _hintBox(h, at) {
    const c = Math.round(at.c + h.dc), r = Math.round(at.r + h.dr);
    return { c0: c, r0: r - 1, c1: c + h.w - 1, r1: r + 3 };
  }

  _bubbleBox(ent, b) {
    const at = this._mouth(ent);
    const { w, h } = bubbleSize(b.w, b.full);
    const c = Math.round(at.c + b.dc), r = Math.round(at.r + b.dr);
    return { c0: c, r0: r, c1: c + w - 1, r1: r + h - 1 };
  }

  // ---- per frame -------------------------------------------------------------------

  update(dt) {
    if (this.draft && (this.draft.idle += dt) >= SEND_AFTER) this.send();

    let talking = !!this.draft;
    for (const line of this.lines) line.t += dt;
    this.lines = this.lines.filter((l) => l.t < YOUR_HOLD + FADE);

    for (const [ent, b] of this.bubbles) {
      if (ent.removed) { this.bubbles.delete(ent); continue; }
      if (b.state === 'typing') {
        talking = true;
        if ((b.wait -= dt) > 0) continue;
        b.shown += TYPE_SPEED * dt;
        const length = b.paras[b.n].reduce((n, row) => n + row.length, 0);
        if (b.shown < length) continue;
        b.n++;
        b.shown = 0;
        b.wait = BEAT;
        if (b.n === b.paras.length) b.state = 'hold';
      } else if ((b.t += dt) >= b.hold) this.bubbles.delete(ent);
    }

    for (const s of this.sparks) {
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 22 * dt; // they fall back
    }
    this.sparks = this.sparks.filter((s) => s.age < s.life);

    for (const h of this.hints) h.age += dt;
    this.hints = this.hints.filter((h) => h.age < h.life && !h.ent.removed);

    // hints after a silence
    const focus = talking ? null : this._focus();
    this.silence = focus ? this.silence + dt : 0;
    if (!focus) for (const h of this.hints) h.life = Math.min(h.life, h.age + 0.3);
    if (focus && this.silence > HINT_AFTER && (this.hintTimer -= dt) <= 0) {
      this.hintTimer = HINT_EVERY;
      this._hint(focus);
    }
  }

  /** Who you are in conversation with, for the status line. */
  get partnerName() {
    return this.partner && !this.partner.removed ? this.partner.name : null;
  }

  /** Draw the hints, the splashes and the speech over the view. */
  overlay(screen) {
    const { chars, fg, cols } = screen;
    const put = (c, r, code, color) => {
      if (c < 0 || c >= cols || r < 0 || r >= VIEW_ROWS) return;
      chars[r * cols + c] = code;
      fg[r * cols + c] = color;
    };

    for (const h of this.hints) {
      const at = this._mouth(h.ent);
      const c = Math.round(at.c + h.dc), r = Math.round(at.r + h.dr + 0.62 * Math.sin(h.phase + h.age * 1.3));
      // it swells up out of a couple of puffs, and goes out the same way
      const left = h.life - h.age;
      if (h.age < 0.3 || left < 0.25) {
        const big = h.age < 0.3 ? h.age > 0.15 : left > 0.12;
        put(Math.round(at.c + (c + h.w / 2 - at.c) * (big ? 0.7 : 0.4)), Math.round(at.r + (r + 1 - at.r) * (big ? 0.7 : 0.4)), big ? 79 : 111, COLOR.DIM);
        continue;
      }
      drawBubble(screen, { c, r, rows: [h.text], w: h.text.length, kind: 'thought', at, line: COLOR.DIM, color: COLOR.VOICE });
    }

    for (const s of this.sparks) {
      const f = s.age / s.life;
      const code = f < 0.4 ? (s.dir < 0 ? 92 : s.dir > 0 ? 47 : 124) : f < 0.75 ? 39 : 46; // \ | /  then '  then .
      put(Math.floor(s.x), Math.round(s.y), code, f < 0.4 ? COLOR.SOFT : f < 0.75 ? COLOR.DIM : COLOR.FAINT);
    }

    for (const [ent, b] of this.bubbles) {
      const typing = b.state === 'typing';
      const started = Math.min(b.paras.length, b.n + (typing && b.wait <= 0 ? 1 : 0));
      if (!started) continue;
      // as much as has been said so far, remarks set apart by a blank row
      let rows = [];
      for (let i = 0; i < started; i++) {
        if (i) rows.push('');
        let n = i < b.n ? Infinity : Math.floor(b.shown);
        for (const row of b.paras[i]) { rows.push(row.slice(0, Math.max(0, n))); n -= row.length; }
      }
      rows = rows.slice(-REPLY_ROWS);
      const at = this._mouth(ent);
      const { w, h } = bubbleSize(b.w, b.full);
      const c = Math.max(0, Math.min(COLS - w, Math.round(at.c + b.dc)));
      let r = Math.max(0, Math.min(VIEW_ROWS - h, Math.round(at.r + b.dr)));
      if (b.side === 'above') r += b.full - rows.length; // it grows away from them, so its tail stays put
      const going = b.state === 'hold' && b.hold - b.t < 0.5;
      drawBubble(screen, { c, r, rows, w: b.w, at, side: b.side, color: going ? COLOR.DIM : COLOR.VOICE, line: going ? COLOR.FAINT : COLOR.SOFT });
    }

    for (const line of this.lines) {
      const t = line.t - YOUR_HOLD;
      const color = t < 0 ? COLOR.INK : t < FADE / 3 ? COLOR.SOFT : t < (2 * FADE) / 3 ? COLOR.DIM : COLOR.FAINT;
      for (let i = 0; i < line.text.length; i++) put(line.c + i, line.r, line.text.charCodeAt(i), color);
    }
    if (this.draft) {
      this.draft.rows.forEach((row, k) => {
        for (let i = 0; i < row.length; i++) put(this.draft.c + i, this.draft.r + k, row.charCodeAt(i), COLOR.INK);
      });
    }
  }
}

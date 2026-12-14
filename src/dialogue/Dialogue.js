// Talking to people.
//
// In edit mode, ordinary letters typed onto the screen are speech. Each
// keystroke makes a little splash; when you stop (Enter, or a pause) the words
// fade and whoever you were talking to answers on the lines beneath, typed out,
// like a chain of text messages. What they say comes from plain-text scripts in
// /dialogue (see README.md there): each character listens for keywords.
//
// After a few seconds of silence the keywords a character is listening for
// drift up from them like smoke, as a hint.
//
// Everything here is drawn in screen space, over the view: it is talk, not
// part of the world's text, so spells don't touch it.
import { COLS, VIEW_ROWS, COLOR } from '../config.js';
import { parseScript, matchTopic } from './parse.js';

// every script file, by character id (its file name)
const FILES = import.meta.glob('/dialogue/*.txt', { as: 'raw', eager: true });

const SPEAKABLE = /^[a-z0-9 .,!?'-]$/i;
const SEND_AFTER = 2.4; // seconds without a keystroke before your words are said (Enter says them at once)
const HEAR_RANGE = 14; // metres
const NEAR_RANGE = 7; // someone this close is who you are talking to even if you typed elsewhere
const REPLY_DELAY = 0.45;
const TYPE_SPEED = 34; // characters per second of a reply
const REPLY_WIDTH = 46;
const YOUR_HOLD = 0.5, FADE = 1.3;
const WISP_AFTER = 3.5; // seconds of silence before keywords start to rise
const WISP_EVERY = 1.8; // far enough apart that one word has risen clear before the next starts
const WISP_LIFE = 5.5;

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
    this.lines = []; // speech on screen: { who, c, r, text, delay, shown, state, t, hold }
    this.sparks = []; // the splash from each keystroke
    this.wisps = []; // keyword hints
    this.partner = null; // who answered last
    this.silence = 0;
    this.wispTimer = 0;
    this.wispIndex = 0;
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
    d.rows.forEach((row, i) => {
      this.lines.push({ who: 'you', c: d.c, r: d.r + i, text: row, delay: 0, shown: row.length, state: 'hold', t: 0, hold: YOUR_HOLD });
    });
    const below = d.r + d.rows.length;
    const listener = this._listener(d.c, d.c + d.rows[0].length, d.r);
    if (!listener) {
      this.game.say('Your words drift off. No one is close enough to hear.');
      this._caretTo(d.c, below);
      return;
    }
    this.partner = listener;
    this.silence = 0;
    for (const w of this.wisps) w.life = Math.min(w.life, w.age + 0.6); // the hints clear when talk starts

    // lay the reply out underneath, wrapped, and type it line after line
    const c = Math.min(d.c, COLS - 34);
    const width = Math.min(REPLY_WIDTH, COLS - 1 - c);
    const rows = this._reply(listener, text).flatMap((line) => wrap(line, width));
    let r = below;
    const overflow = r + rows.length - (VIEW_ROWS - 1);
    if (overflow > 0) { this._scroll(overflow); r -= overflow; }
    for (const old of this.lines) if (old.who === 'them' && old.state !== 'fade') old.hold = Math.min(old.hold, old.t + 1.5);
    let delay = REPLY_DELAY;
    const total = rows.reduce((n, row) => n + row.length, 0);
    for (const row of rows) {
      this.lines.push({ who: 'them', c, r: r++, text: row, delay, shown: 0, state: 'typing', t: 0, hold: 3 + total * 0.055 });
      delay += row.length / TYPE_SPEED + 0.12;
    }
    this._caretTo(d.c, r); // your next line goes under theirs
  }

  _caretTo(c, r) {
    const { editor } = this.game;
    if (this.game.mode !== 'edit') return;
    if (r > VIEW_ROWS - 1) { this._scroll(r - (VIEW_ROWS - 1)); r = VIEW_ROWS - 1; }
    editor.anchor = null;
    editor.caret = { c: Math.min(c, COLS - 1), r };
  }

  /** Move the whole conversation up to make room at the bottom. */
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

  _wisp(focus) {
    const script = this.scripts.get(focus.ent.talk);
    if (!script) return;
    const heard = this.memory.get(focus.ent.id);
    const open = this._available(script).filter((t) => !t.hidden);
    // things not yet talked about first
    const fresh = open.filter((t) => !heard?.get(t));
    const pool = fresh.length ? fresh : open;
    if (!pool.length || this.wisps.length >= 4) return;
    const i = this.wispIndex++;
    const word = pool[i % pool.length].keywords[0];
    const side = i % 2 ? 1 : -1; // alternately to the left and right of them
    this.wisps.push({
      text: word,
      x: focus.c - word.length / 2 + side * (2 + Math.random() * 5),
      y: focus.top - 0.5,
      vy: -(1.5 + Math.random() * 0.3),
      phase: Math.random() * 6.28,
      age: 0,
      life: WISP_LIFE,
    });
  }

  // ---- per frame -------------------------------------------------------------------

  update(dt) {
    if (this.draft && (this.draft.idle += dt) >= SEND_AFTER) this.send();

    let talking = !!this.draft;
    for (const line of this.lines) {
      if (line.state === 'typing') {
        talking = true;
        if ((line.delay -= dt) > 0) continue;
        line.shown += TYPE_SPEED * dt;
        if (line.shown >= line.text.length) { line.shown = line.text.length; line.state = 'hold'; line.t = 0; }
      } else if (line.state === 'hold') {
        if ((line.t += dt) >= line.hold) { line.state = 'fade'; line.t = 0; }
      } else {
        line.t += dt;
      }
    }
    this.lines = this.lines.filter((l) => !(l.state === 'fade' && l.t >= FADE));

    for (const s of this.sparks) {
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 22 * dt; // they fall back
    }
    this.sparks = this.sparks.filter((s) => s.age < s.life);

    for (const w of this.wisps) {
      w.age += dt;
      w.y += w.vy * dt;
      w.vy *= 1 - 0.12 * dt; // slowing as it rises
    }
    this.wisps = this.wisps.filter((w) => w.age < w.life && w.y > -1);

    // hints after a silence
    const focus = talking ? null : this._focus();
    this.silence = focus ? this.silence + dt : 0;
    if (focus && this.silence > WISP_AFTER && (this.wispTimer -= dt) <= 0) {
      this.wispTimer = WISP_EVERY;
      this._wisp(focus);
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

    for (const w of this.wisps) {
      const f = 1 - w.age / w.life;
      const color = w.age < 0.25 || f < 0.3 ? COLOR.FAINT : f < 0.6 ? COLOR.DIM : COLOR.SOFT;
      const drift = Math.sin(w.phase + w.age * 1.1) * 1.6; // the whole word sways...
      for (let i = 0; i < w.text.length; i++) {
        // ...and bends in one slow arc along its length, so it stays readable
        const curl = Math.sin(w.phase + w.age * 1.2 + i * 0.3) * Math.min(0.62, 0.15 + w.age * 0.12);
        put(Math.round(w.x + drift + i), Math.round(w.y + curl), w.text.charCodeAt(i), color);
      }
    }

    for (const s of this.sparks) {
      const f = s.age / s.life;
      const code = f < 0.4 ? (s.dir < 0 ? 92 : s.dir > 0 ? 47 : 124) : f < 0.75 ? 39 : 46; // \ | /  then '  then .
      put(Math.floor(s.x), Math.round(s.y), code, f < 0.4 ? COLOR.SOFT : f < 0.75 ? COLOR.DIM : COLOR.FAINT);
    }

    for (const line of this.lines) {
      if (line.state === 'typing' && line.delay > 0) continue;
      let color = line.who === 'you' ? COLOR.INK : COLOR.VOICE;
      if (line.state === 'fade') color = line.t < FADE / 3 ? COLOR.SOFT : line.t < (2 * FADE) / 3 ? COLOR.DIM : COLOR.FAINT;
      const n = Math.floor(line.shown);
      for (let i = 0; i < n; i++) put(line.c + i, line.r, line.text.charCodeAt(i), color);
    }
    if (this.draft) {
      this.draft.rows.forEach((row, k) => {
        for (let i = 0; i < row.length; i++) put(this.draft.c + i, this.draft.r + k, row.charCodeAt(i), COLOR.INK);
      });
    }
  }
}

/** Break a line of speech into rows no wider than `width`. */
function wrap(text, width) {
  const rows = [];
  let row = '';
  for (const word of text.split(/\s+/)) {
    if (row && row.length + 1 + word.length > width) { rows.push(row); row = word; }
    else row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  return rows;
}

// Talking on the flat page: the same convention as in the 3D world (see
// dialogue/Dialogue.js) - letters typed at the caret are speech, Enter or a
// pause says them, and the answer is typed out underneath - but with one fixed
// listener, whose voice comes from a spot on the page rather than from a body
// in the world. Scripts are the same /dialogue/*.txt files.
import { COLOR } from '../config.js';
import { matchTopic } from '../dialogue/parse.js';

const SPEAKABLE = /^[a-z0-9 .,!?'-]$/i;
const SEND_AFTER = 2.4; // seconds without a keystroke before your words are said
const REPLY_DELAY = 0.45;
const TYPE_SPEED = 34; // characters per second of a reply
const REPLY_WIDTH = 46;
const YOUR_HOLD = 0.5, FADE = 1.3;
const WISP_AFTER = 3.5, WISP_EVERY = 1.8, WISP_LIFE = 5.5;

export class Talk {
  /**
   * @param script   a parsed dialogue script
   * @param flags    Set shared with the rest of the game
   * @param source   { c, r }: where on the page the voice comes from (hints rise from here)
   * @param respond  (topic, lines, said) => lines | null: lets the host change what is answered (a purchase, say);
   *                 `lines` is what the script alone would have said
   * @param replyAt  { c, r }: where the answers are typed out. On the page the voice always comes
   *                 from the same place, rather than answering under your words as in the 3D world.
   *                 `source`, `replyAt` and the hints are in page coordinates: overlay() is told how
   *                 far the page has been scrolled.
   * @param moveCaret (c, r) => void
   */
  constructor({ script, flags, cols, rows, source, replyAt, respond, moveCaret, unheard }) {
    // unheard(text): called when something is said and no one is listening
    Object.assign(this, { script, flags, cols, rows, source, replyAt, respond, moveCaret, unheard });
    this.heard = new Map(); // first keyword of a topic -> times heard
    this.listening = false; // is anyone there to answer?
    this.draft = null; // { c, r, rows: [string], idle }
    this.lines = []; // { who, c, r, text, delay, shown, state, t, hold }
    this.wisps = [];
    this.silence = 0;
    this.wispTimer = 0;
    this.wispIndex = 0;
  }

  speakable(ch) { return SPEAKABLE.test(ch); }

  draftEndsAt(caret) {
    const d = this.draft;
    if (!d) return false;
    const last = d.rows.length - 1;
    return caret.r === d.r + last && caret.c === d.c + d.rows[last].length;
  }

  /** Type one character of speech at the caret. Returns where the caret goes next. */
  type(ch, caret) {
    if (this.draft && !this.draftEndsAt(caret)) this.send();
    if (!this.draft) {
      if (ch === ' ') return null;
      this.draft = { c: Math.min(caret.c, this.cols - 12), r: caret.r, rows: [''], idle: 0 };
    }
    const d = this.draft;
    d.idle = 0;
    let last = d.rows.length - 1;
    if (d.c + d.rows[last].length >= this.cols - 1) {
      if (d.r + last + 1 >= this.rows) this._scroll(1);
      d.rows.push('');
      last++;
    }
    d.rows[last] += ch;
    this.silence = 0;
    return { c: d.c + d.rows[last].length, r: d.r + last };
  }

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

  /** Say what has been typed. Returns what was said (or null). */
  send() {
    const d = this.draft;
    if (!d) return null;
    this.draft = null;
    const text = d.rows.join('').trim();
    if (!text) return null;
    d.rows.forEach((row, i) => {
      this.lines.push({ who: 'you', c: d.c, r: d.r + i, text: row, delay: 0, shown: row.length, state: 'hold', t: 0, hold: YOUR_HOLD });
    });
    // your next words go where these began: the answer is over by the voice
    this.moveCaret(d.c, d.r);
    if (!this.listening) { this.unheard?.(text); return text; }

    this.silence = 0;
    for (const w of this.wisps) w.life = Math.min(w.life, w.age + 0.6);
    const { c, r } = this.replyAt;
    const rows = this._reply(text).flatMap((line) => wrap(line, Math.min(REPLY_WIDTH, this.cols - 1 - c)));
    this.lines = this.lines.filter((line) => line.who !== 'them'); // one answer at a time
    let delay = REPLY_DELAY;
    const total = rows.reduce((n, row) => n + row.length, 0);
    rows.forEach((row, k) => {
      this.lines.push({ who: 'them', c, r: r + k, text: row, delay, shown: 0, state: 'typing', t: 0, hold: 4 + total * 0.07 });
      delay += row.length / TYPE_SPEED + 0.12;
    });
    return text;
  }

  _scroll(n) {
    for (const line of this.lines) if (line.who === 'you') line.r -= n;
    this.lines = this.lines.filter((line) => line.r >= 0);
    if (this.draft) this.draft.r -= n;
  }

  _available() {
    const { flags } = this;
    return this.script.topics.filter((t) => t.needs.every((f) => (f.startsWith('!') ? !flags.has(f.slice(1)) : flags.has(f))));
  }

  _reply(text) {
    const { script } = this;
    const topic = matchTopic(this._available(), text) ?? script.fallback;
    const key = topic.keywords[0];
    const n = this.heard.get(key) ?? 0;
    this.heard.set(key, n + 1);
    let lines;
    if (topic === script.fallback) {
      lines = topic.responses[n % topic.responses.length];
    } else {
      this.flags.add(`${script.id}.${key}`);
      for (const f of topic.sets) this.flags.add(f);
      lines = topic.responses[Math.min(n, topic.responses.length - 1)];
    }
    return this.respond?.(topic, lines, text) ?? lines;
  }

  _wisp() {
    const open = this._available().filter((t) => !t.hidden);
    const fresh = open.filter((t) => !this.heard.get(t.keywords[0]));
    const pool = fresh.length ? fresh : open;
    if (!pool.length || this.wisps.length >= 4) return;
    const i = this.wispIndex++;
    const word = pool[i % pool.length].keywords[0];
    const side = i % 2 ? 1 : -1;
    this.wisps.push({
      text: word,
      x: this.source.c - word.length / 2 + side * (2 + Math.random() * 5),
      y: this.source.r - 1.5,
      vy: -(1.5 + Math.random() * 0.3),
      phase: Math.random() * 6.28,
      age: 0,
      life: WISP_LIFE,
    });
  }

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

    for (const w of this.wisps) {
      w.age += dt;
      w.y += w.vy * dt;
      w.vy *= 1 - 0.12 * dt;
    }
    this.wisps = this.wisps.filter((w) => w.age < w.life && w.y > -1);

    const hinting = this.listening && !talking;
    this.silence = hinting ? this.silence + dt : 0;
    if (hinting && this.silence > WISP_AFTER && (this.wispTimer -= dt) <= 0) {
      this.wispTimer = WISP_EVERY;
      this._wisp();
    }
  }

  /** @param scroll rows the page has been scrolled down by: the voice and its hints move with the page */
  overlay(screen, scroll = 0) {
    const { chars, fg, cols } = screen;
    const put = (c, r, code, color) => {
      if (c < 0 || c >= cols || r < 0 || r >= this.rows) return;
      chars[r * cols + c] = code;
      fg[r * cols + c] = color;
    };
    for (const w of this.wisps) {
      const f = 1 - w.age / w.life;
      const color = w.age < 0.25 || f < 0.3 ? COLOR.FAINT : f < 0.6 ? COLOR.DIM : COLOR.SOFT;
      const drift = Math.sin(w.phase + w.age * 1.1) * 1.6;
      for (let i = 0; i < w.text.length; i++) {
        const curl = Math.sin(w.phase + w.age * 1.2 + i * 0.3) * Math.min(0.62, 0.15 + w.age * 0.12);
        put(Math.round(w.x + drift + i), Math.round(w.y + curl) + scroll, w.text.charCodeAt(i), color);
      }
    }
    for (const line of this.lines) {
      if (line.state === 'typing' && line.delay > 0) continue;
      let color = line.who === 'you' ? COLOR.INK : COLOR.VOICE;
      if (line.state === 'fade') color = line.t < FADE / 3 ? COLOR.SOFT : line.t < (2 * FADE) / 3 ? COLOR.DIM : COLOR.FAINT;
      const n = Math.floor(line.shown);
      const r = line.who === 'them' ? line.r + scroll : line.r;
      for (let i = 0; i < n; i++) put(line.c + i, r, line.text.charCodeAt(i), color);
    }
    if (this.draft) {
      this.draft.rows.forEach((row, k) => {
        for (let i = 0; i < row.length; i++) put(this.draft.c + i, this.draft.r + k, row.charCodeAt(i), COLOR.INK);
      });
    }
  }
}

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

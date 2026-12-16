// Small effects that live in the world but are drawn straight into the text:
// sparks, flames, smoke, and numbers that float up off whatever was hurt.
// They are never part of the world's text, so spells can't touch them.
import { COLOR, COLS, VIEW_ROWS } from '../config.js';
import { wrap, bubbleSize, drawBubble } from '../ascii/bubble.js';

const MAX = 600;
const EARSHOT = 22; // metres within which speech can be made out
const SPEECH_WIDTH = 28;

export class Fx {
  constructor(game) {
    this.game = game;
    this.bits = []; // { x, y, z, vx, vy, vz, life, ch, color, drag, fall }
    this.words = []; // { x, y, z, text, color, life }
    this.speech = new Map(); // ent -> { text, t, life, height }: what a creature is saying out loud
  }

  /** One character drifting through the world. */
  bit(p, ch, color = COLOR.INK, life = 0.6, v = null, drag = 0, fall = 0) {
    if (this.bits.length >= MAX) this.bits.shift();
    this.bits.push({ x: p.x, y: p.y, z: p.z, vx: v?.x ?? 0, vy: v?.y ?? 0, vz: v?.z ?? 0, life, ch: ch.charCodeAt(0), color, drag, fall });
  }

  /** A puff of characters thrown outwards from a point. */
  burst(p, chars, color, n = 8, speed = 2.5, life = 0.5) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, s = Math.sqrt(1 - u * u) * speed * (0.4 + Math.random() * 0.6);
      this.bit(p, chars[i % chars.length], color, life * (0.6 + Math.random() * 0.6), { x: Math.cos(a) * s, y: u * speed * 0.6 + 1, z: Math.sin(a) * s }, 2);
    }
  }

  /** A short piece of text that floats up from a point (damage numbers). */
  word(p, text, color = COLOR.DANGER, life = 1.1) {
    this.words.push({ x: p.x, y: p.y, z: p.z, text, color, life });
    if (this.words.length > 40) this.words.shift();
  }

  /**
   * A creature says something out loud: a bubble over its head, typed out as
   * it is spoken. Anyone in earshot "hears" it - that is, sees it - even
   * through a wall, where it comes out faint.
   */
  say(ent, text, height = 1.6) {
    const rows = wrap(text, SPEECH_WIDTH);
    this.speech.set(ent, { rows, w: Math.max(...rows.map((r) => r.length)), t: 0, life: 1.8 + text.length * 0.06, height });
  }

  hush(ent) {
    this.speech.delete(ent);
  }

  update(dt) {
    for (const [ent, s] of this.speech) {
      s.t += dt;
      if (ent.removed || s.t > s.life) this.speech.delete(ent);
    }
    let k = 0;
    for (const b of this.bits) {
      if ((b.life -= dt) <= 0) continue;
      const f = Math.max(0, 1 - b.drag * dt);
      b.vx *= f; b.vy = b.vy * f - b.fall * dt; b.vz *= f;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      this.bits[k++] = b;
    }
    this.bits.length = k;
    k = 0;
    for (const w of this.words) {
      if ((w.life -= dt) <= 0) continue;
      w.y += 0.7 * dt;
      this.words[k++] = w;
    }
    this.words.length = k;
  }

  /** Draw into the view rows, behind anything nearer. */
  overlay(screen) {
    const { view } = this.game;
    const { cols, rows } = view;
    const stride = screen.cols;
    for (const b of this.bits) {
      const at = view.project(b);
      if (!at) continue;
      const c = Math.floor(at.c), r = Math.floor(at.r);
      if (c < 0 || c >= cols || r < 0 || r >= rows) continue;
      if (at.depth > view.cellFar[r * cols + c] * 1.02 + 0.3) continue;
      screen.chars[r * stride + c] = b.ch;
      screen.fg[r * stride + c] = b.color;
    }
    const said = []; // where bubbles have been drawn: the next one keeps off them
    for (const [ent, s] of this.speech) {
      const t = ent.body.translation();
      const at = view.project({ x: t.x, y: t.y + s.height, z: t.z });
      if (!at || at.depth > EARSHOT || at.c < -12 || at.c > cols + 12 || at.r < -8 || at.r > rows + 4) continue;
      // out of sight (behind a wall): still heard, but muffled
      const cell = Math.max(0, Math.min(rows - 1, Math.floor(at.r))) * cols + Math.max(0, Math.min(cols - 1, Math.floor(at.c)));
      const hidden = at.depth > view.cellFar[cell] * 1.02 + 0.6;
      const { w, h } = bubbleSize(s.w, s.rows.length);
      // straight over its head, leaning inwards near the sides of the view
      const c = Math.max(0, Math.min(COLS - w, Math.round(at.c - w * (0.25 + (0.5 * at.c) / cols))));
      let r = Math.max(0, Math.min(VIEW_ROWS - h, Math.round(at.r) - 2 - h));
      for (const b of said) if (c < b.c + b.w && c + w > b.c && r < b.r + b.h + 1 && r + h + 1 > b.r) r = b.r - h - 1 >= 0 ? b.r - h - 1 : b.r + b.h + 1;
      said.push({ c, r, w, h });
      let n = Math.ceil(s.t * 32);
      const words = s.rows.map((row) => { const part = row.slice(0, Math.max(0, n)); n -= row.length; return part; });
      drawBubble(screen, { c, r, rows: words, w: s.w, at, broken: hidden, color: hidden ? COLOR.DIM : COLOR.VOICE, line: hidden ? COLOR.DIM : COLOR.SOFT });
    }
    for (const w of this.words) {
      const at = view.project(w);
      if (!at) continue;
      const r = Math.floor(at.r), c0 = Math.round(at.c - w.text.length / 2);
      if (r < 0 || r >= rows) continue;
      if (at.depth > view.cellFar[r * cols + Math.max(0, Math.min(cols - 1, Math.floor(at.c)))] * 1.02 + 1.5) continue;
      screen.write(c0, r, w.text, w.color);
    }
  }
}

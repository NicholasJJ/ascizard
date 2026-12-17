// Words put up in a box over the view, a page at a time, while the world waits:
// the peddler talking in the wizard's head, and the like. It is a game.menu
// (see main.js), so it has the keyboard and the mouse while it is up, and
// `pauses` holds the world still.
//
// The words come from a plain-text file (dialogue/popups/*.txt):
//   # a comment
//   who: the peddler, in your head      (the line over the box)
//   A paragraph. Blank lines between paragraphs.
//   ---                                 (a new page)
import { COLS, VIEW_ROWS, COLOR } from '../config.js';
import { wrap } from '../ascii/bubble.js';

const W = 74; // the box's width, edge to edge
const TEXT_W = W - 6;

/** Read a popup file: { who, pages: [[line, ...], ...] }, each page already wrapped to fit. */
export function parsePopup(raw) {
  let who = '';
  const pages = [[]];
  let para = [];
  const flush = () => {
    if (!para.length) return;
    const page = pages[pages.length - 1];
    if (page.length) page.push('');
    page.push(...wrap(para.join(' '), TEXT_W));
    para = [];
  };
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('#')) continue;
    if (!who && /^who:/.test(t)) { who = t.slice(4).trim(); continue; }
    if (t === '---') { flush(); pages.push([]); continue; }
    if (!t) { flush(); continue; }
    para.push(t);
  }
  flush();
  return { who, pages: pages.filter((p) => p.length) };
}

export class Popup {
  /** text: what parsePopup() gives. done: called when the last page is put away. */
  constructor(text, done) {
    this.who = text.who;
    this.pages = text.pages;
    this.page = 0;
    this.done = done;
    this.pauses = true;
    this.t = 0;
  }

  next() {
    if (this.t < 0.3) return; // (a key already down when it came up doesn't skip the first page)
    const all = this.pages[this.page].reduce((n, line) => n + line.length + 4, 0);
    if (this.t * 90 < all) { this.t = all / 90; return; } // (still being typed out: the first press shows it all)
    if (++this.page < this.pages.length) { this.t = 0; return; }
    this.done?.();
  }

  key(e) {
    if (['Enter', 'Space', 'KeyE', 'KeyF', 'ArrowRight', 'ArrowDown', 'Escape'].includes(e.code) && !e.repeat) this.next();
    return true; // (nothing else gets through while it is up)
  }

  mouse(at, down) { if (down) this.next(); }

  overlay(screen, dt) {
    this.t += dt;
    const lines = this.pages[this.page];
    const h = lines.length + 6, c0 = COLS - W - 2, r0 = Math.max(0, Math.round((VIEW_ROWS - h) / 2) - 1);
    for (let r = r0; r < r0 + h; r++) {
      const i0 = r * COLS + c0;
      screen.chars.fill(32, i0, i0 + W);
      screen.inv.fill(0, i0, i0 + W);
      screen.shade.fill(0, i0, i0 + W);
      const edge = r === r0 || r === r0 + h - 1;
      for (let c = 0; c < W; c++) {
        const side = c === 0 || c === W - 1;
        if (!edge && !side) continue;
        screen.chars[i0 + c] = (edge && side ? '+' : edge ? '~' : ':').charCodeAt(0);
        screen.fg[i0 + c] = COLOR.VOICE;
      }
    }
    if (this.who) screen.write(c0 + 3, r0, ` ${this.who} `, COLOR.VOICE);
    // typed out, as a voice in your head would be
    let left = Math.floor(this.t * 90);
    lines.forEach((line, k) => {
      const shown = line.slice(0, Math.max(0, left));
      left -= line.length + 4;
      screen.write(c0 + 3, r0 + 2 + k, shown, COLOR.INK);
    });
    const last = this.page === this.pages.length - 1;
    const more = `${this.page + 1}/${this.pages.length}   ${last ? 'Enter: done' : 'Enter: go on'}`;
    screen.write(c0 + W - 3 - more.length, r0 + h - 2, more, COLOR.SOFT);
  }
}

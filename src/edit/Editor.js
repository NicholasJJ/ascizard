// Edit mode: the screen behaves like a (very opinionated) text editor.
// A caret, a rectangular selection, and keys that cast spells on the text.
import { COLS, VIEW_ROWS } from '../config.js';
import { GLYPHS } from '../spells.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Editor {
  constructor(game) {
    this.game = game;
    this.caret = { c: COLS >> 1, r: VIEW_ROWS >> 1 };
    this.anchor = null; // other corner of the selection, if any
    this.dragging = false;
  }

  get rect() {
    const a = this.anchor ?? this.caret, b = this.caret;
    return { c0: Math.min(a.c, b.c), r0: Math.min(a.r, b.r), c1: Math.max(a.c, b.c), r1: Math.max(a.r, b.r) };
  }

  /** Which way the selection was dragged: +1 = left to right, -1 = right to left. */
  get sweep() {
    return this.anchor && this.caret.c < this.anchor.c ? -1 : 1;
  }

  get hasSelection() {
    return !!this.anchor && (this.anchor.c !== this.caret.c || this.anchor.r !== this.caret.r);
  }

  select(c0, r0, c1 = c0, r1 = r0) {
    this.anchor = { c: c0, r: r0 };
    this.caret = { c: c1, r: r1 };
  }

  _clampCell(cell) {
    return { c: clamp(cell.c, 0, COLS - 1), r: clamp(cell.r, 0, VIEW_ROWS - 1) };
  }

  mouseDown(cell) {
    this.caret = this._clampCell(cell);
    this.anchor = { ...this.caret };
    this.dragging = true;
  }

  mouseMove(cell) {
    if (this.dragging) this.caret = this._clampCell(cell);
  }

  mouseUp() {
    this.dragging = false;
    if (!this.hasSelection) this.anchor = null;
  }

  /** Drop the selection and put the caret at a cell. */
  _collapse(c, r) {
    this.anchor = null;
    this.dragging = false;
    this.caret = this._clampCell({ c, r });
  }

  _move(dc, dr, extend) {
    if (extend && !this.anchor) this.anchor = { ...this.caret };
    if (!extend) this.anchor = null;
    this.caret = this._clampCell({ c: this.caret.c + dc, r: this.caret.r + dr });
  }

  /** Returns true if the key was handled. */
  key(e) {
    const { spells, dialogue } = this.game;
    const step = e.altKey ? 5 : 1;
    switch (e.key) {
      case 'Escape': this.game.setMode('walk'); return true;
      case 'Enter': dialogue.send(); return true; // say what has been typed
      case 'ArrowLeft': this._move(-step, 0, e.shiftKey); return true;
      case 'ArrowRight': this._move(step, 0, e.shiftKey); return true;
      case 'ArrowUp': this._move(0, -step, e.shiftKey); return true;
      case 'ArrowDown': this._move(0, step, e.shiftKey); return true;
      case 'Home': this._move(-COLS, 0, e.shiftKey); return true;
      case 'End': this._move(COLS, 0, e.shiftKey); return true;
      case 'Backspace':
        if (dialogue.draftEndsAt(this.caret)) {
          // still typing a sentence: take back a letter rather than casting erase
          const at = dialogue.backspace();
          this._collapse(at.c, at.r);
          return true;
        }
      // falls through
      case 'Delete': {
        // As in a text file: deleting a selection leaves the caret where it
        // began; with no selection Backspace eats the cell to the left.
        const selected = this.hasSelection;
        if (!selected && e.key === 'Backspace' && this.caret.c > 0) this.caret.c--;
        const rect = this.rect;
        spells.erase(rect, selected ? this.sweep : e.key === 'Backspace' ? -1 : 1);
        this._collapse(rect.c0, rect.r0);
        return true;
      }
      case 'Tab': {
        const dir = e.shiftKey ? -1 : 1;
        const { c0, c1 } = this.rect;
        if ((dir < 0 && c0 === 0) || (dir > 0 && c1 === COLS - 1)) return true;
        const rect = this.rect;
        spells.indent(rect, c0, dir);
        // the selection goes, and the caret rides along with the text it is
        // pushing, as in any editor
        this._collapse(c0 + dir, rect.r0);
        return true;
      }
    }
    // Letters, digits and plain punctuation are speech; a collected glyph is a spell.
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !GLYPHS[e.key] && dialogue.speakable(e.key)) {
      const { c0, r0 } = this.rect;
      if (this.hasSelection) this._collapse(c0, r0);
      const next = dialogue.type(e.key, this.caret);
      if (next) this._collapse(next.c, next.r);
      return true;
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && e.key !== ' ') {
      const { c0, r0, c1, r1 } = this.rect;
      const cells = [];
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push({ c, r });
      // typing over a selection replaces it; either way the caret ends up after the new text
      if (spells.write(e.key, cells)) this._collapse(Math.min(c1 + 1, COLS - 1), r1);
      return true;
    }
    return false;
  }

  /** Mark the selection / caret in the screen's inverse-video layer. */
  overlay(screen, time) {
    screen.inv.fill(0);
    screen.invTone = 0;
    screen.invBox = null;
    if (this.game.mode !== 'edit') return;
    const { c0, r0, c1, r1 } = this.rect;
    if (this.hasSelection) {
      for (let r = r0; r <= r1; r++) screen.inv.fill(1, r * screen.cols + c0, r * screen.cols + c1 + 1);
      // The highlight pales as erasing it would take more of the magic the
      // player has, and is white once it would take all of it (or more).
      screen.invTone = this.game.selectionTone();
      screen.invBox = { c0, r0, c1, r1 };
    } else if (Math.floor(time * 2.5) % 2 === 0) {
      screen.inv[this.caret.r * screen.cols + this.caret.c] = 1;
    }
  }
}

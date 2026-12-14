// A fixed-size grid of characters drawn to a 2D canvas. Everything the player
// ever sees goes through this buffer: the 3D view, the HUD, and (later) any
// purely 2D Candy-Box-style scenes can all just write characters into it.
import { PALETTE } from '../config.js';

const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

export class AsciiScreen {
  constructor(canvas, cols, rows) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cols = cols;
    this.rows = rows;
    this.chars = new Uint16Array(cols * rows).fill(32);
    this.fg = new Uint8Array(cols * rows);
    this.inv = new Uint8Array(cols * rows); // 1 = inverse video (selection / caret)
    this.shade = new Uint8Array(cols * rows); // 1 = the paper is darkened here (shadow)
    // How pale the inverse-video background is: 0 = ink, 1 = white. The editor
    // uses it to show how much of the player's magic the selection would take.
    this.invTone = 0;
    this.invBox = null; // { c0, r0, c1, r1 }: outlined, so a selection that has gone white can still be seen
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const ctx = this.ctx;
    ctx.font = `100px ${FONT}`;
    const advance = ctx.measureText('M').width / 100; // em fraction per character
    const dpr = window.devicePixelRatio || 1;
    // cells are exactly twice as tall as wide
    const cellW = Math.min(window.innerWidth / this.cols, window.innerHeight / (this.rows * 2));
    this.cellW = cellW;
    this.cellH = cellW * 2;
    this.fontSize = cellW / advance;
    this.dpr = dpr;
    this.canvas.width = Math.round(cellW * this.cols * dpr);
    this.canvas.height = Math.round(this.cellH * this.rows * dpr);
    this.canvas.style.width = `${cellW * this.cols}px`;
    this.canvas.style.height = `${this.cellH * this.rows}px`;
  }

  /** Convert a mouse event to a cell (may be out of range). */
  cellAt(clientX, clientY) {
    const r = this.canvas.getBoundingClientRect();
    return {
      c: Math.floor(((clientX - r.left) / r.width) * this.cols),
      r: Math.floor(((clientY - r.top) / r.height) * this.rows),
    };
  }

  clearRows(r0, r1) {
    const a = r0 * this.cols, b = (r1 + 1) * this.cols;
    this.chars.fill(32, a, b);
    this.fg.fill(0, a, b);
    this.inv.fill(0, a, b);
    this.shade.fill(0, a, b);
  }

  write(c, r, text, color = 0) {
    for (let i = 0; i < text.length; i++) {
      const x = c + i;
      if (x < 0 || x >= this.cols) continue;
      this.chars[r * this.cols + x] = text.charCodeAt(i);
      this.fg[r * this.cols + x] = color;
    }
  }

  /** The grid as plain text (handy for debugging and tests). */
  text(r0 = 0, r1 = this.rows - 1) {
    const lines = [];
    for (let r = r0; r <= r1; r++) {
      lines.push(String.fromCharCode(...this.chars.subarray(r * this.cols, (r + 1) * this.cols)));
    }
    return lines.join('\n');
  }

  draw() {
    const { ctx, cols, rows, cellW, cellH, chars, fg, inv, shade } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PALETTE.paper;
    ctx.fillRect(0, 0, cellW * cols, cellH * rows);
    ctx.font = `${this.fontSize}px ${FONT}`;
    ctx.textBaseline = 'middle';

    const nColors = PALETTE.fg.length + 1; // last slot = inverse (paper on ink)
    const tone = Math.max(0, Math.min(1, this.invTone));
    const mix = (a) => Math.round(a + (255 - a) * tone);
    const invFill = tone > 0 ? `rgb(${mix(0x1c)},${mix(0x1b)},${mix(0x18)})` : PALETTE.ink;
    const invText = tone > 0.45 ? PALETTE.ink : PALETTE.paper;
    const line = new Array(nColors);
    for (let r = 0; r < rows; r++) {
      const base = r * cols;
      // shaded paper
      ctx.fillStyle = PALETTE.shade;
      for (let c = 0; c < cols; c++) {
        if (!shade[base + c]) continue;
        let e = c;
        while (e + 1 < cols && shade[base + e + 1]) e++;
        ctx.fillRect(c * cellW, r * cellH, (e - c + 1) * cellW + 0.5, cellH + 0.5);
        c = e;
      }
      // inverse-video background runs
      ctx.fillStyle = invFill;
      for (let c = 0; c < cols; c++) {
        if (!inv[base + c]) continue;
        let e = c;
        while (e + 1 < cols && inv[base + e + 1]) e++;
        ctx.fillRect(c * cellW, r * cellH, (e - c + 1) * cellW, cellH);
        c = e;
      }
      // one string per colour, blank where another colour owns the cell
      line.fill(null);
      for (let c = 0; c < cols; c++) {
        const ch = chars[base + c];
        if (ch === 32) continue;
        const k = inv[base + c] ? nColors - 1 : fg[base + c];
        if (!line[k]) line[k] = new Array(cols).fill(' ');
        line[k][c] = String.fromCharCode(ch);
      }
      const y = (r + 0.5) * cellH;
      for (let k = 0; k < nColors; k++) {
        if (!line[k]) continue;
        ctx.fillStyle = k === nColors - 1 ? invText : PALETTE.fg[k];
        ctx.fillText(line[k].join(''), 0, y);
      }
    }
    if (this.invBox) {
      const { c0, r0, c1, r1 } = this.invBox;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1;
      ctx.strokeRect(c0 * cellW + 0.5, r0 * cellH + 0.5, (c1 - c0 + 1) * cellW - 1, (r1 - r0 + 1) * cellH - 1);
    }
  }
}

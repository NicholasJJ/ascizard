// A text grid with no canvas behind it: the same fields and methods the
// screens draw into on an AsciiScreen, so one can be drawn off-screen and then
// slid onto the real one (see Home.js).
export class TextGrid {
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.chars = new Uint16Array(cols * rows).fill(32);
    this.fg = new Uint8Array(cols * rows);
    this.inv = new Uint8Array(cols * rows);
    this.shade = new Uint8Array(cols * rows);
    this.invTone = 0;
    this.invBox = null;
  }

  clearRows(r0, r1) {
    const a = r0 * this.cols, b = (r1 + 1) * this.cols;
    this.chars.fill(32, a, b);
    this.fg.fill(0, a, b);
    this.inv.fill(0, a, b);
    this.shade.fill(0, a, b);
  }

  write(c, r, text, color = 0) {
    if (r < 0 || r >= this.rows) return;
    for (let i = 0; i < text.length; i++) {
      const x = c + i;
      if (x < 0 || x >= this.cols) continue;
      this.chars[r * this.cols + x] = text.charCodeAt(i);
      this.fg[r * this.cols + x] = color;
    }
  }
}

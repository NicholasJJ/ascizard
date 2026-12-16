// Turning a patch of ink into the character that looks most like it.
//
// The sea and the sky are drawn by their shaders (world/sea.js) as marks: every
// sub-pixel either has ink on it, of some colour, or is bare paper. A text cell
// covers a few of them each way, and is given the character whose own shape, in
// the font actually being used, best fits the marks in it.
const FONT = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';
/** Characters to choose from: strokes, not letters or anything that could be a thing. */
const SET = '.\'`-_~=/\\|:';
/** ...and the ones for fine straight lines only. */
const RULED = new Set([...'.\'`-_/\\|'].map((ch) => ch.charCodeAt(0)));

export class Ink {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.size = w * h;
    this.patch = new Float32Array(this.size);
    this.soft = new Float32Array(this.size);
    this.glyphs = [];
    // draw each character big, and see how much of every sub-pixel it covers
    const k = 12, W = w * k, H = h * k;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.font = `100px ${FONT}`;
    ctx.font = `${(100 * W) / ctx.measureText('M').width}px ${FONT}`;
    ctx.textBaseline = 'middle';
    for (const ch of SET) {
      ctx.clearRect(0, 0, W, H);
      ctx.fillText(ch, 0, H / 2);
      const data = ctx.getImageData(0, 0, W, H).data;
      const cover = new Float32Array(this.size);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) cover[((y / k) | 0) * w + ((x / k) | 0)] += data[(y * W + x) * 4 + 3] / 255 / (k * k);
      const v = this._soften(cover, new Float32Array(this.size));
      let len = 0;
      for (const a of v) len += a * a;
      len = Math.sqrt(len);
      if (len < 1e-3) continue;
      this.glyphs.push({ code: ch.charCodeAt(0), v: v.map((a) => a / len) });
    }
  }

  /** Blur a little, so that a mark half a sub-pixel away from where a character has it still counts. */
  _soften(a, out) {
    const { w, h } = this;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let s = a[i] * 4;
      if (x > 0) s += a[i - 1]; if (x < w - 1) s += a[i + 1];
      if (y > 0) s += a[i - w] * 1.5; if (y < h - 1) s += a[i + w] * 1.5;
      out[i] = s;
    }
    return out;
  }

  /** The character for what is in `this.patch` (1 = ink), or 32 if there is too little to be worth one. `ruled`: it is all straight lines. */
  match(n, least = 3, ruled = false) {
    if (n < least) return 32;
    const v = this._soften(this.patch, this.soft);
    let best = 32, score = 0;
    for (const g of this.glyphs) {
      if (ruled && !RULED.has(g.code)) continue;
      let s = 0;
      const u = g.v;
      for (let i = 0; i < v.length; i++) s += v[i] * u[i];
      if (s > score) { score = s; best = g.code; }
    }
    return best;
  }
}

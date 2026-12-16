// Speech and thought bubbles, drawn in characters over the view.
//
//    .------------------.        .~-~-~.
//    | Seven. Pay up.   |       (  dice )
//    '----.   .---------'        '~-~-~'
//          \ /                      o
//           V                      .
//
// A bubble has a solid inside, so what is said can be read whatever is drawn
// behind it, and a tail (or a trail) to whoever it belongs to.
import { COLS, VIEW_ROWS, COLOR } from '../config.js';

const PAD = 1; // blank columns between the border and the text
const TAIL = 2; // rows a speech bubble's tail takes up

/** Break text into rows no wider than `width`. */
export function wrap(text, width) {
  const rows = [];
  let row = '';
  for (const word of text.split(/\s+/)) {
    if (row && row.length + 1 + word.length > width) { rows.push(row); row = word; }
    else row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  return rows;
}

/** Size of the bubble that goes round some rows of text, without its tail: { w, h }. */
export function bubbleSize(textW, textH) {
  return { w: textW + 2 * PAD + 2, h: textH + 2 };
}

const overlap = (a, b) => Math.max(0, Math.min(a.c1, b.c1) - Math.max(a.c0, b.c0) + 1) * Math.max(0, Math.min(a.r1, b.r1) - Math.max(a.r0, b.r0) + 1);

/**
 * Find room for a bubble near the point it belongs to (`at`, in cells): above
 * it if there is room, leaning to whichever side is clearer, else below.
 * `avoid` is a list of { c0, r0, c1, r1 } that should not be covered.
 * @returns {{ c, r, side }} its top left corner; side = 'above' | 'below' the point
 */
export function placeBubble({ w, h }, at, avoid = [], gap = TAIL) {
  const c = Math.round(at.c), r = Math.round(at.r);
  let best = null;
  const lean = [-Math.round(w * 0.3), -Math.round(w / 2), -Math.round(w * 0.75), -3, 3 - w];
  for (const side of ['above', 'below']) {
    for (let i = 0; i < lean.length; i++) {
      const want = { c: c + lean[i], r: side === 'above' ? r - gap - h : r + gap + 1 };
      const box = { c: Math.max(0, Math.min(COLS - w, want.c)), r: Math.max(0, Math.min(VIEW_ROWS - h, want.r)) };
      const rect = { c0: box.c, r0: box.r, c1: box.c + w - 1, r1: box.r + h - 1 };
      let cost = i * 2 + (side === 'below' ? 12 : 0) + Math.abs(box.c - want.c) * 0.5 + Math.abs(box.r - want.r) * 6;
      for (const a of avoid) cost += overlap(rect, a) * 3;
      if (!best || cost < best.cost) best = { ...box, side, cost };
    }
  }
  return best;
}

const put = (screen, c, r, ch, color) => {
  if (c < 0 || c >= screen.cols || r < 0 || r >= VIEW_ROWS) return;
  const i = r * screen.cols + c;
  screen.chars[i] = ch.charCodeAt(0);
  screen.fg[i] = color;
};

/**
 * Draw a bubble. o: {
 *   c, r          its top left corner
 *   rows          lines of text (as much of them as has been said)
 *   w             width of the text area; `h`, how many rows of it (default: as many as there are)
 *   kind          'speech' | 'thought'
 *   at, side      the point its tail goes to, and which side of the point the bubble is on
 *   color, line   ink of the words, and of the bubble itself
 *   broken        a dashed outline: heard through a wall
 * }
 */
export function drawBubble(screen, o) {
  const { c, r, rows, w, kind = 'speech', at, side = 'above', color = COLOR.VOICE, line = COLOR.SOFT, broken = false } = o;
  const h = o.h ?? rows.length;
  const thought = kind === 'thought';
  const wide = w + 2 * PAD; // between the two sides
  const edge = (i) => (thought ? (i % 2 ? '-' : '~') : broken && i % 3 === 2 ? ' ' : '-');
  const left = thought ? '(' : '|', right = thought ? ')' : '|';

  for (let i = 0; i < wide; i++) {
    put(screen, c + 1 + i, r, edge(i), line);
    put(screen, c + 1 + i, r + h + 1, edge(i), line);
    for (let j = 0; j < h; j++) put(screen, c + 1 + i, r + 1 + j, ' ', line);
  }
  for (let j = 0; j < h; j++) {
    const gap = broken && j % 2;
    put(screen, c, r + 1 + j, gap ? ' ' : left, line);
    put(screen, c + wide + 1, r + 1 + j, gap ? ' ' : right, line);
  }
  // a thought's corners are tucked in, so it is rounder than a box
  const k = thought ? 1 : 0;
  put(screen, c + k, r, '.', line); put(screen, c + wide + 1 - k, r, '.', line);
  put(screen, c + k, r + h + 1, "'", line); put(screen, c + wide + 1 - k, r + h + 1, "'", line);

  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] !== ' ') put(screen, c + 1 + PAD + i, r + 1 + j, row[i], color);
  });

  if (!at) return;
  const above = side === 'above';
  const border = above ? r + h + 1 : r;
  const dir = above ? 1 : -1;
  if (thought) {
    // two puffs on the way down to whoever is thinking it
    const from = Math.max(c + 3, Math.min(c + wide - 2, at.c));
    put(screen, Math.round(from + (at.c - from) * 0.35), border + dir, 'o', line);
    put(screen, Math.round(from + (at.c - from) * 0.7), border + 2 * dir, '.', line);
    return;
  }
  // the tail leaves the border as near to straight over the speaker as it can, and leans the rest of the way
  const base = Math.round(Math.max(c + 3, Math.min(c + wide - 2, at.c)));
  const lean = at.c < base - 2 ? -1 : at.c > base + 2 ? 1 : 0;
  const corner = above ? '.' : "'";
  put(screen, base - 2, border, corner, line); put(screen, base + 2, border, corner, line);
  for (const x of [-1, 0, 1]) put(screen, base + x, border, ' ', line);
  const down = above ? '\\' : '/', up = above ? '/' : '\\';
  const [a, b] = lean === 0 ? [down, up] : lean * dir > 0 ? ['\\', '\\'] : ['/', '/'];
  put(screen, base - 1 + lean, border + dir, a, line);
  put(screen, base + lean, border + dir, ' ', line);
  put(screen, base + 1 + lean, border + dir, b, line);
  put(screen, base + lean * 2, border + 2 * dir, lean === 0 ? (above ? 'V' : '^') : a, line);
}

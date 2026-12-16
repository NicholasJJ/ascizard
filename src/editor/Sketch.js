// One sketch editor: a grid of characters you paint, with things, notes, areas
// and paths laid over it. What the characters mean, and what the things are, is
// up to its mode (board.js, map.js); everything about painting and moving about
// is here and the same for both. (Levels are drawn in 3D: see Blockout.js.)
//
// Inside the editor every position is in cells, x across and y down, (0, 0)
// being the top left corner of the top left cell. Modes turn that into whatever
// their files use.
import { h, toast } from './ui.js';
import { Desk } from './Desk.js';

export const INK = '#1c1b18', PAPER = '#f4f1e8', SOFT = '#6b675c', DIM = '#a8a394', FAINT = '#cdc8b9', BLUE = '#2a6fb0', RED = '#b03a2a';
export const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const GRAB = 9; // pixels: how near a click has to be to take hold of something
const NOTE_COLS = 30; // characters to a line of a pinned note

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Lists every mode has. `type`: 'point' { x, y }, 'rect' { x0, y0, x1, y1 } or 'path' { points: [[x, y], ...] }. */
export const NOTES = {
  type: 'point', one: 'note', tool: 'note', key: 'n', snap: 0, asks: true, // asks: start typing as soon as it is down
  make: () => ({ text: '' }),
  fields: () => [{ key: 'text', label: 'note', type: 'area', first: true }],
  title: (it) => it.text || '(empty note)',
};
export const AREAS = {
  type: 'rect', one: 'area', tool: 'area', key: 'a', snap: 1,
  make: () => ({ name: '', note: '' }),
  fields: () => [{ key: 'name', label: 'name', type: 'text', first: true }, { key: 'note', label: 'note', type: 'area' }],
  title: (it) => it.name || '(unnamed area)',
};

const TOOLS = [
  { id: 'select', key: 'v', label: 'select', help: 'click a thing, note, area or path to edit it; drag to move it; Backspace deletes it' },
  { id: 'brush', key: 'b', label: 'brush', help: 'drag to paint; right-drag rubs out; [ and ] change its size' },
  { id: 'rect', key: 'r', label: 'rectangle', help: 'drag a filled rectangle; with Shift only its outline; right-drag rubs out' },
  { id: 'line', key: 'l', label: 'line', help: 'drag a straight line; [ and ] change its thickness' },
  { id: 'fill', key: 'f', label: 'fill', help: 'click to fill everything joined to that cell; with Shift, every cell of that kind' },
  { id: 'pick', key: 'i', label: 'pick up', help: 'click a cell to paint with what it is (or Alt-click with any painting tool)' },
];
const PAINTS = new Set(['brush', 'rect', 'line', 'fill']);

export class Sketch extends Desk {
  constructor(mode, shell) {
    super(mode, shell);
    this.ctx = shell.canvas.getContext('2d');
    this.view = { ox: 0, oy: 0, z: 20 }; // pixels: where cell (0, 0) is, and the width of a cell
    this.tool = 'brush';
    this.size = 1;
    this.sel = null; // { list, i }
    this.hover = null; // { x, y } in cells
    this.drag = null;
    this.showNotes = true;
    this.rowOf = new Map(); // the button for each thing in the list of contents
    this.boxes = new Map(); // where each note was last drawn, for clicking on
    this.pickKind = {}; // which kind of each list the next one will be
    for (const [name, list] of Object.entries(mode.lists)) if (list.kinds) this.pickKind[name] = list.kinds[0].id;
    this.stale = true;
    this.fitted = false;
    this.restore();
    mode.sketch = this;
  }

  get lists() { return this.mode.lists; }
  get cols() { return this.doc.cells[0].length; }
  get rows() { return this.doc.cells.length; }
  get tools() {
    const own = Object.entries(this.lists).map(([name, l]) => ({
      id: l.tool, key: l.key, list: name, label: l.one,
      help: l.help ?? { point: `click to put one down; type its details on the right`, rect: 'drag one out, then name it on the right', path: 'click point after point; Enter or double-click ends it, Escape drops the last' }[l.type],
    }));
    return [...TOOLS, ...own];
  }
  get current() { return this.sel && this.doc.lists[this.sel.list]?.[this.sel.i]; }

  // ---- the document (see Desk.js) -------------------------------------------------

  _snapshot() {
    const { cells, ...rest } = this.doc;
    return JSON.stringify({ ...rest, cells: cells.map((row) => row.join('')) });
  }

  _unpack(text) {
    const doc = JSON.parse(text);
    doc.cells = doc.cells.map((row) => [...row]);
    return doc;
  }

  _swapped(fresh) {
    if (!this.doc.kinds[this.kind]) this.kind = (fresh && this.mode.firstKind) || Object.keys(this.doc.kinds)[0];
    if (!this.current) this.sel = null;
  }

  /** The list of contents keeps up as something is typed. */
  _typed(obj) {
    const row = this.rowOf.get(obj);
    if (row) row.textContent = this.lists[this.sel.list].title(obj).slice(0, 60);
  }

  // ---- changing the grid -------------------------------------------------------------

  set(c, r, ch) {
    if (r < 0 || c < 0 || r >= this.rows || c >= this.cols) return;
    this.doc.cells[r][c] = ch;
  }

  /** Every cell the brush covers with its middle at (c, r). */
  _dab(c, r, ch) {
    const a = Math.floor((this.size - 1) / 2);
    for (let j = 0; j < this.size; j++) for (let i = 0; i < this.size; i++) this.set(c - a + i, r - a + j, ch);
  }

  _stroke(a, b, ch) {
    for (const [c, r] of cellsBetween(a, b)) this._dab(c, r, ch);
  }

  _flood(c, r, ch, everywhere) {
    const from = this.doc.cells[r]?.[c];
    if (from === undefined || from === ch) return;
    if (everywhere) {
      for (const row of this.doc.cells) for (let i = 0; i < row.length; i++) if (row[i] === from) row[i] = ch;
      return;
    }
    const todo = [[c, r]];
    while (todo.length) {
      const [x, y] = todo.pop();
      if (this.doc.cells[y]?.[x] !== from) continue;
      this.doc.cells[y][x] = ch;
      todo.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }

  /**
   * Add (n > 0) or take away (n < 0) lines of cells on one side: 'n', 'e', 's'
   * or 'w'. Everything laid over the grid stays over the cells it was over.
   */
  resize(side, n) {
    const { cells } = this.doc;
    const edge = this.mode.frame ?? 0; // a border that stays at the very outside (the board's bedrock)
    const across = side === 'e' || side === 'w';
    const before = side === 'n' || side === 'w';
    for (let k = 0; k < Math.abs(n); k++) {
      const size = across ? this.cols : this.rows;
      if (n < 0 && size <= 2 * edge + 2) break;
      const at = before ? edge : size - edge - (n < 0 ? 1 : 0);
      if (across) cells.forEach((row, r) => (n > 0 ? row.splice(at, 0, this.mode.filler(at, r, size + 1, this.rows)) : row.splice(at, 1)));
      else if (n > 0) cells.splice(at, 0, Array.from({ length: this.cols }, (_, c) => this.mode.filler(c, at, this.cols, size + 1)));
      else cells.splice(at, 1);
      if (before) {
        const d = Math.sign(n), axis = across ? 0 : 1;
        for (const [name, def] of Object.entries(this.lists)) for (const it of this.doc.lists[name]) shift(def.type, it, axis ? 0 : d, axis ? d : 0);
        this.mode.shifted?.(this.doc, axis ? 0 : d, axis ? d : 0);
        // keep the picture still on screen
        if (axis) this.view.oy -= d * this.cellH; else this.view.ox -= d * this.view.z;
      }
    }
    this.commit();
    this.panels();
  }

  // ---- looking about ----------------------------------------------------------------------

  get cellH() { return this.view.z * this.mode.aspect; }
  px(x) { return this.view.ox + x * this.view.z; }
  py(y) { return this.view.oy + y * this.cellH; }
  at(e) {
    const box = this.shell.canvas.getBoundingClientRect();
    return { x: (e.clientX - box.left - this.view.ox) / this.view.z, y: (e.clientY - box.top - this.view.oy) / this.cellH };
  }

  zoom(k, px = this.width / 2, py = this.height / 2) {
    const v = this.view;
    const z = clamp(v.z * k, 2, 120);
    const f = z / v.z;
    v.ox = px - (px - v.ox) * f;
    v.oy = py - (py - v.oy) * f;
    v.z = z;
    this.stale = true;
  }

  fit() {
    const pad = 40;
    const z = Math.min((this.width - pad) / this.cols, (this.height - pad) / (this.rows * this.mode.aspect));
    this.view.z = clamp(z, 2, 60);
    this.view.ox = (this.width - this.cols * this.view.z) / 2;
    this.view.oy = (this.height - this.rows * this.cellH) / 2;
    this.fitted = true;
    this.stale = true;
  }

  // ---- the mouse -----------------------------------------------------------------------------

  /** What is under a point, uppermost first: { list, i, part } (part: which corner or joint was taken hold of). */
  hit(p) {
    const X = this.px(p.x), Y = this.py(p.y);
    const near = (x, y, d = GRAB) => Math.abs(this.px(x) - X) < d && Math.abs(this.py(y) - Y) < d;
    const each = (type, fn) => {
      for (const [list, def] of Object.entries(this.lists)) {
        if (def.type !== type || (list === 'notes' && !this.showNotes)) continue;
        const items = this.doc.lists[list];
        for (let i = items.length - 1; i >= 0; i--) { const got = fn(items[i], def); if (got) return { list, i, part: got === true ? null : got }; }
      }
      return null;
    };
    return each('point', (it, def) => {
      const box = this.boxes.get(it);
      if (box && X >= box.x && X <= box.x + box.w && Y >= box.y && Y <= box.y + box.h) return true;
      return near(it.x, it.y, Math.max(GRAB, (def.radius ?? 0.4) * this.view.z));
    }) ?? each('path', (it) => {
      for (let k = 0; k < it.points.length; k++) if (near(...it.points[k])) return { point: k };
      for (let k = 1; k < it.points.length; k++) {
        const [a, b] = [it.points[k - 1], it.points[k]].map(([x, y]) => [this.px(x), this.py(y)]);
        if (fromSegment(X, Y, a, b) < 6) return true;
      }
      return false;
    }) ?? each('rect', (it) => {
      for (const cx of ['x0', 'x1']) for (const cy of ['y0', 'y1']) if (near(it[cx], it[cy])) return { corner: [cx, cy] };
      const inside = p.x >= it.x0 && p.x <= it.x1 && p.y >= it.y0 && p.y <= it.y1;
      return inside;
    });
  }

  mouseDown(e) {
    const p = this.at(e);
    this.hover = p;
    if (e.button === 1 || this.panning) { this.drag = { do: 'pan', x: e.clientX, y: e.clientY }; return; }
    if (this.mode.mouseDown?.(p, e)) { this.stale = true; return; }
    if (this.drag?.do === 'path') return this._pathPoint(p);
    const rub = e.button === 2;
    const cell = { c: Math.floor(p.x), r: Math.floor(p.y) };
    const tool = PAINTS.has(this.tool) && e.altKey ? 'pick' : this.tool;
    const ch = rub ? this.mode.empty : this.kind;
    if (tool === 'pick') {
      const under = this.doc.cells[cell.r]?.[cell.c];
      if (under !== undefined) { this.kind = under; if (this.tool === 'pick') this.tool = 'brush'; this.panels(); }
      return;
    }
    if (tool === 'fill') { this._flood(cell.c, cell.r, ch, e.shiftKey); this.commit(); return; }
    if (tool === 'brush') { this.drag = { do: 'brush', ch, last: cell }; this._dab(cell.c, cell.r, ch); this.stale = true; return; }
    if (tool === 'rect' || tool === 'line') { this.drag = { do: tool, ch, from: cell, to: cell, hollow: e.shiftKey }; this.stale = true; return; }

    // the rest are about things laid over the grid
    const def = Object.entries(this.lists).find(([, l]) => l.tool === tool);
    const got = this.hit(p);
    // a tool for adding takes hold of what is already there instead, if it is the same sort of thing
    if (got && (tool === 'select' || (got.list === def?.[0] && !(def[1].type === 'rect' && !got.part)))) {
      this.sel = { list: got.list, i: got.i };
      if (rub) { this.deleteSelected(); return; }
      this.drag = { do: 'move', last: p, part: got.part, start: structuredClone(this.current), from: p };
      this.panels();
      return;
    }
    if (tool === 'select' || rub) {
      this.sel = null;
      if (tool === 'select') this.drag = { do: 'pan', x: e.clientX, y: e.clientY };
      this.panels();
      return;
    }
    const [list, l] = def;
    const item = { ...l.make(this.pickKind[list]) };
    if (l.type === 'rect') {
      const x = Math.floor(p.x), y = Math.floor(p.y);
      Object.assign(item, { x0: x, y0: y, x1: x + 1, y1: y + 1 });
      this.doc.lists[list].push(item);
      this.sel = { list, i: this.doc.lists[list].length - 1 };
      this.drag = { do: 'area', x, y };
      this.stale = true;
    } else if (l.type === 'path') {
      item.points = [this.snap(p, l, e)];
      this.doc.lists[list].push(item);
      this.sel = { list, i: this.doc.lists[list].length - 1 };
      this.drag = { do: 'path', list };
      this.panels();
    } else {
      const [x, y] = this.snap(p, l, e);
      Object.assign(item, { x, y });
      if (l.allowed && !l.allowed(this.doc, item)) return;
      this.doc.lists[list].push(item);
      this.sel = { list, i: this.doc.lists[list].length - 1 };
      this.commit();
      this.panels(l.asks);
    }
  }

  /** Line a point up with its list's grid (cell middles for whole cells); with Shift held, leave it exactly where it is. */
  snap(p, def, e = null) {
    const s = e?.shiftKey && !def.whole ? 0 : def.snap;
    if (def.whole) return [Math.floor(p.x) + 0.5, Math.floor(p.y) + 0.5];
    const f = (v) => (s ? Math.round(v / s) * s : Math.round(v * 100) / 100);
    return [f(p.x), f(p.y)];
  }

  mouseMove(e) {
    const p = this.at(e);
    this.hover = p;
    this.status();
    const d = this.drag;
    if (this.mode.mouseMove?.(p, e)) { this.stale = true; return; }
    if (!d) { if (this.tool !== 'select') this.stale = true; return; }
    this.stale = true;
    const cell = { c: Math.floor(p.x), r: Math.floor(p.y) };
    if (d.do === 'pan') {
      this.view.ox += e.clientX - d.x; this.view.oy += e.clientY - d.y;
      d.x = e.clientX; d.y = e.clientY;
    } else if (d.do === 'brush') {
      this._stroke(d.last, cell, d.ch);
      d.last = cell;
    } else if (d.do === 'rect' || d.do === 'line') {
      d.to = cell;
      d.hollow = e.shiftKey;
    } else if (d.do === 'area') {
      const it = this.current;
      it.x0 = Math.min(d.x, cell.c); it.x1 = Math.max(d.x, cell.c) + 1;
      it.y0 = Math.min(d.y, cell.r); it.y1 = Math.max(d.y, cell.r) + 1;
    } else if (d.do === 'move') {
      const it = this.current, def = this.lists[this.sel.list];
      const dx = p.x - d.from.x, dy = p.y - d.from.y;
      if (def.type === 'point') [it.x, it.y] = this.snap({ x: d.start.x + dx, y: d.start.y + dy }, def, e);
      else if (def.type === 'path') {
        if (d.part) it.points[d.part.point] = this.snap(p, def, e);
        else it.points = d.start.points.map(([x, y]) => this.snap({ x: x + dx, y: y + dy }, def, e));
      } else if (d.part) {
        const [cx, cy] = d.part.corner;
        it[cx] = Math.round(p.x); it[cy] = Math.round(p.y);
        if (it.x1 <= it.x0) it[cx] = cx === 'x1' ? it.x0 + 1 : it.x1 - 1;
        if (it.y1 <= it.y0) it[cy] = cy === 'y1' ? it.y0 + 1 : it.y1 - 1;
      } else {
        const ix = Math.round(dx), iy = Math.round(dy);
        Object.assign(it, { x0: d.start.x0 + ix, x1: d.start.x1 + ix, y0: d.start.y0 + iy, y1: d.start.y1 + iy });
      }
    }
  }

  mouseUp(e) {
    const d = this.drag;
    if (this.mode.mouseUp?.(e)) { this.stale = true; return; }
    if (!d || d.do === 'path') return;
    this.drag = null;
    if (d.do === 'rect' || d.do === 'line') for (const [c, r] of this._shape(d)) this.set(c, r, d.ch);
    if (d.do !== 'pan') this.commit();
    if (d.do === 'area') this.panels(true);
    this.stale = true;
  }

  /** The cells a rectangle or line being dragged out would paint. */
  _shape(d) {
    const out = [];
    if (d.do === 'line') {
      const a = Math.floor((this.size - 1) / 2);
      for (const [c, r] of cellsBetween(d.from, d.to)) for (let j = 0; j < this.size; j++) for (let i = 0; i < this.size; i++) out.push([c - a + i, r - a + j]);
      return out;
    }
    const [c0, c1] = [d.from.c, d.to.c].sort((a, b) => a - b), [r0, r1] = [d.from.r, d.to.r].sort((a, b) => a - b);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (!d.hollow || r === r0 || r === r1 || c === c0 || c === c1) out.push([c, r]);
    return out;
  }

  doubleClick() {
    if (this.drag?.do === 'path') this._endPath(true);
    else if (this.sel) this.panels(true);
  }

  _pathPoint(p) {
    this.current.points.push(this.snap(p, this.lists[this.sel.list]));
    this.stale = true;
  }

  /** Finish the path being drawn. A double-click has put its last point down twice. */
  _endPath(twice = false) {
    const it = this.current;
    if (twice && it.points.length > 2) it.points.pop();
    this.drag = null;
    if (it.points.length < 2) { this.doc.lists[this.sel.list].splice(this.sel.i, 1); this.sel = null; }
    this.commit();
    this.panels(true);
  }

  wheel(e) {
    const box = this.shell.canvas.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.01 : 0.002)), e.clientX - box.left, e.clientY - box.top);
    else { this.view.ox -= e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX; this.view.oy -= e.shiftKey && !e.deltaX ? 0 : e.deltaY; }
    this.stale = true;
  }

  // ---- the keyboard ----------------------------------------------------------------------------

  deleteSelected() {
    if (!this.current) return;
    this.doc.lists[this.sel.list].splice(this.sel.i, 1);
    this.sel = null;
    this.drag = null;
    this.commit();
    this.panels();
  }

  /** Returns true if the key meant something. */
  key(e) {
    const key = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey) {
      if (key === 'z') this.undo(!e.shiftKey);
      else if (key === 'y') this.undo(false);
      else if (key === 's') this.save(e.shiftKey);
      else if (key === 'o') this.open();
      else if (key === 'd' && this.current && this.lists[this.sel.list].type === 'point') {
        const it = structuredClone(this.current);
        it.x += 1; it.y += 1;
        const items = this.doc.lists[this.sel.list];
        items.push(it);
        this.sel.i = items.length - 1;
        this.commit();
        this.panels();
      } else return false;
      return true;
    }
    if (this.mode.key?.(e)) { this.stale = true; return true; }
    if (this.drag?.do === 'path') {
      if (key === 'enter') this._endPath();
      else if (key === 'escape' || key === 'backspace') {
        this.current.points.pop();
        if (!this.current.points.length) this._endPath();
      } else return false;
      this.stale = true;
      return true;
    }
    const tool = this.tools.find((t) => t.key === key);
    if (tool) { this.setTool(tool.id); return true; }
    if (key === 'backspace' || key === 'delete') this.deleteSelected();
    else if (key === 'escape') { this.sel = null; this.drag = null; this.doc = this._unpack(this.now); this.mode.changed?.(this.doc); this.panels(); }
    else if (key === '[') { this.size = Math.max(1, this.size - 1); this.panels(); }
    else if (key === ']') { this.size = Math.min(15, this.size + 1); this.panels(); }
    else if (key === '=' || key === '+') this.zoom(1.25);
    else if (key === '-') this.zoom(0.8);
    else if (key === '0') this.fit();
    else if (key === 'h') { this.showNotes = !this.showNotes; this.stale = true; toast(this.showNotes ? 'notes shown' : 'notes hidden'); }
    else if (/^[1-9]$/.test(key)) {
      const ch = Object.keys(this.doc.kinds)[key - 1];
      if (ch !== undefined) { this.kind = ch; if (!PAINTS.has(this.tool)) this.tool = 'brush'; this.panels(); }
    } else if ((key === 'q' || key === 'e') && this.current && 'yaw' in this.current) {
      this.current.yaw = (this.current.yaw + (key === 'q' ? 45 : 315)) % 360; // counted the way the game does: anticlockwise, seen from above
      this.commit();
      this.panels();
    } else return false;
    this.stale = true;
    return true;
  }

  setTool(id) {
    this.tool = id;
    this.panels();
  }

  // ---- the panels either side -----------------------------------------------------------------------

  /** Rebuild both. `focus`: put the cursor in the selected item's first field. */
  panels(focus = false) {
    const { left, right, help } = this.shell;
    const t = this.tools.find((x) => x.id === this.tool);
    left.replaceChildren(...[
      h('h3', {}, 'tools'),
      h('div', { class: 'tools' }, this.tools.map((x) => h('button', { class: x.id === this.tool && 'on', onclick: () => this.setTool(x.id) }, x.label, h('kbd', {}, x.key.toUpperCase())))),
      (this.tool === 'brush' || this.tool === 'line') && h('label', { class: 'field' }, `size ${this.size}`, h('input', { type: 'range', min: 1, max: 15, value: this.size, oninput: (e) => { this.size = +e.target.value; e.target.parentNode.firstChild.textContent = `size ${this.size}`; } })),
      ...(t?.list ? this._itemPalette(t.list) : this._palette()),
    ].filter(Boolean));
    right.replaceChildren(...[this._inspector(), this.mode.panel?.(this), this._about(), this._contents()].flat().filter(Boolean));
    help.replaceChildren(
      h('b', {}, `${t?.label}: `), t?.help ?? '',
      h('span', { class: 'dim' }, '   |   Space-drag, middle-drag or scroll: move about   |   Cmd-scroll, pinch, + -: zoom   0: fit   |   Cmd-Z undo   Shift-Cmd-Z redo   Cmd-S save   |   1-9: pick a kind   H: hide notes   Esc: let go'),
    );
    this.shell.title(this);
    this.stale = true;
    if (focus) right.querySelector('[data-first]')?.focus();
  }

  _palette() {
    const { kinds } = this.doc;
    const { mode } = this;
    const rows = Object.entries(kinds).map(([ch, k], i) => h('button', {
      class: `kind${ch === this.kind ? ' on' : ''}`,
      title: k.about,
      onclick: () => { this.kind = ch; if (!PAINTS.has(this.tool)) this.tool = 'brush'; this.panels(); },
    }, h('i', { style: `background:${mode.swatch(k).fill};color:${mode.swatch(k).ink}` }, ch === ' ' ? ' ' : ch), h('span', {}, k.name), h('small', {}, mode.kindNote?.(k) ?? ''), i < 9 && h('kbd', {}, i + 1)));
    const out = [h('h3', {}, 'paint with'), h('div', { class: 'kinds' }, rows)];
    if (mode.kindFields) {
      out.push(h('button', { class: 'plain', onclick: () => this._addKind() }, '+ another kind'));
      out.push(this._kindEditor());
    }
    return out;
  }

  _addKind() {
    const { kinds } = this.doc;
    const spare = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'].find((ch) => !kinds[ch]);
    if (!spare) return;
    const { solid, rise, up, ...like } = kinds[this.kind] ?? {};
    kinds[spare] = { ...this.mode.newKind, ...like, name: 'new kind' };
    this.kind = spare;
    this.commit();
    this.panels();
    this.shell.left.querySelector('.kindedit input')?.select();
  }

  /** The fields of the kind being painted with. */
  _kindEditor() {
    const { kinds, cells } = this.doc;
    const k = kinds[this.kind];
    if (!k) return null;
    const rename = (ch) => {
      if (!ch || ch.length !== 1 || ch === this.kind) return;
      if (kinds[ch]) { toast(`"${ch}" is already ${kinds[ch].name}.`, true); this.panels(); return; }
      this.doc.kinds = Object.fromEntries(Object.entries(kinds).map(([a, v]) => [a === this.kind ? ch : a, v])); // in the same place in the list
      for (const row of cells) for (let i = 0; i < row.length; i++) if (row[i] === this.kind) row[i] = ch;
      this.kind = ch;
      this.commit();
      this.panels();
    };
    const used = cells.some((row) => row.includes(this.kind));
    return h('div', { class: 'kindedit' },
      this.mode.kindFields.map((f) => this._field(f, k, () => this.panels())),
      this.kind !== this.mode.empty && h('label', { class: 'field' }, 'character', h('input', { value: this.kind, size: 2, maxlength: 1, onchange: (e) => rename(e.target.value) })),
      this.kind !== this.mode.empty && h('button', {
        class: 'plain', onclick: () => {
          delete kinds[this.kind];
          for (const row of cells) for (let i = 0; i < row.length; i++) if (row[i] === this.kind) row[i] = this.mode.empty;
          this.kind = Object.keys(kinds)[0];
          this.commit();
          this.panels();
        },
      }, used ? `remove it (its cells become ${kinds[this.mode.empty]?.name})` : 'remove it'),
    );
  }

  _itemPalette(list) {
    const def = this.lists[list];
    if (!def.kinds) return [];
    return [h('h3', {}, `which ${def.one}`), h('div', { class: 'kinds' }, def.kinds.map((k) => h('button', {
      class: `kind${k.id === this.pickKind[list] ? ' on' : ''}`,
      onclick: () => { this.pickKind[list] = k.id; this.panels(); },
    }, k.sign && h('i', {}, k.sign), h('span', {}, k.id))))];
  }

  _inspector() {
    const it = this.current;
    if (!it) return null;
    const def = this.lists[this.sel.list];
    return h('div', { class: 'inspect' },
      h('h3', {}, def.one),
      def.suggest && h('datalist', { id: 'suggest' }, def.suggest(this.doc).map((s) => h('option', { value: s }))),
      def.fields(it).map((f) => this._field(f, it, f.type === 'select' ? () => this.panels() : null)),
      h('div', { class: 'row' },
        'yaw' in it && h('button', { onclick: () => this.key({ key: 'q' }) }, 'turn', h('kbd', {}, 'Q E')),
        h('button', { onclick: () => this.deleteSelected() }, 'delete', h('kbd', {}, 'Bksp'))));
  }

  _about() {
    const step = (side, label) => h('span', { class: 'side' }, label,
      h('button', { title: 'Shift: five at a time', onclick: (e) => this.resize(side, e.shiftKey ? 5 : 1) }, '+'),
      h('button', { title: 'Shift: five at a time', onclick: (e) => this.resize(side, e.shiftKey ? -5 : -1) }, '-'));
    return h('div', {},
      h('h3', {}, `this ${this.mode.one}`),
      this._field({ key: 'about', label: 'what it is, in a line or two', type: 'area' }, this.doc),
      h('div', { class: 'sizes' }, h('span', {}, `${this.cols} x ${this.rows}`, this.mode.sizeNote?.(this.doc)), step('n', 'top'), step('s', 'bottom'), step('w', 'left'), step('e', 'right')));
  }

  /** Everything laid over the grid, to find it again. */
  _contents() {
    this.rowOf = new Map();
    const row = (it, button) => { this.rowOf.set(it, button); return button; };
    return Object.entries(this.lists).filter(([list]) => this.doc.lists[list].length).map(([list, def]) => h('div', {},
      h('h3', {}, list),
      h('div', { class: 'contents' }, this.doc.lists[list].map((it, i) => row(it, h('button', {
        class: this.sel?.list === list && this.sel.i === i && 'on',
        onclick: () => {
          this.sel = { list, i };
          this.tool = 'select';
          const [x, y] = def.type === 'point' ? [it.x, it.y] : def.type === 'rect' ? [(it.x0 + it.x1) / 2, (it.y0 + it.y1) / 2] : it.points[0];
          if (this.px(x) < 0 || this.py(y) < 0 || this.px(x) > this.width || this.py(y) > this.height) { this.view.ox += this.width / 2 - this.px(x); this.view.oy += this.height / 2 - this.py(y); }
          this.panels();
        },
      }, def.title(it).slice(0, 60)))))));
  }

  status() {
    const { hover: p } = this;
    const inside = p && p.x >= 0 && p.y >= 0 && p.x < this.cols && p.y < this.rows;
    this.shell.status.textContent = inside ? this.mode.where(this.doc, p, this.doc.kinds[this.doc.cells[Math.floor(p.y)][Math.floor(p.x)]]) : '';
  }

  // ---- drawing --------------------------------------------------------------------------------------

  frame(dt) {
    const { canvas } = this.shell;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, hh = canvas.clientHeight;
    if (!w || !hh) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr);
      this.stale = true;
    }
    this.width = w; this.height = hh;
    if (!this.fitted) this.fit();
    if (this.mode.tick?.(dt)) this.stale = true;
    if (!this.stale) return;
    this.stale = false;
    const { ctx } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#e7e2d3';
    ctx.fillRect(0, 0, w, hh);
    ctx.fillStyle = PAPER;
    ctx.fillRect(this.px(0), this.py(0), this.cols * this.view.z, this.rows * this.cellH);
    ctx.textBaseline = 'middle';
    const seen = {
      c0: Math.max(0, Math.floor(-this.view.ox / this.view.z)), c1: Math.min(this.cols - 1, Math.floor((w - this.view.ox) / this.view.z)),
      r0: Math.max(0, Math.floor(-this.view.oy / this.cellH)), r1: Math.min(this.rows - 1, Math.floor((hh - this.view.oy) / this.cellH)),
    };
    this.mode.drawGrid(ctx, this, seen);
    this._drawPreview(ctx);
    this._drawItems(ctx);
    this.mode.drawOver?.(ctx, this, seen);
  }

  /** Faint lines between cells, every fifth and tenth one clearer, once there is room for them. */
  gridLines(ctx, { c0, c1, r0, r1 }, every = 10) {
    const { z } = this.view, H = this.cellH;
    const line = (step, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let c = Math.ceil(c0 / step) * step; c <= c1 + 1; c += step) { const x = Math.round(this.px(c)) + 0.5; ctx.moveTo(x, this.py(r0)); ctx.lineTo(x, this.py(r1 + 1)); }
      for (let r = Math.ceil(r0 / step) * step; r <= r1 + 1; r += step) { const y = Math.round(this.py(r)) + 0.5; ctx.moveTo(this.px(c0), y); ctx.lineTo(this.px(c1 + 1), y); }
      ctx.stroke();
    };
    if (Math.min(z, H) >= 9) line(1, 'rgba(28,27,24,0.07)');
    if (Math.min(z, H) * every >= 20) line(every, 'rgba(28,27,24,0.16)');
  }

  _drawPreview(ctx) {
    const { z } = this.view, H = this.cellH;
    const d = this.drag;
    if (d?.do === 'rect' || d?.do === 'line') {
      ctx.fillStyle = this.mode.swatch(this.doc.kinds[d.ch] ?? {}).fill;
      for (const [c, r] of this._shape(d)) ctx.fillRect(this.px(c), this.py(r), z, H);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      const c = Math.min(d.from.c, d.to.c), r = Math.min(d.from.r, d.to.r), n = Math.abs(d.from.c - d.to.c) + 1, m = Math.abs(d.from.r - d.to.r) + 1;
      if (d.do === 'rect') ctx.strokeRect(this.px(c), this.py(r), n * z, m * H);
      this.tag(ctx, `${n} x ${m}`, this.px(c + n) + 6, this.py(r + m) + 10);
    } else if (!d && this.hover && PAINTS.has(this.tool) && !this.mode.busy) {
      const a = this.tool === 'fill' || this.tool === 'rect' ? 0 : Math.floor((this.size - 1) / 2), n = this.tool === 'fill' || this.tool === 'rect' ? 1 : this.size;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(this.px(Math.floor(this.hover.x) - a), this.py(Math.floor(this.hover.y) - a), n * z, n * H);
    }
  }

  /** A few words on a scrap of paper. */
  tag(ctx, text, x, y, { color = INK, size = 11, back = PAPER, align = 'left' } = {}) {
    ctx.font = `${size}px ${MONO}`;
    const w = ctx.measureText(text).width;
    const x0 = align === 'center' ? x - w / 2 : x;
    if (back) { ctx.fillStyle = back; ctx.globalAlpha = 0.85; ctx.fillRect(x0 - 3, y - size * 0.75, w + 6, size * 1.5); ctx.globalAlpha = 1; }
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.fillText(text, x0, y);
    return w;
  }

  _drawItems(ctx) {
    const { doc, lists } = this;
    this.boxes.clear();
    const order = ['rect', 'path', 'point'];
    for (const type of order) {
      for (const [list, def] of Object.entries(lists)) {
        if (def.type !== type || list === 'notes') continue;
        doc.lists[list].forEach((it) => {
          const on = it === this.current;
          if (type === 'rect') this._drawArea(ctx, it, on);
          else if (type === 'path') this._drawPath(ctx, it, on, def);
          else def.draw(ctx, this, it, on);
        });
      }
    }
    if (this.showNotes) for (const it of doc.lists.notes) this._drawNote(ctx, it, it === this.current);
  }

  _drawArea(ctx, it, on) {
    const x = this.px(it.x0), y = this.py(it.y0), w = this.px(it.x1) - x, hh = this.py(it.y1) - y;
    ctx.strokeStyle = on ? RED : BLUE;
    ctx.lineWidth = on ? 2 : 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x, y, w, hh);
    ctx.setLineDash([]);
    if (on) { ctx.fillStyle = RED; for (const a of [x, x + w]) for (const b of [y, y + hh]) ctx.fillRect(a - 3, b - 3, 6, 6); }
    if (it.name) this.tag(ctx, it.name, x + 4, y - 8, { color: on ? RED : BLUE });
  }

  _drawPath(ctx, it, on, def) {
    const pts = it.points.map(([x, y]) => [this.px(x), this.py(y)]);
    if (this.drag?.do === 'path' && on && this.hover) pts.push([this.px(this.hover.x), this.py(this.hover.y)]);
    const style = def.style(it);
    ctx.strokeStyle = on ? RED : style.color;
    ctx.lineWidth = style.width ?? 2;
    ctx.setLineDash(style.dash ?? []);
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.setLineDash([]);
    if (pts.length > 1) { // an arrowhead: paths have a direction
      const [a, b] = pts.slice(-2);
      const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
      ctx.beginPath();
      for (const s of [-1, 1]) { ctx.moveTo(b[0], b[1]); ctx.lineTo(b[0] - 10 * Math.cos(t + s * 0.45), b[1] - 10 * Math.sin(t + s * 0.45)); }
      ctx.stroke();
    }
    if (on) { ctx.fillStyle = RED; for (const [x, y] of pts) ctx.fillRect(x - 3, y - 3, 6, 6); }
    const mid = pts[Math.floor((pts.length - 1) / 2)], next = pts[Math.floor((pts.length - 1) / 2) + 1] ?? mid;
    if (it.name) this.tag(ctx, it.name, (mid[0] + next[0]) / 2 + 8, (mid[1] + next[1]) / 2, { color: on ? RED : style.color });
  }

  _drawNote(ctx, it, on) {
    const x = this.px(it.x), y = this.py(it.y);
    const lines = wrapText(it.text || '...', NOTE_COLS);
    const shown = on ? lines : lines.slice(0, 5);
    if (shown.length < lines.length) shown[4] += ' ...';
    ctx.font = `11px ${MONO}`;
    const w = Math.max(...shown.map((l) => ctx.measureText(l).width)) + 12, hh = shown.length * 14 + 8;
    const box = { x: x + 8, y: y - hh - 6, w, h: hh };
    ctx.fillStyle = '#fffbe0';
    ctx.strokeStyle = on ? RED : SOFT;
    ctx.lineWidth = on ? 2 : 1;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(box.x, box.y + box.h); ctx.stroke();
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = on ? RED : INK;
    ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill();
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    shown.forEach((l, i) => ctx.fillText(l, box.x + 6, box.y + 11 + i * 14));
    this.boxes.set(it, box);
  }
}

// ---- small geometry -----------------------------------------------------------------------

function shift(type, it, dx, dy) {
  if (type === 'point') { it.x += dx; it.y += dy; } else if (type === 'rect') { it.x0 += dx; it.x1 += dx; it.y0 += dy; it.y1 += dy; } else for (const p of it.points) { p[0] += dx; p[1] += dy; }
}

/**
 * Every cell on the line from a to b, so a fast stroke leaves no gaps. Each
 * shares a side with the one before: a passage drawn slantwise can be walked
 * down, and foo can't leak out between two cells that only touch at a corner.
 */
function cellsBetween(a, b) {
  const out = [];
  const n = Math.max(Math.abs(b.c - a.c), Math.abs(b.r - a.r));
  for (let i = 0; i <= n; i++) {
    const c = Math.round(a.c + ((b.c - a.c) * i) / (n || 1)), r = Math.round(a.r + ((b.r - a.r) * i) / (n || 1));
    const last = out[out.length - 1];
    if (last && last[0] !== c && last[1] !== r) out.push([c, last[1]]);
    out.push([c, r]);
  }
  return out;
}

function fromSegment(x, y, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
}

export function wrapText(text, width) {
  return text.split('\n').flatMap((para) => {
    const out = [];
    let row = '';
    for (const word of para.split(' ')) {
      if (row && row.length + 1 + word.length > width) { out.push(row); row = word; } else row = row ? `${row} ${word}` : word;
    }
    out.push(row);
    return out;
  });
}

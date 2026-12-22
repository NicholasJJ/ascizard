// The level editor: a level blocked out in 3D.
//
// The level starts as solid rock. Drag out spaces and they join up wherever
// they touch; drag blocks of stone, wood, iron and so on into them, and put
// creatures and things about. It can be looked at and worked on in 3D, in plan
// and in section, all at once if you like: every tool works in every view.
//
// What is in a level, and what it means, is in level/blocks.js and level.js.
import { h, dialog, toast, choose } from './ui.js';
import { Desk } from './Desk.js';
import { Stage, VIEWS } from './Stage.js';
import { INK, RED, SOFT, BLUE, MONO, wrapText } from './Sketch.js';
import { THINGS, SIGN, PATHS, PATH_COLOR, blockFields, thingFields } from './level.js';
import { MATERIALS, SHAPES, LOOKS, SIZE, BODY, isDug, middle, turned, sliceCost, steepness, reach, asBlocks } from '../level/blocks.js';
import { firstIsland, resized, sculpt, plant, tidyLand, SIZES, COVER } from '../level/land.js';
import { mooring, DRAUGHT } from '../level/mooring.js';
import { beam, lanes } from '../level/aboard.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const tidy = (v) => Math.round(v * 1000) / 1000;
const GRIDS = [0.1, 0.25, 0.5, 1, 2];
const LISTS = { blocks: 'block', things: 'thing', paths: 'path', notes: 'note' };
const AXES = [['x', 'w'], ['y', 'h'], ['z', 'd']];

const TOOLS = [
  { id: 'select', key: 'v', label: 'select', help: 'click anything; click again for what is behind it. Drag to move it, its squares to resize it, its arrow to lift it. Shift-click adds; dragging from empty ground draws a box round things' },
  { id: 'room', key: 'r', label: 'dig a space', help: 'drag out its floor: rock becomes space, and spaces that touch join up. In a section, drag its outline' },
  { id: 'door', key: 'd', label: 'doorway', help: 'click a wall: cuts an opening through to whatever is on the other side' },
  { id: 'block', key: 'b', label: 'block', help: 'drag out its base on any floor or table top. Ramps and stairs go up the way you drag' },
  { id: 'thing', key: 't', label: 'thing', help: 'click where it goes, on the floor or on top of something' },
  { id: 'path', key: 'p', label: 'path', help: 'click point after point; Enter or double-click ends it, Escape drops the last' },
  { id: 'note', key: 'n', label: 'note', help: 'click where it goes, then type' },
  { id: 'measure', key: 'm', label: 'measure', help: 'drag from one place to another: how far, how high, and whether it can be jumped' },
  { id: 'land', key: 'l', label: 'shape the land', help: 'an island\'s ground: hold the button down on it to raise it, lower it, smooth it or level it (Shift: the other way). Below the water line it is sea bed' },
  { id: 'plant', key: 'g', label: 'plant and pave', help: 'paint what grows on the land: woods of cherry, pine or palm, or bare earth for a path' },
];
const BRUSHES = [['raise', 'raise'], ['lower', 'lower'], ['smooth', 'smooth'], ['level', 'level']];
const GETAWAYS = [['', 'nothing: the level is done'], ['dragon', 'a dragon comes for it: run for the ship'], ['swarm', 'the alarm goes up: kobolds from everywhere']];
const LAYOUTS = [['solid', ['solid']], ['plan', ['plan']], ['south', ['south']], ['east', ['east']], ['all', ['solid', 'plan', 'south', 'east']]];

export class Blockout extends Desk {
  constructor(mode, shell) {
    super(mode, shell);
    this.ctx = shell.canvas.getContext('2d');
    this.stage = new Stage(shell.space);
    this.look = { target: { x: 4, y: 1, z: 4 }, yaw: 0.6, pitch: 0.9, dist: 30, scale: 0.05 };
    this.layout = 'solid';
    this.tool = 'select';
    this.step = 0.5; // metres: what positions are rounded to
    this.level = 0; // the height spaces are drawn at
    this.slice = null; // leave out everything above this height
    this.sel = []; // [{ list, i }]
    this.hover = null; // { x, y } in pixels
    this.drag = null;
    this.keysDown = new Set();
    this.showNotes = true;
    this.walking = false; // show where the wizard can get to
    this.next = { // what the next one will be like
      room: { h: 4, look: 'stone' }, block: { of: 'stone', shape: 'box', h: 1 }, door: { w: 2, h: 2.4, fill: '' },
      thing: 'goblin', path: PATHS[0],
      land: { mode: 'raise', r: 16, power: 5 }, plant: { what: 'c', r: 12 },
    };
    this.restore();
  }

  get tools() { return TOOLS; }
  /** The one thing selected, if it is just one. */
  get current() { return this.sel.length === 1 ? this.doc[this.sel[0].list]?.[this.sel[0].i] : null; }
  get chosen() { return this.sel.map((s) => ({ ...s, it: this.doc[s.list][s.i] })); }
  isOn(list, i) { return this.sel.some((s) => s.list === list && s.i === i); }

  // ---- the document (see Desk.js) ------------------------------------------------------

  get keepKey() { return this.mode.keepKey; }

  restore() {
    super.restore();
    let first = false;
    try { first = localStorage.getItem(this.keepKey) === null; } catch { /* private mode */ }
    if (!first) return;
    try {
      const old = this.mode.before();
      if (old) { this.setDoc(old, '', false); this.undoList.push(this.now); toast('Your flat sketch has been turned into a 3D one. Save it to keep it.'); }
    } catch { /* there wasn't one */ }
  }

  /** A level is saved with the view it was last looked at from, and opens there. */
  _file() {
    const { target: t, yaw, pitch, dist, scale } = this.look, r = (v) => Math.round(v * 100) / 100;
    return { ...super._file(), view: { layout: this.layout, level: this.level, slice: this.slice, at: [r(t.x), r(t.y), r(t.z)], yaw: r(yaw), pitch: r(pitch), dist: r(dist), scale: tidy(scale) } };
  }

  setDoc(doc, name, saved) {
    const { view, ...rest } = doc;
    super.setDoc(rest, name, saved);
    if (!view) return;
    const { layout, level, slice, at, yaw, pitch, dist, scale } = view;
    Object.assign(this, { layout, level, slice, fitted: true, look: { target: { x: at[0], y: at[1], z: at[2] }, yaw, pitch, dist, scale } });
  }

  _swapped(fresh) {
    if (fresh) {
      this.sel = [];
      this.slice = null;
      const floors = this.storeys();
      this.level = floors.includes(0) ? 0 : floors[0] ?? 0;
      this.walk = null;
      return;
    }
    this.sel = (this.sel ?? []).filter((s) => this.doc[s.list]?.[s.i]);
  }

  commit() {
    // a block that has been dragged to nothing is not a block
    for (const b of this.doc.blocks) for (const [, size] of AXES) if (b[size] < 0.02) b[size] = 0.02;
    super.commit();
  }

  _touched() {
    super._touched();
    this.walk = null; // where you can walk has to be worked out again
  }

  /** The heights of the level's floors, highest first. */
  storeys() {
    const size = new Map();
    for (const b of this.doc.blocks) if (b.of === 'air') size.set(tidy(b.y), Math.max(size.get(tidy(b.y)) ?? 0, b.w * b.d));
    return [...size].filter(([, area]) => area >= 12).map(([y]) => y).sort((a, b) => b - a);
  }

  // ---- views ------------------------------------------------------------------------------

  get views() {
    const ids = LAYOUTS.find(([id]) => id === this.layout)[1];
    const { width: W, height: H } = this;
    const key = `${this.layout},${W},${H}`;
    if (this._viewKey !== key) {
      this._viewKey = key;
      const hw = Math.floor(W / 2), hh = Math.floor(H / 2);
      this._views = ids.length === 1 ? [{ id: ids[0], x: 0, y: 0, w: W, h: H }]
        : [{ id: 'solid', x: 0, y: 0, w: hw, h: hh }, { id: 'plan', x: hw, y: 0, w: W - hw, h: hh }, { id: 'south', x: 0, y: hh, w: hw, h: H - hh }, { id: 'east', x: hw, y: hh, w: W - hw, h: H - hh }];
    }
    return this._views;
  }
  viewAt(x, y) { return this.views.find((v) => x >= v.x && y >= v.y && x < v.x + v.w && y < v.y + v.h) ?? this.views[0]; }

  /** Fit what is selected (or everything) in the view. */
  fit(all = false) {
    const pts = [];
    const put = (x, y, z) => pts.push([x, y, z]);
    const add = (list, it) => {
      if (list === 'blocks') { put(it.x, it.y, it.z); put(it.x + it.w, it.y + it.h, it.z + it.d); } else if (list === 'paths') it.points.forEach((p) => put(...p)); else { put(it.x - 2, it.y, it.z - 2); put(it.x + 2, it.y + 2, it.z + 2); }
    };
    if (this.sel.length && !all) for (const { list, it } of this.chosen) add(list, it);
    else {
      for (const b of this.doc.blocks) if (b.of === 'air' || !isDug(b)) if (!(b.of === 'water' && b.when)) add('blocks', b);
      if (this.doc.land) { const r = this.doc.land.size * 0.36; put(-r, 0, -r); put(r, 12, r); } // (most of an island, not all its sea bed)
    }
    if (!pts.length) return;
    const lo = [0, 1, 2].map((a) => Math.min(...pts.map((p) => p[a]))), hi = [0, 1, 2].map((a) => Math.max(...pts.map((p) => p[a])));
    const size = hi.map((v, a) => v - lo[a]);
    const t = this.look.target;
    [t.x, t.y, t.z] = lo.map((v, a) => (v + hi[a]) / 2);
    this.look.dist = Math.max(all ? 24 : 6, Math.hypot(...size) * 0.95);
    const v = this.views.find((w) => w.id !== 'solid') ?? this.views[0];
    const [a, b] = v.id === 'plan' ? [size[0], size[2]] : [v.id === 'south' ? size[0] : size[2], size[1]];
    this.look.scale = clamp(Math.max(a / (v.w - 80), b / (v.h - 90), this.layout === 'all' ? size[1] / (v.h - 90) : 0, all ? 28 / v.w : 0), 0.004, 0.6); // (a small level still gets some rock round it to dig in)
    this.fitted = true;
    this.stale = true;
  }

  setLayout(id) { this.layout = id; this.stale = true; this.panels(); }

  /** Look down into one storey (null: all of them); spaces are then drawn on its floor. */
  setStorey(y) {
    if (y === null) this.slice = null;
    else { this.level = y; this.slice = tidy(y + 2.05); }
    this.stale = true;
    this.panels();
  }

  pan(v, dx, dy) {
    const t = this.look.target;
    const def = VIEWS[v.id];
    if (def.from) {
      for (const [i, a] of ['x', 'y', 'z'].entries()) t[a] += (-dx * def.x[i] + dy * def.y[i]) * this.look.scale;
    } else {
      // slide over the ground
      const k = (this.look.dist * 0.93) / v.h, s = Math.sin(this.look.yaw), c = Math.cos(this.look.yaw);
      t.x -= (c * dx + s * dy) * k;
      t.z -= (-s * dx + c * dy) * k;
    }
    this.stale = true;
  }

  orbit(dx, dy) {
    this.look.yaw -= dx * 0.008;
    this.look.pitch = clamp(this.look.pitch + dy * 0.008, -1.5, 1.555);
    this.stale = true;
  }

  zoom(k, v = this.views[0], x = v.x + v.w / 2, y = v.y + v.h / 2) {
    if (VIEWS[v.id].from) {
      const was = this.look.scale;
      this.look.scale = clamp(was / k, 0.002, 1);
      const px = x - (v.x + v.w / 2), py = y - (v.y + v.h / 2), def = VIEWS[v.id], d = was - this.look.scale, t = this.look.target;
      for (const [i, a] of ['x', 'y', 'z'].entries()) t[a] += (px * def.x[i] - py * def.y[i]) * d;
    } else this.look.dist = clamp(this.look.dist / k, 1.5, 400);
    this.stale = true;
  }

  // ---- pointing at things ---------------------------------------------------------------------

  snap(v, e = null) { const s = e?.altKey ? 0.05 : this.step; return tidy(Math.round(v / s) * s); }

  /** Where a ray meets a flat plane: axis 'x', 'y' or 'z' at a value. */
  meet(v, x, y, axis, at) {
    const r = this.stage.ray(v, x, y), d = r.direction[axis];
    if (Math.abs(d) < 1e-5) return null;
    const t = (at - r.origin[axis]) / d;
    return t < 0 || t > 900 ? null : { x: r.origin.x + r.direction.x * t, y: r.origin.y + r.direction.y * t, z: r.origin.z + r.direction.z * t };
  }

  /** The point a drag or click is about, for putting something down: on whatever is under the pointer. */
  ground(v, x, y, { surface = true, skip = null } = {}) {
    const axis = { plan: 'y', south: 'z', east: 'x' }[v.id];
    if (v.id === 'south' || v.id === 'east') return this.meet(v, x, y, axis, this.look.target[axis]);
    if (surface) {
      const hits = this.stage.pick(v, x, y, this.slice, this.doc).filter((q) => !skip?.(q));
      const hit = hits[0];
      if (hit && hit.n.y > 0.4) return hit.p;
      if (hit) { const below = this.stage.floorUnder({ x: hit.p.x + hit.n.x * 0.3, y: hit.p.y, z: hit.p.z + hit.n.z * 0.3 }); if (below !== null) return { x: hit.p.x + hit.n.x * 0.3, y: below, z: hit.p.z + hit.n.z * 0.3 }; }
    }
    return this.meet(v, x, y, 'y', this.level);
  }

  /** Everything under the pointer that could be selected, nearest first: marks on the picture, then what is in it. */
  under(v, x, y) {
    const out = [];
    const near = (p, d) => { const q = this.stage.project(v, p); return q.ahead && Math.hypot(q.x - x, q.y - y) < d; };
    const put = (list, i) => { if (!out.some((o) => o.list === list && o.i === i)) out.push({ list, i }); };
    if (this.showNotes) {
      for (const b of this.boxes ?? []) if (b.v === v && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) put('notes', b.i);
      this.doc.notes.forEach((n, i) => { if (this.visible(v, n) && near(n, 8)) put('notes', i); });
    }
    this.doc.things.forEach((t, i) => { if (this.visible(v, t) && near(this.signAt(t), 11)) put('things', i); });
    this.doc.paths.forEach((p, i) => {
      const pts = p.points.map(([a, b, c]) => this.stage.project(v, { x: a, y: b + 0.3, z: c }));
      for (let k = 1; k < pts.length; k++) if (pts[k].ahead && pts[k - 1].ahead && fromSegment(x, y, pts[k - 1], pts[k]) < 6) { put('paths', i); break; }
    });
    for (const q of this.stage.pick(v, x, y, this.slice, this.doc)) {
      if (q.land) break; // (what is under the ground is found in a section, or with the land hidden)
      if (q.i >= 0) put(q.list, q.i);
      if (q.rock) { if (q.space >= 0) put('blocks', q.space); break; }
    }
    return out;
  }

  /** Is a mark at this point worth drawing? (Not if it has been sliced off, or is behind a section.) */
  visible(v, p) {
    if (p.y > (this.slice ?? Infinity)) return false;
    if (v.id === 'plan' && this.slice !== null && p.y < this.slice - 6.5) return false;
    return !(v.id === 'south' && p.z > this.look.target.z + 0.01) && !(v.id === 'east' && p.x > this.look.target.x + 0.01);
  }
  signAt(t) {
    if (t.kind === 'ship') return { x: t.x, y: (this.doc.sea ?? 0) + 0.6, z: t.z };
    const s = SIZE[t.kind] ?? [0, 0.6, 0];
    return { x: t.x, y: t.y + (SIGN[t.kind]?.hangs ? -s[1] : s[1]) / 2, z: t.z };
  }
  /** On drawn land, the height of whatever is under a point that has just been rounded to the grid. */
  _settle(at) { if (this.doc.land) at.y = tidy(this.stage.floorUnder({ ...at, y: at.y + 1.5 }) ?? at.y); return at; }
  /** Where on an island's ground (or its sea) the pointer is. */
  _landPoint(v, x, y) { return this.stage.pick(v, x, y, null, this.doc).find((q) => q.land)?.p ?? null; }

  /** The squares and the arrow that resize and lift what is selected. */
  handles(v) {
    const out = [];
    const b = this.current;
    const facing = (d) => { const r = this.stage.ray(v, ...this._at(v, b ? middle(b) : this.look.target)); return Math.abs(r.direction.x * d[0] + r.direction.y * d[1] + r.direction.z * d[2]); };
    if (b && this.sel[0].list === 'blocks') {
      const m = middle(b);
      for (const [a, [axis, size]] of AXES.entries()) {
        for (const side of [-1, 1]) {
          const local = [0, 0, 0]; local[a] = side;
          const [dx, dz] = turned(b, local[0], local[2]);
          const dir = [dx, local[1], dz];
          if (facing(dir) > 0.93) continue;
          const r = b[size] / 2;
          out.push({ kind: 'size', axis, size, side, dir, at: { x: m.x + dir[0] * r, y: m.y + dir[1] * r, z: m.z + dir[2] * r } });
        }
      }
    }
    if (this.sel.length && v.id === 'solid') {
      const box = this.bounds();
      if (box) out.push({ kind: 'lift', dir: [0, 1, 0], at: { x: (box[0] + box[3]) / 2, y: box[4], z: (box[2] + box[5]) / 2 }, up: 26 });
    }
    return out;
  }
  _at(v, p) { const q = this.stage.project(v, p); return [q.x, q.y]; }
  handleAt(v, x, y) {
    for (const a of this.handles(v)) {
      const q = this.stage.project(v, a.at);
      if (q.ahead && Math.abs(q.x - x) < 8 && Math.abs(q.y - (a.up ?? 0) - y) < 8) return a;
    }
    const p = this.current;
    if (p && this.sel[0].list === 'paths') for (let k = 0; k < p.points.length; k++) { const q = this.stage.project(v, { x: p.points[k][0], y: p.points[k][1] + 0.3, z: p.points[k][2] }); if (q.ahead && Math.hypot(q.x - x, q.y - y) < 8) return { kind: 'joint', k }; }
    return null;
  }

  /** The box round everything selected: [x0, y0, z0, x1, y1, z1]. */
  bounds() {
    const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const put = (x, y, z) => { out[0] = Math.min(out[0], x); out[1] = Math.min(out[1], y); out[2] = Math.min(out[2], z); out[3] = Math.max(out[3], x); out[4] = Math.max(out[4], y); out[5] = Math.max(out[5], z); };
    for (const { list, it } of this.chosen) {
      if (list === 'blocks') for (const p of cornersOf(it)) put(p.x, p.y, p.z);
      else if (list === 'paths') it.points.forEach((p) => put(...p));
      else { const s = SIZE[it.kind] ?? [0.4, 0.4, 0.4]; put(it.x - s[0] / 2, it.y, it.z - s[2] / 2); put(it.x + s[0] / 2, it.y + s[1], it.z + s[2] / 2); }
    }
    return out[0] < Infinity ? out : null;
  }

  /** How far along a line through `p` in direction `d` the pointer is. */
  along(v, x, y, p, d) {
    const r = this.stage.ray(v, x, y), o = r.origin, u = r.direction;
    const w = [p.x - o.x, p.y - o.y, p.z - o.z];
    const b = d[0] * u.x + d[1] * u.y + d[2] * u.z, e = w[0] * u.x + w[1] * u.y + w[2] * u.z, f = d[0] * w[0] + d[1] * w[1] + d[2] * w[2];
    const k = 1 - b * b;
    return k < 1e-4 ? 0 : (b * e - f) / k;
  }

  // ---- the mouse -----------------------------------------------------------------------------------

  _mouse(e) { const box = this.shell.canvas.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; }

  mouseDown(e) {
    const [x, y] = this._mouse(e);
    const v = this.drag?.v ?? this.viewAt(x, y);
    this.hover = { x, y };
    if (e.button === 2 || (e.button === 0 && this.keysDown.has('alt-orbit'))) { this.drag = { do: v.id === 'solid' ? 'orbit' : 'pan', v, x, y, right: true, was: this.drag?.do === 'path' ? this.drag : null }; return; }
    if (e.button === 1 || this.panning) { this.drag = { do: 'pan', v, x, y, was: this.drag?.do === 'path' ? this.drag : null }; return; }
    if (this.drag?.do === 'path') return this._pathPoint(v, x, y, e);
    const { tool } = this;
    if (tool === 'select') return this._grab(v, x, y, e);
    if (tool === 'room' || tool === 'block') return this._startBox(v, x, y, e);
    if (tool === 'door') return this._door(v, x, y);
    if (tool === 'measure') {
      const p = this.stage.pick(v, x, y, this.slice, this.doc)[0]?.p ?? this.ground(v, x, y);
      if (p) this.drag = { do: 'measure', v, a: { ...p }, b: { ...p } };
      return;
    }
    if (tool === 'land' || tool === 'plant') {
      if (!this.doc.land) { toast('This level has no land to shape yet: "give it land" is under "this level", on the right.'); return; }
      if (!this.stage.showLand) { this.stage.showLand = true; this.panels(); }
      const p = this._landPoint(v, x, y);
      if (p) this.drag = { do: 'land', v, to: this.next.land.flat ?? Math.round(p.y * 4) / 4, shift: e.shiftKey };
      return;
    }
    const p = this.ground(v, x, y);
    if (!p) return;
    const at = { x: this.snap(p.x, e), y: tidy(p.y), z: this.snap(p.z, e) };
    if (v.id === 'south' || v.id === 'east') at.y = this.stage.floorUnder(p) ?? this.snap(p.y, e);
    else this._settle(at);
    if (tool === 'thing' && this.next.thing === 'ship') {
      // she floats, and there is only the one of her
      if (this.doc.sea === undefined) { toast('A ship needs sea: give the level a sea height, under "this level".'); return; }
      const was = this.doc.things.findIndex((t) => t.kind === 'ship');
      if (was >= 0) Object.assign(this.doc.things[was], { x: at.x, z: at.z });
      else this.doc.things.push({ kind: 'ship', x: at.x, y: this.doc.sea, z: at.z, yaw: 90 });
      this._select('things', was >= 0 ? was : this.doc.things.length - 1);
      this.commit();
      this.panels();
      this.drag = { do: 'place', v };
    } else if (tool === 'thing') {
      const def = SIGN[this.next.thing];
      if (def.hangs) at.y = tidy(this._roofOver(at) ?? at.y + 3);
      this.doc.things.push({ kind: this.next.thing, ...at, ...(def.turns ? { yaw: 180 } : null), ...(def.named ? { name: this._freshName('plate') } : null) });
      this._select('things', this.doc.things.length - 1);
      this.commit();
      this.panels();
      this.drag = { do: 'place', v };
    } else if (tool === 'note') {
      this.doc.notes.push({ text: '', ...at, y: tidy(at.y + 1) });
      this._select('notes', this.doc.notes.length - 1);
      this.commit();
      this.panels(true);
    } else if (tool === 'path') {
      this.doc.paths.push({ kind: this.next.path, name: '', points: [[at.x, at.y, at.z]] });
      this._select('paths', this.doc.paths.length - 1);
      this.drag = { do: 'path', v };
      this.panels();
    }
  }

  _select(list, i, add = false) {
    if (add) this.sel = this.isOn(list, i) ? this.sel.filter((s) => !(s.list === list && s.i === i)) : [...this.sel, { list, i }];
    else this.sel = [{ list, i }];
    this.stale = true;
  }
  _freshName(word) { const taken = new Set([...this.doc.things, ...this.doc.blocks].map((t) => t.name)); let n = 1; while (taken.has(`${word} ${n}`)) n++; return `${word} ${n}`; }
  _roofOver(p) {
    if (!this.stage.rock) return null;
    for (let y = p.y + 0.3; y < p.y + 40; y += 0.1) if (this.stage.inRock({ x: p.x, y, z: p.z })) return y;
    return null;
  }

  _grab(v, x, y, e) {
    const handle = this.handleAt(v, x, y);
    if (handle) { this.drag = { do: handle.kind, v, handle, from: this.along(v, x, y, handle.at ?? this.look.target, handle.dir ?? [1, 0, 0]), start: structuredClone(this.chosen.map((c) => c.it)) }; return; }
    const got = this.under(v, x, y);
    const on = got.findIndex((g) => this.isOn(g.list, g.i));
    const pick = got[0];
    // Spaces are everywhere: one is only dragged about once it has been selected; before that, dragging draws a box.
    const loose = (g) => g && !(g.list === 'blocks' && this.doc.blocks[g.i].of === 'air');
    if (e.shiftKey && pick) { this._select(pick.list, pick.i, true); this.panels(); return; }
    if (on >= 0 || loose(pick)) {
      if (on < 0) { this._select(pick.list, pick.i); this.panels(); }
      const p = this._plane(v, x, y);
      this.drag = { do: 'move', v, from: p.p, plane: p.plane, px: x, py: y, start: structuredClone(this.chosen.map((c) => c.it)), again: on >= 0 ? got : null };
      return;
    }
    this.drag = { do: 'sweep', v, x, y, x1: x, y1: y, pick, add: e.shiftKey };
  }

  /** The plane something is dragged about in: flat on the ground where it was taken hold of, or the plane of a section. */
  _plane(v, x, y) {
    if (v.id === 'south' || v.id === 'east') { const a = v.id === 'south' ? 'z' : 'x'; return { plane: [a, this.look.target[a]], p: this.meet(v, x, y, a, this.look.target[a]) }; }
    const at = this.stage.pick(v, x, y, this.slice, this.doc)[0]?.p.y ?? this.bounds()?.[1] ?? this.level;
    return { plane: ['y', at], p: this.meet(v, x, y, 'y', at) };
  }

  _startBox(v, x, y, e) {
    const room = this.tool === 'room';
    const p = this.ground(v, x, y, { surface: !room || !!this.doc.land }); // (on drawn land, a space starts on the ground where the drag does)
    if (!p) return;
    const n = this.next[this.tool];
    const at = { x: this.snap(p.x, e), y: v.id === 'solid' || v.id === 'plan' ? tidy(p.y) : this.snap(p.y, e), z: this.snap(p.z, e) };
    if (room && this.doc.land) at.y = Math.round(at.y * 4) / 4;
    const b = room ? { of: 'air', look: n.look } : { of: n.of, ...(n.shape !== 'box' && n.of !== 'water' ? { shape: n.shape } : null) };
    this.drag = { do: 'box', v, at, item: b, tall: n.h };
    this._stretch(x, y, e);
  }

  /** The block being dragged out, from where the drag began to here. */
  _stretch(x, y, e) {
    const d = this.drag, { v, at } = d;
    const flat = v.id === 'solid' || v.id === 'plan';
    const p = flat ? this.meet(v, x, y, 'y', at.y) : this.meet(v, x, y, v.id === 'south' ? 'z' : 'x', this.look.target[v.id === 'south' ? 'z' : 'x']);
    if (!p) return;
    const s = e.altKey ? 0.05 : this.step, b = d.item;
    const span = (a) => { const q = this.snap(p[a], e); return [Math.min(at[a], q), Math.max(s, Math.abs(q - at[a]))]; };
    if (flat) { [b.x, b.w] = span('x'); [b.z, b.d] = span('z'); b.y = at.y; b.h = d.tall; } else {
      const [u, size, other, deep] = v.id === 'south' ? ['x', 'w', 'z', 'd'] : ['z', 'd', 'x', 'w'];
      [b[u], b[size]] = span(u); [b.y, b.h] = span('y');
      b[deep] = this.tool === 'room' ? 4 : 1;
      b[other] = this.snap(this.look.target[other] - b[deep], e); // just beyond the section, where it shows
    }
    d.way = { x: p.x - at.x, z: p.z - at.z };
    if (e.shiftKey && flat) { const q = Math.max(b.w, b.d); if (p.x < at.x) b.x = at.x - q; if (p.z < at.z) b.z = at.z - q; b.w = b.d = q; }
    this.stale = true;
  }

  _endBox() {
    const { item, way, v } = this.drag;
    if (item.shape === 'ramp' || item.shape === 'stairs') {
      // up the way it was dragged
      const alongX = v.id === 'plan' || v.id === 'solid' ? Math.abs(way.x) > Math.abs(way.z) : v.id === 'south';
      item.turn = alongX ? (way.x > 0 ? 270 : 90) : way.z > 0 ? 180 : 0;
      if (alongX) swapSides(item);
      if (!item.turn) delete item.turn;
    }
    if (item.of === 'web') { if (item.w < item.d) { item.x += item.w / 2 - 0.03; item.w = 0.06; } else { item.z += item.d / 2 - 0.03; item.d = 0.06; } }
    if (item.shape === 'bars') { const q = item.w < item.d ? ['x', 'w'] : ['z', 'd']; item[q[0]] += item[q[1]] / 2 - 0.03; item[q[1]] = 0.06; item.held = 'ends'; }
    for (const k of ['x', 'y', 'z', 'w', 'h', 'd']) item[k] = tidy(item[k]);
    if (this.doc.land && item.of === 'air' && !this.stage.inLump({ x: item.x + item.w / 2, y: item.y + Math.min(1, item.h / 2), z: item.z + item.d / 2 })) {
      // On drawn land there is no rock to dig in but what is put there: so it gets walls, a floor, and (indoors) a roof
      const sky = item.look === 'sky';
      this.doc.blocks.push({ of: 'rock', x: tidy(item.x - 1), y: tidy(item.y - 1), z: tidy(item.z - 1), w: tidy(item.w + 2), h: tidy(item.h + (sky ? 1 : 2)), d: tidy(item.d + 2) });
      toast('On drawn land a space is dug out of a block of solid rock, so it has been given one: walls, a floor' + (sky ? '' : ' and a roof') + '. Cut a way in with the doorway tool; drag the rock deeper to bury it.');
    }
    this.doc.blocks.push(item);
    this._select('blocks', this.doc.blocks.length - 1);
    this.commit();
    this.panels();
  }

  /** Where a doorway would go if the wall under the pointer were clicked: a space through the rock, or null. */
  doorAt(v, x, y) {
    const hit = v.id === 'plan' ? this._wallNear(v, x, y) : this.stage.pick(v, x, y, this.slice, this.doc)[0];
    if (!hit?.rock || Math.abs(hit.n.y) > 0.5) return null;
    const { w, h } = this.next.door;
    const a = Math.abs(hit.n.x) > 0.5 ? 'x' : 'z', o = a === 'x' ? 'z' : 'x', dir = -Math.sign(hit.n[a]);
    const floor = this.stage.floorUnder({ x: hit.p.x + hit.n.x * 0.2, y: hit.p.y, z: hit.p.z + hit.n.z * 0.2 }, false) ?? hit.p.y;
    let deep = 0;
    const q = { ...hit.p, y: floor + h / 2 };
    for (let t = 0.05; t < 12; t += 0.05) { q[a] = hit.p[a] + dir * t; if (!this.stage.inRock(q)) { deep = t; break; } }
    const through = deep > 0;
    deep = through ? Math.round(deep / 0.05) * 0.05 : 2;
    const b = { of: 'air', look: 'stone', y: tidy(floor), h };
    b[a] = tidy(dir > 0 ? hit.p[a] : hit.p[a] - deep);
    b[a === 'x' ? 'w' : 'd'] = tidy(deep);
    b[o] = tidy(this.snap(hit.p[o] - w / 2));
    b[a === 'x' ? 'd' : 'w'] = w;
    return { b, a, o, through };
  }

  /** From above, walls are seen edge on: the one nearest the pointer, whichever side of it that is. */
  _wallNear(v, x, y) {
    const p = this.ground(v, x, y) ?? this.meet(v, x, y, 'y', this.level);
    if (!p || !this.stage.rock) return null;
    const at = { ...p, y: p.y + 0.5 };
    const within = this.stage.inRock(at);
    let best = null;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let d = 0.02; d < (best?.d ?? 2); d += 0.02) {
        if (this.stage.inRock({ x: at.x + dx * d, y: at.y, z: at.z + dz * d }) === within) continue;
        const k = within ? 1 : -1; // it faces the space
        best = { d, rock: true, n: { x: dx * k, y: 0, z: dz * k }, p: { x: tidy(at.x + dx * d), y: at.y, z: tidy(at.z + dz * d) } };
        break;
      }
    }
    if (best) { const a = best.n.x ? 'x' : 'z'; best.p[a] = Math.round(best.p[a] / 0.05) * 0.05; }
    return best;
  }

  _door(v, x, y) {
    const at = this.doorAt(v, x, y);
    if (!at) { toast('Click on a wall: doorways are cut through rock.'); return; }
    const { b, a } = at;
    const size = a === 'x' ? 'w' : 'd';
    this.doc.blocks.push(b);
    const { fill } = this.next.door;
    if (fill) {
      const thick = fill === 'wood' ? 0.12 : fill === 'stone' ? 0.4 : 0.06;
      const f = { ...b, of: fill, [a]: tidy(b[a] + b[size] / 2 - thick / 2), [size]: thick };
      delete f.look;
      if (fill === 'iron') Object.assign(f, { shape: 'bars', held: 'ends', name: 'bars' });
      if (fill === 'wood') Object.assign(f, { held: 'foot', name: 'door' });
      this.doc.blocks.push(f);
    }
    this._select('blocks', this.doc.blocks.length - 1);
    if (!at.through) toast('There is nothing on the other side yet: it goes two metres in.');
    this.commit();
    this.panels();
  }

  _pathPoint(v, x, y, e) {
    const p = this.ground(v, x, y);
    if (!p) return;
    const at = this._settle({ x: this.snap(p.x, e), y: tidy(p.y), z: this.snap(p.z, e) });
    this.current.points.push([at.x, at.y, at.z]);
    this.stale = true;
  }

  _endPath(twice = false) {
    const it = this.current;
    if (twice && it.points.length > 2) it.points.pop(); // a double-click has put its last point down twice
    this.drag = null;
    if (it.points.length < 2) { this.doc.paths.pop(); this.sel = []; }
    this.commit();
    this.panels(true);
  }

  mouseMove(e) {
    const [x, y] = this._mouse(e);
    this.hover = { x, y };
    const d = this.drag;
    this.stale = true;
    if (d?.do === 'land') d.shift = e.shiftKey;
    else if (d && d.do !== 'path' && d.do !== 'place') this._dragTo(d, x, y, e);
    this.status();
  }

  _dragTo(d, x, y, e) {
    const { v } = d;
    if (d.do === 'pan') { this.pan(v, x - d.x, y - d.y); d.x = x; d.y = y; d.moved = true; } else if (d.do === 'orbit') { this.orbit(x - d.x, y - d.y); d.x = x; d.y = y; d.moved = true; } else if (d.do === 'sweep') { d.x1 = x; d.y1 = y; } else if (d.do === 'box') this._stretch(x, y, e);
    else if (d.do === 'measure') { const p = this.stage.pick(v, x, y, this.slice, this.doc)[0]?.p ?? this.ground(v, x, y); if (p) d.b = { ...p }; } else if (d.do === 'move') this._move(x, y, e);
    else if (d.do === 'lift') {
      const t = this.along(v, x, y, d.handle.at, d.handle.dir) - d.from;
      const base = Math.min(...d.start.map((it) => it.y ?? it.points[0][1]));
      this._shift(d.start, 0, this.snap(base + t, e) - base, 0);
    } else if (d.do === 'size') this._resize(x, y, e);
    else if (d.do === 'joint') {
      const p = this.ground(v, x, y, { skip: (q) => q.list === 'paths' });
      if (p) this.current.points[d.handle.k] = [this.snap(p.x, e), tidy(p.y), this.snap(p.z, e)];
    }
  }

  _move(x, y, e) {
    const d = this.drag;
    if (!d.moved && Math.hypot(x - d.px, y - d.py) < 4) return;
    d.moved = true;
    const one = this.current, { list } = this.sel[0] ?? {};
    if (one && (list === 'things' || list === 'notes') && (d.v.id === 'solid' || d.v.id === 'plan') && !SIGN[one.kind]?.hangs) {
      // a single thing goes wherever it is put down
      const i = this.sel[0].i;
      const p = this.ground(d.v, x, y, { skip: (q) => q.list === list && q.i === i });
      if (p && one.kind === 'ship') Object.assign(one, { x: this.snap(p.x, e), z: this.snap(p.z, e) });
      else if (p) { const at = this._settle({ x: this.snap(p.x, e), y: tidy(p.y), z: this.snap(p.z, e) }); Object.assign(one, { ...at, y: tidy(at.y + (list === 'notes' ? 1 : 0)) }); }
      return;
    }
    const p = this.meet(d.v, x, y, ...d.plane);
    if (!p || !d.from) return;
    const first = d.start[0], o = first.points ? { x: first.points[0][0], y: first.points[0][1], z: first.points[0][2] } : first;
    const by = (a) => (d.plane[0] === a ? 0 : this.snap(o[a] + p[a] - d.from[a], e) - o[a]);
    this._shift(d.start, by('x'), by('y'), by('z'));
  }

  /** Put everything selected where it started, plus this much. */
  _shift(start, dx, dy, dz) {
    this.chosen.forEach(({ it }, n) => {
      const s = start[n];
      if (s.points) it.points = s.points.map(([a, b, c]) => [tidy(a + dx), tidy(b + dy), tidy(c + dz)]);
      else Object.assign(it, { x: tidy(s.x + dx), y: tidy(s.y + dy), z: tidy(s.z + dz) });
    });
    this.stale = true;
  }

  _resize(x, y, e) {
    const d = this.drag, { handle, v } = d, b = this.current, s = d.start[0];
    const { axis, size, side, dir } = handle;
    let grow = this.along(v, x, y, handle.at, dir) - d.from;
    const square = !s.turn || isDug(s);
    if (square || axis === 'y') { // its side lands on the grid
      const edge = side > 0 ? s[axis] + s[size] : s[axis];
      grow = (this.snap(edge + side * grow, e) - edge) * side;
    } else grow = this.snap(s[size] + grow, e) - s[size];
    const len = Math.max(e.altKey ? 0.05 : Math.min(this.step, s[size]), s[size] + grow);
    const by = ((len - s[size]) / 2) * side; // how far its middle moves
    const m = middle(s), local = [0, 0, 0];
    local[AXES.findIndex(([a]) => a === axis)] = by;
    const [mx, mz] = turned(s, local[0], local[2]);
    b[size] = tidy(len);
    b.x = tidy(m.x + mx - b.w / 2); b.y = tidy(m.y + local[1] - b.h / 2); b.z = tidy(m.z + mz - b.d / 2);
  }

  mouseUp() {
    const d = this.drag;
    if (!d || d.do === 'path') return;
    this.drag = d.was ?? null;
    this.stale = true;
    if (d.do === 'pan' || d.do === 'orbit' || d.do === 'place' || d.do === 'measure') { if (d.do === 'measure') this.measured = d; return; }
    if (d.do === 'land') { tidyLand(this.doc.land); this.stage.landStale = true; this.commit(); this.panels(); return; }
    if (d.do === 'box') { this.drag = d; this._endBox(); this.drag = null; return; }
    if (d.do === 'sweep') {
      if (Math.hypot(d.x1 - d.x, d.y1 - d.y) < 5) { if (d.pick) this._select(d.pick.list, d.pick.i); else this.sel = []; } else this._sweep(d);
      this.panels();
      return;
    }
    if (d.do === 'move' && !d.moved) {
      // clicked again in the same place: the next thing down
      if (d.again?.length > 1 && this.sel.length === 1) { const k = d.again.findIndex((g) => this.isOn(g.list, g.i)), g = d.again[(k + 1) % d.again.length]; this._select(g.list, g.i); this.panels(); }
      return;
    }
    this.commit();
    this.panels();
  }

  /** Select everything that is wholly inside a box drawn on the screen. */
  _sweep({ v, x, y, x1, y1 }) {
    const [a0, a1] = [x, x1].sort((a, b) => a - b), [b0, b1] = [y, y1].sort((a, b) => a - b);
    const inside = (p) => { const q = this.stage.project(v, p); return q.ahead && q.x > a0 && q.x < a1 && q.y > b0 && q.y < b1; };
    this.sel = [];
    this.doc.blocks.forEach((b, i) => { if (b.y <= (this.slice ?? Infinity) && cornersOf(b).every(inside)) this.sel.push({ list: 'blocks', i }); });
    for (const list of ['things', 'notes']) this.doc[list].forEach((t, i) => { if (this.visible(v, t) && inside(t)) this.sel.push({ list, i }); });
    this.doc.paths.forEach((p, i) => { if (p.points.every(([a, b, c]) => inside({ x: a, y: b, z: c }))) this.sel.push({ list: 'paths', i }); });
  }

  doubleClick() {
    if (this.drag?.do === 'path') this._endPath(true);
    else if (this.tool === 'select' && this.sel.length) this.panels(true);
  }

  wheel(e) {
    const [x, y] = this._mouse(e), v = this.viewAt(x, y);
    const notched = e.deltaX === 0 && Math.abs(e.wheelDeltaY ?? 0) >= 120 && Math.abs(e.wheelDeltaY) % 120 === 0; // a mouse's wheel, not two fingers
    if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * (e.ctrlKey && !e.metaKey ? 0.01 : 0.002)), v, x, y);
    else if (notched) this.zoom(Math.exp(-Math.sign(e.deltaY) * 0.16), v, x, y);
    else if (v.id === 'solid' && !e.shiftKey) this.orbit(-e.deltaX * 0.6, e.deltaY * 0.6);
    else this.pan(v, -e.deltaX, -e.deltaY);
    this.stale = true;
  }

  // ---- the keyboard -------------------------------------------------------------------------------------

  keyUp(e) { this.keysDown.delete(e.key.toLowerCase()); }

  /** Returns true if the key meant something. */
  key(e) {
    const key = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey) {
      if (key === 'z') this.undo(!e.shiftKey);
      else if (key === 'y') this.undo(false);
      else if (key === 's') this.save(e.shiftKey);
      else if (key === 'o') this.open();
      else if (key === 'd') this.copySelected();
      else if (key === 'a') { this.sel = Object.keys(LISTS).flatMap((list) => this.doc[list].map((_, i) => ({ list, i }))); this.panels(); } else return false;
      return true;
    }
    if (this.drag?.right && 'wasdqe'.includes(key)) { this.keysDown.add(key); return true; } // flying: see frame()
    if (this.drag?.do === 'path') {
      if (key === 'enter') this._endPath();
      else if (key === 'escape' || key === 'backspace') { this.current.points.pop(); if (!this.current.points.length) this._endPath(); } else return false;
      this.stale = true;
      return true;
    }
    const tool = TOOLS.find((t) => t.key === key);
    const layout = LAYOUTS['12345'.indexOf(key)];
    const nudge = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    if (tool) this.setTool(tool.id);
    else if (layout && key.length === 1) this.setLayout(layout[0]);
    else if (key === 'backspace' || key === 'delete') this.deleteSelected();
    else if (key === 'escape') { if (this.drag) { this.doc = this._unpack(this.now); this._swapped(false); this.drag = null; } else this.sel = []; this.measured = null; this.panels(); } else if (key === '[' || key === ']') { this.step = GRIDS[clamp(GRIDS.indexOf(this.step) + (key === ']' ? 1 : -1), 0, GRIDS.length - 1)]; this.panels(); } else if (key === '=' || key === '+') this.zoom(1.25);
    else if (key === '-') this.zoom(0.8);
    else if (key === '0') this.fit(true);
    else if (key === 'f') this.fit();
    else if (key === 'h') { this.showNotes = !this.showNotes; toast(this.showNotes ? 'notes and names shown' : 'notes and names hidden'); } else if (key === 'x') this.toggleWalk();
    else if (key === 'q' || key === 'e') this.turn(key === 'q' ? 1 : -1, e.shiftKey);
    else if (key === 'pageup' || key === 'pagedown') this._stepStorey(key === 'pageup' ? 1 : -1);
    else if (nudge && this.sel.length) {
      const s = this.step, now = structuredClone(this.chosen.map((c) => c.it));
      if (e.shiftKey) this._shift(now, 0, -nudge[1] * s, 0); // Shift: up and down
      else this._shift(now, nudge[0] * s, 0, nudge[1] * s);
      this.commit();
      this.panels();
    } else return false;
    this.stale = true;
    return true;
  }

  _stepStorey(way) {
    const list = [null, ...this.storeys()];
    const at = list.findIndex((y) => (y === null ? this.slice === null : this.slice !== null && y === this.level));
    this.setStorey(list[clamp(at - way, 0, list.length - 1)]);
  }

  setTool(id) { this.tool = id; this.measured = null; this.panels(); }

  deleteSelected() {
    for (const list of Object.keys(LISTS)) { const gone = new Set(this.sel.filter((s) => s.list === list).map((s) => s.i)); if (gone.size) this.doc[list] = this.doc[list].filter((_, i) => !gone.has(i)); }
    this.sel = [];
    this.drag = null;
    this.commit();
    this.panels();
  }

  copySelected() {
    const sel = [];
    for (const { list, it } of this.chosen) {
      const c = structuredClone(it);
      if (c.points) c.points = c.points.map(([x, y, z]) => [x + 1, y, z + 1]); else { c.x += 1; c.z += 1; }
      this.doc[list].push(c);
      sel.push({ list, i: this.doc[list].length - 1 });
    }
    this.sel = sel;
    this.commit();
    this.panels();
  }

  /** Turn what is selected a quarter (Shift: 15 degrees), everything together about its middle. way: 1 = anticlockwise. */
  turn(way, fine = false) {
    const all = this.chosen;
    const box = this.bounds();
    if (!box) return;
    const dug = all.some(({ list, it }) => list === 'blocks' && isDug(it));
    const a = way * (all.length > 1 || dug ? 90 : fine ? 15 : all[0].list === 'things' ? 45 : 90);
    const one = all.length === 1 ? all[0].it : null;
    const c = one?.w ? middle(one) : one && !one.points ? one : { x: (box[0] + box[3]) / 2, z: (box[2] + box[5]) / 2 };
    const t = (a * Math.PI) / 180, cos = Math.round(Math.cos(t) * 1e9) / 1e9, sin = Math.round(Math.sin(t) * 1e9) / 1e9;
    const about = (x, z) => [tidy(c.x + (x - c.x) * cos + (z - c.z) * sin), tidy(c.z + (z - c.z) * cos - (x - c.x) * sin)];
    for (const { list, it } of all) {
      if (list === 'paths') it.points = it.points.map(([x, y, z]) => { const [p, q] = about(x, z); return [p, y, q]; });
      else if (list === 'blocks') {
        const m = middle(it), [x, z] = about(m.x, m.z);
        if (isDug(it)) swapSides(it); else it.turn = (((it.turn ?? 0) + a) % 360 + 360) % 360;
        it.x = tidy(x - it.w / 2); it.z = tidy(z - it.d / 2);
        if (it.dx || it.dz) [it.dx, it.dz] = [tidy((it.dx ?? 0) * cos + (it.dz ?? 0) * sin), tidy((it.dz ?? 0) * cos - (it.dx ?? 0) * sin)];
      } else {
        [it.x, it.z] = about(it.x, it.z);
        if (it.yaw !== undefined) it.yaw = ((it.yaw + a) % 360 + 360) % 360;
      }
    }
    this.commit();
    this.panels();
  }

  /** Take a block earlier or later in the order the rock is dug in: where two overlap, the later one wins. */
  _reorder(way) {
    const { i } = this.sel[0], to = way > 0 ? this.doc.blocks.length - 1 : 0;
    this.doc.blocks.splice(to, 0, ...this.doc.blocks.splice(i, 1));
    this._select('blocks', to);
    this.commit();
    this.panels();
    toast(way > 0 ? 'It wins over everything it overlaps now.' : 'Everything that overlaps it wins now.');
  }

  /** A room inside a lump: hollow it out, leaving walls. */
  _hollow() {
    const b = this.current, t = Math.min(1, b.w / 4, b.d / 4);
    this.doc.blocks.push({ of: 'air', look: 'stone', x: tidy(b.x + t), y: b.y, z: tidy(b.z + t), w: tidy(b.w - 2 * t), h: tidy(Math.max(0.5, b.h - Math.min(1, b.h / 4))), d: tidy(b.d - 2 * t) });
    this._select('blocks', this.doc.blocks.length - 1);
    this.commit();
    this.panels();
  }

  // ---- walking, and what might be wrong -------------------------------------------------------------------------

  toggleWalk() { this.walking = !this.walking; this.stale = true; this.panels(); }

  _reach() {
    if (this.walk) return this.walk;
    const start = this.doc.things.find((t) => t.kind === 'player start');
    this.walk = start ? reach(this.doc, start, asBlocks(this.doc.things)) : { spots: [], at: () => false };
    return this.walk;
  }

  /** Things worth knowing about the level: [{ text, bad, go (what to select) }]. */
  _checks() {
    const { doc, stage } = this, out = [];
    const say = (text, bad, list, i) => out.push({ text, bad, go: list ? { list, i } : null });
    const names = new Set([...doc.things, ...doc.blocks].map((t) => t.name).filter(Boolean));
    if (!doc.things.some((t) => t.kind === 'player start')) say('There is no player start.', true);
    this._shipChecks(say);
    doc.things.forEach((t, i) => {
      if (SIGN[t.kind]?.floats) return null;
      if (stage.inRock({ x: t.x, y: t.y + (SIGN[t.kind]?.hangs ? -0.2 : 0.2), z: t.z })) return say(`${t.kind} is inside the ${stage.inLump({ x: t.x, y: t.y + 0.2, z: t.z }) || !doc.land ? 'rock' : 'ground'}`, true, 'things', i);
      if (SIGN[t.kind]?.hangs || t.kind === 'trigger' || t.kind === 'boat') return null;
      const f = stage.floorUnder(t, true, (u) => u.list === 'things' && u.i === i);
      if (f === null || t.y - f > 0.3) say(`${t.kind} is ${f === null ? 'over nothing' : `${tidy(t.y - f)} m off the floor`}`, true, 'things', i);
      return null;
    });
    doc.blocks.forEach((b, i) => {
      if (b.when && !names.has(b.when)) say(`${b.name || 'a block'} moves when "${b.when}", but nothing has that name`, true, 'blocks', i);
      if (steepness(b) > BODY.slope + 1) say(`${b.name || b.shape} is too steep to walk up (${Math.round(steepness(b))} degrees, and ${BODY.slope} is the most)`, true, 'blocks', i);
      const m = middle(b), shut = (y) => stage.inRock({ x: m.x, y, z: m.z });
      if (b.of === 'air' && b.look !== 'sky' && b.h < BODY.height && b.h > 0.9 && shut(b.y - 0.1) && shut(b.y + b.h + 0.1)) say(`${b.name || 'a space'} is too low to walk through (${b.h} m)`, true, 'blocks', i);
    });
    // (on a whole island, finding everywhere that can be walked to takes a moment: only once it has been asked for)
    doc.things.forEach((t, i) => { if (t.kind === 'prize' && (!doc.land || this.walking)) say(this._reach().at(t.x, t.y, t.z) ? 'the prize can be walked to: no magic needed' : 'the prize can\'t be reached without magic', false, 'things', i); });
    return out;
  }

  /** Where the ship will lie (level/mooring.js), or null if the level has none. */
  _berth() {
    const ship = this.doc.things.find((t) => t.kind === 'ship');
    return ship ? mooring(this.doc, ship, this.stage.rock, this.stage.land) : null;
  }

  _shipChecks(say) {
    const { doc, stage } = this, sea = doc.sea ?? 0;
    const ships = doc.things.map((t, i) => [t, i]).filter(([t]) => t.kind === 'ship');
    if (doc.land && !ships.length) say('There is no ship: put one down (the thing tool) where she is to lie, and the level can be come to by sea.', false);
    if (ships.length > 1) say('There is more than one ship: only the first is used.', true, 'things', ships[1][1]);
    if (!ships.length) return;
    const [, i] = ships[0], m = this._berth();
    if (doc.sea === undefined) return say('The ship needs sea: give the level a sea height.', true, 'things', i);
    if (m.dock === null) say('The ship has nothing beside her to put her plank down on: a jetty, a quay or a rock within 14 m of her side, between 0.3 and 3.6 m above the water.', true, 'things', i);
    const { land } = stage;
    if (!land) return null;
    const bow = { x: Math.sin(m.heading), z: -Math.cos(m.heading) }, star = { x: Math.cos(m.heading), z: Math.sin(m.heading) };
    const shallow = (x, z) => sea - land.at(x, z) < DRAUGHT;
    let aground = false;
    for (let z = -20; z <= 13 && !aground; z += 3) for (const k of [-0.8, 0, 0.8]) { const lx = beam(z) * k; if (shallow(m.x + star.x * lx - bow.x * z, m.z + star.z * lx - bow.z * z)) { aground = true; break; } }
    if (aground) say(`The ship would be aground where she lies: she needs ${DRAUGHT} m of water under her.`, true, 'things', i);
    const { inward, outward } = lanes(m);
    const blocked = (line) => line.some((p, n) => n % 3 === 0 && p.s < line[line.length - 1].s - 22 + (line === outward ? 44 : 0) && (line !== outward || p.s > 22) && shallow(p.x, p.z));
    if (!aground && blocked(inward)) say('The ship\'s way in (the dashed line) crosses land or shallows.', true, 'things', i);
    if (!aground && blocked(outward)) say('The ship\'s way out (the dotted line) crosses land or shallows.', true, 'things', i);
    return null;
  }

  // ---- the panels either side ---------------------------------------------------------------------------------------

  panels(focus = false) {
    const { left, right, help } = this.shell;
    this.stage.show(this.doc); // (the checks ask it things)
    const t = TOOLS.find((x) => x.id === this.tool);
    const pick = (label, on, run, title) => h('button', { class: on && 'on', onclick: () => { run(); this.stale = true; this.panels(); }, title }, label);
    left.replaceChildren(...[
      h('h3', {}, 'tools'),
      h('div', { class: 'tools one' }, TOOLS.map((x) => h('button', { class: x.id === this.tool && 'on', onclick: () => this.setTool(x.id) }, x.label, h('kbd', {}, x.key.toUpperCase())))),
      ...this._options(pick),
      h('h3', {}, 'grid, metres', h('kbd', {}, '[ ]')),
      h('div', { class: 'chips' }, GRIDS.map((s) => pick(`${s}`, s === this.step, () => { this.step = s; }))),
      h('h3', {}, 'storeys', h('kbd', {}, 'PgUp PgDn')),
      h('div', { class: 'kinds' },
        h('button', { class: `kind${this.slice === null ? ' on' : ''}`, onclick: () => this.setStorey(null) }, 'the whole level'),
        this.storeys().map((y) => h('button', { class: `kind${this.slice !== null && y === this.level ? ' on' : ''}`, onclick: () => this.setStorey(y), title: `the floor at ${y} metres` }, h('span', {}, `${y} m`), h('small', {}, this._roomsAt(y))))),
      !this.doc.land && h('label', { class: 'field' }, 'draw spaces at height, metres', h('input', { type: 'number', step: 0.5, value: this.level, onchange: (e) => { this.level = +e.target.value || 0; this.stale = true; } })),
      this.slice !== null && h('label', { class: 'field' }, `sliced at ${this.slice} m`, h('input', { type: 'range', min: this.level, max: this.level + 12, step: 0.25, value: this.slice, oninput: (e) => { this.slice = +e.target.value + 0.05; e.target.parentNode.firstChild.textContent = `sliced at ${this.slice} m`; this.stale = true; } })),
      h('h3', {}, 'show'),
      h('button', { class: `wide2${this.walking ? ' on' : ''}`, onclick: () => this.toggleWalk(), title: 'Walking, jumping a metre and leaping gaps, but no spells, and no machinery.' }, 'where you can walk', h('kbd', {}, 'X')),
    ].flat().filter(Boolean));
    right.replaceChildren(...[this._inspector(), this._tryIt(), this._about(), this._contents()].flat().filter(Boolean));
    this.shell.views.replaceChildren(...LAYOUTS.map(([id], i) => h('button', { class: id === this.layout && 'on', onclick: () => this.setLayout(id) }, id === 'all' ? 'all four' : VIEWS[id].label, h('kbd', {}, i + 1))));
    help.replaceChildren(
      h('b', {}, `${t.label}: `), t.help,
      h('span', { class: 'dim' }, '   |   Right-drag: look round (and WASD QE to fly)   Space-drag, middle-drag: move   wheel, pinch: zoom   |   F: frame   0: all   1-5: views   Q E: turn   arrows: nudge, with Shift up and down   Cmd-D copy   Cmd-Z undo   H: hide notes   ?: how it all works'),
    );
    this.shell.title(this);
    this.stale = true;
    if (focus) right.querySelector('[data-first]')?.focus();
  }

  _roomsAt(y) { const n = this.doc.blocks.filter((b) => b.of === 'air' && tidy(b.y) === y && b.name); return n.slice(0, 2).map((b) => b.name).join(', ').slice(0, 22); }

  /** What the tool in hand will make next. */
  _options(pick) {
    const n = this.next;
    const num = (label, obj, key) => h('label', { class: 'field number' }, label, h('input', { type: 'number', step: 0.5, min: 0.1, value: obj[key], onchange: (e) => { obj[key] = Math.max(0.05, +e.target.value || 1); } }));
    if (this.tool === 'room') return [h('h3', {}, 'the next space'), h('div', { class: 'chips' }, Object.entries(LOOKS).map(([id, name]) => pick(name, n.room.look === id, () => { n.room.look = id; }))), num('how high, metres', n.room, 'h')];
    if (this.tool === 'door') return [h('h3', {}, 'the next doorway'), num('wide', n.door, 'w'), num('high', n.door, 'h'), h('div', { class: 'chips' }, [['', 'open'], ['wood', 'wooden door'], ['iron', 'bars'], ['web', 'web'], ['stone', 'stone slab'], ['dirt', 'dirt']].map(([id, name]) => pick(name, n.door.fill === id, () => { n.door.fill = id; })))];
    if (this.tool === 'thing') return [h('h3', {}, 'which thing'), h('div', { class: 'kinds' }, THINGS.map((k) => h('button', { class: `kind${k.id === n.thing ? ' on' : ''}`, title: k.about, onclick: () => { n.thing = k.id; this.panels(); } }, h('i', {}, k.sign), h('span', {}, k.id))))];
    if (this.tool === 'land') {
      const b = n.land;
      const range = (label, obj, key, min, max, step, unit) => h('label', { class: 'field' }, `${label}: ${obj[key]} ${unit}`, h('input', { type: 'range', min, max, step, value: obj[key], oninput: (e) => { obj[key] = +e.target.value; e.target.parentNode.firstChild.textContent = `${label}: ${obj[key]} ${unit}`; this.stale = true; } }));
      return [
        h('h3', {}, 'the brush'),
        h('div', { class: 'chips' }, BRUSHES.map(([id, name]) => pick(name, b.mode === id, () => { b.mode = id; }))),
        range('across', b, 'r', 4, 60, 2, 'm (its radius)'),
        (b.mode === 'raise' || b.mode === 'lower') && range('how fast', b, 'power', 1, 20, 1, 'm a second'),
        b.mode === 'level' && h('label', { class: 'field' }, 'level it to, metres', h('input', { type: 'number', step: 0.5, value: b.flat ?? '', placeholder: 'the height where the drag starts', onchange: (e) => { b.flat = e.target.value === '' ? undefined : +e.target.value; } })),
        h('p', { class: 'dim' }, this.doc.land ? `The sea is at ${this.doc.sea ?? 0} m: under about ${(this.doc.sea ?? 0) + 1.6} m the ground is sand. Shift swaps raise and lower.` : 'This level has no land yet: "give it land to shape", under "this level".'),
      ];
    }
    if (this.tool === 'plant') {
      const b = n.plant;
      return [
        h('h3', {}, 'what to paint'),
        h('div', { class: 'kinds' }, [...Object.entries(COVER), [' ', 'nothing: clear it']].map(([id, name]) => h('button', { class: `kind${id === b.what ? ' on' : ''}`, onclick: () => { b.what = id; this.panels(); } }, h('i', {}, id), h('span', {}, name)))),
        h('label', { class: 'field' }, `across: ${b.r} m (its radius)`, h('input', { type: 'range', min: 4, max: 60, step: 2, value: b.r, oninput: (e) => { b.r = +e.target.value; e.target.parentNode.firstChild.textContent = `across: ${b.r} m (its radius)`; this.stale = true; } })),
        h('p', { class: 'dim' }, 'Trees come up where it is painted when the level is walked, clear of whatever is built there. Single trees are things.'),
      ];
    }
    if (this.tool === 'path') return [h('h3', {}, 'which path'), h('div', { class: 'kinds' }, PATHS.map((k) => h('button', { class: `kind${k === n.path ? ' on' : ''}`, onclick: () => { n.path = k; this.panels(); } }, k)))];
    if (this.tool === 'block') {
      return [
        h('h3', {}, 'the next block'),
        h('div', { class: 'kinds' }, Object.entries(MATERIALS).filter(([id]) => id !== 'air').map(([id, m]) => h('button', { class: `kind${id === n.block.of ? ' on' : ''}`, title: m.about, onclick: () => { n.block.of = id; this.panels(); } }, h('i', { style: `background:${m.fill}` }, ''), h('span', {}, m.name)))),
        n.block.of !== 'water' && h('div', { class: 'chips' }, SHAPES.map((s) => pick(s, n.block.shape === s, () => { n.block.shape = s; }))),
        num('how high, metres', n.block, 'h'),
        h('p', { class: 'dim' }, MATERIALS[n.block.of].about),
      ];
    }
    return [];
  }

  _input(f, it) {
    const after = f.type === 'select' || f.key === 'when' || f.key === 'kind' ? () => this.panels() : null;
    const el = this._field(f, it, after);
    if (f.list) { const id = `list-${f.key}`; el.querySelector('input').setAttribute('list', id); el.append(h('datalist', { id }, f.list.map((v) => h('option', { value: v })))); }
    return el;
  }

  _inspector() {
    const { sel } = this;
    if (!sel.length) return null;
    const row = h('div', { class: 'row' },
      h('button', { onclick: () => this.turn(1) }, 'turn', h('kbd', {}, 'Q E')), h('button', { onclick: () => this.copySelected() }, 'copy', h('kbd', {}, '⌘D')), h('button', { onclick: () => this.deleteSelected() }, 'delete', h('kbd', {}, 'Bksp')));
    if (sel.length > 1) {
      const blocks = this.chosen.filter((c) => c.list === 'blocks' && !isDug(c.it) && c.it.of !== 'water');
      return h('div', { class: 'inspect' }, h('h3', {}, `${sel.length} things selected`),
        blocks.length > 1 && h('button', { class: 'plain', onclick: () => { const g = this._freshGroup(); for (const b of blocks) b.it.group = g; this.commit(); this.panels(); toast('They are one piece now: they stand, and fall, together.'); } }, `join ${blocks.length} blocks into one piece`), row);
    }
    const it = this.current, { list } = sel[0];
    const num = (key, label) => this._field({ key, label, type: 'number', step: this.step }, it);
    const parts = [h('h3', {}, list === 'blocks' ? MATERIALS[it.of]?.name ?? it.of : list === 'things' ? it.kind : LISTS[list])];
    if (list === 'blocks') parts.push(blockFields(it, this.doc).map((f) => this._input(f, it)));
    if (list === 'things') parts.push(SIGN[it.kind]?.about && h('p', { class: 'dim' }, SIGN[it.kind].about), thingFields(it, this.doc).map((f) => this._input(f, it)));
    if (list === 'paths') parts.push(this._input({ key: 'name', label: 'name', type: 'text', first: true }, it), this._input({ key: 'kind', label: 'what sort', type: 'text', list: PATHS }, it), this._input({ key: 'note', label: 'note', type: 'area' }, it));
    if (list === 'notes') parts.push(this._input({ key: 'text', label: 'note', type: 'area', first: true }, it));
    if (list !== 'paths') parts.push(h('div', { class: 'three' }, num('x', 'east'), num('y', 'up'), num('z', 'south')));
    if (list === 'blocks') {
      parts.push(h('div', { class: 'three' }, num('w', 'wide'), num('h', 'high'), num('d', 'deep')));
      if (!isDug(it) && it.of !== 'water') parts.push(num('turn', 'turned, degrees'));
      const steep = steepness(it);
      if (steep !== null) parts.push(h('p', { class: steep > BODY.slope + 1 ? 'bad' : 'dim' }, `${Math.round(steep)} degrees${steep > BODY.slope + 1 ? `: too steep to walk up (${BODY.slope} is the most)` : ''}`));
      const cost = sliceCost(it), m = MATERIALS[it.of];
      if (cost !== null) parts.push(h('p', { class: 'dim' }, `A thin cut right across costs about ${cost < 1 ? cost.toFixed(1) : Math.round(cost)} of the wizard's 20 magic.${m.flammable ? ' It burns.' : ''}${m.density < 1 ? ' It floats.' : ''}`));
      if (isDug(it)) parts.push(h('div', { class: 'row' }, h('button', { onclick: () => this._reorder(1), title: 'Where blocks overlap, the later one wins.' }, 'dig last'), h('button', { onclick: () => this._reorder(-1) }, 'dig first'), it.of === 'rock' && h('button', { onclick: () => this._hollow() }, 'hollow it out')));
    }
    if (list === 'things') {
      if (it.yaw !== undefined) parts.push(num('yaw', 'facing, degrees (0 south, 90 east)'));
      parts.push(h('button', { class: 'plain', onclick: () => { const f = this.stage.floorUnder({ ...it, y: it.y + 0.3 }, true, (u) => u.list === 'things' && u.i === sel[0].i); if (f !== null) { it.y = tidy(f); this.commit(); this.panels(); } } }, 'drop it to the floor'));
    }
    return h('div', { class: 'inspect' }, parts, row);
  }
  _freshGroup() { const g = new Set(this.doc.blocks.map((b) => b.group)); let n = 1; while (g.has(`piece ${n}`)) n++; return `piece ${n}`; }

  _tryIt() {
    const checks = this._checks();
    return h('div', {},
      h('h3', {}, 'try it'),
      h('button', { class: 'wide', onclick: () => this.walkIt() }, 'walk it'),
      h('button', { class: 'plain', onclick: () => this.walkIt(true) }, 'walk it from where I am looking'),
      this.doc.things.some((t) => t.kind === 'ship') && h('button', { class: 'plain', onclick: () => this.walkIt(false, true) }, 'walk it, coming in by sea aboard the ship'),
      checks.map((c) => h('button', { class: `plain check${c.bad ? ' bad' : ''}`, onclick: () => { if (c.go) { this._select(c.go.list, c.go.i); this.fit(); this.panels(); } } }, `${c.bad ? '!' : '-'} ${c.text}`)));
  }

  _about() {
    return h('div', {}, h('h3', {}, 'this level'),
      this._field({ key: 'about', label: 'what it is, in a line or two', type: 'area' }, this.doc),
      this._field({ key: 'knows', label: 'glyphs the wizard starts with', type: 'text', hint: 'none' }, this.doc),
      this._field({ key: 'sea', label: 'it is an island: height of the sea, metres', type: 'number', step: 0.5, hint: 'no sea' }, this.doc, () => this.panels()),
      this.doc.sea !== undefined && this._field({ key: 'getaway', label: 'when the prize is taken', type: 'select', options: GETAWAYS }, this.doc),
      this._landPanel());
  }

  /** An island's drawn ground: giving the level one, how big it is, hiding it to work under it. */
  _landPanel() {
    const { doc } = this;
    if (!doc.land) {
      return [
        h('button', { class: 'wide2', style: 'margin-top:8px', onclick: () => this.giveLand() }, 'give it land to shape'),
        h('p', { class: 'dim' }, 'An island with hills, beaches and woods, drawn with "shape the land". A level with land does not start as solid rock: buildings and cellars are blocks of solid rock put on it or in it, with spaces dug out of those.'),
      ];
    }
    return [
      h('label', { class: 'field' }, 'the land, metres across', h('select', { onchange: (e) => { doc.land = resized(doc.land, +e.target.value); this.commit(); this.fit(true); this.panels(); } }, SIZES.map((v) => h('option', { value: v, selected: v === doc.land.size }, `${v} m`)))),
      h('div', { class: 'row' },
        h('button', { class: !this.stage.showLand && 'on', title: 'To get at what is under it. Sections show it too.', onclick: () => { this.stage.showLand = !this.stage.showLand; this.stale = true; this.panels(); } }, this.stage.showLand ? 'hide the land' : 'the land is hidden'),
        h('button', { onclick: async () => { if (await choose('Take the drawn land away? The level goes back to being solid rock that spaces are dug out of.', [['take it away', true], ['cancel', null]])) { delete doc.land; this.stage.showLand = true; this.commit(); this.panels(); } } }, 'remove it')),
    ];
  }

  giveLand() {
    const { doc } = this;
    doc.sea ??= 0;
    doc.land = firstIsland(240);
    this.commit();
    this.setTool('land');
    this.fit(true);
    toast('An island to start from. Hold the mouse down on it to raise the ground; the other brushes are on the left.');
  }

  /** Everything in the level that has a name or a kind, to find it again. */
  _contents() {
    const title = { blocks: (b) => b.name || `${MATERIALS[b.of]?.name}${b.shape ? `, ${b.shape}` : ''}`, things: (t) => `${t.kind}${t.name ? ` "${t.name}"` : ''}${t.note ? `: ${t.note}` : ''}`, paths: (p) => p.name || p.kind, notes: (n) => n.text || '(empty note)' };
    const group = (label, list, test = () => true) => {
      const rows = this.doc[list].map((it, i) => [it, i]).filter(([it]) => test(it));
      return rows.length > 0 && h('details', { open: this._open?.[label] ?? false, ontoggle: (e) => { (this._open ??= {})[label] = e.target.open; } }, h('summary', {}, `${label} (${rows.length})`),
        h('div', { class: 'contents' }, rows.map(([it, i]) => h('button', { class: this.isOn(list, i) && 'on', onclick: (e) => { this._select(list, i, e.shiftKey); this.tool = 'select'; this._show(); this.panels(); } }, title[list](it).slice(0, 60)))));
    };
    return [h('h3', {}, 'what is in it'), group('spaces', 'blocks', (b) => b.of === 'air'), group('blocks', 'blocks', (b) => b.of !== 'air'), group('things', 'things'), group('paths', 'paths'), group('notes', 'notes')];
  }

  /** Bring what is selected into view if it isn't. */
  _show() {
    const b = this.bounds();
    if (!b) return;
    if (this.slice !== null && b[1] > this.slice) this.slice = null;
    const t = this.look.target;
    [t.x, t.y, t.z] = [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
  }

  status() {
    const { hover: p, drag: d } = this;
    let text = '';
    if (p && this.width) {
      const v = this.viewAt(p.x, p.y);
      if (d?.do === 'box') text = `${d.item.w} wide x ${d.item.d} deep x ${d.item.h} high`;
      else if (d?.do === 'size') { const b = this.current; text = `${b.w} wide x ${b.d} deep x ${b.h} high`; } else if (v.cam) {
        const hit = this.stage.pick(v, p.x, p.y, this.slice, this.doc)[0];
        if (hit) { const b = this.doc.blocks[hit.list === 'blocks' ? hit.i : -1], t = hit.list === 'things' ? this.doc.things[hit.i] : null; text = `${t?.kind ?? (b ? b.name || MATERIALS[b.of].name : hit.land ? (hit.p.y < (this.doc.sea ?? 0) ? 'sea bed' : 'the ground') : 'rock')}   x ${hit.p.x.toFixed(1)}  y ${hit.p.y.toFixed(1)}  z ${hit.p.z.toFixed(1)}`; }
      }
    }
    this.shell.status.textContent = text;
  }

  async walkIt(here = false, bySea = false) {
    if ((this.dirty || !this.name) && !(await this.save())) return;
    const t = this.look.target;
    const url = `./?scene=sketch&name=${encodeURIComponent(this.name)}&home=off${bySea ? '&via=ship' : ''}${here ? `&from=${[t.x, this.stage.floorUnder({ ...t, y: Math.min(t.y + 1, this.slice ?? 1e9) }) ?? t.y, t.z].map((n) => n.toFixed(1)).join(',')}` : ''}`;
    // (saving takes a moment, and some browsers won't open a page that long after the click)
    if (window.open(url, 'ascizard-walk')) return;
    dialog((close) => [h('p', {}, 'Ready:'), h('a', { href: url, target: 'ascizard-walk', onclick: () => close() }, `walk round "${this.name}"`)]);
  }

  // ---- drawing ------------------------------------------------------------------------------------------------------

  frame(dt) {
    const { canvas } = this.shell;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, hh = canvas.clientHeight;
    if (!w || !hh) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hh * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hh * dpr); this.stale = true; }
    this.width = w; this.height = hh;
    if (!this.fitted) this.fit(true);
    if (this.drag?.do === 'orbit' && this.keysDown.size) this._fly(dt); else if (!this.drag) this.keysDown.clear();
    if (this.drag?.do === 'land' && this.hover) this._brush(dt);
    if (!this.stale) return;
    this.stale = false;
    const { stage, views } = this;
    const d = this.drag;
    const doc = d?.do === 'box' && d.item.w ? { ...this.doc, blocks: [...this.doc.blocks, d.item] } : this.doc; // what is being dragged out shows as if it were there
    stage.show(doc);
    stage.showGrid(this.look.target, this.level, this.step);
    stage.grid.visible = this.tool === 'room' && !this.doc.land;
    stage.showWalk(this.walking && !d ? this._reach().spots : null);
    for (const v of views) stage.aim(v, this.look);
    stage.draw(views, w, hh, dpr, this.slice);
    const { ctx } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hh);
    ctx.textBaseline = 'middle';
    this.boxes = [];
    for (const v of views) {
      ctx.save();
      ctx.beginPath(); ctx.rect(v.x, v.y, v.w, v.h); ctx.clip();
      this._drawMarks(ctx, v);
      ctx.restore();
      if (views.length > 1) { ctx.strokeStyle = INK; ctx.lineWidth = 1; ctx.strokeRect(v.x + 0.5, v.y + 0.5, v.w, v.h); }
      if (views.length > 1) this.tag(ctx, VIEWS[v.id].label + (v.id === 'south' ? ', cut at the dashed line' : v.id === 'east' ? ', cut at the dotted line' : ''), v.x + 10, v.y + v.h - 14, { color: SOFT });
    }
    this._drawSweep(ctx);
  }

  /** The brush is down on the land: work on it for as long as it is held there. */
  _brush(dt) {
    const d = this.drag, p = this._landPoint(d.v, this.hover.x, this.hover.y);
    if (!p) return;
    const { land } = this.doc, b = this.next.land;
    let changed;
    if (this.tool === 'plant') changed = plant(land, this.next.plant.what, p.x, p.z, this.next.plant.r);
    else {
      const mode = d.shift && b.mode === 'raise' ? 'lower' : d.shift && b.mode === 'lower' ? 'raise' : b.mode;
      changed = sculpt(land, mode, p.x, p.z, b.r, mode === 'smooth' ? 8 * dt : mode === 'level' ? 6 * dt : b.power * dt, d.to);
    }
    if (changed) { this.stage.landStale = true; this.stale = true; }
  }

  _fly(dt) {
    const k = this.keysDown, t = this.look.target, s = Math.sin(this.look.yaw), c = Math.cos(this.look.yaw), v = Math.max(6, this.look.dist * 0.7) * dt;
    const f = (k.has('w') ? 1 : 0) - (k.has('s') ? 1 : 0), r = (k.has('d') ? 1 : 0) - (k.has('a') ? 1 : 0);
    t.x += (-s * f + c * r) * v; t.z += (-c * f - s * r) * v;
    t.y += ((k.has('e') ? 1 : 0) - (k.has('q') ? 1 : 0)) * v;
    this.stale = true;
  }

  /** A few words on a scrap of paper. */
  tag(ctx, text, x, y, { color = INK, size = 11, back = '#f4f1e8', align = 'left' } = {}) {
    ctx.font = `${size}px ${MONO}`;
    const w = ctx.measureText(text).width, x0 = align === 'center' ? x - w / 2 : x;
    if (back) { ctx.globalAlpha = 0.82; ctx.fillStyle = back; ctx.fillRect(x0 - 3, y - size * 0.75, w + 6, size * 1.5); ctx.globalAlpha = 1; }
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.fillText(text, x0, y);
    return w;
  }

  _line(ctx, v, pts, { color = INK, width = 1.5, dash = [], shut = false } = {}) {
    const q = pts.map((p) => this.stage.project(v, p));
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = shut ? 0 : 1; i < q.length; i++) { const a = q[(i + q.length - 1) % q.length], b = q[i]; if (a.ahead && b.ahead) { ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); } }
    ctx.stroke();
    ctx.setLineDash([]);
    return q;
  }

  _drawMarks(ctx, v) {
    const { stage, doc } = this;
    const at = (p) => stage.project(v, p);
    const t = this.look.target;
    if (v.id === 'plan' && this.layout === 'all') { // where the two sections are taken
      this._line(ctx, v, [{ x: -900, y: 0, z: t.z }, { x: 900, y: 0, z: t.z }], { color: BLUE, width: 1, dash: [8, 5] });
      this._line(ctx, v, [{ x: t.x, y: 0, z: -900 }, { x: t.x, y: 0, z: 900 }], { color: BLUE, width: 1, dash: [2, 4] });
    }
    // what things are called
    if (this.showNotes) {
      for (const [i, b] of doc.blocks.entries()) {
        if (b.of !== 'air' || !b.name) continue;
        const p = this._nameSpot(b, i);
        if (!this.visible(v, p) && !(v.id !== 'plan' && v.id !== 'solid' && this._cuts(v, b))) continue;
        if (v.id === 'south') p.y = b.y + b.h / 2;
        if (v.id === 'east') p.y = b.y + b.h / 2;
        const q = at(p), side = at({ x: p.x + (v.id === 'east' ? 0 : b.w / 2), y: p.y, z: p.z + (v.id === 'east' ? b.d / 2 : 0) });
        if (!q.ahead || Math.abs(side.x - q.x) < 22 || (v.id === 'solid' && stage.hidden(v, p, this.slice))) continue;
        this.tag(ctx, b.name, q.x, q.y, { color: SOFT, size: 11, align: 'center', back: null });
      }
    }
    for (const [i, p] of doc.paths.entries()) this._drawPath(ctx, v, p, this.isOn('paths', i));
    // what works what
    for (const b of doc.blocks) {
      if (!b.when) continue;
      const from = doc.things.find((q) => q.name === b.when) ?? doc.blocks.find((q) => q.name === b.when);
      if (!from) continue;
      const a = from.w ? middle(from) : from, m = middle(b);
      if (b.of === 'water') m.y = b.y + b.h;
      if (!this.visible(v, a)) continue;
      const on = this.chosen.some((c) => c.it === b || c.it === from);
      if (!on && b.of === 'water') continue; // (the sea would be joined to everything)
      this._line(ctx, v, [a, m, { x: m.x + (b.dx ?? 0), y: m.y + (b.dy ?? 0), z: m.z + (b.dz ?? 0) }], { color: on ? RED : '#b0742a', width: on ? 2 : 1.2, dash: [3, 3] });
    }
    doc.things.forEach((th, i) => { if (th.kind === 'ship') this._drawShip(ctx, v, th, this.isOn('things', i)); });
    doc.things.forEach((th, i) => { if (this.visible(v, th)) this._drawThing(ctx, v, th, this.isOn('things', i)); });
    if ((this.tool === 'land' || this.tool === 'plant') && doc.land && this.hover && this.viewAt(this.hover.x, this.hover.y) === v) {
      // the brush: a ring lying on the ground
      const p = this._landPoint(v, this.hover.x, this.hover.y), r = this.tool === 'plant' ? this.next.plant.r : this.next.land.r;
      if (p) this._line(ctx, v, Array.from({ length: 48 }, (_, k) => { const a = (k * Math.PI) / 24, x = p.x + Math.cos(a) * r, z = p.z + Math.sin(a) * r; return { x, y: Math.max(this.stage.land.at(x, z), doc.sea ?? 0) + 0.15, z }; }), { color: RED, width: 1.5, shut: true });
    }
    for (const b of doc.blocks) { // where water will come up to
      if (b.of !== 'water' || !b.when) continue;
      const y = b.y + b.h + (b.dy ?? 0), top = cornersOf(b).slice(0, 4).map((p) => ({ x: p.x + (b.dx ?? 0), y, z: p.z + (b.dz ?? 0) }));
      if (y > (this.slice ?? Infinity)) continue;
      const q = this._line(ctx, v, top, { color: BLUE, width: 1.5, dash: [2, 3], shut: true });
      if (this.showNotes && q[3].ahead) this.tag(ctx, `${b.name || 'water'}: ${tidy(y)} m`, q[3].x + 4, q[3].y - 8, { color: BLUE, size: 10 });
    }
    for (const { list, it } of this.chosen) if (list === 'blocks') this._drawBox(ctx, v, it, RED, 2);
    if (this.drag?.do === 'box' && this.drag.item.w) {
      const b = this.drag.item;
      this._drawBox(ctx, v, b, RED, 2);
      const q = at({ x: b.x + b.w, y: b.y, z: b.z + b.d });
      if (q.ahead) this.tag(ctx, `${b.w} x ${b.d} x ${b.h} high`, q.x + 8, q.y + 12, { color: RED });
    }
    if (this.tool === 'door' && this.hover && !this.drag && this.viewAt(this.hover.x, this.hover.y) === v) {
      const door = this.doorAt(v, this.hover.x, this.hover.y);
      if (door) this._drawBox(ctx, v, door.b, door.through ? '#2a8a4a' : RED, 2);
    }
    if (this.showNotes) doc.notes.forEach((n, i) => { if (this.visible(v, n)) this._drawNote(ctx, v, n, i, this.isOn('notes', i)); });
    if (this.tool === 'select' || this.sel.length) {
      for (const a of this.handles(v)) {
        const q = at(a.at);
        if (!q.ahead) continue;
        ctx.fillStyle = '#fffdf6'; ctx.strokeStyle = RED; ctx.lineWidth = 1.5;
        if (a.kind === 'lift') {
          ctx.beginPath(); ctx.moveTo(q.x, q.y - 6); ctx.lineTo(q.x, q.y - 20); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(q.x, q.y - 34); ctx.lineTo(q.x + 6, q.y - 20); ctx.lineTo(q.x - 6, q.y - 20); ctx.closePath(); ctx.fill(); ctx.stroke();
        } else { ctx.fillRect(q.x - 4, q.y - 4, 8, 8); ctx.strokeRect(q.x - 4, q.y - 4, 8, 8); }
      }
    }
    const m = this.drag?.do === 'measure' ? this.drag : this.measured;
    if (m) {
      this._line(ctx, v, [m.a, m.b], { color: RED, width: 2 });
      const q = at(m.b), up = m.b.y - m.a.y, flat = Math.hypot(m.b.x - m.a.x, m.b.z - m.a.z);
      const rise = BODY.leap ** 2 - 2 * BODY.gravity * up, far = rise < 0 ? 0 : (BODY.run * (BODY.leap + Math.sqrt(rise))) / BODY.gravity;
      if (q.ahead) this.tag(ctx, `${flat.toFixed(1)} m across, ${up >= 0 ? 'up' : 'down'} ${Math.abs(up).toFixed(1)}: ${flat <= far && up <= BODY.jump ? 'a running leap makes it' : up > BODY.jump ? 'too high to jump' : 'too far to leap'}`, q.x + 10, q.y, { color: RED });
    }
  }

  /** Where to write a space's name: the middle of its floor, or if something else has been put there, wherever it still is itself. */
  _nameSpot(b, i) {
    for (const [u, w] of [[0.5, 0.5], [0.5, 0.88], [0.12, 0.5], [0.5, 0.12], [0.88, 0.5]]) {
      const p = { x: b.x + b.w * u, y: b.y + 0.05, z: b.z + b.d * w };
      if (this.stage.spaceAt(p) === i) return p;
    }
    return { x: b.x + b.w / 2, y: b.y + 0.05, z: b.z + b.d / 2 };
  }

  _cuts(v, b) { const a = v.id === 'south' ? ['z', 'd'] : ['x', 'w'], t = this.look.target[a[0]]; return b[a[0]] <= t && b[a[0]] + b[a[1]] >= t; }

  _drawBox(ctx, v, b, color, width) {
    const c = cornersOf(b);
    for (const i of [0, 4]) this._line(ctx, v, c.slice(i, i + 4), { color, width, shut: true });
    for (let i = 0; i < 4; i++) this._line(ctx, v, [c[i], c[i + 4]], { color, width });
  }

  _drawPath(ctx, v, it, on) {
    const pts = it.points.filter(([, y]) => y <= (this.slice ?? Infinity)).map(([x, y, z]) => ({ x, y: y + 0.3, z }));
    if (pts.length < (this.drag?.do === 'path' && on ? 1 : 2)) return;
    if (this.drag?.do === 'path' && on && this.hover) { const p = this.ground(v, this.hover.x, this.hover.y); if (p && this.viewAt(this.hover.x, this.hover.y) === v) pts.push({ x: p.x, y: p.y + 0.3, z: p.z }); }
    const color = on ? RED : PATH_COLOR[it.kind] ?? '#2a7a4a';
    const q = this._line(ctx, v, pts, { color, width: on ? 2.5 : 2, dash: it.kind === 'the way through' ? [] : [6, 4] });
    const [a, b] = q.slice(-2);
    if (a && b && a.ahead && b.ahead) { // they go somewhere: an arrowhead at the far end
      const t = Math.atan2(b.y - a.y, b.x - a.x);
      ctx.beginPath();
      for (const s of [-1, 1]) { ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - 10 * Math.cos(t + s * 0.45), b.y - 10 * Math.sin(t + s * 0.45)); }
      ctx.stroke();
    }
    if (on) { ctx.fillStyle = RED; for (const p of q) if (p.ahead) ctx.fillRect(p.x - 3.5, p.y - 3.5, 7, 7); }
    if (it.name && this.showNotes && q[0]?.ahead) this.tag(ctx, it.name, q[0].x + 8, q[0].y + 10, { color, size: 10 });
  }

  /** The ship, where she will lie: her outline on the water, her plank, and the ways she comes in and goes out. */
  _drawShip(ctx, v, it, on) {
    const m = mooring(this.doc, it, this.stage.rock, this.stage.land), y = (this.doc.sea ?? 0) + 0.1;
    const bow = { x: Math.sin(m.heading), z: -Math.cos(m.heading) }, star = { x: Math.cos(m.heading), z: Math.sin(m.heading) };
    const at = (lx, lz) => ({ x: m.x + star.x * lx - bow.x * lz, y, z: m.z + star.z * lx - bow.z * lz }); // (aboard, forward is -z)
    const hull = [];
    for (let z = -21.5; z <= 14.5; z += 1.5) hull.push(at(beam(z), z));
    for (let z = 14.5; z >= -21.5; z -= 1.5) hull.push(at(-beam(z), z));
    const color = on ? RED : m.dock === null ? '#b0742a' : INK;
    this._line(ctx, v, hull, { color, width: on ? 2.5 : 1.6, shut: true });
    this._line(ctx, v, [at(0, -21.5), at(0, -27)], { color, width: on ? 2.5 : 1.6 }); // her bowsprit: which end is the front
    if (m.landing) this._line(ctx, v, [at(m.side * 4.3, 0.7), { ...m.landing, y: m.dock }], { color: '#2a8a4a', width: 3 });
    const { inward, outward } = lanes(m);
    const line = (pts) => pts.filter((_, n) => n % 4 === 0).map((p) => ({ x: p.x, y, z: p.z }));
    this._line(ctx, v, line(inward), { color: BLUE, width: 1, dash: [8, 5] });
    this._line(ctx, v, line(outward), { color: BLUE, width: 1, dash: [2, 4] });
  }

  _drawThing(ctx, v, it, on) {
    const p = this.signAt(it), q = this.stage.project(v, p);
    if (!q.ahead) return;
    if (!on && v.id === 'solid' && this.stage.hidden(v, p, this.slice)) return;
    const up = this.stage.project(v, { x: p.x, y: p.y + 0.5, z: p.z }), side = this.stage.project(v, { x: p.x + 0.5, y: p.y, z: p.z });
    const size = Math.max(Math.hypot(up.x - q.x, up.y - q.y), Math.hypot(side.x - q.x, side.y - q.y)); // pixels to half a metre
    const R = clamp(size * 0.9, 6, 11);
    ctx.strokeStyle = on ? RED : INK; ctx.lineWidth = on ? 2.5 : 1.3; ctx.fillStyle = on ? '#f6d9d2' : '#fffdf6';
    if (it.yaw !== undefined && SIGN[it.kind]?.turns) {
      const a = (it.yaw * Math.PI) / 180, e = this.stage.project(v, { x: p.x + Math.sin(a) * 1.1, y: p.y, z: p.z + Math.cos(a) * 1.1 });
      if (e.ahead) { ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(e.x, e.y); ctx.stroke(); }
    }
    ctx.beginPath(); ctx.arc(q.x, q.y, R, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = on ? RED : INK;
    ctx.font = `bold ${R * 1.35}px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText((SIGN[it.kind] ?? SIGN['something else']).sign, q.x, q.y + R * 0.08);
    const label = `${SIGN[it.kind] ? '' : it.kind}${it.name ? ` ${it.name}` : ''}`.trim() || (on ? it.note : '');
    if (label && this.showNotes) this.tag(ctx, label.slice(0, 40), q.x + R + 5, q.y, { size: 10, color: on ? RED : INK });
  }

  _drawNote(ctx, v, it, i, on) {
    const q = this.stage.project(v, it);
    if (!q.ahead) return;
    // the whole of it when it is selected or pointed at; otherwise its first few words, or a scrap of paper if the view is small
    const open = on || (this.hover && !this.drag && Math.hypot(this.hover.x - q.x, this.hover.y - q.y) < 14);
    const lines = wrapText(it.text || '...', 34), shown = open ? lines : [this.layout === 'all' ? '"' : lines.length > 1 ? `${lines[0].slice(0, 22)} ...` : lines[0]];
    ctx.font = `10px ${MONO}`;
    const w = Math.max(...shown.map((l) => ctx.measureText(l).width)) + 10, hh = shown.length * 13 + 6;
    const box = { v, i, x: q.x + 8, y: q.y - hh - 6, w, h: hh };
    ctx.strokeStyle = on ? RED : SOFT; ctx.lineWidth = on ? 2 : 1;
    ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(box.x, box.y + box.h); ctx.stroke();
    ctx.fillStyle = '#fffbe0'; ctx.fillRect(box.x, box.y, box.w, box.h); ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.fillStyle = on ? RED : INK; ctx.beginPath(); ctx.arc(q.x, q.y, 3, 0, 7); ctx.fill();
    ctx.fillStyle = INK; ctx.textAlign = 'left';
    shown.forEach((l, k) => ctx.fillText(l, box.x + 5, box.y + 10 + k * 13));
    this.boxes.push(box);
  }

  _drawSweep(ctx) {
    const d = this.drag;
    if (d?.do !== 'sweep') return;
    ctx.strokeStyle = RED; ctx.lineWidth = 1; ctx.setLineDash([4, 3]);
    ctx.strokeRect(d.x, d.y, d.x1 - d.x, d.y1 - d.y);
    ctx.setLineDash([]);
  }
}

/** A block's eight corners: the four of its base going round, then the four over them. */
function cornersOf(b) {
  const m = middle(b), out = [];
  for (const y of [b.y, b.y + b.h]) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const [x, z] = turned(b, (sx * b.w) / 2, (sz * b.d) / 2); out.push({ x: m.x + x, y, z: m.z + z }); }
  return out;
}

/** Swap a block's width and depth about its middle. */
function swapSides(b) {
  const m = middle(b);
  [b.w, b.d] = [b.d, b.w];
  b.x = tidy(m.x - b.w / 2); b.z = tidy(m.z - b.d / 2);
}

function fromSegment(x, y, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = clamp(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
}

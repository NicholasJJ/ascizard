// Turns the 3D world into text.
//
// The scene is rendered once per frame into a small float buffer holding, per
// sub-pixel: entity id, view-space normal (x, y) and view depth. That buffer is
// read back to the CPU, and each text cell looks at its block of sub-pixels:
//   - where neighbouring sub-pixels disagree (different entity, a crease, a
//     depth jump) there is an outline; the direction of the outline inside the
//     cell picks the character:  | - _ / \ + . '
//   - cells with no outline are blank, or show their owner's fill glyph.
//   - things that have become smaller on screen than their icon are left out
//     of the buffer altogether and their icon is written into the text instead.
//
// The same buffer answers the questions spells ask about the screen: "which
// entities are in these cells?", "which text lines does this entity occupy?",
// "what world ray / frustum does this cell correspond to?".
import * as THREE from 'three';
import { FLAG } from '../world/World.js';
import { COLOR } from '../config.js';

const NORMAL_EDGE = 0.36; // squared xy-normal difference that counts as a crease (~35 deg)
const MIN_EDGE_POINTS = 3;
const GLYPH_MIN = 3; // sub-pixels of a glyph entity needed to show its glyph
const PRESENT_MIN = 2; // sub-pixels needed for an entity to count as "in" a cell
const GROUND_SLACK = 1.25; // see _owns()
const DOT_SPACING = 2; // metres between ground dots
const DOT_RANGE = 34;
const BREAK_TOLERANCE = 0.2; // how far a depth may stray from where the neighbouring surface predicts it
const STEEP = 0.55; // terrain whose normal points less than this far up is "cliff"
const HATCH_SPACING = 3; // metres between cliff hatch marks up close; doubles with distance
const HATCH_NEAR = 45;
const HATCH_DENSITY = 0.3;
const HATCH_CHARS = [124, 58, 39, 124]; // | : '
// Icons. `q` below is how big a thing is on screen relative to its icon
// (1 = it just fits; smaller = the icon is bigger than the thing).
const ICON_ON = 1; // drawn as an icon once q drops below this...
const ICON_OFF = 1.15; // ...and as itself again once q climbs back over this
const ICON_STEP = 0.6; // step down to the next smaller icon below this
const ICON_CULL = 0.3; // below this even the smallest icon is too much: draw nothing

const CH = {
  SPACE: 32, PIPE: 124, DASH: 45, UNDER: 95, SLASH: 47, BACK: 92, PLUS: 43, DOT: 46, TICK: 39, COMMA: 44, EQUALS: 61, LBRACKET: 91, RBRACKET: 93,
};

export class AsciiView {
  constructor(screen, world, camera, { cols, rows, ssx, ssy }) {
    this.screen = screen;
    this.world = world;
    this.camera = camera;
    this.cols = cols;
    this.rows = rows;
    this.ssx = ssx;
    this.ssy = ssy;
    this.W = cols * ssx;
    this.H = rows * ssy;

    this.gl = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(1);
    this.gl.setSize(this.W, this.H, false);
    this.gl.setClearColor(0x000000, 0);
    if (!this.gl.capabilities.isWebGL2 || !this.gl.extensions.has('EXT_color_buffer_float')) {
      throw new Error('This prototype needs WebGL2 with float render targets (EXT_color_buffer_float).');
    }
    this.target = new THREE.WebGLRenderTarget(this.W, this.H, {
      type: THREE.FloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
    });
    this.buf = new Float32Array(this.W * this.H * 4);
    this.owner = new Int32Array(cols * rows); // entity covering most of each cell...
    this.ownerDepth = new Float32Array(cols * rows); // ...and how far away it is there
    // Which entity each drawn character belongs to (0 = nobody: blank, or sky),
    // and how far away it is. Spells use this to know whose text they touch.
    this.charId = new Int32Array(cols * rows);
    this.charDepth = new Float32Array(cols * rows);
    // When two things' outlines share a cell, the character drawn is a blend of
    // both. soloChar is what the main owner's outline would be on its own, and
    // under* describe the other one's.
    this.soloChar = new Uint16Array(cols * rows);
    this.underId = new Int32Array(cols * rows);
    this.underChar = new Uint16Array(cols * rows);
    this.underDepth = new Float32Array(cols * rows);
    this.cellFar = new Float32Array(cols * rows); // depth of the farthest thing visible in each cell
    // Icons drawn this frame: which entity's icon is in each cell, and where each
    // iconified entity's icon and real silhouette are (see iconRegion()).
    this.iconId = new Int32Array(cols * rows);
    this.iconOf = new Map();
    this._icons = [];
    this._vp = new THREE.Matrix4();
    this._v = new THREE.Vector3();
    this._s = { n: 0, nV: 0, nH: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, vx: 0, vxx: 0, vy: 0, hy: 0, hyy: 0 };
    this._nIds = 0;
    this._ids = new Int32Array(ssx * ssy + 1);
    this._cnt = new Int32Array(ssx * ssy + 1);
    this._dep = new Float32Array(ssx * ssy + 1);
    // per-cell tally of which entity owns the outline bits found in it
    this._eIds = new Int32Array(4 * ssx * ssy + 4);
    this._eCnt = new Int32Array(4 * ssx * ssy + 4);
    this._eDep = new Float32Array(4 * ssx * ssy + 4);
    this._nE = 0;
    this._ext = null;

    this.ty = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    this.tx = this.ty * camera.aspect;
  }

  /** Render the world and write the view's characters into the screen. */
  render() {
    const gl = this.gl;
    this.camera.updateMatrixWorld();
    const m = this.camera.matrixWorld.elements;
    this._upx = m[1]; this._upy = m[5]; this._upz = m[9]; // world "up" in view space
    this._chooseIcons();
    gl.setRenderTarget(this.target);
    gl.clear();
    gl.render(this.world.scene, this.camera);
    gl.readRenderTargetPixels(this.target, 0, 0, this.W, this.H, this.buf);
    gl.setRenderTarget(null);
    this._ext = null;
    this._analyze();
    this._drawIcons();
  }

  /**
   * Decide, for everything that has icons, whether this frame it is drawn as
   * itself (its mesh goes into the buffer), as one of its icons, or not at all.
   */
  _chooseIcons() {
    const { cols, rows, camera } = this;
    const list = this._icons;
    list.length = 0;
    this.iconOf.clear();
    const vp = this._vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const inv = camera.matrixWorldInverse.elements;
    const v = this._v;
    for (const ent of this.world.entities.values()) {
      const icons = ent.icons;
      if (!icons) continue;
      // project the bounding box's corners to find the thing's size on screen
      const { min, max } = ent.box;
      const mw = ent.group.matrixWorld;
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, depth = 0, ok = true;
      for (let k = 0; k < 8; k++) {
        v.set(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).applyMatrix4(mw);
        const d = -(inv[2] * v.x + inv[6] * v.y + inv[10] * v.z + inv[14]);
        if (d < 0.3) { ok = false; break; }
        depth += d / 8;
        v.applyMatrix4(vp);
        const cx = (v.x * 0.5 + 0.5) * cols, cy = (0.5 - v.y * 0.5) * rows;
        if (cx < x0) x0 = cx;
        if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy;
        if (cy > y1) y1 = cy;
      }
      if (!ok) { ent.group.visible = true; ent._asIcon = false; continue; }
      const w = x1 - x0, h = y1 - y0;
      const q0 = Math.min(h / icons[0].h, w / icons[0].w);
      if (q0 >= (ent._asIcon ? ICON_OFF : ICON_ON)) { ent.group.visible = true; ent._asIcon = false; continue; }
      ent.group.visible = false;
      ent._asIcon = true;
      let k = 0;
      while (k < icons.length - 1 && Math.min(h / icons[k].h, w / icons[k].w) < ICON_STEP) k++;
      if (Math.min(h / icons[k].h, w / icons[k].w) < (ent.iconCull ?? ICON_CULL)) continue;
      if (x1 < -3 || x0 > cols + 3 || y1 < -3 || y0 > rows + 3) continue;
      list.push({ ent, icon: icons[k], depth, x0, y0, x1, y1 });
    }
    // parts of a group follow the entity whose icon stands for the group
    for (const ent of this.world.entities.values()) {
      if (ent.hideWith) ent.group.visible = !(ent.hideWith._asIcon && !ent.hideWith.removed);
    }
  }

  /** Write this frame's icons into the text, far ones first, hidden where something nearer covers them. */
  _drawIcons() {
    const { cols, rows, charId, charDepth, soloChar, underId, underChar, underDepth, iconId, cellFar } = this;
    const { chars, fg } = this.screen;
    const stride = this.screen.cols;
    const colors = this.world.color;
    iconId.fill(0);
    const list = this._icons;
    list.sort((a, b) => b.depth - a.depth);
    // the icon stands where the thing stands: centred, bottom row on the row its base is in
    for (const it of list) {
      it.c0 = Math.round((it.x0 + it.x1) / 2 - it.icon.w / 2);
      it.r1 = Math.floor(it.y1 - 0.15);
      it.skip = false;
    }
    // A one-line word ("cat", "hen") is unreadable if another word overlaps it,
    // so of any that collide only the nearest is drawn.
    const claimed = this._claimed ??= new Uint8Array(cols * rows);
    claimed.fill(0);
    for (let k = list.length - 1; k >= 0; k--) {
      const it = list[k];
      if (it.icon.h !== 1 || it.icon.w < 2 || it.r1 < 0 || it.r1 >= rows) continue;
      const a = Math.max(0, it.c0), b = Math.min(cols - 1, it.c0 + it.icon.w - 1);
      for (let c = a; c <= b; c++) if (claimed[it.r1 * cols + c]) it.skip = true;
      if (!it.skip) for (let c = a; c <= b; c++) claimed[it.r1 * cols + c] = 1;
    }
    for (const it of list) {
      if (it.skip) continue;
      const { icon, ent, depth, c0, r1 } = it;
      const r0 = r1 - icon.h + 1;
      let drawn = 0;
      for (let rr = 0; rr < icon.h; rr++) {
        const r = r0 + rr;
        if (r < 0 || r >= rows) continue;
        for (let cc = 0; cc < icon.w; cc++) {
          const ch = icon.rows[rr].charCodeAt(cc);
          const c = c0 + cc;
          if (ch === 32 || c < 0 || c >= cols) continue;
          const cell = r * cols + c;
          if (depth > cellFar[cell] * 1.02 + 0.3) continue; // behind everything visible in this cell
          if (charId[cell] && !iconId[cell] && charDepth[cell] < depth * 0.98) continue; // a nearer outline is drawn here
          if (charId[cell] && !iconId[cell]) {
            // whatever outline was here stays "under" the icon
            underId[cell] = charId[cell]; underChar[cell] = soloChar[cell]; underDepth[cell] = charDepth[cell];
          }
          chars[r * stride + c] = ch;
          fg[r * stride + c] = colors[ent.id];
          charId[cell] = iconId[cell] = ent.id;
          charDepth[cell] = depth;
          soloChar[cell] = ch;
          drawn++;
        }
      }
      if (drawn) this.iconOf.set(ent.id, { c0, r0, c1: c0 + icon.w - 1, r1, x0: it.x0, y0: it.y0, x1: it.x1, y1: it.y1, depth });
    }
  }

  /**
   * An icon is a stand-in for something smaller than itself, so an edit to
   * some of the icon's cells has to be scaled down onto the real thing. Given
   * a rectangle of cells, returns the (fractional-cell) rectangle of the thing's
   * true silhouette that it stands for, or null if the entity isn't an icon
   * this frame. Edges of the rectangle that reach the icon's edge are pushed
   * out past the silhouette so nothing is left behind.
   */
  iconRegion(id, c0, r0, c1, r1) {
    const ic = this.iconOf.get(id);
    if (!ic) return null;
    const w = ic.c1 - ic.c0 + 1, h = ic.r1 - ic.r0 + 1;
    const mx = (c) => (c <= ic.c0 ? ic.x0 - 1 : c > ic.c1 ? ic.x1 + 1 : ic.x0 + ((c - ic.c0) / w) * (ic.x1 - ic.x0));
    const my = (r) => (r <= ic.r0 ? ic.y0 - 1 : r > ic.r1 ? ic.y1 + 1 : ic.y0 + ((r - ic.r0) / h) * (ic.y1 - ic.y0));
    return { x0: mx(c0), y0: my(r0), x1: mx(c1 + 1), y1: my(r1 + 1), scale: (ic.x1 - ic.x0) / w };
  }

  /** Note that the sub-pixel at buffer offset `o` owns one outline bit of the current cell. */
  _tally(o) {
    const id = this.buf[o];
    const ids = this._eIds;
    let k = 0;
    for (; k < this._nE; k++) if (ids[k] === id) break;
    if (k === this._nE) { ids[k] = id; this._eCnt[k] = 0; this._nE++; }
    this._eCnt[k]++;
    this._eDep[k] = this.buf[o + 3];
  }

  _edge(o, o2) {
    const buf = this.buf;
    const flags = this.world.flags;
    const a = buf[o], b = buf[o2];
    if (a !== b) return !((flags[a] | flags[b]) & FLAG.EDGELESS);
    if (a === 0) return false;
    const f = flags[a];
    if (f & FLAG.FLAT) return false;
    if (f & FLAG.TERRAIN) {
      // landscape has no creases; instead the boundary of its steep parts is drawn
      if (this._steep(o) !== this._steep(o2)) return true;
    } else {
      const dx = buf[o + 1] - buf[o2 + 1], dy = buf[o + 2] - buf[o2 + 2];
      if (dx * dx + dy * dy > NORMAL_EDGE) return true;
    }
    if (f & FLAG.NO_DEPTH) return false;
    return this._break(o, o2);
  }

  /** Is the surface at this sub-pixel steep (its world normal far from vertical)? */
  _steep(o) {
    const nx = this.buf[o + 1], ny = this.buf[o + 2];
    return this._upx * nx + this._upy * ny + this._upz * Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) < STEEP;
  }

  /**
   * Do two neighbouring sub-pixels of the same entity lie on different parts of
   * it, one in front of the other? Each one's depth and normal give a tangent
   * plane; if neither plane predicts the other's depth, the surface is broken
   * between them (a ridge line, a wall seen past its own corner). Comparing
   * raw depths can't tell this from ground seen at a grazing angle.
   */
  _break(o, o2) {
    const buf = this.buf;
    const da = buf[o + 3], db = buf[o2 + 3];
    if (Math.abs(da - db) < 0.02 * Math.min(da, db) + 0.02) return false;
    const { W, H, tx, ty } = this;
    const ia = o >> 2, ib = o2 >> 2;
    // view rays through the two sub-pixels, scaled so that depth = distance along -z
    const rax = (((ia % W) + 0.5) / W * 2 - 1) * tx, ray = ((((ia / W) | 0) + 0.5) / H * 2 - 1) * ty;
    const rbx = (((ib % W) + 0.5) / W * 2 - 1) * tx, rby = ((((ib / W) | 0) + 0.5) / H * 2 - 1) * ty;
    const nax = buf[o + 1], nay = buf[o + 2], naz = Math.sqrt(Math.max(0, 1 - nax * nax - nay * nay));
    const nbx = buf[o2 + 1], nby = buf[o2 + 2], nbz = Math.sqrt(Math.max(0, 1 - nbx * nbx - nby * nby));
    // where a's plane says b should be
    const aa = nax * rax + nay * ray - naz, ab = nax * rbx + nay * rby - naz;
    if (ab < -1e-5 && Math.abs((da * aa) / ab - db) < BREAK_TOLERANCE * db) return false;
    // where b's plane says a should be
    const bb = nbx * rbx + nby * rby - nbz, ba = nbx * rax + nby * ray - nbz;
    if (ba < -1e-5 && Math.abs((db * bb) / ba - da) < BREAK_TOLERANCE * da) return false;
    return true;
  }

  /**
   * Of two neighbouring sub-pixels, does the first one own the outline between
   * them? The nearer surface does. `slack` lets the first one keep it when the
   * second is only a little nearer: used for vertical neighbours, so a thing
   * standing on the ground owns its own bottom edge.
   */
  _owns(o, o2, slack = 1) {
    const a = this.buf[o + 3] || Infinity, b = this.buf[o2 + 3] || Infinity;
    return a <= b * slack;
  }

  /**
   * Look at one cell's block of sub-pixels and add up its outline bits into
   * this._s. With `only` < 0 every bit counts, and the entities present in the
   * cell and the owners of the bits are tallied too; with `only` = an entity
   * id, just the bits that entity owns count (what its outline would look like
   * with nothing else in the cell).
   */
  _scan(cx, cy, only) {
    const { ssx, ssy, W, H, buf } = this;
    const ids = this._ids, cnt = this._cnt, dep = this._dep;
    const all = only < 0;
    const W4 = W * 4;
    let nIds = 0;
    let n = 0, nV = 0, nH = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    let vx = 0, vxx = 0, vy = 0, hy = 0, hyy = 0; // separate sums for the vertical and the horizontal bits
    let farthest = 0;
    if (all) this._nE = 0;
    for (let j = 0; j < ssy; j++) {
      const py = cy * ssy + j;
      const rowO = (H - 1 - py) * W; // buffer rows run bottom-up
      for (let i = 0; i < ssx; i++) {
        const px = cx * ssx + i;
        const o = (rowO + px) * 4;
        if (all) {
          const id = buf[o];
          let k = 0;
          for (; k < nIds; k++) if (ids[k] === id) { cnt[k]++; break; }
          if (k === nIds) { ids[nIds] = id; dep[nIds] = buf[o + 3]; cnt[nIds++] = 1; }
          const d = buf[o + 3] || Infinity; // nothing there = sky
          if (d > farthest) farthest = d;
        }
        // Outline bits between this sub-pixel and its neighbours. Each bit is
        // owned by the nearer of its two surfaces, and one that falls exactly
        // on a cell boundary is drawn in its owner's cell - so a thing's
        // outline is always in its own cells, and cells you empty stay empty.
        if (px + 1 < W && this._edge(o, o + 4)) {
          const mine = this._owns(o, o + 4);
          const w = mine ? o : o + 4;
          if ((i < ssx - 1 || mine) && (all || buf[w] === only)) {
            const x = i + 1, y = j + 0.5;
            n++; nV++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; vx += x; vxx += x * x; vy += y;
            if (all) this._tally(w);
          }
        }
        if (i === 0 && px > 0 && this._edge(o - 4, o) && !this._owns(o - 4, o) && (all || buf[o] === only)) {
          const y = j + 0.5;
          n++; nV++; sy += y; syy += y * y; vy += y;
          if (all) this._tally(o);
        }
        if (py + 1 < H && this._edge(o, o - W4)) {
          const mine = this._owns(o, o - W4, GROUND_SLACK);
          const w = mine ? o : o - W4;
          if ((j < ssy - 1 || mine) && (all || buf[w] === only)) {
            const x = i + 0.5, y = j + 1;
            n++; nH++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; hy += y; hyy += y * y;
            if (all) this._tally(w);
          }
        }
        if (j === 0 && py > 0 && this._edge(o + W4, o) && !this._owns(o + W4, o, GROUND_SLACK) && (all || buf[o] === only)) {
          const x = i + 0.5;
          n++; nH++; sx += x; sxx += x * x;
          if (all) this._tally(o);
        }
      }
    }
    if (all) { this._nIds = nIds; this._farthest = farthest; }
    const s = this._s;
    s.n = n; s.nV = nV; s.nH = nH; s.sx = sx; s.sy = sy; s.sxx = sxx; s.syy = syy; s.sxy = sxy;
    s.vx = vx; s.vxx = vxx; s.vy = vy; s.hy = hy; s.hyy = hyy;
    return s;
  }

  _analyze() {
    const { cols, rows, ssx, ssy, W, H, buf, owner } = this;
    const { chars, fg } = this.screen;
    const stride = this.screen.cols;
    const { flags, fill, color } = this.world;
    const ids = this._ids, cnt = this._cnt, dep = this._dep;
    const { charId, charDepth, soloChar, underId, underChar, underDepth } = this;

    for (let cy = 0; cy < rows; cy++) {
      for (let cx = 0; cx < cols; cx++) {
        const cell = cy * cols + cx;
        const s = this._scan(cx, cy, -1);
        const nIds = this._nIds;
        this.cellFar[cell] = this._farthest;

        let best = 0;
        for (let k = 1; k < nIds; k++) if (cnt[k] > cnt[best]) best = k;
        const own = ids[best];
        owner[cell] = own;
        this.ownerDepth[cell] = dep[best] || Infinity;

        // glyph entities (water, projectiles, pickups) win over outlines
        let ch = 0, col = COLOR.INK;
        let who = 0, far = 0; // whose character this is, and its depth
        let under = 0, underCh = 0, underFar = 0; // a second thing's outline sharing the cell
        let solo = 0;
        let gBest = 0;
        for (let k = 0; k < nIds; k++) {
          if (!(flags[ids[k]] & FLAG.GLYPH)) continue;
          // sum sub-pixels over every entity sharing this glyph (e.g. many drops)
          let total = 0;
          const g = fill[ids[k]];
          for (let m = 0; m < nIds; m++) if (fill[ids[m]] === g && flags[ids[m]] & FLAG.GLYPH) total += cnt[m];
          if (total >= GLYPH_MIN && total > gBest) { gBest = total; ch = g; col = color[ids[k]]; who = ids[k]; far = dep[k]; }
        }

        if (!ch) {
          if (s.n >= MIN_EDGE_POINTS) {
            ch = lineChar(s, ssx, ssy);
            // who owns most of the outline here, and who comes second?
            const eIds = this._eIds, eCnt = this._eCnt, eDep = this._eDep;
            let a = 0, b = -1;
            for (let k = 1; k < this._nE; k++) {
              if (eCnt[k] > eCnt[a]) { b = a; a = k; } else if (b < 0 || eCnt[k] > eCnt[b]) b = k;
            }
            who = eIds[a];
            far = eDep[a];
            if (b >= 0 && eCnt[b] >= 2) {
              under = eIds[b];
              underFar = eDep[b];
              underCh = lineChar(this._scan(cx, cy, under), ssx, ssy);
              solo = lineChar(this._scan(cx, cy, who), ssx, ssy);
            }
          } else {
            ch = fill[own] || CH.SPACE;
            col = color[own];
            who = own;
            far = dep[best];
            if (ch === CH.SPACE && flags[own] & (FLAG.DOTS | FLAG.TERRAIN)) {
              // texture: a few marks tied to places in the world, so the ground reads as ground when you move
              const o = ((H - 1 - (cy * ssy + (ssy >> 1))) * W + cx * ssx + (ssx >> 1)) * 4;
              if (buf[o] === own) {
                if (flags[own] & FLAG.TERRAIN && this._steep(o)) {
                  const mark = this._hatch(cx, cy, buf[o + 3]);
                  if (mark) { ch = mark; col = COLOR.SOFT; }
                } else if (flags[own] & FLAG.DOTS && this._dot(cx, cy, buf[o + 3])) {
                  ch = CH.DOT;
                  col = COLOR.DIM;
                }
              }
            }
          }
        }
        chars[cy * stride + cx] = ch;
        fg[cy * stride + cx] = col;
        charId[cell] = ch === CH.SPACE ? 0 : who;
        charDepth[cell] = far || Infinity;
        soloChar[cell] = solo || ch;
        underId[cell] = under;
        underChar[cell] = underCh;
        underDepth[cell] = underFar || Infinity;
      }
    }
  }

  /** World position of the surface at the centre of a cell, into this._v. */
  _cellWorld(cx, cy, d) {
    const { cols, rows, tx, ty } = this;
    const nx = ((cx + 0.5) / cols) * 2 - 1, ny = 1 - ((cy + 0.5) / rows) * 2;
    return this._v.set(nx * tx * d, ny * ty * d, -d).applyMatrix4(this.camera.matrixWorld);
  }

  /** Does a world point project into this cell? */
  _inCell(x, y, z, cx, cy) {
    const q = this.camera.matrixWorldInverse.elements;
    const ax = q[0] * x + q[4] * y + q[8] * z + q[12];
    const ay = q[1] * x + q[5] * y + q[9] * z + q[13];
    const az = q[2] * x + q[6] * y + q[10] * z + q[14];
    if (az > -0.05) return false;
    const px = (ax / -az / this.tx * 0.5 + 0.5) * this.cols;
    const py = (0.5 - (ay / -az / this.ty) * 0.5) * this.rows;
    return Math.floor(px) === cx && Math.floor(py) === cy;
  }

  /** Is the nearest point of a world-space lattice inside this cell? (ground texture) */
  _dot(cx, cy, d) {
    if (d <= 0 || d > DOT_RANGE) return false;
    const p = this._cellWorld(cx, cy, d);
    const lx = Math.round(p.x / DOT_SPACING) * DOT_SPACING, lz = Math.round(p.z / DOT_SPACING) * DOT_SPACING;
    return this._inCell(lx, p.y, lz, cx, cy);
  }

  /**
   * Cliff texture: sparse strokes on steep terrain. Like the dots these sit on a
   * lattice fixed in the world; the lattice gets coarser with distance so the
   * marks stay about as far apart on screen. Returns a character code or 0.
   */
  _hatch(cx, cy, d) {
    if (d <= 0) return 0;
    const octave = Math.max(0, Math.floor(Math.log2(d / HATCH_NEAR)) + 1);
    const s = HATCH_SPACING * 2 ** octave;
    const p = this._cellWorld(cx, cy, d);
    const gx = Math.round(p.x / s), gy = Math.round(p.y / s), gz = Math.round(p.z / s);
    let h = Math.imul(gx, 374761393) ^ Math.imul(gy, 668265263) ^ Math.imul(gz, 2147483647) ^ Math.imul(octave + 1, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = (h ^ (h >>> 16)) >>> 0;
    if (h / 4294967296 > HATCH_DENSITY) return 0;
    if (!this._inCell(gx * s, gy * s, gz * s, cx, cy)) return 0;
    return HATCH_CHARS[h & 3];
  }

  // ---- questions spells ask about the screen ------------------------------

  inBounds(c, r) {
    return c >= 0 && c < this.cols && r >= 0 && r < this.rows;
  }

  /** Add sub-pixel counts per entity id for one cell into `out` (a Map). */
  _countCell(c, r, out) {
    const { ssx, ssy, W, H, buf } = this;
    for (let j = 0; j < ssy; j++) {
      const rowO = (H - 1 - (r * ssy + j)) * W;
      for (let i = 0; i < ssx; i++) {
        const id = buf[(rowO + c * ssx + i) * 4];
        if (id) out.set(id, (out.get(id) ?? 0) + 1);
      }
    }
  }

  /** Ids of every entity visibly present in a rectangle of cells. */
  idsInRect(c0, r0, c1, r1) {
    const found = new Set();
    const counts = new Map();
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
        counts.clear();
        this._countCell(c, r, counts);
        for (const [id, k] of counts) if (k >= PRESENT_MIN) found.add(id);
        if (this.iconId[r * this.cols + c]) found.add(this.iconId[r * this.cols + c]);
      }
    }
    return found;
  }

  /** Is this entity visibly present anywhere in the rectangle? */
  presentIn(id, c0, r0, c1, r1) {
    const counts = new Map();
    for (let r = Math.max(0, r0); r <= Math.min(this.rows - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(this.cols - 1, c1); c++) {
        if (this.iconId[r * this.cols + c] === id) return true;
        counts.clear();
        this._countCell(c, r, counts);
        if ((counts.get(id) ?? 0) >= PRESENT_MIN) return true;
      }
    }
    return false;
  }

  /**
   * For every visible entity: which text rows / columns it occupies.
   * A row counts if the entity covers at least a third as much of it as of its
   * best row, so something straddling a line boundary 70/30 is still "one line".
   */
  extents() {
    if (this._ext) return this._ext; // computed at most once per rendered frame
    const { ssx, ssy, W, H, buf, rows, cols } = this;
    const map = new Map();
    let lastId = 0, last = null;
    for (let py = 0; py < H; py++) {
      const row = (py / ssy) | 0;
      const rowO = (H - 1 - py) * W;
      for (let px = 0; px < W; px++) {
        const id = buf[(rowO + px) * 4];
        if (!id) continue;
        if (id !== lastId) {
          last = map.get(id);
          if (!last) map.set(id, (last = { rowCnt: new Uint32Array(rows), colCnt: new Uint32Array(cols) }));
          lastId = id;
        }
        last.rowCnt[row]++;
        last.colCnt[(px / ssx) | 0]++;
      }
    }
    for (const e of map.values()) {
      [e.r0, e.r1] = span(e.rowCnt);
      [e.c0, e.c1] = span(e.colCnt);
      e.lines = e.r1 - e.r0 + 1;
    }
    // something drawn as an icon occupies its icon's cells
    for (const [id, ic] of this.iconOf) {
      map.set(id, { r0: Math.max(0, ic.r0), r1: Math.min(rows - 1, ic.r1), c0: Math.max(0, ic.c0), c1: Math.min(cols - 1, ic.c1), lines: ic.r1 - ic.r0 + 1 });
    }
    this._ext = map;
    return map;
  }

  /** World-space ray through a point in a cell (fx, fy in 0..1 within the cell). */
  cellRay(c, r, fx = 0.5, fy = 0.5) {
    const nx = ((c + fx) / this.cols) * 2 - 1, ny = 1 - ((r + fy) / this.rows) * 2;
    const dir = new THREE.Vector3(nx * this.tx, ny * this.ty, -1).normalize().transformDirection(this.camera.matrixWorld);
    return { origin: this.camera.getWorldPosition(new THREE.Vector3()), dir };
  }

  /** How wide one text column is, in metres, at a given view depth. */
  cellWidthAt(depth) {
    return (depth * 2 * this.tx) / this.cols;
  }

  /** View-space depth (distance along the camera's forward axis) of a world point. */
  depthOf(p) {
    return -new THREE.Vector3().copy(p).applyMatrix4(this.camera.matrixWorldInverse).z;
  }

  /**
   * The four side planes (world space) of the view frustum through a rectangle
   * given in fractional cell coordinates: columns [x0, x1), rows [y0, y1).
   * Signed distance is negative inside the frustum. Order: bottom, top, left,
   * right - carving peels the big chunks above/below first.
   */
  frustumPlanes(x0, y0, x1, y1) {
    const { tx, ty, cols, rows } = this;
    const xl = (x0 / cols) * 2 - 1, xr = (x1 / cols) * 2 - 1;
    const yt = 1 - (y0 / rows) * 2, yb = 1 - (y1 / rows) * 2;
    const m = this.camera.matrixWorld;
    const mk = (x, y, z) => new THREE.Plane(new THREE.Vector3(x, y, z).normalize(), 0).applyMatrix4(m);
    return [mk(0, -1, -yb * ty), mk(0, 1, yt * ty), mk(-1, 0, -xl * tx), mk(1, 0, xr * tx)];
  }
}

function span(counts) {
  let max = 0;
  for (let i = 0; i < counts.length; i++) if (counts[i] > max) max = counts[i];
  const need = Math.max(1, max * 0.34);
  let a = -1, b = -1;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] >= need) { if (a < 0) a = i; b = i; }
  }
  return [a, b];
}

/** Pick an outline character from the outline points found inside one cell. */
function lineChar(s, ssx, ssy) {
  const { n, nV, nH, sx, sy, sxx, syy, sxy, vx, vxx, vy, hy, hyy } = s;
  if (n === 0) return 0;
  if (nH === 0) return CH.PIPE;
  const hMean = hy / nH;
  const hVar = hyy / nH - hMean * hMean;
  // horizontal outlines at two well separated heights: a thing about a line tall
  const twoRails = nH >= 4 && hVar > (ssy * 0.25) ** 2;
  if (nV === 0) return twoRails ? CH.EQUALS : hMean > ssy * 0.6 ? CH.UNDER : CH.DASH;

  const vMean = vx / nV;
  if (vxx / nV - vMean * vMean < 0.6) {
    // the vertical bits line up: this is a box edge, not a diagonal's staircase
    if (twoRails && nV >= 3) return vMean < ssx / 2 ? CH.LBRACKET : CH.RBRACKET;
    if (hVar < 1.2 && nV >= 2 && nH >= 2) {
      const dy = hMean - vy / nV; // is the horizontal bit above or below the vertical one?
      return dy < -1 ? CH.DOT : dy > 1 ? CH.TICK : CH.PLUS;
    }
  }

  const mx = sx / n, my = sy / n;
  const a = sxx / n - mx * mx, b = sxy / n - mx * my, c = syy / n - my * my;
  const half = (a + c) / 2;
  const disc = Math.sqrt(((a - c) / 2) ** 2 + b * b);
  const l1 = half + disc, l2 = half - disc;

  // two directions at once -> a corner
  if (nV >= 2 && nH >= 2 && n >= 5 && l2 > 0.3 * l1) {
    if (my > ssy * 0.58) return CH.DOT;
    if (my < ssy * 0.42) return CH.TICK;
    return CH.PLUS;
  }
  const deg = (0.5 * Math.atan2(2 * b, a - c) * 180) / Math.PI; // y runs downward
  const ad = Math.abs(deg);
  if (ad < 27) return my > ssy * 0.6 ? CH.UNDER : CH.DASH;
  if (ad > 68) return CH.PIPE;
  return deg > 0 ? CH.BACK : CH.SLASH;
}

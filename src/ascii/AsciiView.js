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
import { fbm, smoothstep } from '../world/shapes.js';
import { COLOR } from '../config.js';
import { Ink } from './ink.js';

const NORMAL_EDGE = 0.36; // squared xy-normal difference that counts as a crease (~35 deg)
const ROUGH_EDGE = 0.8, ROUGH_RANGE = 10; // the same for living rock, and how far off (m) its creases are drawn at all
const MIN_EDGE_POINTS = 3;
const GLYPH_MIN = 3; // sub-pixels of a glyph entity needed to show its glyph
const THREAD_MIN = 3; // ...and of a thread for it to be drawn
const PRESENT_MIN = 2; // sub-pixels needed for an entity to count as "in" a cell
const GROUND_SLACK = 1.25; // see _owns()
const DOT_SPACING = 2; // metres between ground dots
const DOT_RANGE = 34;
const BREAK_TOLERANCE = 0.2; // how far a depth may stray from where the neighbouring surface predicts it
const RIM_FOLD = 1.4; // squared xy-normal difference that counts as a rim's fold (~70 deg)
const RIM_TOLERANCE = 0.015; // ...for one part of a thing in front of another part of it (FLAG.RIMS): tiers a metre apart, some tens of metres off
const STEEP = 0.55; // terrain whose normal points less than this far up is "cliff"
const HATCH_SPACING = 3; // metres between cliff hatch marks up close; doubles with distance
const HATCH_NEAR = 45;
const HATCH_DENSITY = 0.3;
const HATCH_CHARS = [124, 58, 39, 124]; // | : '

/**
 * Ways of texturing the ground, to compare:
 *   dots     - a sparse lattice of dots near the viewer
 *   grass    - sparse tufts, thicker in lush patches, none on bare earth
 *   contours - lines of equal height, in the faintest grey (the default)
 *   full     - every ground cell gets a character for what it is made of
 * Cliffs keep their hatching in the first two.
 */
export const GROUND_MODES = ['dots', 'grass', 'contours', 'full'];
const GRASS_SPACING = 1; // metres between possible tufts up close
const GRASS_CHARS = [44, 39, 34, 96]; // , ' " `
const SAND_CHARS = [46, 39, 46, 44]; // . ' . ,
const CONTOUR_BASE = 0.25; // finest spacing between contour lines, metres; coarser ones double it
const CONTOUR_GAP = 3; // aim for about this many cells between neighbouring lines
const TEX_SPACING = 0.5;
// per material: the base character, then the ones sprinkled among it
const TEX_LUSH = [34, 39, 44, 59, 96]; // " then ' , ; `
const TEX_MEADOW = [44, 46, 39, 32, 96]; // , then . ' ` and gaps
const TEX_EARTH = [46, 32, 58, 32, 44]; // . then : , and gaps
const TEX_ROCK = [58, 124, 47, 92, 33, 39]; // : then | / backslash ! '
const TEX_VARIETY = 35; // percent of cells that get a sprinkled character

// Shadows: a depth map rendered from the sun, covering a square around the viewer.
const SHADOW_SIZE = 640; // texels across
const SHADOW_SPAN = 260; // metres from the viewer to the edge of the map
const SHADOW_BIAS = 0.5;
// Rendering the map is the expensive part, and it stays valid while the viewer
// is anywhere near its centre, so it is only redone now and then.
const SHADOW_MAX_AGE = 240; // frames
const SHADOW_MAX_DRIFT = 0.23; // how far the viewer may walk from the map's centre, as a share of its span

function hash4(a, b, c, d) {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 2147483647) ^ Math.imul(d + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}
// Icons. `q` below is how big a thing is on screen relative to its icon
// (1 = it just fits; smaller = the icon is bigger than the thing).
const ICON_ON = 1; // drawn as an icon once q drops below this...
const ICON_OFF = 1.15; // ...and as itself again once q climbs back over this
const ICON_STEP = 0.6; // step down to the next smaller icon below this
const ICON_CULL = 0.3; // below this even the smallest icon is too much: draw nothing
// A model with many small parts (a person, a hen) is a tangle of inner lines
// when it is only a few cells tall, so below this many rows only its outline is drawn.
const SILHOUETTE_ROWS = 12;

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
    this.ground = 'contours'; // one of GROUND_MODES
    this.shadows = false;
    this.toned = true; // hatch in the sides of things (FLAG.TONE) that are away from the light
    this.hatched = false; // draw shadows as hatching, and leave the paper alone
    this.inked = false; // draw outlines with whatever character looks most like them, rather than by the rules in lineChar()
    this.shadowSpan = SHADOW_SPAN;
    this.sun = new THREE.Vector3(0.35, 0.8, 0.5).normalize(); // direction towards the sun: high in the south-east
    this._shadowAt = new THREE.Vector3();
    this.lightCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 10, 1600);
    this.aimSun(this.sun, SHADOW_SPAN);
    this.shadowTarget = null; // made the first time shadows are switched on
    this.shadowBuf = null;
    this._lightView = new THREE.Matrix4();
    this._shadowAge = 0;
    this._heights = new Float64Array((ssx + 1) * (ssy + 1));
    this._steepMap = new Uint8Array(this.W * this.H);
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
    this.ink = new Ink(ssx, ssy);
    this.post = []; // (view, screen) => passes a scene adds after the world is drawn into the text (level/deep.js: murk, shafts of light)

    this.ty = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    this.tx = this.ty * camera.aspect;
  }

  /** Render the world and write the view's characters into the screen. */
  render() {
    const gl = this.gl;
    this.camera.updateMatrixWorld();
    const m = this.camera.matrixWorld.elements;
    this._upx = m[1]; this._upy = m[5]; this._upz = m[9]; // world "up" in view space
    if (this.shadows && (this._shadowAge++ % SHADOW_MAX_AGE === 0 || this._shadowAt.distanceTo(this.camera.position) > SHADOW_MAX_DRIFT * this.shadowSpan)) {
      this._shadowAge = 1;
      this._updateShadows();
    }
    this._chooseIcons();
    this.world.sea?.prepare(gl, this.camera, this);
    gl.setRenderTarget(this.target);
    gl.clear();
    gl.render(this.world.scene, this.camera);
    gl.readRenderTargetPixels(this.target, 0, 0, this.W, this.H, this.buf);
    gl.setRenderTarget(null);
    this._ext = null;
    this._findSteep();
    this._analyze();
    this.world.sea?.waves(this); // (its waves are typed over it, not drawn: world/sea.js)
    this._drawIcons();
    for (const pass of this.post) pass(this, this.screen);
  }

  /** Where the sun is, and how far from the viewer (metres) shadows are to be worked out: the nearer, the finer. */
  aimSun(dir, span) {
    this.sun.copy(dir).normalize();
    this.shadowSpan = span;
    const cam = this.lightCam;
    cam.left = cam.bottom = -span; cam.right = cam.top = span;
    cam.updateProjectionMatrix();
    cam.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(this.sun, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)));
    this._shadowAge = 0;
  }

  /** Ask for the shadow map to be redone on the next frame (the world has changed). */
  refreshShadows() {
    this._shadowAge = 0;
  }

  /** Render the scene's depth as seen from the sun. */
  _updateShadows() {
    const gl = this.gl;
    const N = SHADOW_SIZE;
    if (!this.shadowTarget) {
      this.shadowTarget = new THREE.WebGLRenderTarget(N, N, {
        type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true,
      });
      this.shadowBuf = new Float32Array(N * N * 4);
    }
    // Keep the map centred on the viewer, moving it a whole texel at a time so
    // that shadow edges don't crawl as you walk.
    const cam = this.lightCam;
    this._shadowAt.copy(this.camera.position);
    const texel = (2 * this.shadowSpan) / N;
    const inv = this._q ??= new THREE.Quaternion();
    inv.copy(cam.quaternion).invert();
    const p = this._v.copy(this.camera.position).applyQuaternion(inv);
    p.set(Math.round(p.x / texel) * texel, Math.round(p.y / texel) * texel, p.z + 800);
    cam.position.copy(p.applyQuaternion(cam.quaternion));
    cam.updateMatrixWorld();
    this._lightView.copy(cam.matrixWorldInverse);
    // everything casts a shadow, including things currently drawn as icons
    const changed = [];
    for (const ent of this.world.entities.values()) {
      const want = !ent.noShadow;
      if (ent.group.visible !== want) { changed.push(ent); ent.group.visible = want; }
    }
    gl.setRenderTarget(this.shadowTarget);
    gl.clear();
    gl.render(this.world.scene, cam);
    gl.readRenderTargetPixels(this.shadowTarget, 0, 0, N, N, this.shadowBuf);
    gl.setRenderTarget(null);
    for (const ent of changed) ent.group.visible = !ent.group.visible;
  }

  /** Is the surface seen at the centre of a cell (sub-pixel at buffer offset `o`) out of the sun? */
  _shadowed(cx, cy, o) {
    const buf = this.buf;
    const d = buf[o + 3];
    if (!d || !this.shadowBuf) return false;
    const p = this._cellWorld(cx, cy, d);
    let px = p.x, py = p.y, pz = p.z;
    const f = this.world.flags[buf[o]];
    if (!(f & FLAG.FLAT) || f & FLAG.TONE) {
      // surfaces facing away from the sun are in shade whatever is in the way
      const nx = buf[o + 1], ny = buf[o + 2], nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
      const m = this.camera.matrixWorld.elements;
      const wx = m[0] * nx + m[4] * ny + m[8] * nz, wy = m[1] * nx + m[5] * ny + m[9] * nz, wz = m[2] * nx + m[6] * ny + m[10] * nz;
      if (wx * this.sun.x + wy * this.sun.y + wz * this.sun.z < 0.03) return true;
      // step off the surface so it doesn't shadow itself
      const off = this.shadowSpan < 100 ? 0.12 : 0.9;
      px += wx * off; py += wy * off; pz += wz * off;
    }
    const L = this._lightView.elements;
    const lx = L[0] * px + L[4] * py + L[8] * pz + L[12];
    const ly = L[1] * px + L[5] * py + L[9] * pz + L[13];
    const lz = L[2] * px + L[6] * py + L[10] * pz + L[14];
    const N = SHADOW_SIZE;
    const u = Math.floor((lx / this.shadowSpan * 0.5 + 0.5) * N), v = Math.floor((ly / this.shadowSpan * 0.5 + 0.5) * N);
    if (u < 0 || v < 0 || u >= N || v >= N) return false;
    const nearest = this.shadowBuf[(v * N + u) * 4 + 3];
    return nearest > 0 && -lz > nearest + (this.shadowSpan < 100 ? 0.15 : SHADOW_BIAS);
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
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, depth = 0, near = Infinity, ok = true;
      for (let k = 0; k < 8; k++) {
        v.set(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).applyMatrix4(mw);
        const d = -(inv[2] * v.x + inv[6] * v.y + inv[10] * v.z + inv[14]);
        if (d < 0.3) { ok = false; break; }
        depth += d / 8;
        if (d < near) near = d;
        v.applyMatrix4(vp);
        const cx = (v.x * 0.5 + 0.5) * cols, cy = (0.5 - v.y * 0.5) * rows;
        if (cx < x0) x0 = cx;
        if (cx > x1) x1 = cx;
        if (cy < y0) y0 = cy;
        if (cy > y1) y1 = cy;
      }
      if (!ok) { ent.group.visible = true; ent._asIcon = false; this._setFlat(ent, false); continue; }
      const w = x1 - x0, h = y1 - y0;
      if (ent.fine) this._setFlat(ent, h < SILHOUETTE_ROWS);
      const q0 = Math.min(h / icons[0].h, w / icons[0].w);
      if (q0 >= (ent._asIcon ? ICON_OFF : ICON_ON)) { ent.group.visible = true; ent._asIcon = false; continue; }
      ent.group.visible = false;
      ent._asIcon = true;
      let k = 0;
      while (k < icons.length - 1 && Math.min(h / icons[k].h, w / icons[k].w) < ICON_STEP) k++;
      if (Math.min(h / icons[k].h, w / icons[k].w) < (ent.iconCull ?? ICON_CULL)) continue;
      if (x1 < -3 || x0 > cols + 3 || y1 < -3 || y0 > rows + 3) continue;
      // (an icon for a whole island is drawn at the island's near edge, or the island's own shore would hide it)
      list.push({ ent, icon: icons[k], depth: ent.iconFront ? near : depth, x0, y0, x1, y1 });
    }
    // parts of a group follow the entity whose icon stands for the group: hidden while it is an icon
    for (const ent of this.world.entities.values()) {
      const by = ent.hideWith;
      if (!by) continue;
      if (by._asIcon && !by.removed) { ent.group.visible = false; ent._hiddenWith = true; }
      else if (ent._hiddenWith) { ent._hiddenWith = false; ent.group.visible = !ent._asIcon; }
    }
    // ...and so are their own icons, if they have any
    for (let k = list.length - 1; k >= 0; k--) if (list[k].ent._hiddenWith) list.splice(k, 1);
  }

  /** Switch an entity between full detail and silhouette-only (no inner lines). */
  _setFlat(ent, flat) {
    if (!ent.fine || !!ent._flat === flat) return;
    ent._flat = flat;
    ent.material.uniforms.uFlat.value = flat ? 1 : 0;
    const flags = this.world.flags;
    flags[ent.id] = flat ? flags[ent.id] | FLAG.FLAT : ent.flags;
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
        // (a solid icon blots out what is behind it between its outer edges, as well as where it has marks)
        const line = icon.rows[rr], a = ent.iconSolid ? line.search(/\S/) : icon.w, b = ent.iconSolid ? line.trimEnd().length : 0;
        for (let cc = 0; cc < icon.w; cc++) {
          const ch = line.charCodeAt(cc);
          const c = c0 + cc;
          if ((ch === 32 && !(cc > a && cc < b)) || c < 0 || c >= cols) continue;
          const cell = r * cols + c;
          if (depth > cellFar[cell] * 1.02 + 0.3) continue; // behind everything visible in this cell
          if (charId[cell] && !iconId[cell] && charDepth[cell] < depth * 0.98) continue; // a nearer outline is drawn here
          if (ch === 32) { chars[r * stride + c] = 32; if (!iconId[cell]) charId[cell] = 0; continue; }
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
    if (a !== b) {
      const both = flags[a] & flags[b];
      if (this.hatched && both & FLAG.DOTS) return this._break(o, o2); // two bits of ground that run into each other
      return !((flags[a] | flags[b]) & FLAG.EDGELESS) && !(both & FLAG.INK); // (sea and sky draw their own horizon)
    }
    if (a === 0) return false;
    const f = flags[a];
    if (f & FLAG.FLAT) {
      if (!(f & FLAG.RIMS)) return false;
      // a rim: a fold far sharper than any between its sides (a tier's side meeting its underside), or one part of it out in front of another
      const dx = buf[o + 1] - buf[o2 + 1], dy = buf[o + 2] - buf[o2 + 2];
      return dx * dx + dy * dy > RIM_FOLD || this._break(o, o2, RIM_TOLERANCE);
    }
    if (f & FLAG.TERRAIN) {
      // landscape has no creases; instead the boundary of its steep parts is drawn
      if (this._steep(o) !== this._steep(o2)) return true;
    } else {
      const dx = buf[o + 1] - buf[o2 + 1], dy = buf[o + 2] - buf[o2 + 2];
      // (rough rock is all creases: only its sharpest are worth ink, and only near to)
      if (dx * dx + dy * dy > (f & FLAG.STRATA ? (buf[o + 3] < ROUGH_RANGE ? ROUGH_EDGE : 4) : NORMAL_EDGE)) return true;
    }
    if (f & FLAG.NO_DEPTH) return false;
    return this._break(o, o2);
  }

  /** Is the surface at this sub-pixel steep terrain (its world normal far from vertical)? */
  _steep(o) {
    return this._steepMap[o >> 2] === 1;
  }

  /** Work out _steep() for every sub-pixel once per frame; the outline tests ask it several times each. */
  _findSteep() {
    const { buf, _upx: ux, _upy: uy, _upz: uz } = this;
    const flags = this.world.flags;
    const map = this._steepMap;
    for (let i = 0, o = 0; i < map.length; i++, o += 4) {
      if (flags[buf[o]] & FLAG.TERRAIN) {
        const nx = buf[o + 1], ny = buf[o + 2];
        map[i] = ux * nx + uy * ny + uz * Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny)) < STEEP ? 1 : 0;
      } else map[i] = 0;
    }
  }

  /**
   * Do two neighbouring sub-pixels of the same entity lie on different parts of
   * it, one in front of the other? Each one's depth and normal give a tangent
   * plane; if neither plane predicts the other's depth, the surface is broken
   * between them (a ridge line, a wall seen past its own corner). Comparing
   * raw depths can't tell this from ground seen at a grazing angle.
   */
  _break(o, o2, tolerance = BREAK_TOLERANCE) {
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
    if (ab < -1e-5 && Math.abs((da * aa) / ab - db) < tolerance * db) return false;
    // where b's plane says a should be
    const bb = nbx * rbx + nby * rby - nbz, ba = nbx * rax + nby * ray - nbz;
    if (ba < -1e-5 && Math.abs((db * bb) / ba - da) < tolerance * da) return false;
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
    const bits = this.inked ? this.ink.patch.fill(0) : null; // the same outline as marks of ink, on the side that owns it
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
            if (bits) bits[j * ssx + i + (mine ? 0 : 1)] = 1;
            if (all) this._tally(w);
          }
        }
        if (i === 0 && px > 0 && this._edge(o - 4, o) && !this._owns(o - 4, o) && (all || buf[o] === only)) {
          const y = j + 0.5;
          n++; nV++; sy += y; syy += y * y; vy += y;
          if (bits) bits[j * ssx + i] = 1;
          if (all) this._tally(o);
        }
        if (py + 1 < H && this._edge(o, o - W4)) {
          const mine = this._owns(o, o - W4, GROUND_SLACK);
          const w = mine ? o : o - W4;
          if ((j < ssy - 1 || mine) && (all || buf[w] === only)) {
            const x = i + 0.5, y = j + 1;
            n++; nH++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; hy += y; hyy += y * y;
            if (bits) bits[(j + (mine ? 0 : 1)) * ssx + i] = 1;
            if (all) this._tally(w);
          }
        }
        if (j === 0 && py > 0 && this._edge(o + W4, o) && !this._owns(o + W4, o, GROUND_SLACK) && (all || buf[o] === only)) {
          const x = i + 0.5;
          n++; nH++; sx += x; sxx += x * x;
          if (bits) bits[j * ssx + i] = 1;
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

  /**
   * The character for an outline that has just been scanned. The rules are
   * surest about straight lines; where they can only say that several meet
   * (+ [ ] =), `inked` uses whichever stroke looks most like what is there.
   */
  _line(s) {
    const ch = lineChar(s, this.ssx, this.ssy);
    return this.inked && (ch === CH.PLUS || ch === CH.LBRACKET || ch === CH.RBRACKET || ch === CH.EQUALS) ? this.ink.match(s.n, 1, true) : ch;
  }

  _analyze() {
    const { cols, rows, ssx, ssy, W, H, buf, owner } = this;
    const { chars, fg, shade } = this.screen;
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
        // the sub-pixel in the middle of the cell stands for it where one sample will do
        const mid = ((H - 1 - (cy * ssy + (ssy >> 1))) * W + cx * ssx + (ssx >> 1)) * 4;
        const shadow = this.shadows && !(flags[buf[mid]] & FLAG.INDOORS) && this._shadowed(cx, cy, mid);
        shade[cy * stride + cx] = shadow && !this.hatched ? 1 : 0;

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

        // threads (a cobweb) are drawn over whatever is further off than they are
        let web = -1;
        for (let k = 0; k < nIds; k++) if (flags[ids[k]] & FLAG.THREAD && cnt[k] >= THREAD_MIN && (web < 0 || dep[k] < dep[web])) web = k;
        if (!ch && web >= 0 && !(s.n >= MIN_EDGE_POINTS && this._eDep[0] < dep[web])) {
          who = ids[web];
          far = dep[web];
          ch = this._thread(cx, cy, who);
          col = color[who];
        }

        if (!ch) {
          if (s.n >= MIN_EDGE_POINTS) {
            ch = this._line(s);
            // who owns most of the outline here, and who comes second?
            const eIds = this._eIds, eCnt = this._eCnt, eDep = this._eDep;
            let a = 0, b = -1;
            for (let k = 1; k < this._nE; k++) {
              if (eCnt[k] > eCnt[a]) { b = a; a = k; } else if (b < 0 || eCnt[k] > eCnt[b]) b = k;
            }
            who = eIds[a];
            far = eDep[a];
            col = color[who]; // a thing's outline is in its own ink (burning, oiled, about to strike...)
            if (b >= 0 && eCnt[b] >= 2) {
              under = eIds[b];
              underFar = eDep[b];
              underCh = this._line(this._scan(cx, cy, under));
              solo = this._line(this._scan(cx, cy, who));
            }
          } else {
            ch = fill[own] || CH.SPACE;
            col = color[own];
            who = own;
            far = dep[best];
            if (flags[own] & FLAG.INK) { ch = this._marks(cx, cy, own === this.world.sea?.sky.id); col = this._markColor; }
            else if (flags[own] & FLAG.TONE && ch === CH.SPACE && this.toned) { ch = this._tone(cx, cy, mid, shadow, own); col = COLOR.SOFT; }
            if (ch === CH.SPACE && flags[own] & FLAG.STRATA && buf[mid] === own) {
              const mark = this._contour(cx, cy, own, dep[best]);
              if (mark) { ch = mark; col = COLOR.FAINT; }
            } else if (ch === CH.SPACE && flags[own] & (FLAG.DOTS | FLAG.TERRAIN) && buf[mid] === own) {
              // ground texture: marks tied to places in the world, so the ground reads as ground when you move
              const d = buf[mid + 3];
              const steep = !!(flags[own] & FLAG.TERRAIN) && this._steep(mid);
              let mark = 0;
              col = COLOR.DIM;
              // a built floor is flat: contour lines would say nothing, so it keeps its dots
              const mode = this.ground === 'contours' && !(flags[own] & FLAG.TERRAIN) ? 'dots' : this.ground;
              if (mode === 'contours' && steep && this.inked) { mark = this._hatch(cx, cy, d); col = COLOR.SOFT; }
              else if (mode === 'contours') { mark = this._contour(cx, cy, own, d) || this._sand(cx, cy, d, own); col = COLOR.FAINT; }
              else if (mode === 'full') mark = this._texture(cx, cy, d, own, steep);
              else if (steep) { mark = this._hatch(cx, cy, d); col = COLOR.SOFT; }
              else if (mode === 'grass') mark = this._grass(cx, cy, d, own);
              else if (flags[own] & FLAG.DOTS && this._dot(cx, cy, d)) mark = CH.DOT;
              if (shadow && this.hatched) { mark = 58; col = COLOR.DIM; }
              if (mark && mark !== CH.SPACE) ch = mark;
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

  /** The character most like the marks of ink in a cell of the sea or the sky; their colour goes in _markColor. */
  _marks(cx, cy, ruled) {
    const { ssx, ssy, W, H, buf, ink } = this;
    const { flags } = this.world;
    const count = (this._inks ??= new Uint8Array(32)).fill(0);
    const seen = (this._seen ??= new Uint8Array(ssx * ssy));
    let first = 0;
    for (let j = 0, k = 0; j < ssy; j++) {
      const rowO = (H - 1 - (cy * ssy + j)) * W;
      for (let i = 0; i < ssx; i++, k++) {
        const o = (rowO + cx * ssx + i) * 4;
        const m = flags[buf[o]] & FLAG.INK ? buf[o + 1] : 0;
        seen[k] = m;
        if (m) { count[m]++; if (!first || count[m] > count[first]) first = m; }
      }
    }
    const sun = COLOR.SUN + 1;
    if (count[sun] >= 2) first = sun; // gold shows up best
    this._markColor = first ? first - 1 : 0;
    if (!first) return CH.SPACE;
    if (first === COLOR.DEEP + 1 && count[first] > seen.length * 0.85) return 35; // solid dark: # (something under the water)
    if (!ruled) return this._stroke(seen, first, count[first]);
    for (let k = 0; k < seen.length; k++) ink.patch[k] = seen[k] === first ? 1 : 0;
    return ink.match(count[first], 2, ruled);
  }

  /**
   * The character for a stroke on the sea. These nearly all run across, and
   * have to join up with the ones either side, so it is mostly a question of
   * how high in the cell this one lies and whether it is climbing.
   */
  _stroke(seen, m, n) {
    if (n < 2) return CH.SPACE;
    const { ssx, ssy } = this;
    let x0 = ssx, x1 = -1, sy = 0, left = 0, nl = 0, right = 0, nr = 0, y0 = ssy, y1 = -1;
    for (let k = 0; k < seen.length; k++) {
      if (seen[k] !== m) continue;
      const x = k % ssx, y = (k / ssx) | 0;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); sy += y;
      if (x < ssx / 2) { left += y; nl++; } else { right += y; nr++; }
    }
    const y = sy / n;
    if (x1 - x0 < 1) return y1 - y0 >= ssy * 0.6 ? CH.PIPE : y < ssy * 0.35 ? CH.TICK : CH.DOT;
    if (y1 - y0 >= 3 && n >= (x1 - x0 + 1) * 1.6 && Math.abs(left / nl - right / nr) < 1.2) return CH.EQUALS; // one over another
    const climb = nl && nr ? left / nl - right / nr : 0; // sub-pixels up, left to right
    if (Math.abs(climb) > ssy * 0.45) return climb > 0 ? CH.SLASH : CH.BACK;
    if (y > ssy * 0.62) return CH.UNDER;
    return Math.abs(climb) > 1.2 ? 126 : CH.DASH; // ~
  }

  /** Hatching on the side of a thing the sun isn't on, in whatever character suits what it is made of (ent.hatch). */
  _tone(cx, cy, o, shadow, own) {
    const { buf } = this, sun = this.world.sea?.sun ?? this.sun;
    const nx = buf[o + 1], ny = buf[o + 2], nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
    const m = this.camera.matrixWorld.elements;
    const lit = (m[0] * nx + m[4] * ny + m[8] * nz) * sun.x + (m[1] * nx + m[5] * ny + m[9] * nz) * sun.y + (m[2] * nx + m[6] * ny + m[10] * nz) * sun.z;
    if (lit > 0.1 && !shadow) return CH.SPACE;
    return this.world.get(own)?.hatch ?? 58; // :
  }

  /** The stroke for the part of a thread that crosses a cell: the way its own sub-pixels run. */
  _thread(cx, cy, id) {
    const { ssx, ssy, W, H, buf } = this;
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let j = 0; j < ssy; j++) {
      const rowO = (H - 1 - (cy * ssy + j)) * W;
      for (let i = 0; i < ssx; i++) {
        if (buf[(rowO + cx * ssx + i) * 4] !== id) continue;
        n++; sx += i; sy += j; sxx += i * i; syy += j * j; sxy += i * j;
      }
    }
    const mx = sx / n, my = sy / n;
    const a = sxx / n - mx * mx, b = sxy / n - mx * my, c = syy / n - my * my;
    const half = (a + c) / 2, disc = Math.sqrt(((a - c) / 2) ** 2 + b * b);
    if (half - disc > 0.75) return CH.PLUS; // two of them cross here
    const deg = (0.5 * Math.atan2(2 * b, a - c) * 180) / Math.PI;
    const ad = Math.abs(deg);
    if (ad < 30) return my > ssy * 0.62 ? CH.UNDER : my < ssy * 0.2 ? CH.TICK : CH.DASH;
    if (ad > 72) return CH.PIPE;
    return deg > 0 ? CH.BACK : CH.SLASH;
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

  /** What the ground is made of at a point: 0 = grass, 1 = bare earth, 2 = sand. */
  _surface(own, x, z) {
    if (own !== this._surfId) {
      this._surfId = own;
      this._surfFn = this.world.get(own)?.surface ?? null;
    }
    return this._surfFn ? this._surfFn(x, z) : 0;
  }

  /**
   * How coarse a world lattice has to be at a given distance for its cells to
   * be about `k` screen cells big on level ground (a cell's footprint on the
   * ground grows roughly with distance^1.5 at eye height).
   */
  _octave(d, near) {
    return Math.max(0, Math.round(1.5 * Math.log2(d / near)));
  }

  /** Sparse grass: tufts on a world lattice, thick in lush patches, absent from bare earth. */
  _grass(cx, cy, d, own) {
    if (d <= 0) return 0;
    const octave = this._octave(d, 24);
    const s = GRASS_SPACING * 2 ** octave;
    const p = this._cellWorld(cx, cy, d);
    const py = p.y;
    const gx = Math.round(p.x / s), gz = Math.round(p.z / s);
    const h = hash4(gx, gz, octave, 17);
    const lush = fbm(gx * s * 0.035 + 40, gz * s * 0.035 - 12, 2);
    if ((h >>> 8) / 16777216 > 0.22 + 0.6 * smoothstep(0.35, 0.7, lush)) return 0;
    if (this._surface(own, gx * s, gz * s) === 1) return 0;
    if (!this._inCell(gx * s, py, gz * s, cx, cy)) return 0;
    return GRASS_CHARS[h & 3];
  }

  /** Sand: a sprinkling of grains. */
  _sand(cx, cy, d, own) {
    if (d <= 0) return 0;
    const p = this._cellWorld(cx, cy, d), py = p.y;
    if (this._surface(own, p.x, p.z) !== 2) return 0;
    const octave = this._octave(d, 13), s = 0.55 * 2 ** octave;
    const gx = Math.round(p.x / s), gz = Math.round(p.z / s), h = hash4(gx, gz, octave, 3);
    if ((h >>> 8) / 16777216 > 0.1 + 0.75 * smoothstep(0.4, 0.75, fbm(gx * s * 0.12, gz * s * 0.3 + 5, 2))) return 0;
    return this._inCell(gx * s, py, gz * s, cx, cy) ? SAND_CHARS[h & 3] : 0;
  }

  /**
   * Full texture: every ground cell shows a character for what the ground
   * there is made of. Mostly one steady character per material (so it doesn't
   * shimmer as you move), with other marks sprinkled in on a world lattice.
   */
  _texture(cx, cy, d, own, steep) {
    if (d <= 0) return 0;
    const octave = this._octave(d, 8);
    const s = TEX_SPACING * 2 ** octave;
    const p = this._cellWorld(cx, cy, d);
    const gx = Math.floor(p.x / s), gy = Math.floor(p.y / s), gz = Math.floor(p.z / s);
    const h = steep ? hash4(gx, gy, gz, octave) : hash4(gx, gz, octave, 5);
    const set = steep ? TEX_ROCK
      : this._surface(own, p.x, p.z) === 1 ? TEX_EARTH
        : fbm(p.x * 0.035 + 40, p.z * 0.035 - 12, 2) > 0.5 ? TEX_LUSH : TEX_MEADOW;
    return (h >>> 8) % 100 < TEX_VARIETY ? set[1 + ((h & 7) % (set.length - 1))] : set[0];
  }

  /**
   * Contour lines: the line character for the boundaries between height bands
   * of the ground inside a cell (0 if none pass through). The spacing between
   * lines adapts to how much height the cell spans, so steep or distant slopes
   * get fewer, coarser lines instead of turning solid; every coarser set of
   * lines is a subset of the finer ones, so lines stay continuous.
   */
  _contour(cx, cy, own, d) {
    if (d <= 0) return 0;
    const { ssx, ssy, W, H, buf, tx, ty } = this;
    const m = this.camera.matrixWorld.elements;
    // height of each sub-pixel in the cell, plus one extra column and row so
    // lines carry on across the cell's right and bottom edges (NaN = not this ground)
    const ys = this._heights;
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j <= ssy; j++) {
      const py = cy * ssy + j;
      for (let i = 0; i <= ssx; i++) {
        const px = cx * ssx + i;
        let y = NaN;
        if (px < W && py < H) {
          const o = ((H - 1 - py) * W + px) * 4;
          if (buf[o] === own) {
            const rx = ((px + 0.5) / W * 2 - 1) * tx, ry = (1 - (py + 0.5) / H * 2) * ty;
            y = (m[1] * rx + m[5] * ry - m[9]) * buf[o + 3] + m[13];
            if (y < lo) lo = y;
            if (y > hi) hi = y;
          }
        }
        ys[j * (ssx + 1) + i] = y;
      }
    }
    if (!(hi > lo)) return 0;
    const interval = CONTOUR_BASE * 2 ** Math.max(0, Math.ceil(Math.log2((CONTOUR_GAP * (hi - lo)) / CONTOUR_BASE)));
    const inv = 1 / interval;
    const band = (y) => Math.floor((y - CONTOUR_BASE / 2) * inv);
    let n = 0, nV = 0, nH = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let j = 0; j < ssy; j++) {
      for (let i = 0; i < ssx; i++) {
        const y0 = ys[j * (ssx + 1) + i];
        if (y0 !== y0) continue;
        const b = band(y0);
        const right = ys[j * (ssx + 1) + i + 1], below = ys[(j + 1) * (ssx + 1) + i];
        if (right === right && band(right) !== b) {
          const x = i + 1, y = j + 0.5;
          n++; nV++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        }
        if (below === below && band(below) !== b) {
          const x = i + 0.5, y = j + 1;
          n++; nH++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        }
      }
    }
    if (n < 2) return 0;
    if (nH === 0) return CH.PIPE;
    const mx = sx / n, my = sy / n;
    if (nV === 0) return my > ssy * 0.6 ? CH.UNDER : CH.DASH;
    const deg = (0.5 * Math.atan2(2 * (sxy / n - mx * my), sxx / n - mx * mx - (syy / n - my * my)) * 180) / Math.PI;
    if (Math.abs(deg) < 27) return my > ssy * 0.6 ? CH.UNDER : CH.DASH;
    if (Math.abs(deg) > 68) return CH.PIPE;
    return deg > 0 ? CH.BACK : CH.SLASH;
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

  /** Where a world point is on screen: fractional cell coordinates and view depth, or null if behind the viewer. */
  project(p) {
    const v = this._v.set(p.x, p.y, p.z).applyMatrix4(this.camera.matrixWorldInverse);
    const depth = -v.z;
    if (depth < 0.2) return null;
    return { c: (v.x / depth / this.tx * 0.5 + 0.5) * this.cols, r: (0.5 - (v.y / depth / this.ty) * 0.5) * this.rows, depth };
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

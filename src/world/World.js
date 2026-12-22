// The 3D world: a three.js scene that only ever gets drawn into an
// id/normal/depth buffer (see ascii/AsciiView.js), plus a Rapier physics world.
import * as THREE from 'three';
import { buildHull, components } from './convex.js';
import { FOV_Y, SSY, VIEW_ROWS } from '../config.js';

/** Per-entity render flags, looked up by id while turning the buffer into text. */
export const FLAG = {
  EDGELESS: 1, // never produces outline characters
  FLAT: 2, // no crease lines inside this entity
  NO_DEPTH: 4, // no depth-discontinuity lines inside this entity
  GLYPH: 8, // cells it covers are drawn with its fill character
  DOTS: 16, // blank cells get a sparse dot lattice (ground texture)
  TERRAIN: 32, // smooth landscape: no crease lines, but steep parts are outlined and hatched
  THREAD: 128, // nothing but thin lines (a cobweb): drawn as strokes, not as the outline of something
  STRATA: 64, // living rock: faint level lines follow its shape, like beds of stone
  INK: 256, // the sea and the sky: its shader draws its own marks, which become the characters most like them (see ascii/ink.js)
  TONE: 512, // the sides of it away from the sun are hatched in
  INDOORS: 1024, // the sun has nothing to do with it
  RIMS: 2048, // with FLAT: no creases inside it, but where one part of it stands out in front of another (a pine's tiers), that edge is drawn
};

/**
 * Normalise an icon spec into [{ rows, w, h }, ...], largest first.
 * Accepts one icon (an array of strings, one per text row) or a list of icons
 * to step down through as the thing gets smaller on screen.
 */
export function makeIcons(spec) {
  if (!spec) return null;
  const list = typeof spec[0] === 'string' ? [spec] : spec;
  return list.map((rows) => {
    const w = Math.max(...rows.map((r) => r.length));
    return { rows: rows.map((r) => r.padEnd(w, ' ')), w, h: rows.length };
  });
}

export const GROUP = { WORLD: 1, PLAYER: 2, WATER: 4, PROJECTILE: 8 };
export const groups = (member, filter) => ((member << 16) | filter) >>> 0;
/** Collision groups of a posed limb (see World._bone): part of the world to the player, to drops and to bolts only. */
const LIMB_GROUPS = groups(GROUP.WORLD, GROUP.PLAYER | GROUP.WATER | GROUP.PROJECTILE);
/** Query filter that sees solid world geometry only (no player, water, projectiles). */
export const QUERY_SOLID = groups(GROUP.PLAYER, GROUP.WORLD);

const VERT = /* glsl */ `
  varying vec3 vNormal;
  varying float vDepth;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * normal;
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
const FRAG = /* glsl */ `
  uniform float uId;
  uniform float uFlat;
  uniform float uFade;
  varying vec3 vNormal;
  varying float vDepth;
  void main() {
    if (vDepth > uFade) discard; // detail too fine to be worth drawing from here
    vec3 n = uFlat > 0.5 ? vec3(0.0, 0.0, 1.0) : normalize(vNormal);
    gl_FragColor = vec4(uId, n.x, n.y, vDepth);
  }
`;

// A cobweb: the same, but only its threads are there. They are worked out from
// where on the sheet a point is - spokes out from a hub, and sagging rings
// between them - so however the sheet is cut the pattern carries on unbroken.
// Threads are always about a sub-pixel wide, however near or far, and rings
// that would run together in the distance are thinned out.
const WEB_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying float vDepth;
  varying vec3 vLocal;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * normal;
    vDepth = -mv.z;
    vLocal = position;
    gl_Position = projectionMatrix * mv;
  }
`;
const WEB_FRAG = /* glsl */ `
  uniform float uId;
  uniform vec3 uHub, uU, uV;
  uniform float uSpokes, uRing, uSeed, uPixel;
  varying vec3 vNormal;
  varying float vDepth;
  varying vec3 vLocal;
  void main() {
    vec3 d = vLocal - uHub;
    vec2 p = vec2(dot(d, uU), dot(d, uV));
    float r = length(p);
    float px = vDepth * uPixel; // how wide a sub-pixel is here, in metres
    // Text is a coarse net to catch a web in: spokes closer than a few characters apart are dropped (every other
    // one, then every other one of those), and rings are opened out until they are a few lines apart.
    float spokes = uSpokes;
    for (int i = 0; i < 3; i++) if (6.2831853 / spokes * r < px * 14.0 && spokes > 5.0) spokes *= 0.5;
    float a = (atan(p.y, p.x) / 6.2831853 + 0.5) * spokes;
    float turn = 6.2831853 / spokes;
    float k = floor(a), f = a - k;
    float lean = 0.16 * sin(uSeed + k * 2.4) * f * (1.0 - f); // no two gaps quite the same
    float spoke = min(f, 1.0 - f) * turn * r;
    float sag = 1.0 + 0.9 * f * (1.0 - f) * min(1.0, turn) + lean;
    float gap = uRing;
    for (int i = 0; i < 6; i++) if (gap < px * 22.0) gap *= 2.0;
    float q = r * sag / gap + 0.5;
    float ring = abs(fract(q) - 0.5) * gap;
    bool thread = spoke < px * 0.75 || (ring < px * 0.75 && q > 1.0);
    if (!thread) discard;
    vec3 n = normalize(vNormal);
    gl_FragColor = vec4(uId, n.x, n.y, vDepth);
  }
`;
const SUB_PIXEL = (2 * Math.tan((FOV_Y * Math.PI) / 360)) / (VIEW_ROWS * SSY); // ...one metre away

const UNIT_SPHERE = new THREE.SphereGeometry(1, 10, 7);
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

/** Magic per cubic metre it takes to un-write something, unless it says otherwise. */
export const DEFAULT_TOUGHNESS = 4;

function topOf(hull) {
  if (hull.maxY === undefined) hull.maxY = Math.max(...hull.points.map((p) => p.y));
  return hull.maxY;
}

const V = (p) => (Array.isArray(p) ? { x: p[0], y: p[1], z: p[2] } : p ?? { x: 0, y: 0, z: 0 });

export class World {
  constructor(RAPIER) {
    this.R = RAPIER;
    this.physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.scene = new THREE.Scene();
    this.entities = new Map();
    this.nextId = 1;
    this.flags = new Uint16Array(1024);
    this.fill = new Uint16Array(1024);
    this.color = new Uint8Array(1024);
    this.dead = [];
    this.sea = null; // { prepare(gl, camera, view) }: what has to be drawn before the world is (see world/sea.js)
    this.game = null; // set by main: { say(), onHit(), player }
  }

  get(id) {
    return this.entities.get(id);
  }

  _register(ent) {
    const id = this.nextId++;
    if (id >= this.flags.length) {
      const grow = (a) => { const b = new a.constructor(a.length * 2); b.set(a); return b; };
      this.flags = grow(this.flags);
      this.fill = grow(this.fill);
      this.color = grow(this.color);
    }
    ent.id = id;
    ent.flags = (ent.flags ?? 0) | (ent.web ? FLAG.THREAD | FLAG.EDGELESS : 0);
    this.flags[id] = ent.flags;
    this.fill[id] = ent.fill ? ent.fill.charCodeAt(0) : 0;
    this.color[id] = ent.color ?? 0;
    ent.group = new THREE.Group();
    const w = ent.web;
    // (something may bring a shader of its own: see world/sea.js)
    ent.material = new THREE.ShaderMaterial(ent.shader ? { ...ent.shader, uniforms: { uId: { value: id }, ...ent.shader.uniforms } } : w ? {
      uniforms: {
        uId: { value: id }, uPixel: { value: SUB_PIXEL }, uSpokes: { value: w.spokes }, uRing: { value: w.ring }, uSeed: { value: w.seed },
        uHub: { value: new THREE.Vector3(...w.hub) }, uU: { value: new THREE.Vector3(...w.u) }, uV: { value: new THREE.Vector3(...w.v) },
      },
      vertexShader: WEB_VERT,
      fragmentShader: WEB_FRAG,
      side: THREE.DoubleSide,
    } : {
      uniforms: { uId: { value: id }, uFlat: { value: ent.flags & FLAG.FLAT && !(ent.flags & (FLAG.TONE | FLAG.RIMS)) ? 1 : 0 }, uFade: { value: ent.fade ?? 1e9 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
    });
    ent.pieces = ent.pieces ?? [];
    if (ent.body) ent.body.userData = ent; // so a ray or contact can be traced back to its entity
    this.scene.add(ent.group);
    this.entities.set(id, ent);
    return ent;
  }

  /**
   * A solid made of convex pieces.
   * opts: { name, pieces: Vector3[][] | hulls, position, rotation, type: 'fixed'|'dynamic',
   *         sliceable, anchored, fill, flags, color, density, friction, linvel, angvel,
   *         toughness, partTough, core, flammable, lit, hang, onCut,
   *         web: { hub, u, v, spokes, ring, seed } (a sheet drawn as a cobweb, in its own space) }
   * A piece's point array may carry a `.part` name ("armR", "candle"); it stays
   * with every fragment the piece is ever cut into. It may also carry a `.bone`
   * name: such pieces can be posed (see bones, below).
   */
  addConvex(o) {
    const hulls = o.hulls ?? o.pieces.map((pts) => {
      const hull = buildHull(pts, o.fine);
      if (hull && pts.part) hull.part = pts.part;
      if (hull && pts.bone) hull.bone = pts.bone;
      return hull;
    }).filter(Boolean);
    if (!hulls.length) return null;
    const R = this.R;
    const type = o.type ?? 'fixed';
    const p = V(o.position);
    const desc = (type === 'fixed' ? R.RigidBodyDesc.fixed() : R.RigidBodyDesc.dynamic()).setTranslation(p.x, p.y, p.z);
    if (o.rotation) desc.setRotation(o.rotation);
    if (o.linvel) desc.setLinvel(o.linvel.x, o.linvel.y, o.linvel.z);
    if (o.upright) desc.enabledRotations(false, true, false); // stays on its feet
    if (o.angvel) desc.setAngvel(o.angvel);
    const ent = this._register({
      kind: 'convex',
      name: o.name ?? 'thing',
      type,
      body: this.physics.createRigidBody(desc),
      sliceable: o.sliceable ?? true,
      // what holds a fixed thing up: true = its base, 'ends' = its base or its top, false = nothing needs to,
      // or a function saying whether a given hull of it is fastened to something
      anchored: o.anchored ?? type === 'fixed',
      web: o.web,
      pushable: type === 'dynamic',
      density: o.density ?? 1,
      friction: o.friction ?? 0.8,
      fill: o.fill,
      flags: o.flags,
      color: o.color,
      // Very large hulls make shape-casts unreliable; big static slabs (the
      // ground) can ask for an exact cuboid collider instead: [hx, hy, hz, x, y, z]
      cuboid: o.cuboid,
      backdrop: !!o.backdrop, // the page itself: spells ignore it rather than being refused by it
      // What to draw once the thing is smaller on screen than this (see AsciiView).
      icons: makeIcons(o.icons ?? o.icon),
      iconCull: o.iconCull,
      // Part of a bigger thing whose icon stands for all of it (a castle's
      // towers): hidden whenever that entity is drawn as its icon.
      hideWith: o.hideWith,
      hatch: o.hatch?.charCodeAt(0), // what its shaded sides are filled with, if it has FLAG.TONE
      noShadow: !!o.noShadow,
      noMirror: !!o.noMirror, // not worth showing in the sea
      update: o.update,
      fine: !!o.fine, // a model with small parts (see buildHull, and AsciiView's silhouette rule)
      talk: o.talk, // id of this character's dialogue script, if it can be spoken to
      // Magic it takes to un-write a cubic metre of this (see combat/Combat.js),
      // optionally scaled per named part: { head: 4 }
      toughness: o.toughness ?? DEFAULT_TOUGHNESS,
      partTough: o.partTough,
      core: o.core, // part names that are "the thing itself": what's cut away from them is the chunk
      flammable: o.flammable ?? 0, // 0 = won't burn unless oiled; 1 = wood
      lit: !!o.lit, // carries open flames: its pieces named "flame" set light to what they touch
      hang: !!o.hang, // held up from its top (a chandelier), not its base
      bendy: !!o.bendy, // what is still attached is judged as it is bent, not as it was modelled (see _posedComponents)
      onCut: o.onCut, // (ent, chunks, world) after a spell has cut it
    });
    ent.anchorY = o.anchorY ?? Math.min(...hulls.map((h) => h.minY));
    ent.anchorTop = Math.max(...hulls.map(topOf));
    // local-space bounding box, used to measure how big the thing is on screen
    ent.box = new THREE.Box3();
    for (const h of hulls) for (const q of h.points) ent.box.expandByPoint(q);
    // an icon that stands for a whole group needs the group's extent: [x0, y0, z0, x1, y1, z1]
    if (o.iconBox) ent.box.set(new THREE.Vector3(...o.iconBox.slice(0, 3)), new THREE.Vector3(...o.iconBox.slice(3)));
    this._setPieces(ent, hulls);
    this._syncOne(ent);
    return ent;
  }

  /**
   * Landscape: a square heightfield centred on the origin. Not made of convex
   * pieces, so it can't be cut; spells treat it as the page things stand on.
   * opts: { name, size, segments, height: (x, z) => y, flags,
   *         hole: (x, z) => true where a grid square is left out (a cave mouth),
   *         xs, zs: its grid lines, if they are not evenly spaced; skirt: see below }
   */
  addTerrain(o) {
    const n = o.segments, size = o.size, step = size / n, half = size / 2;
    // (o.xs, o.zs: its lines, if they are not to be evenly spaced: every one of them from -half to half, in order)
    const even = !o.xs;
    const xs = o.xs ?? Float64Array.from({ length: n + 1 }, (_, i) => -half + i * step), zs = o.zs ?? xs;
    const nx = xs.length - 1, nz = zs.length - 1, row = nx + 1;
    const pos = new Array(row * (nz + 1) * 3);
    const heights = new Float32Array(row * (nz + 1));
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i <= nx; i++) {
        const k = j * row + i;
        heights[k] = o.height(xs[i], zs[j]);
        pos[k * 3] = xs[i];
        pos[k * 3 + 1] = heights[k];
        pos[k * 3 + 2] = zs[j];
      }
    }
    const holes = o.hole ? new Uint8Array(nx * nz) : null;
    if (holes) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (o.hole((xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2, i, j, heights, row)) holes[j * nx + i] = 1;
    const idx = [];
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        if (holes?.[j * nx + i]) continue;
        const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    // o.skirt: round every hole, the ground goes that far straight down (a hair back from the edge, so that
    // whatever wall stands in the hole is in front of it): no seeing under it, and no falling
    if (holes && o.skirt) {
      const open = (i, j) => i >= 0 && j >= 0 && i < nx && j < nz && !!holes[j * nx + i];
      const wall = (a, b, bx, bz) => {
        // (how far down: a number, or a function of a point just back from the edge and the ground's height there)
        const mx = (pos[a * 3] + pos[b * 3]) / 2 + bx * 0.3, mz = (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2 + bz * 0.3;
        const drops = [a, b].map((k) => (typeof o.skirt === 'function' ? o.skirt(mx, mz, pos[k * 3 + 1]) : o.skirt));
        if (!(drops[0] > 0.01 || drops[1] > 0.01)) return;
        const v = pos.length / 3;
        [a, b].forEach((k, n) => { for (const drop of [0, drops[n]]) pos.push(pos[k * 3] + bx * 0.02, pos[k * 3 + 1] - drop, pos[k * 3 + 2] + bz * 0.02); });
        idx.push(v, v + 1, v + 2, v + 2, v + 1, v + 3, v, v + 2, v + 1, v + 2, v + 3, v + 1);
      };
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        if (holes[j * nx + i]) continue;
        const a = j * row + i, b = a + 1, c = a + row, d = c + 1;
        if (open(i - 1, j)) wall(a, c, 1, 0);
        if (open(i + 1, j)) wall(b, d, -1, 0);
        if (open(i, j - 1)) wall(a, b, 0, 1);
        if (open(i, j + 1)) wall(c, d, 0, -1);
      }
    }
    const used = new Uint32Array(idx);
    const points = new Float32Array(pos);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    geometry.setIndex(new THREE.BufferAttribute(used, 1));
    geometry.computeVertexNormals();

    const ent = this._register({
      kind: 'terrain',
      name: o.name ?? 'ground',
      type: 'fixed',
      body: this.physics.createRigidBody(this.R.RigidBodyDesc.fixed()),
      sliceable: false,
      pushable: false,
      backdrop: true,
      flags: o.flags ?? FLAG.TERRAIN | FLAG.DOTS,
      // what the ground is made of at a point: 0 = grass, 1 = bare earth (optional)
      surface: o.surface,
    });
    this.physics.createCollider(
      this.R.ColliderDesc.trimesh(points, used).setFriction(0.9).setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
      ent.body,
    );
    ent.group.add(new THREE.Mesh(geometry, ent.material));
    ent.group.updateMatrixWorld();
    /** Height of the terrain surface at a point (exactly as meshed). */
    const cell = (cuts, v) => { let a = 0, b = cuts.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (cuts[m] <= v) a = m; else b = m; } return a; };
    ent.heightAt = (x, z) => {
      let i, j, u, v;
      if (even) {
        const fx = Math.min(n - 1e-6, Math.max(0, (x + half) / step)), fz = Math.min(n - 1e-6, Math.max(0, (z + half) / step));
        i = Math.floor(fx); j = Math.floor(fz); u = fx - i; v = fz - j;
      } else {
        i = cell(xs, x); j = cell(zs, z);
        u = Math.min(1, Math.max(0, (x - xs[i]) / (xs[i + 1] - xs[i]))); v = Math.min(1, Math.max(0, (z - zs[j]) / (zs[j + 1] - zs[j])));
      }
      const a = heights[j * row + i], b = heights[j * row + i + 1];
      const c = heights[(j + 1) * row + i], d = heights[(j + 1) * row + i + 1];
      return u + v <= 1 ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d);
    };
    return ent;
  }

  /**
   * A modelled shape of any kind (rock walls, vaults: see level/art.js), in
   * world space. It isn't made of convex pieces, so it can't be cut.
   * opts: { name, geometry, flags, color, collide (default true), backdrop,
   *         fade: how far off it stops being drawn,
   *         boxes: [[x0, y0, z0, x1, y1, z1]] to bump into instead of the shape itself }
   */
  addMesh(o) {
    const ent = this._register({
      kind: 'mesh',
      name: o.name ?? 'rock',
      type: 'fixed',
      body: this.physics.createRigidBody(this.R.RigidBodyDesc.fixed()),
      sliceable: false,
      pushable: false,
      backdrop: !!o.backdrop,
      flags: o.flags,
      color: o.color,
      fade: o.fade,
      hatch: o.hatch?.charCodeAt(0),
      noShadow: !!o.noShadow,
      noMirror: !!o.noMirror,
      shader: o.shader,
      update: o.update,
    });
    if (o.boxes) {
      for (const [x0, y0, z0, x1, y1, z1] of o.boxes) {
        this.physics.createCollider(
          this.R.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2).setTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2).setFriction(0.9).setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
          ent.body,
        );
      }
    } else if (o.collide !== false) {
      const g = o.geometry;
      this.physics.createCollider(
        this.R.ColliderDesc.trimesh(g.getAttribute('position').array, new Uint32Array(g.index.array)).setFriction(0.9).setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
        ent.body,
      );
    }
    ent.group.add(new THREE.Mesh(o.geometry, ent.material));
    ent.group.updateMatrixWorld();
    return ent;
  }

  /** A damaged thing no longer looks like its icon: from now on it is drawn as it really is. */
  stripIcons(ent) {
    ent.icons = null;
    ent._asIcon = false;
    ent.group.visible = true;
  }

  /** A small dynamic sphere drawn as a glyph (water drops, projectiles). */
  addBall(o) {
    const R = this.R;
    const p = V(o.position);
    const desc = R.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setLinearDamping(o.damping ?? 0)
      .setGravityScale(o.gravityScale ?? 1)
      .setCcdEnabled(!!o.ccd);
    if (o.linvel) desc.setLinvel(o.linvel.x, o.linvel.y, o.linvel.z);
    const ent = this._register({
      kind: 'ball',
      name: o.name ?? 'ball',
      type: 'dynamic',
      body: this.physics.createRigidBody(desc),
      radius: o.radius,
      sliceable: false,
      pushable: o.pushable ?? true,
      fill: o.glyph,
      flags: o.flags ?? FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH,
      color: o.color,
      life: o.life,
      update: o.update,
    });
    this.physics.createCollider(
      R.ColliderDesc.ball(o.radius)
        .setDensity(o.density ?? 1)
        .setFriction(o.friction ?? 0.2)
        .setRestitution(o.restitution ?? 0)
        .setCollisionGroups(o.groups ?? groups(GROUP.WORLD, 0xffff)),
      ent.body,
    );
    const mesh = new THREE.Mesh(UNIT_SPHERE, ent.material);
    mesh.scale.setScalar(o.radius * (o.visualScale ?? 1));
    ent.group.add(mesh);
    this._syncOne(ent);
    return ent;
  }

  /** Something you can see but not touch (pickups). */
  addGhost(o) {
    const ent = this._register({
      kind: 'ghost',
      name: o.name ?? 'ghost',
      type: 'ghost',
      body: null,
      sliceable: false,
      pushable: false,
      fill: o.glyph,
      flags: o.flags ?? FLAG.FLAT | FLAG.EDGELESS | FLAG.GLYPH,
      color: o.color,
      update: o.update,
    });
    const mesh = new THREE.Mesh(UNIT_BOX, ent.material);
    mesh.scale.setScalar(o.size ?? 0.5);
    ent.group.add(mesh);
    const p = V(o.position);
    ent.group.position.set(p.x, p.y, p.z);
    ent.group.updateMatrixWorld();
    return ent;
  }

  /**
   * Bones. A piece whose hull names a bone is drawn and collided not where it
   * was modelled but wherever that bone currently puts it: bone.group's
   * position and quaternion take the piece from its rest pose to its current
   * one, in the entity's own space. Whoever animates the entity sets those and
   * then calls poseBones(). Hulls always stay in the rest pose, so cutting and
   * "is it still attached" work the same as for anything else.
   */
  _bone(ent, name) {
    ent.bones ??= new Map();
    let bone = ent.bones.get(name);
    if (!bone) {
      bone = { name, group: new THREE.Group() };
      ent.group.add(bone.group);
      ent.bones.set(name, bone);
    }
    return bone;
  }

  /** Move the colliders of posed pieces to where their bones now are. */
  poseBones(ent) {
    for (const piece of ent.pieces) {
      if (!piece.bone || !piece.collider) continue;
      piece.collider.setTranslationWrtParent(piece.bone.group.position);
      piece.collider.setRotationWrtParent(piece.bone.group.quaternion);
    }
  }

  /** A posed hull as it stands right now, as an ordinary hull in the entity's space (for a chunk that breaks off). */
  _bake(ent, hull) {
    const bone = hull.bone && ent.bones?.get(hull.bone);
    if (!bone) return hull;
    const { position, quaternion } = bone.group;
    const baked = buildHull(hull.points.map((p) => p.clone().applyQuaternion(quaternion).add(position)), ent.fine);
    hull.geometry.dispose();
    if (baked) baked.part = hull.part;
    return baked;
  }

  _setPieces(ent, hulls) {
    for (const piece of ent.pieces) {
      piece.mesh.parent?.remove(piece.mesh);
      if (piece.collider) this.physics.removeCollider(piece.collider, true);
    }
    ent.pieces = [];
    for (const hull of hulls) {
      const flat = new Float32Array(hull.points.length * 3);
      hull.points.forEach((p, i) => p.toArray(flat, i * 3));
      const q = ent.cuboid;
      const desc = q
        ? this.R.ColliderDesc.cuboid(q[0], q[1], q[2]).setTranslation(q[3], q[4], q[5])
        : this.R.ColliderDesc.convexHull(flat);
      if (!desc) continue;
      const bone = hull.bone ? this._bone(ent, hull.bone) : null;
      // Posed limbs are moved by animation, not by forces: they block the player
      // and stop rays, drops and bolts, but don't push against the solid world.
      desc.setDensity(ent.density).setFriction(ent.friction).setCollisionGroups(bone ? LIMB_GROUPS : groups(GROUP.WORLD, 0xffff));
      const collider = this.physics.createCollider(desc, ent.body);
      const mesh = new THREE.Mesh(hull.geometry, ent.material);
      (bone ? bone.group : ent.group).add(mesh);
      ent.pieces.push({ hull, mesh, collider, bone });
    }
    if (ent.bones) this.poseBones(ent);
    ent.group.updateMatrixWorld(true); // new meshes can be measured and cut straight away
  }

  /**
   * What still hangs together, judged by how a thing is bent right now instead
   * of how it was modelled. For something long that curls (a kraken's arm) it
   * matters: straighten it out again in your mind and the two sides of a thin
   * cut at a bend would touch.
   */
  _posedComponents(ent, hulls) {
    const back = new Map(), posed = [];
    for (const hull of hulls) {
      const { position, quaternion } = (hull.bone && ent.bones?.get(hull.bone))?.group ?? {};
      const copy = buildHull(hull.points.map((p) => (position ? p.clone().applyQuaternion(quaternion).add(position) : p.clone())), ent.fine);
      if (!copy) { hull.geometry.dispose(); continue; } // too thin a sliver to be anything
      back.set(copy, hull);
      posed.push(copy);
    }
    const comps = components(posed).map((c) => c.map((copy) => back.get(copy)));
    for (const copy of posed) copy.geometry.dispose();
    return comps;
  }

  /**
   * Replace an entity's pieces after a carve. Pieces that no longer touch the
   * rest break off into their own dynamic bodies; for anchored (fixed) entities
   * anything no longer connected to the base breaks off.
   */
  recut(ent, hulls) {
    const kept = new Set(hulls);
    for (const piece of ent.pieces) if (!kept.has(piece.hull)) piece.hull.geometry.dispose();
    if (!hulls.length) {
      this.remove(ent, true);
      return [];
    }
    const comps = ent.bendy ? this._posedComponents(ent, hulls) : components(hulls);
    let stay = [];
    let leave = [];
    if (ent.type === 'fixed') {
      for (const c of comps) {
        // held by its base; or (hang) by its top; or (anchored: 'ends', like bars set in stone) by either
        const base = (h) => h.minY <= ent.anchorY + 0.05, top = (h) => topOf(h) >= ent.anchorTop - 0.05;
        const fast = typeof ent.anchored === 'function' ? ent.anchored
          : (h) => (ent.anchored === 'ends' ? base(h) || top(h) : ent.hang ? top(h) : base(h));
        const holds = !ent.anchored || c.some(fast);
        (holds ? stay : leave).push(c);
      }
    } else {
      // the biggest part carries on being the thing - for a creature, the part with most of its core
      const isCore = (h) => !ent.core || ent.core.includes(h.part);
      const vol = (c) => c.reduce((s, h) => s + h.volume * (isCore(h) ? 1000 : 1), 0);
      comps.sort((a, b) => vol(b) - vol(a));
      stay = [comps[0]];
      leave = comps.slice(1);
    }
    const t = ent.body.translation();
    const r = ent.body.rotation();
    const moving = ent.type === 'dynamic';
    const chunks = leave.map((c) =>
      this.addConvex({
        name: ent.name,
        hulls: c.map((h) => this._bake(ent, h)).filter(Boolean),
        position: { x: t.x, y: t.y, z: t.z },
        rotation: { x: r.x, y: r.y, z: r.z, w: r.w },
        type: 'dynamic',
        sliceable: ent.sliceable,
        density: ent.density,
        friction: ent.friction,
        fill: ent.fill,
        flags: ent.flags,
        color: ent.color,
        toughness: ent.toughness,
        partTough: ent.partTough,
        flammable: ent.flammable,
        lit: ent.lit && c.some((h) => h.part === 'flame'),
        web: ent.web,
        fine: ent.fine,
        linvel: moving ? ent.body.linvel() : null,
        angvel: moving ? ent.body.angvel() : null,
      }),
    ).filter(Boolean);
    if (stay.length) {
      this._setPieces(ent, stay.flat());
      if (moving) ent.body.wakeUp();
    } else {
      this.remove(ent, true);
    }
    return chunks;
  }

  /** The entity a physics collider belongs to (null for the player). */
  entOf(collider) {
    return collider?.parent()?.userData ?? null;
  }

  volumeOf(ent) {
    let v = 0;
    for (const piece of ent.pieces) v += piece.hull.volume;
    return v;
  }

  /** Set an entity's ink colour (outlines and fill). */
  tint(ent, color) {
    if (!ent.removed) this.color[ent.id] = color ?? ent.color ?? 0;
  }

  remove(ent, keepGeometry = false) {
    if (!this.entities.has(ent.id)) return;
    if (!keepGeometry) for (const piece of ent.pieces) piece.hull.geometry.dispose();
    if (ent.body) this.physics.removeRigidBody(ent.body);
    this.scene.remove(ent.group);
    ent.material.dispose();
    this.entities.delete(ent.id);
    this.flags[ent.id] = 0;
    this.fill[ent.id] = 0;
    ent.removed = true;
  }

  /**
   * Move a whole entity by `delta` in one go (the world catching up with a line
   * of text that has already shifted). Loose bodies stop at the first solid
   * thing in the way. Returns the fraction of the move that happened.
   */
  slide(ent, delta) {
    const body = ent.body;
    if (!body) return 0;
    let k = 1;
    if (ent.type === 'dynamic') {
      const lift = 0.03; // so resting on the ground doesn't count as being blocked by it
      for (let i = 0; i < body.numColliders(); i++) {
        const c = body.collider(i);
        const p = c.translation();
        const hit = this.physics.castShape(
          { x: p.x, y: p.y + lift, z: p.z }, c.rotation(), delta, c.shape, 0, 1, false,
          undefined, QUERY_SOLID, undefined, body,
        );
        if (hit) k = Math.min(k, Math.max(0, hit.time_of_impact - 0.02));
      }
    }
    const t = body.translation();
    body.setTranslation({ x: t.x + delta.x * k, y: t.y + delta.y * k, z: t.z + delta.z * k }, true);
    this._syncOne(ent);
    return k;
  }

  /** Lean on the top of a body for a while: a sideways force applied at its highest point. */
  lean(ent, dir, accel, seconds) {
    let top = -Infinity;
    const p = new THREE.Vector3();
    for (const piece of ent.pieces) {
      for (const q of piece.hull.points) top = Math.max(top, p.copy(q).applyMatrix4(piece.mesh.matrixWorld).y);
    }
    ent.leaning = { dir: dir.clone(), accel, t: seconds, height: top - ent.body.worldCom().y };
  }

  step(dt) {
    for (const ent of this.entities.values()) {
      if (ent.update) ent.update(ent, dt, this);
      if (ent.animate) ent.animate(ent, dt, this); // poses its bones; carries on after `update` stops (death)
      if (ent.leaning) {
        const l = ent.leaning;
        const c = ent.body.worldCom();
        const j = ent.body.mass() * l.accel * dt;
        ent.body.applyImpulseAtPoint({ x: l.dir.x * j, y: 0, z: l.dir.z * j }, { x: c.x, y: c.y + l.height, z: c.z }, true);
        if ((l.t -= dt) <= 0) ent.leaning = null;
      }
      if (ent.life !== undefined && (ent.life -= dt) <= 0) this.dead.push(ent);
    }
    this.physics.step();
    for (const ent of this.entities.values()) {
      if (ent.body && ent.type === 'dynamic' && ent.body.translation().y < -40) this.dead.push(ent);
    }
    for (const ent of this.dead) this.remove(ent);
    this.dead.length = 0;
  }

  _syncOne(ent) {
    if (!ent.body) return;
    const t = ent.body.translation();
    const r = ent.body.rotation();
    ent.group.position.set(t.x, t.y, t.z);
    ent.group.quaternion.set(r.x, r.y, r.z, r.w);
    ent.group.updateMatrixWorld();
  }

  sync() {
    for (const ent of this.entities.values()) {
      if (ent.type === 'dynamic') this._syncOne(ent);
      else if (ent.kind === 'ghost') ent.group.updateMatrixWorld();
    }
  }
}

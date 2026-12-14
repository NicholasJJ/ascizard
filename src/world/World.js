// The 3D world: a three.js scene that only ever gets drawn into an
// id/normal/depth buffer (see ascii/AsciiView.js), plus a Rapier physics world.
import * as THREE from 'three';
import { buildHull, components } from './convex.js';

/** Per-entity render flags, looked up by id while turning the buffer into text. */
export const FLAG = {
  EDGELESS: 1, // never produces outline characters
  FLAT: 2, // no crease lines inside this entity
  NO_DEPTH: 4, // no depth-discontinuity lines inside this entity
  GLYPH: 8, // cells it covers are drawn with its fill character
  DOTS: 16, // blank cells get a sparse dot lattice (ground texture)
  TERRAIN: 32, // smooth landscape: no crease lines, but steep parts are outlined and hatched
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
  varying vec3 vNormal;
  varying float vDepth;
  void main() {
    vec3 n = uFlat > 0.5 ? vec3(0.0, 0.0, 1.0) : normalize(vNormal);
    gl_FragColor = vec4(uId, n.x, n.y, vDepth);
  }
`;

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
    this.flags = new Uint8Array(1024);
    this.fill = new Uint16Array(1024);
    this.color = new Uint8Array(1024);
    this.dead = [];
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
    ent.flags = ent.flags ?? 0;
    this.flags[id] = ent.flags;
    this.fill[id] = ent.fill ? ent.fill.charCodeAt(0) : 0;
    this.color[id] = ent.color ?? 0;
    ent.group = new THREE.Group();
    ent.material = new THREE.ShaderMaterial({
      uniforms: { uId: { value: id }, uFlat: { value: ent.flags & FLAG.FLAT ? 1 : 0 } },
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
   *         toughness, partTough, core, flammable, lit, hang, onCut }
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
      anchored: o.anchored ?? type === 'fixed',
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
      noShadow: !!o.noShadow,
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
   *         hole: (x, z) => true where a grid square is left out (a cave mouth) }
   */
  addTerrain(o) {
    const n = o.segments, size = o.size, step = size / n, half = size / 2;
    const pos = new Float32Array((n + 1) * (n + 1) * 3);
    const heights = new Float32Array((n + 1) * (n + 1));
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        const k = j * (n + 1) + i;
        const x = -half + i * step, z = -half + j * step;
        heights[k] = o.height(x, z);
        pos[k * 3] = x;
        pos[k * 3 + 1] = heights[k];
        pos[k * 3 + 2] = z;
      }
    }
    const idx = new Uint32Array(n * n * 6);
    let t = 0;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        if (o.hole && o.hole(-half + (i + 0.5) * step, -half + (j + 0.5) * step)) continue;
        const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
        idx[t++] = a; idx[t++] = c; idx[t++] = b;
        idx[t++] = b; idx[t++] = c; idx[t++] = d;
      }
    }
    const used = t === idx.length ? idx : idx.slice(0, t);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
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
      this.R.ColliderDesc.trimesh(pos, used).setFriction(0.9).setCollisionGroups(groups(GROUP.WORLD, 0xffff)),
      ent.body,
    );
    ent.group.add(new THREE.Mesh(geometry, ent.material));
    ent.group.updateMatrixWorld();
    /** Height of the terrain surface at a point (exactly as meshed). */
    ent.heightAt = (x, z) => {
      const fx = Math.min(n - 1e-6, Math.max(0, (x + half) / step)), fz = Math.min(n - 1e-6, Math.max(0, (z + half) / step));
      const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
      const a = heights[j * (n + 1) + i], b = heights[j * (n + 1) + i + 1];
      const c = heights[(j + 1) * (n + 1) + i], d = heights[(j + 1) * (n + 1) + i + 1];
      return u + v <= 1 ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d);
    };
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
    const comps = components(hulls);
    let stay = [];
    let leave = [];
    if (ent.type === 'fixed') {
      for (const c of comps) {
        // held by its base; or (hang) by its top; or (anchored: 'ends', like bars set in stone) by either
        const base = (h) => h.minY <= ent.anchorY + 0.05, top = (h) => topOf(h) >= ent.anchorTop - 0.05;
        const holds = !ent.anchored || c.some((h) => (ent.anchored === 'ends' ? base(h) || top(h) : ent.hang ? top(h) : base(h)));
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

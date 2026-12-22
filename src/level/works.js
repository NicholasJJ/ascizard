// How a blocked-out level holds together, and what moves in it.
//
//  Structures  every standing thing knows what it is resting on. Cut or burn
//              that away and it comes down, and so does whatever was resting
//              on it in turn.
//  Water       volumes of it: wood floats, fire goes out.
//  Works       weight plates, and the blocks that move when one is pressed
//              (or when something that held them has been cut).
import * as THREE from 'three';
import { components, touching } from '../world/convex.js';
import { rockIn } from './blocks.js';

const NEAR = 0.03; // metres: closer than this is touching
const KICK = 3; // metres a second
const PERSON = 0.1; // tonnes: what the wizard counts for on a plate

const _v = new THREE.Vector3(), _q = new THREE.Quaternion();

/** A hull of an entity where it really is, with the box round it. */
function placed(ent, hull) {
  const t = ent.body.translation(), r = ent.body.rotation();
  const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
  const box = new THREE.Box3();
  const points = hull.points.map((p) => { const w = p.clone().applyQuaternion(q).add(t); box.expandByPoint(w); return w; });
  const planes = hull.planes.map((pl) => { const n = pl.normal.clone().applyQuaternion(q); return new THREE.Plane(n, pl.constant - (n.x * t.x + n.y * t.y + n.z * t.z)); });
  return { hull, points, planes, box: box.expandByScalar(NEAR / 2) };
}
const meets = (a, b) => a.box.intersectsBox(b.box) && touching(a, b, NEAR);

export class Structures {
  /** `rock`: from dig(). Anything touching it is held. `ground(x, z)`: the height of the land, where there is land besides: that holds things too. */
  constructor(world, rock, ground = null) {
    this.world = world;
    this.rock = rock;
    this.ground = ground;
    this.slipping = []; // what has just lost its footing: { ent, t }
    this.all = new Map(); // ent -> { held, pieces, firm (does anything hold it), solid (it is part of the rock) }
  }

  /** held: '' (by anything it touches), 'foot', 'top' or 'ends' (by what touches that part of it). `solid`: never falls. */
  add(ent, held = '', solid = false) {
    this.all.set(ent, { held, solid, firm: true, pieces: null, at: null });
    if (!solid) ent.anchored = (hull) => this._holds(ent, hull);
    return ent;
  }

  /** Can this bit of it be what it is held by? */
  _grip(ent, held, hull) {
    if (!held) return true;
    const foot = hull.minY <= ent.anchorY + 0.05, top = Math.max(...hull.points.map((p) => p.y)) >= ent.anchorTop - 0.05;
    return held === 'foot' ? foot : held === 'top' ? top : foot || top;
  }
  _onRock(w) {
    const { min: a, max: b } = w.box;
    if (rockIn(this.rock, [a.x, a.y, a.z, b.x, b.y, b.z])) return true;
    return !!this.ground && w.points.some((p) => p.y <= this.ground(p.x, p.z) + NEAR);
  }

  /** Asked in the middle of a cut: is this fragment still fastened to anything? */
  _holds(ent, hull) {
    const s = this.all.get(ent);
    if (!this._grip(ent, s.held, hull)) return false;
    const w = placed(ent, hull);
    if (this._onRock(w)) return true;
    for (const [other, o] of this.all) {
      if (other === ent || other.removed || !(o.firm || o.solid)) continue;
      if (other.pieces.some((p) => meets(w, placed(other, p.hull)))) return true;
    }
    return false;
  }

  /** Has anything been cut, burnt or shifted since last time? Then see what still stands. */
  update(dt) {
    let changed = !this.started; // (a level may have been drawn with something in mid-air)
    this.started = true;
    for (const [ent, s] of this.all) {
      if (ent.removed) { this.all.delete(ent); changed = true; continue; }
      const t = ent.body.translation();
      if (!ent.vel && s.pieces && (s.pieces !== ent.pieces || Math.hypot(t.x - s.at.x, t.y - s.at.y, t.z - s.at.z) > 0.02)) changed = true;
      if (s.pieces !== ent.pieces || ent.vel || !s.at || s.at.x !== t.x || s.at.y !== t.y || s.at.z !== t.z) { s.pieces = ent.pieces; s.at = { x: t.x, y: t.y, z: t.z }; }
    }
    if (changed) this._settle();
    this.slipping = this.slipping.filter((f) => {
      if (f.ent.removed) return false;
      if ((f.t -= dt) > 0) return true;
      for (const piece of f.ent.pieces) { piece.collider.setFriction(f.ent.friction); piece.collider.setFrictionCombineRule(this.world.R.CoefficientCombineRule.Average); }
      return false;
    });
  }

  _settle() {
    const lumps = []; // connected parts of things: { ent, s, parts, grips, firm }
    for (const [ent, s] of this.all) {
      const byHull = new Map(ent.pieces.map((p) => [p.hull, placed(ent, p.hull)]));
      for (const c of components([...byHull.keys()])) {
        const parts = c.map((hull) => byHull.get(hull)), grips = parts.filter((w) => this._grip(ent, s.held, w.hull));
        lumps.push({ ent, s, parts, grips, firm: s.solid || !!ent.vel || grips.some((w) => this._onRock(w)) });
      }
    }
    for (let more = true; more;) {
      more = false;
      for (const a of lumps) {
        if (a.firm || !lumps.some((b) => b.firm && b.ent !== a.ent && a.grips.some((w) => b.parts.some((u) => meets(w, u))))) continue;
        a.firm = more = true;
      }
    }
    const falling = new Map();
    for (const a of lumps) if (!a.firm) { if (!falling.has(a.ent)) falling.set(a.ent, new Set()); for (const w of a.parts) falling.get(a.ent).add(w.hull); }
    const { world } = this;
    const down = [];
    for (const [ent, loose] of falling) {
      const was = ent.anchored;
      ent.anchored = (hull) => !loose.has(hull);
      const chunks = world.recut(ent, ent.pieces.map((p) => p.hull));
      ent.anchored = was;
      if (ent.removed) this.all.delete(ent); else this.all.get(ent).pieces = ent.pieces;
      down.push(...chunks);
    }
    if (down.length) this._buckle(down);
  }

  /**
   * Left to itself a pillar cut through would drop the width of the cut and
   * stand there on its stump, still holding everything up. What has lost its
   * footing is slippery for a moment, and anything tall and thin kicks out from
   * under the rest of it.
   */
  _buckle(chunks) {
    const { world } = this, mid = { x: 0, z: 0 };
    for (const c of chunks) { const p = c.body.worldCom(); mid.x += p.x / chunks.length; mid.z += p.z / chunks.length; }
    for (const c of chunks) {
      const p = c.body.worldCom();
      c.body.wakeUp();
      world.game.combat.noise(p, 12, 0.7);
      for (const piece of c.pieces) { piece.collider.setFriction(0); piece.collider.setFrictionCombineRule(world.R.CoefficientCombineRule.Min); }
      this.slipping.push({ ent: c, t: 1.5 });
      const b = new THREE.Box3();
      for (const piece of c.pieces) for (const q of piece.hull.points) b.expandByPoint(q);
      const tall = b.max.y - b.min.y, wide = Math.max(b.max.x - b.min.x, b.max.z - b.min.z);
      if (tall < 3 * wide || chunks.length < 2) continue;
      const d = new THREE.Vector3(p.x - mid.x, 0, p.z - mid.z);
      if (d.length() < 0.1) d.set(1, 0, 0);
      d.normalize();
      c.body.setLinvel({ x: d.x * KICK, y: 0, z: d.z * KICK }, true);
      c.body.setAngvel({ x: (-d.z * 2 * KICK) / tall, y: 0, z: (d.x * 2 * KICK) / tall }, true); // its foot goes out twice as fast as its middle
    }
  }
}

// ---- water ----------------------------------------------------------------------------------

export class Water {
  constructor(world) {
    this.world = world;
    this.pools = []; // { ent (what is drawn), b (the block it fills), top, dry?(x, z): not here after all }
    this.t = 0;
  }
  add(ent, b) { const pool = { ent, b, get top() { return ent.body.translation().y + b.h / 2; } }; this.pools.push(pool); return pool; }

  /** The height of the water over a point, or -Infinity. */
  at(x, z, y = -Infinity) {
    let top = -Infinity;
    for (const { b, ent, top: t, dry } of this.pools) if (!dry?.(x, z) && x >= b.x && x <= b.x + b.w && z >= b.z && z <= b.z + b.d && y >= ent.body.translation().y - b.h / 2 - 0.5) top = Math.max(top, t);
    return top;
  }

  update(dt) {
    const { world } = this;
    if (!this.pools.length) return;
    const douse = (this.t -= dt) <= 0;
    if (douse) this.t = 0.3;
    for (const ent of world.entities.values()) {
      if (ent.type !== 'dynamic' || ent.kind !== 'convex' || ent.wet) continue;
      const com = ent.body.worldCom();
      const top = this.at(com.x, com.z, com.y);
      const { min, max } = ent.box, tall = Math.max(0.2, max.y - min.y);
      if (com.y - tall / 2 > top) { ent.afloat = false; continue; }
      if (douse && ent.burn > 0 && com.y < top) world.game.fire.douse(ent, 2);
      if (ent.creature) continue;
      // held up at four corners, each by as much of it as is under water there: so it rides level
      const t = ent.body.translation(), r = ent.body.rotation(), lift = world.volumeOf(ent) * 9.81 * dt / 4;
      _q.set(r.x, r.y, r.z, r.w);
      let under = 0;
      for (const x of [min.x, max.x]) for (const z of [min.z, max.z]) {
        _v.set(x, (min.y + max.y) / 2, z).applyQuaternion(_q);
        const p = { x: t.x + _v.x, y: t.y + _v.y, z: t.z + _v.z };
        const part = Math.max(0, Math.min(1, (top - p.y) / tall + 0.5));
        under += part / 4;
        if (part) ent.body.applyImpulseAtPoint({ x: 0, y: lift * part, z: 0 }, p, true);
      }
      ent.afloat = under > 0.05 && ent.density < 1; // (see Player._underfoot)
      const k = Math.max(0, 1 - 2.5 * under * dt), v = ent.body.linvel(), w = ent.body.angvel();
      ent.body.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      ent.body.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
    }
    if (douse) for (const ent of [...world.game.fire.burning]) if (!ent.removed && ent.type === 'fixed') { const c = ent.group.position; if (c.y < this.at(c.x, c.z, c.y)) world.game.fire.douse(ent, 2); }
  }
}

// ---- plates, and what they move --------------------------------------------------------------

export class Works {
  constructor(world) {
    this.world = world;
    this.plates = []; // { name, ent, x, y, z, needs, down }
    this.moving = []; // { ent, when, by: { x, y, z }, secs, k (0..1), from }
    this.named = new Map(); // name -> blocks that can be cut to set something off
  }

  plate(ent, it) { this.plates.push({ name: it.name, ent, x: it.x, y: it.y, z: it.z, needs: it.needs ?? PERSON, down: false }); }
  name(ent, name) { if (!name) return; if (!this.named.has(name)) this.named.set(name, []); this.named.get(name).push({ ent, pieces: ent.pieces }); }

  mover(ent, b) {
    ent.vel = { x: 0, y: 0, z: 0 };
    this.moving.push({ ent, when: b.when, by: { x: b.dx ?? 0, y: b.dy ?? 0, z: b.dz ?? 0 }, secs: Math.max(0.2, b.secs ?? 2), k: 0, from: { ...ent.body.translation() } });
  }

  /** What is bearing down on a plate, in tonnes. */
  _load(p) {
    let load = 0;
    for (const ent of this.world.entities.values()) {
      if (ent.type !== 'dynamic' || !ent.body) continue;
      const c = ent.body.worldCom();
      if (Math.abs(c.x - p.x) < 0.75 && Math.abs(c.z - p.z) < 0.75 && c.y > p.y - 0.1 && c.y < p.y + 2.2) load += ent.body.mass();
    }
    const f = this.world.game.player.position;
    if (Math.abs(f.x - p.x) < 0.8 && Math.abs(f.z - p.z) < 0.8 && Math.abs(f.y - 0.8 - p.y) < 0.5) load += PERSON;
    return load;
  }

  update(dt) {
    const { game } = this.world;
    for (const p of this.plates) {
      const down = this._load(p) >= p.needs - 1e-3;
      if (down !== p.down) {
        p.down = down;
        p.ent.body.setTranslation({ x: p.x, y: p.y + (down ? -0.06 : 0), z: p.z }, true);
        this.world._syncOne(p.ent);
        if (this.moving.some((m) => m.when === p.name)) game.say(down ? 'The plate sinks. Somewhere, something heavy begins to move.' : 'The plate comes back up, and whatever it moved goes back.', 5);
      }
    }
    for (const m of this.moving) {
      if (m.ent.removed) continue;
      const plate = this.plates.filter((p) => p.name === m.when), cut = this.named.get(m.when);
      if (cut?.some((c) => c.ent.removed || c.ent.pieces !== c.pieces)) m.for = true; // what is cut stays cut
      const on = m.for || plate.some((p) => p.down);
      const k = Math.max(0, Math.min(1, m.k + (on ? dt : -dt) / m.secs));
      const s = (k - m.k) / dt;
      m.ent.vel = { x: m.by.x * s, y: m.by.y * s, z: m.by.z * s };
      // (only while it is moving: the player can't walk up a slope that counts as a moving body)
      const type = this.world.R.RigidBodyType[k === m.k ? 'Fixed' : 'KinematicPositionBased'];
      if (m.ent.body.bodyType() !== type) m.ent.body.setBodyType(type, true);
      if (k === m.k) continue;
      m.k = k;
      m.ent.body.setNextKinematicTranslation({ x: m.from.x + m.by.x * k, y: m.from.y + m.by.y * k, z: m.from.z + m.by.z * k });
    }
  }
  /** After the physics has moved them, the picture has to follow. */
  sync() { for (const m of this.moving) if (!m.ent.removed) this.world._syncOne(m.ent); }
}

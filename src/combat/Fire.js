// Fire, and the oil that feeds it.
//
// Burning is a state an entity is in for a while: ent.burn = seconds left.
//  - an oil drop burns out in a few seconds, lighting whatever it touches
//  - a creature takes damage while it burns (twice as much while oiled)
//  - wood (flammable >= 1) is gone when it has burnt out
// Fire spreads by touch, a few times a second. Water puts it out.
import * as THREE from 'three';
import { GROUP, groups } from '../world/World.js';
import { COLOR } from '../config.js';
import { disturb } from './creatures.js';

const TICK = 0.25; // seconds between spreading checks
const OIL_BURN = 3.5; // how long a drop of oil burns
const BURN_DPS = 3;
const BOLT_SPEED = 24;
const BOLT_DROP = 3; // m/s^2: a bolt falls a little, like an arrow
export const BOLT_DAMAGE = 8;
const MAX_OIL = 400;
const MAX_OILED = 3; // coats of oil a thing can carry
/** Anything a flame can reach: the world and the drops lying in it, not the player. */
const TOUCHES = groups(0xffff, GROUP.WORLD | GROUP.WATER);
const BOLT_HITS = groups(GROUP.PROJECTILE, GROUP.WORLD | GROUP.WATER);
const IDENT = { x: 0, y: 0, z: 0, w: 1 };
const FLAMES = "^'^*\"";

const _p = new THREE.Vector3();

export class Fire {
  constructor(game) {
    this.game = game;
    this.burning = new Set();
    this.oil = []; // drops, oldest first
    this.t = 0;
    this._found = [];
  }

  // ---- oil -----------------------------------------------------------------------

  /** A drop of oil in the world. If it was thrown at a thing, the thing is now oiled. */
  drop(position, radius, onto = null) {
    const { game } = this;
    const ent = game.world.addBall({
      name: 'oil',
      radius,
      visualScale: 1.25,
      glyph: '~',
      color: COLOR.OIL,
      position,
      friction: 0.9,
      damping: 1.2,
      groups: groups(GROUP.WATER, GROUP.WORLD | GROUP.WATER),
    });
    ent.oily = true;
    this.oil.push(ent);
    while (this.oil.length > MAX_OIL) {
      const old = this.oil.shift();
      this.burning.delete(old);
      game.world.remove(old);
    }
    if (onto && onto.kind === 'convex' && !onto.backdrop) {
      onto.oil = Math.min(MAX_OILED, (onto.oil ?? 0) + 1);
      if (onto.burn > 0) onto.burn += 1.5; // oil on a fire
      game.combat.retint(onto);
      // it feels something wet land on it, and starts to look round for where it came from
      if (onto.creature) disturb(onto, game, 0.22, game.player.position);
    }
    return ent;
  }

  /** A container has been cut open: its oil runs out. */
  spill(p, n = 24, spread = 0.4) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * spread;
      this.drop({ x: p.x + Math.cos(a) * r, y: p.y + 0.1 + Math.random() * 0.4, z: p.z + Math.sin(a) * r }, 0.11);
    }
  }

  // ---- burning -------------------------------------------------------------------

  /** Set light to something, if it will take. Returns true if it is now burning. */
  ignite(ent) {
    if (!ent || ent.removed) return false;
    if (ent.burn > 0) return true;
    const { game } = this;
    if (ent.kind === 'ball') {
      if (!ent.oily) return false;
      ent.burn = OIL_BURN * (0.75 + Math.random() * 0.5);
      game.world.fill[ent.id] = 94; // ^
      game.world.color[ent.id] = COLOR.FIRE;
      this.burning.add(ent);
      return true;
    }
    if (ent.kind !== 'convex' || ent.backdrop) return false;
    const oil = ent.oil ?? 0;
    if (!(ent.flammable > 0) && !oil) return false;
    if (ent.creature) ent.burn = 2.5 * Math.min(2, ent.flammable / 0.5) + oil * 3;
    else if (ent.flammable > 0) ent.burn = (4 + 6 * Math.cbrt(game.world.volumeOf(ent))) / ent.flammable + oil * 2;
    else ent.burn = oil * 2.5; // only the oil on it burns
    this.burning.add(ent);
    game.combat.retint(ent);
    return true;
  }

  /** Throw water on it. */
  douse(ent, seconds = 1.5) {
    if (!(ent.burn > 0)) return;
    ent.burn -= seconds;
    const p = this._where(ent);
    this.game.fx.burst(p, "~'", COLOR.DIM, 3, 1, 0.7);
    if (ent.burn <= 0) this._out(ent, true);
  }

  /** A point on the entity, in the world (a random one of its pieces). */
  _where(ent) {
    if (ent.kind !== 'convex') {
      const t = ent.body.translation();
      return _p.set(t.x, t.y, t.z);
    }
    const piece = ent.pieces[(Math.random() * ent.pieces.length) | 0];
    return _p.copy(piece.hull.center).applyMatrix4(piece.mesh.matrixWorld);
  }

  _out(ent, doused = false) {
    const { game } = this;
    this.burning.delete(ent);
    ent.burn = 0;
    if (ent.removed) return;
    if (ent.kind === 'ball') {
      game.world.remove(ent);
      return;
    }
    ent.oil = 0;
    if (!doused && !ent.creature && ent.flammable >= 1) {
      // burnt through
      for (let i = 0; i < Math.min(14, ent.pieces.length * 3); i++) game.fx.burst(this._where(ent), '.,:', COLOR.SOFT, 2, 1.2, 0.9);
      ent.onBurnt?.(ent, game.world);
      game.world.remove(ent);
      return;
    }
    if (ent.creature?.dead) ent.name = `charred ${ent.creature.kind}`;
    game.combat.retint(ent);
  }

  update(dt) {
    const { game } = this;
    const { fx, combat } = game;
    for (const ent of this.burning) {
      if (ent.removed) { this.burning.delete(ent); continue; }
      ent.burn -= dt;
      // flames
      const rate = ent.kind === 'ball' ? 3 : 10 + Math.min(20, ent.pieces.length * 2);
      if (Math.random() < rate * dt && !ent._hiddenWith) {
        const p = this._where(ent);
        const j = ent.kind === 'ball' ? 0.15 : 0.3;
        p.x += (Math.random() - 0.5) * j; p.z += (Math.random() - 0.5) * j; p.y += Math.random() * j;
        fx.bit(p, FLAMES[(Math.random() * FLAMES.length) | 0], COLOR.FIRE, 0.3 + Math.random() * 0.3, { x: 0, y: 1 + Math.random() * 1.2, z: 0 });
      }
      if (ent.creature && !ent.creature.dead) combat.damage(ent, BURN_DPS * (ent.oil > 0 ? 2 : 1) * dt, 'fire');
      if (ent.burn <= 0) this._out(ent);
    }
    this.t -= dt;
    if (this.t > 0) return;
    this.t = TICK;
    for (const ent of [...this.burning]) if (!ent.removed) this._spread(ent);
    this._flames();
    this._scorchPlayer();
  }

  /** Everything within reach of a point, as entities (never the thing itself). */
  _near(p, radius, self) {
    const { world } = this.game;
    const out = this._found;
    out.length = 0;
    const ball = (this._ball ??= new world.R.Ball(1));
    ball.radius = radius;
    world.physics.intersectionsWithShape(p, IDENT, ball, (collider) => {
      const ent = world.entOf(collider);
      if (ent && ent !== self && !out.includes(ent)) out.push(ent);
      return true;
    }, undefined, TOUCHES);
    return out;
  }

  /** Fire meeting a thing: light it (maybe), or be put out by it. */
  _touch(source, ent, eager = 1) {
    if (ent.removed) return;
    if (ent.wet) {
      if (source && source.burn > 0) { this.game.world.remove(ent); this.douse(source); }
      return;
    }
    if (ent.burn > 0) return;
    let chance = 0;
    if (ent.oily || ent.oil > 0) chance = 0.9;
    else if (ent.flammable > 0) chance = 0.25 * Math.min(1.5, ent.flammable) * eager;
    if (chance && Math.random() < chance) this.ignite(ent);
  }

  _spread(ent) {
    if (ent.kind === 'ball') {
      const t = ent.body.translation();
      for (const other of [...this._near(t, ent.radius + 0.3, ent)]) this._touch(ent, other);
      return;
    }
    // a couple of its pieces, each time round
    const world = this.game.world;
    for (let k = 0; k < Math.min(3, ent.pieces.length) && ent.burn > 0 && !ent.removed; k++) {
      const piece = ent.pieces[(Math.random() * ent.pieces.length) | 0];
      const c = _p.copy(piece.hull.center).applyMatrix4(piece.mesh.matrixWorld);
      const touching = [...this._near(c, 0.45, ent)];
      world.physics.contactPairsWith(piece.collider, (other) => {
        const e = world.entOf(other);
        if (e && e !== ent && !touching.includes(e)) touching.push(e);
      });
      for (const other of touching) this._touch(ent, other);
    }
  }

  /** Open flames carried by things (candles, braziers): pieces named "flame". */
  _flames() {
    const { world, fx } = this.game;
    for (const ent of world.entities.values()) {
      if (!ent.lit || ent._hiddenWith) continue; // (nor while it is part of a far-off drawing)
      for (const piece of ent.pieces) {
        if (piece.hull.part !== 'flame') continue;
        const c = _p.copy(piece.hull.center).applyMatrix4(piece.mesh.matrixWorld);
        c.y += 0.12;
        fx.bit(c, Math.random() < 0.5 ? "'" : '*', COLOR.FIRE, TICK + 0.12, { x: 0, y: 0.3, z: 0 });
        for (const other of [...this._near(c, 0.4, ent)]) this._touch(null, other, 2.5);
      }
    }
  }

  _scorchPlayer() {
    const { game } = this;
    const pp = game.player.position;
    for (const ent of this.burning) {
      if (ent.removed) continue;
      const p = ent.kind === 'ball' ? ent.body.translation() : this._where(ent);
      if (Math.hypot(p.x - pp.x, p.z - pp.z) < 0.8 && Math.abs(p.y - pp.y) < 1.3) {
        game.combat.hurtPlayer(0.75, 'You are standing in fire!');
        return;
      }
    }
  }

  // ---- fire bolt -----------------------------------------------------------------

  /** A bolt of fire flying from a point. It is a thing in the world: it takes time to arrive, and can miss. */
  bolt(origin, dir) {
    const { game } = this;
    const R = game.world.R;
    const pos = new THREE.Vector3().copy(origin).addScaledVector(dir, 0.55);
    pos.y -= 0.1;
    const vel = new THREE.Vector3().copy(dir).multiplyScalar(BOLT_SPEED);
    let life = 2.5;
    game.world.addGhost({
      name: 'fire bolt',
      glyph: '^',
      size: 0.26,
      color: COLOR.FIRE,
      position: pos,
      update: (ent, dt, world) => {
        vel.y -= BOLT_DROP * dt;
        const step = vel.length() * dt;
        const d = _p.copy(vel).normalize();
        const hit = world.physics.castRay(new R.Ray(pos, d), step, true, undefined, BOLT_HITS);
        if (hit) {
          pos.addScaledVector(d, hit.timeOfImpact);
          this._strike(pos, world.entOf(hit.collider));
          world.dead.push(ent);
          return;
        }
        pos.addScaledVector(d, step);
        ent.group.position.copy(pos);
        if (Math.random() < 0.6) game.fx.bit(pos, Math.random() < 0.5 ? "'" : '.', COLOR.FIRE, 0.25);
        if ((life -= dt) <= 0) world.dead.push(ent);
      },
    });
  }

  _strike(p, target) {
    const { game } = this;
    game.fx.burst(p, "*'^", COLOR.FIRE, 10, 3, 0.45);
    game.combat.noise(p, 7, 0.6);
    if (target?.wet) {
      game.world.remove(target);
      game.fx.burst(p, '~', COLOR.DIM, 4, 1, 0.7);
      return;
    }
    if (target && target.kind === 'convex' && !target.backdrop) {
      game.combat.damage(target, BOLT_DAMAGE * (target.oil > 0 ? 2 : 1), 'fire');
      if (!this.ignite(target) && target.creature) this._touch(null, target);
    } else if (target) this.ignite(target);
    // the splash lights anything ready to burn
    for (const other of [...this._near(p, 0.6, target)]) this._touch(null, other, 2);
  }
}

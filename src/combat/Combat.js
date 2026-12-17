// The rules that keep un-writing the world from being free.
//
//  - Everything that can be cut or slid has a toughness: the magic it takes to
//    un-write one cubic metre of it. A spell costs toughness x the volume it
//    actually touches, so a thin slice is cheap and a whole thing is dear.
//  - The player has a pool of magic that refills over time. A spell that costs
//    more than is in the pool doesn't happen: everything in the pool is spent
//    and lands on the spell's targets as plain damage instead.
//  - Creatures have health and named body parts. Flesh that is cut away hurts
//    as much as it cost; a limb that is lost hurts more and changes what the
//    creature can do (see creatures.js).
import * as THREE from 'three';
import { measure } from '../world/carve.js';
import { cling, letGo } from './climb.js';
import { alert, disturb } from './creatures.js';
import { COLOR } from '../config.js';

export const MAX_MAGIC = 20;
export const MAGIC_REGEN = 1.5; // per second
export const MAX_HEALTH = 20;
/** A limb counts as lost once less than this much of it is still attached (a limb can set its own `keep`). */
const LIMB_KEEP = 0.6;
/** A wounded creature is easier to cut, down to this fraction of the full cost. */
const MIN_INTEGRITY = 0.25;
// Falling things: damage = mass (tonnes) x speed^2 x this, if they're moving fast enough to matter
const IMPACT = 3.3;
const IMPACT_SPEED = 3.5;
const IMPACT_MAX = 60;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const _box = new THREE.Box3();
const _v = new THREE.Vector3();

export class Combat {
  constructor(game) {
    this.game = game;
    this.magic = this.maxMagic = MAX_MAGIC;
    this.hp = this.maxHp = MAX_HEALTH;
    this.magicRegen = MAGIC_REGEN; // these three are set from the 2D page's stat cups when there is one (page/Wall.js)
    this.creatures = []; // living ones
    this.flash = 0; // seconds of "you've been hit" left to show
    this.deaths = 0;
    this.lastLunge = -10; // game time the last lunge began: enemies take turns
    this._numbers = new Map(); // ent -> { amount, t }: damage waiting to be shown as one number
  }

  // ---- what spells cost -------------------------------------------------------

  /** Take magic from the pool; false (and nothing taken) if there isn't enough. */
  spend(cost) {
    if (cost > this.magic + 1e-6) return false;
    this.magic = Math.max(0, this.magic - cost);
    return true;
  }

  /** Magic per cubic metre for one piece of an entity. */
  _tough(ent) {
    return (hull) => ent.toughness * (ent.partTough?.[hull.part] ?? 1);
  }

  integrity(ent) {
    const c = ent.creature;
    if (!c) return 1;
    return c.dead ? MIN_INTEGRITY : clamp(c.hp / c.maxHp, MIN_INTEGRITY, 1);
  }

  /** raw = the health held in that much of the thing; cost = what un-writing it takes right now. */
  _price(ent, raw) {
    return { raw, cost: Math.max(0, raw * this.integrity(ent) - (ent.scar ?? 0)) };
  }

  /** The part of an entity inside a region (planes as for carve()). */
  regionCost(ent, planes) {
    return this._price(ent, measure(ent, planes, this._tough(ent)));
  }

  wholeCost(ent) {
    const tough = this._tough(ent);
    let raw = 0;
    for (const piece of ent.pieces) raw += piece.hull.volume * tough(piece.hull);
    return this._price(ent, raw);
  }

  /** A spell that couldn't be paid for: the whole pool lands on its targets as damage. */
  backfire(bill, total) {
    const pool = this.magic;
    this.magic = 0;
    if (pool <= 0) return;
    for (const { ent, cost } of bill) {
      if (cost > 0 && !ent.removed) this.damage(ent, (pool * cost) / total, 'magic');
    }
  }

  // ---- damage -------------------------------------------------------------------

  /** kind: 'magic' | 'fire' | 'blow' */
  damage(ent, amount, kind = 'magic') {
    if (!(amount > 0) || ent.removed) return;
    ent.onHurt?.(amount, kind);
    const c = ent.creature;
    if (c && !c.dead) {
      c.hp -= amount;
      alert(ent, this.game);
      // shown as one number a moment later, so a cut and what it severed (or a second of burning) add up
      const n = this._numbers.get(ent) ?? { amount: 0, t: kind === 'fire' ? 1 : 0.25 };
      n.amount += amount;
      this._numbers.set(ent, n);
      if (c.hp <= 0) this.kill(ent);
    } else if (kind === 'magic' && ent.kind === 'convex') {
      // things don't bleed, but magic thrown at them wears the writing thin:
      // the next cut through it is that much cheaper
      ent.scar = (ent.scar ?? 0) + amount;
      this.game.fx.burst(this._top(ent, -0.3), '.:\'', COLOR.SOFT, 5, 1.5, 0.5);
    }
  }

  _top(ent, lift = 0.25) {
    const p = ent.body ? ent.body.worldCom() : ent.group.position;
    const h = ent.box ? (ent.box.max.y - ent.box.min.y) / 2 : 0.3;
    return { x: p.x, y: p.y + Math.min(h, 1.2) + lift, z: p.z };
  }

  kill(ent) {
    const c = ent.creature;
    if (!c || c.dead) return;
    c.dead = true;
    c.hp = 0;
    c.phase = null;
    this.creatures = this.creatures.filter((e) => e !== ent);
    if (ent.removed) return;
    ent.name = `dead ${c.kind}`;
    letGo(ent, this.game.world); // if it was on a wall, it isn't now
    if (c.leap) { c.leap = null; ent.body.setBodyType(this.game.world.R.RigidBodyType.Dynamic, true); }
    ent.update = null;
    this.game.world.stripIcons(ent);
    const body = ent.body;
    body.setLinearDamping(0.4);
    body.setAngularDamping(0.6);
    if (!ent.legs) {
      // a statue of a creature topples; one with working legs folds up where it stands (see legs.js)
      body.setEnabledRotations(true, true, true, true);
      const m = body.mass();
      body.applyTorqueImpulse({ x: (Math.random() - 0.5) * m * 1.5, y: 0, z: (Math.random() - 0.5) * m * 1.5 }, true);
    }
    this.retint(ent);
    const t = body.translation(), me = this.game.player.position;
    if (Math.hypot(t.x - me.x, t.y - me.y, t.z - me.z) < 35) this.game.say(`The ${c.kind} dies.`, 4); // (a long way off, it is no news)
  }

  /**
   * A spell has cut or slid apart an entity. `raw` is the health that was in
   * the part the spell touched; `chunks` what broke off.
   */
  afterCut(ent, raw, chunks) {
    ent.scar = 0;
    const c = ent.creature;
    if (c) {
      for (const chunk of chunks) chunk.name = c.def.chunkName(chunk);
      if (ent.removed) {
        // nothing left of it at all
        if (!c.dead) { c.dead = true; this.creatures = this.creatures.filter((e) => e !== ent); this.game.say(`The ${c.kind} is un-written.`, 4); }
      } else if (!c.dead) {
        this.damage(ent, raw, 'magic');
        if (!c.dead) this._checkLimbs(ent);
      }
    } else if (chunks.length) this.noise(chunks[0].body.worldCom(), 9, 0.7); // something coming down is heard
    ent.onCut?.(ent, chunks, this.game.world);
  }

  /**
   * A noise at a point: creatures within `radius` that don't know about you
   * yet grow warier (by up to `amount`), look that way, and may go and see.
   */
  noise(p, radius, amount) {
    for (const ent of this.creatures) {
      const t = ent.body.translation();
      const d = Math.hypot(t.x - p.x, t.z - p.z);
      if (d < radius) disturb(ent, this.game, amount * (1 - (d / radius) * 0.5), p, true);
    }
  }

  /** Awareness marks over creatures' heads: ? while one is working out that you are there, ! when it has. */
  overlay(screen) {
    const { view } = this.game;
    const { cols, rows } = view;
    for (const ent of this.creatures) {
      const c = ent.creature;
      let mark = 0, color = COLOR.SOFT;
      if (c.alertT > 0) { mark = 33; color = COLOR.DANGER; }
      else if (!c.awake && c.aware > 0.08) { mark = 63; color = c.aware > 0.6 ? COLOR.DANGER : c.aware > 0.3 ? COLOR.INK : COLOR.SOFT; }
      else if (c.asleep) { mark = Math.floor(this.game.time * 1.2 + ent.id) % 2 ? 122 : 90; } // z Z
      if (!mark || ent._hiddenWith) continue; // (not over a far-off island's drawing)
      const t = ent.body.translation();
      const at = view.project({ x: t.x, y: t.y + (c.def.top ?? c.def.eye + 0.45), z: t.z });
      if (!at) continue;
      const col = Math.round(at.c - 0.5), row = Math.floor(at.r);
      if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
      if (at.depth > view.cellFar[row * cols + col] * 1.02 + 0.5) continue;
      screen.chars[row * screen.cols + col] = mark;
      screen.fg[row * screen.cols + col] = color;
    }
  }

  /** How things stand between the player and whatever is about: 'unseen' | 'noticed' | 'hunted' (null if nothing lives here). */
  get exposure() {
    if (!this.creatures.length) return null;
    let most = 0;
    for (const ent of this.creatures) {
      if (ent.creature.awake) return 'hunted';
      most = Math.max(most, ent.creature.aware);
    }
    return most > 0.08 ? 'noticed' : 'unseen';
  }

  _checkLimbs(ent) {
    const c = ent.creature;
    const left = {};
    for (const piece of ent.pieces) left[piece.hull.part] = (left[piece.hull.part] ?? 0) + piece.hull.volume;
    let lost = false;
    for (const [part, limb] of Object.entries(c.limbs)) {
      if (limb.lost || (left[part] ?? 0) >= limb.volume * (limb.keep ?? LIMB_KEEP)) continue;
      limb.lost = lost = true;
      if (limb.vital) { this.game.say(c.def.vitalText(part), 5); this.kill(ent); return; }
      this.damage(ent, limb.bonus ?? 0, 'magic');
      if (c.dead) return;
    }
    if (lost) {
      const msg = c.def.adapt(c);
      if (msg) this.game.say(msg, 5);
    }
  }

  /** Set an entity's ink colour from what is happening to it. */
  retint(ent) {
    const c = ent.creature;
    let col = ent.color ?? COLOR.INK;
    if (ent.burn > 0) col = COLOR.FIRE;
    else if (c && !c.dead && (c.phase === 'windup' || c.phase === 'lunge')) col = COLOR.DANGER;
    else if (ent.oil > 0) col = COLOR.OIL;
    else if (c?.dead) col = COLOR.SOFT;
    this.game.world.tint(ent, col);
  }

  // ---- the player ---------------------------------------------------------------

  hurtPlayer(amount, msg) {
    if (this.hp <= 0) return;
    this.hp -= amount;
    this.flash = 0.25;
    if (msg) this.game.say(msg, 3);
    if (this.hp <= 0) this._die();
  }

  _die() {
    const { game } = this;
    this.deaths++;
    this.hp = this.maxHp;
    this.magic = this.maxMagic;
    this.flash = 0.8;
    game.spells.pending = [];
    game.setMode('walk');
    game.player.moveTo(game.start);
    // whatever was chasing you is back where it started, none the wiser (but no less hurt)
    for (const ent of this.creatures) {
      const c = ent.creature;
      c.awake = c.sees = false;
      c.aware = 0;
      c.goal = c.look = c.investigate = c.phase = null;
      c.yaw = c.homeYaw;
      ent.body.setTranslation(c.home, true);
      ent.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      c.leap = null;
      if (c.perch && !c.climb) cling(ent, game.world, c.perch.from, c.perch.dir);
      this.retint(ent);
    }
    game.say('You die. The page turns back, and you are standing where you began.', 8);
    game.onDeath?.();
  }

  // ---- every frame --------------------------------------------------------------

  update(dt) {
    const { game } = this;
    this.magic = Math.min(this.maxMagic, this.magic + this.magicRegen * dt);
    this.flash -= dt;
    for (const [ent, n] of this._numbers) {
      if ((n.t -= dt) > 0) continue;
      this._numbers.delete(ent);
      if (!ent.removed && n.amount >= 0.5) game.fx.word(this._top(ent), `-${Math.round(n.amount)}`, COLOR.DANGER);
    }
    this._impacts();
  }

  /** Loose things that are moving fast hurt what they land on. */
  _impacts() {
    const { game } = this;
    const pp = game.player.position;
    for (const ent of game.world.entities.values()) {
      if (ent.type !== 'dynamic' || ent.kind !== 'convex' || ent.creature || ent.soft) continue; // (soft: wet and floppy, and does no harm)
      const v = ent.body.linvel();
      const speed = Math.hypot(v.x, v.y, v.z);
      // Something carrying fire that comes down hard (a lamp off its chain) bursts:
      // what it was burning goes everywhere, alight.
      if (ent.lit && !ent.burst && ent._speed > 4 && speed < ent._speed * 0.5) {
        ent.burst = true;
        const at = ent.body.worldCom();
        const before = game.fire.oil.length;
        game.fire.spill({ x: at.x, y: at.y, z: at.z }, 16, 1.2);
        for (const drop of game.fire.oil.slice(before)) game.fire.ignite(drop);
        game.say(`The ${ent.name} bursts, and burning oil goes everywhere.`, 5);
      }
      ent._speed = speed;
      if (speed < IMPACT_SPEED) { ent._struck = null; continue; }
      const mass = ent.body.mass();
      const hit = Math.min(IMPACT_MAX, mass * speed * speed * IMPACT);
      if (hit < 1) continue;
      // where the thing is, as a box in the world (it may be long: a stalactite, a tower top)
      const box = _box.makeEmpty();
      for (const piece of ent.pieces) for (const q of piece.hull.points) box.expandByPoint(_v.copy(q).applyMatrix4(piece.mesh.matrixWorld));
      /** Does it overlap an upright cylinder: feet at (x, y, z), `r` wide, `h` tall? */
      const over = (x, y, z, r, h) => x > box.min.x - r && x < box.max.x + r && z > box.min.z - r && z < box.max.z + r && box.min.y < y + h + 0.2 && box.max.y > y;
      const struck = (ent._struck ??= new Set());
      for (const other of this.creatures) {
        if (struck.has(other)) continue;
        const t = other.body.translation(), b = other.box;
        const r = Math.max(0.3, Math.min(1.6, Math.max(b.max.x - b.min.x, b.max.z - b.min.z) * 0.3));
        if (!over(t.x, t.y, t.z, r, b.max.y)) continue;
        struck.add(other);
        this.damage(other, hit, 'blow');
      }
      if (!struck.has(this) && over(pp.x, pp.y - 0.83, pp.z, 0.3, 1.7)) {
        struck.add(this);
        this.hurtPlayer(Math.min(12, hit), `The falling ${ent.name} hits you!`);
      }
    }
  }
}

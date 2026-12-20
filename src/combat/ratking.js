// The rat king: a knot of rats whose tails have grown together, under old
// Grisk's house in the kobold town on the crag (level/koboldtown.js).
//
// The knot sits in the middle of its den and does not move. Its rats are its
// arms: each is a rat on the end of a long tail, the tail a chain of lengths
// (each a bone, see World._bone) laid along the floor and worked out every frame
// to reach from the knot to wherever the rat wants to be (FABRIK: drag the chain
// to the rat, then back to the knot, a few times over). Idle, they nose about
// round the knot; once it knows you are there, two or three at a time come for
// you, and bite.
//
// Cut a tail and the rat on the end is loose: it comes on at you by itself, as
// any rat does, and the king is the weaker for it. Cut the rat and it is dead.
// The knot has to be cut itself to kill it; once it is dead, what rats are left on
// it go limp.
import * as THREE from 'three';
import { ellipsoidPoints, prismPoints, boxPoints, offsetPoints as at } from '../world/shapes.js';
import { GROUP, groups } from '../world/World.js';
import { spawn, alert, RAT, ratModel } from './creatures.js';
import { COLOR } from '../config.js';

const ARMS = 7;
const SEGS = 10, STEP = 0.3; // a tail: how many lengths, and how long each
const RAT_S = 1.5; // (as creatures.js: the same rats)
const RUMP = 0.1 * RAT_S; // how high a rat's tail comes out of it
const TAIL_R = 0.045;
const FREED = 6; // damage to the knot when one of its rats comes off it
const AT_ONCE = 2; // rats that go for you at a time
const BITE_GAP = 0.9; // seconds at least between one of its bites and the next
const BITE = { damage: 1, reach: 0.6, rest: [1.6, 3.2], text: 'A rat on the end of the king lunges and bites you.' };
/** What a tentacle is to the player's feet: not there. (It is posed, not pushed; it is still there to bolts.) */
const PASSABLE = groups(GROUP.WORLD, GROUP.PROJECTILE | GROUP.WATER);

const UP = new THREE.Vector3(0, 1, 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _v = new THREE.Vector3();

/** The knot: rats' bodies balled up together round their tails, and on top, the one that thinks it is in charge. */
function knotModel() {
  const part = (name, pts) => Object.assign(pts, { part: name });
  const pieces = [part('knot', at(ellipsoidPoints(0.42, 0.3, 0.42), 0, 0.32, 0))];
  // bodies pressed into it all round, every way up
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + (i % 2) * 0.3, r = 0.34 + (i % 3) * 0.04, y = 0.22 + (i % 3) * 0.14;
    pieces.push(part('knot', at(ellipsoidPoints(0.13, 0.11, 0.2), Math.cos(a) * r, y, Math.sin(a) * r)));
  }
  // the king: a bigger head on top, ears, and a crown
  pieces.push(part('head', at(ellipsoidPoints(0.14, 0.13, 0.18), 0, 0.66, 0.12)));
  pieces.push(part('head', at(ellipsoidPoints(0.06, 0.06, 0.1), 0, 0.62, 0.3)));
  for (const sx of [-1, 1]) pieces.push(part('head', at(ellipsoidPoints(0.06, 0.07, 0.02), sx * 0.1, 0.8, 0.06)));
  pieces.push(part('crown', at(prismPoints(0.1, 0.11, 0.06, 10, 0), 0, 0.82, 0.08)));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    pieces.push(part('crown', at(prismPoints(0.025, 0, 0.09, 4, 0), Math.cos(a) * 0.085, 0.88, 0.08 + Math.sin(a) * 0.085)));
  }
  return pieces;
}

const KING = {
  kind: 'rat king',
  model: knotModel,
  icons: [['~~(@@@)~~'], ['~R~'], ['R']],
  hp: 60,
  toughness: 250, // (tangled, not solid: a cut goes through a lot of it for not much)
  partTough: { crown: 3 },
  core: ['knot'],
  flammable: 0.8,
  sight: 9, fov: 6.3, hearing: 2, eye: 0.7, top: 1.1,
  shouts: ['SKREEEEEE!', 'Squeak squeak SQUEAK!', 'Chitter chitter chitter!'],
  speed: 0, standoff: 0, lunge: 0,
  attack: { reach: 0, damage: 0, windup: 1, rest: 9, text: '' },
  limbs: { head: { bonus: 8 }, crown: { bonus: 2, keep: 0.4 } },
  vitalText: () => 'The rat king comes apart.',
  adapt(c) {
    const msg = [];
    if (c.limbs.crown.lost && !c.uncrowned) { c.uncrowned = true; msg.push('Its crown falls off. It looks less sure of itself.'); }
    if (c.limbs.head.lost && !c.headless) { c.headless = true; msg.push('The head on top comes off. Another, underneath it, takes charge.'); }
    return msg.join(' ');
  },
  chunkName(chunk) {
    const n = { crown: "the rat king's crown", head: "the rat king's head" };
    let best = 'knot', most = 0;
    for (const p of chunk.pieces) if (p.hull.volume > most) { most = p.hull.volume; best = p.hull.part; }
    return n[best] ?? 'a knot of rat';
  },
};

/** One arm: a rat, and its tail from the knot to it. In its rest pose the tail goes straight up from 0, and the rat stands on its end. */
function armModel() {
  const pieces = [];
  for (let i = 0; i < SEGS; i++) {
    const r = TAIL_R * (1 - (0.35 * i) / SEGS);
    pieces.push(Object.assign(prismPoints(r * 1.05, r, STEP + 0.04, 6, i * STEP - 0.02), { part: 'tail', bone: `b${i}` }));
  }
  for (const pts of ratModel(RAT_S, false)) {
    pieces.push(Object.assign(pts.map((p) => p.add(_v.set(0, SEGS * STEP - RUMP, 0))), { part: 'rat', bone: 'rat' }));
  }
  return pieces;
}

/**
 * Put the rat king in its den, the middle of the knot at (x, floor, z).
 * Returns { knot, dead(), rats(): the loose ones still alive }.
 */
export function ratKing(world, game, { x, z, floor, yaw = 0 }) {
  const knot = spawn(world, KING, x, z, yaw, floor);
  knot.body.setBodyType(world.R.RigidBodyType.Fixed, true);
  const c = knot.creature;
  const loose = [];
  let t = 0, woke = false, bitT = 0;

  const arms = [];
  for (let k = 0; k < ARMS; k++) {
    const a = yaw + Math.PI + ((k + 0.5) / ARMS - 0.5) * Math.PI * 1.7; // (all round but for a gap where the king's face is)
    const dir = { x: Math.sin(a), z: Math.cos(a) };
    const root = { x: x + dir.x * 0.38, y: floor + 0.25, z: z + dir.z * 0.38 };
    const ent = world.addConvex({
      name: 'a rat of the rat king', pieces: armModel(), position: [root.x, root.y, root.z],
      toughness: 300, partTough: { rat: 1.7 }, flammable: 0.8, fine: true, noShadow: true, // (not bendy: a tail curled over itself is still cut through where it is cut)
      icons: null, onCut: (e, chunks) => cut(arm, chunks),
    });
    const ground = floor - root.y; // the floor, in the arm's own space
    const arm = {
      k, ent, root, dir, a, ground, has: true, seed: Math.random() * 9, rest: 1 + Math.random() * 2, going: false,
      reach: SEGS * STEP * (0.55 + 0.1 * (k % 3)), sweep: Math.random() * 6,
      joints: Array.from({ length: SEGS + 1 }, (_, i) => new THREE.Vector3(dir.x * i * STEP * 0.95, Math.max(ground + TAIL_R, -i * 0.05), dir.z * i * STEP * 0.95)),
      tip: new THREE.Vector3(),
    };
    arm.tip.copy(arm.joints[SEGS]);
    arm.whole = ent.pieces.reduce((v, p) => v + (p.hull.part === 'rat' ? p.hull.volume : 0), 0);
    passable(ent);
    ent.animate = (e, dt) => pose(arm, dt);
    arms.push(arm);
  }

  function passable(ent) { if (!ent.removed) for (const p of ent.pieces) p.collider?.setCollisionGroups(PASSABLE); }

  /** Where this arm's rat wants to be, in its own space: nosing about, or at you. */
  function want(arm, dt, me) {
    const { root, ground } = arm;
    const lx = me.x - root.x, lz = me.z - root.z, far = Math.hypot(lx, lz);
    if (arm.going && !c.dead) {
      // going for you: as far as the tail will reach
      const k = Math.min(1, (SEGS * STEP - 0.1) / Math.max(far, 0.01));
      return _v.set(lx * k, ground + RUMP, lz * k);
    }
    // nosing about round the knot
    arm.sweep += dt * (0.5 + 0.2 * Math.sin(t * 0.3 + arm.seed));
    const a = arm.a + Math.sin(arm.sweep) * 0.5, r = arm.reach * (0.8 + 0.2 * Math.sin(t * 0.7 + arm.seed * 3));
    return _v.set(Math.sin(a) * r, ground + RUMP, Math.cos(a) * r);
  }

  /** Lay the tail from the knot to the rat, and put the rat on the end of it. */
  function pose(arm, dt) {
    if (arm.ent.removed) return;
    const { joints, ground } = arm;
    const n = SEGS, floorY = ground + TAIL_R, limp = c.dead;
    // the rat, towards where it wants to be (not straight there: it runs)
    if (!limp && arm.has) {
      const me = game.player.position;
      const goal = want(arm, dt, { x: me.x, z: me.z });
      const speed = arm.going ? (arm.lunge > 0 ? 7 : 3) : 1.4;
      _d.copy(goal).sub(arm.tip);
      const len = _d.length(), m = speed * dt;
      if (len > m) _d.multiplyScalar(m / len);
      arm.tip.add(_d);
    }
    // slither: each length pushed a little aside, a wave going down the tail
    if (!limp) {
      for (let i = 1; i < n; i++) {
        _d.subVectors(joints[i + 1], joints[i - 1]).setY(0).normalize();
        const w = Math.sin(t * (arm.going ? 9 : 4) - i * 0.9 + arm.seed) * (arm.going ? 0.9 : 0.4) * dt * (i / n);
        joints[i].x += -_d.z * w;
        joints[i].z += _d.x * w;
      }
    }
    // the tail: drag it to the rat, then back to the knot (a few times over), and keep it on the floor
    const tail = arm.has ? n : Math.max(1, arm.left ?? n);
    for (let pass = 0; pass < 3; pass++) {
      if (arm.has && !limp) joints[n].copy(arm.tip);
      if (arm.has && !limp) for (let i = n - 1; i >= 1; i--) {
        _d.subVectors(joints[i], joints[i + 1]).normalize();
        joints[i].copy(joints[i + 1]).addScaledVector(_d, STEP);
      }
      joints[0].set(0, 0, 0);
      for (let i = 0; i < n; i++) {
        const next = joints[i + 1];
        if (i + 1 < n || !arm.has || limp) next.y = Math.max(floorY, next.y - (i + 1 <= tail ? 1.5 : 3) * dt); // (it sags to the floor: all of it once the king is dead)
        _d.subVectors(next, joints[i]);
        if (_d.lengthSq() < 1e-8) _d.set(arm.dir.x, 0, arm.dir.z);
        joints[i + 1].copy(joints[i]).addScaledVector(_d.normalize(), STEP);
      }
    }
    if (arm.has && !limp) arm.tip.copy(joints[n]);
    // each length of tail onto its bone
    for (let i = 0; i < n; i++) {
      const bone = world._bone(arm.ent, `b${i}`);
      _d.subVectors(joints[i + 1], joints[i]).normalize();
      bone.group.quaternion.setFromUnitVectors(UP, _d);
      bone.group.position.copy(joints[i]).sub(_v.set(0, i * STEP, 0).applyQuaternion(bone.group.quaternion));
    }
    // and the rat on the end, facing on along it (or at you, as it bites)
    if (arm.has) {
      const bone = world._bone(arm.ent, 'rat');
      const me = game.player.position;
      _d.subVectors(joints[n], joints[n - 1]);
      let yaw = Math.atan2(_d.x, _d.z);
      if (arm.going && !limp) yaw = Math.atan2(me.x - arm.root.x - joints[n].x, me.z - arm.root.z - joints[n].z);
      bone.group.quaternion.setFromAxisAngle(UP, yaw);
      _v.set(0, n * STEP - RUMP, 0).applyQuaternion(bone.group.quaternion);
      bone.group.position.set(joints[n].x, ground, joints[n].z).sub(_v);
    }
    world.poseBones(arm.ent);
  }

  /** A spell has been through an arm. */
  function cut(arm, chunks) {
    if (!arm.ent.removed) passable(arm.ent); // (its pieces are new ones: they block you again until told not to)
    const ratGone = chunks.find((ch) => ch.pieces.some((p) => p.hull.part === 'rat'));
    const ratLeft = !arm.ent.removed && arm.ent.pieces.some((p) => p.hull.part === 'rat');
    // how much of the rat is still there: a cut through it kills it
    let ratVol = 0;
    if (ratLeft) for (const p of arm.ent.pieces) if (p.hull.part === 'rat') ratVol += p.hull.volume;
    for (const ch of chunks) {
      const isRat = ch.pieces.some((p) => p.hull.part === 'rat');
      ch.name = isRat ? 'a rat' : 'a length of rat tail';
      ch.life = 12;
    }
    if (arm.has && ratGone && !ratLeft) {
      // the tail is cut: the rat on the end of it is loose
      arm.has = false;
      arm.going = false;
      let vol = 0;
      for (const p of ratGone.pieces) if (p.hull.part === 'rat') vol += p.hull.volume;
      const whole = vol > arm.whole * 0.75;
      const p = ratGone.body.worldCom();
      if (whole && !c.dead) {
        world.remove(ratGone, true);
        const rat = spawn(world, RAT, p.x, p.z, Math.atan2(arm.dir.x, arm.dir.z), arm.root.y + arm.ground);
        alert(rat, game, false);
        loose.push(rat);
        game.say(knotLeft() ? 'The tail parts, and the rat on the end of it is loose. It does not run away. It comes for you.' : 'The last tail parts. The knot sits there, bald, and screams.', 5);
      } else {
        ratGone.name = 'a dead rat';
        game.say('The rat on the end of the tail is cut in two. The king screams.', 4);
      }
      if (!c.dead) game.combat.damage(knot, FREED, 'blow');
      arm.left = arm.ent.removed ? 0 : Math.floor(Math.max(...arm.ent.pieces.map((p) => Number(p.hull.bone.slice(1)) || 0)) + 1);
    } else if (arm.has && ratLeft && ratVol < arm.whole * 0.6) {
      // the rat on the end is cut through, still on its tail: it is dead, and what is left of the arm drags
      arm.has = false;
      arm.going = false;
      if (!c.dead) game.combat.damage(knot, FREED, 'blow');
      game.say('The rat on the end of the tail goes limp. The king screams.', 4);
    }
  }

  const knotLeft = () => arms.filter((a) => a.has && !a.ent.removed).length;

  // the king's own thinking: whether it knows you are there, and which of its rats go for you
  knot.update = (ent, dt) => {
    if (c.dead) return;
    t += dt;
    const me = game.player.position;
    const dist = Math.hypot(me.x - x, me.z - z), level = Math.abs(me.y - 0.9 - floor) < 1.5;
    if (!woke && level && (dist < 7 || c.awake)) { woke = true; alert(knot, game); }
    for (const arm of arms) {
      arm.lunge = (arm.lunge ?? 0) - dt;
      arm.rest -= dt;
      if (!arm.has || arm.ent.removed) { arm.going = false; continue; }
      const fx = me.x - arm.root.x, fz = me.z - arm.root.z, far = Math.hypot(fx, fz);
      // to you, if you are in reach and it is its turn
      if (!arm.going && woke && level && far < SEGS * STEP + 0.4 && arm.rest <= 0 && arms.filter((o) => o.going).length < AT_ONCE) arm.going = true;
      if (arm.going && (far > SEGS * STEP + 1.5 || !level)) { arm.going = false; arm.rest = 1; }
      if (!arm.going) continue;
      // close enough: it lunges, and bites
      const tx = arm.root.x + arm.tip.x, tz = arm.root.z + arm.tip.z, near = Math.hypot(me.x - tx, me.z - tz);
      if (near < 1.3 && arm.lunge < -0.6) arm.lunge = 0.3;
      if (near < BITE.reach && t - bitT > BITE_GAP) {
        bitT = t;
        game.combat.hurtPlayer(BITE.damage, BITE.text);
        arm.going = false;
        arm.rest = BITE.rest[0] + Math.random() * (BITE.rest[1] - BITE.rest[0]);
        arm.tip.multiplyScalar(0.55); // (and it is pulled back, as a dog on a chain)
      }
    }
  };

  return {
    knot,
    arms,
    dead: () => c.dead,
    /** The rats that came loose from it, and are still alive. */
    rats: () => loose.filter((r) => !r.creature.dead && !r.removed),
  };
}

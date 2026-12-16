// Walking legs.
//
// A creature made with World bones can have legs that really step: each foot
// stays planted on the floor while the body moves over it, and when it has
// been left too far behind it lifts and swings to where it ought to be. The
// knee is found from hip and foot (two-bone IK), and the two segments of the
// leg are posed to match. Legs take turns in two alternating sets, the way a
// spider's do.
//
// The legs are posed pieces, so they don't hold the body up physically (see
// World._bone). Instead the body is carried at standing height above the
// floor for as long as it has legs to stand on.
import * as THREE from 'three';
import { QUERY_SOLID } from '../world/World.js';
import { feel } from './climb.js';

// Distances below are for a creature of size 1 (about two metres across the legs); they scale with it.
const STEP = 0.24; // a planted foot this far from where it should be takes a step (metres)
const SETTLE = 0.07; // ...or this far, once the body has stopped
const LIFT = 0.2; // how high a stepping foot is carried
const UP = new THREE.Vector3(0, 1, 0);

const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _home = new THREE.Vector3();
const _foot = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _knee = new THREE.Vector3();
const _seg = new THREE.Vector3();
const _ray = { x: 0, y: 0, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
const _up = new THREE.Vector3();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Give an entity walking legs.
 * joints: [{ part, upper, lower, hip, knee, foot, set, front }] - `upper` and
 *   `lower` are bone names, hip / knee / foot are [x, y, z] in the body's rest
 *   pose, `set` (0 or 1) is which of the two alternating sets the leg steps
 *   with, `front` marks the legs it rears up with before it strikes.
 * size: how big the creature is next to the one the constants above were tuned on.
 */
export function addLegs(ent, world, joints, size = 1) {
  const legs = joints.map((j) => {
    const hip = new THREE.Vector3(...j.hip), knee = new THREE.Vector3(...j.knee), foot = new THREE.Vector3(...j.foot);
    return {
      part: j.part, set: j.set, front: !!j.front,
      upper: world._bone(ent, j.upper), lower: world._bone(ent, j.lower),
      hip, knee, foot,
      l1: hip.distanceTo(knee), l2: knee.distanceTo(foot),
      dirU: knee.clone().sub(hip).normalize(), dirL: foot.clone().sub(knee).normalize(),
      out: new THREE.Vector3(foot.x - hip.x, 0, foot.z - hip.z).normalize(),
      planted: new THREE.Vector3(), from: new THREE.Vector3(), t: -1, // t: -1 = planted, 0..1 = mid-step
      held: false, // posed by something other than walking (rearing, curled up dead)
      hold: new THREE.Vector3(), // where a step on a wall is going to come down
      at: new THREE.Vector3(), // where the foot is now, in the body's space
    };
  });
  ent.legs = { legs, size, supported: null, floor: null };
  // start with every foot where it belongs
  const t = ent.body.translation(), r = ent.body.rotation();
  _q.set(r.x, r.y, r.z, r.w);
  for (const leg of legs) {
    leg.planted.copy(leg.foot).applyQuaternion(_q).add(t);
    leg.at.copy(leg.foot);
  }
  /** Put every foot down where it belongs as the body now stands (it has been moved). */
  ent.legs.replant = () => { for (const leg of legs) { leg.t = -1; leg.planted.set(1e6, 0, 0); } };
  ent.animate = walk;
}

/** Where a foot goes on a wall: the rock nearest to its rest place, felt for from over the creature's back. */
function hold(world, leg, t, v, lead, s) {
  _home.copy(leg.foot).applyQuaternion(_q).add(t).addScaledVector(v, lead);
  const hit = feel(world, _seg.copy(_home).addScaledVector(_up, 0.6 * s), _dir.copy(_up).negate(), 1.3 * s);
  return hit ? _home.copy(hit.p) : _home;
}

function walk(ent, dt, world) {
  const rig = ent.legs;
  const c = ent.creature;
  const body = ent.body;
  const t = body.translation(), r = body.rotation();
  const climb = c.climb; // on a wall: "down" is into it (see climb.js)
  const v = climb ? climb.v : c.leap ? c.leap.v : body.linvel();
  _q.set(r.x, r.y, r.z, r.w);
  _qi.copy(_q).invert();
  _up.copy(climb ? climb.n : UP);
  const speed = climb ? v.length() : Math.hypot(v.x, v.z);
  const s = rig.size;

  // the floor under the body
  _ray.x = t.x; _ray.y = t.y + 0.7 * s; _ray.z = t.z;
  const hit = climb ? null : world.physics.castRay(
    new world.R.Ray(_ray, DOWN), 2.5 * s, true, undefined, QUERY_SOLID, undefined, body,
    (col) => !world.entOf(col)?.creature,
  );
  if (hit) rig.floor = _ray.y - hit.timeOfImpact;
  const floor = rig.floor ?? t.y;

  // carried at standing height while it has the legs for it; otherwise it is just a body, and falls
  let standing = 0;
  for (const leg of rig.legs) if (!c.limbs[leg.part].lost) standing++;
  const supported = !c.dead && !!hit && standing >= 2 && !c.leap;
  if (!climb && supported !== rig.supported) {
    rig.supported = supported;
    body.setGravityScale(supported ? 0 : 1, true);
  }
  if (supported) {
    const sag = standing >= 4 ? 0 : 0.14 * s; // on two or three legs it rides low
    body.setLinvel({ x: v.x, y: clamp((floor + 0.03 - sag - t.y) * 14, -4, 4), z: v.z }, true);
  }

  // long legs swing slower; any legs step quicker at a run
  const slow = 0.15 * Math.sqrt(s);
  const stepTime = clamp(slow - (speed / s) * 0.012, slow * 0.4, slow);
  const lead = stepTime + 0.04; // a step lands where the foot will be wanted by the time it lands
  const rearing = !c.dead && c.phase === 'windup';
  const busy = [0, 0]; // legs of each set in the air
  for (const leg of rig.legs) if (leg.t >= 0) busy[leg.set]++;

  for (const leg of rig.legs) {
    if (c.limbs[leg.part].lost) {
      // what is left of it just sticks out as it was made
      leg.upper.group.position.set(0, 0, 0); leg.upper.group.quaternion.identity();
      leg.lower.group.position.set(0, 0, 0); leg.lower.group.quaternion.identity();
      continue;
    }
    if (c.dead || (rearing && leg.front)) {
      // not walking: curled in under the body (dead), or raised to strike
      if (c.dead) _foot.set(leg.hip.x + leg.out.x * 0.2 * s, 0.3 * s, leg.hip.z + leg.out.z * 0.2 * s);
      else _foot.set(leg.hip.x + leg.out.x * 0.35 * s, 1.0 * s, leg.hip.z + 0.7 * s);
      leg.at.lerp(_foot, Math.min(1, dt * (c.dead ? 6 : 14)));
      leg.held = true;
    } else {
      // where this foot wants to be: its rest place under the body as the body now stands, a little ahead if moving
      if (climb) {
        // (feeling for a foothold is only needed when there is a step to take)
        if (leg.t >= 0) _home.copy(leg.hold);
        else _home.copy(leg.foot).applyQuaternion(_q).add(t).addScaledVector(v, lead);
      } else {
        _home.copy(leg.foot).applyQuaternion(_q);
        _home.set(t.x + _home.x + v.x * lead, floor, t.z + _home.z + v.z * lead);
      }
      if (leg.held) {
        // coming back from a held pose: step down from where the foot is
        leg.held = false;
        leg.from.copy(leg.at).applyQuaternion(_q).add(t);
        leg.t = 0;
        busy[leg.set]++;
      } else if (leg.t < 0) {
        let d = Math.hypot(leg.planted.x - _home.x, leg.planted.z - _home.z);
        if (climb) {
          _seg.subVectors(leg.planted, _home);
          d = _seg.addScaledVector(_up, -_seg.dot(_up)).length(); // how far behind it is along the wall
        }
        if (d > 1.5 * s) {
          leg.planted.copy(climb ? hold(world, leg, t, v, 0, s) : _home); // the body was moved from under it
        } else if (d > STEP * s * 2.2 || (d > (speed > 0.2 ? STEP : SETTLE) * s && !busy[1 - leg.set])) {
          // far enough behind, and the other set is on the ground (or it can't wait any longer)
          leg.from.copy(leg.planted);
          leg.t = 0;
          if (climb) leg.hold.copy(hold(world, leg, t, v, lead * 2, s));
          busy[leg.set]++;
        }
      }
      if (leg.t >= 0) {
        leg.t += dt / stepTime;
        const k = Math.min(1, leg.t), e = k * k * (3 - 2 * k);
        _foot.lerpVectors(leg.from, _home, e);
        _foot.addScaledVector(_up, Math.sin(Math.PI * k) * LIFT * s);
        if (leg.t >= 1) { leg.planted.copy(_home); leg.t = -1; busy[leg.set]--; }
      } else {
        _foot.copy(leg.planted);
      }
      leg.at.copy(_foot).sub(t).applyQuaternion(_qi); // into the body's space
    }
    pose(leg);
  }
  world.poseBones(ent);
}

/** Two-bone IK: bend the knee so the leg reaches from its hip to leg.at, and pose both segments. */
function pose(leg) {
  const { hip, l1, l2 } = leg;
  _dir.copy(leg.at).sub(hip);
  const reach = _dir.length() || 1e-6;
  _dir.multiplyScalar(1 / reach);
  const d = clamp(reach, Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.01); // as far as the leg can actually fold or stretch
  // the knee lies off the hip-foot line, on the upward side
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _pole.copy(UP).addScaledVector(_dir, -UP.dot(_dir));
  if (_pole.lengthSq() < 1e-4) _pole.copy(leg.out);
  _pole.normalize();
  _knee.copy(hip).addScaledVector(_dir, a).addScaledVector(_pole, h);

  // each bone carries its segment from the rest pose to here: a turn about the joint it hangs from
  const up = leg.upper.group, low = leg.lower.group;
  up.quaternion.setFromUnitVectors(leg.dirU, _seg.copy(_knee).sub(hip).normalize());
  up.position.copy(hip).sub(_seg.copy(hip).applyQuaternion(up.quaternion));
  _seg.copy(hip).addScaledVector(_dir, d).sub(_knee).normalize(); // knee to (reachable) foot
  low.quaternion.setFromUnitVectors(leg.dirL, _seg);
  low.position.copy(_knee).sub(_seg.copy(leg.knee).applyQuaternion(low.quaternion));
}

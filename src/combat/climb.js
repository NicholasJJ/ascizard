// Creatures that go about on walls and roofs.
//
// While one clings it isn't a physical body being pushed about: it is carried
// over the rock by rays. One feels for the surface under it, which it keeps its
// back square to, and one for what is ahead, so it leans into a corner and goes
// up the next wall, or from the wall on to the roof. The moment it has a reason
// to (it has seen you, it is hurt, it is on fire) it lets go, and from then on
// it is an ordinary creature that happens to be falling. legs.js walks its feet.
import * as THREE from 'three';
import { QUERY_SOLID } from '../world/World.js';

const PACE = 0.28; // of its running speed
const ROAM = 4; // metres it strays from where it was put
const FOOT = 1.3; // it doesn't come lower down a wall than this
const LET_GO = 0.45; // seconds to right itself as it falls
const LEAP = 4; // metres a second it springs away from the wall at

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();

/** Cast a ray at the level itself, not at what stands in it: { p, n, t } or null. */
export function feel(world, from, dir, far) {
  const hit = world.physics.castRayAndGetNormal(
    new world.R.Ray(from, dir), far, true, undefined, QUERY_SOLID, undefined, undefined,
    (col) => { const e = world.entOf(col); return e?.kind === 'mesh' || e?.name === 'floor'; },
  );
  if (!hit) return null;
  const t = hit.timeOfImpact, n = new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z);
  if (n.dot(dir) > 0) n.negate();
  return { p: new THREE.Vector3(from.x, from.y, from.z).addScaledVector(dir, t), n, t };
}

/**
 * Put a creature on the nearest surface in direction `dir` from where it is.
 * Returns false if there is nothing there to hold on to.
 */
export function cling(ent, world, from, dir) {
  const d = new THREE.Vector3(dir.x, dir.y, dir.z).normalize();
  const hit = feel(world, from, d, 12);
  if (!hit) return false;
  const c = ent.creature;
  c.perch = { from: { ...from }, dir: { x: d.x, y: d.y, z: d.z } };
  const fwd = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.3, Math.random() - 0.5);
  fwd.addScaledVector(hit.n, -fwd.dot(hit.n)).normalize();
  c.climb = { n: hit.n.clone(), fwd, home: hit.p.clone(), at: hit.p.clone(), v: new THREE.Vector3(), q: new THREE.Quaternion(), wait: Math.random() * 2, go: 0, bend: 0 };
  c.righting = 0;
  ent.body.setBodyType(world.R.RigidBodyType.KinematicPositionBased, true);
  place(ent, c.climb);
  ent.body.setTranslation(hit.p, true);
  ent.body.setRotation(c.climb.q, true);
  ent.legs?.replant?.();
  return true;
}

/** Its back along the surface's normal, its head the way it is going. */
function place(ent, k) {
  _a.copy(k.fwd).addScaledVector(k.n, -k.fwd.dot(k.n)).normalize();
  _b.crossVectors(k.n, _a);
  _m.makeBasis(_b, k.n, _a);
  k.q.setFromRotationMatrix(_m);
}

/** Drop off whatever it is on: a leap towards you if it has seen you, otherwise just away from the rock. */
export function letGo(ent, world) {
  const c = ent.creature, k = c.climb;
  if (!k) return;
  c.climb = null;
  c.righting = LET_GO;
  c.from = k.q.clone();
  c.yaw = Math.atan2(k.fwd.x, k.fwd.z);
  // afterwards its place is on the ground below, not up there
  const floor = feel(world, { x: k.at.x + k.n.x * 0.5, y: k.at.y + k.n.y * 0.5, z: k.at.z + k.n.z * 0.5 }, { x: 0, y: -1, z: 0 }, 20);
  if (floor) c.home = { x: floor.p.x, y: floor.p.y + 0.03, z: floor.p.z };
  if (ent.legs) ent.legs.supported = null;
  if (c.dead) { ent.body.setBodyType(world.R.RigidBodyType.Dynamic, true); return; } // just a body now
  const pl = world.game.player?.position;
  _a.set(k.n.x, 0, k.n.z);
  if (pl && c.awake) _a.add(_b.set(pl.x - k.at.x, 0, pl.z - k.at.z).normalize());
  if (_a.lengthSq() > 1e-3) _a.normalize();
  // in the air until it lands. It is still being carried, not simulated: rough rock would catch it and hold it up
  c.leap = { at: k.at.clone().addScaledVector(k.n, 0.35 * (c.def.scale ?? 1)), v: new THREE.Vector3(_a.x * LEAP, k.n.y > 0 ? 1.5 : 0, _a.z * LEAP), t: 0 };
}

/** Carry it through the air. Returns true once it is down. */
export function fall(ent, dt, world) {
  const c = ent.creature, l = c.leap;
  l.t += dt;
  l.v.y -= 9.8 * dt;
  _a.copy(l.v).multiplyScalar(dt);
  const step = _a.length();
  _b.copy(_a).normalize();
  _c.copy(l.at).addScaledVector(UP, 0.2);
  const hit = feel(world, _c, _b, step + 0.35);
  if (hit && hit.n.y < 0.75) {
    // off the rock and on down
    l.v.addScaledVector(hit.n, Math.max(0, -l.v.dot(hit.n)) * 1.1);
    _a.copy(l.v).multiplyScalar(dt);
  }
  const floor = feel(world, _c, { x: 0, y: -1, z: 0 }, 0.25 + Math.max(0, -_a.y));
  if ((floor && floor.n.y >= 0.75) || l.t > 4) {
    // (and if it has somehow got itself caught, it turns up at the foot of the wall)
    ent.body.setTranslation(floor ? { x: l.at.x, y: floor.p.y + 0.03, z: l.at.z } : c.home, true);
    ent.body.setBodyType(world.R.RigidBodyType.Dynamic, true);
    ent.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    c.leap = null;
    return true;
  }
  l.at.add(_a);
  ent.body.setNextKinematicTranslation(l.at);
  ent.body.setNextKinematicRotation(righted(c, c.yaw, dt, _q));
  return false;
}

/** Which way up it is while it falls: from how it clung to on its feet. */
export function righted(c, yaw, dt, out) {
  c.righting = Math.max(0, c.righting - dt);
  out.setFromAxisAngle(UP, yaw);
  return out.slerp(c.from, c.righting / LET_GO);
}

/** Wander over the rock: a scuttle, a stop, another scuttle. Stock still while something is bothering it. */
export function crawl(ent, dt, world) {
  const c = ent.creature, k = c.climb;
  const s = c.def.scale ?? 1;
  k.v.set(0, 0, 0);
  if (c.aware > 0.15) { k.wait = 1.2; return; }
  if (k.wait > 0) {
    k.wait -= dt;
    if (k.wait <= 0) { k.go = 0.7 + Math.random() * 2.2; k.bend = (Math.random() - 0.5) * 1.8; }
    return;
  }
  if ((k.go -= dt) <= 0) { k.wait = 0.6 + Math.random() * 3; return; }

  // which way: a wandering line, pulled back towards home if it has strayed, and up if it is getting low
  k.fwd.applyAxisAngle(k.n, k.bend * dt);
  _a.copy(k.home).sub(k.at);
  if (_a.length() > ROAM) k.fwd.addScaledVector(_a.normalize(), dt * 4);
  if (k.at.y < FOOT * s && k.n.y < 0.8) k.fwd.addScaledVector(UP, dt * 6);
  k.fwd.addScaledVector(k.n, -k.fwd.dot(k.n)).normalize();

  const speed = c.speed * PACE;
  const lift = 0.45 * s;
  _b.copy(k.at).addScaledVector(k.n, lift);
  const ahead = feel(world, _b, k.fwd, 0.9 * s);
  _c.copy(_b).addScaledVector(k.fwd, speed * dt);
  _a.copy(k.n).negate();
  const under = feel(world, _c, _a, lift + 0.8 * s);
  if (!under) { k.fwd.negate(); k.go = Math.min(k.go, 0.5); place(ent, k); return; } // an edge: think again
  // lean towards the surface under it, and into whatever it is about to walk up
  _a.copy(under.n);
  if (ahead) _a.addScaledVector(ahead.n, 2.5 * (1 - ahead.t / (0.9 * s)));
  if (_a.lengthSq() > 1e-4) k.n.lerp(_a.normalize(), Math.min(1, dt * 5)).normalize();
  k.v.copy(k.at);
  k.at.lerp(under.p, Math.min(1, dt * 12));
  k.at.addScaledVector(k.fwd, speed * dt * 0.5);
  k.v.subVectors(k.at, k.v).multiplyScalar(1 / dt);
  place(ent, k);
  ent.body.setNextKinematicTranslation(k.at);
  ent.body.setNextKinematicRotation(k.q);
}

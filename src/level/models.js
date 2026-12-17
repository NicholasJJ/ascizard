// Models built from convex pieces: people, animals, a cart, clouds, birds.
// Each function returns an array of point clouds (one convex piece each), in
// the model's own space: feet on y = 0, facing +z.
//
// They are deliberately more detailed than their icons, so the switch from
// model to icon can be judged. Small parts need `fine: true` on the entity.
import * as THREE from 'three';
import {
  boxPoints, prismPoints, pyramidPoints, ellipsoidPoints, rotatePoints, offsetPoints as at, scalePoints,
} from '../world/shapes.js';

/** A villager: legs or a skirt, torso, arms in one of a few poses, head, sometimes a hat. */
export function human(rng) {
  const pieces = [];
  if (rng() < 0.45) pieces.push(prismPoints(0.34, 0.2, 0.9, 8, 0)); // skirt
  else pieces.push(boxPoints(0.17, 0.88, 0.2, -0.11, 0.44, 0), boxPoints(0.17, 0.88, 0.2, 0.11, 0.44, 0));
  pieces.push(boxPoints(0.44, 0.62, 0.24, 0, 1.17, 0)); // torso
  // an arm hangs from the shoulder; a negative swing brings it forward and up
  const arm = (side, swing) => at(rotatePoints(boxPoints(0.11, 0.6, 0.13, 0, -0.3, 0), 'x', swing), side * 0.27, 1.46, 0);
  const pose = rng();
  pieces.push(arm(-1, pose < 0.3 ? -1.2 : 0.1), arm(1, pose > 0.7 ? -2.6 : -0.1));
  pieces.push(at(ellipsoidPoints(0.12, 0.14, 0.13), 0, 1.6, 0)); // head
  const hat = rng();
  if (hat < 0.3) pieces.push(prismPoints(0.19, 0, 0.26, 8, 1.69)); // pointed cap
  else if (hat < 0.55) pieces.push(prismPoints(0.27, 0.27, 0.04, 10, 1.7), prismPoints(0.13, 0.11, 0.13, 8, 1.72)); // brimmed hat
  const s = 0.92 + rng() * 0.16;
  return pieces.map((p) => scalePoints(p, s));
}

export function hen() {
  return [
    at(ellipsoidPoints(0.11, 0.11, 0.17), 0, 0.27, 0), // body
    pyramidPoints(0.1, 0.12, 0.2, 0.27, 0, -0.17), // tail, cocked up
    boxPoints(0.07, 0.17, 0.07, 0, 0.4, 0.13), // neck
    at(ellipsoidPoints(0.055, 0.055, 0.065), 0, 0.5, 0.15), // head
    boxPoints(0.03, 0.03, 0.07, 0, 0.49, 0.235), // beak
    boxPoints(0.02, 0.05, 0.08, 0, 0.565, 0.14), // comb
    boxPoints(0.03, 0.17, 0.03, -0.05, 0.085, 0),
    boxPoints(0.03, 0.17, 0.03, 0.05, 0.085, 0),
    boxPoints(0.06, 0.016, 0.1, -0.05, 0.008, 0.02), // feet
    boxPoints(0.06, 0.016, 0.1, 0.05, 0.008, 0.02),
  ];
}

/**
 * A four-legged animal. len / w / h are the body's size, leg the leg length,
 * headUp how far the head is carried above the body's centre line.
 */
function quadruped({ len, w, h, leg, legW, headR, headUp, snout = 0, ears, tail }) {
  const cy = leg + h / 2;
  const pieces = [at(ellipsoidPoints(w / 2, h / 2, len / 2), 0, cy, 0)];
  const legH = leg + h * 0.25;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) pieces.push(boxPoints(legW, legH, legW, sx * (w / 2 - legW * 0.7), legH / 2, sz * (len / 2 - legW * 1.7)));
  }
  const hy = cy + headUp, hz = len / 2 + headR * 0.5;
  pieces.push(at(ellipsoidPoints(headR * 0.9, headR * 0.9, headR), 0, hy, hz));
  if (snout) pieces.push(boxPoints(headR * 0.9, headR * 0.8, snout, 0, hy - headR * 0.25, hz + headR * 0.7 + snout / 2));
  for (const sx of [-1, 1]) {
    if (ears === 'up') pieces.push(pyramidPoints(headR * 0.7, headR * 0.45, headR * 0.9, hy + headR * 0.6, sx * headR * 0.5, hz));
    else pieces.push(boxPoints(headR * 0.3, headR * 1.1, headR * 0.7, sx * headR * 0.95, hy - headR * 0.1, hz - headR * 0.1));
  }
  if (tail) {
    const t = rotatePoints(boxPoints(legW * 0.8, legW * 0.8, tail.len, 0, 0, -tail.len / 2), 'x', tail.up);
    pieces.push(at(t, 0, cy + h * 0.25, -len / 2 + legW));
  }
  return pieces;
}

export const cat = () => quadruped({ len: 0.46, w: 0.18, h: 0.2, leg: 0.13, legW: 0.04, headR: 0.08, headUp: 0.09, ears: 'up', tail: { len: 0.3, up: 0.9 } });
export const dog = () => quadruped({ len: 0.8, w: 0.28, h: 0.3, leg: 0.3, legW: 0.07, headR: 0.12, headUp: 0.16, snout: 0.14, ears: 'flop', tail: { len: 0.3, up: 0.5 } });
export const sheep = () => quadruped({ len: 0.95, w: 0.52, h: 0.52, leg: 0.28, legW: 0.08, headR: 0.13, headUp: 0.12, snout: 0.1, ears: 'flop', tail: { len: 0.12, up: -0.4 } });

/** A two-wheeled hand cart, shafts resting on the ground behind it (-z). */
export function cart() {
  const wheel = (x) => at(rotatePoints(prismPoints(0.5, 0.5, 0.1, 12, -0.05), 'z', Math.PI / 2), x, 0.5, 0.3);
  const shaft = (x) => at(rotatePoints(boxPoints(0.07, 0.07, 1.7, 0, 0, -0.85), 'x', -0.3), x, 0.72, -1.05);
  return [
    boxPoints(1.3, 0.1, 2.2, 0, 0.75, 0), // bed
    boxPoints(0.06, 0.4, 2.2, -0.62, 1.0, 0),
    boxPoints(0.06, 0.4, 2.2, 0.62, 1.0, 0),
    boxPoints(1.3, 0.4, 0.06, 0, 1.0, -1.07),
    boxPoints(1.3, 0.4, 0.06, 0, 1.0, 1.07),
    boxPoints(1.5, 0.08, 0.08, 0, 0.5, 0.3), // axle
    boxPoints(0.1, 0.26, 0.1, -0.5, 0.6, 0.3),
    boxPoints(0.1, 0.26, 0.1, 0.5, 0.6, 0.3),
    wheel(-0.72),
    wheel(0.72),
    shaft(-0.4),
    shaft(0.4),
  ];
}

export function barrel() {
  return [prismPoints(0.3, 0.37, 0.48, 12, 0), prismPoints(0.37, 0.3, 0.48, 12, 0.48)];
}

/** A soaring bird about 1.6 m across, wings raised a little. Origin at its body. */
export function bird() {
  const wing = (side) => at(rotatePoints(boxPoints(0.75, 0.03, 0.28, side * 0.375, 0, 0), 'z', side * 0.3), side * 0.08, 0.02, 0.02);
  return [
    ellipsoidPoints(0.1, 0.09, 0.3),
    wing(-1),
    wing(1),
    boxPoints(0.16, 0.02, 0.2, 0, 0, -0.36), // tail
    at(ellipsoidPoints(0.06, 0.06, 0.07), 0, 0.04, 0.3), // head
  ];
}

/** A cumulus cloud: a row of overlapping puffs, biggest in the middle. Origin at its base. */
export function cloud(rng) {
  const n = 4 + Math.floor(rng() * 3);
  const pieces = [];
  for (let i = 0; i < n; i++) {
    const middle = 1 - Math.abs(i - (n - 1) / 2) / n;
    const rx = 13 + rng() * 9, ry = (5 + rng() * 4) * (0.6 + middle), rz = 10 + rng() * 7;
    pieces.push(at(ellipsoidPoints(rx, ry, rz, 2), (i - (n - 1) / 2) * 17 + rng() * 6, ry * 0.6, (rng() - 0.5) * 10));
  }
  return pieces;
}

/** A tapering limb from a to b ([x, y, z]), r0 at a and r1 at b, with `sides` sides. */
function limb(a, b, r0, r1 = r0, sides = 6) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  return prismPoints(r0, r1, len, sides, 0).map((p) => p.applyQuaternion(q).add(A));
}

/** A flat convex plate through three or more points, `thick` through. */
function plate(points, thick = 0.08) {
  const out = [];
  for (const p of points) out.push(new THREE.Vector3(p[0], p[1] - thick / 2, p[2]), new THREE.Vector3(p[0], p[1] + thick / 2, p[2]));
  return out;
}

/** Points along a chain of joints, `n` from end to end (for a neck or a tail). */
function along(joints, n) {
  const pts = joints.map((j) => new THREE.Vector3(...j));
  const curve = new THREE.CatmullRomCurve3(pts);
  return Array.from({ length: n + 1 }, (_, i) => curve.getPoint(i / n).toArray());
}

/**
 * A dragon, about 14 m across the wings (times `scale`). Origin at its body,
 * facing +z. A long neck curving up to a horned head with its jaw a little
 * open; a ridge of spines from the brow to the tip of the tail; legs tucked up
 * under it; and bat's wings: an arm out to a wrist, four fingers fanning from
 * it, and the skin between them scalloped along the trailing edge. Each wing
 * is posed on a bone of its own (wingL, wingR) so it can beat: see flap().
 */
export function dragon(scale = 1) {
  const pieces = [];
  const add = (pts, bone) => { if (bone) pts.bone = bone; pieces.push(pts); return pts; };
  // the body: a deep chest, and the haunches behind it
  add(at(ellipsoidPoints(1.05, 0.95, 2.3, 1), 0, 0, 0.5));
  add(at(ellipsoidPoints(0.85, 0.8, 1.4, 1), 0, -0.1, -1.4));
  // the neck, in five lengths, curving up and forward
  const neck = along([[0, 0.3, 2.2], [0, 0.9, 3.3], [0, 1.6, 4.2], [0, 2.0, 5.1], [0, 2.1, 5.9]], 5);
  for (let i = 0; i < 5; i++) add(limb(neck[i], neck[i + 1], 0.62 - i * 0.07, 0.55 - i * 0.07, 8));
  // the head: a skull, a long snout, a lower jaw hanging a little open, two horns swept back, a brow over each eye
  const [hx, hy, hz] = neck[5];
  add(at(ellipsoidPoints(0.42, 0.36, 0.55, 1), hx, hy + 0.1, hz + 0.3));
  add(limb([hx, hy + 0.05, hz + 0.5], [hx, hy - 0.1, hz + 1.6], 0.3, 0.17, 6));
  add(limb([hx, hy - 0.2, hz + 0.4], [hx, hy - 0.55, hz + 1.4], 0.2, 0.1, 5)); // jaw
  for (const s of [-1, 1]) {
    add(limb([hx + s * 0.22, hy + 0.35, hz + 0.2], [hx + s * 0.5, hy + 0.75, hz - 0.7], 0.11, 0.02, 5)); // horn
    add(limb([hx + s * 0.22, hy + 0.3, hz + 0.6], [hx + s * 0.3, hy + 0.36, hz + 0.95], 0.08, 0.03, 4)); // brow
  }
  // the tail, in eight lengths: down from the haunches, waving a little, thinning to a spade at the tip
  const tail = along([[0, -0.1, -2.5], [0.3, -0.5, -4.2], [-0.4, -0.7, -6.0], [0.3, -0.6, -7.7], [0.5, -0.4, -9.3]], 8);
  for (let i = 0; i < 8; i++) add(limb(tail[i], tail[i + 1], 0.55 - i * 0.06, 0.5 - i * 0.06, 6));
  const [tx, ty, tz] = tail[8];
  add(plate([[tx, ty, tz + 0.3], [tx - 0.55, ty, tz - 0.3], [tx, ty, tz - 1.1], [tx + 0.55, ty, tz - 0.3]], 0.1)); // the spade
  // spines along the top, from the back of the head to the tail, smaller as they go
  const ridge = [...neck.slice(1).reverse().map((p, i) => [p, 0.62 - (4 - i) * 0.07]), [[0, 0.95, 1.2], 1.0], [[0, 0.95, 0.0], 1.0], [[0, 0.8, -1.2], 0.85], ...tail.slice(1, 7).map((p, i) => [p, 0.5 - i * 0.06])];
  ridge.forEach(([p, r], i) => add(limb([p[0], p[1] + r * 0.8, p[2]], [p[0], p[1] + r * 0.8 + 0.55 - i * 0.02, p[2] - 0.35], 0.16, 0.02, 4)));
  // legs, tucked up: the hind ones folded back under the haunches, the fore ones under the chest
  for (const s of [-1, 1]) {
    add(at(ellipsoidPoints(0.45, 0.6, 0.75, 1), s * 0.65, -0.45, -1.4)); // thigh
    add(limb([s * 0.7, -0.9, -1.0], [s * 0.6, -1.0, -2.3], 0.22, 0.14)); // shin, folded back
    add(limb([s * 0.6, -1.0, -2.3], [s * 0.55, -0.8, -2.9], 0.16, 0.06, 4)); // foot
    add(limb([s * 0.55, -0.6, 1.6], [s * 0.6, -1.1, 1.9], 0.18, 0.13)); // fore leg
    add(limb([s * 0.6, -1.1, 1.9], [s * 0.55, -1.0, 2.5], 0.12, 0.04, 4));
  }
  // the wings
  for (const s of [-1, 1]) {
    const bone = s < 0 ? 'wingL' : 'wingR';
    const sh = [s * 0.75, 0.55, 1.1], el = [s * 2.7, 1.05, 0.55], wr = [s * 4.9, 0.9, 1.35];
    const tips = [[s * 7.2, 0.45, 0.1], [s * 6.5, 0.3, -1.5], [s * 5.0, 0.2, -2.6], [s * 3.3, 0.2, -2.5]];
    const root = [s * 0.8, 0.3, -1.1]; // where the skin meets the body, behind
    add(limb(sh, el, 0.24, 0.17), bone);
    add(limb(el, wr, 0.17, 0.12), bone);
    add(limb(wr, [s * 5.0, 1.15, 1.85], 0.1, 0.02, 4), bone); // the thumb's claw
    for (const t of tips) add(limb(wr, t, 0.09, 0.03, 4), bone);
    // the skin: between each pair of fingers, bowed in to a scallop halfway along the trailing edge
    const edge = [...tips, root];
    for (let i = 0; i < edge.length - 1; i++) {
      const a = edge[i], b = edge[i + 1];
      const mid = [(a[0] + b[0]) / 2 * 0.86 + wr[0] * 0.14, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2 * 0.86 + wr[2] * 0.14];
      add(plate([wr, a, mid]), bone);
      add(plate([wr, mid, b]), bone);
    }
    add(plate([sh, el, wr, root]), bone); // the inner skin, from the arm back to the body
  }
  if (scale !== 1) for (const pts of pieces) for (const p of pts) p.multiplyScalar(scale);
  return pieces;
}

/**
 * Make a dragon's wings beat: slow, deep strokes, harder while it climbs, and
 * held half back while it dives. The wings turn about each shoulder. `scale`:
 * as the model was made.
 */
export function flap(ent, scale = 1) {
  const L = ent.bones?.get('wingL'), R = ent.bones?.get('wingR');
  if (!L || !R) return;
  let t = Math.random() * 6;
  const axis = new THREE.Vector3(0, 0, 1), q = new THREE.Quaternion(), pivot = new THREE.Vector3();
  const pose = (bone, s, a) => {
    q.setFromAxisAngle(axis, s * a);
    pivot.set(s * 0.75 * scale, 0.55 * scale, 1.1 * scale);
    bone.group.quaternion.copy(q);
    bone.group.position.copy(pivot).sub(pivot.clone().applyQuaternion(q));
  };
  let lastY = null, climb = 0;
  ent.animate = (ent, dt, world) => {
    // (how fast it is climbing or diving, from how its height changes: whatever flies it need not say)
    const y = ent.body.translation().y;
    if (lastY !== null && dt > 0) climb += (Math.max(-1, Math.min(1, (y - lastY) / dt / (8 * scale))) - climb) * Math.min(1, dt * 3);
    lastY = y;
    t += dt * (1.9 + 0.9 * Math.max(0, climb));
    const a = 0.12 + Math.sin(t) * (0.42 + 0.2 * Math.max(0, climb)) * (climb < -0.4 ? 0.35 : 1); // (diving: wings half back, barely beating)
    pose(L, 1, a);
    pose(R, -1, a);
    world.poseBones(ent);
  };
}

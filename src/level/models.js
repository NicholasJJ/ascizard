// Models built from convex pieces: people, animals, a cart, clouds, birds.
// Each function returns an array of point clouds (one convex piece each), in
// the model's own space: feet on y = 0, facing +z.
//
// They are deliberately more detailed than their icons, so the switch from
// model to icon can be judged. Small parts need `fine: true` on the entity.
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

/** A dragon, about 14 m across the wings. Origin at its body, facing +z. */
export function dragon() {
  const wing = (side) => at(rotatePoints(boxPoints(6.5, 0.12, 3.2, side * 3.25, 0, 0), 'z', side * 0.22), side * 0.6, 0.3, 0.4);
  return [
    ellipsoidPoints(1.0, 0.9, 3.2), // body
    wing(-1),
    wing(1),
    at(rotatePoints(boxPoints(0.6, 0.6, 2.6, 0, 0, 1.3), 'x', -0.35), 0, 0.3, 2.6), // neck, raised
    at(ellipsoidPoints(0.5, 0.45, 0.9), 0, 1.4, 5.2), // head
    at(rotatePoints(boxPoints(0.5, 0.4, 5, 0, 0, -2.5), 'x', 0.12), 0, 0, -2.8), // tail
  ];
}

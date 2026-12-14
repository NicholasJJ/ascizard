// Point clouds for convex pieces (all in an entity's local space).
import * as THREE from 'three';

export function boxPoints(w, h, d, ox = 0, oy = 0, oz = 0) {
  const pts = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    pts.push(new THREE.Vector3(ox + (sx * w) / 2, oy + (sy * h) / 2, oz + (sz * d) / 2));
  }
  return pts;
}

/** Cylinder / cone / frustum standing on y = baseY. rTop = 0 gives a cone. */
export function prismPoints(rBottom, rTop, height, segments = 16, baseY = 0) {
  const pts = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * rBottom, baseY, Math.sin(a) * rBottom));
    if (rTop > 1e-3) pts.push(new THREE.Vector3(Math.cos(a) * rTop, baseY + height, Math.sin(a) * rTop));
  }
  if (rTop <= 1e-3) pts.push(new THREE.Vector3(0, baseY + height, 0));
  return pts;
}

export function icoPoints(radius, detail = 1) {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const pos = g.getAttribute('position');
  const seen = new Set();
  const pts = [];
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pts.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
  }
  g.dispose();
  return pts;
}

/** A lumpy boulder sitting on y = 0. */
export function rockPoints(rng, rx, ry, rz, n = 12) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const u = rng() * 2 - 1;
    const a = rng() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const k = 0.75 + rng() * 0.25;
    pts.push(new THREE.Vector3(Math.cos(a) * s * rx * k, Math.max(0, u * ry * k + ry * 0.6), Math.sin(a) * s * rz * k));
  }
  // flat base so it sits on the ground
  pts.push(new THREE.Vector3(-rx * 0.6, 0, -rz * 0.6), new THREE.Vector3(rx * 0.6, 0, -rz * 0.6));
  pts.push(new THREE.Vector3(-rx * 0.6, 0, rz * 0.6), new THREE.Vector3(rx * 0.6, 0, rz * 0.6));
  return pts;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A gabled roof: a triangular prism sitting on y = baseY with its ridge along z. */
export function gablePoints(w, d, h, baseY = 0, overhang = 0.3) {
  const hw = w / 2 + overhang, hd = d / 2 + overhang;
  return [
    new THREE.Vector3(-hw, baseY, -hd), new THREE.Vector3(hw, baseY, -hd),
    new THREE.Vector3(-hw, baseY, hd), new THREE.Vector3(hw, baseY, hd),
    new THREE.Vector3(0, baseY + h, -hd), new THREE.Vector3(0, baseY + h, hd),
  ];
}

/** A four-sided pyramid sitting on y = baseY. */
export function pyramidPoints(w, d, h, baseY = 0, ox = 0, oz = 0) {
  return [
    new THREE.Vector3(ox - w / 2, baseY, oz - d / 2), new THREE.Vector3(ox + w / 2, baseY, oz - d / 2),
    new THREE.Vector3(ox - w / 2, baseY, oz + d / 2), new THREE.Vector3(ox + w / 2, baseY, oz + d / 2),
    new THREE.Vector3(ox, baseY + h, oz),
  ];
}

/** Move a point cloud. */
export function offsetPoints(points, x, y, z) {
  for (const p of points) p.set(p.x + x, p.y + y, p.z + z);
  return points;
}

// ---- smooth value noise, for terrain ----------------------------------------

function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ 0x5bf03635;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function noise2(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** Fractal noise in 0..1. */
export function fbm(x, z, octaves = 4) {
  let sum = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x, z);
    norm += amp;
    amp *= 0.5;
    x *= 2;
    z *= 2;
  }
  return sum / norm;
}

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** An ellipsoid (an icosphere stretched along the axes). */
export function ellipsoidPoints(rx, ry, rz, detail = 1) {
  const pts = icoPoints(1, detail);
  for (const p of pts) p.set(p.x * rx, p.y * ry, p.z * rz);
  return pts;
}

/** Rotate a point cloud about one of the axes through the origin. */
export function rotatePoints(points, axis, angle) {
  const a = new THREE.Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
  for (const p of points) p.applyAxisAngle(a, angle);
  return points;
}

/** Scale a point cloud about the origin. */
export function scalePoints(points, k) {
  for (const p of points) p.multiplyScalar(k);
  return points;
}

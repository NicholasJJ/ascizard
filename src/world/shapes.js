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

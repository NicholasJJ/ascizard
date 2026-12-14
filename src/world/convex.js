// Convex hull helpers. Every solid thing in the world is a set of convex pieces,
// which is what makes "delete this bit of the screen" cheap: carving a convex
// piece with planes always leaves convex pieces behind.
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';

const EPS = 1e-4;
const MIN_VOLUME = 2e-4;
const MIN_THICKNESS = 0.012;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e = new THREE.Vector3();
const _f = new THREE.Vector3();

/**
 * Build a hull from a point cloud.
 * Returns { points, geometry, planes, volume, minY, center } or null if the
 * result is degenerate (too small / too thin to be worth keeping).
 */
export function buildHull(input, fine = false) {
  if (!input || input.length < 4) return null;
  let geometry;
  try {
    geometry = new ConvexGeometry(input);
  } catch {
    return null;
  }
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count < 12) {
    geometry.dispose();
    return null;
  }

  // unique hull vertices, and the edges between them
  const seen = new Map();
  const points = [];
  const center = new THREE.Vector3();
  const index = new Int32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${Math.round(x * 2e3)},${Math.round(y * 2e3)},${Math.round(z * 2e3)}`;
    let k = seen.get(key);
    if (k === undefined) {
      k = points.length;
      seen.set(key, k);
      const p = new THREE.Vector3(x, y, z);
      points.push(p);
      center.add(p);
    }
    index[i] = k;
  }
  center.multiplyScalar(1 / points.length);
  // One pass over the triangles for: volume, unique face planes, and the hull's
  // real edges. Normals are recomputed from the triangle itself and degenerate
  // triangles are skipped, because the hull builder emits slivers with junk
  // normals when fed collinear points. Diagonals across a flat face (both
  // neighbouring triangles share a normal) are not edges.
  let volume = 0;
  const planeSeen = new Set();
  const planes = [];
  const edgeMap = new Map();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    _a.fromBufferAttribute(pos, i);
    _b.fromBufferAttribute(pos, i + 1);
    _c.fromBufferAttribute(pos, i + 2);
    n.subVectors(_b, _a).cross(_d.subVectors(_c, _a));
    const area2 = n.length();
    volume += _d.copy(_a).sub(center).dot(_e.copy(_b).sub(center).cross(_f.copy(_c).sub(center))) / 6;
    if (area2 < 1e-7) continue;
    n.multiplyScalar(1 / area2);
    const d = -n.dot(_a);
    const key = `${Math.round(n.x * 500)},${Math.round(n.y * 500)},${Math.round(n.z * 500)},${Math.round(d * 500)}`;
    if (!planeSeen.has(key)) {
      planeSeen.add(key);
      planes.push(new THREE.Plane(n.clone(), d));
    }
    for (let e = 0; e < 3; e++) {
      const p = index[i + e], q = index[i + ((e + 1) % 3)];
      if (p === q) continue;
      const ek = p < q ? p * 65536 + q : q * 65536 + p;
      const rec = edgeMap.get(ek);
      if (!rec) edgeMap.set(ek, { p, q, n: n.clone(), real: false, count: 1 });
      else { rec.count++; if (rec.n.dot(n) < 0.9995) rec.real = true; }
    }
  }
  const edges = [];
  for (const rec of edgeMap.values()) if (rec.real || rec.count === 1) edges.push(rec.p, rec.q);
  volume = Math.abs(volume);

  // thickness = the smallest extent of the hull measured along any face normal
  let thickness = Infinity;
  let minY = Infinity;
  for (const pl of planes) {
    let depth = 0;
    for (const p of points) depth = Math.max(depth, -pl.distanceToPoint(p));
    thickness = Math.min(thickness, depth);
  }
  for (const p of points) minY = Math.min(minY, p.y);

  // `fine` is for authored models with small parts (a hen's legs); pieces made by
  // cutting use the normal limits, so slivers still vanish
  if (volume < (fine ? 2e-6 : MIN_VOLUME) || thickness < (fine ? 0.004 : MIN_THICKNESS) || points.length < 4) {
    geometry.dispose();
    return null;
  }
  return { points, edges, geometry, planes, volume, minY, center };
}

/**
 * Split a hull by a plane. `neg` is the part where plane.distanceToPoint < 0,
 * `pos` the part where it is > 0. Either can be null (nothing there, or a
 * sliver too thin to keep). When the plane misses the hull the original hull
 * object is returned untouched on the appropriate side.
 */
export function splitHull(hull, plane) {
  const pts = hull.points;
  const d = new Array(pts.length);
  let anyNeg = false, anyPos = false;
  for (let i = 0; i < pts.length; i++) {
    d[i] = plane.distanceToPoint(pts[i]);
    if (d[i] < -EPS) anyNeg = true;
    else if (d[i] > EPS) anyPos = true;
  }
  if (!anyNeg) return { neg: null, pos: hull };
  if (!anyPos) return { neg: hull, pos: null };

  const neg = [], pos = [];
  for (let i = 0; i < pts.length; i++) {
    if (d[i] < -EPS) neg.push(pts[i]);
    else if (d[i] > EPS) pos.push(pts[i]);
    else { neg.push(pts[i]); pos.push(pts[i]); }
  }
  // the cross-section's corners are where hull edges cross the plane
  const edges = hull.edges;
  for (let e = 0; e < edges.length; e += 2) {
    const i = edges[e], j = edges[e + 1];
    if (!((d[i] < -EPS && d[j] > EPS) || (d[i] > EPS && d[j] < -EPS))) continue;
    const x = new THREE.Vector3().lerpVectors(pts[i], pts[j], d[i] / (d[i] - d[j]));
    neg.push(x);
    pos.push(x);
  }
  return { neg: buildHull(neg), pos: buildHull(pos) };
}

/**
 * Conservative "are these two hulls touching?" test: they are apart if some
 * face plane of one has every point of the other strictly beyond it.
 * (Edge-edge separating axes are skipped; pieces produced by planar cuts never
 * need them.)
 */
export function touching(a, b, eps = 2e-3) {
  return !separatedBy(a, b, eps) && !separatedBy(b, a, eps);
}

function separatedBy(a, b, eps) {
  for (const pl of a.planes) {
    let all = true;
    for (const p of b.points) {
      if (pl.distanceToPoint(p) <= eps) { all = false; break; }
    }
    if (all) return true;
  }
  return false;
}

/** Group hulls into connected components. Returns an array of arrays. */
export function components(hulls) {
  const parent = hulls.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < hulls.length; i++) {
    for (let j = i + 1; j < hulls.length; j++) {
      if (find(i) !== find(j) && touching(hulls[i], hulls[j])) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  hulls.forEach((h, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(h);
  });
  return [...groups.values()];
}

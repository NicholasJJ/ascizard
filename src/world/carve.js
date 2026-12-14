// Editing a region of space inside an entity.
//
// The region is the intersection of the "negative" sides of a few planes (for
// a text selection: side planes of the selection's view frustum). The part of a
// convex piece outside that region decomposes into convex pieces by peeling off
// one plane at a time, so both operations here only ever produce convex pieces:
//   carve       - remove the region (erase)
//   slideRegion - move the region's contents sideways (indent)
import * as THREE from 'three';
import { buildHull, splitHull } from './convex.js';

const _inv = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();

/**
 * The region's planes in the space a piece's hull lives in. That is the
 * entity's own space, except for posed pieces (see World._bone), which are
 * wherever their bone has put them; so the answer is worked out per bone.
 * Returns piece => Plane[].
 */
function planesFor(worldPlanes) {
  const cache = new Map();
  return (piece) => {
    const key = piece.mesh.parent;
    let planes = cache.get(key);
    if (!planes) {
      _inv.copy(piece.mesh.matrixWorld).invert();
      planes = worldPlanes.map((p) => p.clone().applyMatrix4(_inv));
      cache.set(key, planes);
    }
    return planes;
  };
}

/** A fragment is still part of whatever the piece was part of (an arm, a candle), and moves with the same bone. */
function inherit(fragment, hull) {
  fragment.part = hull.part;
  fragment.bone = hull.bone;
  return fragment;
}

/**
 * Split one hull into the part inside the region and the pieces peeled off
 * around it. Returns null if the region misses the hull.
 */
function peel(hull, planes) {
  let inside = hull;
  const peeled = [];
  for (const plane of planes) {
    const prev = inside;
    const { neg, pos } = splitHull(inside, plane);
    if (pos) peeled.push(inherit(pos, hull));
    if (neg) inherit(neg, hull);
    inside = neg;
    // an intermediate hull that got split again is no longer needed
    if (prev !== hull && prev !== neg && prev !== pos) prev.geometry.dispose();
    if (!inside) break;
  }
  if (!inside) {
    for (const h of peeled) if (h !== hull) h.geometry.dispose();
    return null;
  }
  return { inside, peeled };
}

/** Volume of the part of a hull inside the region, without keeping any of the pieces. */
function insideVolume(hull, planes) {
  let inside = hull;
  for (const plane of planes) {
    const { neg, pos } = splitHull(inside, plane);
    if (pos && pos !== inside) pos.geometry.dispose();
    if (inside !== hull && inside !== neg) inside.geometry.dispose();
    inside = neg;
    if (!inside) return 0;
  }
  const v = inside.volume;
  if (inside !== hull) inside.geometry.dispose();
  return v;
}

/**
 * How much of an entity lies inside the region: the sum over its pieces of
 * (volume inside) x weight(hull). Changes nothing.
 */
export function measure(ent, worldPlanes, weight = () => 1) {
  const planes = planesFor(worldPlanes);
  let sum = 0;
  for (const piece of ent.pieces) {
    const w = weight(piece.hull);
    if (w > 0) sum += insideVolume(piece.hull, planes(piece)) * w;
  }
  return sum;
}

/**
 * Remove the region from an entity.
 * @param worldPlanes THREE.Plane[]; the region is where every signed distance is negative.
 * @returns { changed, chunks } chunks = new dynamic entities that broke off
 */
export function carve(world, ent, worldPlanes) {
  const planes = planesFor(worldPlanes);
  const out = [];
  let changed = false;
  for (const piece of ent.pieces) {
    const cut = peel(piece.hull, planes(piece));
    if (!cut) { out.push(piece.hull); continue; }
    changed = true;
    if (cut.inside !== piece.hull) cut.inside.geometry.dispose();
    out.push(...cut.peeled);
  }
  if (!changed) return { changed: false, chunks: [] };
  return { changed: true, chunks: world.recut(ent, out) };
}

/**
 * Cut the region's contents loose from the rest of the entity and move them.
 * The slab stays part of the entity for as long as it still touches the rest.
 * @param deltaFor (worldCentre: Vector3) => Vector3 world-space displacement
 */
export function slideRegion(world, ent, worldPlanes, deltaFor) {
  const planes = planesFor(worldPlanes);
  const out = [];
  const slabs = []; // { hull, mesh }
  for (const piece of ent.pieces) {
    const cut = peel(piece.hull, planes(piece));
    if (!cut) { out.push(piece.hull); continue; }
    out.push(...cut.peeled);
    slabs.push({ hull: cut.inside, mesh: piece.mesh });
  }
  if (!slabs.length) return { changed: false, chunks: [] };

  // one displacement for the whole slab, taken at its middle
  const centre = new THREE.Vector3();
  for (const s of slabs) centre.add(_v.copy(s.hull.center).applyMatrix4(s.mesh.matrixWorld));
  centre.multiplyScalar(1 / slabs.length);
  const worldDelta = deltaFor(centre).clone();

  const keep = new Set(ent.pieces.map((p) => p.hull));
  for (const { hull, mesh } of slabs) {
    // into the space this piece's hull lives in
    const delta = worldDelta.clone().applyQuaternion(mesh.getWorldQuaternion(_q).invert());
    const moved = buildHull(hull.points.map((p) => p.clone().add(delta)));
    if (moved) out.push(inherit(moved, hull));
    // a slab that was a whole original piece is disposed by recut; ours we drop here
    if (!keep.has(hull)) hull.geometry.dispose();
  }
  return { changed: true, chunks: world.recut(ent, out) };
}

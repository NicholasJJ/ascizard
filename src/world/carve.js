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

function localPlanes(ent, worldPlanes) {
  _inv.copy(ent.group.matrixWorld).invert();
  return worldPlanes.map((p) => p.clone().applyMatrix4(_inv));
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
    if (pos) peeled.push(pos);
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

/**
 * Remove the region from an entity.
 * @param worldPlanes THREE.Plane[]; the region is where every signed distance is negative.
 * @returns { changed, chunks } chunks = new dynamic entities that broke off
 */
export function carve(world, ent, worldPlanes) {
  const planes = localPlanes(ent, worldPlanes);
  const out = [];
  let changed = false;
  for (const piece of ent.pieces) {
    const cut = peel(piece.hull, planes);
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
  const planes = localPlanes(ent, worldPlanes);
  const out = [];
  const slabs = [];
  for (const piece of ent.pieces) {
    const cut = peel(piece.hull, planes);
    if (!cut) { out.push(piece.hull); continue; }
    out.push(...cut.peeled);
    slabs.push(cut.inside);
  }
  if (!slabs.length) return { changed: false, chunks: [] };

  const centre = new THREE.Vector3();
  for (const s of slabs) centre.add(s.center);
  centre.multiplyScalar(1 / slabs.length).applyMatrix4(ent.group.matrixWorld);
  const delta = deltaFor(centre).clone().applyQuaternion(ent.group.quaternion.clone().invert());

  const keep = new Set(ent.pieces.map((p) => p.hull));
  for (const s of slabs) {
    const moved = buildHull(s.points.map((p) => p.clone().add(delta)));
    if (moved) out.push(moved);
    // a slab that was a whole original piece is disposed by recut; ours we drop here
    if (!keep.has(s)) s.geometry.dispose();
  }
  return { changed: true, chunks: world.recut(ent, out) };
}

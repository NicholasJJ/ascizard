// Removing a region of space from an entity.
//
// The removed region is the intersection of the "negative" sides of a few
// planes (for a text selection: the four side planes of the selection's view
// frustum). The complement of that region inside a convex piece decomposes
// into convex pieces by peeling off one plane at a time.
import * as THREE from 'three';
import { splitHull } from './convex.js';

const _inv = new THREE.Matrix4();

/**
 * @param worldPlanes THREE.Plane[] in world space; the removed region is where
 *                    every plane's signed distance is negative.
 * @returns { changed, chunks } chunks = new dynamic entities that broke off
 */
export function carve(world, ent, worldPlanes) {
  _inv.copy(ent.group.matrixWorld).invert();
  const planes = worldPlanes.map((p) => p.clone().applyMatrix4(_inv));

  const out = [];
  let changed = false;
  for (const piece of ent.pieces) {
    let inside = piece.hull;
    const peeled = [];
    for (const plane of planes) {
      const prev = inside;
      const { neg, pos } = splitHull(inside, plane);
      if (pos) peeled.push(pos);
      inside = neg;
      // an intermediate hull that got split again is no longer needed
      if (prev !== piece.hull && prev !== neg && prev !== pos) prev.geometry.dispose();
      if (!inside) break;
    }
    if (!inside) {
      // the region misses this piece: keep it exactly as it was
      for (const h of peeled) if (h !== piece.hull) h.geometry.dispose();
      out.push(piece.hull);
      continue;
    }
    changed = true;
    if (inside !== piece.hull) inside.geometry.dispose();
    out.push(...peeled);
  }
  if (!changed) return { changed: false, chunks: [] };
  return { changed: true, chunks: world.recut(ent, out) };
}

// Models made in Blender (see art/README.md): the shells of a level - rock and
// masonry, too intricate to write out by hand - and the things that stand in it.
//
// File format, all in world space (metres, y up):
//   shells: [{ name, role: 'cave' | 'stone' | 'ribs' | 'bricks', position, normal, index }]
//           arrays packed as base64: position 16-bit in steps of 1/`grid` m, normal 8-bit, index 32-bit
//   props:  [{ kind, at: [x, y, z], pieces: [[x, y, z, x, y, z, ...], ...], ...anything else the modeller noted }]
//           each piece a convex point cloud, relative to `at`
import * as THREE from 'three';

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;

export async function loadArt(url) {
  const data = await (await fetch(url)).json();
  const shells = data.shells.map((s) => {
    const p = new Int16Array(bytes(s.position)), n = new Int8Array(bytes(s.normal));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(p, (v) => v / data.grid), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from(n, (v) => v / 127), 3));
    geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(bytes(s.index)), 1));
    return { name: s.name, role: s.role, geometry };
  });
  const props = data.props.map((p) => ({
    ...p,
    pieces: p.pieces.map((flat) => {
      const pts = [];
      for (let i = 0; i < flat.length; i += 3) pts.push(new THREE.Vector3(flat[i], flat[i + 1], flat[i + 2]));
      return pts;
    }),
  }));
  return { shells, props };
}

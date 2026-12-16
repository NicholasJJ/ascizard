// The picture of a level in the level editor: the rock and everything in it as
// a three.js scene, seen through one or several cameras at once.
//
// The rock is drawn only where it faces a space, and only from the front, so
// from outside you look through the near walls and the roof into the rooms,
// like a doll's house. It can also be sliced level at any height, to look down
// into one storey at a time.
import * as THREE from 'three';
import { dig, surfaces, surfaceGeometry, rockEdges, piecesOf, middle, isDug, rockAt, cellAt, MATERIALS, SIZE } from '../level/blocks.js';
import { buildHull } from '../world/convex.js';
import { INK, BLUE } from './Sketch.js';

const FAR = 600;
const FLOORS = { stone: '#efecdf', cave: '#e8dcc0', wood: '#ecd5ad', sky: '#e3ead2' };
const WALLS = { stone: ['#d3cfc0', '#c5c1b1'], cave: ['#cfc2a4', '#c2b494'], wood: ['#d6bb8c', '#c9ad7d'], sky: ['#c3bfae', '#b5b1a0'] };
const SOLID = new THREE.Color('#8d887a'), HIGH = new THREE.Color('#8fb4d6'), DEEP = new THREE.Color('#8a8474');
const THING = { goblin: '#8aa36a', 'giant spider': '#77706a', spiderling: '#77706a', npc: '#c79a6a', 'player start': '#2a6fb0', prize: '#d9a21a', 'weight plate': '#9aa7b3', brazier: '#d9641a', candelabra: '#d9641a', 'oil barrel': '#8a6fb5' };

/** The views: where each looks from. `x` and `y` are the world directions that are right and up on the screen. */
export const VIEWS = {
  solid: { label: '3D' },
  plan: { label: 'plan', from: [0, 1, 0], x: [1, 0, 0], y: [0, 0, -1], flat: ['x', 'z'] },
  south: { label: 'from the south', from: [0, 0, 1], x: [1, 0, 0], y: [0, 1, 0], flat: ['x', 'y'] },
  east: { label: 'from the east', from: [1, 0, 0], x: [0, 0, -1], y: [0, 1, 0], flat: ['z', 'y'] },
};

// A line along an edge of the rock: there only while one of the two faces that meet at it can be seen.
const EDGE_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec3 n1; attribute vec3 n2;
  varying float vSeen;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec3 eye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : cameraPosition - world.xyz;
    vSeen = max(dot(n1, eye), dot(n2, eye)) > 0.0 ? 1.0 : 0.0;
    vec4 mvPosition = viewMatrix * world;
    #include <clipping_planes_vertex>
    gl_Position = projectionMatrix * mvPosition;
    gl_Position.z -= (isOrthographic ? 0.0002 : 0.0012) * gl_Position.w; // a hair nearer, so that the faces it lies on don't hide it
  }
`;
const EDGE_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  varying float vSeen;
  void main() {
    #include <clipping_planes_fragment>
    if (vSeen < 0.5) discard;
    gl_FragColor = vec4(0.11, 0.105, 0.095, 1.0);
  }
`;

const _m = new THREE.Matrix4(), _v = new THREE.Vector3();

export class Stage {
  constructor(canvas) {
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.gl.localClippingEnabled = true;
    this.gl.setScissorTest(true);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#d8d2c2');
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9b2a0, 2.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.1);
    sun.position.set(-0.5, 1, 0.8);
    this.scene.add(sun);
    this.cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4); // everything above this is left out
    const clippingPlanes = [this.cut];
    this.mats = {
      rock: new THREE.MeshBasicMaterial({ vertexColors: true, clippingPlanes, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 4 }),
      edge: new THREE.ShaderMaterial({ vertexShader: EDGE_VERT, fragmentShader: EDGE_FRAG, clipping: true, clippingPlanes }),
      cap: new THREE.MeshBasicMaterial({ color: SOLID, side: THREE.DoubleSide }),
      line: new THREE.LineBasicMaterial({ color: INK, clippingPlanes }),
      thin: new THREE.LineBasicMaterial({ color: '#6b675c', clippingPlanes }),
      walk: new THREE.PointsMaterial({ color: '#2a8a4a', size: 4, sizeAttenuation: false, clippingPlanes }),
    };
    this.clippingPlanes = clippingPlanes;
    this.rockGroup = new THREE.Group(); // the rock
    this.stuff = new THREE.Group(); // blocks that aren't rock, and things
    this.marks = new THREE.Group(); // the grid, and where you can walk
    this.scene.add(this.rockGroup, this.stuff, this.marks);
    this.caster = new THREE.Raycaster();
    this._fills = new Map();
    this.caps = [];
  }

  _fill(color, opacity = 1) {
    const key = `${color},${opacity}`;
    if (!this._fills.has(key)) this._fills.set(key, new THREE.MeshLambertMaterial({ color, flatShading: true, clippingPlanes: this.clippingPlanes, transparent: opacity < 1, opacity, depthWrite: opacity === 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
    return this._fills.get(key);
  }

  _empty(group) {
    group.traverse((o) => { if (o.geometry && !o.geometry.keep) o.geometry.dispose(); });
    group.clear();
  }

  /** Rebuild what has changed. */
  show(doc) {
    const rockKey = JSON.stringify([doc.sea ?? null]) + JSON.stringify(doc.blocks.filter(isDug).map((b) => [b.of, b.look, b.x, b.y, b.z, b.w, b.h, b.d]));
    if (rockKey !== this._rockKey) {
      this._rockKey = rockKey;
      this._showRock(doc);
    }
    const stuffKey = JSON.stringify([doc.blocks.map((b) => (isDug(b) ? 0 : [b.of, !!b.when, b.shape, b.turn, b.x, b.y, b.z, b.w, b.h, b.d])), doc.things.map((t) => [t.kind, t.x, t.y, t.z, t.yaw])]);
    if (stuffKey !== this._stuffKey) {
      this._stuffKey = stuffKey;
      this._showStuff(doc);
    }
  }

  _showRock(doc) {
    this._empty(this.rockGroup);
    const rock = (this.rock = dig(doc.blocks, doc.sea !== undefined));
    this.caps = [];
    if (!rock) return;
    const dug = doc.blocks; // (dig numbers blocks by their place in the whole list)
    const look = (f) => dug[f.by]?.look ?? (rock.open && f.by < 0 ? 'sky' : 'stone');
    const color = new THREE.Color();
    const paint = (f) => {
      const l = look(f);
      if (f.axis === 1 && f.dir > 0) {
        // the higher a floor is the bluer, the deeper the browner, so that storeys tell apart
        color.set(FLOORS[l] ?? FLOORS.stone);
        return color.lerp(f.at > 0 ? HIGH : DEEP, Math.min(0.45, Math.abs(f.at) * 0.03));
      }
      if (f.axis === 1) return color.set('#b3ae9d');
      return color.set((WALLS[l] ?? WALLS.stone)[f.axis === 0 ? 0 : 1]);
    };
    const mesh = new THREE.Mesh(surfaceGeometry(surfaces(rock), paint), this.mats.rock);
    this.rockMesh = mesh;
    const edges = rockEdges(rock);
    const g = new THREE.BufferGeometry();
    const put = (name, pick) => g.setAttribute(name, new THREE.Float32BufferAttribute(edges.flatMap(pick), 3));
    put('position', (e) => [...e.a, ...e.b]);
    put('n1', (e) => [...e.n1, ...e.n1]);
    put('n2', (e) => [...e.n2, ...e.n2]);
    this.rockGroup.add(mesh, new THREE.LineSegments(g, this.mats.edge));
    if (doc.sea !== undefined) {
      // the sea round an island, as a ring (the shore between is grown when the level is built: level/isle.js)
      const { xs, zs, nx, nz } = rock, m = 26, [x0, x1, z0, z1] = [xs[0], xs[nx], zs[0], zs[nz]];
      const ring = [[x0 - m, z0 - m, x1 + m, z0], [x0 - m, z1, x1 + m, z1 + m], [x0 - m, z0, x0, z1], [x1, z0, x1 + m, z1]].map(([a, b, c, d]) => ({ axis: 1, at: doc.sea, dir: 1, u0: a, u1: c, v0: b, v1: d, by: -1 }));
      const water = new THREE.Mesh(surfaceGeometry(ring), this._fill(MATERIALS.water.fill, 0.45));
      water.raycast = () => {};
      this.rockGroup.add(water);
    }
  }

  /** Where the rock is sliced through (across axis 0, 1 or 2, at a height or so: null = it isn't), it shows solid. */
  _capAt(axis, at) {
    const was = this.caps[axis];
    if (was?.at === at) return was.group;
    if (was?.group) { this.rockGroup.remove(was.group); this._empty(was.group); }
    this.caps[axis] = { at, group: null };
    const { rock } = this;
    if (!rock || at === null) return null;
    const cuts = [rock.xs, rock.ys, rock.zs], n = [rock.nx, rock.ny, rock.nz], stride = [1, rock.nx, rock.nx * rock.ny];
    const s = cuts[axis].findLastIndex((v) => v <= at);
    if (s < 0 || s >= n[axis]) return null;
    const [u, v] = [0, 1, 2].filter((a) => a !== axis);
    const is = (p, q) => p >= 0 && q >= 0 && p < n[u] && q < n[v] && !!rock.solid[s * stride[axis] + p * stride[u] + q * stride[v]];
    const point = (a, b) => { const c = []; c[axis] = at; c[u] = a; c[v] = b; return c; };
    const pos = [], line = [];
    for (let q = 0; q < n[v]; q++) for (let p = 0; p < n[u]; p++) {
      if (!is(p, q)) continue;
      let e = p;
      while (is(e + 1, q)) e++;
      const a = cuts[u][p], b = cuts[u][e + 1], c = cuts[v][q], d = cuts[v][q + 1];
      pos.push(...point(a, c), ...point(a, d), ...point(b, d), ...point(a, c), ...point(b, d), ...point(b, c));
      p = e;
    }
    for (let q = 0; q <= n[v]; q++) for (let p = 0; p <= n[u]; p++) {
      if (p < n[u] && q > 0 && q < n[v] && is(p, q - 1) !== is(p, q)) line.push(...point(cuts[u][p], cuts[v][q]), ...point(cuts[u][p + 1], cuts[v][q]));
      if (q < n[v] && p > 0 && p < n[u] && is(p - 1, q) !== is(p, q)) line.push(...point(cuts[u][p], cuts[v][q]), ...point(cuts[u][p], cuts[v][q + 1]));
    }
    const group = new THREE.Group();
    const geo = (p) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    const lines = new THREE.LineSegments(geo(line), this._bold ??= new THREE.LineBasicMaterial({ color: INK }));
    lines.position.setComponent(axis, axis === 1 ? 0.02 : -0.02);
    group.add(new THREE.Mesh(geo(pos), this.mats.cap), lines);
    this.caps[axis].group = group;
    this.rockGroup.add(group);
    return group;
  }

  _showStuff(doc) {
    this._empty(this.stuff);
    const add = (points, at, mat, tag, line = this.mats.line) => {
      for (const pts of points) {
        const hull = buildHull(pts, true);
        if (!hull) continue;
        const mesh = new THREE.Mesh(hull.geometry, mat);
        mesh.position.set(at.x, at.y, at.z);
        mesh.userData = tag;
        const lines = [];
        for (const i of hull.edges) lines.push(hull.points[i].x, hull.points[i].y, hull.points[i].z);
        const edges = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lines, 3)), line);
        edges.raycast = () => {};
        mesh.add(edges);
        mesh.updateMatrixWorld(true);
        this.stuff.add(mesh);
      }
    };
    doc.blocks.forEach((b, i) => {
      if (isDug(b) || !(b.w > 0 && b.h > 0 && b.d > 0)) return;
      if (b.of === 'water' && b.when) return; // it waits out of sight: Blockout.js draws where it will come to
      const see = b.of === 'water' ? 0.45 : b.of === 'web' ? 0.55 : 1;
      add(piecesOf(b), middle(b), this._fill(MATERIALS[b.of]?.fill ?? '#cccccc', see), { list: 'blocks', i }, b.of === 'water' || b.shape === 'bars' ? this.mats.thin : this.mats.line);
    });
    doc.things.forEach((t, i) => {
      // a stand-in the size of the thing; its letter is written over it (see Blockout.js)
      const [w, h, d] = SIZE[t.kind] ?? [0.6, 0.6, 0.6];
      const hung = t.kind === 'candelabra' || t.kind === 'stalactite';
      const b = { of: 'wood', x: t.x - w / 2, y: t.y - (hung ? h : 0), z: t.z - d / 2, w, h, d, turn: t.yaw, shape: /barrel|brazier|spider|boulder/.test(t.kind) ? 'round' : undefined };
      add(piecesOf(b), middle(b), this._fill(THING[t.kind] ?? '#e8e2d0'), { list: 'things', i });
    });
  }

  /** Dots wherever the wizard can stand ([[x, y, z], ...]), or null for none. */
  showWalk(spots) {
    if (this.walk) { this.marks.remove(this.walk); this.walk.geometry.dispose(); this.walk = null; }
    if (!spots) return;
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(spots.flatMap(([x, y, z]) => [x, y + 0.06, z]), 3));
    this.walk = new THREE.Points(g, this.mats.walk);
    this.walk.raycast = () => {};
    this.marks.add(this.walk);
  }

  /** The grid spaces are drawn on: a patch of it round a point, at a height. */
  showGrid(at, y, step) {
    const s = Math.max(1, step), n = 20;
    const cx = Math.round(at.x / (s * 5)) * s * 5, cz = Math.round(at.z / (s * 5)) * s * 5;
    const key = `${cx},${cz},${y},${s}`;
    if (key === this._gridKey) return;
    this._gridKey = key;
    if (this.grid) { this.marks.remove(this.grid); this.grid.geometry.dispose(); }
    const p = [];
    for (let i = -n; i <= n; i++) { p.push(cx + i * s, y, cz - n * s, cx + i * s, y, cz + n * s, cx - n * s, y, cz + i * s, cx + n * s, y, cz + i * s); }
    this.grid = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(p, 3)), this._gridMat ??= new THREE.LineBasicMaterial({ color: BLUE, transparent: true, opacity: 0.22, depthWrite: false }));
    this.grid.position.y = 0.015;
    this.grid.raycast = () => {};
    this.marks.add(this.grid);
  }

  // ---- looking ------------------------------------------------------------------------

  /**
   * Point a view's camera. v: { id, x, y, w, h (pixels, from the top left) },
   * look: { target, yaw, pitch, dist, scale (metres across a pixel, flat views) }.
   */
  aim(v, look) {
    const def = VIEWS[v.id];
    const t = look.target;
    if (!def.from) {
      v.cam ??= new THREE.PerspectiveCamera(50, 1, 0.1, FAR);
      v.cam.aspect = v.w / v.h;
      const c = Math.cos(look.pitch);
      v.cam.position.set(t.x + Math.sin(look.yaw) * c * look.dist, t.y + Math.sin(look.pitch) * look.dist, t.z + Math.cos(look.yaw) * c * look.dist);
      v.cam.lookAt(t.x, t.y, t.z);
      v.cam.near = Math.max(0.05, look.dist * 0.01);
      v.cam.far = look.dist + FAR;
    } else {
      v.cam ??= new THREE.OrthographicCamera();
      const c = v.cam, hw = (v.w / 2) * look.scale, hh = (v.h / 2) * look.scale;
      c.left = -hw; c.right = hw; c.top = hh; c.bottom = -hh;
      // the views from the side are sections: they show what lies beyond the point being looked at
      const back = v.id === 'plan' ? FAR / 2 : 0.01;
      c.position.set(t.x + def.from[0] * back, (v.id === 'plan' ? 0 : t.y) + def.from[1] * back, t.z + def.from[2] * back);
      c.up.set(...def.y);
      c.lookAt(c.position.x - def.from[0], c.position.y - def.from[1], c.position.z - def.from[2]);
      c.near = 0;
      c.far = FAR;
    }
    v.cam.updateProjectionMatrix();
    v.cam.updateMatrixWorld();
  }

  /** Draw the given views (already aimed). `slice`: leave out everything above this height (null: nothing). */
  draw(views, width, height, dpr, slice) {
    if (this._size !== `${width},${height},${dpr}`) {
      this._size = `${width},${height},${dpr}`;
      this.gl.setPixelRatio(dpr);
      this.gl.setSize(width, height, false);
    }
    this.cut.constant = slice ?? 1e4;
    for (const v of views) {
      // each view has its own cuts: the sections are taken where they start seeing
      const own = { south: 2, east: 0 }[v.id];
      for (const axis of [0, 1, 2]) {
        const group = this._capAt(axis, axis === 1 ? slice : axis === own ? Math.round((v.cam.position.getComponent(axis) - 0.06) * 100) / 100 : this.caps[axis]?.at ?? null);
        if (group) group.visible = axis === 1 || axis === own;
      }
      const y = height - v.y - v.h;
      this.gl.setViewport(v.x, y, v.w, v.h);
      this.gl.setScissor(v.x, y, v.w, v.h);
      this.gl.render(this.scene, v.cam);
    }
  }

  /** Where a point is on the screen: { x, y, ahead } (ahead: in front of the viewer). */
  project(v, p) {
    _v.set(p.x, p.y, p.z).applyMatrix4(_m.multiplyMatrices(v.cam.projectionMatrix, v.cam.matrixWorldInverse));
    const behind = v.cam.isPerspectiveCamera && _w(v.cam, p) <= v.cam.near;
    return { x: v.x + ((_v.x + 1) / 2) * v.w, y: v.y + ((1 - _v.y) / 2) * v.h, ahead: !behind && _v.z > -1.0001 && _v.z < 1 };
  }

  ray(v, x, y) {
    this.caster.setFromCamera(new THREE.Vector2(((x - v.x) / v.w) * 2 - 1, 1 - ((y - v.y) / v.h) * 2), v.cam);
    return this.caster.ray;
  }

  /**
   * What is under a point of the screen, nearest first: [{ p, n, list, i }].
   * The rock answers for the space it is the wall of (or the lump of rock it is part of).
   */
  pick(v, x, y, slice, doc) {
    this.ray(v, x, y);
    this.caster.far = Infinity;
    const top = slice ?? Infinity;
    const out = [];
    for (const hit of this.caster.intersectObjects([...this.stuff.children, ...(this.rockMesh && this.rock ? [this.rockMesh] : [])], false)) {
      if (hit.point.y > top) continue;
      const n = hit.face.normal.clone();
      if (hit.object !== this.rockMesh) { out.push({ p: hit.point, n, ...hit.object.userData }); continue; }
      // both what dug this space and the rock that was put there might be meant: the last block to have a say wins
      const on = (s) => { const c = cellAt(this.rock, hit.point.x + n.x * s, hit.point.y + n.y * s, hit.point.z + n.z * s); return c < 0 ? -1 : this.rock.by[c]; };
      const space = on(0.01), lump = on(-0.01);
      out.push({ p: hit.point, n, rock: true, list: 'blocks', i: lump >= 0 && doc.blocks[lump]?.of === 'rock' ? lump : space, space });
    }
    return out;
  }

  /** Is a point hidden from a view behind something? (For labels.) */
  hidden(v, p, slice) {
    const from = v.cam.isPerspectiveCamera ? v.cam.position : null;
    if (!from || !this.rock) return false;
    const d = new THREE.Vector3(p.x - from.x, p.y - from.y, p.z - from.z), len = d.length();
    this.caster.set(from, d.normalize());
    this.caster.far = len - 0.3;
    const hit = this.caster.intersectObject(this.rockMesh, false).find((h) => h.point.y <= (slice ?? Infinity));
    this.caster.far = Infinity;
    return !!hit;
  }

  /** Which block has the last word on a point (its place in the list), or -1. */
  spaceAt(p) { const c = this.rock ? cellAt(this.rock, p.x, p.y, p.z) : -1; return c < 0 ? -1 : this.rock.by[c]; }

  inRock(p) { return this.rock ? rockAt(this.rock, p.x, p.y, p.z) : true; }

  /** The floor under a point: its height, or null. `stuff`: count blocks and things as floor too. */
  floorUnder(p, stuff = true, skip = null) {
    this.caster.set(new THREE.Vector3(p.x, p.y + 0.05, p.z), new THREE.Vector3(0, -1, 0));
    this.caster.far = Infinity;
    const hits = this.caster.intersectObjects([...(stuff ? this.stuff.children.filter((o) => !skip?.(o.userData)) : []), ...(this.rockMesh ? [this.rockMesh] : [])], false);
    return hits[0]?.point.y ?? null;
  }
}

function _w(cam, p) {
  const e = cam.matrixWorldInverse.elements;
  return -(e[2] * p.x + e[6] * p.y + e[10] * p.z + e[14]);
}


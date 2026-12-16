"""Helpers for building levels in Blender and handing them to the game.

Everything here is given in the game's own space - x east, y up, z south, in
metres - and turned into Blender's (z up) on the way in, and back on the way out.
"""
import base64
import json
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

GRID = 256  # positions are saved in steps of 1/GRID metres


def B(x, y, z):
    """Game space to Blender space."""
    return Vector((x, -z, y))


def G(v):
    """Blender space to game space."""
    return (v.x, v.z, -v.y)


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def collection(name):
    c = bpy.data.collections.get(name)
    if not c:
        c = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(c)
    return c


def add(name, mesh, coll='work'):
    ob = bpy.data.objects.new(name, mesh)
    collection(coll).objects.link(ob)
    return ob


def hull_mesh(name, points):
    """The convex hull of some points in game space, as a mesh."""
    bm = bmesh.new()
    for p in points:
        bm.verts.new(B(*p))
    bmesh.ops.convex_hull(bm, input=bm.verts)
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    return me


def box(x0, x1, y0, y1, z0, z1):
    return [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]


def arch(a0, a1, l0, l1, floor, spring, rise, axis, steps=12):
    """A round-topped passage: a0..a1 across, l0..l1 along `axis`, `spring` high at its sides and `rise` more in the middle."""
    mid, half = (a0 + a1) / 2, (a1 - a0) / 2
    profile = [(a0, floor), (a1, floor)]
    for i in range(steps + 1):
        t = math.pi * i / steps
        profile.append((mid + half * math.cos(t), spring + rise * math.sin(t)))
    out = []
    for l in (l0, l1):
        out += [(a, y, l) if axis == 'z' else (l, y, a) for a, y in profile]
    return out


def apply(ob, kind, **settings):
    """Add a modifier and apply it on the spot."""
    m = ob.modifiers.new(kind, kind)
    for k, v in settings.items():
        setattr(m, k, v)
    bpy.context.view_layer.objects.active = ob
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob]):
        bpy.ops.object.modifier_apply(modifier=m.name)


def cut(ob, tool, remove=True):
    apply(ob, 'BOOLEAN', operation='DIFFERENCE', object=tool, solver='EXACT')
    if remove:
        bpy.data.objects.remove(tool, do_unlink=True)


def drop_faces(ob, test):
    """Delete the faces whose middle and normal (in game space) pass a test."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    gone = [f for f in bm.faces if test(G(f.calc_center_median()), G(f.normal))]
    bmesh.ops.delete(bm, geom=gone, context='FACES')
    bm.to_mesh(ob.data)
    bm.free()


def smooth(ob, degrees):
    """Round shading, broken where the surface turns by more than this (in the game: an ink line)."""
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob], selected_editable_objects=[ob]):
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(degrees))


def tree_of(*obs):
    """Something to cast rays at: every object's faces together."""
    verts, polys = [], []
    for ob in obs:
        n = len(verts)
        verts += [v.co.copy() for v in ob.data.vertices]
        polys += [[n + i for i in p.vertices] for p in ob.data.polygons]
    return BVHTree.FromPolygons(verts, polys)


def cast(tree, p, d, far=40):
    """Ray in game space: (point, normal, distance) or None."""
    hit, n, _, dist = tree.ray_cast(B(*p), B(*d).normalized(), far)
    return None if hit is None else (G(hit), G(n), dist)


# ---- things ---------------------------------------------------------------------------

def prop(kind, at, pieces, **info):
    """Something to stand in the level: convex pieces (point lists relative to `at`), each a separate lump of one mesh."""
    bm = bmesh.new()
    for pts in pieces:
        part = bmesh.new()
        for p in pts:
            part.verts.new(B(*p))
        bmesh.ops.convex_hull(part, input=part.verts)
        bmesh.ops.delete(part, geom=[v for v in part.verts if not v.link_faces], context='VERTS')
        bmesh.ops.recalc_face_normals(part, faces=part.faces)
        tmp = bpy.data.meshes.new('tmp')
        part.to_mesh(tmp)
        part.free()
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
    me = bpy.data.meshes.new(kind)
    bm.to_mesh(me)
    bm.free()
    ob = add(kind, me, 'props')
    ob.location = B(*at)
    ob['kind'] = kind
    for k, v in info.items():
        ob[k] = v
    return ob


def lump(rng, rx, ry, rz, n=14, rough=0.3):
    """A rough rock: points scattered near an ellipsoid's surface, evenly enough to have no long thin sides."""
    pts = []
    for i in range(n):
        y = 1 - 2 * (i + 0.5) / n
        r = math.sqrt(max(0, 1 - y * y))
        a = i * 2.39996 + rng.uniform(-0.3, 0.3)
        k = 1 - rng.random() * rough
        pts.append((math.cos(a) * r * rx * k, y * ry * k, math.sin(a) * r * rz * k))
    return pts


def ring(rng, r, y, n=7, rough=0.18, cx=0, cz=0):
    return [(cx + math.cos(a) * r * k, y, cz + math.sin(a) * r * k)
            for a, k in ((2 * math.pi * (i + 0.3 * rng.random()) / n, 1 - rng.random() * rough) for i in range(n))]


# ---- saving ------------------------------------------------------------------------------

def _pack(fmt, values):
    import array
    return base64.b64encode(array.array(fmt, values).tobytes()).decode()


def _shell(ob):
    me = ob.data
    me.calc_loop_triangles()
    index, seen, pos, nrm = [], {}, [], []
    for tri in me.loop_triangles:
        for loop, vert in zip(tri.loops, tri.vertices):
            p = G(me.vertices[vert].co + ob.location)
            n = G(me.corner_normals[loop].vector)
            key = tuple(round(v * GRID) for v in p) + tuple(round(v * 127) for v in n)
            k = seen.get(key)
            if k is None:
                k = seen[key] = len(seen)
                pos += key[:3]
                nrm += key[3:]
            index.append(k)
    return {'name': ob.name.split('.')[0], 'role': ob['role'], 'position': _pack('h', pos), 'normal': _pack('b', nrm), 'index': _pack('I', index)}


def _prop(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    m = ob.matrix_world.copy()
    at = G(m.translation)
    m.translation = (0, 0, 0)
    pieces, left = [], set(bm.verts)
    while left:
        v = left.pop()
        group, todo = [v], [v]
        while todo:
            for e in todo.pop().link_edges:
                for w in e.verts:
                    if w in left:
                        left.remove(w)
                        group.append(w)
                        todo.append(w)
        flat = []
        for w in group:
            flat += [round(c, 3) for c in G(m @ w.co)]
        pieces.append(flat)
    bm.free()
    pieces.sort(key=lambda p: p[:3])
    info = {k: (v.to_list() if hasattr(v, 'to_list') else v) for k, v in ob.items() if not k.startswith('_')}
    return {**info, 'at': [round(c, 3) for c in at], 'pieces': pieces}


def export(path):
    """Write every shell (an object with a `role`) and prop (an object with a `kind`) in the open file."""
    bpy.context.view_layer.update()
    obs = sorted(bpy.data.objects, key=lambda o: o.name)
    data = {
        'grid': GRID,
        'shells': [_shell(o) for o in obs if 'role' in o],
        'props': [_prop(o) for o in obs if 'kind' in o],
    }
    with open(path, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    tris = sum(len(o.data.loop_triangles) for o in obs if 'role' in o)
    print(f'wrote {path}: {len(data["shells"])} shells ({tris} triangles), {len(data["props"])} props')

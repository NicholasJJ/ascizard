"""The kraken: the head, its eyes and siphon, and one arm (the game makes as many as it needs).

    npm run art:kraken

Writes art/kraken.blend to look at, and src/level/kraken.art.json for the game (src/level/kraken.js).
Game space, metres: the head looks along +z (south), with y = 0 at the waterline. The arm stands straight
up from its root at y = 0, its suckers on the +z side: that is the side it curls towards.
"""
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import B, G, add, apply, clear, collection, export, prop, smooth  # noqa

TALL = 1.28      # the head is laid out at one size and made this much bigger...
LIFT = 3.2       # ...and stands this far up out of the water on its neck: its eyes have to clear the ship's rail
ARM = 15.0      # metres long
SEGMENTS = 13
rng = random.Random(7)


def skin(name, blobs, voxel=0.16, target=5200):
    """Flesh: balls [(x, y, z), radius, (stretch x, y, z), tilt about x] run together into one smooth surface."""
    mb = bpy.data.metaballs.new(name)
    mb.resolution = 0.28
    mb.threshold = 0.35
    for at, r, *rest in blobs:
        sx, sy, sz = rest[0] if rest else (1, 1, 1)
        tilt = rest[1] if len(rest) > 1 else 0
        e = mb.elements.new(type='ELLIPSOID')
        e.co = B(*at)
        e.radius = r * 1.35
        e.size_x, e.size_y, e.size_z = sx, sz, sy
        e.rotation = Matrix.Rotation(tilt, 4, 'X').to_quaternion()
    ob = bpy.data.objects.new(name, mb)
    collection('work').objects.link(ob)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(ob, do_unlink=True)
    out = add(name, me, 'shells')
    apply(out, 'REMESH', mode='VOXEL', voxel_size=voxel)
    for v in out.data.vertices:  # hide that has been through a good deal: broad folds, and warts on the crown
        p = Vector(G(v.co))
        n = v.normal
        fold = noise.noise(Vector((p.x * 0.5, p.y * 0.28, p.z * 0.5)) + Vector((4, 1, 9))) * 0.3
        wart = max(0, noise.noise(p * 1.1) - 0.32) * 1.5 * max(0, min(1, (p.y - 5) / 2))
        v.co += n * (fold + wart)
    apply(out, 'SMOOTH', factor=0.5, iterations=4)
    n = len(out.data.polygons) * 2
    if n > target:
        apply(out, 'DECIMATE', ratio=target / n)
    smooth(out, 180)
    return out


def place(x, y, z):
    """Where a point of the head as laid out really goes."""
    return (x * TALL, (y + LIFT) * TALL, z * TALL)


def big(pts):
    return [(x * TALL, y * TALL, z * TALL) for x, y, z in pts]


def head():
    blobs = [
        # the mantle: a great bag of a thing, lolling back
        ((0, 7.6, -2.6), 4.4, (0.95, 1.05, 1.0), 0.35),
        ((0.3, 10.3, -4.6), 3.1, (0.9, 1.0, 0.95), 0.5),
        ((0.7, 12.0, -6.4), 1.9),
        # the face, and a neck going down into the water
        ((0, 4.2, 0.6), 3.5, (1.15, 0.9, 0.95)),
        ((0, 1.2, 0.2), 3.7, (1.2, 0.8, 1.05)),
        ((0, -1.6, 0.0), 3.6, (1.2, 1.1, 1.1)),
        ((0, -4.4, 0.0), 4.6, (1.2, 0.9, 1.2)),
    ]
    for s in (-1, 1):
        blobs += [
            ((s * 2.7, 4.5, 2.2), 1.55),                      # what the eyes are set in
            ((s * 2.75, 6.1, 2.9), 0.95, (1.5, 0.6, 1.0)),    # heavy brows
            ((s * 3.9, 7.3, 1.9), 0.75), ((s * 4.5, 8.5, 1.2), 0.5), ((s * 4.85, 9.5, 0.6), 0.32),  # horns
        ]
    # the roots of its arms, shouldering up out of the water all round and going down again
    for i in range(7):
        a = math.radians(-96 + i * 32)
        x, z = math.sin(a), math.cos(a)
        for k in range(9):
            t = k / 8
            d = 3.4 + t * 4.6
            blobs.append(((x * d, -LIFT + 0.1 + math.sin(t * math.pi) * (1.7 + 0.9 * (i % 2)) - t * 1.2, z * d), 1.25 - t * 0.5))
    ob = skin('head', blobs)
    for v in ob.data.vertices:
        v.co = B(*place(*G(v.co)))
    ob['role'] = 'skin'
    return ob


def ball(cx, cy, cz, r, squash=1.0, n=40):
    pts = []
    for i in range(n):
        y = 1 - 2 * (i + 0.5) / n
        q, a = math.sqrt(1 - y * y), i * 2.39996
        pts.append((cx + math.cos(a) * q * r, cy + y * r, cz + math.sin(a) * q * r * squash))
    return pts


def eyes():
    """Two of them, each turned a little outwards. The pupil is a slot lying on its side, like a goat's."""
    for s in (-1, 1):
        at = place(s * 2.75, 4.55, 3.05)
        prop('eye', at, [big(ball(0, 0, 0, 1.18, 0.95, 60))], side=s)
        slot = [(x, y * (1 - abs(x) * 0.35), 1.02 + z - abs(x) * 0.22 - abs(y) * 0.1) for x in (-0.78, -0.4, 0, 0.4, 0.78) for y in (-0.27, 0.27) for z in (0, 0.2)]
        turn = s * 0.22
        slot = [(x * math.cos(turn) + z * math.sin(turn), y, -x * math.sin(turn) + z * math.cos(turn)) for x, y, z in slot]
        prop('pupil', at, [big(slot)], side=s)


def siphon():
    """The spout it blows water out of: a short trunk with a flared lip, pointing at whoever it is looking at."""
    pieces, rings = [], [(0.0, 0.95), (1.0, 0.72), (1.9, 0.6), (2.5, 0.66), (2.9, 0.92)]
    ring = lambda z, r: [(math.cos(t) * r, z * 0.36 + math.sin(t) * r, z) for t in (math.tau * k / 12 for k in range(12))]  # noqa: E731
    for (z0, r0), (z1, r1) in zip(rings, rings[1:]):
        pieces.append(ring(z0, r0) + ring(z1, r1))
    prop('siphon', place(0, 1.5, 3.1), [big(p) for p in pieces])
    prop('mouth', place(0, 1.5, 3.1), [big(ring(2.9, 0.64) + ring(3.0, 0.64))])


def girth(t):
    """How thick an arm is, t of the way along it."""
    return 0.82 * (1 - t) ** 0.8 + 0.1


def arm():
    step = ARM / SEGMENTS
    pieces, suckers = [], []
    for i in range(SEGMENTS):
        y0, y1 = i * step, (i + 1) * step
        pts = []
        # each length of it swells a little in the middle, and runs on into the next so that it can bend
        for k, over in ((0, -0.16), (0.5, 0), (1, 0.16)):
            y = y0 + (y1 - y0) * k
            r = girth(min(1, y / ARM)) * (1.05 if k == 0.5 else 0.97)
            for j in range(10):
                a = math.tau * j / 10
                z = math.sin(a) * r
                pts.append((math.cos(a) * r, max(0, y + over * r * 1.6) if i == 0 else y + over * r * 1.6, z * (0.78 if z > 0 else 1.0)))  # flatter underneath
        pieces.append(pts)
        # suckers, one to each side by turns, smaller and closer together towards the tip
        for k in (0.28, 0.78):
            y = y0 + step * k
            if i == 0 or y > ARM * 0.95:
                continue
            g = girth(y / ARM)
            r, x = g * 0.36, (1 if k < 0.5 else -1) * g * 0.4
            suckers.append([(x + math.cos(a) * r, y + math.sin(a) * r, g * (0.74 if h else 0.5)) for a in (math.tau * j / 8 for j in range(8)) for h in (0, 1)])
    prop('arm', (0, 0, 0), pieces, length=ARM, segments=SEGMENTS)
    prop('suckers', (0, 0, 0), suckers)


clear()
head()
eyes()
siphon()
arm()
# (the arm is moved aside in the .blend to look at, after the game's file is written)
export(os.path.join(os.path.dirname(HERE), 'src/level/kraken.art.json'))
for ob in bpy.data.objects:
    if ob.get('kind') in ('arm', 'suckers'):
        ob.location = B(14, 0, 0)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, 'kraken.blend'))

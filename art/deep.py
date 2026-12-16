"""The sunken shrine: the cliff at the bottom of the sea with a face carved in it,
the cave behind the face, and what sits in the cave.

    npm run art:deep

Writes art/deep.blend to look at, and src/level/deep.art.json for the game
(src/level/deep.js, which lays out the rest: the sea bed, the ruins, the wreck).

Game space, metres: x east, y up, z south; the sea's surface is at y = 0. The
cliff runs east-west at about z = -92, its foot on the sea bed at y = -42; the
face looks south. Through its mouth: a passage, a hall (the antechamber), and
a way down east into the round shrine, where the idol sits facing the way in,
with a pit in front of it.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import *  # noqa

rng = random.Random(11)
FOOT = -42  # the sea bed in front of the cliff
FACE_Z = -92  # the cliff's face
MOUTH = (0, FOOT + 3.2, FACE_Z)  # the middle of the way in
HALL = (0, FOOT + 3, -104)  # the antechamber
SHRINE = (19, -47, -110)  # the middle of the shrine's dome
FLOOR = -54  # its floor
IDOL = (29, FLOOR, -110)  # where the idol sits, facing west, at the way in


def blob_mesh(name, blobs, voxel, smooth_by=6):
    """Ellipsoids (x, y, z, rx, ry, rz[, tilt about x]) melted into one surface."""
    bm = bmesh.new()
    for b in blobs:
        x, y, z, rx, ry, rz = b[:6]
        m = Matrix.Translation(B(x, y, z)) @ Matrix.Rotation(b[6] if len(b) > 6 else 0, 4, 'X') @ Matrix.Diagonal((rx, rz, ry, 1))
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1, matrix=m)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = add(name, me)
    apply(ob, 'REMESH', mode='VOXEL', voxel_size=voxel)
    apply(ob, 'SMOOTH', factor=0.5, iterations=smooth_by)
    return ob


def roughen(ob, big=1.4, small=0.4, beds=0.0):
    for v in ob.data.vertices:
        x, y, z = G(v.co)
        p = Vector((x, y, z))
        d = noise.noise(p * 0.09 + Vector((3, 1, 7))) * big + noise.noise(p * 0.35) * small
        if beds:  # slabs of rock, set at an angle that is not quite right
            bed = y * 0.5 + x * 0.21 + noise.noise(p * 0.05) * 2
            d += (bed - math.floor(bed)) ** 2 * beds * (1 - abs(v.normal.z))
        v.co += v.normal * d
    ob.data.update()


def decimate(ob, tris):
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n > tris:
        apply(ob, 'DECIMATE', ratio=tris / n)


clear()

# ==== the cliff ===============================================================================
# A wall of rock across the north of the sea bed, a long way under water: lumps of
# it shouldering out, and its top broken. It is given its shape first as blobs.
rock_blobs = []
for i in range(17):
    x = -64 + i * 8 + rng.uniform(-2, 2)
    top = -14 + 6 * math.sin(i * 0.9) + rng.uniform(-3, 3)  # its broken top
    for y in range(-78, int(top), 9):
        for z in (-99, -108, -115):
            r = rng.uniform(7, 9.5)
            rock_blobs.append((x, y + rng.uniform(-2, 2), z + rng.uniform(-1.5, 1.5), r, r * 0.9, min(r, 8)))
    rock_blobs.append((x + rng.uniform(-3, 3), top, -103, 6, 4.5, 7))
# the face stands out of it: a brow, cheeks, and above them the crown of a long head
for x, y, z, rx, ry, rz in [(0, FOOT + 15, FACE_Z - 0.5, 15, 7, 5), (0, FOOT + 25, -97, 12, 10, 6), (0, FOOT + 31, -101, 9, 8, 6),
                            (-9, FOOT + 7, FACE_Z - 0.5, 6, 6, 5), (9, FOOT + 7, FACE_Z - 0.5, 6, 6, 5)]:
    rock_blobs.append((x, y, z, rx, ry, rz))
rock = blob_mesh('rock', rock_blobs, 0.9, 4)
roughen(rock, 1.6, 0.5, beds=1.1)
apply(rock, 'REMESH', mode='VOXEL', voxel_size=0.7)  # (roughening folds it through itself here and there: the cut needs it clean)

# ==== the air in it ===============================================================================
air_blobs = []


def passage(points, r, step=1.0, wander=0.35):
    for (x0, y0, z0, r0), (x1, y1, z1, r1) in zip(points, points[1:]):
        n = max(1, round(math.dist((x0, y0, z0), (x1, y1, z1)) / step))
        for i in range(n + 1):
            t = i / n
            k = (r0 + (r1 - r0) * t) * rng.uniform(0.92, 1.12)
            air_blobs.append((x0 + (x1 - x0) * t + rng.uniform(-wander, wander), y0 + (y1 - y0) * t, z0 + (z1 - z0) * t + rng.uniform(-wander, wander), k * 1.05, k, k))


mx, my, mz = MOUTH
passage([(mx, my, mz + 3, 3.4), (mx, my, mz - 4, 3.0), (mx, my + 0.4, -100, 3.6)], 3)  # in through the mouth
air_blobs += [(HALL[0], HALL[1] + 1, HALL[2], 7.5, 5.5, 5.6), (HALL[0] - 2, HALL[1], HALL[2] - 2, 5, 4.5, 4)]  # the antechamber
passage([(4, HALL[1], -106, 3.2), (8, -45, -109, 3.4), (10, -48, -110, 3.6)], 3)  # down, east, into the shrine
air_blobs += [(SHRINE[0], SHRINE[1], SHRINE[2], 12.5, 10.5, 11.5)]  # the shrine: a dome
passage([(SHRINE[0], FLOOR + 1, SHRINE[2], 4.2), (SHRINE[0] + 0.5, FLOOR - 9, SHRINE[2] + 0.3, 3.6), (SHRINE[0] - 0.5, FLOOR - 20, SHRINE[2], 3.2)], 3)  # the pit, down out of sight
# the fissure: a narrow way down from the cliff top into the antechamber's roof
passage([(9, -10, -96, 1.7), (7, -20, -99, 1.5), (4, -28, -101, 1.6), (2, HALL[1] + 4, -103, 2.2)], 1.6, step=0.8)
# the eye sockets: shallow, and very dark
for s in (-1, 1):
    air_blobs.append((s * 6.5, FOOT + 13.5, FACE_Z - 2.4, 2.7, 2.2, 2.6))
air = blob_mesh('air', air_blobs, 0.35, 6)
roughen(air, 0.9, 0.3)
apply(air, 'REMESH', mode='VOXEL', voxel_size=0.3)
cut(rock, air)
# nobody will ever see its back or its underside
drop_faces(rock, lambda c, n: (c[2] < -114 and n[2] < -0.5) or (c[1] < -70 and n[1] < -0.5))
decimate(rock, 46000)
smooth(rock, 40)
rock['role'] = 'rock'

# ==== the idol ====================================================================================
# Squatting on a block, facing whoever comes in: a long soft head, a beard of
# feelers hanging over the chest, hands on its knees, and wings folded up behind.
ix, iy, iz = IDOL
W = -1  # it faces west: its front is towards -x


def at(fx, y, side):
    """A point of it: fx forward of its middle (towards the way in), y up from the floor, side to its left (+z)."""
    return (ix + W * fx, iy + y, iz + side)


blobs = [
    (*at(0, 1.6, 0), 3.2, 1.6, 3.6),  # the block it squats on
    (*at(0.2, 5.3, 0), 2.2, 2.6, 2.3),  # the body, hunched
    (*at(0.6, 7.6, 0), 2.0, 1.7, 2.6),  # shoulders
    (*at(1.0, 9.9, 0), 1.6, 2.2, 1.5),  # the head...
    (*at(0.1, 11.6, 0), 1.35, 2.1, 1.3),  # ...going back and up, long and soft
    (*at(-0.9, 12.9, 0), 0.9, 1.4, 0.9),
]
for s in (-1, 1):
    blobs += [
        (*at(1.8, 3.4, s * 1.7), 1.3, 0.8, 0.9),  # knees
        (*at(2.3, 2.0, s * 1.6), 0.6, 1.4, 0.6),  # shins
        (*at(1.5, 6.4, s * 2.6), 0.55, 1.6, 0.55),  # arms, down to the knees
        (*at(2.2, 4.3, s * 2.1), 0.75, 0.4, 0.8),  # hands
        (*at(-1.6, 8.6, s * 2.4), 0.7, 3.6, 1.9),  # folded wings, standing up behind
        (*at(-2.2, 11.2, s * 3.0), 0.45, 1.8, 0.9),
        (*at(2.2, 10.75, s * 0.75), 0.5, 0.28, 0.55),  # the brows over the eyes
    ]
# the beard: feelers, hanging down over the chest, curling at the ends
for k in range(8):
    side = (k - 3.5) * 0.36
    for j in range(9):
        t = j / 8
        blobs.append((*at(2.45 + 0.35 * math.sin(t * 3 + k) + t * 0.5, 9.0 - t * 4.6, side * (1 + t * 0.6) + 0.3 * math.sin(t * 5 + k * 2)), 0.42 - t * 0.22, 0.46, 0.42 - t * 0.22))
idol = blob_mesh('idol', blobs, 0.1, 2)
roughen(idol, 0.12, 0.05)
decimate(idol, 12000)
smooth(idol, 34)  # (sharper: more of its folds get a line)
idol['role'] = 'idol'

# its eyes: things in their own right, so that they can be made to shine
for s in (-1, 1):
    ex, ey, ez = at(2.5, 10.2, s * 0.62)
    prop('idol eye', (ex, ey, ez), [[(math.cos(a) * 0.12 * W, math.sin(a) * 0.17, s * 0.0 + math.sin(a * 2) * 0.0 + dz) for a in (math.tau * i / 10 for i in range(10)) for dz in (-0.2, 0.2)]], side=s)

export(os.path.join(os.path.dirname(HERE), 'src/level/deep.art.json'))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, 'deep.blend'))

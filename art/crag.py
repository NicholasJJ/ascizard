"""The crag: a block of rock standing up out of the forest, with a goblin fort on top.

    npm run art:crag

Writes art/crag.blend to look at, and src/level/crag.art.json for the game
(src/level/crag.js, which lays out the rest: the island, the forest, the fort,
and everyone in it).

Game space, metres: x east, y up, z south; the sea is at y = 0. The rock's top
is cut flat at TOP, for the fort to stand on. Its south face is a cliff some
seventy metres high over the forest floor; its north and west faces go straight
down into the sea; to the east a shoulder of ground (the island's terrain, not
this) comes up against it, which is the goblins' road.

Cut into it:
  - the ledge     a shelf along the south face, halfway up, from a
                  slope of fallen rock at its west end to the mouth of the drain
  - the drain     an old passage from the ledge, up through the rock, to a
                  cellar deep under the keep, and a stairwell from there, up
                  through the rock and into it
  - the hoist     a groove straight up the face, for the goblins' lift to run in
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import *  # noqa
import kit

kit.GRID = 128  # (positions are 16-bit: at 1/128 m they reach 256 m either way, and this rock is bigger than 128)

rng = random.Random(23)
TOP = 80  # the rock's top, where the fort stands
LEDGE = 42  # the shelf along the south face
CELLAR = 57  # the floor of the cellar under the keep

# The rock's outline seen from above, round from the south-west corner.
OUTLINE = [
    (-96, -62), (-70, -66), (-40, -65), (-10, -67), (20, -64), (45, -66), (60, -68),  # the south face, over the forest
    (64, -100), (60, -130), (62, -152),  # the east face, the shoulder against it
    (40, -160), (0, -164), (-40, -160), (-80, -156),  # the north face, over the sea
    (-98, -150), (-100, -120), (-97, -90),  # the west face, over the sea too
]


def outward(i):
    """The way out of the rock at point i of the outline (it goes round clockwise seen from above)."""
    (x0, z0), (x1, z1) = OUTLINE[i - 1], OUTLINE[(i + 1) % len(OUTLINE)]
    dx, dz = x1 - x0, z1 - z0
    n = math.hypot(dx, dz)
    return (-dz / n, dx / n)


def melt(name, blobs, hulls, voxel, smooth_by=4):
    """Ellipsoids (x, y, z, rx, ry, rz) and convex hulls (point lists) melted into one surface."""
    bm = bmesh.new()
    for x, y, z, rx, ry, rz in blobs:
        m = Matrix.Translation(B(x, y, z)) @ Matrix.Diagonal((rx, rz, ry, 1))
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1, matrix=m)
    for pts in hulls:
        tmp = hull_mesh('tmp', pts)
        bm.from_mesh(tmp)
        bpy.data.meshes.remove(tmp)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = add(name, me)
    apply(ob, 'REMESH', mode='VOXEL', voxel_size=voxel)
    if smooth_by:
        apply(ob, 'SMOOTH', factor=0.5, iterations=smooth_by)
    return ob


def roughen(ob, big=1.6, small=0.45, beds=1.2, keep_top=True):
    for v in ob.data.vertices:
        x, y, z = G(v.co)
        if keep_top and y > TOP - 0.5 and v.normal.z > 0.6:
            continue
        p = Vector((x, y, z))
        d = noise.noise(p * 0.07 + Vector((3, 1, 7))) * big + noise.noise(p * 0.3) * small
        # beds of rock, lying not quite level: a ledge of harder stone every few metres
        bed = y * 0.3 + x * 0.04 + noise.noise(p * 0.04) * 1.5
        d += ((bed - math.floor(bed)) ** 3) * beds * (1 - abs(v.normal.z))
        # and joints, running down the face: the rock splits along them
        joint = abs(math.sin((x + z) * 0.21 + noise.noise(p * 0.05) * 4))
        d -= (joint ** 10) * 1.4 * (1 - abs(v.normal.z))
        v.co += v.normal * d
    ob.data.update()


def decimate(ob, tris):
    n = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if n > tris:
        apply(ob, 'DECIMATE', ratio=tris / n)


def boxes(x0, x1, y0, y1, z0, z1):
    return box(x0, x1, y0, y1, z0, z1)


clear()

# ==== the rock ================================================================================
# Its body is the outline drawn in, as one block; round its edge, columns of
# lumps stand out of that, so that the cliff is bulging and broken.
blobs = []
n = len(OUTLINE)
for i in range(n):
    (x0, z0), (x1, z1) = OUTLINE[i], OUTLINE[(i + 1) % n]
    seaward = z0 < -140 or z1 < -140 or x0 < -95 or x1 < -95
    base = -10 if seaward else 2
    steps = max(1, round(math.hypot(x1 - x0, z1 - z0) / 6))
    for k in range(steps):
        t = (k + rng.random() * 0.4) / steps
        x, z = x0 + (x1 - x0) * t, z0 + (z1 - z0) * t
        ox, oz = outward(i)
        for y in range(base, TOP + 6, 6):
            r = rng.uniform(5.5, 8.5)
            sink = r * rng.uniform(0.55, 0.85)  # (how far in it sits: how much it stands out)
            blobs.append((x - ox * sink, y + rng.uniform(-2, 2), z - oz * sink, r * 1.1, r * 0.75, r))
# the body: the outline taken in by a few metres
cx = sum(p[0] for p in OUTLINE) / n
cz = sum(p[1] for p in OUTLINE) / n
inner = [(cx + (x - cx) * 0.9, cz + (z - cz) * 0.9) for x, z in OUTLINE]
body = [(x, y, z) for x, z in inner for y in (-12, TOP + 4)]
rock = melt('rock', blobs, [body], 1.0, 3)
roughen(rock, beds=2.2, keep_top=False)
apply(rock, 'REMESH', mode='VOXEL', voxel_size=0.8)
# its top cut off flat, where the fort is to stand
lid = add('lid', hull_mesh('lid', boxes(-160, 160, TOP, TOP + 60, -240, 40)))
cut(rock, lid)

# ==== what is cut into it =========================================================================
air = []
air_blobs = []
# the ledge: a shelf with an overhang, from the fallen rock at the west end to the drain's mouth
air.append(boxes(-99, -21, LEDGE, LEDGE + 2.6, -73.5, -48))
for k in range(16):
    x = -96 + k * 5 + rng.uniform(-1, 1)
    air_blobs.append((x, LEDGE + 2.8, -66.5 + rng.uniform(-1, 1), rng.uniform(3.5, 5), rng.uniform(1.6, 2.4), rng.uniform(4.5, 6)))
# the drain: in level from the ledge, then up through the rock, to the cellar under the keep
air.append(boxes(-28, -24, LEDGE, LEDGE + 3.4, -77, -64))
air.append([(x, y + h, z) for x in (-28, -24) for (y, z) in ((LEDGE, -76.5), (CELLAR, -114)) for h in (0, 3.4)])
air.append(boxes(-31, -11, CELLAR, CELLAR + 4.4, -138, -112))  # the cellar
air.append(boxes(-19, -13, CELLAR, TOP + 2, -134.6, -121.4))  # the stairwell up from it, out into the keep (its flights: crag.js)
# the hoist's groove, straight up the face from the forest floor
air.append(boxes(-2.6, 4.6, 6, TOP + 2, -71.5, -50))
hole = melt('air', air_blobs, air, 0.3, 0)
cut(rock, hole)

# nobody will ever see its underside, or what is far under the sea
drop_faces(rock, lambda c, nrm: (c[1] < -6) or (nrm[1] < -0.8 and c[1] < 4))
decimate(rock, 90000)
smooth(rock, 30)
rock['role'] = 'rock'

export(os.path.join(os.path.dirname(HERE), 'src/level/crag.art.json'))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, 'crag.blend'))

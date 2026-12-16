"""The starter dungeon, modelled in Blender.

    npm run art          (or: blender -b -P art/dungeon.py)

Reads the floor plan the game uses (src/level/escape.layout.json) and builds on
it: caves hollowed out of rock, vaulted masonry, and things to stand in them.
Writes src/level/escape.art.json for the game and art/escape.blend to look at.
If you change the .blend by hand, art/export.py writes the game's file from it
(this script would start again from nothing).
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from kit import *  # noqa

ROOT = os.path.dirname(HERE)
LEVEL = json.load(open(os.path.join(ROOT, 'src/level/escape.layout.json')))
ROWS = LEVEL['rows']
HOME = 5
rng = random.Random(8)


def X(c): return (c - HOME) * 2
def Z(r): return r * 2 + 1


SPLIT = Z(13) + 1  # z where the caves stop and the cut stone begins
CLIFF, MOUTH_X, SLOPE = 30, 20, 6  # the mountainside over the cave mouth (src/level/overworld.js)

clear()

# ==== the caves ===========================================================================
#
# The air is modelled first, as blobs strung along the way through; melted into
# one, roughened, and then cut out of a block of rock.

blobs = []  # (x, y, z, rx, ry, rz)


def tunnel(points, r, h, step=0.7, wander=0.22):
    """A passage through some (x, z) points: about 2r wide and h high, never the same twice."""
    for (x0, z0), (x1, z1) in zip(points, points[1:]):
        n = max(1, round(math.hypot(x1 - x0, z1 - z0) / step))
        for i in range(n + 1):
            t = i / n
            k, hh = rng.uniform(0.96, 1.22), h * rng.uniform(0.9, 1.25)
            blobs.append((x0 + (x1 - x0) * t + rng.uniform(-wander, wander), hh * 0.36, z0 + (z1 - z0) * t + rng.uniform(-wander, wander), r * k, hh * 0.64, r * k))


tunnel([(X(15), -1), (X(15), 3)], 1.35, 3.3)  # the way out, opening up towards the light
tunnel([(X(15), 3), (X(15), Z(3))], 1.15, 3.3)
tunnel([(X(15), Z(3)), (X(13), Z(3) + 0.2), (X(11), Z(3) - 0.2), (X(9), Z(3) + 0.2), (X(6), Z(3) - 0.2), (X(4), Z(3)), (X(4), Z(5)), (X(4), Z(9))], 1.1, 3.4)  # the crevice
tunnel([(X(15), Z(3)), (X(15), Z(5) + 0.6)], 1.25, 3.8)  # down into the den
tunnel([(X(6), Z(9)), (X(8), Z(9) + 0.1), (X(10), Z(9))], 1.2, 3.4)  # the pool to the den
tunnel([(X(5) + 0.6, Z(11)), (X(5) + 1.1, Z(12)), (X(6), Z(13)), (X(6), Z(13) + 1.6)], 1.2, 3.3, wander=0.12)  # up to the mess hall
# the pool cavern
for x, z, rx, rz, top in [(X(3) + 0.6, Z(9) + 0.6, 2.2, 2.2, 4.6), (X(4) + 0.6, Z(10), 2.9, 2.7, 5.6), (X(5) + 0.8, Z(10) + 0.4, 2.7, 2.6, 5.0), (X(6), Z(9) + 0.6, 1.7, 2.0, 4.0), (X(4), Z(11), 2.2, 1.6, 4.2)]:
    blobs.append((x, top * 0.3, z, rx, top * 0.7, rz))
# the den: one great chamber, with bays off it
den = (X(14), Z(7) + 1)
for dx, dz, rx, rz, top in [(0, 0, 7.5, 5.4, 9.4), (-4.2, 0.6, 5.0, 4.8, 8.2), (4.3, 0.6, 5.0, 5.2, 8.8), (5.2, 2.2, 4.0, 3.7, 7.6), (-5.6, 2.8, 3.4, 3.0, 5.6), (-5.0, -2.6, 3.6, 3.0, 6.0), (4.0, -3.2, 4.2, 2.8, 6.4), (0.5, 3.2, 5.0, 2.8, 6.2)]:
    blobs.append((den[0] + dx, top * 0.28, den[1] + dz, rx, top * 0.72, rz))

balls = bpy.data.metaballs.new('air')
bm = bmesh.new()
for x, y, z, rx, ry, rz in blobs:
    m = Matrix.Translation(B(x, y, z)) @ Matrix.Diagonal((rx, rz, ry, 1))
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1, matrix=m)
me = bpy.data.meshes.new('air')
bm.to_mesh(me)
bm.free()
air = add('air', me)
apply(air, 'REMESH', mode='VOXEL', voxel_size=0.2)
apply(air, 'SMOOTH', factor=0.5, iterations=6)

# Roughen it: big soft bulges everywhere, and over them one of two characters,
# giving way to each other from place to place. Beds of rock, tilted and broken,
# each jutting out over the one below; or flowstone, hanging in folds like curtains.
for v in air.data.vertices:
    x, y, z = G(v.co)
    n = v.normal
    flat = 1 - abs(n.z)  # 1 on walls, 0 on floors and roofs
    p = Vector((x, y, z))
    bulge = noise.noise(Vector((x * 0.42, y * 0.5, z * 0.42))) * 0.55 + noise.noise(p * 1.05 + Vector((9, 0, 0))) * 0.26
    kind = noise.noise(Vector((x * 0.2 + 31, y * 0.12, z * 0.2)))  # > 0: beds, < 0: folds
    bed = y * 0.62 + x * 0.16 - z * 0.11 + noise.noise(Vector((x * 0.3, y * 0.3 + 3, z * 0.3))) * 1.7
    saw = bed - math.floor(bed)
    broken = 0.4 + 0.9 * max(0, noise.noise(Vector((x * 0.6, math.floor(bed) * 5.1, z * 0.6))) + 0.35)
    ledge = (saw ** 2 - 0.33) * 0.62 * broken * flat
    run = noise.noise(Vector((x * 0.5, y * 0.1, z * 0.5))) * 2.2 + (x * 0.9 + z * 1.1)
    fold = (abs(math.sin(run * 1.9 + 0.5 * math.sin(y * 0.7))) ** 0.7 - 0.6) * 0.5 * flat
    k = min(1, max(0, kind * 4 + 0.5))
    low = min(1, max(0, y / 0.9))  # leave the foot of the walls where it is: that is where people walk
    v.co += n * (bulge * (0.35 + 0.65 * low) + (ledge * k + fold * (1 - k)) * low)
air.data.update()
apply(air, 'DECIMATE', ratio=0.42)

rock = add('rock', hull_mesh('rock', [
    *box(X(0) - 1, X(20) + 1, -1, 16, 6, SPLIT),
    (X(0) - 1, -1, 6), (X(20) + 1, -1, 6),
]))
front = add('front', hull_mesh('front', [(MOUTH_X + s * 5.2, y, z) for s in (-1, 1) for y, z in [(-1, -0.17), (-1, 6.2), (CLIFF + 1.2, 5.2), (CLIFF + 1.2, 6.2)]]))
apply(rock, 'BOOLEAN', operation='UNION', object=front, solver='EXACT')
bpy.data.objects.remove(front, do_unlink=True)
cut(rock, air)


def outside(c, n):
    x, y, z = c
    if y > 15.9 and z > 6 or y < -0.9: return True
    if x < X(0) - 0.9 or x > X(20) + 0.9: return True
    if abs(z - 6) < 1e-3 and n[2] < -0.9: return True
    if abs(z - SPLIT) < 1e-3 and n[2] > 0.9: return not (-1.2 < x < 11.2 and y < 8)  # the end wall of the mess hall is all that shows
    return False


drop_faces(rock, outside)
smooth(rock, 38)
rock['role'] = 'cave'

# ==== the cut stone =======================================================================

stone = add('stone', hull_mesh('stone', box(X(0) - 1, X(20) + 1, -1, 9, SPLIT, Z(34) + 1)))
E = 0.04  # rooms reach this far into each other, so that nothing is left between them


def hollow(points):
    cut(stone, add('tool', hull_mesh('tool', points)))


LO = -0.3
HALL = dict(x0=-1, x1=11, z0=SPLIT, z1=40)
hollow(arch(-1, 11, SPLIT - 0.1, 40, LO, 4.6, 2.4, 'z', 20))  # the mess hall
hollow(arch(11.5, 15, SPLIT - 0.1, 40, 2.6, 4.9, 1.7, 'z', 12))  # the gallery
BAYS = [(28.5, 31.75), (32.3, 35.7), (36.25, 39.5)]
for z0, z1 in BAYS:
    hollow(arch(z0, z1, 10.2, 11.5 + E, 3.5, 4.3, 0.95, 'x'))  # it looks out between piers, over a parapet
hollow(arch(13, 15, 40 - E, 42 + E, 2.6, 4.4, 0.8, 'z'))  # off the end of it...
hollow([(x, y, z) for x in (13, 15) for y, z in [(LO, 48 + E), (0, 48), (2.6, 42), (2.6, 42 - E), (5.6, 42 - E), (3.3, 48 + E)]])  # ...the coal chute
hollow(arch(13, 15, 48, 52 + E, LO, 2.3, 0.9, 'z'))
hollow(arch(5.2, 6.8, 40 - E, 42 + E, LO, 2.1, 0.8, 'z'))  # door from the mess hall to the guard post
hollow(box(3, 11, LO, 4.2, 42, 50))  # the guard post
hollow(arch(5, 7, 50 - E, 56 + E, LO, 2.3, 0.9, 'z'))  # the corridor
hollow(arch(56, 58, -9, 11 + E, LO, 2.3, 0.9, 'x'))  # the passage along the cells
hollow(arch(-9, -7, 56 + E, 66, LO, 2.3, 0.9, 'z'))  # the side corridor
hollow(arch(11, 17, 52, 58, LO, 2.3, 1.5, 'z', 16))  # the store room
hollow(box(-7, 3, LO, 4, 60, 66))  # the wizard's cell and the peddler's
hollow(box(-1, 1, LO, 2.6, 58 - E, 60 + E))  # its doorway
hollow(box(5, 9, LO, 3.2, 60, 66))  # the old prisoner's
hollow(box(5, 7, LO, 3.2, 58 - E, 60 + E))


def outside_stone(c, n):
    x, y, z = c
    return y > 8.9 or y < -0.9 or x < X(0) - 0.9 or x > X(20) + 0.9 or z > Z(34) + 0.9 or z < SPLIT + 1e-3


drop_faces(stone, outside_stone)
smooth(stone, 30)
stone['role'] = 'stone'

# ---- dressing: everything that catches the light on a plain wall --------------------------

# Two lots of it, because the game inks them differently: the ribs and mouldings
# that give a room its shape, and the odd block or flagstone, drawn faintly.
ribs, bricks = bmesh.new(), bmesh.new()
walls = tree_of(rock, stone)


def block(o, u, v, w, h, up, inset=0.045, jitter=0.0, trim=None):
    """A dressed stone standing `up` out of a wall: o = its middle on the wall, u and v = along and up it (game space)."""
    trim = bricks if trim is None else trim
    u, v = Vector(u).normalized(), Vector(v).normalized()
    n = u.cross(v).normalized()
    o = Vector(o)
    back, face = [], []
    for su, sv in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        j = Vector((rng.uniform(-jitter, jitter), rng.uniform(-jitter, jitter)))
        back.append(o + u * (su * w / 2 + j.x) + v * (sv * h / 2 + j.y) - n * 0.01)
        face.append(o + u * (su * (w / 2 - inset) + j.x) + v * (sv * (h / 2 - inset) + j.y) + n * up)
    b = [trim.verts.new(B(*p)) for p in back]
    f = [trim.verts.new(B(*p)) for p in face]
    trim.faces.new(f)
    for i in range(4):
        k = (i + 1) % 4
        trim.faces.new((b[i], b[k], f[k], f[i]))


def courses(origin, u, length, height, seed, thick=0.42, long=0.95, amount=0.5, base=0.0):
    """Suggest stonework on a wall: here and there, a few blocks of it. (All of it would be noise.)"""
    u = Vector(u)
    n = u.cross(Vector((0, 1, 0)))
    o = Vector(origin)
    r = 0
    while base + (r + 1) * thick <= height:
        s = -0.5 * long if r % 2 else 0.0
        while s < length:
            w = long * (0.8 + 0.4 * noise.random())
            a, b = max(0, s), min(length, s + w)
            s += w
            if b - a < 0.3: continue
            m, y = (a + b) / 2, base + (r + 0.5) * thick
            if noise.noise(Vector((m * 0.55 + seed * 7.3, y * 0.8, seed * 3.1))) < 0.5 - amount * 0.42: continue
            # only where there is wall behind all of it
            ok = True
            for da, dy in ((-0.48, -0.46), (0.48, -0.46), (-0.48, 0.46), (0.48, 0.46)):
                p = o + u * (m + da * (b - a)) + Vector((0, y + dy * thick, 0))
                hit = cast(walls, tuple(p + n * 0.3), tuple(-n), 0.5)
                if not hit or abs(hit[2] - 0.3) > 0.03: ok = False
            if ok: block(tuple(o + u * m + Vector((0, y, 0))), tuple(u), (0, 1, 0), b - a - 0.02, thick - 0.02, 0.035)
        r += 1


def sweep(path, along, width, depth, trim=None):
    """A moulding of square section run along a wall: path = [(point on the wall, direction out of it)]."""
    trim = ribs if trim is None else trim
    along = Vector(along)
    prev = None
    for p, out in path:
        p, out = Vector(p), Vector(out)
        q = [p - along * width / 2 - out * 0.02, p - along * width / 2 + out * depth, p + along * width / 2 + out * depth, p + along * width / 2 - out * 0.02]
        q = [trim.verts.new(B(*v)) for v in q]
        if prev:
            for i in range(3): trim.faces.new((prev[i], prev[i + 1], q[i + 1], q[i]))
        prev = q


def rib(a0, a1, at, spring, rise, axis, width=0.4, depth=0.14, floor=0.0, stones=16):
    """An arch standing out of a vault, on two pilasters with a plain base and cap."""
    mid, half = (a0 + a1) / 2, (a1 - a0) / 2
    along = (0, 0, 1) if axis == 'z' else (1, 0, 0)
    point = (lambda a, y: (a, y, at)) if axis == 'z' else (lambda a, y: (at, y, a))
    out = lambda a, y: tuple(Vector(point(a, y)) - Vector(point(0, 0)))
    if axis == 'z': out = lambda a, y: (a, y, 0)
    else: out = lambda a, y: (0, y, a)
    path = [(point(a0, floor), out(1, 0)), (point(a0, spring), out(1, 0))]
    for i in range(1, stones):
        t = math.pi * (1 - i / stones)
        path.append((point(mid + half * math.cos(t), spring + rise * math.sin(t)), tuple(Vector(out(-math.cos(t) * rise, -math.sin(t) * half)).normalized())))
    path += [(point(a1, spring), out(-1, 0)), (point(a1, floor), out(-1, 0))]
    if axis == 'z': path.reverse()
    sweep(path, along, width, depth)
    for side in (-1, 1):  # cap and base
        a = mid + side * half
        for y, h, more in ((spring - 0.08, 0.16, 0.07), (floor + 0.12, 0.24, 0.06)):
            v = Vector((0, 1, 0))
            u = v.cross(Vector(out(-side, 0))).normalized()
            block(point(a, y), tuple(u), tuple(v), width + more * 2, h, depth + more, 0.03, trim=ribs)


# the mess hall: ribs carried on pilasters, and a string course where the vault springs
for z in (30.1, 34, 37.9):
    rib(-1, 11, z, 4.6, 2.4, 'z', 0.55, 0.22)
for z0, z1 in ((28, 40),):
    z = z0
    while z < z1:
        block((-1, 4.45, 34), (0, 0, -1), (0, 1, 0), 12, 0.2, 0.12, 0.03, trim=ribs)
        block((11, 2.5, 34), (0, 0, 1), (0, 1, 0), 12, 0.24, 0.14, 0.03, trim=ribs)
        block((11, 3.44, 34), (0, 0, 1), (0, 1, 0), 12, 0.16, 0.1, 0.03, trim=ribs)  # the parapet's coping
        break
courses((-1, 0, 40), (0, 0, -1), 12, 4.3, 1, amount=0.55)
courses((11, 0, 28), (0, 0, 1), 12, 2.3, 2, amount=0.6)
courses((-1, 0, 28), (1, 0, 0), 12, 4.6, 3, amount=0.7)
courses((11, 0, 40), (-1, 0, 0), 12, 4.6, 4, amount=0.5)
for z0, z1 in BAYS:  # the piers' arches
    mid, half = (z0 + z1) / 2, (z1 - z0) / 2 + 0.12
    sweep([((11, 4.3 + 1.07 * math.sin(t), mid - half * math.cos(t)), (-1, 0, 0)) for t in (math.pi * i / 14 for i in range(15))], (0, 1, 0), 0.16, 0.07)
# doors and corridors
rib(5.2, 6.8, 40.05, 2.1, 0.8, 'z', 0.3, 0.1)
rib(5.2, 6.8, 41.95, 2.1, 0.8, 'z', 0.3, 0.1)
for z in (50.2, 52.1, 54, 55.8):
    rib(5, 7, z, 2.3, 0.9, 'z', 0.34, 0.12)
for x in (-6.8, -4.4, -1.6, 1.6, 4.4, 7.6, 10.8):
    rib(56, 58, x, 2.3, 0.9, 'x', 0.34, 0.12)
for z in (59.2, 62, 64.8):
    rib(-9, -7, z, 2.3, 0.9, 'z', 0.34, 0.12)
for z in (52.2, 55, 57.8):
    rib(11, 17, z, 2.3, 1.5, 'z', 0.4, 0.14)
rib(13, 15, 48.2, 2.3, 0.9, 'z', 0.34, 0.1)
for (o, u, length, h, amount) in [
    ((7, 0, 50), (0, 0, 1), 6, 2.3, 0.35), ((5, 0, 56), (0, 0, -1), 6, 2.3, 0.35),
    ((-9, 0, 58), (1, 0, 0), 20, 2.3, 0.4), ((11, 0, 56), (-1, 0, 0), 20, 2.3, 0.4),
    ((-9, 0, 66), (0, 0, -1), 10, 2.3, 0.4), ((-7, 0, 58), (0, 0, 1), 8, 2.3, 0.3),
    ((3, 0, 50), (0, 0, -1), 8, 4.0, 0.5), ((11, 0, 42), (0, 0, 1), 8, 4.0, 0.5),
    ((3, 0, 42), (1, 0, 0), 8, 4.0, 0.5), ((11, 0, 50), (-1, 0, 0), 8, 4.0, 0.5),
    ((17, 0, 52), (0, 0, 1), 6, 2.3, 0.5), ((17, 0, 58), (-1, 0, 0), 6, 2.3, 0.5), ((11, 0, 52), (1, 0, 0), 6, 3.2, 0.5),
    ((3, 0, 66), (-1, 0, 0), 5.6, 3.8, 0.5), ((3, 0, 60), (0, 0, 1), 6, 3.8, 0.5), ((-2.6, 0, 60), (1, 0, 0), 5.6, 3.8, 0.45),
    ((-7, 0, 60), (1, 0, 0), 3.6, 3.8, 0.4), ((-3.4, 0, 66), (-1, 0, 0), 3.6, 3.8, 0.5),
    ((5, 0, 66), (0, 0, -1), 6, 3, 0.4), ((9, 0, 60), (0, 0, 1), 6, 3, 0.4), ((9, 0, 66), (-1, 0, 0), 4, 3, 0.5),
    ((15, 2.6, 40), (0, 0, -1), 0.0, 2, 0.4), ((15, 2.6, 28), (0, 0, 1), 0.0, 2, 0.4),
]:
    courses(o, u, length, h, hash(o) % 97, amount=amount)
courses((15, 2.6, 28), (0, 0, 1), 12, 2.2, 40, amount=0.5)
# flagstones, where feet have not worn the dirt over them
for x0, x1, z0, z1, some in [(-1, 11, 28, 40, 0.28), (3, 11, 42, 50, 0.28), (5, 7, 50, 56, 0.4), (-9, 11, 56, 58, 0.36), (-9, -7, 58, 66, 0.36), (11, 17, 52, 58, 0.28), (11.5, 15, 28, 40, 0.3)]:
    y = 2.6 if x0 == 11.5 else 0.0
    z = z0
    row = 0
    while z < z1 - 0.3:
        d = min(0.95, z1 - z)
        x = x0 - (0.5 if row % 2 else 0)
        while x < x1:
            w = rng.uniform(0.8, 1.3)
            a, b = max(x0, x), min(x1, x + w)
            x += w
            if b - a > 0.4 and noise.noise(Vector((a * 0.5, 5, z * 0.5))) > 0.55 - some * 0.7:
                block(((a + b) / 2, y + 0.004, z + d / 2), (1, 0, 0), (0, 0, -1), b - a - 0.03, d - 0.03, 0.012, 0.03, 0.02)
        z += d
        row += 1

for name, trim in (('ribs', ribs), ('bricks', bricks)):
    me = bpy.data.meshes.new(name)
    trim.to_mesh(me)
    trim.free()
    ob = add(name, me)
    smooth(ob, 30)
    ob['role'] = name

# ==== things ================================================================================

solid = tree_of(rock, stone)
def roof(x, z, y=1.0):
    hit = cast(solid, (x, y, z), (0, 1, 0))
    return hit[0][1] if hit else 4.0


def stalactite(x, z, length, r, kind='stalactite', **info):
    """Hung from the roof by its root: a few tapering lengths, each a little off true."""
    top = roof(x, z)
    pieces, y, cx, cz = [], 0.35, 0, 0
    n = 3 if length > 1.2 else 2
    for i in range(n):
        a, b = i / n, (i + 1) / n
        ra, rb = r * (1 - a) ** 0.8, r * (1 - b) ** 0.8
        y1 = -length * b
        nx, nz = cx + rng.uniform(-0.1, 0.1) * r, cz + rng.uniform(-0.1, 0.1) * r
        pieces.append(ring(rng, ra * (1.25 if i == 0 else 1.05), y, 7, 0.2, cx, cz) + (ring(rng, rb, y1, 6, 0.2, nx, nz) if rb > 0.04 else [(nx, y1, nz)]))
        y, cx, cz = y1 + 0.02, nx, nz
    return prop(kind, (x, top, z), pieces, **info)


def stalagmite(x, z, height, r):
    pieces, y, cx, cz = [], -0.25, 0, 0
    n = 3 if height > 1 else 2
    for i in range(n):
        a, b = i / n, (i + 1) / n
        ra, rb = r * (1 - a) ** 0.7, r * (1 - b) ** 0.7
        nx, nz = cx + rng.uniform(-0.12, 0.12) * r, cz + rng.uniform(-0.12, 0.12) * r
        pieces.append(ring(rng, ra * 1.08, y, 7, 0.2, cx, cz) + (ring(rng, rb, height * b, 6, 0.2, nx, nz) if rb > 0.04 else [(nx, height * b, nz)]))
        y, cx, cz = height * b - 0.02, nx, nz
    return prop('stalagmite', (x, 0, z), pieces)


def column(x, z, r):
    """Where the two have met."""
    top = roof(x, z) + 0.4
    waist = 0.42
    ys = [-0.3, top * 0.16, top * 0.45, top * 0.75, top]
    rs = [r * 1.35, r * 0.85, r * waist, r * 0.75, r * 1.5]
    off = [(rng.uniform(-0.15, 0.15) * r, rng.uniform(-0.15, 0.15) * r) for _ in ys]
    rings = [(ys[i], rs[i], off[i]) for i in range(5)]
    pieces = [ring(rng, a[1], a[0] - 0.01, 8, 0.15, *a[2]) + ring(rng, b[1], b[0] + 0.01, 8, 0.15, *b[2]) for a, b in zip(rings, rings[1:])]
    return prop('column', (x, 0, z), pieces)


def boulder(x, z, s):
    pts = [(a, b + s * 0.42, c) for a, b, c in lump(rng, s, s * 0.75, s * 0.9, 16, 0.28)]
    return prop('boulder', (x, 0, z), [pts])


nest = (X(16), Z(8))
for dx, dz, length, r in [(0.2, -0.2, 3.4, 0.6), (-1.1, 0.9, 2.8, 0.48), (1.2, 0.8, 3.0, 0.52), (3.1, -2.2, 2.2, 0.38), (-4.4, 1.8, 2.5, 0.42)]:
    stalactite(nest[0] + dx, nest[1] + dz, length, r, rotten=1)
for x, z, length, r in [(X(12), Z(6), 1.8, 0.35), (X(13) + 0.6, Z(9), 1.3, 0.28), (X(11), Z(8), 1.5, 0.3), (X(15), Z(5) + 0.8, 1.4, 0.3), (X(17), Z(6), 1.7, 0.3), (X(14), Z(7), 2.4, 0.4), (X(12) + 0.8, Z(7) + 0.5, 1.1, 0.22),
                         (X(4), Z(9), 1.3, 0.28), (X(5), Z(10) - 0.4, 1.9, 0.34), (X(3) + 0.9, Z(10), 1.0, 0.22), (X(5) + 0.6, Z(11) - 0.3, 1.2, 0.25), (X(4) + 0.7, Z(10) + 0.6, 0.8, 0.18), (X(6), Z(10) - 0.2, 1.1, 0.24),
                         (X(8), Z(9), 0.6, 0.16), (X(7), Z(9) + 0.3, 0.5, 0.14), (X(4) + 0.2, Z(6), 0.6, 0.15), (X(8) + 0.5, Z(3), 0.6, 0.15), (X(12), Z(3), 0.7, 0.16), (X(15) + 0.5, 2.2, 0.8, 0.2), (X(15) - 0.6, 1.4, 0.6, 0.16)]:
    stalactite(x, z, length, r)
for x, z, h, r in [(X(12) - 0.4, Z(5) + 0.6, 1.3, 0.4), (X(17) + 0.4, Z(6) - 0.4, 1.6, 0.42), (X(18) - 0.2, Z(8), 1.1, 0.35), (X(13), Z(10) + 0.3, 0.9, 0.3), (X(14) + 0.8, Z(5), 0.8, 0.28), (X(10) + 0.2, Z(7) - 0.4, 1.0, 0.32),
                   (X(3) - 0.4, Z(10) + 0.8, 1.2, 0.32), (X(6) + 1.3, Z(11) - 0.2, 0.8, 0.26), (X(3) + 0.3, Z(9) - 0.2, 0.7, 0.24), (X(6) + 0.8, Z(10) + 0.9, 0.9, 0.28)]:
    stalagmite(x, z, h, r)
for x, z, r in [(X(13) - 0.2, Z(7) + 0.2, 0.75), (X(17) - 0.2, Z(5) + 1.4, 0.6), (X(11) + 0.6, Z(9) + 1.3, 0.5), (X(3) + 1.9, Z(9) - 0.5, 0.4)]:
    column(x, z, r)
for x, z, s in [(X(3) - 0.5, Z(11) - 0.2, 0.6), (X(6) + 0.6, Z(11), 0.5), (X(5) - 0.4, Z(12), 0.4), (X(9) + 0.2, Z(9) + 0.9, 0.4), (X(13), Z(3) + 0.8, 0.35), (X(4) + 0.8, Z(4) + 0.4, 0.35), (X(18) - 0.6, Z(9) + 1, 0.8), (X(11) - 0.7, Z(5) + 0.8, 0.7),
                (X(16) + 0.7, Z(10) + 1.0, 0.6), (X(15) - 1.2, 1.0, 0.5), (X(15) + 1.3, 0.2, 0.7), (X(15) + 1.9, -1.2, 0.5), (X(15) - 2.2, -0.9, 0.8)]:
    boulder(x, z, s)

def mushrooms(x, z, n, size):
    """A clump of them: a tall one or two, and small ones crowding round."""
    pieces = []
    for i in range(n):
        s = size * (1 if i == 0 else rng.uniform(0.35, 0.75))
        a, d = rng.uniform(0, 6.28), 0 if i == 0 else rng.uniform(0.6, 1.1) * size * 0.8
        cx, cz, h = math.cos(a) * d, math.sin(a) * d, s * rng.uniform(1.1, 1.5)
        lx, lz = cx + rng.uniform(-0.1, 0.1) * s, cz + rng.uniform(-0.1, 0.1) * s
        pieces.append(ring(rng, s * 0.16, -0.05, 6, 0.1, cx, cz) + ring(rng, s * 0.11, h, 6, 0.1, lx, lz))
        pieces.append(ring(rng, s * 0.62, h - s * 0.08, 10, 0.06, lx, lz) + ring(rng, s * 0.52, h + s * 0.14, 10, 0.06, lx, lz) + ring(rng, s * 0.2, h + s * 0.36, 8, 0.06, lx, lz))
    return prop('mushroom', (x, 0, z), pieces)


for x, z, n, size in [(X(3) - 0.5, Z(10) + 0.2, 4, 0.5), (X(5) + 1.7, Z(11) - 0.6, 4, 0.42), (X(5) + 0.4, Z(9) - 0.7, 3, 0.36), (X(18) + 0.1, Z(9) - 0.6, 5, 0.55), (X(10) + 0.4, Z(10) - 0.6, 3, 0.4), (X(15) + 1.0, 4.6, 3, 0.3)]:
    mushrooms(x, z, n, size)
# where the cut stone was broken through into the caves, what came out of the wall is still lying about
for i in range(16):
    x, z = X(6) + rng.uniform(-2.0, 2.0), SPLIT + rng.uniform(0.2, 1.9)
    if abs(x - X(6)) < 0.75: continue
    s = rng.uniform(0.12, 0.3)
    prop('rubble', (x, 0, z), [[(a, b + s * 0.5, c) for a, b, c in lump(rng, s * 1.3, s * 0.8, s, 12, 0.2)]])
# the guard post's roof beams, let into the walls at both ends
for z in (43.4, 46, 48.6):
    prop('roof beam', (7, 3.86, z), [box(-4.15, 4.15, -0.14, 0.14, -0.13, 0.13)])
for x in (4.6, 9.4):
    prop('roof beam', (x, 4.1, 46), [box(-0.09, 0.09, -0.1, 0.08, -4.1, 4.1)])

# ---- cobwebs -------------------------------------------------------------------------------
#
# A web is a thin flat sheet, cut to fit by feeling about for what there is to
# hang it from. The threads themselves are drawn by the game (World.js), which
# only needs to know where on the sheet the hub is and which way is across and up.

bpy.context.view_layer.update()
pillars = []
for ob in bpy.data.objects:
    if ob.get('kind') in ('column', 'stalagmite'):
        me = ob.data.copy()
        me.transform(ob.matrix_world)
        pillars.append(bpy.data.objects.new('tmp', me))
everything = tree_of(rock, stone, *pillars)


def web(hub, across, up, spokes=16, ring=0.16, reach=4.0, arms=10, corner=None, into=0.3):
    """A web round a hub, in the plane of two directions, out to whatever it meets. `corner`: the sheet's outline instead, if it is known."""
    hub, u, v = Vector(hub), Vector(across).normalized(), Vector(up).normalized()
    n = u.cross(v).normalized()
    v = n.cross(u)
    if corner:
        edge = [Vector(p) - hub for p in corner]
    else:
        edge = []
        for i in range(arms):
            t = 2 * math.pi * (i + 0.35 * rng.random()) / arms
            d = u * math.cos(t) + v * math.sin(t)
            hit = cast(everything, tuple(hub), tuple(d), reach)
            edge.append(d * ((hit[2] + into) if hit else reach * 0.55))
    pts = [tuple(e + n * k) for e in edge for k in (-0.008, 0.008)]
    prop('web', tuple(hub), [pts], hub=[0.0, 0.0, 0.0], u=list(u), v=list(v), spokes=spokes, ring=ring, seed=round(rng.random() * 50, 2))


def corner_web(x, y, z, dx, dz, size=1.3, turn=None):
    """An old cobweb in the top corner of a room: a fan across the corner, hung from both walls and the ceiling."""
    c = Vector((x, y, z))
    a, b, d = c + Vector((dx * size, 0.04, -dz * 0.04)), c + Vector((-dx * 0.04, 0.04, dz * size)), c + Vector((-dx * 0.02, -size * 1.15, -dz * 0.02))
    n = (b - a).cross(d - a).normalized()
    hub = (a + b) / 2 * 0.35 + d * 0.15 + c * 0.0 + (a + b) / 2 * 0.5
    u = (b - a).normalized()
    web(tuple(hub), tuple(u), tuple(n.cross(u)), 16, 0.14, corner=[tuple(a), tuple(b), tuple(d)])


def wall_web(x, y, z, along, size=1.4):
    """The same seen flat: a quarter of a web in the angle of a wall and a ceiling, a hand's breadth off the wall."""
    c, a = Vector((x, y, z)), Vector(along)
    pts = [c - a * 0.05 + Vector((0, 0.05, 0)), c + a * size + Vector((0, 0.05, 0)), c + a * size * 0.45 + Vector((0, -size * 0.5, 0)), c - a * 0.05 + Vector((0, -size, 0))]
    web(tuple(c), tuple(a), (0, 1, 0), 32, 0.17, corner=[tuple(p) for p in pts])


# the crevice round the den is webbed right across, three times
web((X(4), 1.5, Z(8)), (1, 0, 0), (0, 1, 0.1), 16, 0.17, 3.2, 12)
web((X(4), 1.6, Z(5)), (1, 0, 0), (0, 1, -0.1), 16, 0.17, 3.2, 12)
web((X(10), 1.5, Z(3)), (0, 0, 1), (0.1, 1, 0), 16, 0.17, 3.2, 12)
# the den: sheets strung overhead and in the bays, from pillar to wall
for hub, across, up in [
    ((X(12) - 0.4, 3.6, Z(7)), (0.9, 0, 0.5), (0, 1, 0.2)), ((X(17) + 0.4, 3.9, Z(7)), (0.5, 0.1, 0.9), (0.1, 1, 0)), ((X(15), 4.8, Z(6)), (1, 0.1, -0.2), (0, 0.9, 0.5)),
    ((X(18) - 0.2, 2.2, Z(10) + 0.2), (1, 0, -0.6), (0, 1, 0)), ((X(11) - 1.0, 2.8, Z(6) - 0.8), (0.7, 0, -0.7), (0, 1, 0)),
]:
    web(hub, across, up, 16, 0.2, 3.2, 9)
web((X(3) - 0.3, 2.4, Z(9) + 0.2), (0.7, 0, -0.7), (0, 1, 0), 16, 0.17, 2.6, 9)
web((X(15) + 0.2, 2.7, Z(2)), (1, 0, 0.2), (0, 1, 0.5), 16, 0.17, 1.8, 9)
# neglected corners of the cut stone
for c in [(-1, 4.5, 28, 1, 1), (-1, 4.5, 40, 1, -1), (3, 4.2, 42, 1, 1), (11, 4.2, 50, -1, -1), (3, 4.2, 50, 1, -1), (9, 3.2, 66, -1, -1), (5, 3.2, 66, 1, -1), (3, 4, 66, -1, -1), (-7, 4, 66, 1, -1), (15, 5.0, 28, -1, 1)]:
    corner_web(*c, size=rng.uniform(1.1, 1.7))
wall_web(-0.95, 4.4, 28.06, (1, 0, 0), 1.9)
wall_web(10.95, 4.15, 42.06, (-1, 0, 0), 1.5)
wall_web(3.06, 4.15, 49.9, (0, 0, -1), 1.4)
wall_web(16.9, 2.3, 57.94, (-1, 0, 0), 1.2)
wall_web(-8.94, 2.3, 65.9, (0, 0, -1), 1.2)


def cocoon(x, z, drop, size):
    """Something that came this way before, wrapped up and hung from the roof by a thread."""
    top = roof(x, z)
    drop = min(drop, top - 0.5)
    t = 0.022
    body = [(a, b - drop, c) for a, b, c in lump(rng, size * 0.42, size, size * 0.4, 22, 0.12)]
    foot = [(a * 0.5, b * 0.5 - drop - size * 0.85, c * 0.5) for a, b, c in lump(rng, size * 0.4, size * 0.5, size * 0.4, 12, 0.15)]
    prop('cocoon', (x, top, z), [box(-t, t, -drop + size * 0.8, 0.3, -t, t), body, foot])


for x, z, drop, size in [(X(17) + 0.3, Z(9) + 0.2, 5.2, 0.75), (X(18) - 0.7, Z(7), 4.4, 0.6), (X(13) + 0.9, Z(5) + 0.6, 3.2, 0.55), (X(12) - 0.2, Z(9) + 0.9, 3.4, 0.7), (X(15) + 0.4, Z(10) + 0.2, 3.3, 0.5), (X(11) - 0.2, Z(7) + 0.5, 4.4, 0.45), (X(6) + 0.5, Z(3) - 0.35, 1.2, 0.42)]:
    cocoon(x, z, drop, size)
for ob in pillars:
    bpy.data.objects.remove(ob, do_unlink=True)

print('roof over the nest', round(roof(*nest), 2), ' pool', round(roof(X(4), Z(10)), 2))
export(os.path.join(ROOT, 'src/level/escape.art.json'))
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(HERE, 'escape.blend'), compress=True)

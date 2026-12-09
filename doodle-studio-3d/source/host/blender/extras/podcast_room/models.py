"""Podcast room pieces: a racing-style gaming chair sized for Bunny, a floor boom-arm podcast mic,
three doodle posters, a leafy floor plant, a globe lamp, a toy robot figure, a low sideboard with a
mushroom lamp, and a round rug.

Sizes here are the size the piece has in the set (metres, Bunny is 1.02 m). The builder stores
meshes at size / WORLD with the object scaled by WORLD, like every other library piece. Bunny sits at
the origin facing -y, so the chair and mic are modelled around him: SEAT_Z is the top of the seat
cushion and BACK_Y where the backrest's front face meets it.
"""
import math

from kit import Piece

M = {}
SEAT_Z = 0.40          # top of the seat cushion
SEAT_Y = 0.06          # seat cushion centre (front edge at SEAT_Y - 0.28)
BACK_Y = 0.27          # backrest front face at seat height
RECLINE = 22.0         # backrest lean (degrees); keeps Bunny's big head clear of it
MOUTH_Z = 0.75         # Bunny's mouth when seated (root at SEAT_Z - 0.106)


def model(fn):
    M[fn.__name__] = fn
    return fn


# ------------------------------------------------------------------ the chair
@model
def gaming_chair():
    p = Piece('gaming_chair')
    # five-star base on casters, gas lift
    for i in range(5):
        a = math.radians(i * 72 + 90)
        p.tube([(0, SEAT_Y, 0.075), (math.cos(a) * 0.3, SEAT_Y + math.sin(a) * 0.3, 0.06)], 0.022)
        p.sphere(0.038, math.cos(a) * 0.3, SEAT_Y + math.sin(a) * 0.3, 0.038, mat='i')
    p.cyl(0.06, 0.05, 0, SEAT_Y, 0.05, seg=20)
    p.cyl(0.03, 0.2, 0, SEAT_Y, 0.1, seg=16, mat='i')
    p.box(0.3, 0.28, 0.04, 0, SEAT_Y, 0.27, bevel=0.015, seg=2)              # tilt plate
    # seat: one soft cushion (no separate bolsters: overlapping parts drew broken seam strokes)
    p.box(0.62, 0.56, 0.1, 0, SEAT_Y, SEAT_Z - 0.1, bevel=0.045, seg=3)
    # backrest: reclined, wider at the shoulders, with the two "wings" at the top
    t = math.tan(math.radians(RECLINE))
    H = 0.86                                                    # backrest height along its lean
    cz = SEAT_Z - 0.02
    back_pts = [(-0.3, 0.0), (0.3, 0.0), (0.33, 0.42), (0.4, 0.62), (0.4, 0.78), (0.34, H), (-0.34, H), (-0.4, 0.78), (-0.4, 0.62), (-0.33, 0.42)]
    # the prism is drawn in x-z and extruded along y; lean it back by RECLINE about its base
    p.prism([(x, z) for x, z in back_pts], 0.12, y=BACK_Y + 0.06, z=cz)
    _lean(p, BACK_Y, cz)
    # racing stripes (ink) down the backrest, and an ink belt-slot pair under the wings
    for s in (-1, 1):
        p.prism([(s * 0.2, 0.06), (s * 0.26, 0.06), (s * 0.27, 0.74), (s * 0.21, 0.74)], 0.012, y=BACK_Y - 0.002, z=cz, mat='i')
        _lean(p, BACK_Y, cz)
        p.prism([(s * 0.06 - 0.03, 0.7), (s * 0.06 + 0.03, 0.7), (s * 0.06 + 0.03, 0.75), (s * 0.06 - 0.03, 0.75)], 0.012, y=BACK_Y - 0.002, z=cz, mat='i')
        _lean(p, BACK_Y, cz)
    # armrests on posts
    for s in (-1, 1):
        p.box(0.035, 0.05, 0.2, s * 0.355, SEAT_Y + 0.02, SEAT_Z - 0.06, mat='i')
        p.box(0.09, 0.34, 0.045, s * 0.36, SEAT_Y - 0.02, SEAT_Z + 0.14, bevel=0.02, seg=2)
    return p


def _lean(p, y0, z0):
    """Lean the part just added back by RECLINE about the line (y0, z0) along x."""
    from mathutils import Matrix
    bm = p.bm
    grp = bm.faces.layers.int.get('dsl_group')
    g = p.g - 1
    vs = {v for f in bm.faces if f[grp] == g for v in f.verts}
    M_ = Matrix.Translation((0, y0, z0)) @ Matrix.Rotation(math.radians(-RECLINE), 4, 'X') @ Matrix.Translation((0, -y0, -z0))
    for v in vs:
        v.co = M_ @ v.co


# ------------------------------------------------------------------ the mic
@model
def boom_mic():
    """Floor boom stand at Bunny's front right; the mic hangs at chin height, to the side of his
    mouth, tipped toward it. Never in front of the mouth or the eyes."""
    p = Piece('boom_mic')
    bx, by = 0.55, -0.5
    p.cyl(0.16, 0.03, bx, by, 0, seg=24)                              # weighted base
    p.cyl(0.018, 0.6, bx, by, 0.03, seg=12, mat='i')                  # pole
    p.cyl(0.03, 0.04, bx, by, 0.62, seg=12)                          # clutch
    mx, my, mz = 0.16, -0.43, MOUTH_Z - 0.2                             # mic body bottom
    p.tube([(bx, by, 0.64), (0.42, -0.47, 0.6), (mx + 0.08, my - 0.01, mz + 0.03)], 0.016, mat='i')   # boom arm
    p.torus(0.055, 0.009, mx, my, mz + 0.06, seg=20, seg2=6, mat='i')   # shock mount ring
    p.tube([(mx + 0.055, my, mz + 0.06), (mx + 0.08, my - 0.01, mz + 0.03)], 0.01, mat='i')
    # mic: body + rounded grille, tipped 12 degrees toward the mouth
    p.cyl(0.042, 0.11, mx, my, mz, seg=20, rx=12)
    p.sphere(0.044, mx, my + 0.024, mz + 0.13, sz=1.2, seg=20)
    p.torus(0.043, 0.006, mx, my + 0.019, mz + 0.1, seg=20, seg2=4, mat='i', rx=12)   # grille band
    return p


# ------------------------------------------------------------------ wall posters
def _poster(name, w, h):
    p = Piece(name)
    p.box(w, 0.012, h, 0, -0.006, 0)                                   # paper
    b = 0.018
    for x0, z0, ww, hh in ((-w / 2, 0, b, h), (w / 2 - b, 0, b, h), (-w / 2, 0, w, b), (-w / 2, h - b, w, b)):
        p.box(ww, 0.006, hh, x0 + ww / 2, -0.015, z0, mat='i')         # ink frame
    p['place'] = 'wall'
    return p


@model
def poster_sun():
    w, h = 0.5, 0.7
    p = _poster('poster_sun', w, h)
    cz = h * 0.6
    p.cyl(0.1, 0.006, 0, -0.016, cz, rx=90, seg=28, mat='i')
    p.cyl(0.075, 0.006, 0, -0.019, cz, rx=90, seg=28)
    for i in range(10):
        a = math.radians(i * 36)
        p.box(0.022, 0.006, 0.06, 0.15 * math.sin(a), -0.016, cz + 0.15 * math.cos(a) - 0.03, ry=-i * 36, mat='i')
    p.box(w * 0.7, 0.006, 0.022, 0, -0.016, h * 0.17, mat='i')        # horizon line
    return p


@model
def poster_bolt():
    w, h = 0.52, 0.74
    p = _poster('poster_bolt', w, h)
    bolt = [(-0.04, 0.62), (0.1, 0.62), (0.02, 0.42), (0.11, 0.42), (-0.08, 0.12), (-0.01, 0.34), (-0.1, 0.34)]
    p.prism(bolt, 0.006, y=-0.016, mat='i')
    return p


@model
def poster_waves():
    w, h = 0.44, 0.6
    p = _poster('poster_waves', w, h)
    for k, z in enumerate((0.16, 0.28, 0.4)):
        pts = [(-0.17 + i * 0.034, -0.018, z + 0.025 * math.sin(i * 1.2 + k)) for i in range(11)]
        p.tube(pts, 0.011, mat='i', seg=6)
    p.sphere(0.04, 0.1, -0.017, 0.5, sy=0.2, mat='i', seg=14)         # a little moon
    return p


# ------------------------------------------------------------------ dressing
@model
def leafy_plant():
    """Tall floor plant: a pot and long, separate paddle leaves on their own stems, fanned out so
    each leaf reads on its own (never a merged ball of foliage)."""
    p = Piece('leafy_plant')
    p.lathe([(0, 0), (0.13, 0), (0.17, 0.32), (0.185, 0.34), (0.185, 0.37), (0, 0.37)])
    # (angle from vertical in the front plane, depth offset, stem length, leaf length, turn toward the camera)
    leaves = [(-62, 0.05, 0.4, 0.42, 20), (-34, -0.06, 0.6, 0.5, -15), (-8, 0.04, 0.8, 0.48, 10), (20, -0.05, 0.66, 0.5, -20),
              (48, 0.06, 0.5, 0.46, 15), (70, -0.02, 0.34, 0.4, -10), (-20, 0.12, 0.46, 0.4, 25)]
    for ang, dy, stem, ln, yaw in leaves:
        a = math.radians(ang)
        end = (math.sin(a) * stem, dy, 0.35 + math.cos(a) * stem)
        p.tube([(0, 0, 0.35), (end[0] * 0.45, end[1] * 0.5, 0.35 + (end[2] - 0.35) * 0.55), end], 0.009, seg=6)
        p.prism(_leaf(ln), 0.012)
        _fan_last(p, end, ang * 1.1, yaw)
        p.box(0.012, 0.016, ln * 0.8, 0, 0, ln * 0.08, mat='i')    # midrib, on both faces
        _fan_last(p, end, ang * 1.1, yaw)
    return p


def _leaf(L, n=28):
    """A long paddle leaf outline (x-z, stem at the origin, tip at z = L), widest past the middle."""
    pts = []
    for i in range(n):
        t = 2 * math.pi * i / n
        z = 0.5 * L * (1 - math.cos(t))
        u = z / L
        x = 0.36 * L * math.sin(t) * (0.35 + 0.65 * math.sin(math.pi * u ** 0.8))
        pts.append((x, z))
    return pts


def _fan_last(p, at, ang, yaw):
    """Move the part just added (upright in x-z, facing the camera) to `at`, leaning `ang` degrees
    sideways in the front plane and turned `yaw` degrees, so every leaf shows its face."""
    from mathutils import Matrix
    bm = p.bm
    grp = bm.faces.layers.int.get('dsl_group')
    g = p.g - 1
    vs = {v for f in bm.faces if f[grp] == g for v in f.verts}
    M_ = Matrix.Translation(at) @ Matrix.Rotation(math.radians(yaw), 4, 'Z') @ Matrix.Rotation(math.radians(ang), 4, 'Y')
    for v in vs:
        v.co = M_ @ v.co


def _place_last(p, at, rz, tilt, twist):
    """Move the part just added (drawn at the origin, upright in x-z) to `at`, tilted out by `tilt`
    toward its heading `rz`, and turned by `twist` about its own axis."""
    from mathutils import Matrix
    bm = p.bm
    grp = bm.faces.layers.int.get('dsl_group')
    g = p.g - 1
    vs = {v for f in bm.faces if f[grp] == g for v in f.verts}
    M_ = (Matrix.Translation(at) @ Matrix.Rotation(math.radians(rz), 4, 'Z') @ Matrix.Rotation(math.radians(-tilt), 4, 'X')
          @ Matrix.Rotation(math.radians(twist), 4, 'Z'))
    for v in vs:
        v.co = M_ @ v.co


@model
def globe_lamp():
    p = Piece('globe_lamp')
    p.cyl(0.11, 0.03, 0, 0, 0, seg=24, mat='i')
    p.sphere(0.24, 0, 0, 0.27, seg=28)
    p.torus(0.241, 0.006, 0, 0, 0.27, seg=40, seg2=4, mat='i')        # seam line
    return p


@model
def robot_figure():
    """A chunky toy robot statue (collectible), standing on a plinth."""
    p = Piece('robot_figure')
    p.box(0.46, 0.36, 0.08, 0, 0, 0, bevel=0.02, seg=2)                         # plinth
    for s in (-1, 1):
        p.box(0.13, 0.15, 0.08, s * 0.1, -0.02, 0.08, bevel=0.025, seg=2, mat='i')  # feet
        p.box(0.1, 0.11, 0.42, s * 0.1, 0, 0.16, bevel=0.03, seg=2)                 # legs
        p.box(0.09, 0.1, 0.4, s * 0.25, 0, 0.6, bevel=0.035, seg=2, ry=s * 8)       # arms
        p.sphere(0.06, s * 0.27, 0, 0.58, seg=14, mat='i')                          # hands
    p.box(0.42, 0.26, 0.4, 0, 0, 0.56, bevel=0.06, seg=3)                           # torso
    p.box(0.18, 0.01, 0.12, 0, -0.13, 0.7, mat='i')                                 # chest panel
    p.box(0.3, 0.24, 0.24, 0, 0, 0.98, bevel=0.06, seg=3)                           # head
    for s in (-1, 1):
        p.cyl(0.035, 0.012, s * 0.07, -0.122, 1.1, rx=90, seg=16, mat='i')          # eyes
    p.cyl(0.008, 0.12, 0, 0, 1.22, seg=8, mat='i')                                  # antenna
    p.sphere(0.03, 0, 0, 1.35, seg=12)
    return p


@model
def sideboard():
    p = Piece('sideboard')
    p.box(1.1, 0.38, 0.46, 0, 0, 0.08, bevel=0.025, seg=2)
    for x in (-0.48, 0.48):
        for y in (-0.14, 0.14):
            p.cyl(0.018, 0.08, x, y, 0, r2=0.012, mat='i')
    p.box(0.012, 0.01, 0.36, 0, -0.19, 0.13, mat='i')                               # door split
    for x in (-0.06, 0.06):
        p.cyl(0.014, 0.02, x, -0.2, 0.33, rx=90, seg=10, mat='i')                  # knobs
    return p


@model
def mushroom_lamp():
    p = Piece('mushroom_lamp')
    p.lathe([(0, 0), (0.07, 0), (0.07, 0.015), (0.03, 0.03), (0.035, 0.2), (0, 0.2)])
    p.lathe([(0, 0.17), (0.17, 0.18), (0.15, 0.24), (0.09, 0.3), (0, 0.32)])
    return p


@model
def skirting():
    """A skirting board along the back wall: the floor line always reads behind the furniture."""
    p = Piece('skirting')
    p.box(5.98, 0.04, 0.08, 0, -0.02, 0)
    return p


@model
def round_rug():
    p = Piece('round_rug')
    p.cyl(1.0, 0.012, 0, 0, 0, seg=56)
    p.torus(0.82, 0.008, 0, 0, 0.013, seg=56, seg2=4, mat='i')
    return p


@model
def toy_duck():
    """A rubber duck: tabletop toy."""
    p = Piece('toy_duck')
    p.sphere(0.075, 0, 0, 0.06, sx=1.25, sy=1.0, sz=0.8, seg=20)
    p.sphere(0.05, -0.05, 0, 0.15, seg=18)
    p.cyl(0.022, 0.05, -0.1, 0, 0.145, r2=0.006, ry=-90, seg=10, mat='i')       # beak
    for s in (-1, 1):
        p.sphere(0.008, -0.075, s * 0.025, 0.17, seg=8, mat='i')                # eyes
    return p


@model
def stacking_blocks():
    """Three toy blocks, stacked a little off true: tabletop toy."""
    p = Piece('stacking_blocks')
    p.box(0.11, 0.11, 0.11, 0, 0, 0, bevel=0.01, seg=2)
    p.box(0.1, 0.1, 0.1, 0.012, 0, 0.11, bevel=0.01, seg=2, rz=14)
    p.box(0.085, 0.085, 0.085, -0.008, 0, 0.21, bevel=0.01, seg=2, rz=-10)
    p.cyl(0.02, 0.004, 0, -0.056, 0.05, rx=90, seg=12, mat='i')                 # a dot on the front
    return p


@model
def mini_cactus():
    """A little potted cactus: tabletop toy."""
    p = Piece('mini_cactus')
    p.lathe([(0, 0), (0.05, 0), (0.06, 0.07), (0, 0.07)])
    p.sphere(0.035, 0, 0, 0.13, sx=1, sy=1, sz=1.8, seg=16)
    p.sphere(0.018, 0.045, 0, 0.15, sx=1, sy=1, sz=1.6, seg=12)
    return p


# ------------------------------------------------------------------ the room
# (slug, label, model, x, y, rotZ, z=0, on=True, on_top_of=None), positions in the set (metres)
WALL_Y = 3.2            # the back wall sits well behind him: depth, and a calm background (user 2026-12-09: "too busy")
ROOM = dict(name='Podcast room', kind='indoor', props=[
    ('chair', 'Gaming chair', 'gaming_chair', 0.0, 0.0, 0),
    ('mic', 'Boom mic', 'boom_mic', 0.0, 0.0, 0),
    ('skirting', 'Skirting board', 'skirting', 0.0, WALL_Y, 0, 0.015),   # its foot stroke rests just above the floor (too long for the floor rule to lift it)
    ('rug', 'Rug', 'round_rug', 0.0, 0.25, 0, 0, False),
    ('poster-1', 'Sun poster', 'poster_sun', -0.95, WALL_Y, 0, 1.35),
    ('poster-2', 'Bolt poster', 'poster_bolt', 0.0, WALL_Y, 0, 1.6, False),
    ('poster-3', 'Waves poster', 'poster_waves', 0.95, WALL_Y, 0, 1.35),
    ('plant', 'Leafy plant', 'leafy_plant', -1.45, WALL_Y - 0.4, 0),
    ('globe', 'Globe lamp', 'globe_lamp', -1.75, WALL_Y - 1.1, 0, 0, False),
    ('robot', 'Robot figure', 'robot_figure', -0.75, WALL_Y - 0.35, 12, 0, False),   # off: reads as "AI" (user)
    ('sideboard', 'Sideboard', 'sideboard', 1.1, WALL_Y - 0.22, 0),
    ('lamp', 'Mushroom lamp', 'mushroom_lamp', 1.4, WALL_Y - 0.22, 0, 0, True, 'sideboard'),
    ('duck', 'Rubber duck', 'toy_duck', 0.72, WALL_Y - 0.24, 20, 0, True, 'sideboard'),
    ('blocks', 'Toy blocks', 'stacking_blocks', 0.98, WALL_Y - 0.24, 0, 0, True, 'sideboard'),
    ('cactus', 'Mini cactus', 'mini_cactus', 1.16, WALL_Y - 0.22, 0, 0, False, 'sideboard'),
])

"""Whiteboard mode for Doodle Studio 3D (app/src/whiteboard.js, whiteboard3d.js).

shot['board'] = {at: [x, y, z] board centre (m), w, h, colour '#rrggbb', backdrop 'wall'|'set',
                 pointer null|'stick'|'laser', hand 'R'|'L' (Doodle Studio sides, R = screen right), gap (board off the wall, m),
                 images: [{i: picture number (1-based), path, start (frame, 0-based), length}]}

The board is a flat card on its wall facing the camera. What is drawn on it is not rebuilt here:
the editor paints the board (its colour, every drawing with its Build and Noise state) into
numbered PNGs, one per distinct look, and this file shows them as an image sequence whose
frame offset is keyed so every frame shows its own picture. So the render is the editor's board.

The wall and floor are mustard, with one ink line where they meet; the board's edge is one ink
line. Both are ink tubes one Bunny line wide (they stay when a look turns outlines off).

The pointer prop (a pointing stick or a laser pointer) is held in a fist grip: the handle runs
through the closed mitten, parented to the hand bone at the same spot as the editor's
(whiteboard3d.js PROPS / FIST_AT). The laser dot is a small mustard disc that a Shrinkwrap
constraint projects from inside the pointer along the beam onto the board; when the beam misses
the board it stays hidden inside the pointer.
"""
import math

import bpy
import bmesh
from mathutils import Matrix, Vector

import compat
import look
import powers

FIST_AT = 0.6
PROPS = {
    'stick': {'back': 0.06, 'front': 0.56, 'r0': 0.022, 'r1': 0.015, 'tip': 0.02},
    'laser': {'back': 0.05, 'front': 0.13, 'r0': 0.03, 'r1': 0.03, 'cap': 0.064, 'button': 0.012},
}
DOT_R, RING_R = 0.018, 0.026
CORNER = 0.035
TAG = 'ds_whiteboard'


def _hex(h):
    return look.hex_linear(h)


def _mat_image(paths_first, count, colour_hex, span=None):
    m = bpy.data.materials.new('DS_whiteboard')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Strength'].default_value = 1.0
    nt.links.new(em.outputs[0], out.inputs['Surface'])
    m.diffuse_color = _hex(colour_hex)
    if not paths_first:
        em.inputs['Color'].default_value = _hex(colour_hex)
        return m, None
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.name = 'board'
    img = bpy.data.images.load(paths_first, check_existing=False)
    img.source = 'SEQUENCE' if count > 1 else 'FILE'
    img.colorspace_settings.name = 'sRGB'
    tex.image = img
    tex.interpolation = 'Linear'
    tex.extension = 'EXTEND'
    if count > 1:
        iu = tex.image_user
        # Blender clamps the scene frame to the duration BEFORE adding the offset, so the duration
        # must cover the whole shot (not the picture count) or late frames show early pictures
        iu.frame_duration = max(count, int(span or count))
        iu.frame_start = 1
        iu.use_cyclic = False
        iu.use_auto_refresh = True
    nt.links.new(tex.outputs['Color'], em.inputs['Color'])
    return m, tex


def key_pictures(mat, tex, images, log):
    """Every frame shows its own picture: picture number = frame + offset, so the offset is keyed
    i - f at the first and last frame of each run (linear in between, a jump between runs)."""
    if tex is None or len({im['i'] for im in images}) < 2:
        return 0
    iu = tex.image_user
    path = 'nodes["%s"].image_user.frame_offset' % tex.name
    n = 0
    for im in images:
        a = int(im['start']) + 1
        b = a + max(1, int(im['length'])) - 1
        for f in ((a, b) if b > a else (a,)):
            iu.frame_offset = int(im['i']) - f
            mat.node_tree.keyframe_insert(path, frame=f)
            n += 1
    for fc in compat.fcurves(mat.node_tree):
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
    log(f'whiteboard: {len(images)} picture runs keyed ({n} keys)')
    return n


def key_tilt(pivot, tilt, log):
    """tilt: per frame [pitch, yaw] in degrees (frame 0 = Blender frame 1). Keys only where it changes."""
    if not tilt:
        return 0
    B0 = pivot.matrix_basis.copy()
    pivot.rotation_mode = 'QUATERNION'
    n, last = 0, None
    for i, (p, y) in enumerate(tilt):
        nxt = tilt[i + 1] if i + 1 < len(tilt) else None
        if last is not None and [p, y] == last and nxt == [p, y]:
            continue
        R = Matrix.Rotation(math.radians(y), 4, 'Z') @ Matrix.Rotation(math.radians(p), 4, 'X')
        pivot.matrix_basis = B0 @ R
        pivot.keyframe_insert('rotation_quaternion', frame=i + 1)
        pivot.keyframe_insert('location', frame=i + 1)
        last = [p, y]
        n += 1
    for fc in compat.fcurves(pivot):
        for kp in fc.keyframe_points:
            kp.interpolation = 'LINEAR'
    log(f'whiteboard: pointer tilt keyed on {n} frames')
    return n


def picture_at(images, frame):
    """The picture number a frame (1-based) shows, as keyed (for checks)."""
    for im in images:
        a = int(im['start']) + 1
        if a <= frame < a + max(1, int(im['length'])):
            return int(im['i'])
    return None


def _card(name, w, h):
    """A flat w x h card in x/z facing -y, UVs 0..1 (u right, v up)."""
    me = bpy.data.meshes.new(name)
    bm = bmesh.new()
    vs = [bm.verts.new((-w / 2, 0, -h / 2)), bm.verts.new((w / 2, 0, -h / 2)), bm.verts.new((w / 2, 0, h / 2)), bm.verts.new((-w / 2, 0, h / 2))]
    f = bm.faces.new(vs)
    uv = bm.loops.layers.uv.new('UVMap')
    for loop, co in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop[uv].uv = co
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    # facing -y: the camera's side
    if me.polygons[0].normal.y > 0:
        me.flip_normals()
    return me


def _rounded(w, h, r, n=6):
    pts = []
    for cx, cz, a0 in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return pts


def _tube(name, pts, radius, mat, cyclic=False):
    cu = bpy.data.curves.new(name, 'CURVE')
    cu.dimensions = '3D'
    sp = cu.splines.new('POLY')
    sp.points.add(len(pts) - 1)
    for j, p in enumerate(pts):
        sp.points[j].co = (p[0], p[1], p[2], 1.0)
    sp.use_cyclic_u = cyclic
    cu.bevel_depth = radius
    cu.bevel_resolution = 2
    cu.use_fill_caps = True
    ob = powers._link(bpy.data.objects.new(name, cu))
    ob.data.materials.append(mat)
    ob[TAG] = 1
    return ob


def _flat(name, w, h, at, mat):
    ob = powers._link(bpy.data.objects.new(name, _card(name, w, h)))
    ob.location = at
    ob.data.materials.append(mat)
    ob[TAG] = 1
    ob['dsl_seat'] = 1      # the scene rules leave it where it is (no tidy, no sliver hiding)
    return ob


# ---------------------------------------------------------------- the pointer
def _cyl(bm, r0, r1, y0, y1, seg=20):
    """A closed tapered cylinder along +y from y0 (radius r0) to y1 (radius r1)."""
    ret = bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=seg, radius1=r0, radius2=r1, depth=y1 - y0)
    M = Matrix.Translation((0, (y0 + y1) / 2, 0)) @ Matrix.Rotation(-math.pi / 2, 4, 'X')
    bmesh.ops.transform(bm, matrix=M, verts=ret['verts'])
    return ret


def _sphere(bm, r, at):
    ret = bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=r)
    bmesh.ops.transform(bm, matrix=Matrix.Translation(at), verts=ret['verts'])
    return ret


def build_prop(kind, mats):
    P = PROPS[kind]
    parts = []
    bm = bmesh.new()
    _cyl(bm, P['r0'], P['r1'], -P['back'], P['front'])
    me = bpy.data.meshes.new('DS_pointer_' + kind)
    bm.to_mesh(me)
    bm.free()
    body = bpy.data.objects.new('DS_pointer_' + kind, me)
    body.data.materials.append(mats['mustard'])
    parts.append(body)
    bm = bmesh.new()
    if kind == 'stick':
        _sphere(bm, P['tip'], (0, P['front'], 0))
    else:
        cap = P['cap'] / 2 + 0.002
        _cyl(bm, cap, cap, P['front'] - 0.03, P['front'])
        _sphere(bm, P['button'], (0, P['front'] - 0.06, P['r0'] * 0.9))
    me = bpy.data.meshes.new('DS_pointer_' + kind + '_ink')
    bm.to_mesh(me)
    bm.free()
    ink = bpy.data.objects.new('DS_pointer_' + kind + '_ink', me)
    ink.data.materials.append(mats['ink'])
    parts.append(ink)
    for ob in parts:
        powers._link(ob)
        for p in ob.data.polygons:
            p.use_smooth = True
        ob[TAG] = 1
    return body, parts


def hold_matrix(arm, bone_name):
    """Rest-pose frame of the hold in the armature's space: origin at the fist (60% down the hand
    bone), y along the hand (wrist to fingertips), x across it (level), z = x cross y."""
    b = arm.data.bones.get(bone_name)
    if b is None:
        return None
    head, tail = b.head_local, b.tail_local
    o = head.lerp(tail, FIST_AT)
    y = (tail - head).normalized()
    x = y.cross(Vector((0, 0, 1)))
    if x.length < 1e-6:
        x = Vector((1, 0, 0))
    x.normalize()
    z = x.cross(y).normalized()
    M = Matrix((x, y, z)).transposed().to_4x4()
    M.translation = o
    return M


def attach(objs, arm, bone_name, M):
    """Bind to the hand bone at the rest pose, so the hold is the editor's whatever the pose."""
    was = arm.data.pose_position
    arm.data.pose_position = 'REST'
    bpy.context.view_layer.update()
    W = arm.matrix_world @ M
    for ob in objs:
        ob.parent = arm
        ob.parent_type = 'BONE'
        ob.parent_bone = bone_name
        bpy.context.view_layer.update()
        ob.matrix_world = W
    arm.data.pose_position = was
    bpy.context.view_layer.update()


def laser_dot(prop, board, mats, b):
    """The dot: starts inside the pointer, a Shrinkwrap projects it along the beam (+y) onto the
    board, then it lies flat on the board. A miss leaves it hidden inside the pointer."""
    P = PROPS['laser']
    dots = []
    for name, r, mat, lift in (('DS_laser_dot', DOT_R, mats['mustard'], 0.004), ('DS_laser_ring', RING_R, mats['ink'], 0.002)):
        me = bpy.data.meshes.new(name)
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, cap_ends=True, segments=24, radius=r)
        bmesh.ops.transform(bm, matrix=Matrix.Rotation(math.pi / 2, 4, 'X'), verts=bm.verts)
        bm.to_mesh(me)
        bm.free()
        ob = powers._link(bpy.data.objects.new(name, me))
        ob.data.materials.append(mat)
        ob[TAG] = 1
        ob.parent = prop
        ob.location = (0, P['front'] - 0.045, 0)   # inside the body
        c = ob.constraints.new('SHRINKWRAP')
        c.target = board
        c.shrinkwrap_type = 'PROJECT'
        c.project_axis = 'POS_Y'
        c.project_axis_space = 'LOCAL'
        c.use_project_opposite = False
        c.cull_face = 'OFF'
        c.distance = lift
        r = ob.constraints.new('COPY_ROTATION')
        r.target = board
        dots.append(ob)
    return dots


# ---------------------------------------------------------------- the whole mode
def apply(shot, cam, arm, log=print):
    b = shot.get('board')
    if not b:
        return None
    mats = look.materials()
    at = Vector(b['at'])
    w, h = float(b['w']), float(b['h'])
    gap = float(b.get('gap', 0.012))
    sc = bpy.context.scene
    sc.frame_set(1)
    wpp = powers._world_per_px(cam, at)
    line_r = powers._ink_px() * wpp / 2
    made = []
    # the wall, the floor and the line where they meet
    if b.get('backdrop', 'wall') != 'set':
        wall_y = at.y + gap
        made.append(_flat('DS_whiteboard_wall', 60.0, 20.0, (0, wall_y + 0.0005, 10.0), mats['mustard']))
        floor = _flat('DS_whiteboard_floor', 60.0, 40.0, (0, wall_y - 20.0, 0.0), mats['mustard'])
        floor.rotation_euler = (math.radians(-90), 0, 0)
        made.append(floor)
        made.append(_tube('DS_whiteboard_floorline', [(-30, wall_y - 0.002, 0.0008), (30, wall_y - 0.002, 0.0008)], line_r, mats['ink']))
    # the board and what is drawn on it
    images = sorted(b.get('images') or [], key=lambda im: int(im['start']))
    first = None
    if images:
        first = min(images, key=lambda im: int(im['i']))['path']
    count = len({int(im['i']) for im in images})
    span = max((int(im['start']) + max(1, int(im['length'])) for im in images), default=0)
    mat, tex = _mat_image(first, count, b.get('colour', '#F5E6C4'), span)
    board = _flat('DS_whiteboard', w, h, at, mat)
    made.append(board)
    key_pictures(mat, tex, images, log)
    edge = [(at.x + x, at.y - 0.0015, at.z + z) for x, z in _rounded(w, h, CORNER)]
    made.append(_tube('DS_whiteboard_edge', edge, line_r, mats['ink'], cyclic=True))
    # the pointer, in the hand nearest the board
    kind = b.get('pointer')
    if kind in PROPS and arm is not None:
        side = 'L' if b.get('hand') == 'L' else 'R'
        bone = 'DEF-hand.' + side
        M = hold_matrix(arm, bone)
        if M is None:
            log(f'whiteboard: no {bone} bone, pointer left out')
        else:
            body, parts = build_prop(kind, mats)
            # a pivot at the fist carries the pointer; its keyed tilt (pitch about the fist's x, then
            # yaw about its z: Euler XYZ) stands in for the wrist's bend, as in the editor
            pivot = powers._link(bpy.data.objects.new('DS_pointer_pivot', None))
            pivot[TAG] = 1
            attach([pivot], arm, bone, M)
            for ob in parts:
                ob.parent = pivot
                ob.matrix_parent_inverse = Matrix.Identity(4)
                ob.matrix_basis = Matrix.Identity(4)
            key_tilt(pivot, b.get('tilt'), log)
            made.append(pivot)
            for ob in parts:
                try:
                    look.apply_ink(ob, cam, mats, outline=True)
                except Exception as e:   # the prop still shows, unlined
                    log(f'whiteboard: ink on {ob.name} skipped: {e}')
            made += parts
            if kind == 'laser':
                made += laser_dot(body, board, mats, b)
            log(f'whiteboard: {kind} in the screen-{"right" if side == "R" else "left"} hand (fist grip)')
    log(f'whiteboard: board {w:.2f} x {h:.2f} m at ({at.x:.2f}, {at.y:.2f}, {at.z:.2f}), {count} pictures')
    return made

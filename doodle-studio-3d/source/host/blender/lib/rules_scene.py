"""Scene-level rule checks on the real 3D geometry (ANIMATION-RULES.md, 3D edition), on top
of rules3d's body checks:

- scenery touching the character (blocking) or within 2 cm of him (warning)
- a held prop passing through the body (it may touch the hands only)
- prop slivers: a set piece cropped by the frame edge to under 35% of itself
- tangents: a piece whose edge just kisses the frame edge
- see-through: a visible piece with no fill or a see-through material
- the horizon height on screen (compared across shots when the scene is joined)
- co-stars cut off by the frame edge (a foreground over-the-shoulder co-star may crop)

The character (lead and co-stars), its outfit and accessories, held props, the room shell
(floor and walls), effects pinned to the camera and scatter tufts are not scenery here.
"""
import bmesh
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import collision

SLIVER = 0.35       # a piece showing less than this share of itself is a sliver
KISS = 0.006        # an edge this close to the frame edge (share of the frame) is a tangent
NEAR = 0.02         # metres: closer than this to the character is a warning
HAND_PARTS = ('hand', 'cuff', 'sleeve_fore', 'finger')


def _rigs(arm, cast):
    return [arm] + [c['rig'] for c in cast or []]


def _belongs(ob, rigs):
    """True for the character's own pieces: parented to a rig, or deformed by one."""
    p = ob
    while p is not None:
        if p in rigs:
            return True
        p = p.parent
    return any(m.type == 'ARMATURE' and m.object in rigs for m in ob.modifiers)


def held(ob, rigs):
    """Held in a hand (the library marks grips with dsl_held_side; worn things are 'wear'),
    or pinned to a rig bone with a Child Of constraint."""
    p = ob
    while p is not None:
        if p.get('dsl_held_side') and p.get('dsl_grip_kind') != 'wear':
            return True
        if any(c.type == 'CHILD_OF' and c.target in rigs and c.influence > 0 for c in p.constraints):
            return True
        p = p.parent
    return False


def _on_camera(ob, cam):
    p = ob
    while p is not None:
        if p == cam:
            return True
        p = p.parent
    return any(c.type == 'CHILD_OF' and c.target == cam for c in ob.constraints)


def _not_scenery(ob):
    """Effects, reaction pops, text and storytime pieces are drawn overlays, not set pieces (B19)."""
    p = ob
    while p is not None:
        i = str(p.get('dsl_id', ''))
        if i.startswith(('fx', 'react', 'story', 'text', 'sound')) or p.name.startswith(('FX ', 'FX_', 'DSL fx', 'Text ', 'Text_', 'DSL_fx', 'DSL_story', 'DSL_text', 'React')):
            return True
        if p.type == 'FONT' or (p.data is not None and getattr(p.data, 'body', None) is not None):
            return True
        p = p.parent
    for c in ob.users_collection:
        if any(w in c.name.lower() for w in ('fx', 'effect', 'storytime', 'story', 'text', 'reaction')):
            return True
    return False


def classify(arm, cast, char_objs):
    """(scenery, held props) visible in the render."""
    sc = bpy.context.scene
    rigs = _rigs(arm, cast)
    mine = set(char_objs)
    for c in cast or []:
        mine |= set(c['objs'].values())
    scenery, hold = [], []
    for ob in sc.objects:
        if ob.type != 'MESH' or ob.hide_render or ob in mine:
            continue
        if held(ob, rigs):
            hold.append(ob)
        elif _belongs(ob, rigs) or ob.get('dsl_shell') or _on_camera(ob, sc.camera) or ob.name.startswith(('DS_scatter', 'DS_doodle')) or _not_scenery(ob):
            continue
        else:
            scenery.append(ob)
    return scenery, hold


def _world_bvh(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.transform(ob.matrix_world)
    t = BVHTree.FromBMesh(bm)
    bm.free()
    ev.to_mesh_clear()
    return t


def _aabb(ob):
    pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    return Vector([min(p[i] for p in pts) for i in range(3)]), Vector([max(p[i] for p in pts) for i in range(3)])


def _gap(a, b):
    return max(0.0, max(a[0][i] - b[1][i] for i in range(3)), max(b[0][i] - a[1][i] for i in range(3)))


def _char_points(char_objs, every=8):
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for ob in char_objs:
        ev = ob.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ob.matrix_world
        vs = me.vertices
        out += [mw @ vs[i].co for i in range(0, len(vs), every)]
        ev.to_mesh_clear()
    return out


def contact(scenery, held_props, char_objs, cast):
    """Scenery touching or near the character, held props inside the body."""
    out = {'scenery_touch': [], 'scenery_near': [], 'held_in_body': []}
    bodies = [list(char_objs)] + [list(c['objs'].values()) for c in cast or []]
    boxes = [_aabb(o) for b in bodies for o in b]
    if not boxes:
        return out
    cbox = (Vector([min(b[0][i] for b in boxes) for i in range(3)]), Vector([max(b[1][i] for b in boxes) for i in range(3)]))
    pts = None
    cages = {}
    cage = lambda o: cages.setdefault(o.name, collision._cage_bvh(o))
    for ob in scenery:
        if _gap(_aabb(ob), cbox) > NEAR:
            continue
        t = _world_bvh(ob)
        hit = next((o for b in bodies for o in b if _gap(_aabb(ob), _aabb(o)) <= 0.001 and t.overlap(cage(o))), None)
        if hit is not None:
            out['scenery_touch'].append(f'{ob.name} touches {hit.name}')
            continue
        if pts is None:
            pts = [p for b in bodies for p in _char_points(b)]
        hits = [t.find_nearest(p) for p in pts]
        d = min((h[3] for h in hits if h[0] is not None), default=None)
        if d is not None and d < NEAR:
            out['scenery_near'].append(f'{ob.name} {d * 100:.1f} cm from the character')
    for ob in held_props:
        t = _world_bvh(ob)
        for b in bodies:
            for o in b:
                if any(h in o.name for h in HAND_PARTS):
                    continue
                if _gap(_aabb(ob), _aabb(o)) <= 0.001 and t.overlap(cage(o)):
                    out['held_in_body'].append(f'{ob.name} inside {o.name}')
    return out


def framing(scenery, cam):
    """Slivers and frame-edge tangents, from each piece's box as the camera sees it."""
    sc = bpy.context.scene
    slivers, kisses = [], []
    for ob in scenery:
        pts = [world_to_camera_view(sc, cam, ob.matrix_world @ Vector(c)) for c in ob.bound_box]
        pts = [p for p in pts if p.z > 0]
        if len(pts) < 2:
            continue
        x0, x1 = min(p.x for p in pts), max(p.x for p in pts)
        y0, y1 = min(p.y for p in pts), max(p.y for p in pts)
        area = max(1e-9, (x1 - x0) * (y1 - y0))
        vx, vy = max(0.0, min(1.0, x1) - max(0.0, x0)), max(0.0, min(1.0, y1) - max(0.0, y0))
        if vx * vy <= 0:
            continue
        share = vx * vy / area
        # a piece bigger than the frame (a tree trunk filling the edge) is not a sliver
        if share < SLIVER and (x1 - x0) < 1.2 and (y1 - y0) < 1.2:
            slivers.append(f'{ob.name} shows {share * 100:.0f}%')
        for e, name in ((x0, 'left'), (1 - x1, 'right'), (y0, 'bottom'), (1 - y1, 'top')):
            if 0 <= e < KISS:
                kisses.append(f'{ob.name} kisses the {name} edge')
    return {'slivers': slivers, 'tangents': kisses}


def see_through(scenery):
    bad = []
    for ob in scenery:
        mats = [s.material for s in ob.material_slots if s.material]
        if not mats:
            bad.append(f'{ob.name} has no fill')
            continue
        for m in mats:
            alpha = 1.0
            if m.use_nodes:
                for n in m.node_tree.nodes:
                    if n.type == 'BSDF_PRINCIPLED' and not n.inputs['Alpha'].is_linked:
                        alpha = min(alpha, n.inputs['Alpha'].default_value)
            if alpha < 0.99:
                bad.append(f'{ob.name} ({m.name}) is see-through')
                break
    return bad


def horizon(cam):
    """Screen height of the horizon (0 top, 1 bottom), or None when the camera looks straight
    down or up, or is a 360 camera."""
    if cam is None or cam.data.type == 'PANO':
        return None
    d = cam.matrix_world.to_3x3() @ Vector((0, 0, -1))
    d.z = 0
    if d.length < 0.05:
        return None
    p = world_to_camera_view(bpy.context.scene, cam, cam.matrix_world.translation + d.normalized() * 1e4)
    return round(1 - p.y, 4)


COSTAR_CUT = 0.6    # a co-star showing less than this share of himself is cut off (blocking)


def costar_framing(cast, cam, lead_objs):
    """Share of each co-star inside the frame, from his surface points."""
    sc = bpy.context.scene
    cut, cropped = [], []
    if not cast or cam is None:
        return {'costar_cut': cut, 'costar_cropped': cropped}
    camp = cam.matrix_world.translation
    lead = [p for p in _char_points(list(lead_objs), every=40)]
    d0 = sum((p - camp).length for p in lead) / max(1, len(lead))
    for k, c in enumerate(cast):
        pts = _char_points(list(c['objs'].values()), every=12)
        if not pts:
            continue
        d = sum((p - camp).length for p in pts) / len(pts)
        if d < d0 - 0.2:
            continue   # in front of the lead: an over-the-shoulder crop is allowed
        inside = 0
        for p in pts:
            q = world_to_camera_view(sc, cam, p)
            if q.z > 0 and 0 <= q.x <= 1 and 0 <= q.y <= 1:
                inside += 1
        share = inside / len(pts)
        name = f"{c['name']}{k + 1}"
        if share < COSTAR_CUT:
            cut.append(f'{name} only {share * 100:.0f}% in frame')
        elif share < 0.98:
            cropped.append(f'{name} {share * 100:.0f}% in frame')
    return {'costar_cut': cut, 'costar_cropped': cropped}


def frame_bad(r):
    """A frame breaks a blocking rule (near-misses are warnings only)."""
    return bool(r.get('arm_head_clip') or r.get('below_floor') or r.get('stroke_in_floor') or r.get('ears_touch') or r.get('bodies_touch')
                or r.get('scenery_touch') or r.get('held_in_body') or r.get('slivers') or r.get('tangents') or r.get('costar_cut'))


def _screen_share(sc, cam, ob):
    """(share of the piece's box inside the frame, is it a sliver) or None when it is behind the camera"""
    pts = [world_to_camera_view(sc, cam, ob.matrix_world @ Vector(c)) for c in ob.bound_box]
    pts = [p for p in pts if p.z > 0]
    if len(pts) < 2:
        return None
    x0, x1 = min(p.x for p in pts), max(p.x for p in pts)
    y0, y1 = min(p.y for p in pts), max(p.y for p in pts)
    area = max(1e-9, (x1 - x0) * (y1 - y0))
    vx, vy = max(0.0, min(1.0, x1) - max(0.0, x0)), max(0.0, min(1.0, y1) - max(0.0, y0))
    share = vx * vy / area
    return share, 0 < share < SLIVER and (x1 - x0) < 1.2 and (y1 - y0) < 1.2


def _cam_cut(a, b, move=0.15, turn=8.0, zoom=0.12):
    """a camera jump between two frames (a cut), not a move: over `move` m, `turn` degrees or `zoom` of the lens"""
    import math
    (ma, la), (mb, lb) = a, b
    if (ma.translation - mb.translation).length > move:
        return True
    if math.degrees(ma.to_quaternion().rotation_difference(mb.to_quaternion()).angle) > turn:
        return True
    return abs(la - lb) > zoom * max(abs(la), 1e-6)


def camera_holds(cam, first, n, each=None):
    """[[a, b], ...]: the frames between camera cuts. A drift, pan or push stays one hold; a jump
    in place, angle or lens starts the next. `each(f)` runs on every frame while it is set."""
    sc = bpy.context.scene
    holds, prev = [], None
    for f in range(first, n + 1):
        sc.frame_set(f)
        now = (cam.matrix_world.copy(), cam.data.lens if cam.data.type != 'ORTHO' else cam.data.ortho_scale)
        if prev is None or _cam_cut(prev, now):
            holds.append([f, f])
        else:
            holds[-1][1] = f
        prev = now
        if each:
            each(f)
    return holds


def hide_for_hold(ob, a, b, n):
    """hidden from frame a, shown again at b + 1 (a later hold may hide it again from there)"""
    for f in (a, b + 1):
        if f > n:
            continue
        ob.hide_render = f == a
        ob.keyframe_insert('hide_render', frame=f)


def tidy_set(arm, cast, char_objs, cam, n, log, room, clear=0.12, first=1):
    """The set's auto-layout, made camera- and character-aware (B13/B16):
    - set pieces standing within `clear` m of a character at frame 1 slide straight out of the way;
    - pieces the camera crops to a sliver (under SLIVER of themselves showing) are hidden on those frames.
    Big pieces (floor, walls, backdrops: over 2 m across) are never moved."""
    sc = bpy.context.scene
    sc.frame_set(1)
    scenery, _ = classify(arm, cast, char_objs)
    # only the set's own pieces ("park:stone"); props the user placed stay where they were put
    pieces = [o for o in scenery if o.name.startswith(room + ':')]
    # the seat he sits in and the mic set up at his face are placed round him on purpose (podcast room)
    small = [o for o in pieces if max(o.dimensions) < 2.0 and not (o.get('dsl_seat') or o.get('dsl_face_side'))]
    bodies = [list(char_objs)] + [list(c['objs'].values()) for c in cast or []]
    moved = []
    for ob in small:
        top = ob
        while top.parent is not None and top.parent.type != 'ARMATURE':
            top = top.parent
        for b in bodies:
            boxes = [_aabb(o) for o in b]
            cb = (Vector([min(x[0][i] for x in boxes) for i in range(3)]), Vector([max(x[1][i] for x in boxes) for i in range(3)]))
            a = _aabb(ob)
            if _gap(a, cb) >= clear:
                continue
            # push out along the ground, away from the character's centre
            c, p = (cb[0] + cb[1]) / 2, (a[0] + a[1]) / 2
            d = Vector((p.x - c.x, p.y - c.y, 0.0))
            if d.length < 1e-4:
                d = Vector((1.0, 0.0, 0.0))
            d.normalize()
            for _ in range(40):
                top.location += d * 0.03
                bpy.context.view_layer.update()
                if _gap(_aabb(ob), cb) >= clear:
                    break
            moved.append(ob.name)
            break
    if moved:
        log(f'set: moved {", ".join(moved)} clear of the character')
    # a piece cropped to a sliver is hidden for a whole camera hold, never frame by frame: with a
    # drifting camera the old per-frame test switched clocks, windows and chairs on and off (user,
    # 2026-12-09: "props keep appearing and disappearing"). A hold runs between camera cuts; a piece
    # is hidden for a hold only when it is a sliver or out of frame on EVERY frame of it, so nothing
    # that was showing well ever vanishes, and nothing pops in or out mid-hold.
    shares = {ob.name: [] for ob in pieces}
    holds = camera_holds(cam, first, n, lambda f: [shares[ob.name].append(_screen_share(sc, cam, ob)) for ob in pieces])
    hidden = {}
    for ob in pieces:
        if ob.get('dsl_face_side'):
            continue   # the podcast mic is meant to be in shot even when its stand is cropped
        sh = shares[ob.name]
        for a, b in holds:
            run = sh[a - first:b - first + 1]
            if any(x is not None and x[1] for x in run) and all(x is None or x[0] == 0 or x[1] for x in run):
                hide_for_hold(ob, a, b, n)
                hidden[ob.name] = hidden.get(ob.name, 0) + (b - a + 1)
        if ob.name in hidden:
            ob.hide_render = False
    sc.frame_set(1)
    if hidden:
        log('set: hid slivers ' + ', '.join(f'{k} ({v} frames)' for k, v in hidden.items()))
    return moved, hidden

"""Ink details that lie flat in a fill surface (a clock's hands in its dial, a label on a box)
fight that surface for the same depth, so they flicker in and out as the camera moves, in the
editor and in renders. Lift each such ink island a few millimetres off the surface, along the
surface's normal, so it always reads in front. Used when a set or prop is loaded (stage.py for
renders, preview_export.py for the editor's models).
"""
import bmesh
from mathutils.bvhtree import BVHTree

GAP = 0.004     # metres the detail stands proud of the surface
NEAR = 0.0015   # an ink face this close to a fill face, facing the same way, is flush with it


def _is_ink(mat):
    return mat is not None and ('ink' in mat.name.lower() or bool(mat.get('ds_ink')))


def lift_flush_ink(obj, gap=GAP):
    """Returns how many ink islands were lifted (0 when nothing was flush)."""
    if obj is None or obj.type != 'MESH' or not obj.data.materials:
        return 0
    me = obj.data
    if me.get('ds_ink_lifted'):
        return 0
    ink_slots = {i for i, m in enumerate(me.materials) if _is_ink(m)}
    if not ink_slots or len(ink_slots) == len(me.materials):
        return 0
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    ink = [f for f in bm.faces if f.material_index in ink_slots]
    fill = [f for f in bm.faces if f.material_index not in ink_slots]
    if not ink or not fill:
        bm.free()
        return 0
    fill_tree = BVHTree.FromPolygons([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in fill])
    fill_normals = [f.normal.copy() for f in fill]
    fill_verts = {v for f in fill for v in f.verts}
    # ink islands: ink faces joined by shared vertices
    seen, islands = set(), []
    for f in ink:
        if f in seen:
            continue
        stack, isl = [f], []
        seen.add(f)
        while stack:
            g = stack.pop()
            isl.append(g)
            for v in g.verts:
                for h in v.link_faces:
                    if h.material_index in ink_slots and h not in seen:
                        seen.add(h)
                        stack.append(h)
        islands.append(isl)
    lifted = 0
    for isl in islands:
        push = None
        for f in isl:
            hit = fill_tree.find_nearest(f.calc_center_median(), NEAR)
            if hit[0] is None:
                continue
            n = fill_normals[hit[2]]
            if n.length > 0 and f.normal.dot(n) > 0.995:
                push = n.normalized()
                break
        if push is None:
            continue
        # move only the island's own vertices, never ones it shares with the surface
        for v in {v for f in isl for v in f.verts} - fill_verts:
            v.co += push * gap
        lifted += 1
    if lifted:
        bm.to_mesh(me)
        me['ds_ink_lifted'] = lifted
        me.update()
    bm.free()
    return lifted


def lift_loose_lines(obj, gap=GAP, reach=0.015):
    """The Doodle Library turns thin ink parts (clock hands, slots, strings) into a single centre
    line drawn by the crease ink. That line runs through the middle of the old part, so a hand
    painted flat on a dial ends up a few millimetres INSIDE the dial and the dial covers it: the
    hands come and go as the camera and the line width change. Bring each such loose line out to
    `gap` in front of the surface it sits in. Lines farther than `reach` from any face (a hanging
    string) are left where they are. Returns how many lines moved."""
    if obj is None or obj.type != 'MESH':
        return 0
    me = obj.data
    if me.get('ds_lines_lifted') is not None or not me.get('dsl_thin_lines'):
        return 0
    bm = bmesh.new()
    bm.from_mesh(me)
    lay = bm.edges.layers.bool.get('dsl_crease')
    faces = list(bm.faces)
    if lay is None or not faces:
        bm.free()
        me['ds_lines_lifted'] = 0
        return 0
    tree = BVHTree.FromPolygons([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in faces])
    normals = [f.normal.copy() for f in faces]
    moved = 0
    for e in [e for e in bm.edges if e[lay] and not e.link_faces]:
        mid = (e.verts[0].co + e.verts[1].co) / 2
        hit = tree.find_nearest(mid, reach)
        if hit[0] is None:
            continue
        n = normals[hit[2]]
        if n.length == 0:
            continue
        n = n.normalized()
        ahead = (mid - hit[0]).dot(n)          # < 0: the line is inside the surface
        if ahead >= gap:
            continue
        shift = gap - ahead
        # a part layered in front of that surface (a dial plate over a clock body) would still hide
        # the line: step out past every face it meets that way, up to `reach`
        for _ in range(4):
            out = tree.ray_cast(mid + n * (shift - gap + 1e-5), n, reach)
            if out[0] is None:
                break
            shift = (out[0] - mid).dot(n) + gap
        for v in e.verts:
            v.co += n * shift
        moved += 1
    if moved:
        bm.to_mesh(me)
        me.update()
    me['ds_lines_lifted'] = moved
    bm.free()
    return moved


def lift_all(objects, log=None):
    total = 0
    for ob in objects:
        try:
            k = lift_flush_ink(ob) + lift_loose_lines(ob)
        except Exception as e:   # a model detail never stops a render
            if log:
                log(f'ink relief skipped on {ob.name}: {e}')
            continue
        if k and log:
            log(f'ink relief: {ob.name}: {k} flat detail(s) lifted off the surface')
        total += k
    return total


def _ink_slot(obj):
    for i, m in enumerate(obj.data.materials):
        if m is None:
            continue
        if _is_ink(m) or sum(m.diffuse_color[:3]) / 3 < 0.05:
            return i
    return None


def _inked(obj):
    """the Doodle ink modifier is on for this object: its crease tubes already draw the lines"""
    return any(md.type == 'NODES' and md.name in ('DS Ink', 'DSL Ink') and md.show_render
               for md in obj.modifiers)


def stroke_width(obj, scene, ink_px=None):
    """one ink stroke, in the object's own units, as seen from the scene camera at its first frame"""
    cam = scene.camera
    if ink_px is None:
        st = scene.objects.get('BUNNY_settings') if hasattr(scene, 'objects') else None
        ink_px = float(st['ink_px']) if st is not None and 'ink_px' in st.keys() else 10.5
    w = 0.008
    if cam is not None:
        from mathutils import Vector
        c = obj.matrix_world @ (sum((Vector(b) for b in obj.bound_box), Vector()) / 8)
        if cam.data.type == 'ORTHO':
            span = cam.data.ortho_scale
        else:
            span = (c - cam.matrix_world.translation).length * cam.data.sensor_width / max(cam.data.lens, 1e-3)
        w = ink_px / 1920.0 * span
    w = min(0.03, max(0.004, w))
    sc = obj.matrix_world.to_scale()
    return w / (((abs(sc.x) + abs(sc.y) + abs(sc.z)) / 3) or 1.0)


def ribbon_lines(obj, width, reach=0.02):
    """With outlines off (a no-outline look, or an outline set to 0 %) the ink modifier is off,
    and with it the crease tubes that draw the library's thin-part lines. A clock's hands were
    turned into such lines, so they vanished from the render while the editor still showed
    them. Give each loose line a flat ink strip of one stroke's width, lying on the surface it
    sits in front of. Returns how many strips were added."""
    if obj is None or obj.type != 'MESH':
        return 0
    me = obj.data
    if me.get('ds_ribbons') is not None or not me.get('dsl_thin_lines'):
        return 0
    slot = _ink_slot(obj)
    bm = bmesh.new()
    bm.from_mesh(me)
    lay = bm.edges.layers.bool.get('dsl_crease')
    faces = list(bm.faces)
    lines = [e for e in bm.edges if lay is not None and e[lay] and not e.link_faces]
    if slot is None or not lines:
        bm.free()
        me['ds_ribbons'] = 0
        return 0
    normals = [f.normal.copy() for f in faces]
    tree = BVHTree.FromPolygons([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in faces]) if faces else None
    added = 0
    for e in lines:
        a, b = e.verts[0].co.copy(), e.verts[1].co.copy()
        d = b - a
        if d.length < 1e-6:
            continue
        n = None
        if tree is not None:
            hit = tree.find_nearest((a + b) / 2, reach)
            if hit[0] is not None and normals[hit[2]].length > 0:
                n = normals[hit[2]].normalized()
        if n is None:   # a hanging string: a strip facing up still reads from most cameras
            from mathutils import Vector
            n = Vector((0, 0, 1)) if abs(d.normalized().z) < 0.9 else Vector((1, 0, 0))
        side = d.cross(n)
        if side.length < 1e-9:
            continue
        side = side.normalized() * (width / 2)
        # round the ends a little: extend half a width past each end, like a pen stroke
        ext = d.normalized() * (width / 2)
        vs = [bm.verts.new(p) for p in (a - ext - side, b + ext - side, b + ext + side, a - ext + side)]
        f = bm.faces.new(vs)
        f.material_index = slot
        f.smooth = False
        f.normal_update()
        if f.normal.dot(n) < 0:
            f.normal_flip()
        added += 1
    if added:
        bm.to_mesh(me)
        me.update()
    me['ds_ribbons'] = added
    bm.free()
    return added


def ribbons_where_unlined(scene, log=None):
    """after the looks and lights passes: strips for every object whose ink modifier ended up off"""
    total = 0
    for ob in scene.objects:
        if ob.type != 'MESH' or ob.hide_render or not ob.data.get('dsl_thin_lines') or _inked(ob):
            continue
        try:
            k = ribbon_lines(ob, stroke_width(ob, scene))
        except Exception as e:   # a detail never stops a render
            if log:
                log(f'ink strips skipped on {ob.name}: {e}')
            continue
        if k and log:
            log(f'ink strips: {ob.name}: {k} thin line(s) drawn as ink with outlines off')
        total += k
    return total

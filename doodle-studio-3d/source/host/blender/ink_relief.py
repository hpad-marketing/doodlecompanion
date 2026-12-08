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

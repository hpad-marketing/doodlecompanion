"""Walls between the camera and the characters drop out (the dollhouse cut), as in the editor.

The editor (app/src/stage3d.js shellCut) splits a room shell into its flat sides (floor, each
wall, the ceiling) and doesn't draw a side the camera has moved behind, nor the pieces mounted
on it (a poster, a shelf: anything within MOUNT of that side). This does the same for the
render, so the render matches the editor: each side becomes its own object, and its
hide_render is keyed on the frames where the camera is outside it. Which way is "into the
room" comes from the shell's shape (towards its middle), never from face winding.

Nothing changes on a shot whose camera never leaves the room.
"""
import bpy
import bmesh
from mathutils import Vector

MOUNT = 0.30        # a piece within this of a side (m) goes with it
NEAR = 1.20         # a piece standing this close to a dropped side goes too, once it blocks the characters
COS30 = 0.866


def _sides(ob):
    """[(normal, point, [face indices])] in world space, normals pointing into the room"""
    mw = ob.matrix_world
    me = ob.data
    pts = [mw @ v.co for v in me.vertices]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    mid = (lo + hi) / 2
    nmat = mw.to_3x3().inverted().transposed()
    sides = []
    for poly in me.polygons:
        n = (nmat @ poly.normal)
        if n.length < 1e-9:
            continue
        n.normalize()
        c = mw @ poly.center
        to_mid = mid - c
        if abs(n.z) < 0.7:
            to_mid.z = 0
        if n.dot(to_mid) < 0:
            n = -n
        for sd in sides:
            if sd['n0'].dot(n) > COS30:
                break
        else:
            sd = {'n0': n.copy(), 'nsum': Vector(), 'psum': Vector(), 'area': 0.0, 'faces': []}
            sides.append(sd)
        a = max(poly.area, 1e-9)
        sd['nsum'] += n * a
        sd['psum'] += c * a
        sd['area'] += a
        sd['faces'].append(poly.index)
    return [(sd['nsum'].normalized(), sd['psum'] / sd['area'], sd['faces']) for sd in sides]


def _behind(cam_pos, side):
    n, p, _ = side
    return (cam_pos - p).dot(n) < -1e-3


def _split(ob, sides, log):
    """one object per side, each keeping the shell's data, modifiers and part ids"""
    try:
        import inklines
        inklines.mark_parts(ob)   # floor and walls keep their own part ids, so their seams still draw
    except Exception as e:
        log(f'wallcut: part ids skipped ({e})')
    out = []
    for k, (_, _, faces) in enumerate(sides):
        keep = set(faces)
        part = ob.copy()
        part.data = ob.data.copy()
        part.name = f'{ob.name}:side{k}'
        for col in ob.users_collection:
            col.objects.link(part)
        bm = bmesh.new()
        bm.from_mesh(part.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.index not in keep], context='FACES')
        bm.to_mesh(part.data)
        bm.free()
        part['ds_wallcut_side'] = k
        out.append(part)
    ob.hide_render = True
    ob.hide_viewport = True
    ob['ds_wallcut_split'] = 1
    return out


def _keyed_hide(ob, frames, hidden):
    """key hide_render on the frames it changes, keeping any hiding already keyed (sliver holds)"""
    ad = ob.animation_data
    fc = ad.action.fcurves.find('hide_render') if ad and ad.action else None
    base = {f: (fc.evaluate(f) > 0.5 if fc else bool(ob.hide_render)) for f in frames}
    if fc:
        ad.action.fcurves.remove(fc)
    prev = None
    for f in frames:
        v = base[f] or hidden.get(f, False)
        if v != prev:
            ob.hide_render = v
            ob.keyframe_insert('hide_render', frame=f)
            prev = v


def _blocks(cam, aims, lo, hi):
    """does a line from the camera to any aim point pass through the box (lo, hi)?"""
    for t in aims:
        d = t - cam
        t0, t1 = 0.0, 1.0
        ok = True
        for a in range(3):
            if abs(d[a]) < 1e-9:
                if cam[a] < lo[a] or cam[a] > hi[a]:
                    ok = False
                    break
                continue
            u0, u1 = (lo[a] - cam[a]) / d[a], (hi[a] - cam[a]) / d[a]
            if u0 > u1:
                u0, u1 = u1, u0
            t0, t1 = max(t0, u0), min(t1, u1)
            if t0 > t1:
                ok = False
                break
        if ok:
            return True
    return False


def apply(cam, first, last, room, log=print, aims=None):
    """aims: {frame: [Vector]} points on the characters (middle, head); with them, a piece
    standing by a dropped side goes too from the frame it first blocks them until the camera
    comes back in, as in the editor"""
    sc = bpy.context.scene
    shells = [o for o in sc.objects if o.type == 'MESH' and o.get('dsl_shell') and not o.hide_render and not o.get('ds_wallcut_split')]
    if not shells or not cam:
        return 0
    frames = list(range(first, last + 1))
    cams = {}
    for f in frames:
        sc.frame_set(f)
        cams[f] = cam.matrix_world.translation.copy()
    sc.frame_set(first)
    pieces = [o for o in sc.objects if o.type == 'MESH' and not o.get('dsl_shell') and not o.hide_render
              and room and o.name.startswith(room + ':')]
    cut = 0
    for sh in shells:
        sides = _sides(sh)
        if len(sides) < 2:
            continue
        behind = [{f: _behind(cams[f], sd) for f in frames} for sd in sides]
        if not any(any(b.values()) for b in behind):
            continue   # the camera stays in the room: leave the shell as it is
        parts = _split(sh, sides, log)
        for part, b in zip(parts, behind):
            _keyed_hide(part, frames, b)
        # pieces mounted on a side go with it
        for ob in pieces:
            corners = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
            lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
            hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
            on, near = [], []
            for k, (n, p, _) in enumerate(sides):
                d = [(c - p).dot(n) for c in corners]
                if max(d) < MOUNT and min(d) > -MOUNT:
                    on.append(k)
                elif max(d) < NEAR and min(d) > -MOUNT:
                    near.append(k)
            hide = {f: any(behind[k][f] for k in on) for f in frames}
            if near and aims:
                gone = False
                for f in frames:
                    out = any(behind[k][f] for k in near)
                    pts = aims.get(f) or []
                    held = any(all(lo[a] <= t[a] <= hi[a] for a in range(3)) for t in pts)   # what he sits on or holds stays
                    gone = out and not held and (gone or _blocks(cams[f], pts, lo, hi))
                    hide[f] = hide[f] or gone
            if any(hide.values()):
                _keyed_hide(ob, frames, hide)
        n_cut = sum(1 for b in behind if any(b.values()))
        cut += n_cut
        log(f'wallcut: {sh.name}: {n_cut} of {len(sides)} sides drop out while the camera is behind them')
    return cut

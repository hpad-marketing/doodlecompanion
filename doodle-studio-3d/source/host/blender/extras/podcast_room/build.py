"""Add the Podcast room to a Doodle Library folder (Blender 4.5+ / bpy):

  blender -b --factory-startup --python build.py -- LIBRARY_DIR [--previews]

Writes only new files and rows, never touches the library's own sets.blend or scenery.blend:
  sets/podcast_room.blend            collection SET_podcastroom (shell + pieces, like every set)
  scenery/podcast_room.blend         each new piece on its own, so it can be added to any shot
  index_parts/podcast_room.json      the set row and the scenery rows
  library.json                       those rows added (rows with the same ids replaced)
  previews/set/set-podcastroom.png, previews/scenery/scenery-<piece>.png   (with --previews)
Run it again after a library rebuild; it is safe to repeat.
"""
import json
import math
import os
import shutil
import sys

import bpy
import bmesh

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, '..', '..', 'addons'))   # doodle_library (style: creases, look)
import models  # noqa: E402

WORLD = 0.9
ROOM_ID = 'podcastroom'
ROOM_W, ROOM_FRONT, WALL_H = 6.0, -5.0, 3.0   # wide and tall enough that no corner or ceiling shows
INK = (0.0137, 0.0137, 0.0122, 1)
MUSTARD = (0.7454, 0.3813, 0.0685, 1)

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
lib = os.path.abspath(args[0])
want_previews = '--previews' in args

bpy.ops.wm.read_factory_settings(use_empty=True)


def placeholder_materials():
    out = {}
    for name, col in (('DSL_mustard', MUSTARD), ('DS_ink', INK)):
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        o = nt.nodes.new('ShaderNodeOutputMaterial')
        e = nt.nodes.new('ShaderNodeEmission')
        e.inputs['Color'].default_value = col
        nt.links.new(e.outputs[0], o.inputs['Surface'])
        m.diffuse_color = col
        out[name] = m
    return out


def finish_mesh(me, merge=0.00005, sharp_deg=32.0):
    bm = bmesh.new()
    bm.from_mesh(me)
    if merge:
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=merge)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    try:
        me.set_sharp_from_angle(angle=math.radians(sharp_deg))
    except Exception:
        pass
    from doodle_library import style
    style.compute_creases(me, sharp_deg)


mats = placeholder_materials()
meshes, metas = {}, {}
for name, fn in models.M.items():
    piece = fn()
    ob = piece.build(mats)
    me = ob.data
    me.transform(__import__('mathutils').Matrix.Scale(1 / WORLD, 4))   # stored like the library: size / WORLD
    me.name = 'DSL_' + name
    finish_mesh(me)
    metas[name] = dict(piece.meta)
    bpy.data.objects.remove(ob)
    meshes[name] = me


def surface_height(me):
    areas = {}
    for p in me.polygons:
        if p.normal.z > 0.95:
            k = round(p.center.z, 2)
            areas[k] = areas.get(k, 0) + p.area
    return max(areas.items(), key=lambda kv: kv[1])[0] if areas else max(v.co.z for v in me.vertices)


def shell():
    """Floor, back wall and both side walls, faces pointing into the room (as build_sets 'indoor')."""
    bm = bmesh.new()
    grp = bm.faces.layers.int.new('dsl_group')
    V = lambda x, y, z: bm.verts.new((x, y, z))
    hw, back = ROOM_W / 2, models.WALL_Y
    f0, f1, f2, f3 = V(-hw, ROOM_FRONT, 0), V(hw, ROOM_FRONT, 0), V(hw, back, 0), V(-hw, back, 0)
    t1, t2, t3, t0 = V(hw, ROOM_FRONT, WALL_H), V(hw, back, WALL_H), V(-hw, back, WALL_H), V(-hw, ROOM_FRONT, WALL_H)
    for g, q in enumerate(((f0, f1, f2, f3), (f3, f2, t2, t3), (f1, t1, t2, f2), (f0, f3, t3, t0))):
        bm.faces.new(q)[grp] = g
    from mathutils import Vector
    for fc in bm.faces:
        c = fc.calc_center_median()
        inward = Vector((0, 0, 1)) if abs(fc.normal.z) > 0.5 else Vector((-c.x, -c.y + 0.2, 0)).normalized()
        if fc.normal.dot(inward) < 0:
            fc.normal_flip()
    me = bpy.data.meshes.new('DSL_shell_' + ROOM_ID)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mats['DSL_mustard'])
    finish_mesh(me, merge=0)
    return me


# ------------------------------------------------------------------ the set
coll = bpy.data.collections.new('SET_' + ROOM_ID)
bpy.context.scene.collection.children.link(coll)
sh = bpy.data.objects.new('%s:shell' % ROOM_ID, shell())
sh['dsl_set'], sh['dsl_prop'], sh['dsl_label'], sh['dsl_shell'] = ROOM_ID, 'shell', 'Room', 1
coll.objects.link(sh)
placed, plist = {}, []
for e in models.ROOM['props']:
    slug, label, model, x, y, rz = e[:6]
    z = e[6] if len(e) > 6 else 0.0
    on = e[7] if len(e) > 7 else True
    on_top = e[8] if len(e) > 8 else None
    ob = bpy.data.objects.new('%s:%s' % (ROOM_ID, slug), meshes[model])
    ob.scale = (WORLD,) * 3
    if on_top and on_top in placed:
        base = placed[on_top]
        z = base.location.z + surface_height(base.data) * base.scale.z
    ob.location = (x, y, z)
    ob.rotation_euler = (0, 0, math.radians(rz))
    ob['dsl_set'], ob['dsl_prop'], ob['dsl_label'], ob['dsl_model'] = ROOM_ID, slug, label, model
    ob['dsl_default'] = 1 if on else 0
    if model == 'gaming_chair':
        ob['dsl_seat'] = 1            # its sit spot is placed here, not guessed by auto_anchors
    if model == 'boom_mic':
        ob['dsl_face_side'] = 1       # set up by his face on purpose: kept off his eyes and mouth only
    if on_top:
        ob['dsl_on'] = on_top
    ob.hide_viewport = ob.hide_render = not on
    coll.objects.link(ob)
    placed[slug] = ob
    plist.append({'id': slug, 'label': label, 'on': bool(on), 'model': model})

# the chair's sit spot: Bunny's seat line, facing the camera (interact.sit lines him up with it)
spot = bpy.data.objects.new('%s:chair sit spot' % ROOM_ID, None)
spot['dsl_anchor'] = 'sit'
spot.empty_display_type = 'SINGLE_ARROW'
spot.empty_display_size = 0.12
spot.hide_render = True
coll.objects.link(spot)
spot.parent = placed['chair']
spot.location = (0, 0, models.SEAT_Z / WORLD)
spot.rotation_euler = (math.radians(-90), 0, 0)
spot.scale = (1 / WORLD,) * 3

os.makedirs(os.path.join(lib, 'sets'), exist_ok=True)
bpy.data.libraries.write(os.path.join(lib, 'sets', 'podcast_room.blend'), {coll}, fake_user=True, compress=True)

seat = {'piece': 'chair', 'z': models.SEAT_Z, 'y': 0.0, 'mouthZ': models.MOUTH_Z, 'mic': 'mic'}
rows = [{'id': 'set-' + ROOM_ID, 'name': models.ROOM['name'], 'category': 'set', 'kind': 'room', 'sub': 'Indoor',
         'file': 'sets/podcast_room.blend', 'datablock': 'SET_' + ROOM_ID, 'tags': ['indoor', 'podcast'],
         'source': 'doodle-studio-3d podcast room',
         'data': {'room': ROOM_ID, 'kind': 'indoor', 'props': plist, 'seat': seat}}]
# the set's picture: a real render of Bunny seated in it (shipped next to this script)
os.makedirs(os.path.join(lib, 'previews', 'set'), exist_ok=True)
shutil.copyfile(os.path.join(HERE, 'set-podcastroom.png'), os.path.join(lib, 'previews', 'set', 'set-' + ROOM_ID + '.png'))
rows[0]['preview'] = 'previews/set/set-' + ROOM_ID + '.png'

# ------------------------------------------------------------------ scenery: each piece on its own
scen = []
for name, me in meshes.items():
    ob = bpy.data.objects.new('scenery-' + name, me)
    ob.scale = (WORLD,) * 3
    ob['dsl_id'] = 'scenery-' + name
    ob['dsl_kind'] = 'scenery'
    if metas[name].get('place'):
        ob['dsl_place'] = metas[name]['place']
    ob.asset_mark()
    ob.asset_data.tags.new('Doodle scenery')
    scen.append(ob)
    rows.append({'id': 'scenery-' + name, 'name': name.replace('_', ' ').capitalize(), 'category': 'scenery', 'kind': 'object',
                 'sub': 'Podcast room', 'file': 'scenery/podcast_room.blend', 'datablock': 'scenery-' + name,
                 'tags': ['podcast'], 'source': 'doodle-studio-3d podcast room',
                 **({'preview': 'previews/scenery/scenery-' + name + '.png'} if want_previews else {})})
os.makedirs(os.path.join(lib, 'scenery'), exist_ok=True)
bpy.data.libraries.write(os.path.join(lib, 'scenery', 'podcast_room.blend'), set(scen), fake_user=True, compress=True)

os.makedirs(os.path.join(lib, 'index_parts'), exist_ok=True)
json.dump(rows, open(os.path.join(lib, 'index_parts', 'podcast_room.json'), 'w'), indent=0)
lj = os.path.join(lib, 'library.json')
if os.path.exists(lj):
    data = json.load(open(lj, encoding='utf-8'))
    ids = {r['id'] for r in rows}
    data['items'] = [r for r in data.get('items', []) if r.get('id') not in ids] + rows
    tmp = lj + '.tmp'
    json.dump(data, open(tmp, 'w', encoding='utf-8'), indent=0)
    os.replace(tmp, lj)
print('PODCAST ROOM', len(rows), 'rows written to', lib)

# ------------------------------------------------------------------ previews (Library tab is visual)
if want_previews:
    from mathutils import Matrix, Vector
    from doodle_library import style
    sc = bpy.context.scene
    for o in list(sc.collection.objects):
        sc.collection.objects.unlink(o)
    sc.collection.children.unlink(coll)
    cam = bpy.data.objects.new('CAM', bpy.data.cameras.new('CAM'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine = 'BLENDER_EEVEE_NEXT' if bpy.app.version < (5, 0, 0) else 'BLENDER_EEVEE'
    sc.view_settings.view_transform = 'Standard'
    sc.render.film_transparent = False
    sc.eevee.taa_render_samples = 8
    w = bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    w.node_tree.nodes['Background'].inputs[0].default_value = MUSTARD
    smats = style.materials()
    bs = style.bunny_settings()
    bs['boil'] = 0.0
    sc.render.resolution_x = sc.render.resolution_y = 192
    cam.data.type = 'ORTHO'
    cam.location = (0, -50, 0)
    cam.rotation_euler = (math.pi / 2, 0, 0)
    bs['ink_px'] = 1920 * 0.007 / 1.4
    R = Matrix.Rotation(math.radians(-18), 4, 'X') @ Matrix.Rotation(math.radians(30), 4, 'Z')
    os.makedirs(os.path.join(lib, 'previews', 'scenery'), exist_ok=True)
    for ob in scen:
        sc.collection.objects.link(ob)
        flat = metas[ob.name[8:]].get('place') == 'wall'
        RR = Matrix.Identity(4) if flat else R
        ob.matrix_world = RR
        bpy.context.view_layer.update()
        pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
        lo = Vector([min(p[k] for p in pts) for k in range(3)])
        hi = Vector([max(p[k] for p in pts) for k in range(3)])
        s = 0.78 / max(hi.x - lo.x, hi.z - lo.z, 1e-4)
        c = (lo + hi) / 2
        ob.matrix_world = Matrix.Translation((-c.x * s, -c.y * s, -c.z * s)) @ Matrix.Scale(s, 4) @ RR
        cam.data.ortho_scale = 1.0
        style.apply_style(ob, cam, smats)
        sc.render.filepath = os.path.join(lib, 'previews', 'scenery', ob.name + '.png')
        bpy.ops.render.render(write_still=True)
        sc.collection.objects.unlink(ob)
    print('PODCAST ROOM previews', len(scen))

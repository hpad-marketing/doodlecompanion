"""Picture of one My assets model in the Doodle look (the Library is visual, never a text list).

  blender -b --factory-startup --python asset_preview.py -- MODEL.obj OUT.png

DSL_BUNNY must point at the app's blender folder (the look reads Bunny's ink from there).
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'addons'))
from doodle_library import style  # noqa: E402

MUSTARD = (0.745, 0.381, 0.068, 1.0)   # #E0A64B in linear
INKY = ('ink', 'black', 'line', 'outline', 'dark')

args = sys.argv[sys.argv.index('--') + 1:]
src, out = args[0], args[1]
sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
bpy.ops.wm.obj_import(filepath=src)
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
if not meshes:
    raise SystemExit('no meshes in ' + src)
bpy.ops.object.select_all(action='DESELECT')
for o in meshes:
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1:
    bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

cam = bpy.data.objects.new('CAM', bpy.data.cameras.new('CAM'))
sc.collection.objects.link(cam)
sc.camera = cam
sc.render.engine = 'BLENDER_EEVEE_NEXT' if bpy.app.version < (5, 0, 0) else 'BLENDER_EEVEE'
sc.view_settings.view_transform = 'Standard'
sc.eevee.taa_render_samples = 8
w = bpy.data.worlds.new('w')
sc.world = w
w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = MUSTARD
mats = style.materials()
if not ob.material_slots:
    ob.data.materials.append(mats['mustard'])
for slot in ob.material_slots:
    nm = (slot.material.name if slot.material else '').lower()
    slot.material = mats['ink'] if any(k in nm for k in INKY) else mats['mustard']
bs = style.bunny_settings()
bs['boil'] = 0.0
bs['ink_px'] = 1920 * 0.007 / 1.4
sc.render.resolution_x = sc.render.resolution_y = 192
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 1.0
cam.location = (0, -50, 0)
cam.rotation_euler = (math.pi / 2, 0, 0)
R = Matrix.Rotation(math.radians(-18), 4, 'X') @ Matrix.Rotation(math.radians(30), 4, 'Z')
ob.matrix_world = R
bpy.context.view_layer.update()
pts = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
lo = Vector([min(p[k] for p in pts) for k in range(3)])
hi = Vector([max(p[k] for p in pts) for k in range(3)])
s = 0.78 / max(hi.x - lo.x, hi.z - lo.z, 1e-4)
c = (lo + hi) / 2
ob.matrix_world = Matrix.Translation((-c.x * s, -c.y * s, -c.z * s)) @ Matrix.Scale(s, 4) @ R
style.apply_style(ob, cam, mats)
sc.render.filepath = out
bpy.ops.render.render(write_still=True)
print('ASSET PREVIEW', out)

# bpy check for host/blender/ink_relief.py: a dial with hands lying flat in its face (as the
# library's wall clocks are made) gets the hands lifted towards the viewer; an ink part that is
# already proud, or a mesh that is all fill, is left alone.
import sys, os, bpy, bmesh
from mathutils import Matrix
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'host', 'blender'))
import ink_relief
def mat(n):
    return bpy.data.materials.get(n) or bpy.data.materials.new(n)
def dial(name, hand_front):
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((0.36, 0.04, 0.36, 1)))   # face front at y=-0.02
    r = bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((0.03, hand_front + 0.005, 0.05)) @ Matrix.Diagonal((0.01, 0.01, 0.1, 1)))
    bm.to_mesh(me); bm.free()
    me.materials.append(mat('DSL_mustard')); me.materials.append(mat('DS_ink'))
    # the hand is the small box (its faces are tiny next to the dial's)
    for p in me.polygons:
        p.material_index = 1 if p.area < 0.0011 else 0
    ob = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(ob)
    return ob
ok = lambda c, m: print(('ok   ' if c else 'FAIL ') + m) or (c or setattr(sys.modules[__name__], 'BAD', True))
BAD = False
flush = dial('flush', -0.02)
k = ink_relief.lift_flush_ink(flush)
ys = [flush.data.vertices[v].co.y for p in flush.data.polygons if p.material_index == 1 for v in p.vertices]
ok(k == 1 and abs(min(ys) - (-0.024)) < 1e-4, f'flat hands are lifted 4 mm off the dial (islands {k}, front y {min(ys):.4f})')
ok(ink_relief.lift_flush_ink(flush) == 0, 'a second pass changes nothing')
proud = dial('proud', -0.03)
ok(ink_relief.lift_flush_ink(proud) == 0, 'hands already standing proud are left alone')
plain = bpy.data.objects.new('plain', bpy.data.meshes.new('plain')); plain.data.materials.append(mat('DSL_mustard'))
ok(ink_relief.lift_flush_ink(plain) == 0, 'a mesh with no ink is left alone')
# the render path: the Doodle Library turns thin ink parts into one centre line (style.thin_ink_to_lines),
# which lands inside the dial; lift_loose_lines brings it out in front of the dial's face
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'host', 'blender', 'addons'))
from doodle_library import style
inside = dial('inside', -0.02)
ok(style.thin_ink_to_lines(inside) >= 1, 'the library turns the hand into a centre line')
def line_ys(me):
    lay = me.attributes['dsl_crease']
    faced = {k for p in me.polygons for k in p.edge_keys}
    return [me.vertices[v].co.y for e in me.edges if lay.data[e.index].value and tuple(sorted(e.vertices)) not in faced for v in e.vertices]
ys0 = line_ys(inside.data); line = ys0[::2]
y0 = max(ys0)
ok(line and y0 > -0.02, f'that line starts inside the dial (y {y0:.4f}, dial front -0.02): the bug')
ok(ink_relief.lift_loose_lines(inside) == len(line), 'lift_loose_lines moves it')
y1 = max(line_ys(inside.data))
ok(abs(y1 - (-0.024)) < 1e-4, f'the line now sits 4 mm in front of the dial (y {y1:.4f})')
ok(ink_relief.lift_loose_lines(inside) == 0, 'a second pass changes nothing')
# with outlines off (a no-outline look) the ink modifier and its crease tubes are off, so that
# line drew nothing and the hands vanished from renders: ribbon_lines gives it a flat ink strip
ok(ink_relief.ribbon_lines(inside, 0.008) == len(line), 'with outlines off each line gets an ink strip')
strip = [p for p in inside.data.polygons if p.material_index == 1]
ok(len(strip) == len(line), f'the strips use the ink material ({len(strip)})')
sy = [inside.data.vertices[v].co.y for p in strip for v in p.vertices]
ok(strip and max(sy) < -0.02 and all(p.normal.y < -0.9 for p in strip), 'the strips lie in front of the dial, facing the viewer')
w = min(strip[0].edge_keys and [(inside.data.vertices[a].co - inside.data.vertices[b].co).length for a, b in strip[0].edge_keys])
ok(abs(w - 0.008) < 1e-4, f'one stroke wide ({w:.4f} m)')
ok(ink_relief.ribbon_lines(inside, 0.008) == 0, 'a second pass changes nothing')
inked = dial('inked', -0.02); style.thin_ink_to_lines(inked); ink_relief.lift_loose_lines(inked)
inked.modifiers.new('DSL Ink', 'NODES')
ok(ink_relief.ribbons_where_unlined(bpy.context.scene) == 0 and not inked.data.get('ds_ribbons'),
   'an object with its ink on keeps its crease line only (strips only where outlines are off)')
sys.exit(1 if BAD else 0)

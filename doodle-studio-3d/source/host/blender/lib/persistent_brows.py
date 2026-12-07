"""An always-visible brow layer, projected by the existing face geometry nodes."""
import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon
import compat


def _point(p, side, eye, value):
    lo, hi = eye['box'][3]+.10, eye['box'][3]+.90
    end = p[1]+(.25 if value >= 0 else -.10-(1 if side == 'L' else -1)*(p[0]-eye['at'][0])*.45)
    end = max(lo, min(hi, end))
    return p[0], p[1]+(end-p[1])*abs(value)


def ensure(arm, scale, objects, layout):
    if not layout['brows']:  # Frog eye bumps have no separate eyebrow artwork.
        return
    source = arm.get('ds_persistent_brows_source')
    if source is None:
        verts, faces, sides = [], [], []
        for item in layout['brows']:
            loops = [item['outer']] + item.get('holes', [])
            loops3 = [[Vector((p[0]*scale, 0, p[1]*scale)) for p in loop] for loop in loops]
            base = len(verts)
            faces.extend(tuple(base+i for i in tri) for tri in tessellate_polygon(loops3))
            points = [p for loop in loops3 for p in loop]
            verts.extend(points)
            sides.extend([item['side']]*len(points))
        if not verts:
            raise RuntimeError('Persistent eyebrow drawings are missing')
        me = bpy.data.meshes.new('DS Persistent Brows')
        me.from_pydata(verts, [], faces)
        for name, kind, value in [('ds_role', 'INT', 0), ('ds_face', 'INT', -1), ('ds_gaze', 'INT', -1),
                                  ('ds_speech', 'INT', 0), ('ds_persistent_brow', 'BOOLEAN', True)]:
            attr = me.attributes.new(name, kind, 'POINT')
            attr.data.foreach_set('value', [value]*len(verts))
        source = bpy.data.objects.new('DS Persistent Brows '+arm.name, me)
        fills = next(o for o in objects if o.type == 'MESH' and 'facelib_fills' in o.name)
        fills.users_collection[0].objects.link(source)
        source.hide_render = source.hide_viewport = True
        source.shape_key_add(name='Basis')
        for side in ('L', 'R'):
            for state, amount in [('Raised', 1), ('Furrow', -1)]:
                key = source.shape_key_add(name='DS Brow '+state+' '+side)
                for i, p in enumerate(verts):
                    if sides[i] == side:
                        x, z = _point((p.x/scale, p.z/scale), side, layout['anchors']['eyes'][side], amount)
                        key.data[i].co = (x*scale, 0, z*scale)
                driver = key.driver_add('value').driver
                driver.type = 'SCRIPTED'
                var = driver.variables.new()
                var.name = 'v'
                var.targets[0].id = arm
                var.targets[0].data_path = f'pose.bones["face"]["brow_{side.lower()}"]'
                driver.expression = 'max(0,min(1,v))' if amount > 0 else 'max(0,min(1,-v))'
        arm['ds_persistent_brows_source'] = source
    for ob in objects:
        for mod in ob.modifiers:
            group = mod.node_group if mod.type == 'NODES' else None
            if not group or not group.name.startswith('DS_Face') or group.get('ds_persistent_brows_v1'):
                continue
            # Only the fill-library branch receives the persistent contour.
            for delete in list(group.nodes):
                if delete.bl_idname != 'GeometryNodeDeleteGeometry':
                    continue
                links = list(delete.inputs['Geometry'].links)
                if not links or links[0].from_node.bl_idname != 'GeometryNodeObjectInfo':
                    continue
                origin = links[0].from_node
                if not any(l.from_node.bl_idname == 'NodeGroupInput' and l.from_socket.name == 'Fills' for l in origin.inputs['Object'].links):
                    continue
                info = group.nodes.new('GeometryNodeObjectInfo')
                info.transform_space = 'ORIGINAL'
                info.inputs['Object'].default_value = source
                join = group.nodes.new('GeometryNodeJoinGeometry')
                group.links.new(origin.outputs['Geometry'], join.inputs['Geometry'])
                group.links.new(info.outputs['Geometry'], join.inputs['Geometry'])
                group.links.new(join.outputs['Geometry'], delete.inputs['Geometry'])
                named = group.nodes.new('GeometryNodeInputNamedAttribute')
                named.data_type = 'BOOLEAN'
                named.inputs['Name'].default_value = 'ds_persistent_brow'
                invert = group.nodes.new('FunctionNodeBooleanMath')
                invert.operation = 'NOT'
                group.links.new(named.outputs['Attribute'], invert.inputs[0])
                gate = group.nodes.new('FunctionNodeBooleanMath')
                gate.operation = 'AND'
                previous = delete.inputs['Selection'].links[0].from_socket
                group.links.new(previous, gate.inputs[0])
                group.links.new(invert.outputs[0], gate.inputs[1])
                group.links.new(gate.outputs[0], delete.inputs['Selection'])
                group['ds_persistent_brows_v1'] = True
                break

"""Continuous speech ink with anchored expression curvature and optional teeth."""
import bpy
from mathutils import Vector
_ready = set()
HAPPY = (1, 2, 3, 15, 22, 23)
SAD = (4, 5, 6, 7, 10, 13, 16, 18)


def _driver(key, arm, expression):
    driver = key.driver_add('value').driver
    driver.type = 'SCRIPTED'
    for name, prop in (('o','mouth_open'),('w','mouth_width'),('e','expression'),('t','mouth_teeth')):
        v = driver.variables.new()
        v.name = name
        v.targets[0].id = arm
        v.targets[0].data_path = f'pose.bones["face"]["{prop}"]'
    driver.expression = expression


def _deform(ob, ids, box, arm, teeth=False):
    if not ob.data.shape_keys:
        ob.shape_key_add(name='Basis')
    if 'DS Continuous Smile' in ob.data.shape_keys.key_blocks:
        return
    basis = ob.data.shape_keys.key_blocks[0]
    x0,z0,x1,z1 = box
    cx,cz = (x0+x1)/2,(z0+z1)/2
    closed = ob.data.shape_keys.key_blocks.get('DS Continuous Closed') or ob.shape_key_add(name='DS Continuous Closed')
    width = ob.data.shape_keys.key_blocks.get('DS Continuous Width') or ob.shape_key_add(name='DS Continuous Width')
    width.slider_min = -.75
    width.slider_max = 1.0
    smile = ob.shape_key_add(name='DS Continuous Smile')
    sad = ob.shape_key_add(name='DS Continuous Sad')
    for i in ids:
        p = basis.data[i].co
        closed.data[i].co.z = cz+(p.z-cz)*.12
        width.data[i].co.x = cx+(p.x-cx)*2
        nx = (p.x-cx)/max(.000001,(x1-x0)/2)
        curve = .28*(z1-z0)*(nx*nx-.5)
        smile.data[i].co.z += curve
        sad.data[i].co.z -= curve
    _driver(closed,arm,'0 if o < 0 else 1-max(0,min(1,o))')
    _driver(width,arm,'0 if o < 0 else max(.45,min(1.65,w))-1')
    _driver(smile,arm,f'0 if o < 0 else (1-.35*o) if e in {HAPPY!r} else 0')
    _driver(sad,arm,f'0 if o < 0 else (1-.35*o) if e in {SAD!r} else 0')
    if teeth:
        hidden = ob.shape_key_add(name='DS Teeth Hidden')
        for i in ids:
            hidden.data[i].co = (cx,0,cz)
        # Delete the collapsed band with a geometry-node selection as well;
        # its shape keys otherwise remain available to the projected face.
        _driver(hidden,arm,'1 if t < .5 or o <= .08 else 0')


def _teeth(arm, objects, source, box):
    x0,z0,x1,z1 = box
    cx,cz,w,h = (x0+x1)/2,(z0+z1)/2,x1-x0,z1-z0
    points = [(cx+x*w,0,cz+z*h) for x,z in [(-.29,.19),(.29,.19),(.27,.015),(.16,-.035),(-.16,-.035),(-.27,.015)]]
    me = bpy.data.meshes.new('DS Upper Teeth')
    me.from_pydata(points,[],[tuple(range(len(points)))])
    for name,kind,value in [('ds_role','INT',2),('ds_face','INT',-1),('ds_gaze','INT',-1),('ds_speech','INT',2),('ds_teeth','BOOLEAN',True)]:
        attr = me.attributes.new(name,kind,'POINT')
        attr.data.foreach_set('value',[value]*len(points))
    teeth = bpy.data.objects.new('DS Upper Teeth '+arm.name,me)
    source.users_collection[0].objects.link(teeth)
    teeth.hide_render = teeth.hide_viewport = True
    _deform(teeth,list(range(len(points))),box,arm,True)
    material = bpy.data.materials.get('DS Tooth Ivory') or bpy.data.materials.new('DS Tooth Ivory')
    material.diffuse_color = (1,.913,.737,1)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    emission = nodes.new('ShaderNodeEmission')
    emission.inputs['Color'].default_value = (1,.913,.737,1)
    output = nodes.new('ShaderNodeOutputMaterial')
    material.node_tree.links.new(emission.outputs[0],output.inputs[0])
    for ob in objects:
        for mod in ob.modifiers:
            group = mod.node_group if mod.type == 'NODES' else None
            if not group or not group.name.startswith('DS_Face') or group.get('ds_teeth_v1'):
                continue
            origin = next((n for n in group.nodes if n.bl_idname == 'GeometryNodeObjectInfo' and any(l.from_node.bl_idname=='NodeGroupInput' and l.from_socket.name=='Fills' for l in n.inputs['Object'].links)),None)
            if origin is None:
                continue
            links = list(origin.outputs['Geometry'].links)
            info = group.nodes.new('GeometryNodeObjectInfo')
            info.transform_space='ORIGINAL'
            info.inputs['Object'].default_value=teeth
            join = group.nodes.new('GeometryNodeJoinGeometry')
            for link in links:
                target=link.to_socket
                group.links.remove(link)
                group.links.new(join.outputs['Geometry'],target)
            group.links.new(origin.outputs['Geometry'],join.inputs['Geometry'])
            group.links.new(info.outputs['Geometry'],join.inputs['Geometry'])
            named=group.nodes.new('GeometryNodeInputNamedAttribute')
            named.data_type='BOOLEAN'
            named.inputs['Name'].default_value='ds_teeth'
            out=next(n for n in group.nodes if n.bl_idname=='NodeGroupOutput')
            previous=out.inputs['Geometry'].links[0].from_socket
            lift=group.nodes.new('GeometryNodeSetPosition')
            normal=next(n for n in group.nodes if n.bl_idname=='GeometryNodeSwitch' and n.input_type=='VECTOR' and any(l.from_socket.name=='Hit Normal' for socket in n.inputs for l in socket.links))
            scale=group.nodes.new('ShaderNodeVectorMath');scale.operation='SCALE';scale.inputs['Scale'].default_value=.0004
            group.links.new(normal.outputs[0],scale.inputs[0])
            group.links.new(scale.outputs['Vector'],lift.inputs['Offset'])
            group.links.new(previous,lift.inputs['Geometry'])
            group.links.new(named.outputs['Attribute'],lift.inputs['Selection'])
            paint=group.nodes.new('GeometryNodeSetMaterial')
            paint.inputs['Material'].default_value=material
            group.links.new(lift.outputs['Geometry'],paint.inputs['Geometry'])
            group.links.new(named.outputs['Attribute'],paint.inputs['Selection'])
            group.links.new(paint.outputs['Geometry'],out.inputs['Geometry'])
            # Remove the band when teeth are off, rather than leaving overlapping
            # morph offsets on a collapsed polygon.
            delete=group.nodes.new('GeometryNodeDeleteGeometry');delete.domain='POINT'
            compare=group.nodes.new('ShaderNodeValue')
            driver=compare.outputs[0].driver_add('default_value').driver
            variable=driver.variables.new();variable.name='t';variable.targets[0].id=arm;variable.targets[0].data_path='pose.bones["face"]["mouth_teeth"]'
            variable=driver.variables.new();variable.name='o';variable.targets[0].id=arm;variable.targets[0].data_path='pose.bones["face"]["mouth_open"]'
            driver.expression='t < .5 or o <= .08'
            gate=group.nodes.new('FunctionNodeBooleanMath');gate.operation='AND'
            group.links.new(named.outputs['Attribute'],gate.inputs[0]);group.links.new(compare.outputs[0],gate.inputs[1])
            group.links.new(info.outputs['Geometry'],delete.inputs['Geometry']);group.links.new(gate.outputs[0],delete.inputs['Selection'])
            group.links.new(delete.outputs[0],join.inputs['Geometry'])
            # Replace the original direct teeth link in this multi-input socket.
            for link in list(join.inputs['Geometry'].links):
                if link.from_node == info:group.links.remove(link)
            group['ds_teeth_v1']=True


def ensure(arm):
    token=arm.as_pointer()
    if token in _ready:return
    family=set(arm.users_collection)
    while True:
        parents={c for c in bpy.data.collections if any(child in family for child in c.children)}-family
        if not parents:break
        family.update(parents)
    objects={ob for c in family for ob in c.all_objects}
    for ob in objects:
        if ob.type!='MESH' or 'facelib_fills' not in ob.name:continue
        if ob.data.users>1:ob.data=ob.data.copy()
        speech,role=ob.data.attributes.get('ds_speech'),ob.data.attributes.get('ds_role')
        if not speech or not role:continue
        ids=[i for i in range(len(ob.data.vertices)) if speech.data[i].value==2 and role.data[i].value==2]
        if not ids:continue
        vertices=ob.data.shape_keys.key_blocks[0].data if ob.data.shape_keys else ob.data.vertices
        box=(min(vertices[i].co.x for i in ids),min(vertices[i].co.z for i in ids),max(vertices[i].co.x for i in ids),max(vertices[i].co.z for i in ids))
        _deform(ob,ids,box,arm)
        _teeth(arm,objects,ob,box)
        _ready.add(token)
        return
    raise RuntimeError('Continuous mouth could not find this character’s speech ink')

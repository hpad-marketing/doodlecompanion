"""Continuous speech ink with anchored expression curvature and optional teeth."""
import bpy
from mathutils import Vector
_ready = set()
HAPPY = (1, 2, 3, 15, 22, 23)
# O, U and W (speech drawings 4, 5, 6) keep their round drawing while open; drawing 2 squeezed
# narrow made a pointed teardrop. Matches roundSpeech in app/src/continuous-mouth.js.
ROUND_MOUTHS = (4, 5, 6)


def round_speech(mouth, open_, act=0):
    return mouth in ROUND_MOUTHS and open_ >= .2 and act not in (2, 4, 5, 8)
SAD = (4, 5, 6, 7, 10, 13, 16, 18)


def _driver(key, arm, expression):
    driver = key.driver_add('value').driver
    driver.type = 'SCRIPTED'
    for name, prop in (('o','mouth_open'),('w','mouth_width'),('e','expression'),('t','mouth_teeth'),('a','mouth_act')):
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
    pout = ob.shape_key_add(name='DS Continuous Pout')
    for i in ids:
        p = basis.data[i].co
        closed.data[i].co.z = cz+(p.z-cz)*(.12 if teeth else .17)
        width.data[i].co.x = cx+(p.x-cx)*2
        nx = (p.x-cx)/max(.000001,(x1-x0)/2)
        curve = .28*(z1-z0)*(nx*nx-.5)
        smile.data[i].co.z += curve
        sad.data[i].co.z -= curve
        pout.data[i].co.z += (z1-z0)*(.075*max(0,1-nx*nx)+.06*max(0,min(1,(cz-p.z)/max(.001,(z1-z0)/2))))
    _driver(closed,arm,'0 if o < 0 else 1-max(0,min(1,o))')
    _driver(width,arm,'0 if o < 0 else max(.45,min(1.65,w))-1')
    _driver(smile,arm,f'0 if o < 0 else (1-.35*o) if a in (1,5) or (a == 0 and e in {HAPPY!r}) else 0')
    _driver(sad,arm,f'0 if o < 0 else (1-.35*o) if a in (2,3) or (a == 0 and e in {SAD!r}) else 0')
    if teeth:
        hidden = ob.shape_key_add(name='DS Teeth Hidden')
        for i in ids:
            hidden.data[i].co = (cx,0,cz)
        # Delete the collapsed band with a geometry-node selection as well;
        # its shape keys otherwise remain available to the projected face.
        _driver(hidden,arm,'1 if t < .5 or o <= .08 else 0')


def _mouth_detail(arm, objects, source, box, kind):
    x0,z0,x1,z1 = box
    cx,cz,w,h = (x0+x1)/2,(z0+z1)/2,x1-x0,z1-z0
    is_teeth = kind != 'tongue'
    name = {'teeth':'DS Upper Teeth','lower_teeth':'DS Lower Teeth','tongue':'DS Tongue'}[kind]
    attribute = 'ds_' + kind
    marker = attribute + '_v1'
    contour = (
        [(-.29,.409),(-.19,.462),(0,.498),(.19,.462),(.29,.409),(.27,.25),(.16,.21),(-.16,.21),(-.27,.25)] if is_teeth else
        [(-.29,-.22),(-.26,-.15),(-.17,-.10),(-.07,-.095),(0,-.12),(.07,-.095),(.17,-.10),
         (.26,-.15),(.29,-.22),(.24,-.30),(.13,-.34),(0,-.35),(-.13,-.34),(-.24,-.30)]
    )
    points = [(cx+x*w,0,cz+(-z if kind=='lower_teeth' else z)*h) for x,z in contour]
    me = bpy.data.meshes.new(name)
    me.from_pydata(points,[],[tuple(range(len(points)))])
    for attr_name,attr_kind,value in [('ds_role','INT',2),('ds_face','INT',-1),('ds_gaze','INT',-1),('ds_speech','INT',2),(attribute,'BOOLEAN',True)]:
        attr = me.attributes.new(attr_name,attr_kind,'POINT')
        attr.data.foreach_set('value',[value]*len(points))
    detail = bpy.data.objects.new(name+' '+arm.name,me)
    source.users_collection[0].objects.link(detail)
    detail.hide_render = detail.hide_viewport = True
    _deform(detail,list(range(len(points))),box,arm,is_teeth)
    if not is_teeth:
        out_shape = detail.shape_key_add(name='DS Tongue Out')
        for point in out_shape.data:
            point.co.z -= .39*h*max(0,min(1,((cz-point.co.z)/h-.12)/.23))
        _driver(out_shape,arm,'1 if a == 4 else 0')
        tip = detail.shape_key_add(name='DS Tongue Tip Up')
        rounded = detail.shape_key_add(name='DS Tongue Rounded')
        for i,(x,z) in enumerate(contour):
            tip.data[i].co.z += h*.58*max(0,1-(x/.30)**2)*max(0,min(1,(z+.35)/.25))
            rounded.data[i].co.x = cx + x*w*.76
            rounded.data[i].co.z -= .035*h
        _driver(tip,arm,'1 if a == 6 else 0')
        _driver(rounded,arm,'1 if a == 7 else 0')
    material_name = 'DS Tooth Ivory' if is_teeth else 'DS Tongue Golden Yellow'
    color = (1.000000,0.871367,0.479320,1) if is_teeth else (0.806952,0.417885,0.040915,1)
    material = bpy.data.materials.get(material_name) or bpy.data.materials.new(material_name)
    material.diffuse_color = color
    material.use_nodes = True
    nodes = material.node_tree.nodes
    nodes.clear()
    emission = nodes.new('ShaderNodeEmission')
    emission.inputs['Color'].default_value = color
    output = nodes.new('ShaderNodeOutputMaterial')
    material.node_tree.links.new(emission.outputs[0],output.inputs[0])
    for ob in objects:
        for mod in ob.modifiers:
            group = mod.node_group if mod.type == 'NODES' else None
            if not group or not group.name.startswith('DS_Face') or group.get(marker):
                continue
            origin = next((n for n in group.nodes if n.bl_idname == 'GeometryNodeObjectInfo' and any(l.from_node.bl_idname=='NodeGroupInput' and l.from_socket.name=='Fills' for l in n.inputs['Object'].links)),None)
            if origin is None:
                continue
            links = list(origin.outputs['Geometry'].links)
            info = group.nodes.new('GeometryNodeObjectInfo')
            info.transform_space='ORIGINAL'
            info.inputs['Object'].default_value=detail
            join = group.nodes.new('GeometryNodeJoinGeometry')
            for link in links:
                target=link.to_socket
                group.links.remove(link)
                group.links.new(join.outputs['Geometry'],target)
            group.links.new(origin.outputs['Geometry'],join.inputs['Geometry'])
            group.links.new(info.outputs['Geometry'],join.inputs['Geometry'])
            named=group.nodes.new('GeometryNodeInputNamedAttribute')
            named.data_type='BOOLEAN'
            named.inputs['Name'].default_value=attribute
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
            variable=driver.variables.new();variable.name='a';variable.targets[0].id=arm;variable.targets[0].data_path='pose.bones["face"]["mouth_act"]'
            driver.expression={
                'teeth':'t < .5 or o <= .08',
                'lower_teeth':'t < .5 or a != 5 or o <= .08',
                'tongue':'not (a == 4)',
            }[kind]
            gate=group.nodes.new('FunctionNodeBooleanMath');gate.operation='AND'
            group.links.new(named.outputs['Attribute'],gate.inputs[0]);group.links.new(compare.outputs[0],gate.inputs[1])
            group.links.new(info.outputs['Geometry'],delete.inputs['Geometry']);group.links.new(gate.outputs[0],delete.inputs['Selection'])
            group.links.new(delete.outputs[0],join.inputs['Geometry'])
            # Replace the original direct teeth link in this multi-input socket.
            for link in list(join.inputs['Geometry'].links):
                if link.from_node == info:group.links.remove(link)
            group[marker]=True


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
        _mouth_detail(arm,objects,ob,box,'teeth')
        # the tongue shows only when it is performed (webcam tongue-out or the Tongue out button, mouthAct 4),
        # never on its own during speech (user, 2026-12-09)
        _mouth_detail(arm,objects,ob,box,'tongue')
        _mouth_detail(arm,objects,ob,box,'lower_teeth')
        _ready.add(token)
        return
    raise RuntimeError('Continuous mouth could not find this character’s speech ink')

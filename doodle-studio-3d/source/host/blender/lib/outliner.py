"""Organize editable DS3D shots without changing the rig object IDs used by the live link."""
import json

import bpy


def collection(parent, name):
    group = bpy.data.collections.new(str(name or 'Untitled'))
    parent.children.link(group)
    return group


def move_objects(group, objects):
    for obj in objects:
        if group.objects.get(obj.name) is None:
            group.objects.link(obj)
        for old in list(obj.users_collection):
            if old != group:
                old.objects.unlink(obj)


def name_action(obj, label):
    animation = obj.animation_data
    if animation and animation.action and animation.action.users == 1:
        animation.action.name = label


def drawing_reference(group, drawing):
    name = drawing.get('name') or 'Drawing'
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '2D'
    for path in drawing.get('strokes', []):
        if len(path) < 2:
            continue
        spline = curve.splines.new('POLY')
        spline.points.add(len(path) - 1)
        for point, (x, y) in zip(spline.points, path):
            point.co = (x * drawing.get('aspect', 1), 1 - y, 0, 1)
        spline.use_cyclic_u = bool(drawing.get('fill'))
    obj = bpy.data.objects.new(name, curve)
    group.objects.link(obj)
    obj['DS3D screen placement'] = json.dumps({k: v for k, v in drawing.items() if k != 'strokes'}, ensure_ascii=False)


def organize(scene, shot, rig, camera, cast):
    spec = shot.get('outliner') or {}
    names = spec.get('names') or {}
    root = collection(scene.collection, spec.get('shot') or 'Doodle Studio 3D')
    characters = collection(root, 'Characters')
    cast_objects = set()
    for entry in cast:
        group = entry['collection']
        characters.children.link(group)
        if scene.collection.children.get(group.name) is not None:
            scene.collection.children.unlink(group)
        cast_objects.update(group.all_objects)
        name_action(entry['rig'], group.name + ' · Performance')

    label = spec.get('character') or (shot.get('character') or 'Bunny').title()
    lead = collection(characters, label)
    rig_objects = {rig, *rig.children_recursive}
    rig_objects.update(obj for obj in scene.objects if any(
        mod.type == 'ARMATURE' and mod.object == rig for mod in obj.modifiers))
    rig_objects.update(obj for obj in scene.objects if obj.name.startswith('BUNNY_') and obj not in cast_objects)
    move_objects(lead, (obj for obj in rig_objects if 'ds_item' not in obj and obj != camera))
    name_action(rig, label + ' · Baked performance')

    cameras = collection(root, names.get('group:camera') or 'Camera and lighting')
    move_objects(cameras, [obj for obj in scene.objects if obj.type in {'CAMERA', 'LIGHT'}])
    name_action(camera, (names.get('group:camera') or 'Camera') + ' · Motion')

    room = bpy.data.collections.get('Doodle Set')
    if room and scene.collection.children.get(room.name) is not None:
        stage = collection(root, 'Stage')
        stage.children.link(room)
        scene.collection.children.unlink(room)

    items = shot.get('items') or []
    placed = {}
    for obj in scene.objects:
        if 'ds_item' in obj:
            placed.setdefault(int(obj['ds_item']), []).append(obj)
    if placed:
        props = collection(root, names.get('group:items') or 'Props and effects')
        for index, objects in sorted(placed.items()):
            item = items[index] if 0 <= index < len(items) else {}
            name = item.get('name') or item.get('text') or str(item.get('id', 'Item')).replace('-', ' ')
            group = collection(props, name)
            move_objects(group, {child for obj in objects for child in (obj, *obj.children_recursive)})

    drawings = shot.get('drawings') or []
    screen = spec.get('screenDrawings') or []
    if drawings or screen:
        group = collection(root, names.get('group:drawings') or 'Drawings')
        by_index = {}
        for obj in scene.objects:
            if 'ds_drawing_index' in obj:
                by_index.setdefault(obj['ds_drawing_index'], []).append(obj)
        for index, drawing in enumerate(drawings):
            name = drawing.get('name') or 'Drawing'
            parts = collection(group, name)
            objects = by_index.get(index, [])
            move_objects(parts, objects)
            for count, obj in enumerate(objects, 1):
                obj.name = f'{name} · Stroke {count:02d}'
        if screen:
            references = collection(group, 'Screen drawings · Reference')
            references.hide_render = True
            references.hide_viewport = True
            for drawing in screen:
                drawing_reference(references, drawing)

    layers = spec.get('layers') or []
    tracks = {key[6:]: value for key, value in names.items() if key.startswith('track:')}
    if layers or tracks:
        animation = collection(root, 'Animation layers · DS3D source')
        for layer in layers:
            subgroup = collection(animation, layer.get('name') or 'Layer')
            subgroup['DS3D enabled'] = layer.get('on') is not False
            subgroup['DS3D weight'] = float(layer.get('weight') or 0) if 'weight' in layer else 1.0
        text = bpy.data.texts.new('DS3D Timeline')
        text.write(json.dumps({'shot': spec.get('shot'), 'track names': tracks, 'layers': layers},
                              ensure_ascii=False, indent=2))

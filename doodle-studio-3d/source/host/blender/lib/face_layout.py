"""Pin expression ink to the same homes as the preview, at render time only."""
import json
import os
import bpy
import compat

_ready = set()
_layouts = None
REPORT = {}


def ensure(arm, scale):
    global _layouts
    token = arm.as_pointer()
    if token in _ready:
        return
    if _layouts is None:
        with open(os.path.join(os.path.dirname(__file__), 'face-layout.json')) as f:
            _layouts = json.load(f)['characters']
    species = 'frog' if arm.get('ear_width_lock') else 'koala' if arm.pose.bones.get('nose') else 'bunny'
    layout = _layouts[species]
    if species == 'frog':
        REPORT[token] = {'matched': 0, 'missed': 0, 'species': species}
        _ready.add(token)
        return
    family = set(arm.users_collection)
    while True:
        parents = {c for c in bpy.data.collections if any(child in family for child in c.children)} - family
        if not parents:
            break
        family.update(parents)
    objects = {o for c in family for o in c.all_objects}
    role_names = {0: 'eyes', 1: 'mouth', 2: 'speech'}
    indexed = {}
    for p in layout['placements']:
        indexed.setdefault((p['kind'], p['role'], p['face'], p['gaze'], p['speech']), []).append(p)
    matched = missed = 0
    for ob in objects:
        if ob.type != 'MESH':
            continue
        if 'facelib_offsets' in ob.name:
            for v in ob.data.vertices:
                v.co = (0, 0, 0)
            continue
        if not any(name in ob.name for name in ('facelib_fills', 'facelib_strokes')):
            continue
        anchored = ob.data.get('ds_pinned_layout_v1')
        if anchored and ob.data.get('ds_persistent_brows_hidden_v1'):
            continue
        if ob.data.users > 1:
            ob.data = ob.data.copy()
        me = ob.data
        attrs = [me.attributes.get('ds_' + n) for n in ('role', 'face', 'gaze', 'speech')]
        if not all(attrs):
            continue
        parent = list(range(len(me.vertices)))
        def root(i):
            while parent[i] != i:
                parent[i] = parent[parent[i]]
                i = parent[i]
            return i
        for e in me.edges:
            a, b = e.vertices
            parent[root(a)] = root(b)
        parts = {}
        for i in range(len(me.vertices)):
            parts.setdefault(root(i), []).append(i)
        basis = me.shape_keys.key_blocks[0].data if me.shape_keys else me.vertices
        kind = 'fill' if 'fills' in ob.name else 'stroke'
        for ids in parts.values():
            i = ids[0]
            role, face, gaze, speech = [a.data[i].value for a in attrs]
            candidates = indexed.get((kind, role_names[role], face, gaze, speech), [])
            if not candidates:
                missed += 1
                continue
            bounds = [
                min(basis[i].co.x for i in ids)/scale, min(basis[i].co.z for i in ids)/scale,
                max(basis[i].co.x for i in ids)/scale, max(basis[i].co.z for i in ids)/scale]
            def expected(p):
                if not anchored:
                    return p['bounds']
                b, t = p['bounds'], p['transform']
                return [b[0]*t[0]+t[2], b[1]*t[1]+t[3], b[2]*t[0]+t[2], b[3]*t[1]+t[3]]
            placement = min(candidates, key=lambda p: sum(abs(a-b) for a, b in zip(expected(p), bounds)))
            if sum(abs(a-b) for a, b in zip(expected(placement), bounds)) > .025:
                missed += 1
                continue
            sx, sz, tx, tz = placement['transform']
            collections = [k.data for k in me.shape_keys.key_blocks] if me.shape_keys else [me.vertices]
            if not anchored:
                for vertices in collections:
                    for i in ids:
                        p = vertices[i].co
                        p.x = p.x*sx + tx*scale
                        p.z = p.z*sz + tz*scale
            if placement.get('brow') and layout['brows']:
                for i in ids:
                    attrs[1].data[i].value = 99999
            matched += 1
        me['ds_pinned_layout_v1'] = True
        me['ds_persistent_brows_hidden_v1'] = True
        me.update()
    # The tangent-plane origin used to be the changing vertex mean of the mouth.
    # A fixed reference point keeps projection itself from adding another drift.
    for ob in objects:
        for mod in ob.modifiers:
            if mod.type != 'NODES' or not mod.node_group or not mod.node_group.name.startswith('DS_Face') or mod.node_group.get('ds_pinned_mouth_v1'):
                continue
            group = mod.node_group
            links = [l for l in group.links if l.from_node.bl_idname == 'GeometryNodeAttributeStatistic' and l.from_socket.name == 'Mean']
            if not links:
                continue
            values = {s.identifier: compat.gn_get(mod, s.identifier) for s in group.interface.items_tree
                      if getattr(s, 'in_out', None) == 'INPUT' and s.socket_type != 'NodeSocketGeometry'}
            group = group.copy()
            mod.node_group = group
            for key, value in values.items():
                compat.gn_set(mod, key, value)
            fixed = group.nodes.new('ShaderNodeCombineXYZ')
            fixed.name = 'DS Fixed Mouth Anchor'
            fixed.inputs['X'].default_value = layout['anchors']['mouth'][0]*scale
            fixed.inputs['Z'].default_value = layout['anchors']['mouth'][1]*scale
            links = [l for l in group.links if l.from_node.bl_idname == 'GeometryNodeAttributeStatistic' and l.from_socket.name == 'Mean']
            for link in links:
                target = link.to_socket
                group.links.remove(link)
                group.links.new(fixed.outputs[0], target)
            group['ds_pinned_mouth_v1'] = True
    REPORT[token] = {'matched': matched, 'missed': missed, 'species': species}
    import persistent_brows
    persistent_brows.ensure(arm, scale, objects, layout)
    _ready.add(token)


def brow_value(value, expression, arm):
    if value <= 1:
        return max(-1.0, value)
    species = REPORT[arm.as_pointer()]['species']
    return _layouts[species]['autoBrows'].get(str(expression), 0.0)

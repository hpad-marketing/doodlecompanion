from mathutils import Vector


def connect_plant_leaves(obj, asset_id=None):
    if obj.type != 'MESH' or (asset_id != 'scenery-plant' and
                              obj.name.split('.')[0] != 'scenery-plant' and
                              obj.get('dsl_model') not in ('plant', 'scenery-plant')):
        return False
    mesh = obj.data
    if mesh.get('ds_leaf_stems_connected') or len(mesh.vertices) != 1404:
        return False

    parent = list(range(len(mesh.vertices)))

    def root(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    for edge in mesh.edges:
        a, b = edge.vertices
        parent[root(a)] = root(b)

    parts = {}
    for vertex in mesh.vertices:
        parts.setdefault(root(vertex.index), []).append(vertex.index)
    components = list(parts.values())
    if [len(part) for part in components] != [130] + [20, 162] * 7:
        return False

    if mesh.users > 1:
        mesh = obj.data = mesh.copy()
    verts = mesh.vertices
    for stem, leaf in zip(components[1::2], components[2::2]):
        tip = sorted(stem, key=lambda index: verts[index].co.z)[-10:]
        center = sum((verts[index].co for index in tip), Vector()) / len(tip)
        bounds = [(min(verts[i].co[axis] for i in leaf), max(verts[i].co[axis] for i in leaf))
                  for axis in range(3)]
        target = Vector((sum(bounds[0]) / 2, sum(bounds[1]) / 2,
                         bounds[2][0] * .78 + bounds[2][1] * .22))
        for index in tip:
            verts[index].co += target - center
    mesh['ds_leaf_stems_connected'] = True
    mesh.update()
    return True

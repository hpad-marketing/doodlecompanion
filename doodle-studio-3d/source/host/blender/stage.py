"""Stage for a Doodle Studio 3D shot: the room set, light, outfit, accessories,
mouth set and the library items placed in the shot (props in hand, scenery,
effects, storytime pieces). Everything comes from the Doodle Library through its
own API, so the 3D app and the Blender add-on always build the same thing.

shot['stage'] = {"set": "bedroom", "setProps": {"rug": false, "books": true}, "time": "golden", "sky": "sunset",
                 "shadows": false, "outfit": "raincoat", "accessories": ["bowtie"],
                 "mouthSet": "mouths-bouncy"}
shot['items'] = [{"id": "prop-mug", "frame": 0, "hold": "R"},
                 {"id": "fx:rain", "frame": 0}, {"id": "react:heart", "frame": 40},
                 {"id": "story:time_skip", "frame": 0, "text": "3 hours later"}]
"""
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))


from plant_geometry import connect_plant_leaves
from ink_relief import lift_all as lift_flush_ink


def _library():
    """The Doodle Library add-on: the copy installed in Blender first (it matches the
    library on disk), then the copy that ships with Doodle Studio 3D."""
    try:
        import doodle_library.api as dl
        return dl
    except ImportError:
        pass
    import addon_utils
    for p in addon_utils.paths():
        if os.path.isdir(os.path.join(p, 'doodle_library')):
            sys.path.insert(0, p)
            break
    else:
        sys.path.insert(0, os.path.join(HERE, 'addons'))
    import doodle_library.api as dl
    return dl


def needed(shot):
    st = shot.get('stage') or {}
    return bool(shot.get('items') or any(st.get(k) for k in ('set', 'time', 'sky', 'sun', 'shadows', 'halftone', 'lighting', 'outfit', 'accessories', 'mouthSet', 'teethEnabled')))


def setup(shot, log):
    """Build the stage before the pose is keyed (outfits re-bind to the rig, sets load
    their sit spots). Returns the items to place after keying."""
    st = shot.get('stage') or {}
    arm = next((o for o in bpy.context.scene.objects
                if o.type == 'ARMATURE' and o.pose.bones.get('face')), None)
    if arm:
        arm.pose.bones['face']['ds_teeth_enabled'] = int(st.get('teethEnabled') is not False)
    if not needed(shot):
        return []
    dl = _library()
    done = []
    if st.get('set'):
        cam = bpy.context.scene.camera
        if cam is not None and cam.data.type != 'PERSP':
            cam.data.type = 'PERSP'  # the set inks itself for this camera instead of adding its own
        dl.switch_set(st['set'], keep_choices=False)
        for ob in bpy.context.scene.objects:
            connect_plant_leaves(ob)
        # flat ink details (clock hands in the dial) stand proud so they never flicker out
        lift_flush_ink(list(bpy.context.scene.objects), log)
        for pid, on in (st.get('setProps') or {}).items():
            try:
                dl.set_prop(pid, bool(on))
            except Exception as e:  # a piece renamed in a library update must not stop the render
                log(f'stage: no piece {pid!r} in {st["set"]}: {e}')
        moved = move_pieces(st.get('pieces') or {})
        if st.get('room'):
            reshape_room(st['room'], log)
        done.append('set ' + st['set'] + (' (%d pieces moved)' % moved if moved else ''))
    if st.get('time'):
        dl.set_time(st['time'])
    if st.get('sky'):
        dl.sky(st['sky'])
    dl.set_shadows(bool(st.get('shadows') or st.get('halftone')))
    sun = bpy.data.objects.get('DSL_Sun')
    if st.get('sun') and sun is not None:
        # the sun as turned in Blender over the live link: {rot: [x, y, z] degrees, energy}
        import math
        if st['sun'].get('rot'):
            sun.rotation_euler = [math.radians(float(a)) for a in st['sun']['rot']]
        if st['sun'].get('energy') is not None and sun.data:
            sun.data.energy = float(st['sun']['energy'])
    if st.get('halftone'):
        done.append('halftone %d materials' % halftone(int(st.get('halftone_cells') or 60)))
    # an id that isn't in this library (a typo, or a piece only on another PC) is skipped, never fatal (B10)
    if st.get('outfit'):
        try:
            dl.insert('outfit-' + st['outfit'])
            done.append('outfit ' + st['outfit'])
        except KeyError:
            log(f'stage: no outfit "{st["outfit"]}" in the library, skipped (library_list category outfit)')
    for acc in st.get('accessories') or []:
        try:
            acc = {'squareglasses': 'glasses_square', 'roundglasses': 'glasses_round'}.get(acc, acc)
            dl.insert('accessory-' + acc)
        except KeyError:
            log(f'stage: no accessory "{acc}" in the library, skipped')
    if st.get('mouthSet') not in (None, '', 'builtin'):
        # a set from mouths/mouth_sets.json by its id (mouths-bouncy, ...)
        from doodle_library import faces
        try:
            faces.use_mouth_set({'id': 'mouthset-' + st['mouthSet'], 'data': {'set': st['mouthSet']}})
            done.append('mouths ' + st['mouthSet'])
        except (KeyError, ValueError, FileNotFoundError) as exc:
            log(f'stage: mouth set unavailable: {exc}')
    log('stage: ' + (', '.join(done) or 'light only'))
    return [dict(i) for i in shot.get('items') or []]


def follow_seat(shot, arm, lifted, log):
    """Podcast mode (stage.seat): Bunny sits in a set piece. When the floor rule rests that piece's
    stroke a little higher, he goes up by the same amount, so he never sinks into the cushion."""
    seat = (shot.get('stage') or {}).get('seat')
    if not seat or arm is None:
        return 0.0
    want = '%s:%s' % ((shot.get('stage') or {}).get('set') or '', seat.get('piece') or 'chair')
    dz = next((cm / 100.0 for n, cm in lifted if n == want), 0.0)
    if dz:
        arm.location.z += dz
        bpy.context.view_layer.update()
        log('seat: he rises %.1f cm with %s' % (dz * 100, want))
    return dz


def move_pieces(pieces):
    """Set pieces moved in Doodle Studio 3D's view: {piece: {at: [dx, dy, dz], rot: deg about Z, scale}}.
    Things standing on a piece (dsl_on) move with it, as in the editor."""
    import math
    n = 0
    coll = bpy.data.collections.get('Doodle Set')
    obs = list(coll.all_objects) if coll else list(bpy.data.objects)
    for pid, xf in pieces.items():
        at, rot, sc = xf.get('at') or (0, 0, 0), float(xf.get('rot') or 0), float(xf.get('scale') or 1)
        for ob in obs:
            if ob.get('dsl_prop') == pid and not ob.get('dsl_shell'):
                ob.location = (ob.location.x + at[0], ob.location.y + at[1], ob.location.z + at[2])
                ob.rotation_euler.z += math.radians(rot)
                ob.scale = ob.scale * sc
                n += 1
            elif ob.get('dsl_on') == pid:
                ob.location = (ob.location.x + at[0], ob.location.y + at[1], ob.location.z + at[2])
    return n


def room_shape(room):
    """stage.room {depth, width}: multipliers on the set's floor plan, clamped like the editor's."""
    room = room or {}
    d = min(3.0, max(0.6, float(room.get('depth') or 1)))
    w = min(2.5, max(0.6, float(room.get('width') or 1)))
    return d, w


def reshape_room(room, log):
    """Push the back of the room away (depth) and spread it (width), as the editor's Room shape
    sliders do: the shell scales about the character, pieces behind him move out with it, and a
    piece standing on another moves with its base. Pieces in front of him stay put."""
    d, w = room_shape(room)
    if d == 1 and w == 1:
        return
    coll = bpy.data.collections.get('Doodle Set')
    obs = list(coll.all_objects) if coll else [o for o in bpy.data.objects if o.get('dsl_set')]
    shift = {}
    for ob in obs:
        if ob.get('dsl_prop') and not ob.get('dsl_shell') and not ob.get('dsl_on') and ob.parent is None:
            x, y = ob.location.x, ob.location.y
            shift[ob['dsl_prop']] = (x * (w - 1), y * (d - 1) if y > 0 else 0.0)
    for ob in obs:
        if ob.get('dsl_shell'):
            ob.scale = (ob.scale.x * w, ob.scale.y * d, ob.scale.z)
        elif ob.parent is None:
            sh = shift.get(ob.get('dsl_on') or ob.get('dsl_prop'))
            if sh:
                ob.location = (ob.location.x + sh[0], ob.location.y + sh[1], ob.location.z)
            if ob.get('dsl_prop') and ob.dimensions.x > 2.0:   # wall-long pieces (skirting) stretch with the room
                ob.scale = (ob.scale.x * w, ob.scale.y, ob.scale.z)
    bpy.context.view_layer.update()
    log(f'room shape: depth x{d:.2f}, width x{w:.2f}')


def halftone(cells=60):
    """Comic-book halftone: inside the toon materials, the cel-shadow factor is multiplied by a
    screen-space dot grid (Window coordinates), so shadows print as ink dots. Opt-in."""
    sc = bpy.context.scene
    aspect = sc.render.resolution_x / max(1, sc.render.resolution_y)
    n = 0
    for m in bpy.data.materials:
        if not m.get('dsl_toon') or not m.node_tree or m.get('dsl_halftone'):
            continue
        nt = m.node_tree
        mix = next((x for x in nt.nodes if x.bl_idname == 'ShaderNodeMix' and x.inputs['Factor'].is_linked and x.inputs['B'].is_linked
                    and x.inputs['B'].links[0].from_node.bl_idname == 'ShaderNodeMix' and not x.inputs['A'].is_linked), None)
        if mix is None:
            continue
        fac = mix.inputs['Factor'].links[0].from_socket
        tc = nt.nodes.new('ShaderNodeTexCoord')
        grid = nt.nodes.new('ShaderNodeVectorMath')
        grid.operation = 'MULTIPLY'
        grid.inputs[1].default_value = (cells * aspect, cells, 1.0)
        nt.links.new(tc.outputs['Window'], grid.inputs[0])
        frac = nt.nodes.new('ShaderNodeVectorMath')
        frac.operation = 'FRACTION'
        rotate = nt.nodes.new('ShaderNodeVectorRotate')
        rotate.rotation_type = 'Z_AXIS'
        rotate.inputs['Angle'].default_value = -0.5235987756
        nt.links.new(grid.outputs[0], rotate.inputs['Vector'])
        nt.links.new(rotate.outputs[0], frac.inputs[0])
        centre = nt.nodes.new('ShaderNodeVectorMath')
        centre.operation = 'SUBTRACT'
        centre.inputs[1].default_value = (0.5, 0.5, 0.0)
        nt.links.new(frac.outputs[0], centre.inputs[0])
        flat = nt.nodes.new('ShaderNodeVectorMath')
        flat.operation = 'MULTIPLY'
        flat.inputs[1].default_value = (1.0, 1.0, 0.0)
        nt.links.new(centre.outputs[0], flat.inputs[0])
        dist = nt.nodes.new('ShaderNodeVectorMath')
        dist.operation = 'LENGTH'
        nt.links.new(flat.outputs[0], dist.inputs[0])
        dot = nt.nodes.new('ShaderNodeMath')
        dot.operation = 'LESS_THAN'
        dot.inputs[1].default_value = 0.40
        nt.links.new(dist.outputs['Value'], dot.inputs[0])
        both = nt.nodes.new('ShaderNodeMath')
        both.operation = 'MULTIPLY'
        nt.links.new(fac, both.inputs[0])
        nt.links.new(dot.outputs[0], both.inputs[1])
        nt.links.new(both.outputs[0], mix.inputs['Factor'])
        m['dsl_halftone'] = 1
        n += 1
    return n


def _world_size(ob):
    """Longest side in metres, in the object's own axes (a turned box's world bounds would read up to 1.7x)."""
    if ob.type == 'EMPTY':
        return 0.0
    k = ob.matrix_world.to_scale()
    return max(abs(ob.dimensions[i] / (ob.scale[i] or 1) * k[i]) for i in range(3))


def fit_to_hand(ob, side, log):
    """Small one-hand props (mugs, phones, apples) are modelled at their own size; held by
    Bunny's short arms they come in no bigger than his hand allows, so they never reach into
    his head or shirt (B14). Long props (fist grips) and two-hand props keep their size."""
    try:
        from doodle_library import grips
        if grips.spec(ob).get('kind') not in ('hook', 'pinch', 'palm'):
            return
        hand = bpy.data.objects.get('BUNNY_hand.' + side)
        if hand is None:
            return
        bpy.context.view_layer.update()
        # world sizes: the grip empty the prop hangs from (and the rig) carry scale of their own
        h = _world_size(hand)
        big = _world_size(ob)
        cap = 1.0 * h
        if big > cap > 0:
            k = cap / big
            ob.scale = ob.scale * k
            bpy.context.view_layer.update()
            log(f'{ob.name}: {big * 100:.0f} cm scaled to {cap * 100:.0f} cm to fit his hand')
    except Exception as e:
        log(f'{ob.name}: hand fit skipped: {e}')


def assets_dir():
    """DeepInDoodles\\My assets: OBJs the user imports or sends from Blender."""
    return os.environ.get('DS3D_ASSETS') or ''


INKY = ('ink', 'black', 'line', 'outline', 'dark')


def add_asset(file, at, log):
    """Import one OBJ from My assets as a single scenery piece in the Doodle look.

    Its origin goes to the bottom centre, so `at` stands it on the floor like any
    library piece. Materials named like ink become ink lines, the rest flat mustard."""
    src = os.path.join(assets_dir(), os.path.basename(file))
    if not os.path.isfile(src):
        log(f'asset {file} missing in {assets_dir() or "(no My assets folder)"}')
        return None
    from doodle_library import style, assets
    from mathutils import Matrix, Vector
    before = set(bpy.data.objects)
    bpy.ops.wm.obj_import(filepath=src)   # y-up OBJ, made z-up on import
    new = [o for o in bpy.data.objects if o not in before and o.type == 'MESH']
    for o in bpy.data.objects:
        if o not in before and o.type != 'MESH':
            bpy.data.objects.remove(o)
    if not new:
        log(f'asset {file}: no meshes in it')
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in new:
        o.select_set(True)
    bpy.context.view_layer.objects.active = new[0]
    if len(new) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    pts = [v.co for v in ob.data.vertices]
    lo = Vector(((min(p.x for p in pts) + max(p.x for p in pts)) / 2, (min(p.y for p in pts) + max(p.y for p in pts)) / 2, min(p.z for p in pts)))
    ob.data.transform(Matrix.Translation(-lo))
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    assets.target_collection().objects.link(ob)
    mats = style.materials()
    if not ob.material_slots:
        ob.data.materials.append(mats['mustard'])
    for slot in ob.material_slots:
        nm = (slot.material.name if slot.material else '').lower()
        slot.material = mats['ink'] if any(k in nm for k in INKY) else mats['mustard']
    ob.name = 'ASSET_' + os.path.splitext(os.path.basename(file))[0]
    ob['dsl_id'] = 'asset:' + os.path.basename(file)
    ob.location = tuple(at) if at else (0.0, 0.8, 0.0)
    style.apply_style(ob, bpy.context.scene.camera, seed=hash(file) % 97 * 0.13)
    log(f'asset {file}: {len(ob.data.vertices)} points, doodle look')
    return ob


def place(items, log):
    """Library items, keyed at their frame (1-based in Blender)."""
    if not items:
        return
    dl = _library()
    for idx, it in enumerate(items):
        f = int(it.get('frame', 0)) + 1
        kind, _, name = it['id'].partition(':')
        try:
            if kind == 'fx':
                dl.add_effect(name, frame=f, amount=float(it.get('amount', 1.0)))
            elif kind == 'react':
                dl.react(name, f)
            elif kind == 'story':
                fn = {'time_skip': lambda: dl.time_skip(it.get('text') or 'Later', f),
                      'chat': lambda: dl.chat([tuple(m) for m in it.get('messages') or [('them', it.get('text') or 'hi')]], f),
                      'label': lambda: dl.pin_label(bpy.data.objects.get(it.get('target') or '') or bpy.data.objects['BUNNY_head'], it.get('text') or 'Label', frame=f),
                      'journey': lambda: dl.journey(it.get('stops') or ['Home', 'There'], f),
                      'end_screen': lambda: dl.end_screen(f),
                      'horror': lambda: dl.horror(True)}[name]
                fn()
            elif kind == 'sound':
                dl.story_sound(name, f, volume=float(it.get('volume', 0.8)))
            elif kind == 'asset':
                # My assets: an OBJ the user imported or made in Blender, drawn in the Doodle look
                ob = add_asset(name, it.get('at'), log)
                if ob is not None:
                    ob['ds_item'] = idx
                    import math
                    if it.get('rot'):
                        ob.rotation_euler = tuple(math.radians(float(a)) for a in it['rot'])
                    if it.get('scale'):
                        ob.scale = tuple(float(a) * b for a, b in zip(it['scale'], ob.scale))
            elif kind == 'text':
                # a 3D headline in chunky doodle lettering, above and behind the character unless placed
                ob = dl.add_text(it.get('text') or 'Text', location=it.get('at') or (0.0, 0.8, 1.25))
                if ob is not None:
                    ob['ds_item'] = idx
            else:
                hold = it.get('hold')
                side = hold if hold in ('L', 'R') else None
                ob = dl.insert(it['id'], frame=f, hold=False, location=it.get('at'))
                if ob is not None:
                    connect_plant_leaves(ob, it['id'])
                if hold and ob is not None:
                    from doodle_library import grips
                    try:   # held props take the cartoon size first (user: "Mix by use", 2026-11-03)
                        from doodle_library import truescale
                        truescale.set_use(ob, True, bool(grips._pack_grip(ob.get('dsl_id', ''))) and not str(ob.get('dsl_id', '')).startswith('prop-'))
                    except ImportError:
                        pass
                    fit_to_hand(ob, side or 'R', log)
                    _keep_f = bpy.context.scene.frame_current
                    bpy.context.scene.frame_set(f)   # grip from his pose at the item's own frame
                    rep = grips.attach(ob, side=side, frame=f, lift=bool(it.get('lift')), force_kind=it.get('grip'))
                    if it.get('until') is not None and hasattr(grips, 'hold_window'):
                        sides = ('R', 'L') if (rep or {}).get('kind') == 'two' else ((rep or {}).get('side') or side or 'R',)
                        grips.hold_window(sides, f, int(it['until']))
                    bpy.context.scene.frame_set(_keep_f)
                if ob is not None:
                    ob['ds_item'] = idx   # the editor's item index (the live Blender link maps moves back by it)
                # turn and size set in the editor's 3D view (degrees, XYZ)
                if ob is not None and not hold:
                    import math
                    if it.get('rot'):
                        ob.rotation_euler = tuple(math.radians(float(a)) for a in it['rot'])
                    if it.get('scale'):   # on top of the room (true) size the prop came in at
                        ob.scale = tuple(float(a) * b for a, b in zip(it['scale'], ob.scale))
                if ob is not None and it.get('until') is not None:
                    if f > 1:   # not there before its frame either (a bool key holds its value back to frame 0)
                        ob.hide_render = True
                        ob.keyframe_insert('hide_render', frame=f - 1)
                    for v, fr in ((True, f), (False, int(it['until']) + 2)):
                        ob.hide_render = not v
                        ob.keyframe_insert('hide_render', frame=fr)
                    ob.hide_render = False
                if it.get('jelly') and ob is not None:
                    import powers
                    powers.jelly(ob, f)
                if it.get('text') and hasattr(dl, 'set_label'):
                    try:
                        dl.set_label(ob, it['text'])
                    except Exception:
                        pass
            log(f'item {it["id"]} at frame {f}')
        except Exception as e:
            log(f'item {it["id"]} skipped: {e}')

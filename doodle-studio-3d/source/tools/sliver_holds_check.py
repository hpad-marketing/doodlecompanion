# bpy check for rules_scene.tidy_set: a set piece the camera crops to a sliver is hidden for a whole
# camera hold, never frame by frame (a drifting camera used to switch the bedroom clock on and off).
import sys, os, bpy
here = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(here, '..', 'host', 'blender', 'lib'), os.path.join(here, '..', 'host', 'blender')]
import rules_scene
BAD = False
def ok(c, m):
    global BAD
    print(('ok   ' if c else 'FAIL ') + m)
    BAD = BAD or not c
sc = bpy.context.scene
for o in list(sc.objects):
    bpy.data.objects.remove(o)
sc.render.resolution_x, sc.render.resolution_y = 1080, 1920
def piece(name, x):
    bpy.ops.mesh.primitive_cube_add(size=0.4, location=(x, 0, 0))
    o = bpy.context.object; o.name = 'room:' + name
    return o
camd = bpy.data.cameras.new('cam'); camd.lens = 35
cam = bpy.data.objects.new('cam', camd); sc.collection.objects.link(cam); sc.camera = cam
cam.rotation_euler = (1.5708, 0, 0)
N = 90
# frames 1-20: a still camera that crops the piece to a sliver the whole hold
# frames 21-60: a cut, then a slow drift right (the piece slides from centre frame to a sliver at the edge)
# frames 61-90: a cut back to the centre
def place(f):
    if f <= 20:
        x = 1.0
    elif f <= 60:
        x = (f - 21) * 0.025
    else:
        x = 0.0
    cam.location = (x, -3.0, 0)
    cam.keyframe_insert('location', frame=f)
for f in range(1, N + 1):
    place(f)
drift = piece('clock', -0.0)
edge = piece('chair', -0.5)
seen = {}
for o in (drift, edge):
    seen[o.name] = []
    for f in range(1, N + 1):
        sc.frame_set(f)
        seen[o.name].append(rules_scene._screen_share(sc, cam, o))
sl = lambda name, a, b: [x is not None and x[1] for x in seen[name][a - 1:b]]
ok(any(sl('room:clock', 21, 60)) and not all(sl('room:clock', 21, 60)), 'the drifting camera crops the clock to a sliver on SOME frames of its hold (the old flicker case)')
bpy.ops.mesh.primitive_cube_add(size=0.5, location=(0, 4, -3)); actor = bpy.context.object
moved, hidden = rules_scene.tidy_set(None, [], [actor], cam, N, print, 'room')
def hid(o):
    out = []
    for f in range(1, N + 1):
        sc.frame_set(f)
        out.append(o.hide_render)
    return out
h = hid(drift)
flips = sum(1 for i in range(1, N) if h[i] != h[i - 1])
ok(not any(h[20:60]), 'during the drift the clock stays visible on every frame (no on/off)')
ok(all(sl('room:clock', 1, 20)) and all(h[:20]) and not any(h[20:]), 'a hold that crops it to a sliver throughout hides it for exactly that hold: ' + str(hidden))
ok(flips == 1, f'it changes only at the cut ({flips} changes)')
sys.exit(1 if BAD else 0)

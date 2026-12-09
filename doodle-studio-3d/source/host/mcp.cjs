// Doodle Studio 3D's own MCP endpoint: http://127.0.0.1:54190/mcp (Streamable HTTP, JSON responses).
// Separate from the 2D Doodle Studio MCP; nothing here reads or writes the 2D app's config.
const VERSION = '2025-06-18';
const MAX_BODY = 64 * 1024 * 1024;   // a pasted image or audio clip fits; a runaway request does not

const TOOLS = [
  ['get_guide', 'Read the Doodle Studio 3D guide: what every feature does, recipes and known limits. Pass section (words from a heading, e.g. "camera" or "recipes") to get only matching sections.', { section: { type: 'string' } }],
  ['get_state', 'Read the open scene and its active shot: scene name, the ordered shot list, frame, length, fps, size, every current value and every key of the active shot.', {}],
  ['list_controls', 'List every controllable value (Bunny pose, face, camera) with its id, label, group and min/max. Expression, gaze and mouth names are included.', {}],
  ['set_values', 'Set Bunny pose, face and camera values, e.g. {"armL":90,"headYaw":20,"cam.lens":24}. With frame, jumps there first. key=true sets keys at that frame (default follows the app\'s Auto keys switch). Values are clamped to Bunny\'s joint limits.',
    { values: { type: 'object', additionalProperties: { type: 'number' } }, frame: { type: 'integer', minimum: 0 }, key: { type: 'boolean' } }, ['values']],
  ['key', 'Set keys for the current values of these ids at a frame (default: the whole Bunny pose and face).', { ids: { type: 'array', items: { type: 'string' } }, frame: { type: 'integer', minimum: 0 } }],
  ['delete_key', 'Remove one key.', { id: { type: 'string' }, frame: { type: 'integer', minimum: 0 } }, ['id', 'frame']],
  ['set_ease', 'Easing from a key to the next: ease, linear, in, out or hold.', { id: { type: 'string' }, frame: { type: 'integer' }, ease: { enum: ['ease', 'linear', 'in', 'out', 'hold'] } }, ['id', 'frame', 'ease']],
  ['goto', 'Move the playhead.', { frame: { type: 'integer', minimum: 0 } }, ['frame']],
  ['set_shot', 'Change the active shot\'s name (label) or length (frames), or the scene name, fps, width or height.', { scene: { type: 'string' }, name: { type: 'string' }, length: { type: 'integer', minimum: 1 }, fps: { type: 'integer', minimum: 12, maximum: 60 }, width: { type: 'integer' }, height: { type: 'integer' } }],
  ['add_shot', 'Add a shot right after the active one (auto-coded sh010, sh020, ...) and make it active. duplicate=true copies the active shot; otherwise it starts holding the pose and camera the active shot ends on.', { duplicate: { type: 'boolean' } }],
  ['select_shot', 'Make a shot active for editing, by code (e.g. "sh020") or 0-based index.', { shot: { type: ['string', 'integer'] } }, ['shot']],
  ['move_shot', 'Reorder: move a shot (code or index) to a new 0-based position in the scene.', { shot: { type: ['string', 'integer'] }, to: { type: 'integer', minimum: 0 } }, ['shot', 'to']],
  ['delete_shot', 'Delete a shot (code or index). Undo brings it back.', { shot: { type: ['string', 'integer'] } }, ['shot']],
  ['new_scene', 'Start a new blank scene with one shot (name, character: bunny, koala, frog; width/height, fps). Unsaved changes need force: true.', { name: { type: 'string' }, character: { type: 'string' }, width: { type: 'integer' }, height: { type: 'integer' }, fps: { type: 'integer' }, force: { type: 'boolean' } }],
  ['open_scene', 'Open a .ds3d scene file from inside the renders folder (DeepInDoodles). Unsaved changes need force: true.', { path: { type: 'string' }, force: { type: 'boolean' } }, ['path']],
  ['save_as', 'Save the scene under a new name (to DeepInDoodles\\<name>\\work\\<name>.ds3d) or to a .ds3d path inside the renders folder. The open scene then uses that file.', { name: { type: 'string' }, path: { type: 'string' } }],
  ['undo', 'Undo the last change.', {}],
  ['redo', 'Redo.', {}],
  ['save', 'Save the shot (to its file, or to DeepInDoodles\\<name>\\work\\ if it has none yet).', {}],
  ['render', 'Render the active shot in Blender in the background: cloth, springs, collision, then the 3D rule checks. The MP4 goes to DeepInDoodles\\<scene>\\work\\renders as <Scene>_<shot>_v###.mp4; logs and rule reports to work\\checks. still=frame renders one PNG; preview=true is half size without cloth. folder saves elsewhere (the user can pick one on Render).', { still: { type: 'integer', minimum: 0 }, preview: { type: 'boolean' }, folder: { type: 'string', description: 'Optional folder to save into (remembered for the scene). Must be DeepInDoodles or a folder the user picked on Render; empty string = back to DeepInDoodles.' } }],
  ['render_scene', 'Render every shot of the scene in order and join them into one video, work\\renders\\<Scene>_v###.mp4. Shots unchanged since their last render are reused. preview=true is half size without cloth. folder saves elsewhere.', { preview: { type: 'boolean' }, folder: { type: 'string', description: 'Optional folder to save into (remembered for the scene). Must be DeepInDoodles or a folder the user picked on Render; empty string = back to DeepInDoodles.' } }],
  ['apply_camera_preset', 'One-click camera presets. Pick a target (bunny, face, eyes, hands, feet, group = Bunny and every co-star, or a registered object) and frame it in a shot size (ews, ws, fs, mfs, ms, mcu, cu, ecu) and angle (eye, shoulder, hip, knee, ground, low, worm, high, overhead, dutch-l/r, tq-l/r, profile-l/r, back), or a view (pov, ots-l, ots-r, oth). move keys a camera move from frame (default the playhead) for seconds (push-in, pull-out, pan-l, whip-in-l, crane-up, arc-r, orbit, vertigo-in, handheld, follow...). list=true returns every id. lookAtCamera=true makes Bunny keep looking into the lens for the whole shot (neck first, then he re-plants his body); false turns it off. Returns a warning when the framing cuts off a co-star.',
    { list: { type: 'boolean' }, lookAtCamera: { type: 'boolean' }, target: { type: 'string' }, size: { type: 'string' }, angle: { type: 'string' }, placement: { enum: ['center', 'left', 'right'] }, view: { type: 'string' }, move: { type: 'string' }, seconds: { type: 'number', minimum: 0.1 }, frame: { type: 'integer', minimum: 0 } }],
  ['carousel', 'Snapshot carousel for Instagram: list the slides, snap a frame as a new slide, edit slides and speech bubbles, or export. action=list | snap (shot code/index and frame; default the playhead) | size (size: 4:5, 1:1 or 9:16) | move (slide, to) | remove (slide) | bubble (slide, bubble: {text, assetId: speech|thought|shout|whisper, tail: down-left|down-right|left|right|none, x, y as 0-1 fractions; index to edit an existing one, delete:true to remove it}) | export (renders every slide in Blender and saves numbered PNGs with bubbles to DeepInDoodles\\<scene>\\work\\carousel).',
    { action: { enum: ['list', 'snap', 'size', 'move', 'remove', 'bubble', 'export'] }, shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, size: { enum: ['4:5', '1:1', '9:16'] }, slide: { type: 'integer', minimum: 0 }, to: { type: 'integer', minimum: 0 }, bubble: { type: 'object' } }, ['action']],
  ['set_idle', 'Idle life for the active shot (or every shot with allShots=true): blink=true turns Auto blink on, twitch=true turns Auto ear twitch on (the Frog\'s eye bumps pop instead). blinkEvery / twitchEvery are the average seconds between them (each gap is randomised); seed fixes the timing so renders repeat. earWeight (0–100, default 50) controls ear lag and settling; 0 disables secondary ear motion. Keyed blinks and ear moves always win. Returns the settings and the frames where blinks and twitches land.',
    { earWeight: { type: 'number', minimum: 0, maximum: 100 }, blink: { type: 'boolean' }, twitch: { type: 'boolean' }, blinkEvery: { type: 'number', minimum: 1.5, maximum: 12 }, twitchEvery: { type: 'number', minimum: 2, maximum: 30 }, seed: { type: 'integer', minimum: 1, maximum: 9999 }, allShots: { type: 'boolean' } }],
  ['production', 'Production tools. action=history (undo history with labels) | undo_to (index: go back to just before that change) | presets | preset (name: apply a render preset to the scene) | estimate (render time at this PC\'s speed; preview) | preflight (the export gate: audio imported, lip sync sampled, captions short and in the safe zone below the face) | health (health check) | fix (fix: pick-blender, pick-library, autosave, relink-audio, trim-keys, renumber) | pack (scene + audio into work\\pack) | batch (files: more .ds3d scenes in DeepInDoodles to queue after this one; preview) | change_log (every Claude change this session + token meter) | revert_change (index: undo just that change; later edits stay) | meter (token estimate for this scene).',
    { action: { enum: ['history', 'undo_to', 'presets', 'preset', 'estimate', 'preflight', 'moderator_pass', 'health', 'fix', 'pack', 'batch', 'change_log', 'revert_change', 'meter'] }, index: { type: 'integer', minimum: 0 }, name: { type: 'string' }, note: { type: 'string' }, fix: { type: 'string' }, files: { type: 'array', items: { type: 'string' } }, preview: { type: 'boolean' } }, ['action']],
  ['workflow', 'Planning and speed tools. action=templates | from_template (template: storytime-reel, quick-take, music-reel, youtube-storytime, carousel; starts a new scene with named, timed shots) | status (with status: blocking, splined, polish or approved, and shot: sets it; without: lists every shot\'s status) | split (shot, frame: split a shot in two at that frame) | split_sentences (shot, transcript: split the shot at the pauses in the scene voice, one shot per sentence when the transcript is given) | beats (shot: markers on the beats of the scene audio) | rules (frame: live rule lights, arms in the head, feet off or into the floor, line weight) | snap (on) | layouts | save_layout (name) | use_layout (name) | shortcuts (every built-in and custom key).',
    { action: { enum: ['templates', 'from_template', 'status', 'split', 'split_sentences', 'beats', 'rules', 'snap', 'layouts', 'save_layout', 'use_layout', 'shortcuts'] }, template: { type: 'string' }, status: { enum: ['blocking', 'splined', 'polish', 'approved'] }, shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, transcript: { type: 'string' }, on: { type: 'boolean' }, name: { type: 'string' } }, ['action']],
  ['anim2', 'Pro animator tools. action=pick (x, y as 0-1 of the viewport: selects the part under that point) | ik_mode (on: drag hands and feet in the viewport) | ik (limb: armL, armR, legL, legR; target [x,y,z] in metres or offset [dx,dy,dz]: moves the hand or foot there and keys the arm or leg controls inside the joint limits, so IK and FK always agree) | end_point (limb: where the hand or foot is, in metres and as 0-1 of the viewport) | pin (limb, from, to: keeps it fixed in the world while the body moves, for planted feet and hands on things) | path (what: armL, armR, legL, legR, head, or null to hide; points: true returns them: motion path with frame dots and popping arcs) | fix_arcs (what) | curves (on: the graph editor in the timeline) | time_warp (warp: slow start, slow end, slow middle, fast middle; amount 0-2) | moving_hold (from, to, amount) | save_pose (name, part: face, hands, ears, upper, whole) | poses | apply_pose (name) | delete_pose (name) | copy_keys (from, to, part) | paste_keys (shot, at: works across shots and characters) | move_keys (keys [{id, f}], by: move several keys together) | add_layer (name) | layers | layer (index, on, weight 0-2, name, edit: true keys go to it, false back to base) | euler_filter | balance (on: centre of gravity over the feet) | reference (path to an mp4/webm/mov, offset seconds, opacity; clear: true removes it; viewport only, never rendered) | reference_info | retarget (character: carries the whole scene to that character inside its joint limits) | playblast (with the scene audio). shot and frame select where it acts.',
    { action: { enum: ['pick', 'ik_mode', 'ik', 'end_point', 'pin', 'path', 'fix_arcs', 'curves', 'time_warp', 'moving_hold', 'save_pose', 'poses', 'apply_pose', 'delete_pose', 'copy_keys', 'paste_keys', 'move_keys', 'add_layer', 'layers', 'layer', 'euler_filter', 'balance', 'reference', 'reference_info', 'retarget', 'playblast'] },
      shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, x: { type: 'number' }, y: { type: 'number' }, on: { type: 'boolean' }, limb: { enum: ['armL', 'armR', 'legL', 'legR'] },
      target: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, offset: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, from: { type: 'integer', minimum: 0 }, to: { type: 'integer', minimum: 0 }, step: { type: 'integer', minimum: 1 },
      what: { type: ['string', 'null'] }, points: { type: 'boolean' }, warp: { type: 'string' }, amount: { type: 'number' }, name: { type: 'string' }, part: { enum: ['face', 'hands', 'ears', 'upper', 'whole'] }, at: { type: 'integer', minimum: 0 },
      keys: { type: 'array', items: { type: 'object' } }, by: { type: 'integer' }, index: { type: 'integer' }, weight: { type: 'number' }, edit: { type: 'boolean' }, path: { type: 'string' }, clear: { type: 'boolean' }, opacity: { type: 'number' }, character: { enum: ['bunny', 'koala', 'frog'] } }, ['action']],
  ['story2', 'Storytime tools, part 2. action=cold_open (shot, seconds, text: the end of that shot opens the video, then a rewind card) | beat_map | add_beat (beat: hook, setup, rising, turn, climax, payoff, cta) | mood (shot, mood: calm, happy, tense, sad, scary, dreamy, or null; light false keeps the light) | moods | genre (genre: horror, action, romance, comedy, sad, mystery, triumph; frame) | gestures (strength: head nods and body leans from the voice on a "Gestures" layer; never the jaw) | eye_darts (every seconds, seed) | jump_scare (frame) | foley (whooshes and landings, replaces earlier auto sounds) | freeze_label (frame, text, seconds) | chapter_cards | sponsor (name, seconds: a segue shot after the active one) | shorts_plan | shorts (saves each "short:" marker or chapter as its own 9:16 scene with its slice of the voice) | retention (csv: YouTube Studio audience retention export; drawn on the timeline) | retention_clear. shot and frame select where it acts.',
    { action: { enum: ['cold_open', 'beat_map', 'add_beat', 'mood', 'moods', 'genre', 'gestures', 'eye_darts', 'jump_scare', 'foley', 'freeze_label', 'chapter_cards', 'sponsor', 'shorts_plan', 'shorts', 'retention', 'retention_clear'] },
      shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, seconds: { type: 'number', minimum: 0.2 }, text: { type: 'string' }, beat: { type: 'string' }, mood: { type: ['string', 'null'] }, light: { type: 'boolean' },
      genre: { type: 'string' }, strength: { type: 'number' }, every: { type: 'number', minimum: 0.4 }, seed: { type: 'integer' }, name: { type: 'string' }, csv: { type: 'string' } }, ['action']],
  ['post', 'Storytime part 3: what the scene render lays over and under the shots. action=look (shot, look: flashback, vhs or null) | photo (path: png/jpg/webp, frame, seconds, x, y, size, tilt: a real photo cut-in with an ink outline) | pip (path: a video, or clip_shot: a shot of this scene; corner tl/tr/bl/br, size: narrator picture-in-picture) | bubble (path or clip_shot, x, y, size: imagination bubble) | cuts | remove_cut (index) | music (path, volume 0-1, duck 0-1: a music bed that dips under the voice; path null removes it) | caption (text, frame, seconds, lang en/hi) | captions (lang) | caption_lang (lang) | highlight (on: word-by-word highlight) | clear_captions (lang) | srt_import (srt, lang) | srt_export (lang) | build (all: false for the active shot; returns the post plan and writes its PNGs to <Scene>\\work\\post). Markers drive the sound side: "bleep: 0.6", "voice: chipmunk" (high, low, giant, robot) up to "voice: normal", and "quiet" before a "scare" hushes the music. shot and frame select where it acts.',
    { action: { enum: ['look', 'photo', 'pip', 'bubble', 'cuts', 'remove_cut', 'music', 'caption', 'captions', 'caption_lang', 'highlight', 'clear_captions', 'srt_import', 'srt_export', 'build'] },
      shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, seconds: { type: 'number', minimum: 0.1 }, look: { type: ['string', 'null'] }, path: { type: ['string', 'null'] }, clip_shot: { type: ['string', 'integer'] },
      x: { type: 'number' }, y: { type: 'number' }, size: { type: 'number', minimum: 0.05, maximum: 1 }, tilt: { type: 'number' }, corner: { enum: ['tl', 'tr', 'bl', 'br'] }, index: { type: 'integer', minimum: 0 },
      volume: { type: 'number', minimum: 0, maximum: 1 }, duck: { type: 'number', minimum: 0, maximum: 1 }, text: { type: 'string' }, lang: { enum: ['en', 'hi'] }, on: { type: 'boolean' }, srt: { type: 'string' }, all: { type: 'boolean' } }, ['action']],
  ['cast', 'Co-stars: more characters in the shot (up to 5; same rig, look and rules as the lead; renders push them apart so bodies never touch). action=list | add (character: bunny, koala or frog; x, y metres, turn degrees; default: beside the lead, turned in) | remove (index) | place (index, x, y, turn, character) | key (index, values: {control: value}, frame) | copy (index, mirror: copy the lead\'s keys) | motion (index, id: library motion id, mirror, blend, frame) | clear_keys (index).',
    { action: { enum: ['list', 'add', 'remove', 'place', 'key', 'copy', 'motion', 'clear_keys'] }, shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 },
      index: { type: 'integer', minimum: 0 }, character: { enum: ['bunny', 'koala', 'frog'] }, x: { type: 'number' }, y: { type: 'number' }, turn: { type: 'number' },
      values: { type: 'object' }, mirror: { type: 'boolean' }, id: { type: 'string' }, blend: { type: 'integer', minimum: 0 } }, ['action']],
  ['bubbles', 'Animated speech bubbles, onomatopoeia bursts and a retro dialogue box for subtitles, each its own timeline layer with one block. Every one pops in from small with an overshoot, sizes to its text (a line break in text starts a new line) and renders with the shot. action=presets | list | add (preset, text, frame, seconds, speaker: lead, c0.. or null, x, y, w: text width 0.14-0.76, fill: mustard or ink, pop: soft, bouncy or snap, font: hand, chunky, pixel or term, name: the box tab, sync: words appear with the voice, boil, snap: false to place exactly, follow: false to stay put) | set (id or index, the same fields) | match (id or index, to: babble says the text as a Babble line and ends with it, voice ends with the recorded voice) | remove | clear. A speech bubble sits above its speaker by default and its tail stays on them. Bubbles snap inside the Instagram safe zone and off the eyes and mouth unless snap is false. Also shown as blocks in the blocks tool as layers b:<id>.',
    { action: { enum: ['presets', 'list', 'add', 'set', 'match', 'remove', 'clear'] }, shot: { type: ['string', 'integer'] }, at_frame: { type: 'integer', minimum: 0 }, id: { type: 'string' }, index: { type: 'integer', minimum: 0 }, preset: { type: 'string' }, text: { type: 'string' }, frame: { type: 'integer', minimum: 0 }, seconds: { type: 'number' }, length: { type: 'integer', minimum: 2 }, speaker: { type: ['string', 'null'] }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, fill: { enum: ['mustard', 'ink'] }, pop: { enum: ['soft', 'bouncy', 'snap'] }, font: { enum: ['hand', 'chunky', 'pixel', 'term'] }, name: { type: 'string' }, sync: { type: 'boolean' }, boil: { type: 'boolean' }, snap: { type: 'boolean' }, follow: { type: 'boolean' }, to: { enum: ['babble', 'voice'] } }],
  ['drawings', 'Drawings on their own layer, apart from the characters (like the 2D studio\'s cutaway doodles): imported SVGs or hand lines that draw on stroke by stroke and boil like a hand-drawn line. Every line is Bunny\'s line weight, ink or mustard only; filled shapes become their outline, text and images are left out. layer screen = over everything on the frame (laid on in the render); layer scene = standing in the 3D world at depth metres behind the character, facing the camera at the playhead. action=list | import (svg: the SVG text, or path: an .svg on this PC; name, layer, x, y = centre as frame fractions, size = height as a fraction of the frame, rot degrees, depth, frame = start frame (default the playhead), build = draw-on frames (default 18, 0 = at once), until = frame it disappears, noise 0-1 line boil (default 0.5), boil = frames per wobble (default 2), colour ink|mustard) | draw (strokes: [[[x, y], ...], ...] frame fractions y down, plus the same options) | set (index plus any of those) | place (index: stand a scene drawing where the camera sees it now) | remove (index) | clear. shot selects the shot, at_frame moves the playhead first.',
    { action: { enum: ['list', 'import', 'draw', 'set', 'place', 'remove', 'clear'] }, shot: { type: ['string', 'integer'] }, at_frame: { type: 'integer', minimum: 0 }, index: { type: 'integer', minimum: 0 },
      svg: { type: 'string' }, path: { type: 'string' }, name: { type: 'string' }, layer: { enum: ['screen', 'scene'] }, strokes: { type: 'array', items: { type: 'array', items: { type: 'array', items: { type: 'number' } } } },
      x: { type: 'number' }, y: { type: 'number' }, size: { type: 'number' }, rot: { type: 'number' }, depth: { type: 'number' }, frame: { type: 'integer', minimum: 0 }, build: { type: 'integer', minimum: 0 },
      until: { type: ['integer', 'null'] }, noise: { type: 'number', minimum: 0, maximum: 1 }, boil: { type: 'integer', minimum: 1, maximum: 12 }, colour: { enum: ['ink', 'mustard'] } }, ['action']],
  ['powers', 'Blender powers and pipeline tools. action=info | doodle (strokes: [[[x, y], ...], ...] frame fractions, y down; depth metres behind the character; draw: frames to draw on; frame) | clear_doodles | scatter (kind: grass, pebbles, flowers or leaves; count, radius, center [x, y]; never near the feet) | clear_scatter | crowd (count, rows, distance, cheer; off: true removes; never touches the character) | liquid (kind: splash, pour or puddle; frame; at [x, y, z]) | clear_liquids | fisheye (amount 0-1) | pano360 (on, width: equirectangular 360 video, tagged for VR players) | autoink (on: ink on imported models) | jelly (item index, on: the prop wobbles) | grain (amount 0-1: cinematic film grain on the scene, 0 = off) | paper (amount 0-1: paper grain on the joined scene) | transition (kind: dip or flash, frames; null = hard cut into this shot) | link (from, to, factor, offset: one control drives another) | unlink (index) | links | master (path: master Bunny .blend, null = built-in) | open_master | macro_start | macro_stop (name) | macros | macro_play (name, frame) | macro_delete (name).',
    { action: { enum: ['info', 'doodle', 'clear_doodles', 'scatter', 'clear_scatter', 'crowd', 'liquid', 'clear_liquids', 'fisheye', 'pano360', 'autoink', 'jelly', 'paper', 'transition', 'link', 'unlink', 'links', 'master', 'open_master', 'macro_start', 'macro_stop', 'macros', 'macro_play', 'macro_delete'] },
      shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, strokes: { type: 'array', items: { type: 'array', items: { type: 'array', items: { type: 'number' } } } }, depth: { type: 'number' }, draw: { type: 'integer', minimum: 1 },
      kind: { type: ['string', 'null'] }, count: { type: 'integer', minimum: 1 }, radius: { type: 'number' }, center: { type: 'array', items: { type: 'number' } }, rows: { type: 'integer' }, distance: { type: 'number' }, cheer: { type: 'boolean' }, off: { type: 'boolean' },
      at: { type: 'array', items: { type: 'number' } }, amount: { type: 'number', minimum: 0, maximum: 1 }, on: { type: 'boolean' }, width: { type: 'integer' }, item: { type: 'integer', minimum: 0 }, frames: { type: 'integer', minimum: 2 },
      from: { type: 'string' }, to: { type: 'string' }, factor: { type: 'number' }, offset: { type: 'number' }, index: { type: 'integer', minimum: 0 }, path: { type: ['string', 'null'] }, name: { type: 'string' } }, ['action']],
  ['features', 'Feature picks part 2. action=squash (kind: land, jump, bounce, recoil; frame, amount 2-30: belly squash with anticipation and overshoot; the face never changes size) | contact (limb: armL or armR, where: hip, belly or chest, from, to: the paw rests on that spot of the body and follows it; never into the head) | beat_cam (style: punch, sway or cut; amount; angles: names to cut between) | save_angle (name) | angles | delete_angle (name) | cut_to (name, frame: hard cut to a saved angle) | cam_markers ("cam: B" markers become cuts) | plan_path (points: [[x, y] metres, top view, character at 0,0, front is -y], from, to, step: the camera travels the path, eased) | plan_info (frame: where the camera is on the plan) | previz (on: grey viewport) | render_previz (scene: grey clay render) | stick (strokes: [[[x, y], ...], ...] frame fractions, y down; aspect: frame width/height; frame: pose from a stick figure) | script (text, captions: scene headings become shots, lines become markers, (actions) pick library motions and faces) | measure (frame: head size, neck and hip height, hands, feet, clips). Halftone shadows: set_stage halftone true.',
    { action: { enum: ['squash', 'contact', 'beat_cam', 'save_angle', 'angles', 'delete_angle', 'cut_to', 'cam_markers', 'plan_path', 'plan_info', 'previz', 'render_previz', 'stick', 'script', 'measure'] },
      shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, kind: { enum: ['land', 'jump', 'bounce', 'recoil'] }, amount: { type: 'number' }, from: { type: 'integer', minimum: 0 }, to: { type: 'integer', minimum: 0 }, limb: { enum: ['armL', 'armR'] }, where: { enum: ['hip', 'belly', 'chest'] },
      style: { enum: ['punch', 'sway', 'cut'] }, angles: { type: 'array', items: { type: 'string' } }, name: { type: 'string' }, points: { type: 'array', items: { type: 'array', items: { type: 'number' } } }, step: { type: 'integer', minimum: 1 },
      on: { type: 'boolean' }, scene: { type: 'boolean' }, strokes: { type: 'array', items: { type: 'array', items: { type: 'array', items: { type: 'number' } } } }, aspect: { type: 'number' }, text: { type: 'string' }, captions: { type: 'boolean' } }, ['action']],
  ['render_status', 'Progress of the current render (frame, frames, minutes left, queue).', {}],
  ['set_character', 'Put Bunny, the Koala or the Frog on stage for the whole scene. They share one rig, so every key, motion and camera move carries over; the Koala adds nose controls, and the Frog\'s ears are rigid eye bumps.', { character: { enum: ['bunny', 'koala', 'frog'] } }, ['character']],
  ['library_list', 'Search the Doodle Library on this PC and the built-in Blender pieces. category: motion (757 incl. mocap and performance), expression (faces and story beats), prop, scenery, set, outfit, accessory, effect, reaction, story, sound. Returns ids for library_use, plus mouthSets for set_stage. Without a query it lists the first matches of the category.',
    { category: { type: 'string' }, query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 500 } }],
  ['library_use', 'Use a library item in the active shot (or shot=code) at frame (default the playhead). A motion becomes editable keys from that frame (mirror=true swaps left and right; blend=N crossfades into the clip over N frames from the animation already there; the shot grows to fit). A face keys the expression, gaze and ears. A prop, scenery piece, effect (fx:rain), reaction (react:heart), storytime piece (story:time_skip with text, story:journey with text "Home, School") or sound (sound:pop) is placed in the shot and built in Blender at render time; hold="L" or "R" puts a prop in that hand. A set, outfit or accessory changes the stage (shotOnly=true for this shot only).',
    { id: { type: 'string' }, frame: { type: 'integer', minimum: 0 }, shot: { type: ['string', 'integer'] }, mirror: { type: 'boolean' }, blend: { type: 'integer', minimum: 0, maximum: 120 }, hold: { enum: ['L', 'R', ''] }, text: { type: 'string' }, at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, shotOnly: { type: 'boolean' } }, ['id']],
  ['set_stage', 'Set the stage the scene renders on: set (room id, e.g. "bedroom"), setProps ({"rug": false} to hide pieces of the set), room ({depth: 0.6–3, width: 0.6–2.5}: multipliers on the set floor plan; depth pushes the back wall and the pieces behind the character away, width spreads the room; 1 or null = as built), time (day, golden, night), sky (day, sunset, stars, storm), shadows (cel shadows, off unless true), halftone (true: the cel shadows print as ink dots; turns shadows on), outfit (track, ziphoodie, raincoat; brand black), accessories (["bowtie", "squareglasses", "necktie"]), mouthSet (an id from library_list mouthSets). null clears a key. shotOnly=true sets it for the active shot only, on top of the scene. Returns the merged stage.',
    { stage: { type: 'object' }, shotOnly: { type: 'boolean' } }, ['stage']],
  ['lighting', 'Shadows and 3-point light on the whole scene, characters included. shadows (true/false, off by default: the doodle rule), halftone (shadows print as ink dots), preset (classic, soft, dramatic, rim, top, rembrandt, loop, butterfly, split, clamshell, highkey, lowkey, silhouette, horror, or off), target (lead, costar:0, item:2: what the three lights centre on and follow), key, fill, back (light levels), turn (degrees round the target), height, distance (metres), soft (0-1), shade (how dark a shadow goes, 0.05-0.8). Shows live in the 3D view and renders the same. No arguments returns the state and the presets.',
    { shadows: { type: 'boolean' }, halftone: { type: 'boolean' }, preset: { type: ['string', 'null'] }, target: { type: 'string' }, key: { type: 'number' }, fill: { type: 'number' }, back: { type: 'number' }, turn: { type: 'number' }, height: { type: 'number' }, distance: { type: 'number' }, soft: { type: 'number' }, shade: { type: 'number' }, shotOnly: { type: 'boolean' } }],
  ['location', 'The Location row: cut one shot between sets over time (at most 4 different sets in a scene, e.g. the cafe plus three library sets), without splitting the voice or the animation. From each cut on, the shot stands in that set; before the first cut it shows its own stage (set_stage). action=list (every shot\'s cuts and spans) | sets (library set ids, and the ones in use) | set (set: a set id from library_list category set; where: frame in the shot, or seconds of scene time, e.g. from the transcript; a cut at frame 0 changes the opening set) | remove (frame of the cut) | clear (every cut in the shot) | cuts (cuts: [{frame or seconds within the shot, set}] replaces the shot\'s cuts in one undo step). shot: index (default the active shot). Renders split the shot into one part per location and join them, so the voice stays in sync.',
    { action: { enum: ['list', 'sets', 'set', 'remove', 'clear', 'cuts'] }, set: { type: 'string' }, frame: { type: 'integer', minimum: 0 }, seconds: { type: 'number', minimum: 0 }, shot: { type: 'integer', minimum: 0 }, cuts: { type: 'array', items: { type: 'object' } } }, ['action']],
  ['set_ink', 'One object\'s outline thickness, in percent of Bunny\'s line (100 is the default, 0 takes it off, up to 300). target: a set piece id (flowers, bench, tree-l: see set_stage and the library row), @lead, @costar0, or a number for an item index.',
    { target: { type: ['string', 'integer'] }, percent: { type: 'number', minimum: 0, maximum: 300 }, shotOnly: { type: 'boolean' } }, ['target', 'percent']],
  ['storyboard', 'Save a storyboard sheet PNG: every shot\'s first, middle and last frame from the live viewport, with its code, name, length, start time, set and outfit, in DeepInDoodles\\<scene>\\work\\storyboard.', {}],
  ['mirror_pose', 'Swap left and right in the whole pose and face and key it at frame (default the playhead).', { frame: { type: 'integer', minimum: 0 } }],
  ['blend_poses', 'Key an in-between of two poses at frame: a and b are value maps like set_values takes (e.g. from get_state values); t is 0 (all a) to 100 (all b). Faces switch at 50.', { a: { type: 'object' }, b: { type: 'object' }, t: { type: 'number', minimum: 0, maximum: 100 }, frame: { type: 'integer', minimum: 0 } }, ['a', 'b', 't']],
  ['materials', 'Materials tab: put a look on the whole scene, the characters, the set, all props or one prop, in a colour palette. Built-in looks (addon doodle_looks): ink-mustard (the flat Doodle Studio look; with a palette it repaints the flat fills), clay, cel, vinyl, felt, paper, ceramic; look add-ons such as ClayDoh appear in list once found (a new one is tested with one Blender frame before use). Palettes: brand (default, mustard and ink), sunbaked, teal-coral, playroom, dusk, sage, nursery, midnight. Characters stay mustard unless keepCharacter=false; outfits take the palette ink. Narrower targets win: item > props/set/character > scene. scope=scene (default, every shot) or shot (this shot only). The look shows in renders and in Open in Blender, not in the app\'s 3D view. action=list | apply (target scene|character|set|props|item, look, addon, params {id: value from list}, palette, ink true|false for the outline, keepCharacter, color #hex = one colour for every fill, item = prop index for target item) | clear (target) | light (key 0-8, fill 0-1, ambient 0-1.5, height deg, angle deg, softness 0-1, shadows bool; scene-wide, for lit looks).', { action: { type: 'string', enum: ['list', 'apply', 'clear', 'light'] }, target: { type: 'string', enum: ['scene', 'character', 'set', 'props', 'item'] }, look: { type: 'string' }, addon: { type: 'string' }, params: { type: 'object' }, palette: { type: 'string' }, ink: { type: 'boolean' }, keepCharacter: { type: 'boolean' }, color: { type: 'string' }, scope: { type: 'string', enum: ['scene', 'shot'] }, item: { type: 'integer' }, key: { type: 'number' }, fill: { type: 'number' }, ambient: { type: 'number' }, height: { type: 'number' }, angle: { type: 'number' }, softness: { type: 'number' }, shadows: { type: 'boolean' } }],
  ['set_shot_look', 'Per-shot look: horizonLock=true keeps the horizon level (roll and Dutch presets ignored); ink is the line weight in percent of Doodle Studio\'s ink (100 = normal, 40-250), applied to every line in the shot so weights stay equal. inkMode says how lines respond to the camera: thin (default) makes them finer as the camera pulls back so wide shots stay clean, never thicker than the line size up close; same keeps every line one size on screen at any distance or angle; grow also thickens them close up. inkLock is the older switch (true = same, false = grow). noise is the hand-drawn line wobble in percent (0 = clean, 50 = normal, 100 = rough sketch), redrawn every few frames. Rack focus is the cam.focus and cam.fstop values (focus 0 = all sharp). rules switches the built-in animation rules for this shot (all on by default; they shape the pose as it renders, nothing is checked or blocked): armInFront (a hand never hides behind the head from the camera; the arm comes forward in front of the face), faceClear (set pieces and placed props slide aside so they never block the face or body), propsOnFloor (props and set pieces on the floor rest their stroke a hair above it), eyeSize (eyes keep one size; the Frog ignores EAR Scale/Squash). Pass false to let a shot break one on purpose. captionSnap (scene-wide, default true) keeps captions inside the Instagram safe zone below the face and shrinks long lines to fit.', { horizonLock: { type: 'boolean' }, ink: { type: 'number', minimum: 40, maximum: 250 }, inkMode: { type: 'string', enum: ['thin', 'same', 'grow'] }, noise: { type: 'number', minimum: 0, maximum: 100 }, inkLock: { type: 'boolean' }, rules: { type: 'object', properties: { armInFront: { type: 'boolean' }, faceClear: { type: 'boolean' }, propsOnFloor: { type: 'boolean' }, eyeSize: { type: 'boolean' } } }, captionSnap: { type: 'boolean' } }],
  ['add_marker', 'Add (or re-label) a timeline marker with a note in the active shot, e.g. a beat, a cut point or an acting note. Markers show on the timeline ruler and the storyboard.', { frame: { type: 'integer', minimum: 0 }, note: { type: 'string' } }, ['note']],
  ['save_version', 'Save a named copy of the scene in DeepInDoodles\\<scene>\\work\\versions (the open scene and its file are not changed).', { label: { type: 'string' } }, ['label']],
  ['set_autosave', 'Autosave interval in minutes (0 = off) and how many copies to keep per scene. Returns the settings.', { minutes: { type: 'number', minimum: 0, maximum: 60 }, keep: { type: 'integer', minimum: 1, maximum: 50 } }],
  ['anim_tool', 'Animator tools on the active shot. action: breakdown (amount 0-100 favours previous..next key, -25..125 overshoots; keys at frame), overlap (part: body, head, ears, armL, armR, legL, legR; amount = frames of lag per control down the chain), simplify (amount = tolerance in degrees, default 0.75; removes keys the curves do not need), loop_check, make_loop (keys the last frame to match the first), retime (amount = speed, 0.8 slower / 1.25 faster, keys after frame move), stepped (on: blocking, keys hold), onion (on: ghost poses of the previous and next key), silhouette (on: figure in solid ink to check readability), mirror_view (on: flips the viewport only), playblast (viewport video with a frame counter to work\\playblast), turntable (the camera circles once over the shot).',
    { action: { enum: ['breakdown', 'overlap', 'simplify', 'loop_check', 'make_loop', 'retime', 'stepped', 'onion', 'silhouette', 'mirror_view', 'playblast', 'turntable'] }, amount: { type: 'number' }, part: { type: 'string' }, frame: { type: 'integer', minimum: 0 }, on: { type: 'boolean' } }, ['action']],
  ['blocks', 'Timeline layers and blocks, as in the 2D studio. Every character and drawing on the shot is a layer (layer: lead, c0.. for co-stars, d:<id> for a drawing). action=list | split {layer, frame} | move {layer, id, start} (a block moves with its keys) | trim {layer, id, start, end} | remove {layer, id} (a gap hides the character there, in the render too) | fill {layer, frame} | show {layer, on} (the eye, render too) | isolate {layer} (viewport only, no layer = off) | place {layer, place: screen, front, through or behind} for a drawing against the characters.',
    { action: { enum: ['list', 'split', 'move', 'trim', 'remove', 'fill', 'show', 'isolate', 'place'] }, layer: { type: 'string' }, id: { type: 'string' }, frame: { type: 'integer', minimum: 0 }, start: { type: 'integer', minimum: 0 }, end: { type: 'integer', minimum: 0 }, on: { type: 'boolean' }, place: { enum: ['screen', 'front', 'through', 'behind'] } }, ['action']],
  ['audio', 'Scene audio. action=effect sets a voice effect over the whole scene voice (preset: natural, squeaky, tiny, deep, giant, robot, radio, phone, megaphone, echo, cave, underwater, alien; or pitch -12..12 semitones, effect, mix 0..1, on; reset: true clears it; the recording stays untouched); action=transcribe writes the scene voice as timed words on this PC (language auto, english or hindi; the model downloads once); action=transcript reads them back; action=captions makes timed captions from them; action=import with path (a wav/mp3/m4a/aac/ogg/flac on this PC) sets the voice or music for the whole scene: it plays with the timeline, shows as a waveform and goes into scene renders; action=remove clears it; action=drive keys a control from the loudness over the active shot (id, min = value when quiet, max = value when loud, step frames between keys, default 2); action=lipsync keys the mouth from the voice, one mouth per syllable (the vowel shape, lips closing or narrowing at every syllable edge, teeth on s/f sounds, rest in silence; shot index or all: true for every shot; stem = path of a separated vocal-only file of the same song for the cleanest read over music, kept with the scene, an empty string clears it; engine classic for the older loudness reader; gate 0-1 silence level, default 0.1; hold min frames per mouth, default 2). action=cut removes from..to (frames of the shot; shot index, default the active one) from the scene voice: ripple true (default) closes the gap, so the voice after it, keys, captions, Babble lines, markers and items slide left together and the shot gets shorter; ripple false leaves silence and moves nothing. Returns the audio info or the keys made.',
    { action: { enum: ['import', 'remove', 'drive', 'lipsync', 'effect', 'transcribe', 'transcript', 'captions', 'cut'] }, from: { type: 'integer', minimum: 0 }, to: { type: 'integer', minimum: 0 }, ripple: { type: 'boolean' }, preset: { type: 'string' }, pitch: { type: 'number' }, effect: { type: 'string' }, mix: { type: 'number' }, on: { type: 'boolean' }, reset: { type: 'boolean' }, language: { type: 'string' }, path: { type: 'string' }, id: { type: 'string' }, min: { type: 'number' }, max: { type: 'number' }, step: { type: 'integer', minimum: 1, maximum: 12 }, shot: { type: 'integer', minimum: 0 }, all: { type: 'boolean' }, gate: { type: 'number', minimum: 0, maximum: 1 }, hold: { type: 'integer', minimum: 1, maximum: 6 }, stem: { type: 'string' }, engine: { enum: ['syllables', 'classic'] } }, ['action']],
  ['story', 'Storytime helpers for the whole scene. action=retention: hook strength of the first 2 s and every 4+ s stretch with no visual change; chapters: writes YouTube chapters (0:00 Title lines) from markers whose note starts with "Chapter:" to work\\<scene>_chapters.txt; loop_back: keys the last frame of the last shot to the opening pose so a Reel replays seamlessly; gags: running gags from markers noted "gag: ..."; bible: read the story bible, or update it with bible {premise, characters, rules}.',
    { action: { enum: ['retention', 'chapters', 'loop_back', 'gags', 'bible'] }, bible: { type: 'object' } }, ['action']],
  ['blender_live', 'Open in Blender, live: action=open opens the active shot in a full Blender window that stays in step with the app both ways (pose control bones, camera, playhead, props, set pieces, the sun; a new prop, set or shot rebuilds it there). action=status says whether Blender is live; action=close ends the link (the Blender window stays open with its own copy in work\\blender-live).', { action: { enum: ['open', 'status', 'close'], description: 'Default status.' } }],
  ['babble', 'Babble voice: typed dialogue spoken as cute gibberish, synthesised in the app (no recorded or sampled audio). Each line is placed at a frame of a shot; the scene voice is rebuilt as one file (mixed over the recorded voice if any), the speaker\'s mouth is keyed on every syllable and the line becomes timed captions. action=add (text, shot code/index default active, frame default playhead, who "lead" or a co-star index, mood neutral|happy|sad|angry|sleepy|shocked, style override); list; remove (id); clear; voice (character bunny|koala|frog, style syllables|letters|tones, pitch Hz 80-900, speed 0.4-2, range semitones 0-12, breath 0-0.5, croak 0-1, reset true) changes that character\'s voice for every line; preview (text, who, mood) plays it once; rebuild.',
    { action: { enum: ['add', 'list', 'remove', 'clear', 'voice', 'preview', 'rebuild'] }, text: { type: 'string' }, shot: { type: ['string', 'integer'] }, frame: { type: 'integer', minimum: 0 }, who: { type: ['string', 'integer'] }, mood: { enum: ['neutral', 'happy', 'sad', 'angry', 'sleepy', 'shocked'] }, style: { enum: ['syllables', 'letters', 'tones'] }, id: { type: 'string' }, character: { enum: ['bunny', 'koala', 'frog'] }, pitch: { type: 'number' }, speed: { type: 'number' }, range: { type: 'number' }, breath: { type: 'number' }, croak: { type: 'number' }, reset: { type: 'boolean' } }, ['action']],
  ['reels', 'Reels: five ready-to-fill 9:16 reel templates, and a script that becomes a first-draft scene. Both build a NEW scene: one shot per line, framed and moved by the camera presets (eye level, a low angle only for a hero ending), the beat\'s face and gesture keyed, co-stars for "KOALA:"/"FROG:" lines, babble voice with lip sync and captions (voice: babble, the default; captions = captions only; none = markers to record), key-word headlines (Impact caps at the top of the safe zone), Fill: markers on unfilled slots, and a loop back. action=templates (ids, slots, examples) | plan (template + fills, or text: the plan only, nothing built) | fill (template: reel-storytime, reel-three-things, reel-myth-fact, reel-pov-skit, reel-hot-take; fills: {slot: line}) | script (text: one line per shot, "NAME: line" for a speaker, [directions] e.g. [shrug] [close-up] [push in], *word* for the headline, "# Section", "HEADLINE: text"; headlines: marked, hook, all, off) | headline (text, frame, seconds: add one to the active shot) | headlines | clear_headlines.',
    { action: { enum: ['templates', 'plan', 'fill', 'script', 'headline', 'headlines', 'clear_headlines'] }, template: { type: 'string' }, fills: { type: 'object', additionalProperties: { type: 'string' } }, text: { type: 'string' }, voice: { enum: ['babble', 'captions', 'none'] }, headlines: { enum: ['marked', 'hook', 'all', 'off'] }, lead: { enum: ['bunny', 'koala', 'frog'] }, name: { type: 'string' }, frame: { type: 'integer', minimum: 0 }, seconds: { type: 'number' } }, ['action']],
  ['music', 'Music workspace: a studio for the scene\'s music. Songs are loops (sections, e.g. Verse, Chorus) holding one part per track; the song order lays loops over the animation (fill repeats it for the whole scene). Times are in beats from the start of the loop; notes are C4/F#3/60 or, on drum tracks, pad 0-15 or a pad name (Kick, Snare, Clap, Closed hat...). action=status (MIDI keyboard, song) | sounds (category) lists sound ids (gm:<General MIDI name>, syn:<synth>, kit:<drum kit>, sing:bunny|koala|frog) | song | notes (track, loop) | set (bpm, sig, key, scale, swing 0-0.6, fill, offset seconds, order [loop names], fit_scene) | add_track (name, sound) | set_track (track, sound, name, vol dB, pan, mute, solo, add_fx, fx_params, remove_fx index) | remove_track | add_loop (name, bars, copy_from) | set_loop (loop, name, bars, current) | add_notes (track, loop, notes [{t, d, note or pad, v 0-1}], replace) | clear | progression (track, loop, progression, style block|stabs|arp, seventh) | drums (track, loop, style) | quantize (grid beats, strength, humanize) | transpose (semitones) | play | stop | bounce (volume, duck): WAV in the work folder, set as the music bed that dips under the voice and goes into renders | export_wav | export_stems | export_midi | import_midi (data base64) | beat_moves (track, pad or note, moves nod|ears|bob|squash|sway|cam, amount, every, scope shot|scene): keys from the exact note times | sing (track, scope): mouth keys on every note | mapping | map (pad_mode drums|actions|faces|clips, knob/fader index + target, pad + action, src + target, puppet).',
    { action: { enum: ['status', 'sounds', 'song', 'notes', 'set', 'add_track', 'set_track', 'remove_track', 'add_loop', 'set_loop', 'add_notes', 'clear', 'progression', 'drums', 'quantize', 'transpose', 'play', 'stop', 'bounce', 'export_wav', 'export_stems', 'export_midi', 'import_midi', 'beat_moves', 'sing', 'mapping', 'map'] }, track: { type: ['string', 'integer'] }, loop: { type: ['string', 'integer'] }, name: { type: 'string' }, sound: { type: 'string' }, category: { type: 'string' },
      notes: { type: 'array', items: { type: 'object' } }, replace: { type: 'boolean' }, bpm: { type: 'number' }, sig: { type: 'integer' }, key: { type: ['string', 'integer'] }, scale: { type: 'string' }, swing: { type: 'number' }, fill: { type: 'boolean' }, offset: { type: 'number' }, order: { type: 'array' }, fit_scene: { type: 'boolean' },
      vol: { type: 'number' }, pan: { type: 'number' }, mute: { type: 'boolean' }, solo: { type: 'boolean' }, add_fx: { type: 'string' }, fx_params: { type: 'object' }, remove_fx: { type: 'integer' }, bars: { type: 'integer' }, copy_from: { type: ['string', 'integer'] }, current: { type: 'boolean' },
      progression: { type: 'string' }, style: { type: 'string' }, seventh: { type: 'boolean' }, grid: { type: 'number' }, strength: { type: 'number' }, humanize: { type: 'number' }, semitones: { type: 'integer' }, volume: { type: 'number' }, duck: { type: 'number' }, data: { type: 'string' },
      pad: { type: ['integer', 'string'] }, note: { type: ['string', 'integer'] }, moves: { type: 'array', items: { type: 'string' } }, amount: { type: 'number' }, every: { type: 'integer' }, scope: { enum: ['shot', 'scene'] },
      pad_mode: { type: 'string' }, knob: { type: 'integer' }, fader: { type: 'integer' }, target: { type: 'string' }, src: { type: 'string' }, puppet: { type: 'boolean' } }],
  ['podcast_mode', 'Podcast mode: Bunny (or the active character) sits in the gaming chair of the podcast room with a boom mic at his chin, framed shoulders-in like a streamer camera. action=on switches the stage to the podcast room, keys the seated pose (legs, seat height, no lean) on every shot (allShots=false: the active shot only) and frames him (frame=false keeps the camera). While seated, legs, seat height and body position are held to the chair for sliders, Pad and webcam; arms, head, face and torso stay free. action=off stands him up (the room stays). action=install builds the room into the Doodle Library with Blender (about a minute, once per PC). action=status says whether it is installed and on. Every room piece can be moved, turned, hidden or added to like any set (set_stage, library_use, import_model).', { action: { enum: ['on', 'off', 'status', 'install'], description: 'Default status.' }, allShots: { type: 'boolean', description: 'on: every shot (default) or only the active one.' }, frame: { type: 'boolean', description: 'on: re-frame shoulders-in (default true).' } }],
  ['import_model', 'My assets: add an OBJ model to the active shot at frame 0, drawn in the Doodle look (flat mustard, ink outline and crease lines; materials named ink/black become ink). The file is copied to DeepInDoodles\\My assets (a picture of it is made there) so it can be reused in any scene; it renders in Blender too. at=[x,y,z] in metres (floor z=0, Bunny at the origin, +y away from the camera); default beside the character. Move, turn or scale it by clicking it in the 3D view, or remove_item and import again with a new at. Without path it lists My assets (id, file, name, preview). Models made in Blender over the live link arrive the same way with its header button "Send to Doodle Studio".', { path: { type: 'string', description: 'Full path of an .obj on this PC, or a file name already in My assets.' }, at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, name: { type: 'string' } }],
  ['export_take', 'Export take: a range of the active shot straight from the 3D view to an MP4 (with the voice) plus a WAV of the same range, in <Scene>\\work\\takes\\, ready for Premiere. No Blender: every frame is stepped and drawn at the render size, so none can drop, and it takes seconds to minutes instead of hours. Range: from/to in seconds of the shot, else the marked In/Out, else the whole shot. width/height override the render size (even numbers). The look is what the 3D view shows: Blender-only steps (per-frame rule nudges, cloth) are not in it. Returns path, wav, frames, took (s), msPerFrame.', { from: { type: 'number', minimum: 0 }, to: { type: 'number', minimum: 0 }, width: { type: 'integer', minimum: 2 }, height: { type: 'integer', minimum: 2 } }],
  ['remove_item', 'Remove a placed library item from the active shot by its index in get_state items.', { index: { type: 'integer', minimum: 0 } }, ['index']],
];

// ---- crash-proofing: every tool call is checked against its schema before it reaches the editor,
// and editor errors come back as plain sentences an assistant can act on.
const typeName = t => (Array.isArray(t) ? t.join(' or ') : t);
const describeArg = (k, sc) => k + ' (' + (sc.enum ? 'one of ' + sc.enum.join(', ') : typeName(sc.type) || 'any') + ')';
// lenient where it is safe (a number sent as "12", a boolean sent as "true", an enum in another case),
// strict where the editor would otherwise get undefined, NaN or the wrong kind of value
function coerce(v, sc) {
  const types = sc.type ? [].concat(sc.type) : [];
  if (sc.enum) {
    if (sc.enum.includes(v)) return { v };
    const hit = typeof v === 'string' && sc.enum.find(e => typeof e === 'string' && e.toLowerCase() === v.trim().toLowerCase());
    return hit ? { v: hit } : { err: 'must be one of ' + sc.enum.join(', ') };
  }
  if (!types.length) return { v };
  if (v === null) return types.includes('null') ? { v } : { err: 'must be ' + typeName(sc.type) + ', not null' };
  for (const t of types) {
    if (t === 'string' && typeof v === 'string') return { v };
    if ((t === 'number' || t === 'integer') && typeof v === 'number' && Number.isFinite(v)) return { v: t === 'integer' ? Math.round(v) : v };
    if (t === 'boolean' && typeof v === 'boolean') return { v };
    if (t === 'object' && v && typeof v === 'object' && !Array.isArray(v)) return { v };
    if (t === 'array' && Array.isArray(v)) return { v };
  }
  // second pass: safe conversions from text
  for (const t of types) {
    if ((t === 'number' || t === 'integer') && typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return { v: t === 'integer' ? Math.round(Number(v)) : Number(v) };
    if (t === 'boolean' && (v === 'true' || v === 'false')) return { v: v === 'true' };
  }
  return { err: 'must be ' + typeName(sc.type) };
}
function checkArgs(name, args, schema) {
  if (args === undefined || args === null) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) throw Error(`${name}: arguments must be a JSON object such as {"frame": 0}, not ${Array.isArray(args) ? 'a list' : typeof args}.`);
  const props = schema.properties || {}, out = { ...args };
  const missing = (schema.required || []).filter(k => out[k] === undefined || out[k] === null);
  if (missing.length) throw Error(`${name} needs ${schema.required.map(k => describeArg(k, props[k] || {})).join(', ')}. Missing: ${missing.join(', ')}.`);
  const bad = [];
  for (const [k, sc] of Object.entries(props)) {
    if (out[k] === undefined) continue;
    const r = coerce(out[k], sc);
    if (r.err) { bad.push(`${k} ${r.err} (got ${JSON.stringify(out[k]).slice(0, 60)})`); continue; }
    if (typeof r.v === 'number' && sc.minimum !== undefined && r.v < sc.minimum) bad.push(`${k} must be ${sc.minimum} or more (got ${r.v})`);
    else if (typeof r.v === 'number' && sc.maximum !== undefined && r.v > sc.maximum) bad.push(`${k} must be ${sc.maximum} or less (got ${r.v})`);
    else out[k] = r.v;
  }
  if (bad.length) throw Error(`${name}: ${bad.join('; ')}.`);
  return out;
}
// editor-side failures in words: what happened and what to do next
function explain(name, e) {
  const m = String((e && e.message) || e || 'unknown error');
  if (/window is closed|Object has been destroyed|webContents.*destroyed/i.test(m)) return `${name} could not run: the Doodle Studio 3D window is closed. Open the app and try again.`;
  if (/ds3d\w* is not defined|Cannot read properties of undefined \(reading '(setValues|state|controls|names)'\)/.test(m)) return `${name} could not run: the editor is still loading. Try again in a few seconds.`;
  if (/Script failed to execute|Render frame was disposed|navigated|reload/i.test(m)) return `${name} could not run: the editor was reloading or busy. Call get_state to see what was applied, then try again.`;
  if (/^(TypeError|ReferenceError|RangeError)|Cannot read properties|is not a function|is not iterable/.test(m)) return `${name} hit an internal error in the editor: ${m}. Check the arguments against tools/list; if they are right, this is a Doodle Studio 3D bug, so tell the user. Call get_state to see what changed.`;
  return m;
}
// closest tool names for a typo ("set_value" -> set_values)
function nearest(name, names) {
  const d = (a, b) => { const r = Array.from({ length: b.length + 1 }, (_, i) => i); for (let i = 1; i <= a.length; i++) { let p = r[0]; r[0] = i; for (let j = 1; j <= b.length; j++) { const t = r[j]; r[j] = Math.min(r[j] + 1, r[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = t; } } return r[b.length]; };
  const n = String(name || '');
  return names.map(x => [x, d(n, x) - (x.includes(n) || n.includes(x) ? 2 : 0)]).sort((a, b) => a[1] - b[1]).filter(x => x[1] <= Math.max(3, n.length / 3)).slice(0, 3).map(x => x[0]);
}
// the tool reference in Help › Guide and get_guide, written from the live tool list so it never drifts
function toolReference(tools) {
  const lines = ['## MCP tool reference', '', `Every tool this build answers (${tools.length}), written from the app's own tool list. Every tool also takes \`force: true\`, used only after the user said yes.`, ''];
  for (const t of tools) {
    lines.push('### ' + t.name, '', t.description, '');
    const req = t.inputSchema.required || [];
    for (const [k, sc] of Object.entries(t.inputSchema.properties || {})) {
      if (k === 'force') continue;
      lines.push(`- \`${k}\`${req.includes(k) ? ' (required)' : ''}: ${sc.enum ? sc.enum.join(' / ') : typeName(sc.type) || 'any'}${sc.minimum !== undefined ? ', from ' + sc.minimum : ''}${sc.description ? '. ' + sc.description : ''}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

module.exports = ({ call, api }) => {
  const handlers = {
    get_guide: async a => {
      const md = await call("fetch('guide.md').then(r => r.text())");
      const full = md + '\n\n' + toolReference(tools);
      if (!a.section) return { guide: full };
      const q = String(a.section).toLowerCase(), parts = full.split(/\n(?=#{2,3} )/);
      // a matching ## section brings its ### subsections with it
      const hits = []; let inHit = false;
      for (const p of parts) {
        const head = p.split('\n')[0], level = (head.match(/^#+/) || [''])[0].length;
        if (level === 2) inHit = head.toLowerCase().includes(q);
        if (inHit || head.toLowerCase().includes(q)) hits.push(p);
      }
      return hits.length ? { guide: hits.join('\n\n') } : { guide: '', headings: parts.map(p => p.split('\n')[0]).filter(t => t.startsWith('#')) };
    },
    get_state: () => call('ds3d.state()'),
    list_controls: async () => ({ controls: await call('ds3d.controls()'), ...(await call('ds3d.names()')) }),
    set_values: a => call(`ds3d.setValues(${JSON.stringify(a.values || {})}, ${a.frame ?? 'null'}, ${a.key ?? 'null'})`),
    key: a => call(`ds3d.key(${JSON.stringify(a.ids || null)}, ${a.frame ?? 'null'})`),
    delete_key: a => call(`ds3d.deleteKey(${JSON.stringify(a.id)}, ${Number(a.frame)})`),
    set_ease: a => call(`ds3d.setEase(${JSON.stringify(a.id)}, ${Number(a.frame)}, ${JSON.stringify(a.ease)})`),
    goto: a => call(`(ds3d.goto(${Number(a.frame)}), ds3d.state())`),
    set_shot: a => call(`ds3d.setShot(${JSON.stringify(a)})`),
    undo: () => call('(ds3d.undo(), ds3d.state())'),
    redo: () => call('(ds3d.redo(), ds3d.state())'),
    save: () => call('ds3d.save()'),
    new_scene: a => call(`ds3d.newScene(${JSON.stringify(a || {})})`),
    open_scene: a => call(`ds3d.openScene(${JSON.stringify(a.path || '')})`),
    save_as: a => call(`ds3d.saveAs(${JSON.stringify(a || {})})`),
    render: a => call(`ds3d.render(${JSON.stringify(a || {})})`),
    render_scene: a => call(`ds3d.renderScene(${JSON.stringify(a || {})})`),
    add_shot: a => call(`ds3d.addShot(${!!a.duplicate})`),
    select_shot: a => call(`ds3d.selectShot(${JSON.stringify(a.shot)})`),
    move_shot: a => call(`ds3d.moveShot(${JSON.stringify(a.shot)}, ${Number(a.to)})`),
    delete_shot: a => call(`ds3d.deleteShot(${JSON.stringify(a.shot)})`),
    apply_camera_preset: a => call(a.list ? 'ds3dCameraPresets.list()' : `ds3dCameraPresets.apply(${JSON.stringify(a)})`),
    carousel: a => {
      const op = { list: 'ds3d.carousel()', snap: `ds3d.carouselSnap(${JSON.stringify(a.shot ?? null)}, ${a.frame ?? 'null'})`, export: '(ds3d.carouselExport(), ds3d.carousel())' }[a.action];
      if (op) return call(op);
      const edit = a.action === 'size' ? { size: a.size } : a.action === 'move' ? { slide: a.slide, to: a.to } : a.action === 'remove' ? { slide: a.slide, remove: true } : { slide: a.slide, bubble: a.bubble || {} };
      return call(`ds3d.carouselEdit(${JSON.stringify(edit)})`);
    },
    set_idle: a => call(`ds3d.setIdle(${JSON.stringify(a || {})})`),
    render_status: () => api['render-status'](),
    set_character: a => call(`ds3d.setCharacter(${JSON.stringify(a.character)})`),
    library_list: async a => {
      const r = await api.library();
      const extra = await call('ds3dLibraryExtra()');
      const words = String(a.query || '').toLowerCase().split(/\s+/).filter(Boolean);
      const rows = [...r.items, ...extra].filter(x => (!a.category || x.category === a.category) && words.every(w => (x.name + ' ' + (x.sub || '') + ' ' + (x.tags || []).join(' ') + ' ' + x.id).toLowerCase().includes(w)));
      return { found: r.found, dir: r.dir, total: rows.length, items: rows.slice(0, a.limit || 50).map(x => ({ id: x.id, name: x.name, category: x.category, sub: x.sub, frames: x.frames, loop: x.loop, description: x.description, ...(x.category === 'set' ? { room: x.data?.room, pieces: (x.data?.props || []).map(p => p.id) } : {}) })), mouthSets: r.mouthSets };
    },
    library_use: a => { const { id, ...opts } = a; return call(`ds3d.libraryUse(${JSON.stringify(id)}, ${JSON.stringify(opts)})`); },
    location: a => call(`ds3d.location(${JSON.stringify(a)})`),
    export_take: a => call(`ds3d.exportTake(${JSON.stringify(a || {})})`),
    podcast_mode: a => call(`ds3d.podcast(${JSON.stringify(a || {})})`),
    import_model: async a => {
      const list = await api['assets-list']();
      if (!a || !a.path) return list;
      const p = /[\\/]/.test(a.path) ? a.path : require('node:path').join(list.dir, a.path);
      return call(`ds3d.importAsset(${JSON.stringify({ path: p, at: a.at || null, name: a.name || null })})`);
    },
    set_stage: a => call(`ds3d.setStage(${JSON.stringify(a.stage || {})}, ${!!a.shotOnly})`),
    lighting: a => call(`ds3d.lighting(${JSON.stringify(a || {})})`),
    set_ink: a => call(`ds3d.setInk(${JSON.stringify(a.target)}, ${Number(a.percent)}, ${!!a.shotOnly})`),
    storyboard: () => call('ds3d.storyboard()'),
    mirror_pose: a => call(`ds3d.mirrorPose(${a.frame ?? 'null'})`),
    blend_poses: a => call(`ds3d.blendPoses(${JSON.stringify(a.a)}, ${JSON.stringify(a.b)}, ${Number(a.t)}, ${a.frame ?? 'null'})`),
    set_shot_look: a => call(`ds3d.setShotLook(${JSON.stringify(a || {})})`),
    materials: a => call(`ds3d.materials(${JSON.stringify(a || {})})`),
    add_marker: a => call(`ds3d.addMarker(${a.frame ?? 'null'}, ${JSON.stringify(a.note || '')})`),
    save_version: a => call(`ds3d.saveVersion(${JSON.stringify(a.label)})`),
    set_autosave: a => call(`ds3d.autosave(${JSON.stringify(a || {})})`),
    anim_tool: a => call(`ds3d.animTool(${JSON.stringify(a || {})})`),
    blocks: a => call(`ds3d.blocks(${JSON.stringify(a || {})})`),
    audio: a => a.action === 'effect' ? call(`ds3d.voiceFx(${JSON.stringify({ ...a, action: a.reset ? 'reset' : 'set' })})`)
      : a.action === 'cut' ? call(`ds3d.audioCut(${JSON.stringify({ from: a.from ?? null, to: a.to ?? null, shot: a.shot ?? null, ripple: a.ripple !== false })})`)
      : a.action === 'transcribe' ? call(`ds3d.transcribe(${JSON.stringify({ language: a.language })})`)
      : a.action === 'transcript' ? call(`ds3d.transcribe({ action: 'get' })`)
      : a.action === 'captions' ? call(`ds3d.transcribe({ action: 'captions' })`)
      : a.action === 'lipsync' ? call(`ds3d.lipsync(${JSON.stringify({ shot: a.shot ?? null, all: !!a.all, gate: a.gate ?? null, hold: a.hold ?? null, stem: a.stem ?? null, engine: a.engine ?? null })})`)
      : a.action === 'drive' ? call(`ds3d.audioDrive(${JSON.stringify(a.id)}, ${Number(a.min ?? 0)}, ${Number(a.max ?? 10)}, ${JSON.stringify({ step: a.step || 2 })})`)
      : call(`ds3d.importAudio(${a.action === 'remove' ? 'null' : JSON.stringify(a.path || '')})`),
    story: a => call(`ds3d.story(${JSON.stringify(a || {})})`),
    babble: a => call(`ds3d.babble(${JSON.stringify(a || {})})`),
    reels: a => call(`ds3d.reels(${JSON.stringify(a || {})})`),
    music: a => call(`ds3d.music(${JSON.stringify(a || {})})`),
    remove_item: a => call(`ds3d.removeItem(${Number(a.index)})`),
    blender_live: a => call(`ds3d.blenderLive(${JSON.stringify(a.action || 'status')})`),
    production: a => call(`ds3d.production(${JSON.stringify(a || {})})`),
    workflow: a => call(`ds3d.workflow(${JSON.stringify(a || {})})`),
    anim2: a => call(`ds3d.anim2(${JSON.stringify(a || {})})`),
    story2: a => call(`ds3d.story2(${JSON.stringify(a || {})})`),
    post: a => call(`ds3d.post(${JSON.stringify(a || {})})`),
    features: a => call(`ds3d.features(${JSON.stringify(a || {})})`),
    drawings: a => call(`ds3d.drawings(${JSON.stringify(a || {})})`),
    bubbles: a => call(`ds3d.bubbles(${JSON.stringify(a || {})})`),
    powers: a => call(`ds3d.powers(${JSON.stringify(a || {})})`),
    cast: a => call(`ds3d.cast(${JSON.stringify(a || {})})`),
  };
  // every tool takes force: true, the user's yes to a step that would otherwise ask (unsaved changes, low disk)
  const FORCE = { type: 'boolean', description: 'Only after the user said yes: goes ahead where the app would ask first.' };
  const tools = TOOLS.map(([name, description, props, required]) => ({ name, description, inputSchema: { type: 'object', properties: { ...props, force: props.force || FORCE }, ...(required ? { required } : {}) } }));

  const schemas = Object.fromEntries(tools.map(t => [t.name, t.inputSchema]));
  async function rpc(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request: send a JSON-RPC object such as {"jsonrpc":"2.0","id":1,"method":"tools/list"}' } };
    const { id, method, params } = msg;
    const ok = result => ({ jsonrpc: '2.0', id, result });
    try {
      if (method === 'initialize') return ok({ protocolVersion: params?.protocolVersion || VERSION, capabilities: { tools: {} }, serverInfo: { name: 'doodle-studio-3d', version: '1.0.0' },
        instructions: 'Doodle Studio 3D: pose Bunny in 3D, move a real camera, key it on a timeline and render in Blender. Track ids match the 2D Doodle Studio (armL, headYaw, ...); camera ids start with cam. A call that would need a yes from the user (unsaved changes, low disk) fails with "Needs a yes first": ask the user, then repeat it with force: true.' });
      if (method === 'ping') return ok({});
      if (method === 'tools/list') return ok({ tools });
      if (method === 'tools/call') {
        const fn = handlers[params?.name];
        if (!fn) { const near = nearest(params?.name, Object.keys(handlers)); return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Unknown tool ' + params?.name + (near.length ? '. Did you mean ' + near.join(', ') + '?' : '') + ' Call tools/list for every tool.' } }; }
        let args;
        try { args = checkArgs(params.name, params.arguments, schemas[params.name]); }
        catch (e) { return ok({ isError: true, content: [{ type: 'text', text: e.message }] }); }
        try {
          // the app logs each call (Claude change log, per-change undo, token meter)
          await call(`window.ds3dClaude && ds3dClaude.begin(${JSON.stringify(params.name)}, ${JSON.stringify(args).length}, ${!!args.force}, ${JSON.stringify(args)})`).catch(() => {});
          const out = await fn(args);
          const text = JSON.stringify(out ?? { ok: true });
          await call(`window.ds3dClaude && ds3dClaude.end(${text.length}, false)`).catch(() => {});
          return ok({ content: [{ type: 'text', text }] });
        } catch (e) {
          await call(`window.ds3dClaude && ds3dClaude.end(0, true)`).catch(() => {});
          return ok({ isError: true, content: [{ type: 'text', text: explain(params.name, e) }] });
        }
      }
      if (id === undefined) return null;   // notifications
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found: ' + method } };
    } catch (e) { return { jsonrpc: '2.0', id, error: { code: -32603, message: String(e && e.message || e) } }; }
  }

  // macro playback replays recorded tool calls through the same handlers
  const replay = async (name, args) => { const fn = handlers[name]; if (!fn) throw Error('Unknown tool ' + name); return fn(checkArgs(name, args, schemas[name])); };
  const handle = async function handle(req, res, body) {
    if (req.method === 'GET') { res.writeHead(405, { allow: 'POST' }); return res.end(); }
    if (req.method === 'DELETE') { res.writeHead(200); return res.end(); }
    // only local callers; refuse browser pages from other origins
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) { res.writeHead(403); return res.end('Forbidden origin'); }
    if (body.length > MAX_BODY) { res.writeHead(413); return res.end('Request too large'); }
    let msg;
    try { msg = JSON.parse(body); } catch { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: the request body is not valid JSON' } })); }
    const out = Array.isArray(msg) ? (await Promise.all(msg.map(rpc))).filter(Boolean) : await rpc(msg);
    if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out));
  };
  handle.replay = replay;
  handle.reference = () => toolReference(tools);
  return handle;
};
module.exports.checkArgs = checkArgs;
module.exports.explain = explain;
module.exports.toolReference = toolReference;

import { FACE_CONTROLS } from './webcam-face.js';
import { ARM_CONTROLS } from './webcam-tabletop.js';
const storeKey = 'ds3d.webcam.templates';
const templates = () => { try { return JSON.parse(localStorage.getItem(storeKey) || '[]'); } catch { return []; } };
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export function performancePanel(ctx, options) {
  const { h, say, valid, mode, recording } = options;
  const scene = ctx.scene();
  let request = 0, motion = null, lastClip = null, raf = 0, stopLoop = null, previewFrame = 0;
  const enabled = h('input', { type: 'checkbox', checked: !!scene.webcamMotionTriggers, 'aria-label': 'Gesture motion triggers' });
  const liveFace = h('input', { type: 'checkbox', checked: scene.webcamMotionOptions?.face !== false, 'aria-label': 'Keep live face over motions' });
  const liveArms = h('input', { type: 'checkbox', checked: !!scene.webcamMotionOptions?.arms, 'aria-label': 'Keep live arms over motions' });
  const inPlace = h('input', { type: 'checkbox', checked: scene.webcamMotionOptions?.inPlace !== false, 'aria-label': 'Keep motions in place' });
  const motionStatus = h('p', { class: 'wc-note', hidden: true, 'data-wc': 'motion-status' }, 'No motion playing. Hand shortcuts are configured in the Performance panel.');
  const scope = h('select', { 'aria-label': 'Loop target' }, h('option', { value: 'shot' }, 'Timeline section'), h('option', { value: 'motion' }, 'Triggered motion'));
  const input = h('input', { type: 'number', min: 0, value: 0, 'aria-label': 'Loop In frame' });
  const output = h('input', { type: 'number', min: 0, value: ctx.length() - 1, 'aria-label': 'Loop Out frame' });
  const looping = h('input', { type: 'checkbox', 'aria-label': 'Loop triggered motion' });
  const loopStatus = h('span', { class: 'wc-muted' });
  const templateName = h('input', { type: 'text', value: scene.webcamCameraTemplate?.name || 'My Bunny performance', maxlength: 60, 'aria-label': 'Camera template name' });
  const templateStatus = h('p', { class: 'wc-note', role: 'status', 'data-wc': 'template-status' });
  const templateList = h('select', { 'aria-label': 'Saved camera templates' });
  const assignments = () => scene.webcamMotions || {};
  const isMotion = key => !!assignments()[key] && scene.webcamActions?.[key] !== 'pose';
  const bounds = clip => {
    const range = scene.webcamMotionLoops?.[clip.id] || { in: 0, out: clip.frames - 1 };
    const start = clamp(Math.round(range.in), 0, clip.frames - 1);
    return { in: start, out: clamp(Math.round(range.out), start, clip.frames - 1) };
  };
  const allowed = id => !(liveFace.checked && FACE_CONTROLS.includes(id)) && !(liveArms.checked && ARM_CONTROLS.includes(id)) &&
    !(inPlace.checked && ['bodyX', 'bodyY', 'depth', 'turn'].includes(id));
  function saveOptions() {
    ctx.pushUndo('Motion performance settings'); scene.webcamMotionTriggers = enabled.checked;
    scene.webcamMotionOptions = { face: liveFace.checked, arms: liveArms.checked, inPlace: inPlace.checked }; ctx.changed();
  }
  enabled.addEventListener('change', () => { saveOptions(); options.enableChanged?.(); });
  for (const el of [liveFace, liveArms, inPlace]) el.addEventListener('change', saveOptions);
  function stopMotion() { request++; motion = null; cancelAnimationFrame(raf); ctx.motionOverlay(null); }
  function stopLoops() { stopLoop?.(); stopLoop = null; }
  function fillRange() {
    const range = scope.value === 'motion' && lastClip ? bounds(lastClip) : ctx.loopRange();
    input.value = range.in; output.value = range.out; if (looping.parentElement) looping.parentElement.hidden = scope.value !== 'motion';
    input.max = output.max = scope.value === 'motion' && lastClip ? lastClip.frames - 1 : ctx.length() - 1;
  }
  scope.addEventListener('change', fillRange);
  function saveRange(start = Number(input.value), end = Number(output.value)) {
    const max = scope.value === 'motion' && lastClip ? lastClip.frames - 1 : ctx.length() - 1;
    const range = { in: clamp(Math.round(start) || 0, 0, max), out: clamp(Math.round(end) || 0, 0, max) };
    if (range.out < range.in) range.out = range.in;
    if (scope.value === 'motion') {
      if (!lastClip) return say('Preview a library motion first, then mark its In and Out.');
      ctx.pushUndo('Motion loop range'); scene.webcamMotionLoops ||= {}; scene.webcamMotionLoops[lastClip.id] = range; ctx.changed();
    } else ctx.saveLoopRange(range);
    fillRange(); loopStatus.textContent = `In ${range.in} → Out ${range.out} · ${range.out - range.in + 1} frames`;
  }
  input.addEventListener('change', () => saveRange()); output.addEventListener('change', () => saveRange());
  function tick(now) {
    if (!motion || !valid()) { stopMotion(); return; }
    if (motion.recorded && !recording()) { stopMotion(); return; }
    const range = bounds(motion.clip), count = range.out - range.in + 1;
    const f = motion.recorded ? ctx.frame() - motion.atFrame : Math.floor((now - motion.atTime) * (ctx.fps?.() || 30) / 1000);
    if (!looping.checked && f >= count) { stopMotion(); motionStatus.textContent = 'Motion finished. Change/release your gesture to trigger again.'; return; }
    previewFrame = range.in + ((Math.max(0, f) % count) + count) % count;
    const values = Object.fromEntries(Object.entries(motion.clip.valuesAt(previewFrame)).filter(([id]) => allowed(id)));
    ctx.motionOverlay(values);
    motionStatus.textContent = `${motion.clip.name} · frame ${previewFrame} / ${motion.clip.frames - 1}${motion.recorded ? ' · recording' : ' · preview, no keys'}`;
    raf = requestAnimationFrame(tick);
  }
  async function play(key) {
    if (ctx.playing?.() && !recording()) return false;
    const assignment = assignments()[key]; if (!assignment) return false;
    if (motion && motion.clip.id === assignment.id) return true;
    stopMotion(); options.onMotion?.(); const token = request, wasRecording = recording();
    motionStatus.hidden = false; motionStatus.textContent = `Loading ${assignment.name}…`;
    try {
      const clip = await ctx.prepareMotion(assignment.id, !!assignment.mirror);
      if (!valid() || token !== request || wasRecording !== recording()) return false;
      if (!clip.ids.some(allowed)) { say('This motion only uses channels kept live. Turn off Keep live arms/face to preview it.'); return false; }
      lastClip = clip; if (scope.value === 'motion') fillRange();
      motion = { clip, atTime: performance.now(), atFrame: ctx.frame(), recorded: wasRecording };
      if (wasRecording) ctx.writeMotion(clip, ctx.frame(), bounds(clip), looping.checked, allowed);
      raf = requestAnimationFrame(tick); say(`${assignment.name} triggered. Live face/arm options choose what you control over the motion.`); return true;
    } catch (e) { motionStatus.textContent = `Motion unavailable: ${e.message}`; return false; }
  }
  function choose(key) {
    ctx.pickMotion(row => {
      if (!valid()) return;
      ctx.pushUndo('Assign gesture motion'); scene.webcamMotions ||= {}; scene.webcamActions ||= {};
      scene.webcamMotions[key] = { id: row.id, name: row.name, frames: row.frames }; scene.webcamActions[key] = 'motion';
      enabled.checked = true; scene.webcamMotionTriggers = true; ctx.changed(); options.assignmentsChanged(); options.enableChanged?.();
      say(`${options.gestures[key]} now triggers ${row.name}. Use Preview motion to test it.`);
    });
  }
  let gate = options.gate();
  function gesture(result, now) {
    if (!enabled.checked) return;
    let top = null;
    for (const hand of result?.gestures || []) {
      const item = hand[0]; if (item && (isMotion(item.categoryName) || scene.webcamPoses?.[item.categoryName]) && (!top || item.score > top.score)) top = item;
    }
    const key = gate(top?.categoryName, top?.score || 0, now); if (key) { if (isMotion(key)) play(key); else options.triggerPose?.(key); } return gate.state;
  }
  function refreshTemplates() {
    templateList.replaceChildren(h('option', { value: '' }, 'Choose a saved template…'), ...templates().map((t, i) => h('option', { value: i }, t.name)));
  }
  function saveTemplate() {
    const calibration = options.captureTemplate();
    if (!calibration) { templateStatus.textContent = 'Start camera, then use Set my resting pose once before saving your setup.'; return say(templateStatus.textContent); }
    const name = templateName.value.trim() || 'My Bunny performance';
    const template = { version: 1, name, character: ctx.character(), calibration,
      setup: Object.fromEntries(['webcamPoses','webcamMotions','webcamActions','webcamMotionTriggers','webcamMotionOptions','webcamMotionLoops','webcamMode','webcamTakeMode','webcamFaceSettings','webcamFaceMap','webcamTabletop','webcamBody'].map(k => [k, structuredClone(scene[k] ?? null)])) };
    const list = templates(), existing = list.findIndex(t => t.name === name); if (existing >= 0) list[existing] = template; else list.push(template);
    try { localStorage.setItem(storeKey, JSON.stringify(list)); } catch { return say('Template storage is full. Use a different app profile or free storage.'); }
    ctx.pushUndo('Save camera template'); if (calibration.faceCenter) { scene.webcamFaceSettings = { ...scene.webcamFaceSettings, center: structuredClone(calibration.faceCenter) }; template.setup.webcamFaceSettings = structuredClone(scene.webcamFaceSettings); try { localStorage.setItem('ds3d.webcam.faceCenter.' + ctx.character(), JSON.stringify(calibration.faceCenter)); } catch {} } scene.webcamCameraTemplate = template; ctx.changed(); refreshTemplates(); templateList.value = String(list.findIndex(t => t.name === name)); templateStatus.textContent = `Saved “${name}” on this device.`; say(`Saved “${name}”. Your camera alignment and shortcuts are ready for next time.`);
  }
  const timelineEl = h('div', { class: 'webcam-timeline-range' },
    h('div', { class: 'tl-row' }, h('b', {}, 'Loop range'), scope,
      h('div', { class: 'wc-loop-inputs' }, h('label', {}, 'In frame', input), h('label', {}, 'Out frame', output)),
      h('div', { class: 'wc-transport' },
        h('button', { onclick: () => saveRange(scope.value === 'motion' ? previewFrame : ctx.frame(), Math.max(Number(output.value), scope.value === 'motion' ? previewFrame : ctx.frame())) }, 'Mark In'),
        h('button', { onclick: () => saveRange(Math.min(Number(input.value), scope.value === 'motion' ? previewFrame : ctx.frame()), scope.value === 'motion' ? previewFrame : ctx.frame()) }, 'Mark Out'),
        h('button', { onclick: () => {
          if (scope.value === 'motion') {
            if (!lastClip) return say('Preview a motion first.');
            looping.checked = true; motion = { clip: lastClip, atTime: performance.now(), atFrame: ctx.frame(), recorded: false }; cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
          } else { stopLoops(); stopLoop = ctx.playLoop(ctx.loopRange()); }
        } }, 'Loop section'), h('button', { onclick: () => { stopLoops(); ctx.stopTimeline?.(); stopMotion(); } }, 'Stop loop'), h('button', { onclick: () => ctx.clearLoopRange?.() }, 'Use full shot')),
      h('label', { class: 'wc-check' }, looping, ' Repeat motion'), loopStatus), motionStatus
  );
  const el = h('div', { class: 'wc-performance' },
    h('label', { class: 'wc-check' }, enabled, ' Hand shortcuts'),
    h('div', { class: 'wc-transport' }, h('button', { onclick: () => { stopMotion(); options.clearPose?.(); } }, 'Return to live'), h('button', { onclick: saveTemplate, title: 'Save your camera alignment and hand shortcuts for next time. Use Save scene to keep your recorded animation.' }, 'Save my setup')), templateStatus, h('p', { class: 'wc-note' }, 'Save my setup keeps camera alignment and shortcuts. Save scene keeps your animation.'), options.shortcutGuide,
    h('details', {}, h('summary', {}, 'Motion settings'),
      h('label', { class: 'wc-check' }, liveFace, ' Keep live face over motions'), h('label', { class: 'wc-check' }, liveArms, ' Keep live arms over motions'),
      h('label', { class: 'wc-check' }, inPlace, ' Keep motions in place'),
      h('p', { class: 'wc-note' }, 'Choose Motion on a gesture card to connect a library clip. Preview writes no keys. During Record take, the triggered motion is keyed inside the take. Other gestures can change expressions while it plays.')),
    h('details', {}, h('summary', {}, 'My camera template'), h('label', {}, 'Template name', templateName),
      templateList,
      h('button', { onclick: () => {
        if (templateList.value === '') return say('Choose a template first.');
        const t = templates()[Number(templateList.value)]; if (!t || t.character !== ctx.character()) return say('This template belongs to another character.');
        stopLoops(); stopMotion(); ctx.pushUndo('Load camera template');
        for (const [key, value] of Object.entries(t.setup)) if (value !== null) scene[key] = structuredClone(value);
        scene.webcamCameraTemplate = structuredClone(t); ctx.changed(); options.loadTemplate(t); say(`Loaded “${t.name}”. Start the camera and recalibrate if your camera or seat moved.`);
      } }, 'Use template'), h('p', { class: 'wc-note' }, 'Templates keep your neutral pose and control setup on this device. Camera pictures are never stored.')));
  fillRange(); refreshTemplates();
  return { el, timelineEl, get armOverride() { return motion && !liveArms.checked && motion.clip.ids.some(id => ARM_CONTROLS.includes(id)) ? motion.clip.name : null; }, get enabled() { return enabled.checked; }, isMotion, play, choose, gesture,
    assignment: key => assignments()[key],
    beforeRecord() { stopLoops(); stopMotion(); },
    pauseForPlayback() { stopMotion(); motionStatus.hidden = true; },
    recordingChanged() { el.inert = recording(); timelineEl.inert = recording(); if (!recording()) stopMotion(); },
    range: () => ctx.loopRange(),
    resetGate() { gate = options.gate(); },
    close() { stopMotion(); },
  };
}

const endpoint = '/obs-frame';
const headers = { 'x-ds3d-obs': '1' };
let enabled = false, pending = false, last = 0;
let status, toggle;

export function publishObs(view, time) {
  if (!enabled || pending || time - last < 1000 / 30) return;
  pending = true;
  last = time;
  sendFrame(view).catch(error => {
    if (enabled && status) status.textContent = error.message;
  }).finally(async () => {
    try {
      if (!enabled) await clearFrame();
    } finally {
      pending = false;
    }
  });
}

async function sendFrame(view) {
  const canvas = view.renderObsFrame();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.88));
  if (!blob || !enabled) return;
  const response = await fetch(endpoint, { method: 'POST', headers, body: blob });
  if (!response.ok) throw Error('OBS Live could not send the character frame.');
  if (enabled && status) status.textContent = 'Sending character video to OBS';
}

async function clearFrame() {
  try { await fetch(endpoint, { method: 'DELETE', headers }); } catch {}
}

export function obsFeedLabel() {
  return enabled ? 'Stop OBS feed' : 'Start OBS feed';
}

export async function toggleObsFeed(startPerformance, reportError) {
  enabled = !enabled;
  for (const button of document.querySelectorAll('[data-obs-toggle]')) {
    button.textContent = obsFeedLabel();
  }
  if (toggle) toggle.textContent = obsFeedLabel();
  if (status) status.textContent = enabled ? 'Starting video output…' : 'Output is off';
  if (enabled) {
    try { await startPerformance(); }
    catch (error) {
      if (enabled) reportError(`OBS feed is on. ${error.message}`);
    }
  } else if (!pending) {
    pending = true;
    try { await clearFrame(); } finally { pending = false; }
  }
}

export function showObsLive({ h, startPerformance, dimensions }) {
  let dialog = document.getElementById('obs-live');
  if (dialog) {
    dialog.querySelector('[data-obs-size]').textContent = sizeLabel(dimensions());
    if (!dialog.open) dialog.showModal();
    return;
  }
  const url = new URL('/obs.html', location.href).href;
  const size = h('p', { 'data-obs-size': '' }, sizeLabel(dimensions()));
  const source = h('input', { readonly: true, 'aria-label': 'OBS Browser Source URL', style: 'width: min(380px, 65vw)', onclick: event => event.target.select() });
  source.value = url;
  status = h('p', { role: 'status' }, 'Output is off');
  toggle = h('button', { class: 'primary', onclick: async () => {
    if (!enabled) dialog.close();
    await toggleObsFeed(startPerformance, message => {
      status.textContent = message;
      if (!dialog.open) dialog.showModal();
    });
  } }, obsFeedLabel());
  dialog = h('dialog', { id: 'obs-live', style: 'max-width: 550px; background: Canvas; color: CanvasText; color-scheme: light dark' },
    h('h2', {}, 'OBS Live'),
    h('p', {}, 'Add a Browser Source in OBS and paste this URL. The character appears over your scene with a transparent background.'),
    source,
    h('button', { onclick: async event => {
      const button = event.currentTarget;
      try { await navigator.clipboard.writeText(url); button.textContent = 'Copied'; }
      catch { source.select(); button.textContent = 'Press Ctrl+C'; }
    } }, 'Copy URL'),
    size,
    h('p', {}, 'Use your microphone in OBS. Leave DS3D open with Performance tracking running.'),
    toggle, ' ',
    h('button', { onclick: () => dialog.close() }, 'Close'),
    status);
  document.body.append(dialog);
  dialog.showModal();
}

function sizeLabel([width, height]) {
  return `Browser Source size for this framing — ${width} × ${height} at 30 FPS.`;
}

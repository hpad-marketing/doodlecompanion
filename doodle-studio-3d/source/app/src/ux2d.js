// The 2D Doodle Studio's panel organisation for Doodle Studio 3D: three docks (Canvas, Tools,
// Timeline) with title bars. Drag a title onto another dock to swap them, pull it outside the
// window to detach it into its own window (a second screen), close that window to dock it back.
// Detached docks keep the same DOM, model, undo and autosave: nothing is copied.
const KEY = 'ds3d.docks.v1';
const NAMES = { canvas: 'Canvas', tools: 'Tools', timeline: 'Timeline' };
const AREAS = ['canvas', 'tools', 'timeline'];
const DEFAULT = { layout: 'classic', areas: { canvas: 'canvas', tools: 'tools', timeline: 'timeline' }, canvasW: null, timelineH: null, canvasH:null, floating:{}, maximized:null, detached: {}, bounds: {} };
export const LAYOUTS = [['classic', 'Canvas left'], ['canvas-right', 'Canvas right'], ['timeline-wide', 'Timeline full width'], ['timeline-wide-right', 'Canvas right, timeline full width']];

let state = load(), ctx = null, quitting = false;
const pops = {};   // dock -> window
function load() { let value={};try{value=JSON.parse(localStorage.getItem(KEY)||'{}');}catch{}return {...DEFAULT,...value,areas:{...DEFAULT.areas,...value.areas},floating:{...value.floating},detached:{...value.detached},bounds:{...value.bounds}}; }
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }
const dockEl = name => (pops[name] && !pops[name].closed ? pops[name].document : document).getElementById('dock-' + name);

// every document the docks live in (the main window and any detached windows)
export const docs = () => [document, ...Object.values(pops).filter(w => w && !w.closed).map(w => w.document)];
export function query(sel) { for (const d of docs()) { const el = d.querySelector(sel); if (el) return el; } return null; }
export const isDetached = name => !!(pops[name] && !pops[name].closed);
export const winOf = el => el?.ownerDocument?.defaultView || window;

export function apply() {
  const ws = document.getElementById('workspace');
  ws.dataset.layout = state.layout;
  const compact=innerWidth<=900;ws.classList.toggle('compact-workspace',compact);
  const available=AREAS.filter(n=>!isDetached(n)&&!state.floating?.[n]&&!state.hidden?.[n]);
  if(!available.includes(state.activePane))state.activePane=available.includes('timeline')?'timeline':available[0];
  for(const button of ws.querySelectorAll('.dock-switcher button'))button.setAttribute('aria-pressed',String(button.dataset.pane===state.activePane));
  for (const n of AREAS) { const el = document.getElementById('dock-' + n); if (el) el.style.gridArea = state.areas[n] || n; }
  const width=ws.clientWidth||innerWidth,height=ws.clientHeight||innerHeight-30;
  ws.style.setProperty('--canvas-width',Math.max(180,Math.min(width-280,state.canvasW||width*.35))+'px');
  ws.style.setProperty('--canvas-height',Math.max(96,Math.min(height-320,state.canvasH||height*.23))+'px');
  ws.style.setProperty('--timeline-height',Math.max(200,Math.min(height-160,state.timelineH||Math.min(460,height*.44)))+'px');
  for (const n of AREAS) {
    const hide = !isDetached(n) && !!state.hidden?.[n];
    ws.classList.toggle('no-' + (state.areas[n] || n), isDetached(n) || !!state.floating?.[n] || hide);
    const el = document.getElementById('dock-' + n); if (el) el.hidden = hide||(compact&&!state.floating?.[n]&&state.maximized!==n&&state.activePane!==n);
  }
  for(const n of AREAS){const el=dockEl(n);if(!el||isDetached(n))continue;const floating=!!state.floating?.[n],max=state.maximized===n;el.classList.toggle('floating-dock',floating);el.classList.toggle('maximized-dock',max);
    if(floating||max){const b=max?{x:8,y:38,w:innerWidth-16,h:innerHeight-46}:panelBounds(state.floating[n]);Object.assign(el.style,{position:'fixed',left:b.x+'px',top:b.y+'px',width:b.w+'px',height:b.h+'px',gridArea:'auto'});}
    else{for(const k of ['position','left','top','width','height'])el.style[k]='';el.style.gridArea=compact?'active':state.areas[n]||n;}}
  ctx?.resized();
}
const panelBounds=b=>{const w=Math.max(Math.min(280,innerWidth-16),Math.min(innerWidth-16,b.w||640)),h=Math.max(Math.min(220,innerHeight-46),Math.min(innerHeight-46,b.h||420));return {w,h,x:Math.max(8,Math.min(innerWidth-w-8,b.x??80)),y:Math.max(38,Math.min(innerHeight-h-8,b.y??100))};};
export function floatDock(name,bounds){if(name==='canvas'){ctx?.popOut();return;}if(isDetached(name)){pops[name].focus();return;}const el=dockEl(name),r=el.getBoundingClientRect();state.floating={...state.floating,[name]:panelBounds(bounds||{x:r.x+24,y:r.y+16,w:Math.max(400,r.width),h:Math.max(320,r.height)})};state.maximized=null;save();apply();markButtons();}
export function focusPane(name){if(innerWidth>900)return;if(state.floating?.[name]){if(state.maximized!==name)maximize(name);return;}state.activePane=name;save();apply();}
export function maximize(name){state.maximized=state.maximized===name?null:name;save();apply();markButtons();}
// hide a dock for more room (Ctrl+Shift+H hides the tools panel, as Hide Assistant does in Doodle Studio)
export function toggleHidden(name, on) {
  if (name === 'canvas') return false;
  state.hidden = { ...(state.hidden || {}), [name]: on ?? !state.hidden?.[name] };
  save(); apply();
  return state.hidden[name];
}
export const isHidden = name => !!state.hidden?.[name];
export function setLayout(name) {
  if (!LAYOUTS.some(l => l[0] === name)) throw Error('Layout must be one of ' + LAYOUTS.map(l => l[0]).join(', '));
  state.layout = name; state.areas = { ...DEFAULT.areas }; save(); apply();
  return name;
}
export function swap(a, b) {
  if (a === b) return;
  const t = state.areas[a]; state.areas[a] = state.areas[b]; state.areas[b] = t;
  save(); apply();
  ctx?.toast(`${NAMES[a]} and ${NAMES[b]} swapped places`);
}
export const layoutState = () => JSON.parse(JSON.stringify(state));
export function setLayoutState(L) { if (!L) return; state = { ...DEFAULT, ...L, detached: state.detached, bounds: state.bounds }; save(); apply(); }
export function setSizes({ canvasW, timelineH,canvasH }) {
  if (canvasW != null) state.canvasW = Math.round(Math.max(180, Math.min(innerWidth - 280, canvasW)));
  if (timelineH != null) state.timelineH = Math.round(Math.max(200, Math.min(innerHeight - 190, timelineH)));
  if(canvasH!=null)state.canvasH=Math.max(96,Math.min(innerHeight-350,canvasH));
  save(); apply();
}

// ---------------------------------------------------------------- detach / dock back
export function detach(name) {
  // the 3D view keeps its GPU context in the main window: its second-screen window is a live mirror
  if (name === 'canvas') { ctx?.popOut(); return true; }
  if (isDetached(name)) { pops[name].focus(); return true; }
  if (ctx?.busy?.()) { ctx.toast('Finish playback, the render check or the current drag before detaching'); return false; }
  if(state.floating?.[name])dockBack(name);if(state.maximized===name){state.maximized=null;apply();}
  const el = document.getElementById('dock-' + name);
  const b = state.bounds[name] || {};
  const feat = `width=${b.w || (name === 'timeline' ? 1600 : 1000)},height=${b.h || (name === 'timeline' ? 460 : 900)}${b.x != null ? `,left=${b.x},top=${b.y}` : ''}`;
  const w = window.open('', 'ds3d-panel-' + name, feat);
  if (!w) { ctx?.toast('The window was blocked'); return false; }
  const d = w.document;
  d.open(); d.write('<!doctype html><html><head><meta charset="utf-8"><title>Doodle Studio 3D — ' + NAMES[name] + '</title></head><body></body></html>'); d.close();
  for (const l of document.querySelectorAll('link[rel=stylesheet],style')) d.head.append(d.importNode(l, true));
  for (const l of d.querySelectorAll('link[rel=stylesheet]')) l.href = new URL(l.getAttribute('href'), location.href).href;
  d.body.className = document.body.className + ' detached-body';
  if (document.body.dataset.theme) d.body.dataset.theme = document.body.dataset.theme;
  d.documentElement.style.height = '100%';
  d.body.style.cssText = 'display:grid;grid-template-rows:minmax(0,1fr);grid-template-areas:none;height:100%';
  el.style.gridArea = 'auto';
  d.body.append(d.adoptNode(el));
  pops[name] = w;
  state.detached[name] = true; save();
  document.getElementById('workspace').classList.add('no-' + (state.areas[name] || name));
  const back = () => dockBack(name, true);
  w.addEventListener('pagehide', back);
  w.addEventListener('beforeunload', back);
  // keys typed in a detached window work as in the main one
  w.addEventListener('keydown', e => {
    if (e.target.matches?.('input,select,textarea')) return;
    const ev = new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, bubbles: true, cancelable: true });
    document.body.dispatchEvent(ev);
    if (ev.defaultPrevented) e.preventDefault();
  });
  w.addEventListener('resize', () => ctx?.resized());
  w.addEventListener('pointerdown', e => ctx?.pointerdownIn?.(e), true);
  markButtons();
  apply();
  ctx?.toast(`${NAMES[name]} detached. Move its window to another screen; close it to dock it back.`, 4000);
  return true;
}
export function dockBack(name, closing = false) {
  if(state.floating?.[name]){delete state.floating[name];if(state.maximized===name)state.maximized=null;save();apply();markButtons();return true;}
  const w = pops[name];
  if (!w) return false;
  delete pops[name];
  if (quitting) return true;
  try { state.bounds[name] = { x: w.screenX, y: w.screenY, w: w.outerWidth, h: w.outerHeight }; } catch {}
  const el = w.document.getElementById('dock-' + name);
  if (el) document.getElementById('workspace').append(document.adoptNode(el));
  state.detached[name] = false; save();
  if (!closing) try { w.close(); } catch {}
  markButtons();
  apply();
  return true;
}
export function dockAll() { state.maximized=null;for (const n of AREAS) dockBack(n);apply();markButtons(); }
function markButtons() {
  for (const n of AREAS) {
    const el = dockEl(n);
    const box = el?.querySelector('.dock-btns');
    if (!box) continue;
    box.replaceChildren();
    const d = el.ownerDocument, b = d.createElement('button');
    b.textContent = n === 'canvas' ? 'Pop out' : isDetached(n) ? 'Dock back' : 'Detach';
    b.title = n === 'canvas' ? 'Show the 3D view in its own window too, for a second screen (it mirrors this one)' : isDetached(n) ? `Put the ${NAMES[n]} back into the main window` : `Open the ${NAMES[n]} in its own window, for a second screen`;
    b.addEventListener('click', () => (isDetached(n) ? dockBack(n) : detach(n)));
    if(!isDetached(n)){if(n!=='canvas'){const f=d.createElement('button');f.textContent=state.floating?.[n]?'Dock back':'Float';f.setAttribute('aria-label',state.floating?.[n]?'Dock '+NAMES[n]+' panel':'Float '+NAMES[n]+' panel');f.onclick=()=>state.floating?.[n]?dockBack(n):floatDock(n);box.append(f);}const m=d.createElement('button');m.textContent=state.maximized===n?'Restore':'Maximize';m.setAttribute('aria-label',(state.maximized===n?'Restore ':'Maximize ')+NAMES[n]+' panel');m.onclick=()=>maximize(n);box.append(m);}
    box.append(b);
  }
}

// ---------------------------------------------------------------- dragging titles
function bindTitles() {
  for (const n of AREAS) {
    const el = document.getElementById('dock-' + n), t = el.querySelector('.dock-title');
    t.title='Drag to move freely. Drop on another panel title to swap. Float, resize or maximize with the controls on the right.';
    t.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      if (isDetached(n)) return;   // a detached window is moved by its own title bar
      e.preventDefault();
      t.setPointerCapture(e.pointerId);
      const ghost = Object.assign(document.createElement('div'), { className: 'dock-ghost', textContent: NAMES[n] });
      let target = null, out = false, moved = false;
      if(state.maximized===n)return;
      const x0 = e.clientX, y0 = e.clientY,initial=el.getBoundingClientRect(),floating=!!state.floating?.[n];
      const mv = ev => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        if (!moved) { moved = true; document.body.append(ghost); document.body.classList.add('dock-dragging'); }
        if(floating){state.floating[n]=panelBounds({...state.floating[n],x:initial.x+ev.clientX-x0,y:initial.y+ev.clientY-y0});apply();}
        ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 8 + 'px';
        out = ev.clientX < 2 || ev.clientY < 2 || ev.clientX > innerWidth - 3 || ev.clientY > innerHeight - 3;
        ghost.classList.toggle('out', out);
        ghost.textContent = out ? `Release to detach ${NAMES[n]}` : NAMES[n];
        const over = document.elementsFromPoint(ev.clientX, ev.clientY).find(x => x.classList?.contains('dock-title')&&x.closest('.dock')!==el)?.closest('.dock');
        const tn = over && over !== el ? over.dataset.dock : null;
        if (tn !== target) { document.querySelectorAll('.dock.drop-target').forEach(d => d.classList.remove('drop-target')); target = tn; if (tn) over.classList.add('drop-target'); }
        if (target) ghost.textContent = `Swap with ${NAMES[target]}`;else if(!out)ghost.textContent=n==='canvas'?'Move to another panel title to swap':`Move ${NAMES[n]} freely`;
      };
      const up = () => {
        t.removeEventListener('pointermove', mv); t.removeEventListener('pointerup', up); t.removeEventListener('pointercancel', up);
        ghost.remove(); document.body.classList.remove('dock-dragging');
        document.querySelectorAll('.dock.drop-target').forEach(d => d.classList.remove('drop-target'));
        if (!moved) return;
        if (out) detach(n); else if (target){if(state.floating?.[n])delete state.floating[n];swap(n,target);markButtons();}else if(n!=='canvas'){if(floating)save();else floatDock(n,{x:initial.x+parseFloat(ghost.style.left)-12-x0,y:initial.y+parseFloat(ghost.style.top)-8-y0,w:Math.max(360,initial.width),h:Math.max(260,initial.height)});}
      };
      t.addEventListener('pointermove', mv); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up);
    });
  }
}

// resize handles: the canvas column edge and the timeline's top edge
function bindResizers() {
  const mk = (cls, el, onMove) => {
    const r = document.createElement('div');
    r.className = 'resizer ' + cls;r.setAttribute('role','separator');r.setAttribute('aria-label',cls==='canvas-edge'?'Resize canvas and tools':'Resize timeline height');r.tabIndex=0;
    r.addEventListener('pointerdown', e => {
      e.preventDefault(); r.setPointerCapture(e.pointerId);
      const mv = ev => onMove(ev), up = () => { r.removeEventListener('pointermove', mv); r.removeEventListener('pointerup', up);r.removeEventListener('pointercancel', up); save(); };
      r.addEventListener('pointermove', mv); r.addEventListener('pointerup', up); r.addEventListener('pointercancel', up);
    });
    r.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();e.stopPropagation();const step=e.shiftKey?50:10;if(cls==='canvas-edge')setSizes({canvasW:(state.canvasW||document.getElementById('dock-canvas').clientWidth)+(['ArrowLeft','ArrowDown'].includes(e.key)?-step:step)});else setSizes({timelineH:(state.timelineH||document.getElementById('dock-timeline').clientHeight)+(e.key==='ArrowUp'?step:-step)});});
    el.append(r);
  };
  const canvas = document.getElementById('dock-canvas'), tl = document.getElementById('dock-timeline');
  mk('canvas-edge', canvas, ev => {
    if(innerWidth<=900){setSizes({canvasH:ev.clientY-canvas.getBoundingClientRect().top});return;}
    const right = /right/.test(state.layout) !== (state.areas.canvas !== 'canvas' && state.areas.canvas === 'tools');
    const r = canvas.getBoundingClientRect();
    setSizes({ canvasW: right ? r.right - ev.clientX : ev.clientX - r.left });
  });
  for(const n of ['tools','timeline'])for(const edge of ['e','s','se']){const el=dockEl(n),handle=document.createElement('div');handle.className='float-resize float-resize-'+edge;handle.setAttribute('role','separator');handle.setAttribute('aria-label','Resize '+NAMES[n]+' panel '+edge);handle.addEventListener('pointerdown',e=>{if(!state.floating?.[n]||state.maximized===n)return;e.preventDefault();e.stopPropagation();handle.setPointerCapture(e.pointerId);const x=e.clientX,y=e.clientY,b={...state.floating[n]};const move=ev=>{state.floating[n]=panelBounds({...b,w:edge.includes('e')?b.w+ev.clientX-x:b.w,h:edge.includes('s')?b.h+ev.clientY-y:b.h});apply();};const up=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',up);handle.removeEventListener('pointercancel',up);save();};handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',up);handle.addEventListener('pointercancel',up);});el.append(handle);}
  mk('timeline-edge', tl, ev => { const ws = document.getElementById('workspace').getBoundingClientRect(); setSizes({ timelineH: ws.bottom - ev.clientY }); });
}

export function init(c) {
  ctx = c;
  const selector=document.createElement('nav');selector.className='dock-switcher';selector.setAttribute('aria-label','Workspace panels');
  for(const n of AREAS){const button=document.createElement('button');button.textContent=NAMES[n];button.dataset.pane=n;button.onclick=()=>{if(isDetached(n)){pops[n].focus();return;}focusPane(n);};selector.append(button);}document.getElementById('workspace').prepend(selector);
  bindTitles();
  bindResizers();
  markButtons();
  apply();
  window.addEventListener('resize',()=>apply());
  // detached windows from last time open again (Electron allows it at start; a browser may block it)
  for (const n of ['tools', 'timeline']) if (state.detached[n]) setTimeout(() => { if (!detach(n)) { state.detached[n] = false; save(); } }, 600);
  addEventListener('beforeunload', () => { quitting = true; for (const w of Object.values(pops)) try { w.close(); } catch {} });
}



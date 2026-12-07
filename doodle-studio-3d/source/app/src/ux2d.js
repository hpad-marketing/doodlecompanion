import { snapPanel } from './panel-snap.js';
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
const extraWindows = new Set(), observedWindows = new WeakSet();
export function registerPanelWindow(w) { extraWindows.add(w); observeWindow(w); }
export function unregisterPanelWindow(w) { extraWindows.delete(w); }
const panelWindows = () => [...new Set([window,...Object.values(pops),...extraWindows])].filter(w => !w.closed);
export function windowAtDockEdge(x,y,source) {
  return panelWindows().slice().reverse().find(w => {
    if(w===source)return false;
    const {screenX:l,screenY:t,outerWidth:width,outerHeight:height}=w,r=l+width,b=t+height;
    return x>=l-25&&x<=r+25&&y>=t-25&&y<=b+25 &&
      Math.min(Math.abs(x-l),Math.abs(x-r),Math.abs(y-t),Math.abs(y-b))<=28;
  });
}
function observeWindow(w) {
  if(observedWindows.has(w))return;
  observedWindows.add(w);
  const back=()=>{ for(const name of AREAS) if(pops[name]===w) dockBack(name,true); extraWindows.delete(w); };
  w.addEventListener('pagehide',back);
  w.addEventListener('beforeunload',back);
}
function updateWindowGroup(w) {
  if(!w||w.closed||w===window)return;
  const count=AREAS.filter(name=>pops[name]===w).length;
  w.document.body.dataset.dockGroup=String(count);
  w.dispatchEvent(new Event('resize'));
}
function dockInWindow(name,target) {
  if(target===window) { dockBack(name); return; }
  const el=dockEl(name), from=pops[name];
  if(!el||from===target)return;
  delete state.floating[name];
  if(state.maximized===name)state.maximized=null;
  el.classList.remove('floating-dock','maximized-dock');
  for(const k of ['position','left','top','width','height'])el.style[k]='';
  el.style.gridArea='auto';
  target.document.body.append(target.document.adoptNode(el));
  pops[name]=target;
  state.detached[name]=true;
  observeWindow(target);
  updateWindowGroup(target);
  updateWindowGroup(from);
  if(from&&!Object.values(pops).includes(from)&&!extraWindows.has(from))from.close();
  save();apply();markButtons();
}
function load() { let value={};try{value=JSON.parse(localStorage.getItem(KEY)||'{}');}catch{}return {...DEFAULT,...value,areas:{...DEFAULT.areas,...value.areas},floating:{...value.floating},detached:{...value.detached},bounds:{...value.bounds}}; }
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }
const dockEl = name => (pops[name] && !pops[name].closed ? pops[name].document : document).getElementById('dock-' + name);

// every document the docks live in (the main window and any detached windows)
export const docs = () => panelWindows().map(w=>w.document);
export function query(sel) { for (const d of docs()) { const el = d.querySelector(sel); if (el) return el; } return null; }
export const isDetached = name => !!(pops[name] && !pops[name].closed);
export const winOf = el => el?.ownerDocument?.defaultView || window;

export function apply() {
  const ws = document.getElementById('workspace');
  ws.dataset.layout = state.layout;
  const compact=(ws.clientWidth || innerWidth)<740;ws.classList.toggle('compact-workspace',compact);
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
  updateDockHandles(ws, compact);
  ctx?.resized();
}
const panelBounds=b=>{const w=Math.max(Math.min(280,innerWidth-16),Math.min(innerWidth-16,b.w||640)),h=Math.max(Math.min(220,innerHeight-46),Math.min(innerHeight-46,b.h||420));return {w,h,x:Math.max(8,Math.min(innerWidth-w-8,b.x??80)),y:Math.max(38,Math.min(innerHeight-h-8,b.y??100))};};
export function floatDock(name,bounds){if(isDetached(name)){pops[name].focus();return;}const el=dockEl(name),r=el.getBoundingClientRect();state.floating={...state.floating,[name]:panelBounds(bounds||{x:r.x+24,y:r.y+16,w:Math.max(400,r.width),h:Math.max(320,r.height)})};state.maximized=null;save();apply();markButtons();}
export function focusPane(name){if(!document.getElementById('workspace')?.classList.contains('compact-workspace'))return;if(state.floating?.[name]){if(state.maximized!==name)maximize(name);return;}state.activePane=name;save();apply();}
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
export function layoutState() {
  const snapshot = JSON.parse(JSON.stringify(state));
  for (const name of AREAS) if (isDetached(name)) {
    const w = pops[name];
    snapshot.bounds[name] = { x: w.screenX, y: w.screenY, w: w.innerWidth, h: w.innerHeight };
  }
  return snapshot;
}
export function setLayoutState(L) {
  if (!L) return;
  const detached = L.detached || {};
  for (const name of AREAS) if (isDetached(name) && !detached[name]) dockBack(name);
  state = {
    ...DEFAULT, ...L,
    areas: { ...DEFAULT.areas, ...L.areas },
    bounds: { ...state.bounds, ...L.bounds },
    detached: Object.fromEntries(AREAS.map(name => [name, isDetached(name)])),
  };
  for (const name of ['tools', 'timeline']) if (detached[name] && !isDetached(name)) detach(name, true);
  save(); apply(); markButtons();
}
export function setSizes({ canvasW, timelineH,canvasH }) {
  if (canvasW != null) state.canvasW = Math.round(Math.max(180, Math.min((document.getElementById('workspace').clientWidth || innerWidth) - 280, canvasW)));
  if (timelineH != null) state.timelineH = Math.round(Math.max(200, Math.min(innerHeight - 190, timelineH)));
  if(canvasH!=null)state.canvasH=Math.max(96,Math.min(innerHeight-350,canvasH));
  save(); apply();
}

// ---------------------------------------------------------------- detach / dock back
export function detach(name, quiet = false) {
  // the 3D view keeps its GPU context in the main window: its second-screen window is a live mirror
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
  observeWindow(w);
  updateWindowGroup(w);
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
  if (!quiet) ctx?.toast(`${NAMES[name]} detached. Move its window to another screen; close it to dock it back.`, 4000);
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
  updateWindowGroup(w);
  if (!closing && !Object.values(pops).includes(w) && !extraWindows.has(w)) try { w.close(); } catch {}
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
    const d=el.ownerDocument, detached=isDetached(n);
    const button=(text,label,glyph,action)=>{
      const b=d.createElement('button');
      b.title=label;b.setAttribute('aria-label',label);
      if(n==='timeline'&&ctx?.icon){b.classList.add('dock-icon');b.append(ctx.icon(glyph));}
      else b.textContent=text;
      b.addEventListener('click',action);
      box.append(b);
    };
    if(!detached){
      const floating=!!state.floating?.[n],maximized=state.maximized===n;
      button(floating?'Dock back':'Float',(floating?'Dock ':'Float ')+NAMES[n]+' panel',
        floating?'fit':'rectangle',()=>floating?dockBack(n):floatDock(n));
      button(maximized?'Restore':'Maximize',(maximized?'Restore ':'Maximize ')+NAMES[n]+' panel',
        maximized?'box':'frame',()=>maximize(n));
    }
    button(detached?'Dock back':'Detach',detached?'Dock '+NAMES[n]+' back':'Detach '+NAMES[n]+' into its own window',
      detached?'fit':'popout',()=>detached?dockBack(n):detach(n));
  }
}

// ---------------------------------------------------------------- dragging titles
function bindTitles() {
  for (const n of AREAS) {
    const el = document.getElementById('dock-' + n), t = el.querySelector('.dock-title');
    t.title='Drag to move and snap to edges. Drop on another dock title to swap. Hold Alt to move freely.';
    t.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button') || state.maximized === n) return;
      if (isDetached(n)) {
        const w=pops[n], start={x:e.screenX,y:e.screenY,wx:w.screenX,wy:w.screenY};
        let moved=false;
        t.setPointerCapture(e.pointerId);
        const move=ev=>{
          const dx=ev.screenX-start.x,dy=ev.screenY-start.y;
          if(!moved&&Math.hypot(dx,dy)<6)return;
          moved=true;
          w.moveTo(Math.round(start.wx+dx),Math.round(start.wy+dy));
        };
        const end=ev=>{
          t.removeEventListener('pointermove',move);
          t.removeEventListener('pointerup',end);
          t.removeEventListener('pointercancel',end);
          if(!moved||ev.type!=='pointerup'||ev.altKey)return;
          const target=windowAtDockEdge(ev.screenX,ev.screenY,w);
          if(target)dockInWindow(n,target);
        };
        t.addEventListener('pointermove',move);t.addEventListener('pointerup',end);t.addEventListener('pointercancel',end);
        e.preventDefault();
        return;
      }
      e.preventDefault();
      t.setPointerCapture(e.pointerId);
      const ghost = Object.assign(document.createElement('div'), { className: 'dock-ghost', textContent: NAMES[n] });
      let target = null, out = false, moved = false, position;
      const x0 = e.clientX, y0 = e.clientY,initial=el.getBoundingClientRect(),floating=!!state.floating?.[n];
      const mv = ev => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        if (!moved) { moved = true; document.body.append(ghost); document.body.classList.add('dock-dragging'); }
        const size = floating ? state.floating[n] : { w: Math.max(360, initial.width), h: Math.max(260, initial.height) };
        const raw = { ...panelBounds({ ...size, x: initial.x, y: initial.y }), x: initial.x + ev.clientX - x0, y: initial.y + ev.clientY - y0 };
        position = ev.altKey ? raw : snapPanel(el, raw);
        if (floating) { state.floating[n] = panelBounds(position); apply(); }
        ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 8 + 'px';
        out = ev.clientX < 2 || ev.clientY < 2 || ev.clientX > innerWidth - 3 || ev.clientY > innerHeight - 3;
        ghost.classList.toggle('out', out);
        ghost.textContent = out ? `Release to detach ${NAMES[n]}` : NAMES[n];
        const over = document.elementsFromPoint(ev.clientX, ev.clientY).find(x => x.classList?.contains('dock-title')&&x.closest('.dock')!==el)?.closest('.dock');
        const tn = over && over !== el ? over.dataset.dock : null;
        if (tn !== target) { document.querySelectorAll('.dock.drop-target').forEach(d => d.classList.remove('drop-target')); target = tn; if (tn) over.classList.add('drop-target'); }
        if (target) ghost.textContent = `Swap with ${NAMES[target]}`;else if (!out) ghost.textContent = position.x !== raw.x || position.y !== raw.y ? `Snap ${NAMES[n]}` : `Move ${NAMES[n]}`;
      };
      const up = ev => {
        t.removeEventListener('pointermove', mv); t.removeEventListener('pointerup', up); t.removeEventListener('pointercancel', up);
        ghost.remove(); document.body.classList.remove('dock-dragging');
        document.querySelectorAll('.dock.drop-target').forEach(d => d.classList.remove('drop-target'));
        if (!moved) return;
        if (ev.type === 'pointercancel') {
          if (floating) { state.floating[n] = panelBounds({ x: initial.x, y: initial.y, w: initial.width, h: initial.height }); apply(); }
          return;
        }
        const peer=!ev.altKey&&windowAtDockEdge(ev.screenX,ev.screenY,window);
        if(peer)dockInWindow(n,peer);
        else if (out) detach(n);
        else if (target) { if (floating) delete state.floating[n]; swap(n, target); markButtons(); }
        else if (floating) save();
        else floatDock(n, position);
      };
      t.addEventListener('pointermove', mv); t.addEventListener('pointerup', up); t.addEventListener('pointercancel', up);
    });
  }
}

// Shared dividers follow the actual grid edges, including after panel swaps.
function updateDockHandles(workspace, compact) {
  const panels = AREAS.map(dockEl).filter(el => el && el.parentElement === workspace && !el.hidden
    && !el.classList.contains('floating-dock') && !el.classList.contains('maximized-dock'));
  const rects = new Map(panels.map(el => [el, el.getBoundingClientRect()]));
  const near = (a, b) => Math.abs(a - b) < 4;
  const overlap = (a, b, c, d) => Math.min(b,d) - Math.max(a,c) > 8;
  for (const el of AREAS.map(dockEl).filter(Boolean)) {
    const r = rects.get(el);
    for (const handle of el.querySelectorAll(':scope > .dock-divider')) {
      const side = handle.dataset.edge;
      const vertical = side === 'left' || side === 'right';
      const opposite = { left:'right',right:'left',top:'bottom',bottom:'top' }[side];
      handle.hidden = compact || !r || ![...rects].some(([other, q]) => other !== el && near(r[side], q[opposite]) &&
        (vertical ? overlap(r.top,r.bottom,q.top,q.bottom) : overlap(r.left,r.right,q.left,q.right)));
    }
  }
}
function resizeDockAt(edge, x, y) {
  const r = document.getElementById('workspace').getBoundingClientRect();
  if (edge === 'top' || edge === 'bottom') setSizes({ timelineH: r.bottom - y });
  else setSizes({ canvasW: state.layout.includes('right') ? r.right - x : x - r.left });
}
function bindResizers() {
  for (const name of AREAS) for (const edge of ['left','right','top','bottom']) {
    const panel = dockEl(name), handle = document.createElement('div');
    const horizontal = edge === 'left' || edge === 'right';
    handle.className = 'dock-divider dock-divider-' + edge;
    handle.dataset.edge = edge;
    handle.hidden = true;
    handle.tabIndex = 0;
    handle.setAttribute('role','separator');
    handle.setAttribute('aria-orientation', horizontal ? 'vertical' : 'horizontal');
    handle.setAttribute('aria-label', 'Resize ' + NAMES[name] + (horizontal ? ' width' : ' height'));
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      const r = panel.getBoundingClientRect(), offset = horizontal ? e.clientX-r[edge] : e.clientY-r[edge];
      const move = ev => resizeDockAt(edge, ev.clientX-(horizontal ? offset : 0), ev.clientY-(horizontal ? 0 : offset));
      handle.setPointerCapture(e.pointerId);
      handle.addEventListener('pointermove', move);
      handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once:true });
    });
    handle.addEventListener('keydown', e => {
      const step = { ArrowLeft:-1,ArrowRight:1,ArrowUp:-1,ArrowDown:1 }[e.key];
      if (!step || horizontal !== ['ArrowLeft','ArrowRight'].includes(e.key)) return;
      e.preventDefault(); e.stopPropagation();
      const r = panel.getBoundingClientRect(), delta = step*(e.shiftKey ? 50 : 10);
      resizeDockAt(edge, r[edge]+delta, r[edge]+delta);
    });
    panel.append(handle);
  }
  for(const n of AREAS)for(const edge of ['e','s','se']){const el=dockEl(n),handle=document.createElement('div');handle.className='float-resize float-resize-'+edge;handle.setAttribute('role','separator');handle.setAttribute('aria-label','Resize '+NAMES[n]+' panel '+edge);handle.addEventListener('pointerdown',e=>{if(!state.floating?.[n]||state.maximized===n)return;e.preventDefault();e.stopPropagation();handle.setPointerCapture(e.pointerId);const x=e.clientX,y=e.clientY,b={...state.floating[n]};const move=ev=>{state.floating[n]=panelBounds({...b,w:edge.includes('e')?b.w+ev.clientX-x:b.w,h:edge.includes('s')?b.h+ev.clientY-y:b.h});apply();};const up=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',up);handle.removeEventListener('pointercancel',up);save();};handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',up);handle.addEventListener('pointercancel',up);});el.append(handle);}
}

export function init(c) {
  ctx = c;
  const selector=document.createElement('nav');selector.className='dock-switcher';selector.setAttribute('aria-label','Workspace panels');
  for(const n of AREAS){const button=document.createElement('button');button.textContent=NAMES[n];button.dataset.pane=n;button.onclick=()=>{if(isDetached(n)){pops[n].focus();return;}focusPane(n);};selector.append(button);}document.getElementById('workspace').prepend(selector);
  bindTitles();
  bindResizers();
  markButtons();
  apply();
  const workspace = document.getElementById('workspace');
  let previousWidth, previousHeight;
  new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    if (width === previousWidth && height === previousHeight) return;
    previousWidth = width; previousHeight = height;
    apply();
  }).observe(workspace);
  window.addEventListener('resize', apply);
  // detached windows from last time open again (Electron allows it at start; a browser may block it)
  for (const n of AREAS) if (state.detached[n]) setTimeout(() => { if (!detach(n)) { state.detached[n] = false; save(); } }, 600);
  addEventListener('beforeunload', () => { quitting = true; for (const w of Object.values(pops)) try { w.close(); } catch {} });
}



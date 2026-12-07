import { docs, registerPanelWindow, unregisterPanelWindow, windowAtDockEdge } from './ux2d.js';
import { snapPanel } from './panel-snap.js';
// Device-local window geometry; moving/resizing never changes the animation.
export function timelinePairSide(timeline,x,y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x<timeline.left-52 || x>timeline.right+52 ||
      y<timeline.top-32 || y>timeline.bottom+32) return null;
  return x < (timeline.left+timeline.right)/2 ? 'left' : 'right';
}
export function adjacentTimelineSide(timeline,performance) {
  const overlap=Math.min(timeline.bottom,performance.bottom)-Math.max(timeline.top,performance.top);
  if (overlap<Math.min(100,(timeline.bottom-timeline.top)*.25)) return null;
  if (Math.abs(performance.right-timeline.left)<=32) return 'left';
  if (Math.abs(performance.left-timeline.right)<=32) return 'right';
  return null;
}
export function movableWebcamPanel(box) {
  const key='ds3d.webcam.panel',header=box.querySelector('.wc-header'),body=box.querySelector('.wc-body');
  let saved={};try{saved=JSON.parse(localStorage.getItem(key)||'{}');}catch{}
  let bounds={x:saved.x??Math.max(8,innerWidth-560),y:saved.y??72,w:saved.w??540,h:saved.h??Math.min(740,Math.max(280,(document.getElementById('dock-timeline')?.getBoundingClientRect().top||innerHeight)-Math.max(38,saved.y??72)-12))},collapsed=!!saved.collapsed,maximized=false,drag=null;
  let dock = saved.dock === null ? null : saved.dock === 'left' ? 'left' : 'right';
  let dropSide = null;
  const home = box.ownerDocument;
  let host = home.body, ownWindow = null, previewTarget = null, suppressNativeUntil = 0;
  function clearPairPreview() {
    if (previewTarget && !previewTarget.closed) delete previewTarget.document.body.dataset.timelinePairPreview;
    previewTarget = null;
  }
  function timelineWindow() {
    return docs().find(doc => doc.querySelector('#dock-timeline:not([hidden])') &&
      doc !== home && !doc.defaultView.closed)?.defaultView ?? null;
  }
  function pairAt(x,y) {
    const win=timelineWindow();
    if (!win || win === host.ownerDocument.defaultView) return null;
    const side=timelinePairSide(rect(win),x,y);
    return side ? {win,side} : null;
  }
  function showPairPreview(target) {
    clearPairPreview();
    if (!target) return;
    previewTarget=target.win;
    previewTarget.document.body.dataset.timelinePairPreview=target.side;
  }
  function onNativeMove(e) {
    if (!ownWindow || ownWindow.closed || drag || performance.now()<suppressNativeUntil) return;
    const {x,y}=e.detail || {};
    let target=pairAt(x,y);
    if (!target) {
      const win=timelineWindow();
      if (!win || win===ownWindow) return;
      const timeline=rect(win), performance=rect(ownWindow);
      const side=adjacentTimelineSide(timeline,performance);
      if (side) target={win,side};
    }
    if (target) attachTo(target.win,target.side);
  }
  window.addEventListener('ds3d-performance-window-moved',onNativeMove);
  const rect = win => ({ left:win.screenX, top:win.screenY, right:win.screenX+win.outerWidth, bottom:win.screenY+win.outerHeight });
  const windows = () => docs().map(doc => doc.defaultView).filter(win => win && !win.closed && win !== ownWindow);
  const cleanupHost = () => {
    delete host.dataset.performanceDock;
    delete host.dataset.performanceDrop;
    host.style.removeProperty('--performance-width');
  };
  const notify = doc => { const win=doc.defaultView; if (win && !win.closed) win.dispatchEvent(new Event('resize')); };
  function transfer(doc) {
    if (doc.body === host) return;
    const before = host.ownerDocument;
    cleanupHost();
    if (before !== home) before.defaultView?.removeEventListener('pagehide', returnHome);
    host = doc.body;
    host.append(doc.adoptNode(box));
    if (doc !== home) doc.defaultView.addEventListener('pagehide', returnHome, { once:true });
    notify(before);
  }
  function returnHome() {
    const closing = ownWindow;
    ownWindow = null;
    transfer(home);
    dock = 'right';
    syncDock();
    if (closing) unregisterPanelWindow(closing);
    if (closing && !closing.closed && !closing.document.querySelector('.dock')) closing.close();
    persist();
  }
  function detachAt(x,y) {
    if (ownWindow && !ownWindow.closed) { ownWindow.focus(); return; }
    const popup = window.open('', 'ds3d-panel-performance',
      `width=${Math.round(bounds.w)},height=${Math.round(bounds.h)},left=${Math.round(x)},top=${Math.round(y)}`);
    if (!popup) return;
    const doc = popup.document;
    doc.title = 'Doodle Studio 3D - Performance';
    doc.body.className = 'ux2d ds3d-performance-window';
    doc.body.dataset.theme = home.body.dataset.theme || 'light';
    for (const sheet of home.querySelectorAll('link[rel=stylesheet]')) {
      const link = doc.importNode(sheet,true);
      link.href = sheet.href;
      doc.head.append(link);
    }
    suppressNativeUntil = performance.now()+500;
    ownWindow = popup;
    registerPanelWindow(popup);
    transfer(doc);
    dock = null;
    syncDock();
  }
  function attachTo(win, side) {
    clearPairPreview();
    const closing = ownWindow;
    ownWindow = null;
    transfer(win.document);
    setDock(side);
    if (closing) unregisterPanelWindow(closing);
    if (closing && !closing.closed && !closing.document.querySelector('.dock')) closing.close();
  }
  function moveWindow(x,y,free) {
    const w=ownWindow, box=rect(w);
    const width=box.right-box.left, height=box.bottom-box.top;
    let dx=19,dy=19;
    if (!free) for (const win of windows()) {
      const b=rect(win);
      if (y+height>=b.top-18 && y<=b.bottom+18) for (const target of [b.left-width,b.left,b.right-width,b.right]) {
        if (Math.abs(target-x)<Math.abs(dx)) dx=target-x;
      }
      if (x+width>=b.left-18 && x<=b.right+18) for (const target of [b.top-height,b.top,b.bottom-height,b.bottom]) {
        if (Math.abs(target-y)<Math.abs(dy)) dy=target-y;
      }
    }
    suppressNativeUntil = performance.now()+300;
    w.moveTo(Math.round(x+(Math.abs(dx)<=18?dx:0)),Math.round(y+(Math.abs(dy)<=18?dy:0)));
  }
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const persist=()=>{try{localStorage.setItem(key,JSON.stringify({...bounds,collapsed,dock}));}catch{}};
  function place(){
    if (ownWindow) {
      Object.assign(box.style,{left:'auto',top:'auto',right:'auto',width:'auto',height:'auto',maxWidth:'none',maxHeight:'none'});
      return;
    }
    if (dock) {
      const available = host.ownerDocument.defaultView.innerWidth;
      const width = clamp(bounds.w, Math.min(280, available * .38), Math.min(540, available * .38));
      host.style.setProperty('--performance-width', width + 'px');
      Object.assign(box.style, { left: 'auto', top: 'auto', right: 'auto', width: 'auto', height: 'auto', maxHeight: 'none', maxWidth: 'none' });
      return;
    }
    const b=maximized?{x:8,y:38,w:innerWidth-16,h:innerHeight-46}:bounds,w=clamp(b.w,Math.min(280,innerWidth-16),innerWidth-16),h=clamp(b.h,Math.min(180,innerHeight-46),innerHeight-46),x=clamp(b.x,8,innerWidth-w-8),y=clamp(b.y,38,innerHeight-(collapsed?header.offsetHeight:h)-8);Object.assign(box.style,{left:x+'px',top:y+'px',right:'auto',width:w+'px',height:collapsed?'auto':h+'px',maxHeight:'none',maxWidth:'none'});}
  const collapse=document.createElement('button');collapse.type='button';
  function toggle(){collapsed=!collapsed;box.classList.toggle('wc-collapsed',collapsed);body.hidden=collapsed;collapse.textContent=collapsed?'Expand':'Collapse';collapse.setAttribute('aria-label',collapsed?'Expand webcam panel':'Collapse webcam panel');collapse.setAttribute('aria-expanded',String(!collapsed));place();persist();}
  const dockButton = document.createElement('button');
  dockButton.type = 'button';
  const syncDock = () => {
    if (dock) host.dataset.performanceDock = dock;
    else delete host.dataset.performanceDock;
    box.classList.toggle('wc-docked', !!dock);
    box.classList.toggle('wc-in-window', !!ownWindow);
    dockButton.textContent = ownWindow ? 'Dock back' : dock ? 'Undock' : 'Dock';
    dockButton.setAttribute('aria-label', dock ? 'Undock Performance panel' : 'Dock Performance panel');
    place();
    notify(host.ownerDocument);
  };
  const setDock = side => {
    dock = side;
    if (maximized) maximize.click();
    syncDock();
    persist();
  };
  dockButton.onclick = () => ownWindow || host !== home.body ? returnHome() : setDock(dock ? null : 'right');
  const detachButton = document.createElement('button');
  detachButton.type = 'button';
  detachButton.textContent = 'Detach';
  detachButton.onclick = () => {
    const win=host.ownerDocument.defaultView;
    detachAt(win.screenX + 80,win.screenY + 80);
  };
  header.insertBefore(detachButton,header.lastElementChild);
  const pairButton=document.createElement('button');
  pairButton.type='button';
  pairButton.textContent='Pair with Timeline';
  pairButton.onclick=()=>{
    const target=timelineWindow();
    if (!target) {
      const timeline=home.querySelector('#dock-timeline');
      if (timeline) attachTo(window,dock || 'right');
      return;
    }
    if (target===host.ownerDocument.defaultView) setDock(dock === 'left' ? 'right' : 'left');
    else attachTo(target,dock || 'right');
  };
  header.insertBefore(pairButton,header.lastElementChild);
  const maximize=document.createElement('button');maximize.type='button';maximize.textContent='Maximize';maximize.setAttribute('aria-label','Maximize webcam panel');maximize.onclick=()=>{if(dock){setDock(null);}maximized=!maximized;if(collapsed)toggle();maximize.textContent=maximized?'Restore':'Maximize';maximize.setAttribute('aria-label',maximized?'Restore webcam panel':'Maximize webcam panel');place();};
  header.insertBefore(dockButton,header.lastElementChild);header.insertBefore(collapse,header.lastElementChild);header.insertBefore(maximize,header.lastElementChild);collapsed=!collapsed;toggle();collapse.onclick=toggle;
  const grip = header.querySelector('.grip');
  grip.title = 'Drag to move, dock, or detach Performance. Hold Alt to move freely.';
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0 || maximized) return;
    const r = box.getBoundingClientRect();
    drag = { x: e.clientX, y: e.clientY, dock, start: { ...bounds },
      screenX:e.screenX, screenY:e.screenY, windowX:ownWindow?.screenX, windowY:ownWindow?.screenY, panelX: r.x, panelY: r.y, gripX: e.clientX - r.x, moved: false };
    grip.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  grip.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.screenX - drag.screenX, dy = e.screenY - drag.screenY;
    if (Math.hypot(dx,dy)>=6) showPairPreview(e.altKey ? null : pairAt(e.screenX,e.screenY));
    if (ownWindow || host !== home.body) {
      if (!drag.moved && Math.hypot(dx,dy)<6) return;
      drag.moved=true;
      if (ownWindow) moveWindow(drag.windowX+dx,drag.windowY+dy,e.altKey);
      return;
    }
    if (!drag.moved && Math.hypot(dx, dy) < 6) return;
    if (!drag.moved && dock) { dock = null; syncDock(); }
    drag.moved = true;
    const raw = { ...drag.start, x: drag.dock ? e.clientX - Math.min(drag.gripX, drag.start.w - 24) : drag.panelX + dx, y: drag.panelY + dy };
    const next = e.altKey ? raw : snapPanel(box, { ...raw, h: collapsed ? header.offsetHeight : raw.h });
    bounds = { ...raw, x: next.x, y: next.y };
    dropSide = !e.altKey && e.clientX <= 30 ? 'left' : !e.altKey && e.clientX >= innerWidth - 30 ? 'right' : null;
    if (dropSide) host.dataset.performanceDrop = dropSide;
    else delete host.dataset.performanceDrop;
    place();
  });
  const end = e => {
    if (!drag) return;
    const previous = drag;
    const side = dropSide;
    drag = dropSide = null;
    delete host.dataset.performanceDrop;
    clearPairPreview();
    if (!previous.moved) return;
    if (e.type === 'pointerup') {
      const pair=!e.altKey&&pairAt(e.screenX,e.screenY);
      if (pair) { attachTo(pair.win,pair.side);return; }
      const target = !e.altKey && windowAtDockEdge(e.screenX,e.screenY,host.ownerDocument.defaultView);
      if (target && target !== host.ownerDocument.defaultView) {
        const b=rect(target);
        attachTo(target,e.screenX<(b.left+b.right)/2?'left':'right');
        return;
      }
      if (ownWindow) return;
      const current=rect(host.ownerDocument.defaultView);
      if (e.screenX<current.left || e.screenX>current.right || e.screenY<current.top || e.screenY>current.bottom) {
        detachAt(e.screenX-Math.min(previous.gripX,bounds.w-24),e.screenY-20);
        return;
      }
      if (host !== home.body) return;
    }
    if (e.type !== 'pointerup') {
      bounds = previous.start;
      dock = previous.dock;
      syncDock();
    } else if (side) setDock(side);
    else {
      const r = box.getBoundingClientRect();
      bounds.x = r.x; bounds.y = r.y;
      persist();
    }
  };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) grip.addEventListener(type, end);
  grip.addEventListener('keydown',e=>{const v={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!v||dock)return;e.preventDefault();e.stopPropagation();bounds.x+=v[0]*(e.shiftKey?50:10);bounds.y+=v[1]*(e.shiftKey?50:10);place();persist();});
  const handles=[];
  for(const edge of ['e','s','se']){const handle=document.createElement('div');handle.className='wc-resize wc-resize-'+edge;handle.setAttribute('role','separator');handle.setAttribute('aria-label','Resize webcam panel '+edge);handle.addEventListener('pointerdown',e=>{if(maximized||collapsed||dock)return;e.preventDefault();e.stopPropagation();const r=box.getBoundingClientRect(),x=e.clientX,y=e.clientY;bounds={x:r.x,y:r.y,w:r.width,h:r.height};const initial={...bounds};handle.setPointerCapture(e.pointerId);const move=ev=>{bounds={...initial,w:edge.includes('e')?clamp(initial.w+ev.clientX-x,280,innerWidth-initial.x-8):initial.w,h:edge.includes('s')?clamp(initial.h+ev.clientY-y,180,innerHeight-initial.y-8):initial.h};place();};const up=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',up);handle.removeEventListener('pointercancel',up);persist();};handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',up);handle.addEventListener('pointercancel',up);});box.append(handle);handles.push(handle);}
  const divider = document.createElement('div');
  divider.className = 'wc-dock-divider';
  divider.tabIndex = 0;
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-orientation', 'vertical');
  divider.setAttribute('aria-label', 'Resize docked Performance panel');
  const setWidth = width => {
    const available = host.ownerDocument.defaultView.innerWidth;
    bounds.w = clamp(width, Math.min(280, available * .38), Math.min(540, available * .38));
    place();
    divider.setAttribute('aria-valuenow', String(Math.round(bounds.w)));
  };
  divider.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !dock) return;
    e.preventDefault();
    const start = e.clientX, width = box.getBoundingClientRect().width, direction = dock === 'left' ? 1 : -1;
    const move = ev => setWidth(width + (ev.clientX - start) * direction);
    const finish = () => {
      divider.removeEventListener('pointermove', move);
      divider.removeEventListener('lostpointercapture', finish);
      persist();
    };
    divider.setPointerCapture(e.pointerId);
    divider.addEventListener('pointermove', move);
    divider.addEventListener('lostpointercapture', finish);
  });
  divider.addEventListener('keydown', e => {
    if (!dock || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const direction = dock === 'left' ? 1 : -1;
    setWidth(box.getBoundingClientRect().width + direction * (e.key === 'ArrowRight' ? 16 : -16));
    persist();
  });
  box.append(divider);
  window.addEventListener('resize',place);syncDock();
  return () => {
    window.removeEventListener('resize', place);
    window.removeEventListener('ds3d-performance-window-moved',onNativeMove);
    clearPairPreview();
    const child=ownWindow;
    host.ownerDocument.defaultView?.removeEventListener('pagehide', returnHome);
    if (child) unregisterPanelWindow(child);
    if (child && !child.closed && !child.document.querySelector('.dock')) child.close();
    ownWindow=null;
    delete host.dataset.performanceDock;
    delete host.dataset.performanceDrop;
    host.style.removeProperty('--performance-width');
    for (const handle of handles) handle.remove();
    divider.remove();
    window.dispatchEvent(new Event('resize'));
  };
}


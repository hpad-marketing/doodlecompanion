// Device-local window geometry; moving/resizing never changes the animation.
export function movableWebcamPanel(box) {
  const key='ds3d.webcam.panel',header=box.querySelector('.wc-header'),body=box.querySelector('.wc-body');
  let saved={};try{saved=JSON.parse(localStorage.getItem(key)||'{}');}catch{}
  let bounds={x:saved.x??Math.max(8,innerWidth-560),y:saved.y??72,w:saved.w??540,h:saved.h??Math.min(740,Math.max(280,(document.getElementById('dock-timeline')?.getBoundingClientRect().top||innerHeight)-Math.max(38,saved.y??72)-12))},collapsed=!!saved.collapsed,maximized=false,drag=null;
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const persist=()=>{try{localStorage.setItem(key,JSON.stringify({...bounds,collapsed}));}catch{}};
  function place(){const b=maximized?{x:8,y:38,w:innerWidth-16,h:innerHeight-46}:bounds,w=clamp(b.w,Math.min(280,innerWidth-16),innerWidth-16),h=clamp(b.h,Math.min(180,innerHeight-46),innerHeight-46),x=clamp(b.x,8,innerWidth-w-8),y=clamp(b.y,38,innerHeight-(collapsed?header.offsetHeight:h)-8);Object.assign(box.style,{left:x+'px',top:y+'px',right:'auto',width:w+'px',height:collapsed?'auto':h+'px',maxHeight:'none',maxWidth:'none'});}
  const collapse=document.createElement('button');collapse.type='button';
  function toggle(){collapsed=!collapsed;box.classList.toggle('wc-collapsed',collapsed);body.hidden=collapsed;collapse.textContent=collapsed?'Expand':'Collapse';collapse.setAttribute('aria-label',collapsed?'Expand webcam panel':'Collapse webcam panel');collapse.setAttribute('aria-expanded',String(!collapsed));place();persist();}
  const maximize=document.createElement('button');maximize.type='button';maximize.textContent='Maximize';maximize.setAttribute('aria-label','Maximize webcam panel');maximize.onclick=()=>{maximized=!maximized;if(collapsed)toggle();maximize.textContent=maximized?'Restore':'Maximize';maximize.setAttribute('aria-label',maximized?'Restore webcam panel':'Maximize webcam panel');place();};
  header.insertBefore(collapse,header.lastElementChild);header.insertBefore(maximize,header.lastElementChild);collapsed=!collapsed;toggle();collapse.onclick=toggle;
  const grip=header.firstElementChild;grip.tabIndex=0;grip.setAttribute('role','button');grip.setAttribute('aria-label','Move webcam panel with arrow keys');header.style.cursor='grab';header.style.userSelect='none';header.style.touchAction='none';
  header.addEventListener('pointerdown',e=>{if(e.button!==0||e.target.closest('button,input,select,a')||maximized)return;const r=box.getBoundingClientRect();bounds={x:r.x,y:r.y,w:r.width,h:collapsed?bounds.h:r.height};drag={x:e.clientX,y:e.clientY,start:{...bounds}};header.setPointerCapture(e.pointerId);e.preventDefault();});
  header.addEventListener('pointermove',e=>{if(!drag)return;bounds={...drag.start,x:drag.start.x+e.clientX-drag.x,y:drag.start.y+e.clientY-drag.y};place();});
  const end=()=>{if(drag){drag=null;const r=box.getBoundingClientRect();bounds.x=r.x;bounds.y=r.y;persist();}};header.addEventListener('pointerup',end);header.addEventListener('pointercancel',end);
  grip.addEventListener('keydown',e=>{const v={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!v)return;e.preventDefault();e.stopPropagation();bounds.x+=v[0]*(e.shiftKey?50:10);bounds.y+=v[1]*(e.shiftKey?50:10);place();persist();});
  const handles=[];
  for(const edge of ['e','s','se']){const handle=document.createElement('div');handle.className='wc-resize wc-resize-'+edge;handle.setAttribute('role','separator');handle.setAttribute('aria-label','Resize webcam panel '+edge);handle.addEventListener('pointerdown',e=>{if(maximized||collapsed)return;e.preventDefault();e.stopPropagation();const r=box.getBoundingClientRect(),x=e.clientX,y=e.clientY;bounds={x:r.x,y:r.y,w:r.width,h:r.height};const initial={...bounds};handle.setPointerCapture(e.pointerId);const move=ev=>{bounds={...initial,w:edge.includes('e')?clamp(initial.w+ev.clientX-x,280,innerWidth-initial.x-8):initial.w,h:edge.includes('s')?clamp(initial.h+ev.clientY-y,180,innerHeight-initial.y-8):initial.h};place();};const up=()=>{handle.removeEventListener('pointermove',move);handle.removeEventListener('pointerup',up);handle.removeEventListener('pointercancel',up);persist();};handle.addEventListener('pointermove',move);handle.addEventListener('pointerup',up);handle.addEventListener('pointercancel',up);});box.append(handle);handles.push(handle);}
  window.addEventListener('resize',place);place();
  return ()=>{window.removeEventListener('resize',place);for(const handle of handles)handle.remove();};
}


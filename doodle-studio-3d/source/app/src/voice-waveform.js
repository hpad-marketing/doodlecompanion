// Original-take audition and non-destructive trim selection.
export function voiceWaveform({h,canvas,start,end,beforePlay,sceneTime,seekScene,offset}) {
  let samples=null,rate=48000,duration=0,cursor=0,ac=null,buffer=null,source=null,grain=null,raf=0,began=0,from=0,until=0,drag=null,lastGrain=0,bins=[];
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const clock=n=>`${Math.floor(n/60)}:${(n%60).toFixed(3).padStart(6,'0')}`;
  const time=h('input',{type:'number',min:0,step:.01,value:0,'aria-label':'Voice playhead seconds'});
  const readout=h('output',{'aria-label':'Voice selection duration'});
  const loop=h('input',{type:'checkbox','aria-label':'Loop voice selection'});
  const scrub=h('input',{type:'checkbox',checked:true,'aria-label':'Audible voice scrubbing'});
  const play=h('button',{onclick:()=>source?stop():playRange()},'Play selection');
  const handle=(name,input)=>h('button',{class:'voice-trim-handle',role:'slider',tabindex:0,'aria-label':name,'aria-valuemin':0,'aria-valuemax':0,'aria-valuenow':0,onkeydown:e=>{e.stopPropagation();if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();setTrim(input,e.key==='Home'?0:e.key==='End'?duration:+input.value+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?.1:.01));}}},name.includes('start')?'I':'O');
  const left=handle('Drag voice trim start',start),right=handle('Drag voice trim end',end);
  canvas.width=900;canvas.height=150;canvas.tabIndex=0;canvas.setAttribute('role','slider');canvas.setAttribute('aria-label','Voice waveform playhead');canvas.setAttribute('aria-valuemin','0');
  const stage=h('div',{class:'voice-wave-stage'},canvas,left,right);
  function limits(){return [clamp(+start.value||0,0,duration),clamp(+end.value||duration,0,duration)];}
  function draw(){if(!samples)return;const c=canvas.getContext('2d'),W=canvas.width,H=canvas.height,fg=getComputedStyle(canvas).color,[a,b]=limits();c.clearRect(0,0,W,H);c.strokeStyle=fg;c.fillStyle=fg;c.font='12px system-ui';
    for(let i=0;i<=4;i++){const x=i*W/4;c.globalAlpha=.2;c.beginPath();c.moveTo(x,24);c.lineTo(x,H);c.stroke();c.globalAlpha=1;c.textAlign=i===4?'right':'left';c.fillText(clock(duration*i/4),x,16);}
    c.globalAlpha=.18;c.fillRect(0,24,a/duration*W,H-24);c.fillRect(b/duration*W,24,W,H-24);c.globalAlpha=1;c.beginPath();for(let x=0;x<W;x++){const [lo,hi]=bins[x];c.moveTo(x,86-hi*54);c.lineTo(x,86-lo*54);}c.stroke();
    const x=cursor/duration*W;c.lineWidth=2;c.beginPath();c.moveTo(x,24);c.lineTo(x,H);c.stroke();c.beginPath();c.moveTo(x-5,24);c.lineTo(x+5,24);c.lineTo(x,31);c.fill();c.lineWidth=1;
    left.style.left=`${a/duration*100}%`;right.style.left=`${b/duration*100}%`;for(const [node,value]of [[left,a],[right,b]]){node.setAttribute('aria-valuemax',duration);node.setAttribute('aria-valuenow',value);node.setAttribute('aria-valuetext',clock(value));}
    canvas.setAttribute('aria-valuemax',duration);canvas.setAttribute('aria-valuenow',cursor);canvas.setAttribute('aria-valuetext',clock(cursor));time.value=cursor.toFixed(3);readout.textContent=`Selection ${clock(a)} – ${clock(b)} · ${(b-a).toFixed(3)} s`;
  }
  function stop(){cancelAnimationFrame(raf);if(source){source.onended=null;source.stop();source.disconnect();source=null;}if(grain){try{grain.stop();}catch{}grain.disconnect();grain=null;}play.textContent='Play selection';}
  function ready(){beforePlay?.();ac ||= new AudioContext();ac.resume();if(!buffer){buffer=ac.createBuffer(1,samples.length,rate);buffer.copyToChannel(samples,0);}return ac;}
  function seek(v,audible=false){stop();cursor=clamp(v,0,duration);draw();if(audible&&performance.now()-lastGrain>35&&cursor<duration){lastGrain=performance.now();const audio=ready(),n=Math.min(.07,duration-cursor);grain=audio.createBufferSource();grain.buffer=buffer;const gain=audio.createGain();gain.gain.setValueAtTime(0,audio.currentTime);gain.gain.linearRampToValueAtTime(.7,audio.currentTime+.005);gain.gain.linearRampToValueAtTime(0,audio.currentTime+n);grain.connect(gain);gain.connect(audio.destination);grain.start(0,cursor,n);const g=grain;g.onended=()=>{g.disconnect();gain.disconnect();if(grain===g)grain=null;};}}
  function setTrim(input,value){stop();const [a,b]=limits();input.value=clamp(value,input===start?0:a+.001,input===start?Math.max(0,b-.001):duration).toFixed(3);draw();}
  function playRange(){if(!samples)return;stop();const [a,b]=limits();if(b<=a)return;const audio=ready();from=cursor>=a&&cursor<b?cursor:a;until=b;cursor=from;began=audio.currentTime;source=audio.createBufferSource();source.buffer=buffer;source.connect(audio.destination);source.onended=()=>{source?.disconnect();source=null;cursor=until;if(loop.checked){cursor=a;playRange();}else{play.textContent='Play selection';draw();}};source.start(0,from,until-from);play.textContent='Pause voice';const frame=()=>{if(!source)return;cursor=Math.min(until,from+audio.currentTime-began);draw();raf=requestAnimationFrame(frame);};frame();}
  const at=e=>clamp((e.clientX-canvas.getBoundingClientRect().left)/canvas.getBoundingClientRect().width,0,1)*duration;
  for(const [node,kind] of [[canvas,'cursor'],[left,'start'],[right,'end']]){
    node.addEventListener('pointerdown',e=>{if(!samples||e.button!==0)return;e.preventDefault();stop();drag=kind;node.setPointerCapture(e.pointerId);node.focus();if(kind==='cursor')seek(at(e),scrub.checked);});
    node.addEventListener('pointermove',e=>{if(!drag||!node.hasPointerCapture(e.pointerId))return;if(drag==='cursor')seek(at(e),scrub.checked);else setTrim(drag==='start'?start:end,at(e));});
    const release=e=>{if(node.hasPointerCapture(e.pointerId))node.releasePointerCapture(e.pointerId);drag=null;};node.addEventListener('pointerup',release);node.addEventListener('pointercancel',release);
  }
  const markIn=()=>setTrim(start,cursor),markOut=()=>setTrim(end,cursor);
  stage.addEventListener('keydown',e=>{e.stopPropagation();if(e.target!==canvas)return;if([' ','ArrowLeft','ArrowRight','Home','End','i','o','I','O'].includes(e.key)){e.preventDefault();if(e.key===' ')source?stop():playRange();else if(e.key.toLowerCase()==='i')markIn();else if(e.key.toLowerCase()==='o')markOut();else seek(e.key==='Home'?0:e.key==='End'?duration:cursor+(e.key==='ArrowLeft'?-1:1)*(e.shiftKey?.1:.01));}});
  time.addEventListener('input',()=>seek(+time.value));for(const input of [start,end])input.addEventListener('change',()=>setTrim(input,+input.value));
  const controls=h('div',{class:'voice-wave-controls',onkeydown:e=>e.stopPropagation()},
    h('div',{class:'voice-actions'},play,h('button',{onclick:()=>seek(limits()[0])},'Go to trim start'),h('label',{},loop,' Loop selection'),h('label',{},scrub,' Hear scrubbing')),
    h('div',{class:'voice-actions'},h('label',{class:'voice-field'},'Playhead · seconds',time),h('button',{onclick:markIn},'Set In at playhead'),h('button',{onclick:markOut},'Set Out at playhead'),h('button',{onclick:()=>{stop();start.value=0;end.value=duration.toFixed(3);draw();}},'Select whole take')),
    h('div',{class:'voice-actions'},h('button',{onclick:()=>seek(sceneTime()-offset())},'Use scene playhead'),h('button',{onclick:()=>seekScene(offset()+cursor)},'Move scene playhead here')),readout,
    h('p',{class:'hint'},'Original take: click or drag to scrub. Drag I / O handles to trim. Focus the waveform: Space plays/pauses, I / O mark trim points, arrows move 10 ms (Shift: 100 ms). Apply edits to a copy to save your trim.'));
  return {el:h('div',{class:'voice-wave-editor'},stage,controls),stop,draw,setData(data,sampleRate){stop();samples=data;rate=sampleRate;duration=data.length/rate;cursor=0;buffer=null;time.max=duration;bins=Array.from({length:canvas.width},(_,x)=>{let lo=0,hi=0;for(let i=Math.floor(x*data.length/canvas.width);i<Math.floor((x+1)*data.length/canvas.width);i++){lo=Math.min(lo,data[i]);hi=Math.max(hi,data[i]);}return [lo,hi];});draw();}};
}

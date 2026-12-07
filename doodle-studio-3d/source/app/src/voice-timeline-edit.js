// Sample-accurate voice edits scoped to the active shot. No input arrays are modified.
export async function readTimelineVoice(api,path){
  const bytes=new Uint8Array(await api('read-audio',{path,binary:true})),view=new DataView(bytes.buffer);let rate=48000,format=0,bits=0,count=0,align=0,payload=null;
  const tag=at=>String.fromCharCode(...bytes.subarray(at,at+4));
  if(tag(0)==='RIFF'&&tag(8)==='WAVE')for(let at=12;at+8<=bytes.length;){const size=view.getUint32(at+4,true);if(tag(at)==='fmt '&&size>=16&&at+24<=bytes.length){format=view.getUint16(at+8,true);count=view.getUint16(at+10,true);const sr=view.getUint32(at+12,true);if(sr>=8000&&sr<=192000)rate=sr;align=view.getUint16(at+20,true);bits=view.getUint16(at+22,true);if(format===65534&&size>=40&&at+48<=bytes.length)format=view.getUint16(at+32,true);}if(tag(at)==='data')payload={at:at+8,size:Math.min(size,bytes.length-at-8)};at+=8+size+(size%2);}
  // Decode PCM directly: browser decoders can renormalize integer samples.
  if(payload&&count>=1&&count<=2&&align>=count*bits/8&&((format===1&&[8,16,24,32].includes(bits))||(format===3&&[32,64].includes(bits)))){
    const frames=Math.floor(payload.size/align),channels=Array.from({length:count},()=>new Float32Array(frames));
    for(let i=0;i<frames;i++)for(let c=0;c<count;c++){const at=payload.at+i*align+c*bits/8;channels[c][i]=format===3?(bits===32?view.getFloat32(at,true):view.getFloat64(at,true)):bits===8?(view.getUint8(at)-128)/128:bits===16?view.getInt16(at,true)/32768:bits===24?(view.getInt8(at+2)*65536+view.getUint16(at,true))/8388608:view.getInt32(at,true)/2147483648;}
    return {sr:rate,channels};
  }
  const decoder=new OfflineAudioContext(2,1,rate),buffer=await decoder.decodeAudioData(bytes.buffer);
  if(buffer.numberOfChannels>2)throw Error('Voice timeline editing supports mono and stereo audio.');
  return {sr:buffer.sampleRate,channels:Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i))};
}
export function timelineVoiceEdit(channels,rate,{action,from=0,to=0,at=from,scopeFrom=0,scopeTo=Infinity,clipboard=null}){
  const length=channels[0]?.length||0,lo=Math.max(0,Math.round(scopeFrom*rate)),hi=Number.isFinite(scopeTo)?Math.max(lo,Math.round(scopeTo*rate)):length;
  const a=Math.max(lo,Math.min(hi,Math.round(from*rate))),b=Math.max(a,Math.min(hi,Math.round(to*rate)));
  if(action!=='paste'&&b<=a)throw Error('Drag across the Voice waveform to select a section first.');
  const copy=()=>{const end=Math.min(length,b);if(end<=a)throw Error('The selection contains no recorded audio.');return {rate,channels:channels.map(c=>c.slice(a,end))};};
  if(action==='copy')return {clipboard:copy()};
  if(!['cut','delete','ripple-delete','trim','paste'].includes(action))throw Error('Unknown voice edit.');
  if(action==='ripple-delete'){
    const end=Math.min(length,hi),cutEnd=Math.min(length,b);
    if(cutEnd<=a)throw Error('The selection contains no recorded audio.');
    return {channels:channels.map(channel=>{
      const result=channel.slice();
      result.copyWithin(a,cutEnd,end);
      result.fill(0,end-(cutEnd-a),end);
      return result;
    }),from:a/rate,to:cutEnd/rate};
  }
  const copied=action==='cut'?copy():null;
  let offset=0,count=0;
  if(action==='paste'){if(!clipboard?.channels?.[0]?.length)throw Error('Copy some voice audio first.');if(clipboard.rate!==rate)throw Error('Resample the clipboard before pasting.');offset=Math.max(lo,Math.min(hi,Math.round(at*rate)));count=Math.min(clipboard.channels[0].length,Math.max(0,hi-offset));if(!count)throw Error('Move the playhead inside the shot before pasting.');}
  const size=action==='paste'?Math.max(length,offset+count):length;
  const out=channels.map(c=>{const result=new Float32Array(size);result.set(c);return result;});
  if(action==='trim'){for(const c of out){c.fill(0,Math.min(length,lo),Math.min(length,a));c.fill(0,Math.min(length,b),Math.min(length,hi));}}
  else if(action==='paste')for(let channel=0;channel<out.length;channel++){
    if(out.length===1&&clipboard.channels.length>1){for(let i=0;i<count;i++)out[channel][offset+i]=clipboard.channels.reduce((sum,c)=>sum+c[i],0)/clipboard.channels.length;}
    else out[channel].set(clipboard.channels[Math.min(channel,clipboard.channels.length-1)].subarray(0,count),offset);
  }
  else for(const c of out)c.fill(0,Math.min(length,a),Math.min(length,b));
  return {channels:out,clipboard:copied,from:action==='paste'?offset/rate:a/rate,to:action==='paste'?(offset+count)/rate:b/rate};
}

export function voiceWav24(channels,rate){
  const count=channels[0]?.length||0,ch=channels.length;if(!ch||ch>2||channels.some(c=>c.length!==count))throw Error('Voice edits require one or two equally sized channels.');
  const size=count*ch*3,bytes=new Uint8Array(44+size+(size%2)),v=new DataView(bytes.buffer),text=(at,value)=>[...value].forEach((c,i)=>bytes[at+i]=c.charCodeAt(0));
  text(0,'RIFF');v.setUint32(4,bytes.length-8,true);text(8,'WAVEfmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,ch,true);v.setUint32(24,rate,true);v.setUint32(28,rate*ch*3,true);v.setUint16(32,ch*3,true);v.setUint16(34,24,true);text(36,'data');v.setUint32(40,size,true);
  let at=44;for(let i=0;i<count;i++)for(const c of channels){const sample=Number.isFinite(c[i])?Math.max(-1,Math.min(1,c[i])):0,q=Math.max(-8388608,Math.min(8388607,Math.round(sample*8388608)));bytes[at++]=q&255;bytes[at++]=(q>>8)&255;bytes[at++]=(q>>16)&255;}return bytes;
}

export async function resampleVoiceClipboard(clip,rate){
  if(clip.rate===rate)return clip;
  const length=Math.max(1,Math.round(clip.channels[0].length*rate/clip.rate)),offline=new OfflineAudioContext(clip.channels.length,length,rate),buffer=offline.createBuffer(clip.channels.length,clip.channels[0].length,clip.rate);
  clip.channels.forEach((c,i)=>buffer.copyToChannel(c,i));const source=offline.createBufferSource();source.buffer=buffer;source.connect(offline.destination);source.start();const rendered=await offline.startRendering();return {rate,channels:clip.channels.map((_,i)=>rendered.getChannelData(i).slice())};
}

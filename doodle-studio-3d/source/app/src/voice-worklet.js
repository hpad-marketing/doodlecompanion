class VoicePCM extends AudioWorkletProcessor {
  constructor(){super();this.recording=false;this.buffer=new Float32Array(4096);this.used=0;this.port.onmessage=({data})=>{if(data==='start'){this.used=0;this.recording=true;}if(data==='stop'){this.recording=false;this.flush();this.port.postMessage({done:true});}};}
  flush(){if(!this.used)return;const samples=this.buffer.slice(0,this.used);this.port.postMessage({samples},[samples.buffer]);this.used=0;}
  process(inputs){const input=inputs[0];if(this.recording&&input?.[0])for(let i=0;i<input[0].length;i++){let value=0;for(const c of input)value+=c[i]||0;this.buffer[this.used++]=value/input.length;if(this.used===this.buffer.length)this.flush();}return true;}
}
registerProcessor('ds3d-voice-pcm',VoicePCM);

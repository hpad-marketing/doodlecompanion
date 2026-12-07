let context;
export function openPreviewAudio() {
  context ||= new AudioContext();
  return context.resume();
}

export function loopPreview({ channels, sr }, phase = 0, volume = .7) {
  const buffer = context.createBuffer(channels.length, channels[0].length, sr);
  channels.forEach((data,i)=>buffer.copyToChannel(data,i));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const gain = context.createGain(), meter = context.createAnalyser();
  meter.fftSize = 128;
  const bins = new Uint8Array(meter.frequencyBinCount);
  const start = context.currentTime, offset = phase * buffer.duration;
  gain.gain.setValueAtTime(0,start);
  gain.gain.linearRampToValueAtTime(volume,start+.035);
  source.connect(gain).connect(meter).connect(context.destination);
  source.start(start,offset);
  let stopped = false;
  source.onended = () => { source.disconnect(); gain.disconnect(); meter.disconnect(); };
  return {
    progress:()=>((context.currentTime-start+offset)%buffer.duration)/buffer.duration,
    volume:value=>{if (!stopped) gain.gain.setTargetAtTime(value,context.currentTime,.025);},
    spectrum:()=>{meter.getByteFrequencyData(bins);return bins;},
    stop:()=>{
      if (stopped) return;
      stopped = true;
      const now = context.currentTime;
      gain.gain.cancelAndHoldAtTime(now);
      gain.gain.linearRampToValueAtTime(0,now+.035);
      source.stop(now+.04);
    },
  };
}

export async function previewPitch(midi) {
  await openPreviewAudio();
  const tone = context.createOscillator(), gain = context.createGain(), now = context.currentTime;
  tone.frequency.value = 440 * 2**((midi-69)/12);
  gain.gain.setValueAtTime(.11,now);
  gain.gain.exponentialRampToValueAtTime(.001,now+.22);
  tone.connect(gain).connect(context.destination);
  tone.start(now);
  tone.stop(now+.23);
  tone.onended = ()=>{tone.disconnect();gain.disconnect();};
}

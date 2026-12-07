// Fixed-resolution peak bins retain timing without retaining another PCM copy.
export class LiveVoiceWaveform {
  constructor(offset=0){this.offset=offset;this.rate=48000;this.count=0;this.bins=[];this.lo=0;this.hi=0;this.used=0;}
  append(samples,rate){this.rate=rate;for(const x of samples){this.lo=Math.min(this.lo,x);this.hi=Math.max(this.hi,x);this.used++;this.count++;if(this.used===256){this.bins.push([this.lo,this.hi]);this.used=0;this.lo=this.hi=0;}}}
  get seconds(){return this.count/this.rate;}
  draw(canvas,{shotStart=0,fps=30,ppf=5}){const c=canvas.getContext('2d'),H=canvas.height;c.clearRect(0,0,canvas.width,H);const origin=(this.offset-shotStart)*fps*ppf,width=this.seconds*fps*ppf;c.fillStyle='rgba(239,86,79,.16)';c.fillRect(origin,0,width,H);c.strokeStyle='#ff7770';c.beginPath();
    for(let x=Math.max(0,Math.floor(origin));x<Math.min(canvas.width,Math.ceil(origin+width));x++){const a=Math.max(0,Math.floor((x-origin)/(fps*ppf)*this.rate/256)),b=Math.min(this.bins.length,Math.ceil((x+1-origin)/(fps*ppf)*this.rate/256));let lo=0,hi=0;for(let i=a;i<b;i++){lo=Math.min(lo,this.bins[i][0]);hi=Math.max(hi,this.bins[i][1]);}if(a>=this.bins.length){lo=this.lo;hi=this.hi;}c.moveTo(x,H/2-hi*(H/2-8));c.lineTo(x,H/2-lo*(H/2-8));}c.stroke();}
}

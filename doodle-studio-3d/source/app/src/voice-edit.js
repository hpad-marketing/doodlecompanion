// Non-destructive mono voice processing. Settings produce a new WAV copy.
export function editVoice(input,rate,options={}) {
  const from=Math.max(0,Math.min(input.length-1,Math.round((options.from||0)*rate))),to=Math.max(from+1,Math.min(input.length,Math.round((options.to??input.length/rate)*rate)));
  const out=input.slice(from,to),gain=Math.pow(10,(options.gainDb||0)/20),hp=Math.exp(-2*Math.PI*80/rate),gateLevel=Math.pow(10,(options.gateDb??-45)/20);
  let x0=0,y0=0,envelope=0,gate=0,peak=0;
  const attack=Math.exp(-1/(rate*.008)),release=Math.exp(-1/(rate*.1));
  for(let i=0;i<out.length;i++){
    let x=out[i];if(options.highpass){const y=hp*(y0+x-x0);x0=x;y0=y;x=y;}
    const a=Math.abs(x);envelope=a>envelope?attack*envelope+(1-attack)*a:release*envelope+(1-release)*a;
    if(options.compress&&envelope>.1259){const db=20*Math.log10(envelope),reduction=(db+18)*(1-1/3);x*=Math.pow(10,-reduction/20);}
    if(options.gate){const target=envelope>gateLevel?1:0;gate+=(target-gate)*(target?1-Math.exp(-1/(rate*.004)):1-Math.exp(-1/(rate*.08)));x*=gate;}
    x*=gain;const fadeIn=Math.round((options.fadeInMs||0)*rate/1000),fadeOut=Math.round((options.fadeOutMs||0)*rate/1000);
    if(fadeIn)x*=Math.min(1,i/fadeIn);if(fadeOut)x*=Math.min(1,(out.length-1-i)/fadeOut);out[i]=x;peak=Math.max(peak,Math.abs(x));
  }
  const scale=options.normalize&&peak>1e-8?Math.pow(10,-1/20)/peak:1;let clipped=0;
  for(let i=0;i<out.length;i++){const x=out[i]*scale;if(Math.abs(x)>1)clipped++;out[i]=Math.max(-1,Math.min(1,x));}
  return {samples:out,from:from/rate,seconds:out.length/rate,clipped};
}

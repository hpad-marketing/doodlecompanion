// The bundled face model may omit a tongue blendshape. In that case look for
// a pink region extending below the outer lower lip in the video crop.
export function tongueEvidence(pixels, width, height) {
  const region = (a,b,c,d) => {
    let pink=0,total=0;
    for(let y=a;y<b;y++)for(let x=c;x<d;x++){
      const i=(y*width+x)*4,r=pixels[i],g=pixels[i+1],blue=pixels[i+2];
      if(r>52 && r>g*1.15 && r-g>14 && blue>=g*.80 && r-blue<120) pink++;
      total++;
    }
    return pink/Math.max(1,total);
  };
  const center=region(3,height-2,Math.floor(width*.30),Math.ceil(width*.70));
  const left=region(3,height-2,0,Math.floor(width*.23));
  const right=region(3,height-2,Math.ceil(width*.77),width);
  const tip=region(Math.floor(height*.53),height-2,Math.floor(width*.33),Math.ceil(width*.67));
  return center>.27 && tip>.22 && center-Math.max(left,right)>.16;
}
export function tongueDetector() {
  let camera, count=0, active=false;
  return (result,video,open,jaw) => {
    const categories=result.faceBlendshapes?.[0]?.categories || [];
    const scored=categories.find(c=>c.categoryName==='tongueOut');
    const points=result.faceLandmarks?.[0];
    const left=points?.[61],right=points?.[291],lip=points?.[17],top=points?.[0];
    let detected=!!scored && scored.score>.55;
    if(!scored && (open>.055 || jaw>.055) && left && right && lip && top && video.videoWidth && video.videoHeight) {
      const w=Math.abs(right.x-left.x),h=Math.max(lip.y-top.y,w*.30);
      const x=(left.x+right.x)/2-w*.40,y=lip.y-h*.23;
      if(w>.027 && h>.008 && x>=0 && x+w*.8<=1 && y>=0 && y+h*.9<=1){
        camera ||= new OffscreenCanvas(40,24).getContext('2d',{willReadFrequently:true});
        camera.drawImage(video,x*video.videoWidth,y*video.videoHeight,w*.8*video.videoWidth,h*.9*video.videoHeight,0,0,40,24);
        detected=tongueEvidence(camera.getImageData(0,0,40,24).data,40,24);
      }
    }
    count=Math.max(0,Math.min(4,count+(detected?1:-1)));
    if(count>=2)active=true;
    if(count===0)active=false;
    return active;
  };
}

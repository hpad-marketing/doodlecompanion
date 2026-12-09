export const mouthScale = (open, width = 1) => [Math.max(.45,Math.min(1.65,width)), Math.max(.025,Math.min(1,open))];
export const mouthMood = expression => [1,2,3,15,22,23].includes(Math.round(expression)) ? 1 : [4,5,6,7,10,13,16,18].includes(Math.round(expression)) ? -1 : 0;
export function mouthPoint(point, box, open, width, mood = 0, pout = false) {
  const [sx,sz] = mouthScale(open,width), cx=(box[0]+box[2])/2, cz=(box[1]+box[3])/2;
  const nx = (point[0]-cx)/Math.max(.001,(box[2]-box[0])/2);
  const curve = mood * .28*(box[3]-box[1])*(nx*nx-.5)*(1-.35*Math.max(0,open));
  const raisedLip = pout ? (box[3]-box[1]) * (.075 * Math.max(0, 1-nx*nx) + .06 * Math.max(0, Math.min(1,(cz-point[1])/Math.max(.001,(box[3]-box[1])/2)))) : 0;
  return [cx+(point[0]-cx)*sx, cz+(point[1]-cz)*sz+curve+raisedLip];
}
// A small inset upper tooth band, kept inside the speech contour.
export function toothBand(box, lower = false) {
  const cx=(box[0]+box[2])/2, cz=(box[1]+box[3])/2, w=box[2]-box[0], h=box[3]-box[1];
  return [[-.29,.409],[-.19,.462],[0,.498],[.19,.462],[.29,.409],[.27,.25],[.16,.21],[-.16,.21],[-.27,.25]].map(([x,z])=>[cx+x*w,cz+(lower?-z:z)*h]);
}

// The tongue shows only when performed: webcam tongue-out or the Tongue out button set mouthAct 4.
// Lip sync never draws it on its own (user, 2026-12-09: no yellow shape over the mouth while talking).
export const tongueVisible = (open, act) => act === 4;
export function tongueShape(box, act = 0) {
  const cx = (box[0] + box[2]) / 2, cz = (box[1] + box[3]) / 2;
  const w = box[2] - box[0], h = box[3] - box[1];
  const contour = [[-.29,-.22],[-.26,-.15],[-.17,-.10],[-.07,-.095],[0,-.12],
    [.07,-.095],[.17,-.10],[.26,-.15],[.29,-.22],[.24,-.30],[.13,-.34],
    [0,-.35],[-.13,-.34],[-.24,-.30]];
  return contour.map(([x,z]) => {
    if (act===6) z+=.58*Math.max(0,1-(x/.30)**2)*Math.max(0,Math.min(1,(z+.35)/.25));
    if (act===8) { x*=.65; z+=.27; }
    if (act===7) { x*=.76; z-=.035; }
    return [cx+x*w,cz+z*h];
  });
}

// Legacy speech keys have no continuous mouth controls. Give their open shapes
// the same interior details while preserving closed, rest and custom drawings.
const legacyOpen = { 2:[.78,1.12], 3:[.38,1.28], 4:[.68,.67], 5:[.38,.57], 6:[.22,.58], 8:[.12,1.18], 9:[.47,.9], 10:[.16,1.14] };
export function speechDetails(mouth, open, width, teeth, act, mood) {
  if (act === 5) { open = Math.max(.34,open); width = Math.max(1.2,width); }
  if (act === 4) open = Math.max(.32, open);
  if (open < 0 && Object.hasOwn(legacyOpen,mouth)) {
    [open,width] = legacyOpen[mouth];
  }
  return { open, width, teeth: act === 5 || act !== 2 && (teeth >= .5 || (act < 6 && open >= .1 && mood >= 0 && teeth === undefined)) };
}

// A closed lip line keeps its ink width even when the speech aperture reaches zero.
export function closureInk(mouth, open, act) {
  if (act === 4 || act === 5) return 0;
  if (open < 0) return mouth === 1 || mouth === 7 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (open - .035) / .10));
  return 1 - t*t*(3-2*t);
}

// O, U and W sounds (speech drawings 4, 5, 6) keep their own round drawing while the mouth is open.
// Squeezing drawing 2 narrow and tall made a pointed teardrop (user, 2026-12-08: O sounds came out
// triangular). Nearly closed, or with a tongue, grin or pout, the continuous mouth takes over again.
export const ROUND_MOUTHS = [4, 5, 6];
export const roundSpeech = (mouth, open, act = 0) => ROUND_MOUTHS.includes(mouth) && open >= .2 && ![2, 4, 5, 8].includes(act);

// Library mouth sets use the same drawing IDs as the authored speech controls.
export function trackedMouthInSet(mouth, open, width = 1, act = 0) {
  if (open == null || open < 0) return mouth;
  if (act === 4 || act === 8) return 9; // tongue shape
  if (act === 5) return 13; // grin
  if (act === 2) return 15; // pursed lips
  if (mouth > 0 && mouth !== 2) return mouth; // a recognized speech sound
  if (open <= .045) return act === 1 ? 11 : 1;
  if (act === 1) return open >= .6 ? 14 : open >= .26 ? 13 : 12;
  if (width < .83) return open >= .3 ? 4 : 5;
  if (width > 1.14 && open < .45) return 3;
  return open >= .25 ? 2 : 10;
}

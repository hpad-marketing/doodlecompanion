export const mouthScale = (open, width = 1) => [Math.max(.45,Math.min(1.65,width)), .12 + .88*Math.max(0,Math.min(1,open))];
export const mouthMood = expression => [1,2,3,15,22,23].includes(Math.round(expression)) ? 1 : [4,5,6,7,10,13,16,18].includes(Math.round(expression)) ? -1 : 0;
export function mouthPoint(point, box, open, width, mood = 0) {
  const [sx,sz] = mouthScale(open,width), cx=(box[0]+box[2])/2, cz=(box[1]+box[3])/2;
  const nx = (point[0]-cx)/Math.max(.001,(box[2]-box[0])/2);
  const curve = mood * .28*(box[3]-box[1])*(nx*nx-.5)*(1-.35*Math.max(0,open));
  return [cx+(point[0]-cx)*sx, cz+(point[1]-cz)*sz+curve];
}
// A small inset upper tooth band, kept inside the speech contour.
export function toothBand(box) {
  const cx=(box[0]+box[2])/2, cz=(box[1]+box[3])/2, w=box[2]-box[0], h=box[3]-box[1];
  return [[-.29,.19],[.29,.19],[.27,.015],[.16,-.035],[-.16,-.035],[-.27,.015]].map(([x,z])=>[cx+x*w,cz+z*h]);
}

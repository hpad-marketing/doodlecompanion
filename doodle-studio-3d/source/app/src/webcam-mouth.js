const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const finite = v => typeof v === 'number' && Number.isFinite(v);
// Webcam speech deforms one ink contour continuously; authored mouths stay discrete.
export const mouthDrawing = () => 2;

// Use inner lip separation as well as the model's jaw estimate. The aperture is
// relative to mouth width, so moving closer to the camera does not open the mouth.
export function mouthSample(result) {
  const scores = result.faceBlendshapes?.[0]?.categories || [];
  const jaw = scores.find(c => c.categoryName === 'jawOpen')?.score;
  const points = result.faceLandmarks?.[0];
  const distance = (a, b) => a && b && [a.x,a.y,b.x,b.y].every(finite) ? Math.hypot(a.x-b.x,a.y-b.y,(a.z || 0)-(b.z || 0)) : NaN;
  const width = distance(points?.[61], points?.[291]), gap = distance(points?.[13], points?.[14]) / width;
  const eyeWidth = distance(points?.[33], points?.[263]);
  const score = name => scores.find(c=>c.categoryName===name)?.score || 0;
  const center = points?.[13] && points?.[14] ? (points[13].y+points[14].y)/2 : NaN;
  const corner = points?.[61] && points?.[291] ? (points[61].y+points[291].y)/2 : NaN;
  return { cornerDrop: width > .015 && finite(center) && finite(corner) ? (corner-center)/width : null, jaw: finite(jaw) ? clamp(jaw) : null, gap: width > .015 && finite(gap) && gap >= 0 && gap < 1 ? gap : null,
    span: eyeWidth > .035 && width > .015 ? width / eyeWidth : null,
    pucker: score('mouthPucker'), funnel: score('mouthFunnel'), stretch: (score('mouthStretchLeft')+score('mouthStretchRight'))/2 };
}

export function mouthCalibration(rest, open) {
  const usable = id => finite(rest?.[id]) && finite(open?.[id]) && open[id] - rest[id] >= (id === 'jaw' ? .06 : .025);
  if (!usable('jaw') && !usable('gap')) throw Error('The opening was too small to distinguish. Relax your lips, then open your mouth comfortably and try again. Your previous calibration is kept.');
  return { version: 1, rest: { ...rest }, open: { ...open }, channels: ['jaw','gap'].filter(usable) };
}

export function mouthOpening(sample, settings = {}) {
  const c = settings.calibration, levels = [];
  // read: 'both' (default), 'gap' (lips only) or 'jaw' (jaw only); a moustache can hide the lip line, a beard the jaw
  const read = settings.read === 'gap' || settings.read === 'jaw' ? [settings.read] : ['jaw','gap'];
  for (const id of read) {
    if (!finite(sample?.[id]) || (c && !c.channels?.includes(id))) continue;
    const lo = c?.rest?.[id] ?? (id === 'jaw' ? .035 : .018);
    const hi = c?.open?.[id] ?? (id === 'jaw' ? .65 : .34);
    if (!(hi > lo)) continue;
    levels.push(clamp((sample[id] - lo) / (hi - lo)));
  }
  if (!levels.length) return null;
  // A weak estimate must not drown out a visible opening. Agreement contributes
  // the rest, so one noisy estimate alone does not immediately force a wide mouth.
  const raw = levels.length === 1 ? levels[0] : .65 * Math.max(...levels) + .35 * Math.min(...levels);
  // closed below the gate: small leftover readings (stubble, a moustache over the lip line) stay shut
  const gate = clamp(Number(settings.gate ?? 0), 0, .5), level = raw <= gate ? 0 : (raw - gate) / (1 - gate);
  return clamp(level * clamp(Number(settings.sensitivity ?? 115) / 100, .5, 3));
}

export class MouthTracker {
  reset() { this.history = []; this.widthHistory = []; this.level = null; this.value = 2; this.width = null; this.last = null; }
  constructor() { this.reset(); }
  step(sample, settings, now) {
    const input = mouthOpening(sample, settings);
    if (input == null) { this.reset(); return { value: 2, level: 0, width: 1, available: false }; }
    if (this.last != null && now - this.last > 450) this.reset();
    this.history.push(input); if (this.history.length > 3) this.history.shift();
    const sorted = [...this.history].sort((a,b) => a-b);
    const median = sorted[Math.floor((sorted.length-1)/2)];
    const gapRest = settings?.calibration?.rest?.gap ?? .018;
    const closed = finite(sample.gap) && sample.gap <= gapRest + .012;
    // Fast talkers: a vowel can last 60-80 ms, so an opening must land in about one camera frame. Openings
    // follow the raw reading almost at once (no median holding them back); closings ease a little, with the
    // median rejecting a one-frame blip, so a fast "ba-ba-ba" still shuts between syllables.
    const rising = this.level == null || input >= this.level;
    const duration = rising ? 14 : 26;
    const alpha = this.last == null ? 1 : 1 - Math.exp(-clamp(now-this.last,0,200) / duration);
    const target = rising ? input : .8 * input + .2 * median;
    this.level = closed || input === 0 ? 0 : this.level == null ? target : this.level + alpha * (target-this.level); this.last = now;
    this.widthHistory.push(mouthWidth(sample,settings)); if(this.widthHistory.length>3)this.widthHistory.shift();
    const sortedWidth=[...this.widthHistory].sort((a,b)=>a-b), targetWidth=sortedWidth[Math.floor((sortedWidth.length-1)/2)];
    this.width = this.width == null ? targetWidth : this.width + alpha * (.7*this.widthHistory.at(-1)+.3*targetWidth-this.width);
    return { value: 2, level: this.level, width: this.width, available: true, label: 'continuous' };
  }
}

export function medianMouth(samples) {
  const result = {};
  for (const id of ['jaw','gap','span','pucker','funnel','stretch','cornerDrop']) {
    const values = samples.map(s=>s[id]).filter(finite).sort((a,b)=>a-b);
    result[id] = values.length >= 3 ? values[Math.floor(values.length/2)] : null;
  }
  if (result.jaw == null && result.gap == null) throw Error('Keep your face visible for a moment, then capture again.');
  return result;
}

export function phoneticCalibration(samples) {
  const calibration = mouthCalibration(samples.rest, samples.ah);
  const span = (samples.ee.span ?? 0) - (samples.oo.span ?? 0);
  const rounding = Math.max(samples.oo.pucker || 0, samples.oo.funnel || 0) - Math.max(samples.ee.pucker || 0, samples.ee.funnel || 0);
  if (span < .035 && rounding < .12) throw Error('Ee and Oo looked too similar. Spread your lips for Ee, then round them forward for Oo. Your previous setup is kept.');
  return { calibration, phonetics: { version: 1, samples: structuredClone(samples) } };
}
function mouthWidth(sample, settings = {}) {
  const p = settings.phonetics?.samples;
  if (finite(sample.span) && finite(p?.ee?.span) && finite(p?.oo?.span) && p.ee.span-p.oo.span >= .035)
    return .55 + clamp((sample.span-p.oo.span)/(p.ee.span-p.oo.span)) * .95;
  const round = Math.max(sample.pucker || 0, sample.funnel || 0), stretch = sample.stretch || 0;
  if (p) {
    const lo = Math.max(p.ee.pucker || 0,p.ee.funnel || 0), hi = Math.max(p.oo.pucker || 0,p.oo.funnel || 0);
    if (hi-lo >= .12) return 1.5 - .95 * clamp((round-lo)/(hi-lo));
  }
  return clamp(1 + stretch*.5 - round*.8,.5,1.6);
}

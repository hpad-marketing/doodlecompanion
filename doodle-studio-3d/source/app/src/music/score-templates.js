import { newSong, newTrack, clipOf, drumPattern, snapToScale, chordNotes, SCALES, DRUM_STYLES } from './song.js';

export const SCORE_SOUNDS = [
  ['Keys', [['Soft piano', 'gm:acoustic_grand_piano'], ['Electric keys', 'syn:softkeys']]],
  ['Pads and strings', [['Warm pad', 'syn:pad'], ['Glass pad', 'syn:glass'], ['Strings', 'gm:string_ensemble_1']]],
  ['Plucks and bells', [['Pluck', 'syn:pluck'], ['Bell', 'syn:bell']]],
  ['Bass and synth', [['Finger bass', 'gm:electric_bass_finger'], ['Synth bass', 'syn:bass'], ['Chiptune', 'syn:chip']]],
];
export const SCORE_TEMPLATES = [
  { name: 'Quiet dialogue', about: 'Soft keys and a warm pad with plenty of room for speech.', bpm: 76, lead: 'syn:softkeys', backing: 'syn:pad', roots: [48,45,41,43], motif: [[0,12,1.1],[2,16,1.1]] },
  { name: 'Curious cartoon', about: 'Short plucks and light taps for playful movement.', bpm: 110, lead: 'syn:pluck', backing: 'syn:bass', roots: [48,48,41,43], motif: [[0,12,.25],[.75,19,.25],[2,16,.25],[3.25,19,.2]], beat: 'march' },
  { name: 'Lo-fi groove', about: 'Electric keys, finger bass and a relaxed drum pattern.', bpm: 84, lead: 'syn:softkeys', backing: 'gm:electric_bass_finger', roots: [45,41,48,43], motif: [[.5,12,.7],[1.75,19,.6],[3,12,.5]], beat: 'lofi' },
  { name: 'Gentle suspense', about: 'Low strings and a glass pad for an uneasy pause.', bpm: 68, lead: 'syn:glass', backing: 'syn:strings', roots: [45,41,43,45], motif: [[0,19,2.8],[3.25,12,.55]] },
  { name: 'Dreamy reveal', about: 'Bells and a slow pad for a reveal or transition.', bpm: 72, lead: 'syn:bell', backing: 'syn:pad', roots: [48,43,45,41], motif: [[0,19,.7],[1.5,24,.5],[2.5,19,.5]] },
  { name: 'Retro arcade', about: 'Chiptune melody, synth bass and a steady beat.', bpm: 122, lead: 'syn:chip', backing: 'syn:bass', roots: [48,43,45,41], motif: [[0,12,.35],[.5,19,.25],[1.5,24,.35],[2.5,19,.35],[3.25,12,.35]], beat: 'basic' },
  { name: 'Warm documentary', about: 'Slow piano accents with space for narration.', bpm: 82, lead: 'gm:acoustic_grand_piano', backing: 'syn:pad', roots: [48,41,45,43], motif: [[0,12,1],[2.5,19,.65]] },
  { name: 'Light comedy', about: 'Little bell and bass gestures with rests between them.', bpm: 106, lead: 'syn:bell', backing: 'gm:electric_bass_finger', roots: [48,41,43,48], motif: [[.5,12,.2],[1,16,.25],[3,19,.2]] },
  { name: 'Gentle farewell', about: 'A slow string-led ending.', bpm: 64, lead: 'gm:string_ensemble_1', backing: 'syn:softkeys', roots: [45,41,43,48], motif: [[0,19,1.8],[2.5,12,1]] },
  { name: 'Steady montage', about: 'A regular groove for busy scenes and quick cuts.', bpm: 116, lead: 'syn:pluck', backing: 'syn:bass', roots: [48,43,45,41], motif: [[0,12,.45],[1,19,.45],[2.5,16,.35]], beat: 'house' },
];

export function scoreFromTemplate(template) {
  const song = newSong(), section = song.sections[0];
  song.bpm = template.bpm;
  song.title = template.name;
  section.name = template.name;
  const lead = newTrack('Melody',template.lead);
  const backing = newTrack('Backing',template.backing);
  lead.vol = -9; backing.vol = -15;
  song.tracks = [lead, backing];
  song.sel = lead.id;
  const melody = clipOf(lead, section, true), harmony = clipOf(backing, section, true);
  template.roots.forEach((root, bar) => {
    const start = bar * song.sig;
    for (const [beat,interval,duration] of template.motif) {
      const n = root + interval;
      // Snap template chord tones to the same C-major scale used by Easy score.
      const natural = [0,2,4,5,7,9,11].includes(n % 12) ? n : n - 1;
      melody.notes.push({ t:start+beat, d:duration, n:natural, v:.58 });
    }
    const t = start;
    harmony.notes.push({ t, d:3.65, n:root, v:.48 });
  });
  if (template.beat) {
    const drums = newTrack('Drums','kit:808','drum');
    drums.vol = -17;
    drumPattern(song,drums,section,template.beat);
    song.tracks.push(drums);
  }
  return song;
}


// Distinct registers leave the featured instrument room. Every pitched note
// is drawn from the chord for its bar, so separately generated parts can stack.
const bassSounds = ['gm:electric_bass_finger','syn:bass'];
const sustainedSounds = ['syn:pad','syn:glass','gm:string_ensemble_1','syn:strings'];
export const SCORE_DEFAULTS = { key:0, scale:'major', tempo:0, bars:4, density:'standard', swing:0,
  intensity:'soft', voicing:'triad', bass:'auto', beat:'template',
  octave:0, articulation:1, contour:'varied', space:'normal', backingStyle:'held',
  companion:'auto', progression:'template', ending:'loop', stereo:0, humanize:0 };

export function generateScore(template, featured, { basis, variation = 0, previousCompanion, random = Math.random, options = {} } = {}) {
  const config = { ...SCORE_DEFAULTS, ...options };
  const song = newSong(), section = song.sections[0];
  const pick = values => values[Math.floor(random()*values.length)];
  song.key = basis?.key ?? config.key;
  song.scale = basis?.scale ?? (SCALES[config.scale] ? config.scale : 'major');
  song.bpm = basis?.bpm ?? (config.tempo || template.bpm);
  song.swing = basis?.swing ?? config.swing;
  song.offset = basis?.offset ?? 0;
  section.bars = basis?.roots.length ?? config.bars;
  const tonic = 48+song.key;
  const roots = basis?.roots ?? Array.from({length:section.bars}, (_,i) => {
    if (config.ending === 'resolve' && i === section.bars-1) return tonic;
    const sequence = config.progression === 'pedal' ? [48] : template.roots;
    const step = config.progression === 'reverse' ? sequence.length-1-i%sequence.length : i%sequence.length;
    return snapToScale(sequence[step]+song.key,song.key,song.scale);
  });
  const ending = basis?.ending ?? config.ending;
  const voicing = basis?.voicing ?? config.voicing;
  song.scoreHarmony = { roots:[...roots], bpm:song.bpm, offset:song.offset, key:song.key,
    scale:song.scale, swing:song.swing, voicing, ending };
  song.title = section.name = template.name;

  const featuredBass = bassSounds.includes(featured);
  const lead = newTrack('Featured instrument', featured);
  const companions = featuredBass ? ['syn:softkeys','syn:pluck','syn:bell']
    : sustainedSounds.includes(featured) && config.bass === 'auto' ? bassSounds : sustainedSounds;
  const preferred = { air:['syn:pad','syn:glass','syn:strings'], sparkle:['syn:bell','syn:pluck','syn:softkeys'],
    grounded:bassSounds }[config.companion];
  const chosen = preferred?.filter(id=>id!==featured);
  const candidates = chosen?.length ? chosen : companions.filter(id=>id!==featured);
  const fresh = candidates.filter(id=>id!==previousCompanion);
  const backing = newTrack('Companion',pick(fresh.length ? fresh : candidates));
  const extraBass = config.bass !== 'auto' && config.bass !== 'off' && !featuredBass ? newTrack('Bass',config.bass) : null;
  const level = { gentle:.37, soft:.54, bold:.73 }[config.intensity];
  lead.vol = basis ? -15 : -9;
  backing.vol = basis ? -22 : -16;
  lead.pan = -config.stereo || 0;
  backing.pan = config.stereo;
  song.tracks = [lead,backing];
  if (extraBass) { extraBass.vol = -21; song.tracks.push(extraBass); }
  song.sel = lead.id;
  const notes = clipOf(lead,section,true).notes, support = clipOf(backing,section,true).notes;
  const bass = extraBass && clipOf(extraBass,section,true).notes;
  roots.forEach((root,bar) => {
    const start = bar*song.sig;
    const chord = chordNotes(root,voicing,song.key,song.scale);
    const sparse = config.density === 'sparse' ? template.motif.filter((_,i)=>i%2===0) : template.motif;
    const motif = config.space === 'alternate' && bar%2 ? [] : sparse;
    const delay = basis ? (variation%3+1)*.125 : 0;
    const add = (beat,duration,tone) => {
      const position = Math.max(0,beat + (random()-.5)*config.humanize);
      if (position >= song.sig) return;
      notes.push({t:start+position,d:Math.min(duration*config.articulation,song.sig-position),
        n:chord[tone]+(featuredBass?-12:12)+config.octave*12,v:level+random()*.1});
    };
    motif.forEach(([beat,,duration],i) => {
      const tone = config.contour === 'rise' ? i%chord.length : config.contour === 'fall' ? chord.length-1-i%chord.length
        : (i+bar+variation+Math.floor(random()*chord.length))%chord.length;
      add(beat+delay,duration,tone);
      if (config.density === 'busy' && i === 0) add(beat+.25+delay,.18,(tone+1)%chord.length);
    });
    const low = bassSounds.includes(backing.inst);
    const backingNote = low ? root-12 : featuredBass ? root+12 : chord[(variation+bar)%chord.length];
    const patterns = { held:[[basis ? .5 : 0,basis ? 2.8 : 3.65]], pulse:[[0,.55],[2,.55]], offbeat:[[.5,.35],[2.5,.35]] };
    for (const [beat,d] of patterns[config.backingStyle]) support.push({t:start+beat,d,n:backingNote,v:level*.8});
    bass?.push({t:start,d:3.5,n:root-12,v:level*.75});
  });
  const beat = config.beat === 'template' ? template.beat : config.beat;
  if (!basis && DRUM_STYLES[beat]) {
    const drums = newTrack('Beat','kit:808','drum');
    drums.vol = -19;
    drumPattern(song,drums,section,beat);
    song.tracks.push(drums);
  }
  return song;
}

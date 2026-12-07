import { VISEME as V } from './vocals.js';

export const TH = 11, SOFT_CONSONANT = 12;

const pronunciations = {
  mouth: 'M AW TH', mouths: 'M AW TH Z', out: 'AW T', about: 'AH B AW T',
  how: 'H AW', now: 'N AW', cow: 'K AW', down: 'D AW N',
  the: 'TH AH', this: 'TH IH S', that: 'TH AE T', there: 'TH EH R',
  through: 'TH OO', though: 'TH OH', thought: 'TH OH T',
  one: 'W AH N', two: 'T OO', of: 'AH V', have: 'H AE V',
  you: 'Y OO', your: 'Y OH R', said: 'S EH D', says: 'S EH Z',
  love: 'L AH V', move: 'M OO V', some: 'S AH M', come: 'K AH M',
  hello: 'H EH L OH', people: 'P EE P AH L', put: 'P OO T',
};

const graphemes = {
  th:'TH', ph:'F', sh:'SH', ch:'CH', wh:'W', ng:'NG',
  ee:'EE', ea:'EE', oo:'OO', ou:'AW', ow:'OH', ai:'EY', ay:'EY',
  oi:'OY', oy:'OY', oa:'OH', au:'OH',
};
const letters = { a:'AE', e:'EH', i:'IH', o:'OH', u:'AH', c:'K', g:'G', x:'K S', q:'K', j:'J' };
function phones(word) {
  if (Object.hasOwn(pronunciations, word)) return pronunciations[word].split(' ');
  if (word.length > 3 && /[aeiou][^aeiouwy]e$/.test(word)) {
    const i = word.length-3;
    const vowel = { a:'EY', e:'EE', i:'AY', o:'OH', u:'OO' }[word[i]];
    return [...phones(word.slice(0,i)), vowel, ...phones(word.slice(-2,-1))];
  }
  const result = [];
  for (let i = 0; i < word.length; i++) {
    const pair = word.slice(i, i + 2);
    if (Object.hasOwn(graphemes, pair)) { result.push(graphemes[pair]); i++; continue; }
    if (i > 0 && word[i] === word[i-1]) continue;
    result.push(...(letters[word[i]] || word[i].toUpperCase()).split(' '));
  }
  return result;
}

// [pose, duration weight]. Diphthongs move between two targets in one vowel.
const shapes = {
  M:[[V.MBP,1.1]], B:[[V.MBP,.7]], P:[[V.MBP,.7]],
  AW:[[V.AI,2.5],[V.O,1.5],[V.U,.65]], OH:[[V.O,2.9],[V.U,.8]],
  AY:[[V.AI,2.4],[V.E,1.3]], OY:[[V.O,2.4],[V.E,1.3]], EY:[[V.E,3.4]],
  AE:[[V.AI,3.4]], AH:[[V.AI,2.6]], EE:[[V.E,3.4]], EH:[[V.E,3.1]],
  IH:[[V.E,2.5]], OO:[[V.U,3.4]], W:[[V.WQ,1]], R:[[V.WQ,1.1]],
  TH:[[TH,1.35]], L:[[V.L,1.2]], F:[[V.FV,1.25]], V:[[V.FV,1.25]],
  S:[[V.etc,1.3]], Z:[[V.etc,1.3]], SH:[[V.WQ,1.35]], CH:[[V.WQ,1.35]],
  J:[[V.WQ,1.15]], H:[[V.AI,.65]],
};
const consonant = [[SOFT_CONSONANT,.7]];

export function alignSpeechWords(fallback, words, fps) {
  const result = fallback.slice();
  let end = 0;
  for (const {text, t0, t1} of words) {
    const word = text.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g,'');
    if (!/^[a-z]+$/.test(word) || !Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) continue;
    const start = Math.max(end, 0, Math.round(t0 * fps));
    const stop = Math.min(result.length, Math.round(t1 * fps));
    if (stop <= start || !fallback.subarray(start,stop).some(pose => pose !== V.rest)) continue;
    end = stop;
    const segments = phones(word).flatMap(phone => shapes[phone] || consonant);
    const total = segments.reduce((sum,[,weight]) => sum + weight,0);
    let frame = start, elapsed = 0;
    segments.forEach(([pose,weight],index) => {
      elapsed += weight;
      let next = start + Math.round((end-start) * elapsed / total);
      const remaining = segments.length-index-1;
      if (end-start >= segments.length) next = Math.max(frame+1, Math.min(end-remaining,next));
      result.fill(pose,frame,next);
      frame = next;
    });
    // Preserve the contact at the edges of very short words.
    if (segments[0][0] === V.MBP) result[start] = V.MBP;
    if ([TH,V.MBP].includes(segments.at(-1)[0]) && end-start > 1) result[end-1] = segments.at(-1)[0];
  }
  return result;
}


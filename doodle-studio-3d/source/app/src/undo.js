// Undo that fits in memory. A snapshot stores the scene split per shot, and a shot that did not
// change since the last snapshot shares the earlier string instead of a new copy, so a key on one
// shot of a 10 MB scene costs that shot only. The history is capped by memory (not only by count):
// the oldest steps go first, and the newest few always stay. Each MCP call folds into one step,
// however many edits it makes (a slow call still folds, for up to BURST_MS between pushes), so a batch of keys from Claude
// is one Ctrl+Z instead of hundreds of full copies.
export const LIMITS = { steps: 200, bytes: 256 * 1024 * 1024, keep: 5, BURST_MS: 10 * 60 * 1000 };

// scene -> { top, shots: [{ uid, json, layers: [json] }] }; prev lends its strings to the parts that
// did not change. A shot's animation layers (a long webcam take is several MB) are kept apart from
// the rest of the shot, so keying the base tracks of one long shot does not copy its takes again.
export function snapshot(scene, prev = null) {
  const { shots, ...top } = scene;
  const old = new Map((prev?.shots || []).map(s => [s.uid, s]));
  return {
    top: JSON.stringify(top),
    shots: (shots || []).map((s, i) => {
      const uid = s.uid || '#' + i, was = old.get(uid), { layers, ...rest } = s;
      const json = JSON.stringify(rest);
      const L = Array.isArray(layers) ? layers.map((l, k) => { const t = JSON.stringify(l); return was?.layers?.[k] === t ? was.layers[k] : t; }) : null;
      return { uid, json: was?.json === json ? was.json : json, layers: L };
    }),
  };
}
export function shotOf(x) {
  const sh = JSON.parse(x.json);
  if (x.layers) sh.layers = x.layers.map(t => JSON.parse(t));
  return sh;
}
export function rebuild(snap) {
  const sc = JSON.parse(snap.top);
  sc.shots = snap.shots.map(shotOf);
  return sc;
}
// two snapshots of one shot hold the same thing
export const sameShot = (a, b) => a === b || (!!a && !!b && a.json === b.json && (a.layers || []).length === (b.layers || []).length && (a.layers || []).every((t, k) => t === b.layers[k]));
// bytes held by a set of snapshots, counting a shared string once
export function bytesOf(snaps) {
  const seen = new Set(); let n = 0;
  for (const s of snaps) {
    if (!s) continue;
    n += s.top.length;
    for (const x of s.shots) for (const t of [x.json, ...(x.layers || [])]) if (!seen.has(t)) { seen.add(t); n += t.length; }
  }
  return n;
}

export function createHistory(getScene, opts = {}) {
  const L = { ...LIMITS, ...opts };
  let undoStack = [], redoStack = [], last = null;   // last: the newest snapshot made, to share strings with
  let group = null;   // { key, until } while pushes fold into the step on top
  const snap = () => (last = snapshot(getScene(), last));
  const trim = () => {
    while (undoStack.length > L.steps) undoStack.shift();
    while (undoStack.length > L.keep && bytesOf([...undoStack, ...redoStack].map(e => e.snap)) > L.bytes) undoStack.shift();
    while (redoStack.length && bytesOf([...undoStack, ...redoStack].map(e => e.snap)) > L.bytes) redoStack.shift();
  };
  const api = {
    get length() { return undoStack.length; },
    // groupKey: pushes with the same key while a group is open join the step already on top
    push(label, groupKey = null) {
      const now = Date.now();
      if (groupKey && group && group.key === groupKey && now <= group.until && undoStack.length) {
        group.until = now + L.BURST_MS;
        const top = undoStack[undoStack.length - 1];
        top.count = (top.count || 1) + 1;
        if (top.base) top.label = `${top.base} ×${top.count}`;
        redoStack = [];
        return false;
      }
      undoStack.push({ snap: snap(), label, at: now, ...(groupKey ? { base: label, count: 1 } : {}) });
      group = groupKey ? { key: groupKey, until: now + L.BURST_MS } : null;
      redoStack = [];
      trim();
      return true;
    },
    pop() { group = null; return undoStack.pop(); },
    endGroup() { group = null; },
    undo() {
      if (!undoStack.length) return null;
      group = null;
      const e = undoStack.pop();
      redoStack.push({ snap: snap(), label: e.label, at: Date.now() });
      return rebuild(e.snap);
    },
    redo() {
      if (!redoStack.length) return null;
      group = null;
      const e = redoStack.pop();
      undoStack.push({ snap: snap(), label: e.label, at: Date.now() });
      return rebuild(e.snap);
    },
    clear() { undoStack = []; redoStack = []; last = null; group = null; },
    list: () => undoStack.map(e => ({ label: e.label, at: e.at })),
    bytes: () => bytesOf([...undoStack, ...redoStack].map(e => e.snap)),
    sizes: () => ({ undo: undoStack.length, redo: redoStack.length }),
  };
  return api;
}

const SNAP_DISTANCE = 18;
const overlaps = (a, b, c, d) => a <= d + SNAP_DISTANCE && c <= b + SNAP_DISTANCE;

export function snapPanelBounds(bounds, peers, width, height) {
  const { x, y, w, h } = bounds;
  const left = [8, width - w - 8], top = [38, height - h - 8];
  for (const p of peers) {
    if (overlaps(y, y + h, p.top, p.bottom)) left.push(p.left - w, p.left, p.right - w, p.right);
    if (overlaps(x, x + w, p.left, p.right)) top.push(p.top - h, p.top, p.bottom - h, p.bottom);
  }
  const nearest = (v, targets, min, max) => {
    const best = targets.filter(t => t >= min && t <= max)
      .reduce((b, t) => Math.abs(t - v) < Math.abs(b - v) ? t : b, Infinity);
    return Math.abs(best - v) <= SNAP_DISTANCE ? best : v;
  };
  return { ...bounds, x: nearest(x, left, 8, width - w - 8), y: nearest(y, top, 38, height - h - 8) };
}

export function snapPanel(panel, bounds) {
  const doc = panel.ownerDocument, win = doc.defaultView;
  const peers = [...doc.querySelectorAll('#dock-canvas,#dock-tools,#dock-timeline,.wc-panel')]
    .filter(other => other !== panel && !other.hidden && other.getClientRects().length)
    .map(other => other.getBoundingClientRect());
  return snapPanelBounds(bounds, peers, win.innerWidth, win.innerHeight);
}

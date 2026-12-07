const clamp01 = value => Math.max(0, Math.min(1, value));

export function proximityPush({ headRatio = 1, handRatio = 1 } = {}) {
  const head = clamp01((headRatio - 1.04) / .92);
  const hand = clamp01((handRatio - 1.16) / 1.5);
  return Math.pow(Math.max(head, hand), 1.45);
}

export function livePerspective(camera, amount) {
  if (!(amount > 0)) return camera;
  const scale = Math.max(1 - .72 * clamp01(amount), Math.min(1, 8 / camera.lens), Math.min(1, .03 / camera.dist));
  return { ...camera, lens: camera.lens * scale, dist: camera.dist * scale };
}

// DualSense touchpad: finger position (gaze aim), taps and clicks. The Gamepad API only reports the touchpad
// click, so this reads the controller's raw HID input reports (WebHID, Sony devices only; the
// permission is granted in host/main.cjs) for the finger position.
//
// Report layout (first touch point): USB report 0x01 at byte 32 of the data, Bluetooth report 0x31
// one byte later. Byte 0: bit 7 set = no finger, bits 0-6 = touch id. Then 12-bit x (0-1919) and
// 12-bit y (0-1079).

const SONY = 0x054c, W = 1920, H = 1080;
const TAP_MOVE = 0.04, TAP_MS = 260;

export function parseTouch(reportId, data) {
  const at = reportId === 0x01 ? 32 : reportId === 0x31 ? 33 : -1;
  if (at < 0 || data.byteLength < at + 8) return null;
  const pt = o => {
    const b0 = data.getUint8(o), b1 = data.getUint8(o + 1), b2 = data.getUint8(o + 2), b3 = data.getUint8(o + 3);
    return b0 & 0x80 ? null : { id: b0 & 0x7f, x: (b1 | ((b2 & 0x0f) << 8)) / W, y: ((b2 >> 4) | (b3 << 4)) / H };
  };
  return [pt(at), pt(at + 4)].filter(Boolean);   // 0, 1 or 2 fingers
}

// Turns finger positions (0..1, y down) and the touchpad click into gestures:
//   move {x, y}    one finger resting and moving (not pressed in)
//   tap            a quick touch without moving
//   click          the touchpad pressed in and let go without moving
export function gestures(emit, now = () => performance.now()) {
  let start = null, pressed = false, two = false;
  const mid = pts => ({ x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length });
  return {
    touch(pts) {
      if (pts.length) {
        const m = mid(pts);
        if (!start) start = { ...m, t: now(), moved: false };
        if (pts.length === 2) two = true;   // two fingers: not an aim
        if (Math.hypot(m.x - start.x, m.y - start.y) > TAP_MOVE) start.moved = true;
        if (pts.length === 1 && !two && !pressed) emit({ type: 'move', x: m.x, y: m.y });
        return;
      }
      if (!start) return;
      if (!two && !start.moved && !start.clicked && now() - start.t <= TAP_MS) emit({ type: 'tap' });
      start = null; two = false;
    },
    // the touchpad click, from the Gamepad API (button 17): works with or without the touch data
    press(on) {
      if (on && !pressed) { pressed = true; if (start) start.clicked = true; }
      else if (!on && pressed) { pressed = false; if (start) start.clicked = true; emit({ type: 'click' }); }
    },
  };
}

// connects to an already-allowed DualSense, or asks once (the app's main process picks it, no chooser)
export async function connectTouch(onTouch) {
  if (!navigator.hid) return null;
  let dev = (await navigator.hid.getDevices()).find(d => d.vendorId === SONY);
  if (!dev) { try { [dev] = await navigator.hid.requestDevice({ filters: [{ vendorId: SONY }] }); } catch { return null; } }
  if (!dev) return null;
  if (!dev.opened) await dev.open();
  const on = e => { const t = parseTouch(e.reportId, e.data); if (t) onTouch(t); };   // t: the fingers down, [] when none
  dev.addEventListener('inputreport', on);
  return { name: dev.productName, close: () => { dev.removeEventListener('inputreport', on); } };
}

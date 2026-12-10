// The user's PC has a PS4 DualShock 4 (054C/09CC, Bluetooth), not a DualSense: the touchpad finger
// must be read from the DS4's own report layout (USB 0x01 at byte 34, Bluetooth 0x11 at byte 36).
import { parseTouch, isDS4 } from '../app/src/pad-touch.js';
let fail = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const rep = (len, at, x, y, down = true) => { const b = new Uint8Array(len); b[at] = down ? 0x05 : 0x85; b[at + 1] = x & 0xff; b[at + 2] = ((x >> 8) & 0x0f) | ((y & 0x0f) << 4); b[at + 3] = y >> 4; b[at + 4] = 0x80; return new DataView(b.buffer); };
ok(isDS4(0x09cc) && isDS4(0x05c4) && !isDS4(0x0ce6), 'DS4 product ids recognised, DualSense not');
let t = parseTouch(0x11, rep(77, 36, 960, 471), true);
ok(t && t.length === 1 && Math.abs(t[0].x - 0.5) < 0.01 && Math.abs(t[0].y - 0.5) < 0.01, 'DS4 Bluetooth 0x11: centre finger reads 0.5, 0.5');
t = parseTouch(0x01, rep(63, 34, 1919, 941), true);
ok(t && t.length === 1 && t[0].x > 0.99 && t[0].y > 0.99 && t[0].y <= 1, 'DS4 USB 0x01: corner finger reads ~1, 1');
t = parseTouch(0x11, rep(77, 36, 100, 100, false), true);
ok(t && t.length === 0, 'DS4: lifted finger gives no points');
t = parseTouch(0x01, rep(63, 32, 960, 540), false);
ok(t && t.length === 1 && Math.abs(t[0].y - 0.5) < 0.01, 'DualSense USB layout unchanged');
ok(parseTouch(0x31, rep(77, 36, 1, 1), true) === null, 'DS4 ignores DualSense report ids');
console.log(fail ? `${fail} failed` : 'all passed'); process.exit(fail ? 1 : 0);

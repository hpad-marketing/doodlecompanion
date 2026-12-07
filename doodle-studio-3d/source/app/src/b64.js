// base64 -> bytes without the per-character callback of Uint8Array.from(atob(s), fn), which walks
// a long voice (tens of MB) one character at a time and left the editor short of memory mid-import
export function b64bytes(s) {
  const bin = atob(s), n = bin.length, out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = bin.charCodeAt(i);
  return out;
}

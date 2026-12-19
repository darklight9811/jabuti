/** Binary frame: [u32 headerLen][JSON header][float32 payload]. One shape for every WebSocket message. */
export const encode = (head: object, payload?: Float32Array | Uint8Array) => {
  const h = new TextEncoder().encode(JSON.stringify(head));
  const p = payload ? new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength) : new Uint8Array(0);
  const out = new Uint8Array(4 + h.length + p.length);
  new DataView(out.buffer).setUint32(0, h.length);
  out.set(h, 4);
  out.set(p, 4 + h.length);
  return out;
};

export const decode = (data: ArrayBuffer | Uint8Array) => {
  const u = data instanceof Uint8Array ? data : new Uint8Array(data),
    n = new DataView(u.buffer, u.byteOffset).getUint32(0);
  return {
    head: JSON.parse(new TextDecoder().decode(u.subarray(4, 4 + n))) as Record<string, any>,
    bytes: new Uint8Array(u.subarray(4 + n)), // copy: aligned and detached from the socket buffer
  };
};

export const f32 = (b: Uint8Array) => new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);

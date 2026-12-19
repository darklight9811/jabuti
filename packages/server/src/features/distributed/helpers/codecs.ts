import { vec } from "../../native/vec.ts";

/** What actually crosses the wire for gradients/deltas: `n` floats described by `codec`, as bytes. */
export interface Payload {
  codec: string;
  n: number;
  bytes: Uint8Array;
}

const BLOCK = 256;
const spec = (s: string) => {
  const [name, arg] = s.split(":");
  return { name: name!, frac: arg ? +arg : 0.05 };
};

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

const encF32 = (x: Float32Array) => new Uint8Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength));
const decF32 = (b: Uint8Array) => new Float32Array(b.slice().buffer);

/** bfloat16: the top 16 bits of each float32, rounded to nearest even. Half the bytes, same range, ~3 significant digits. */
const encBf16 = (x: Float32Array) => {
  const r = vec();
  if (r) return r.bf16Enc(x);
  const u = new Uint32Array(x.buffer, x.byteOffset, x.length),
    out = new Uint16Array(x.length);
  for (let i = 0; i < u.length; i++) out[i] = Number.isNaN(x[i]) ? 0x7fc0 : (u[i]! + 0x7fff + ((u[i]! >>> 16) & 1)) >>> 16;
  return new Uint8Array(out.buffer);
};
const decBf16 = (b: Uint8Array, n: number) => {
  const r = vec();
  if (r) return r.bf16Dec(b, n);
  const h = new Uint16Array(b.slice().buffer),
    u = new Uint32Array(n);
  for (let i = 0; i < n; i++) u[i] = h[i]! << 16;
  return new Float32Array(u.buffer);
};

/** Per-block (256) symmetric int8: [f32 scale][int8 x block]. ~4x smaller. */
const encInt8 = (x: Float32Array) => {
  const r = vec();
  if (r) return r.int8Enc(x);
  const blocks = Math.ceil(x.length / BLOCK),
    out = new Uint8Array(blocks * 4 + x.length),
    d = dv(out),
    q = new Int8Array(out.buffer);
  for (let b = 0, o = 0; b < blocks; b++) {
    const s = b * BLOCK,
      e = Math.min(x.length, s + BLOCK);
    let m = 0;
    for (let i = s; i < e; i++) m = Math.max(m, Math.abs(x[i]!));
    const scale = m / 127 || 1;
    d.setFloat32(o, scale, true);
    for (let i = s; i < e; i++) q[o + 4 + i - s] = Math.max(-127, Math.min(127, Math.round(x[i]! / scale)));
    o += 4 + (e - s);
  }
  return out;
};
const decInt8 = (b: Uint8Array, n: number) => {
  const r = vec();
  if (r) return r.int8Dec(b, n);
  const out = new Float32Array(n),
    d = dv(b),
    q = new Int8Array(b.buffer, b.byteOffset, b.byteLength);
  for (let blk = 0, o = 0; blk * BLOCK < n; blk++) {
    const s = blk * BLOCK,
      e = Math.min(n, s + BLOCK),
      scale = d.getFloat32(o, true);
    for (let i = s; i < e; i++) out[i] = q[o + 4 + i - s]! * scale;
    o += 4 + (e - s);
  }
  return out;
};

/** Keep the largest `frac` of entries by magnitude: [u32 m][u32 idx x m][f32 x m] or (int8) [u32 m][u32 idx x m][f32 scale][int8 x m]. */
const encTopK = (x: Float32Array, frac: number, int8: boolean) => {
  const k = Math.max(1, Math.min(x.length, Math.ceil(frac * x.length))),
    r = vec();
  if (r) return r.topkEnc(x, k, int8);
  const mags = x.map(Math.abs).sort(),
    thr = mags[x.length - k]!;
  const idx: number[] = [];
  for (let i = 0; i < x.length && idx.length < k; i++) if (Math.abs(x[i]!) >= thr && (thr > 0 || x[i] !== 0)) idx.push(i);
  const m = idx.length,
    vbytes = int8 ? 4 + m : 4 * m,
    out = new Uint8Array(4 + 4 * m + vbytes),
    d = dv(out);
  d.setUint32(0, m, true);
  idx.forEach((i, j) => d.setUint32(4 + 4 * j, i, true));
  const base = 4 + 4 * m;
  if (!int8) idx.forEach((i, j) => d.setFloat32(base + 4 * j, x[i]!, true));
  else {
    const scale = Math.max(...idx.map((i) => Math.abs(x[i]!)), 0) / 127 || 1,
      q = new Int8Array(out.buffer);
    d.setFloat32(base, scale, true);
    idx.forEach((i, j) => (q[base + 4 + j] = Math.max(-127, Math.min(127, Math.round(x[i]! / scale)))));
  }
  return out;
};
const decTopK = (b: Uint8Array, n: number, int8: boolean) => {
  const r = vec();
  if (r) return r.topkDec(b, n, int8);
  const out = new Float32Array(n),
    d = dv(b),
    m = d.getUint32(0, true),
    base = 4 + 4 * m,
    q = new Int8Array(b.buffer, b.byteOffset, b.byteLength),
    scale = int8 ? d.getFloat32(base, true) : 1;
  for (let j = 0; j < m; j++) out[d.getUint32(4 + 4 * j, true)] = int8 ? q[base + 4 + j]! * scale : d.getFloat32(base + 4 * j, true);
  return out;
};

/** Codec names: "f32", "bf16", "int8", "topk:0.05" (keep 5%), "topk8:0.05" (keep 5%, int8 values). */
export const encodePayload = (codec: string, x: Float32Array): Payload => {
  const { name, frac } = spec(codec);
  const bytes =
    name === "f32"
      ? encF32(x)
      : name === "int8"
        ? encInt8(x)
        : name === "bf16"
          ? encBf16(x)
          : name === "topk"
            ? encTopK(x, frac, false)
            : name === "topk8"
              ? encTopK(x, frac, true)
              : (() => {
                  throw new Error(`unknown codec ${codec}`);
                })();
  return { codec, n: x.length, bytes };
};

export const decodePayload = ({ codec, n, bytes }: Payload): Float32Array => {
  const { name } = spec(codec);
  return name === "f32"
    ? decF32(bytes)
    : name === "int8"
      ? decInt8(bytes, n)
      : name === "bf16"
        ? decBf16(bytes, n)
        : name === "topk"
          ? decTopK(bytes, n, false)
          : name === "topk8"
            ? decTopK(bytes, n, true)
            : (() => {
                throw new Error(`unknown codec ${codec}`);
              })();
};

/** Lossy codecs drop information; error feedback keeps the dropped part and adds it to the next send, so nothing is lost for good. */
export class Compressor {
  private residual: Float32Array | null = null;
  constructor(readonly codec: string) {}
  compress(x: Float32Array): Payload {
    if (this.codec === "f32") return encodePayload("f32", x);
    const r = (this.residual ??= new Float32Array(x.length)),
      v = new Float32Array(x.length),
      n = vec();
    if (n) {
      v.set(x);
      n.axpy(v, r, 1);
    } else for (let i = 0; i < v.length; i++) v[i] = x[i]! + r[i]!;
    const p = encodePayload(this.codec, v),
      d = decodePayload(p);
    if (n) {
      r.set(v);
      n.axpy(r, d, -1);
    } else for (let i = 0; i < v.length; i++) r[i] = v[i]! - d[i]!;
    return p;
  }
}

import { vec } from "../../native/vec.ts";

export interface RawTensor {
  shape: number[];
  data: Float32Array;
}

const f16 = (h: number) => {
  const s = h & 0x8000 ? -1 : 1,
    e = (h >> 10) & 31,
    m = h & 1023;
  return e === 0 ? s * 2 ** -14 * (m / 1024) : e === 31 ? (m ? NaN : s * Infinity) : s * 2 ** (e - 15) * (1 + m / 1024);
};

/** Parse safetensors bytes. F32/F16/BF16 are all returned as Float32. */
export const parseSafetensors = (buf: Uint8Array): Map<string, RawTensor> => {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength),
    n = Number(dv.getBigUint64(0, true));
  const header = JSON.parse(new TextDecoder().decode(buf.subarray(8, 8 + n))) as Record<string, { dtype: string; shape: number[]; data_offsets: [number, number] }>;
  const base = 8 + n,
    out = new Map<string, RawTensor>();
  for (const [name, t] of Object.entries(header)) {
    if (name === "__metadata__") continue;
    const [a, b] = t.data_offsets,
      bytes = buf.subarray(base + a, base + b),
      size = t.shape.reduce((x, y) => x * y, 1);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      r = vec();
    let data = new Float32Array(size);
    if (t.dtype === "F32")
      data = new Float32Array(bytes.slice().buffer, 0, size); // little-endian host: the bytes already are the floats
    else if (t.dtype === "F16") {
      if (r) data = r.f16Dec(bytes, size);
      else for (let i = 0; i < size; i++) data[i] = f16(view.getUint16(i * 2, true));
    } else if (t.dtype === "BF16") {
      if (r) data = r.bf16Dec(bytes, size);
      else for (let i = 0; i < size; i++) data[i] = new Float32Array(Uint32Array.of(view.getUint16(i * 2, true) << 16).buffer)[0]!;
    } else throw new Error(`unsupported dtype ${t.dtype} for ${name}`);
    out.set(name, { shape: t.shape, data });
  }
  return out;
};

export const readSafetensors = async (path: string) => parseSafetensors(new Uint8Array(await Bun.file(path).arrayBuffer()));

/** F32 only. */
export const writeSafetensors = (tensors: Map<string, RawTensor>) => {
  const header: Record<string, unknown> = {};
  let off = 0;
  for (const [name, t] of tensors) {
    header[name] = { dtype: "F32", shape: t.shape, data_offsets: [off, (off += t.data.byteLength)] };
  }
  let h = JSON.stringify(header);
  h += " ".repeat((8 - (h.length % 8)) % 8);
  const hb = new TextEncoder().encode(h),
    out = new Uint8Array(8 + hb.length + off);
  new DataView(out.buffer).setBigUint64(0, BigInt(hb.length), true);
  out.set(hb, 8);
  let o = 8 + hb.length;
  for (const t of tensors.values()) {
    out.set(new Uint8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength), o);
    o += t.data.byteLength;
  }
  return out;
};

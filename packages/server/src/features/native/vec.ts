import { dlopen } from "bun:ffi";
import { libBuilt, libPath } from "./lib.ts";

/**
 * Flat-vector kernels in Rust (`native/src/vec.rs`) for the distributed, privacy and model-import paths. `vec()` is null when the library is not built, and the callers keep
 * their TypeScript loops as the fallback. The codecs and secure-aggregation masks are bit-exact with those loops, because peers may run either.
 */
const sym = {
  jb_sumsq: { args: ["ptr", "u32"], returns: "f64" },
  jb_scale_in: { args: ["ptr", "f32", "u32"], returns: "void" },
  jb_axpy: { args: ["ptr", "ptr", "f32", "u32"], returns: "void" },
  jb_bf16_enc: { args: ["ptr", "ptr", "u32"], returns: "void" },
  jb_bf16_dec: { args: ["ptr", "ptr", "u32"], returns: "void" },
  jb_f16_dec: { args: ["ptr", "ptr", "u32"], returns: "void" },
  jb_int8_enc: { args: ["ptr", "ptr", "u32"], returns: "void" },
  jb_int8_dec: { args: ["ptr", "ptr", "u32"], returns: "void" },
  jb_topk_enc: { args: ["ptr", "ptr", "u32", "u32", "u32"], returns: "u32" },
  jb_topk_dec: { args: ["ptr", "ptr", "u32", "u32", "u32"], returns: "void" },
  jb_gaussians: { args: ["ptr", "u32"], returns: "void" },
  jb_fixed: { args: ["ptr", "ptr", "f64", "u32"], returns: "void" },
  jb_mask: { args: ["ptr", "u32", "ptr", "ptr", "u32", "u32"], returns: "void" },
  jb_add_u32: { args: ["ptr", "ptr", "u32"], returns: "void" },
  jb_pii: { args: ["ptr", "u32"], returns: "ptr" },
  jb_buf_len: { args: ["ptr"], returns: "u32" },
  jb_buf_take: { args: ["ptr", "ptr"], returns: "void" },
  jb_dedup_new: { args: [], returns: "ptr" },
  jb_dedup_free: { args: ["ptr"], returns: "void" },
  jb_dedup: { args: ["ptr", "ptr", "u32"], returns: "ptr" },
  jb_unfix: { args: ["ptr", "ptr", "f64", "u32"], returns: "void" },
} as const;

let on = true,
  lib: ReturnType<typeof open> | null | undefined;
const freeDedup = new FinalizationRegistry<never>((h) => void lib?.jb_dedup_free(h));
function open() {
  return dlopen(libPath(), sym).symbols;
}
/** Tests flip this to compare the Rust and TypeScript paths in one process. */
export const setNativeVec = (v: boolean) => void (on = v);

export const vec = () => {
  if (!on) return null;
  if (lib === undefined)
    lib = libBuilt()
      ? (() => {
          try {
            return open();
          } catch {
            return null;
          }
        })()
      : null;
  const s = lib;
  if (!s) return null;
  return {
    sumsq: (x: Float32Array) => s.jb_sumsq(x, x.length),
    scale: (x: Float32Array, k: number) => s.jb_scale_in(x, k, x.length),
    axpy: (y: Float32Array, x: Float32Array, k: number) => s.jb_axpy(y, x, k, y.length),
    bf16Enc: (x: Float32Array) => {
      const o = new Uint8Array(2 * x.length);
      s.jb_bf16_enc(o, x, x.length);
      return o;
    },
    bf16Dec: (b: Uint8Array, n: number) => {
      const o = new Float32Array(n);
      s.jb_bf16_dec(o, b, n);
      return o;
    },
    f16Dec: (b: Uint8Array, n: number) => {
      const o = new Float32Array(n);
      s.jb_f16_dec(o, b, n);
      return o;
    },
    int8Enc: (x: Float32Array) => {
      const o = new Uint8Array(Math.ceil(x.length / 256) * 4 + x.length);
      s.jb_int8_enc(o, x, x.length);
      return o;
    },
    int8Dec: (b: Uint8Array, n: number) => {
      const o = new Float32Array(n);
      s.jb_int8_dec(o, b, n);
      return o;
    },
    topkEnc: (x: Float32Array, k: number, int8: boolean) => {
      const o = new Uint8Array(4 + 4 * k + (int8 ? 4 + k : 4 * k));
      return o.subarray(0, s.jb_topk_enc(o, x, x.length, k, +int8));
    },
    topkDec: (b: Uint8Array, n: number, int8: boolean) => {
      const o = new Float32Array(n);
      s.jb_topk_dec(o, b, b.length, n, +int8);
      return o;
    },
    gaussians: (n: number) => {
      const o = new Float32Array(n);
      s.jb_gaussians(o, n);
      return o;
    },
    fixed: (x: Float32Array, scale: number) => {
      const q = new Uint32Array(x.length);
      s.jb_fixed(q, x, scale, x.length);
      return q;
    },
    mask: (q: Uint32Array, secret: Uint8Array, label: string, subtract: boolean) => {
      const l = new TextEncoder().encode(label);
      s.jb_mask(q, q.length, secret, l, l.length, +subtract);
    },
    addU32: (acc: Uint32Array, p: Uint8Array) => s.jb_add_u32(acc, p, acc.length),
    /** PII scan and redact in one pass: how many findings, and the redacted text when there are any. */
    pii: (text: string) => {
      const b = new TextEncoder().encode(text),
        h = s.jb_pii(b, b.length) as never,
        out = new Uint8Array(s.jb_buf_len(h));
      s.jb_buf_take(h, out);
      const n = new DataView(out.buffer).getUint32(0, true);
      return { n, text: n ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(out.subarray(4)) : text };
    },
    /** Paragraph dedup with its own memory of what it has seen: returns the text without repeated paragraphs, or null when nothing is left. */
    dedup: () => {
      const h = s.jb_dedup_new() as never;
      const f = (text: string) => {
        const b = new TextEncoder().encode(text),
          r = s.jb_dedup(h, b, b.length) as never,
          out = new Uint8Array(s.jb_buf_len(r));
        s.jb_buf_take(r, out);
        return out[0] ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(out.subarray(1)) : null;
      };
      freeDedup.register(f, h);
      return f;
    },
    unfix: (acc: Uint32Array, scale: number) => {
      const o = new Float32Array(acc.length);
      s.jb_unfix(o, acc, scale, acc.length);
      return o;
    },
  };
};

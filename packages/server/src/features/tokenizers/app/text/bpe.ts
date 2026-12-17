import { dlopen } from "bun:ffi";
import { libBuilt, libPath } from "../../../native/lib.ts";
import type { Tokenizer } from "../../domain/tokenizer.ts";

// GPT-2 byte-level BPE: every byte maps to a printable unicode char, so any text round-trips.
const b2u = (() => {
  const bs = [...range(33, 126), ...range(161, 172), ...range(174, 255)], cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
  return new Map(bs.map((b, i) => [b, String.fromCodePoint(cs[i]!)]));
})();
const u2b = new Map([...b2u].map(([b, u]) => [u, b]));
function range(a: number, b: number) { return Array.from({ length: b - a + 1 }, (_, i) => a + i); }

export const PRETOKENIZE = /'s|'t|'re|'ve|'m|'ll|'d| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+/gu;

/** The Rust encoder (`native/src/bpe.rs`), when the library is built. Same output as the TypeScript below, which stays as the fallback and the reference. */
let off = false;
/** Tests flip this to compare the Rust and TypeScript paths in one process. */
export const setNativeBpe = (on: boolean) => void (off = !on);
export const rust = (() => {
  let lib: ReturnType<typeof open> | null | undefined;
  function open() {
    return dlopen(libPath(), {
      jb_bpe_new: { args: ["ptr", "u32", "ptr", "u32", "ptr"], returns: "ptr" },
      jb_bpe_free: { args: ["ptr"], returns: "void" },
      jb_bpe_encode: { args: ["ptr", "ptr", "u32", "ptr"], returns: "u32" },
      jb_bpe_train: { args: ["ptr", "u32", "u32"], returns: "ptr" },
      jb_buf_len: { args: ["ptr"], returns: "u32" },
      jb_buf_take: { args: ["ptr", "ptr"], returns: "void" },
    }).symbols;
  }
  return () => (off ? null : lib === undefined ? (lib = process.env.JABUTI_NATIVE_BPE === "0" || !libBuilt() ? null : (() => { try { return open(); } catch { return null; } })()) : lib);
})();
const handles = new FinalizationRegistry<number>((h) => rust()?.jb_bpe_free(h as never));

export class BPE implements Tokenizer<string> {
  readonly modality = "text";
  readonly vocabSize: number;
  private rank = new Map<string, number>();
  private inv: string[] = [];
  private cache = new Map<string, number[]>();
  private h: number | null | undefined; // native encoder: undefined = not built yet, null = unavailable for this vocab

  constructor(readonly id: string, readonly vocab: Record<string, number>, readonly merges: [string, string][]) {
    merges.forEach(([a, b], i) => this.rank.set(`${a} ${b}`, i));
    for (const [t, i] of Object.entries(vocab)) this.inv[i] = t;
    this.vocabSize = this.inv.length;
  }

  private word(w: string): number[] {
    let hit = this.cache.get(w);
    if (hit) return hit;
    let s = [...w];
    while (s.length > 1) {
      let best = Infinity, bi = -1;
      for (let i = 0; i < s.length - 1; i++) {
        const r = this.rank.get(`${s[i]} ${s[i + 1]}`);
        if (r !== undefined && r < best) { best = r; bi = i; }
      }
      if (bi < 0) break;
      const a = s[bi]!, b = s[bi + 1]!, next: string[] = [];
      for (let i = 0; i < s.length; i++) s[i] === a && s[i + 1] === b ? (next.push(a + b), i++) : next.push(s[i]!);
      s = next;
    }
    hit = s.map((t) => this.vocab[t] ?? (() => { throw new Error(`token not in vocab: ${t}`); })());
    this.cache.set(w, hit);
    return hit;
  }

  /** The tokens (as vocab strings) a byte-mapped word splits into under this tokenizer; used to continue training from it. */
  tokensOf(word: string) { return this.word(word).map((i) => this.inv[i]!); }

  private native() {
    if (this.h !== undefined) return this.h;
    const lib = rust();
    this.h = null;
    if (lib) {
      const v = new TextEncoder().encode(Object.entries(this.vocab).map(([t, i]) => `${t} ${i}`).join("\n")), m = new TextEncoder().encode(this.merges.map((p) => p.join(" ")).join("\n"));
      const bytes = Int32Array.from({ length: 256 }, (_, b) => this.vocab[b2u.get(b)!] ?? -1);
      if (!bytes.includes(-1)) {
        const h = lib.jb_bpe_new(v, v.length, m, m.length, bytes) as unknown as number;
        if (h) { this.h = h; handles.register(this, h); }
      }
    }
    return this.h;
  }

  encode(text: string) {
    const h = text ? this.native() : null;
    if (h) {
      const bytes = new TextEncoder().encode(text), out = new Int32Array(bytes.length), n = rust()!.jb_bpe_encode(h as never, bytes, bytes.length, out);
      return out.slice(0, n);
    }
    return this.encodeJs(text);
  }

  /** The reference implementation; also what runs when the native library is not built. */
  encodeJs(text: string) {
    const ids: number[] = [];
    for (const m of text.match(PRETOKENIZE) ?? []) ids.push(...this.word([...new TextEncoder().encode(m)].map((b) => b2u.get(b)!).join("")));
    return Int32Array.from(ids);
  }

  decode(ids: Int32Array) {
    const chars = [...ids].map((i) => this.inv[i] ?? "").join("");
    return new TextDecoder().decode(Uint8Array.from([...chars].map((c) => u2b.get(c) ?? 63)));
  }
}

/** Directory with vocab.json + merges.txt (the GPT-2 / HF layout). */
export const loadBPE = async (id: string, dir: string) => {
  const vocab = (await Bun.file(`${dir}/vocab.json`).json()) as Record<string, number>;
  const merges = (await Bun.file(`${dir}/merges.txt`).text()).split("\n").filter((l) => l && !l.startsWith("#version")).map((l) => l.split(" ") as [string, string]);
  return new BPE(id, vocab, merges);
};

export const saveBPE = async (dir: string, t: BPE) => {
  await Bun.write(`${dir}/vocab.json`, JSON.stringify(t.vocab));
  await Bun.write(`${dir}/merges.txt`, "#version: 0.2\n" + t.merges.map((m) => m.join(" ")).join("\n") + "\n");
};

export { b2u };

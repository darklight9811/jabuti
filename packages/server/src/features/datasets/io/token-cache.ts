import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { Tokenizer } from "../../tokenizers/index.ts";
import { cleaner, openSource } from "./sources.ts";
import { hfRows, type StreamDeps } from "./huggingface.ts";
import type { SourceConfig } from "../domain/source.ts";

/** A source's token ids, read in windows. Backed by memory or by a cache file, so the batcher does not care which. */
export interface Tokens {
  readonly length: number;
  read(start: number, n: number): Int32Array;
}

/** Closes every text document in training data, so the model learns where an answer or a page ends. The chat stops replying at it. */
export const END_OF_DOCUMENT = "<|fim|>";
export const encodeDocument = (tok: Tokenizer<any>, raw: unknown) => tok.encode(tok.modality === "text" ? `${raw}${END_OF_DOCUMENT}` : raw);

export const inMemory = (a: Int32Array): Tokens => ({ length: a.length, read: (s, n) => a.subarray(s, s + n) });

const fromFile = (path: string): Tokens => ({
  length: statSync(path).size / 4,
  read(start, n) {
    // opened per read: no handles to leak, and the OS page cache keeps hot windows in memory
    const out = new Int32Array(n),
      fd = openSync(path, "r");
    try {
      readSync(fd, new Uint8Array(out.buffer), 0, n * 4, start * 4);
    } finally {
      closeSync(fd);
    }
    return out;
  },
});

/** Stops a build after this many tokens: a time bound for multi-GB sources (the file is streamed, so memory stays flat). Override with JABUTI_MAX_TOKENS. */
const MAX_TOKENS = () => +(process.env.JABUTI_MAX_TOKENS ?? 256_000_000);

/** What the tokens depend on besides the config: the files themselves, and the tokenizer's behaviour. */
const fingerprint = (c: SourceConfig, tok: Tokenizer<any>) => {
  const h = new Bun.CryptoHasher("sha256").update(JSON.stringify(c)).update(`|${tok.id}|${tok.vocabSize}|${MAX_TOKENS()}|${END_OF_DOCUMENT}|`);
  if (c.kind === "folder" || c.kind === "parallel")
    for (const f of [...new Bun.Glob("**/*").scanSync({ cwd: c.path, onlyFiles: true })].sort()) {
      const s = statSync(join(c.path, f));
      h.update(`${f}:${s.size}:${s.mtimeMs}\n`);
    }
  if (tok.modality === "text") h.update(tok.encode("jabuti: pão, ação, 日本語, fn() {}").join(","));
  return h.digest("hex").slice(0, 24);
};

/**
 * A Hugging Face split as tokens without a copy on disk: one window of `want` tokens in memory. Once about that many have been sampled,
 * the next window is fetched in the background and swapped in, so training never waits for the network after the first one.
 */
export const streamTokens = async (c: Extract<SourceConfig, { kind: "huggingface" }>, tok: Tokenizer<any>, seed: number, o: StreamDeps & { want?: number } = {}): Promise<Tokens> => {
  const want = o.want ?? +(process.env.JABUTI_STREAM_TOKENS ?? 2_000_000);
  let rows = hfRows(c, seed, o),
    whole = false;
  const window = async () => {
    const clean = cleaner(c),
      parts: Int32Array[] = [];
    let n = 0;
    while (n < want) {
      const r = await rows.next();
      if (r.done) {
        whole = !parts.length ? whole : true;
        rows = hfRows(c, seed, o);
        break;
      }
      for (const raw of r.value) {
        const s = clean({ id: c.id, modality: "text", raw });
        if (s) {
          const ids = encodeDocument(tok, s.raw);
          parts.push(ids);
          n += ids.length;
        }
      }
    }
    const out = new Int32Array(n);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  };
  let buf = await window(),
    used = 0,
    loading = false;
  const first = whole; // the split is smaller than a window: it is all here, nothing more to fetch
  return {
    get length() {
      return buf.length;
    },
    read(start, n) {
      const out = buf.subarray(start, start + n);
      if (!first && !loading && (used += n) >= buf.length) {
        loading = true;
        window()
          .then(
            (next) => {
              if (next.length >= n) buf = next;
            },
            (e) => {
              rows = hfRows(c, seed, o);
              console.error(`stream of ${c.dataset}: ${e.message ?? e}; training goes on with the data it has`);
            },
          )
          .finally(() => {
            used = 0;
            loading = false;
          });
      }
      return out;
    },
  };
};

/** Tokenize a source once into `dir`, then reuse the file: every later start, and every worker on this machine, skips the encoding. Written as it streams, so a huge source never has to fit in memory. */
export const cachedTokens = async (c: SourceConfig, tok: Tokenizer<any>, dir: string): Promise<Tokens> => {
  const path = join(dir, `${fingerprint(c, tok)}.tok`);
  if (existsSync(path)) return fromFile(path);
  mkdirSync(dir, { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`,
    fd = openSync(tmp, "w"),
    max = MAX_TOKENS();
  let n = 0;
  try {
    for await (const s of openSource(c).samples()) {
      const ids = encodeDocument(tok, s.raw);
      writeSync(fd, new Uint8Array(ids.buffer, ids.byteOffset, ids.byteLength));
      if ((n += ids.length) >= max) break;
    }
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path); // atomic: a reader never sees half a file, and concurrent builders just replace each other with the same bytes
  return fromFile(path);
};

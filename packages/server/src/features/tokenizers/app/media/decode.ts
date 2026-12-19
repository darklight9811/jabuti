import { inflateSync } from "node:zlib";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Decoded media the tokenizers work on. Each tokenizer also accepts the file's bytes and decodes them with these helpers. */
export interface Image {
  w: number;
  h: number;
  rgb: Uint8Array;
} // 3 bytes per pixel
export interface Audio {
  rate: number;
  pcm: Float32Array;
} // mono, -1..1
export interface Video {
  frames: Image[];
}

/** PNG, WAV and the formats below need no tools; everything else (JPEG, WebP, MP3, MP4…) goes through ffmpeg, which must be on PATH. */
const ffmpeg = (file: Uint8Array, args: string[]): Uint8Array => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-media-")),
    path = join(dir, "in");
  try {
    writeFileSync(path, file);
    const p = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", path, ...args, "-f", args.includes("-vf") ? "rawvideo" : "f32le", "pipe:1"], { stdout: "pipe", stderr: "pipe" });
    if (!p.success) throw new Error(`ffmpeg could not decode this file (is ffmpeg installed and on PATH?): ${p.stderr.toString().trim().slice(0, 200)}`);
    return new Uint8Array(p.stdout);
  } catch (e) {
    if ((e as { code?: string }).code === "ENOENT" || /not found/i.test(String(e))) throw new Error("decoding this format needs ffmpeg on PATH");
    throw e;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Average-pool to w×h (squashes the aspect ratio; upscaling repeats pixels). */
export const resize = (im: Image, w: number, h: number): Image => {
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * im.w) / w),
        x1 = Math.max(x0 + 1, Math.floor(((x + 1) * im.w) / w)),
        y0 = Math.floor((y * im.h) / h),
        y1 = Math.max(y0 + 1, Math.floor(((y + 1) * im.h) / h));
      const sum = [0, 0, 0];
      for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) for (let c = 0; c < 3; c++) sum[c]! += im.rgb[(j * im.w + i) * 3 + c]!;
      const n = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 3; c++) out[(y * w + x) * 3 + c] = Math.round(sum[c]! / n);
    }
  return { w, h, rgb: out };
};

const png = (b: Uint8Array): Image | null => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 33 || v.getUint32(0) !== 0x89504e47) return null;
  const w = v.getUint32(16),
    h = v.getUint32(20),
    depth = b[24]!,
    type = b[25]!,
    interlace = b[28]!;
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (depth !== 8 || interlace || !ch) return null; // rarer PNGs: ffmpeg
  const idat: Uint8Array[] = [];
  let plte: Uint8Array = new Uint8Array(0);
  for (let o = 8; o + 8 <= b.length;) {
    const n = v.getUint32(o),
      kind = String.fromCharCode(...b.subarray(o + 4, o + 8)),
      data = b.subarray(o + 8, o + 8 + n);
    if (kind === "IDAT") idat.push(data);
    else if (kind === "PLTE") plte = data;
    o += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat)),
    stride = w * ch,
    px = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    // undo the per-row filters
    const f = raw[y * (stride + 1)]!,
      row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? px[y * stride + i - ch]! : 0,
        up = y ? px[(y - 1) * stride + i]! : 0,
        c = y && i >= ch ? px[(y - 1) * stride + i - ch]! : 0;
      const p = a + up - c,
        pa = Math.abs(p - a),
        pb = Math.abs(p - up),
        pc = Math.abs(p - c);
      px[y * stride + i] = (row[i]! + (f === 0 ? 0 : f === 1 ? a : f === 2 ? up : f === 3 ? (a + up) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? up : c)) & 255;
    }
  }
  const rgb = new Uint8Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const s = i * ch,
      rgbOf = type === 3 ? [plte[px[s]! * 3]!, plte[px[s]! * 3 + 1]!, plte[px[s]! * 3 + 2]!] : ch < 3 ? [px[s]!, px[s]!, px[s]!] : [px[s]!, px[s + 1]!, px[s + 2]!];
    rgb.set(rgbOf, i * 3); // alpha is dropped
  }
  return { w, h, rgb };
};

/** Decode an image file to size×size RGB. */
export const decodeImage = (file: Uint8Array, size: number): Image => {
  const im = png(file);
  if (im) return resize(im, size, size);
  return { w: size, h: size, rgb: ffmpeg(file, ["-vf", `scale=${size}:${size}:flags=area`, "-frames:v", "1", "-pix_fmt", "rgb24"]) };
};

const wav = (b: Uint8Array): Audio | null => {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 44 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645) return null;
  let fmt = 0,
    ch = 1,
    rate = 0,
    bits = 0;
  for (let o = 12; o + 8 <= b.length;) {
    const id = v.getUint32(o),
      n = v.getUint32(o + 4, true);
    if (id === 0x666d7420) {
      fmt = v.getUint16(o + 8, true);
      ch = v.getUint16(o + 10, true);
      rate = v.getUint32(o + 12, true);
      bits = v.getUint16(o + 22, true);
    }
    if (id === 0x64617461) {
      // "data"
      const bytes = bits / 8,
        count = Math.floor(Math.min(n, b.length - o - 8) / (bytes * ch));
      if (!(fmt === 1 && bits === 16) && !(fmt === 3 && bits === 32)) return null; // other sample formats: ffmpeg
      const pcm = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        let s = 0;
        for (let c = 0; c < ch; c++) {
          const at = o + 8 + (i * ch + c) * bytes;
          s += bits === 16 ? v.getInt16(at, true) / 32768 : v.getFloat32(at, true);
        }
        pcm[i] = s / ch;
      }
      return { rate, pcm };
    }
    o += 8 + n + (n & 1);
  }
  return null;
};

/** Decode an audio file to mono PCM at `rate`. */
export const decodeAudio = (file: Uint8Array, rate: number): Audio => {
  const a = wav(file);
  if (a) return { rate, pcm: resampleMono(a.pcm, a.rate, rate) };
  const out = ffmpeg(file, ["-ac", "1", "-ar", String(rate)]);
  return { rate, pcm: new Float32Array(out.buffer, out.byteOffset, Math.floor(out.byteLength / 4)) };
};

/** Box-average down, hold up. */
export const resampleMono = (pcm: Float32Array, from: number, to: number): Float32Array => {
  if (from === to) return pcm;
  const r = from / to,
    out = new Float32Array(Math.floor(pcm.length / r));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * r),
      b = Math.max(a + 1, Math.min(pcm.length, Math.floor((i + 1) * r)));
    let s = 0;
    for (let j = a; j < b; j++) s += pcm[j]!;
    out[i] = s / (b - a);
  }
  return out;
};

/** Decode a video file to at most `max` frames of size×size RGB, `fps` per second. No sound track. */
export const decodeVideo = (file: Uint8Array, size: number, fps: number, max: number): Video => {
  const out = ffmpeg(file, ["-vf", `fps=${fps},scale=${size}:${size}:flags=area`, "-frames:v", String(max), "-pix_fmt", "rgb24"]),
    n = size * size * 3;
  return { frames: Array.from({ length: Math.floor(out.length / n) }, (_, i) => ({ w: size, h: size, rgb: out.slice(i * n, (i + 1) * n) })) };
};

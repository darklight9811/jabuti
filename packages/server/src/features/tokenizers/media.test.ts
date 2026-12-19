import { expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { audioMuLaw, get, imagePatch, list, videoFrames, type Image } from "./index.ts";

const solid = (w: number, h: number, c: number[]): Image => ({ w, h, rgb: Uint8Array.from({ length: w * h * 3 }, (_, i) => c[i % 3]!) });
/** A minimal valid PNG (filter 0 on every row), so the file path is tested without any tool. */
const png = (im: Image) => {
  const crc = (b: Uint8Array) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (k: string, d: Uint8Array) => {
    const o = new Uint8Array(12 + d.length),
      v = new DataView(o.buffer);
    v.setUint32(0, d.length);
    o.set(new TextEncoder().encode(k), 4);
    o.set(d, 8);
    v.setUint32(8 + d.length, crc(o.subarray(4, 8 + d.length)));
    return o;
  };
  const ihdr = new Uint8Array(13),
    v = new DataView(ihdr.buffer);
  v.setUint32(0, im.w);
  v.setUint32(4, im.h);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = new Uint8Array(im.h * (im.w * 3 + 1));
  for (let y = 0; y < im.h; y++) raw.set(im.rgb.subarray(y * im.w * 3, (y + 1) * im.w * 3), y * (im.w * 3 + 1) + 1);
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk("IHDR", ihdr), ...chunk("IDAT", deflateSync(raw)), ...chunk("IEND", new Uint8Array(0))]);
};
const wav = (pcm: number[], rate: number) => {
  const b = new Uint8Array(44 + pcm.length * 2),
    v = new DataView(b.buffer),
    s = (o: number, t: string) => [...t].forEach((c, i) => (b[o + i] = c.charCodeAt(0)));
  s(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  s(8, "WAVE");
  s(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  s(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  pcm.forEach((x, i) => v.setInt16(44 + i * 2, Math.round(x * 32767), true));
  return b;
};

test("image/patch: one token per patch, colours survive a PNG file and the round trip", () => {
  const t = imagePatch(),
    red = solid(100, 50, [250, 10, 10]);
  const ids = t.encode(png(red));
  expect(ids.length).toBe(64);
  expect(new Set(ids).size).toBe(1);
  expect(ids[0]).toBeLessThan(t.vocabSize);
  const back = t.decode(ids) as Image;
  expect(Math.max(...[...back.rgb.slice(0, 3)].map((v, i) => Math.abs(v - [250, 10, 10][i]!)))).toBeLessThan(256 / 8);
  // two halves -> two different tokens
  const half = solid(64, 64, [0, 0, 0]);
  half.rgb.fill(255, 0, 64 * 32 * 3);
  const h = t.encode(half);
  expect(h[0]).not.toBe(h[63]);
});

test("audio/mulaw: wav in, tokens out, close to the original after decoding", () => {
  const t = audioMuLaw(),
    pcm = Array.from({ length: 800 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 8000));
  const ids = t.encode(wav(pcm, 8000));
  expect(ids.length).toBe(800);
  expect(Math.max(...ids)).toBeLessThan(256);
  const back = (t.decode(ids) as { pcm: Float32Array }).pcm;
  expect(Math.max(...pcm.map((x, i) => Math.abs(x - back[i]!)))).toBeLessThan(0.03);
  expect(t.encode(wav(pcm, 8000)).length).toBe(t.encode({ rate: 8000, pcm: Float32Array.from(pcm) }).length);
  expect(audioMuLaw({ id: "x", rate: 4000 }).encode(wav(pcm, 8000)).length).toBe(400); // resampled
});

test("video/frames: separator + patch tokens per frame, capped at maxFrames", () => {
  const t = videoFrames({ maxFrames: 3 }),
    frames = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [9, 9, 9],
    ].map((c) => solid(64, 64, c));
  const ids = t.encode({ frames });
  expect(ids.length).toBe(3 * 65);
  expect(ids[0]).toBe(512);
  expect(ids[65]).toBe(512);
  expect(t.vocabSize).toBe(513);
  expect((t.decode(ids) as { frames: Image[] }).frames.length).toBe(3);
});

test("built-ins are registered per modality", () => {
  expect(list("image").map((x) => x.id)).toContain("image/patch");
  expect(list("video").map((x) => x.id)).toContain("video/frames");
  expect(get("audio/mulaw").vocabSize).toBe(256);
});

const hasFfmpeg = (() => {
  try {
    return Bun.spawnSync(["ffmpeg", "-version"], { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  } catch {
    return false;
  }
})(); // Bun throws when the executable is missing
test.skipIf(!hasFfmpeg)("video/frames reads a real mp4 through ffmpeg", () => {
  const f = `${process.env.TMPDIR ?? process.env.TEMP ?? "/tmp"}/jabuti-test.mp4`;
  Bun.spawnSync(["ffmpeg", "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc=size=128x96:rate=10:duration=2", "-pix_fmt", "yuv420p", f]);
  const ids = videoFrames({ fps: 2 }).encode(new Uint8Array(require("node:fs").readFileSync(f)));
  expect(ids.length).toBe(4 * 65); // 2 s at 2 fps
  require("node:fs").rmSync(f);
});

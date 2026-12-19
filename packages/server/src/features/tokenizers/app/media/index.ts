import type { Tokenizer } from "../../domain/tokenizer.ts";
import { decodeAudio, decodeImage, decodeVideo, resampleMono, resize, type Audio, type Image, type Video } from "./decode.ts";

export * from "./decode.ts";

/** Image → grid of patches. Each patch is its average colour snapped to a `levels`³ colour grid: one token per patch, vocab levels³. Decoding paints flat patches. */
export const imagePatch = ({ id = "image/patch", size = 64, patch = 8, levels = 8 } = {}): Tokenizer<Uint8Array | Image> => {
  if (size % patch) throw new Error("size must be a multiple of patch");
  const g = size / patch,
    q = (v: number) => Math.min(levels - 1, Math.floor((v * levels) / 256));
  return {
    id,
    modality: "image",
    vocabSize: levels ** 3,
    encode(raw) {
      const im = raw instanceof Uint8Array ? decodeImage(raw, size) : raw.w === size && raw.h === size ? raw : resize(raw, size, size),
        out = new Int32Array(g * g);
      for (let py = 0; py < g; py++)
        for (let px = 0; px < g; px++) {
          const m = [0, 0, 0];
          for (let y = 0; y < patch; y++) for (let x = 0; x < patch; x++) for (let c = 0; c < 3; c++) m[c]! += im.rgb[((py * patch + y) * size + px * patch + x) * 3 + c]!;
          out[py * g + px] = (q(m[0]! / patch ** 2) * levels + q(m[1]! / patch ** 2)) * levels + q(m[2]! / patch ** 2);
        }
      return out;
    },
    decode(ids) {
      const rgb = new Uint8Array(size * size * 3);
      for (let t = 0; t < Math.min(ids.length, g * g); t++) {
        const code = ids[t]!,
          c = [Math.floor(code / levels ** 2) % levels, Math.floor(code / levels) % levels, code % levels].map((v) => Math.round(((v + 0.5) * 256) / levels));
        for (let y = 0; y < patch; y++) for (let x = 0; x < patch; x++) rgb.set(c, ((Math.floor(t / g) * patch + y) * size + (t % g) * patch + x) * 3);
      }
      return { w: size, h: size, rgb };
    },
  };
};

/** Audio → one token per sample: mono, resampled to `rate`, μ-law companded to 8 bits (vocab 256). Tokens per second of audio = rate. */
export const audioMuLaw = ({ id = "audio/mulaw", rate = 8000 } = {}): Tokenizer<Uint8Array | Audio> => {
  const mu = 255;
  return {
    id,
    modality: "audio",
    vocabSize: 256,
    encode(raw) {
      const pcm = raw instanceof Uint8Array ? decodeAudio(raw, rate).pcm : resampleMono(raw.pcm, raw.rate, rate),
        out = new Int32Array(pcm.length);
      for (let i = 0; i < out.length; i++) {
        const x = Math.max(-1, Math.min(1, pcm[i]!));
        out[i] = Math.round(((Math.sign(x) * Math.log1p(mu * Math.abs(x))) / Math.log1p(mu) + 1) * 127.5);
      }
      return out;
    },
    decode(ids) {
      const pcm = new Float32Array(ids.length);
      for (let i = 0; i < ids.length; i++) {
        const y = ids[i]! / 127.5 - 1;
        pcm[i] = (Math.sign(y) * ((1 + mu) ** Math.abs(y) - 1)) / mu;
      }
      return { rate, pcm };
    },
  };
};

/** Video → frames at `fps` (at most `maxFrames`), each [separator, ...image tokens]. Silent: the sound track belongs to an audio source. */
export const videoFrames = ({ id = "video/frames", fps = 2, maxFrames = 128, size = 64, patch = 8, levels = 8 } = {}): Tokenizer<Uint8Array | Video> => {
  const img = imagePatch({ id: `${id}:frame`, size, patch, levels }),
    SEP = img.vocabSize,
    per = (size / patch) ** 2;
  return {
    id,
    modality: "video",
    vocabSize: SEP + 1,
    encode(raw) {
      const v = raw instanceof Uint8Array ? decodeVideo(raw, size, fps, maxFrames) : { frames: raw.frames.slice(0, maxFrames) },
        out = new Int32Array(v.frames.length * (per + 1));
      v.frames.forEach((f, i) => {
        out[i * (per + 1)] = SEP;
        out.set(img.encode(f), i * (per + 1) + 1);
      });
      return out;
    },
    decode(ids) {
      const frames: Image[] = [];
      for (let i = 0; i + per < ids.length && ids[i] === SEP; i += per + 1) frames.push(img.decode(ids.slice(i + 1, i + 1 + per)) as Image);
      return { frames };
    },
  };
};

import type { Att } from "../domain/types";

const b64 = (b: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => fail(r.error);
    r.readAsDataURL(b);
  });
const SECONDS = 30; // longer clips are cut: the model only sees its context window anyway

/** Any image the browser can show -> 128×128 PNG (the server's tokenizer reads PNG without extra tools). */
const png = async (f: File) => {
  const bmp = await createImageBitmap(f),
    c = document.createElement("canvas");
  c.width = c.height = 128;
  c.getContext("2d")!.drawImage(bmp, 0, 0, 128, 128);
  return b64(await new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("could not convert the image"))), "image/png")));
};

/** Any audio the browser can play -> mono 8 kHz 16-bit WAV, at most 30 s. */
const wav = async (f: File) => {
  const ctx = new AudioContext(),
    src = await ctx.decodeAudioData(await f.arrayBuffer());
  await ctx.close();
  const secs = Math.min(SECONDS, src.duration),
    off = new OfflineAudioContext(1, Math.max(1, Math.ceil(secs * 8000)), 8000),
    node = off.createBufferSource();
  node.buffer = src;
  node.connect(off.destination);
  node.start();
  const pcm = (await off.startRendering()).getChannelData(0),
    out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o: number, t: string) => [...t].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  out.setUint32(4, 36 + pcm.length * 2, true);
  str(8, "WAVEfmt ");
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, 8000, true);
  out.setUint32(28, 16000, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  str(36, "data");
  out.setUint32(40, pcm.length * 2, true);
  pcm.forEach((x, i) => out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return b64(new Blob([out]));
};

export const attach = async (f: File): Promise<Att> => {
  const kind = f.type.startsWith("image/") ? "image" : f.type.startsWith("audio/") ? "audio" : null;
  if (!kind) throw new Error(`${f.name}: only images and audio can be attached`);
  return { kind, name: f.name || kind, blob: f, data: await (kind === "image" ? png(f) : wav(f)) };
};

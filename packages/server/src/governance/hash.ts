export const sha256 = (x: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(x).digest("hex");

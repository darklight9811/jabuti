const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));

/** Ed25519 identity. Stored as hex (pkcs8 private, raw public). */
export interface Identity { publicKey: string; privateKey: string }

export const newIdentity = async (): Promise<Identity> => {
  const k = (await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"])) as CryptoKeyPair;
  return { publicKey: hex(await crypto.subtle.exportKey("raw", k.publicKey)), privateKey: hex(await crypto.subtle.exportKey("pkcs8", k.privateKey)) };
};

export const sign = async (id: Identity, msg: string) =>
  hex(await crypto.subtle.sign("Ed25519", await crypto.subtle.importKey("pkcs8", unhex(id.privateKey), "Ed25519", false, ["sign"]), new TextEncoder().encode(msg)));

export const verify = async (publicKey: string, msg: string, sig: string) =>
  crypto.subtle.verify("Ed25519", await crypto.subtle.importKey("raw", unhex(publicKey), "Ed25519", false, ["verify"]), unhex(sig), new TextEncoder().encode(msg));

/** Load the identity file or create it. */
export const loadIdentity = async (path: string) => {
  const f = Bun.file(path);
  if (await f.exists()) return (await f.json()) as Identity;
  const id = await newIdentity();
  await Bun.write(path, JSON.stringify(id));
  return id;
};

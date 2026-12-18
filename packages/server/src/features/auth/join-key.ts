/**
 * The worker protocol (/share, /join, /job, /weights, /push, /ws, /chunks, /refs) is between machines, so it takes a shared join key instead of a person's session.
 * `JABUTI_JOIN_KEY` is the key this process sends, and the one a server expects when set.
 */
export const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
export const joinHeaders = (key = process.env.JABUTI_JOIN_KEY): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {});
export const workerPath = (path: string) => /^\/(join|share|job|weights|push|ws)$|^\/(chunks|refs)\//.test(path);
/** Does `req` carry `key`? A server with no key is open (in-process use and tests). */
export const hasKey = (req: Request, key: string | undefined) => {
  if (!key) return true;
  const digest = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest();
  return crypto.timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${key}`));
};

import type { Db } from "../db/index.ts";
import { networkInterfaces } from "node:os";
import { newKey } from "./join-key.ts";

export * from "./join-key.ts";

/** This machine's first address on its network, for the link an owner shares: "localhost" means nothing to anyone else.
 *  ponytail: with several networks (VPN, virtual adapters) it may pick the wrong one; let the owner choose if that bites. */
export const lanAddress = () =>
  Object.values(networkInterfaces())
    .flat()
    .find((i) => i?.family === "IPv4" && !i.internal)?.address;

/**
 * Accounts and sessions. The first account registered is the owner; after that only the owner adds (or removes) accounts.
 * Members can do everything else. Sessions are bearer tokens, stored hashed, valid for 30 days. A signed-in person can also make a token for scripts
 * (JABUTI_TOKEN), valid for a year and revocable.
 * Wrong passwords are limited to 5 per name and 20 per address every 15 minutes.
 * ponytail: the count is in memory and per address; behind a reverse proxy every client shares one, and many addresses guessing one name are not stopped.
 */
type User = { name: string; hash: string; role: "owner" | "member" };
type Session = { name: string; expires: number; /** made for scripts, not by signing in */ script?: boolean };
const TTL = 30 * 24 * 3600_000,
  WINDOW = 15 * 60_000;
const sha = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
const tokenOf = (req: Request) => req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
const reply = (x: unknown, status = 200) => Response.json(x, { status });
const fail = (error: string, status: number) => reply({ error }, status);

export const makeAuth = (kv: () => Db) => {
  const tries = new Map<string, { n: number; until: number }>();
  /** Count an attempt against `key`; answers the seconds to wait once there are more than `max`. */
  const hit = (key: string, max: number) => {
    const now = Date.now();
    if (tries.size > 10_000) for (const [k, t] of tries) if (t.until <= now) tries.delete(k);
    let t = tries.get(key);
    if (!t || t.until <= now) tries.set(key, (t = { n: 0, until: now + WINDOW }));
    return ++t.n > max ? Math.ceil((t.until - now) / 1000) : 0;
  };
  /** Check a password, counting the attempt before the slow verify so parallel guesses cannot slip past the limit. */
  const check = async (u: User | undefined, name: string, password: string, ip: string): Promise<"ok" | "wrong" | Response> => {
    const wait = hit(`${ip}|${name}`, 5) || hit(ip, 20);
    if (wait) return Response.json({ error: `too many attempts: try again in ${Math.ceil(wait / 60)} minute(s)` }, { status: 429, headers: { "retry-after": String(wait) } });
    if (!u || !(await Bun.password.verify(password, u.hash))) return "wrong";
    tries.delete(`${ip}|${name}`);
    tries.get(ip)!.n--; // only failures count against the address
    return "ok";
  };
  /** The key other machines need to join runs here: JABUTI_JOIN_KEY, or one made on first use. */
  const joinKey = () => {
    if (process.env.JABUTI_JOIN_KEY) return process.env.JABUTI_JOIN_KEY;
    let key = kv().get("auth.joinKey");
    if (!key) kv().set("auth.joinKey", (key = newKey()));
    return key;
  };
  /** Did the owner agree to send finished runs, anonymously, to the leaderboard? Off unless they said so. */
  const sharesStats = () => kv().get("auth.shareStats") === "1";
  const users = (): User[] => JSON.parse(kv().get("auth.users") ?? "[]");
  const sessions = (): Record<string, Session> =>
    Object.fromEntries(Object.entries(JSON.parse(kv().get("auth.sessions") ?? "{}") as Record<string, Session>).filter(([, s]) => s.expires > Date.now()));
  const saveSessions = (s: Record<string, Session>) => kv().set("auth.sessions", JSON.stringify(s));
  const publicUser = ({ name, role }: User) => ({ name, role });
  /** Who sent this request, if it carries a live session. */
  const userOf = (req: Request) => {
    const t = tokenOf(req),
      s = t ? sessions()[sha(t)] : undefined;
    return s ? users().find((u) => u.name === s.name) : undefined;
  };
  const open = (u: User) => {
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    saveSessions({ ...sessions(), [sha(token)]: { name: u.name, expires: Date.now() + TTL } });
    return reply({ token, user: publicUser(u) });
  };

  /** The /api/auth/* routes; `undefined` means "not mine". */
  const routes = async (key: string, req: Request, ip = "local"): Promise<Response | undefined> => {
    if (!key.includes(" /api/auth/")) return;
    // these are read before anyone is signed in, and the server accepts gigabyte bodies for weight pushes
    if (key.startsWith("POST") && !(Number(req.headers.get("content-length") ?? NaN) <= 4096)) return fail("request too large", 413);
    // JSON only: a browser must preflight it, so a page on another origin cannot register or log in behind the user's back
    if (key.startsWith("POST") && !req.headers.get("content-type")?.startsWith("application/json")) return fail("send application/json", 415);
    const body = key.startsWith("POST") ? (((await req.json().catch(() => null)) ?? {}) as { name?: unknown; password?: unknown; current?: unknown; shareStats?: unknown; revoke?: unknown }) : {};
    const name = String(body.name ?? "")
        .trim()
        .toLowerCase(),
      password = String(body.password ?? "");
    const me = userOf(req),
      owner = me?.role === "owner";
    switch (key) {
      case "GET /api/auth/status":
        return reply({ registered: users().length > 0, user: me ? publicUser(me) : null });
      case "POST /api/auth/register": {
        if (users().length && !owner) return fail("only the owner can add accounts", 403);
        if (!name || name.length > 64) return fail("name: 1 to 64 characters", 400);
        if (password.length < 8) return fail("password: at least 8 characters", 400);
        const hash = await Bun.password.hash(password);
        // checked again with no await before the write: two first registrations at once must not both succeed
        const all = users(),
          first = all.length === 0;
        if (!first && !owner) return fail("only the owner can add accounts", 403);
        if (all.some((u) => u.name === name)) return fail("that name is taken", 400);
        const u: User = { name, hash, role: first ? "owner" : "member" };
        kv().set("auth.users", JSON.stringify([...all, u]));
        if (first && body.shareStats === true) kv().set("auth.shareStats", "1");
        return first ? open(u) : reply({ user: publicUser(u) }); // an added account signs in by itself
      }
      case "POST /api/auth/login": {
        const u = users().find((x) => x.name === name),
          ok = await check(u, name, password, ip);
        return ok === "ok" ? open(u!) : ok === "wrong" ? fail("wrong name or password", 401) : ok;
      }
      case "POST /api/auth/password": {
        if (!me) return fail("sign in first", 401);
        if (password.length < 8) return fail("password: at least 8 characters", 400);
        const ok = await check(me, me.name, String(body.current ?? ""), ip);
        if (ok !== "ok") return ok === "wrong" ? fail("the current password is wrong", 400) : ok;
        const hash = await Bun.password.hash(password);
        kv().set("auth.users", JSON.stringify(users().map((u) => (u.name === me.name ? { ...u, hash } : u))));
        const mine = sha(tokenOf(req)); // every other session of this account ends
        saveSessions(Object.fromEntries(Object.entries(sessions()).filter(([t, s]) => s.name !== me.name || t === mine)));
        return reply({ ok: true });
      }
      case "POST /api/auth/token": {
        if (!me) return fail("sign in first", 401);
        // a leaked script token must not be able to make itself new ones
        if (sessions()[sha(tokenOf(req))]?.script) return fail("sign in to manage script tokens", 403);
        const others = Object.fromEntries(Object.entries(sessions()).filter(([, s]) => !s.script || s.name !== me.name));
        if (body.revoke === true) {
          saveSessions(others);
          return reply({ ok: true });
        }
        const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
        saveSessions({ ...sessions(), [sha(token)]: { name: me.name, expires: Date.now() + 365 * 24 * 3600_000, script: true } });
        return reply({ token });
      }
      case "GET /api/auth/share-stats":
        return owner ? reply({ share: sharesStats() }) : fail("owner only", 403);
      case "POST /api/auth/share-stats": {
        if (!owner) return fail("owner only", 403);
        kv().set("auth.shareStats", body.shareStats === true ? "1" : ""); // "" deletes the row
        return reply({ share: sharesStats() });
      }
      case "GET /api/auth/join-key":
        return owner ? reply({ key: joinKey(), fixed: !!process.env.JABUTI_JOIN_KEY, address: lanAddress() }) : fail("owner only", 403);
      case "POST /api/auth/join-key": {
        if (!owner) return fail("owner only", 403);
        if (process.env.JABUTI_JOIN_KEY) return fail("the key is set by JABUTI_JOIN_KEY", 400);
        kv().set("auth.joinKey", newKey());
        return reply({ key: joinKey(), fixed: false });
      }
      case "POST /api/auth/logout": {
        const s = sessions();
        delete s[sha(tokenOf(req))];
        saveSessions(s);
        return reply({ ok: true });
      }
      case "GET /api/auth/users":
        return owner ? reply(users().map(publicUser)) : fail("owner only", 403);
      case "POST /api/auth/remove": {
        if (!owner) return fail("owner only", 403);
        if (name === me.name) return fail("the owner cannot be removed", 400);
        kv().set("auth.users", JSON.stringify(users().filter((u) => u.name !== name)));
        saveSessions(Object.fromEntries(Object.entries(sessions()).filter(([, s]) => s.name !== name))); // signed out everywhere
        return reply({ ok: true });
      }
    }
    return fail("not found", 404);
  };
  return { userOf, routes, joinKey, sharesStats };
};

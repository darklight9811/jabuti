import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../../server.ts";

test("auth: the first account owns the server, only the owner adds or removes accounts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-auth-")),
    s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = async (method: string, path: string, body?: unknown, token?: string, type = "application/json") => {
    const r = await fetch(`http://localhost:${s.server.port}/api/${path}`, {
      method,
      body: body ? JSON.stringify(body) : undefined,
      headers: { "content-type": type, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    return { status: r.status, body: (await r.json()) as any };
  };
  const ada = { name: "Ada", password: "correct horse" },
    bob = { name: "bob", password: "battery staple" };
  expect((await call("GET", "state")).status).toBe(401);
  expect((await call("GET", "job")).status).toBe(401);
  expect((await call("GET", "auth/status")).body).toEqual({ registered: false, user: null });
  expect((await call("POST", "auth/register", ada, undefined, "text/plain")).status).toBe(415);
  expect((await call("POST", "auth/register", { name: "x", password: "short" })).status).toBe(400);
  expect((await call("POST", "auth/login", { name: "x".repeat(5000), password: "y" })).status).toBe(413);

  const [first, second] = await Promise.all([call("POST", "auth/register", ada), call("POST", "auth/register", bob)]);
  expect([first.status, second.status].sort()).toEqual([200, 403]); // two first registrations at once: one owner
  const winner = first.status === 200 ? ada : bob,
    other = winner === ada ? bob : ada;
  const owner = (first.status === 200 ? first : second).body;
  expect(owner.user.role).toBe("owner");
  expect((await call("GET", "state", undefined, owner.token)).status).toBe(200);
  expect((await call("GET", "state", undefined, "nope")).status).toBe(401);
  expect((await call("POST", "auth/register", other)).status).toBe(403);

  expect((await call("POST", "auth/register", other, owner.token)).body).toEqual({ user: { name: other.name.toLowerCase(), role: "member" } });
  expect((await call("POST", "auth/login", { ...other, password: "wrong password" })).status).toBe(401);
  const member = (await call("POST", "auth/login", other)).body.token;
  expect((await call("GET", "state", undefined, member)).status).toBe(200);
  expect((await call("GET", "auth/users", undefined, member)).status).toBe(403);
  expect((await call("POST", "auth/remove", { name: winner.name }, member)).status).toBe(403);
  expect((await call("POST", "auth/remove", { name: winner.name }, owner.token)).status).toBe(400);

  // password change: needs the current one, and ends the account's other sessions
  const elsewhere = (await call("POST", "auth/login", other)).body.token;
  expect((await call("POST", "auth/password", { current: "nope nope", password: "new password 1" }, member)).status).toBe(400);
  expect((await call("POST", "auth/password", { current: other.password, password: "short" }, member)).status).toBe(400);
  expect((await call("POST", "auth/password", { current: other.password, password: "new password 1" }, member)).status).toBe(200);
  expect((await call("GET", "state", undefined, member)).status).toBe(200);
  expect((await call("GET", "state", undefined, elsewhere)).status).toBe(401);
  expect((await call("POST", "auth/login", other)).status).toBe(401);
  expect((await call("POST", "auth/login", { ...other, password: "new password 1" })).status).toBe(200);

  // the worker protocol takes the join key, not a session
  const base = `http://localhost:${s.server.port}`,
    bearer = (t: string) => ({ headers: { authorization: `Bearer ${t}` } });
  const { key } = (await call("GET", "auth/join-key", undefined, owner.token)).body;
  expect((await call("GET", "auth/join-key", undefined, member)).status).toBe(403);
  for (const path of ["/job", "/weights", `/chunks/${"0".repeat(64)}`, `/refs/${"0".repeat(64)}`]) {
    expect((await fetch(base + path)).status).toBe(401);
    expect((await fetch(base + path, bearer(owner.token))).status).toBe(401);
    expect((await fetch(base + path, bearer(key))).status).not.toBe(401);
  }
  expect((await fetch(`${base}/api/job`, bearer(key))).status).toBe(200); // joiners read a run's progress
  expect((await fetch(`${base}/api/state`, bearer(key))).status).toBe(401);
  expect((await call("POST", "auth/join-key", {}, owner.token)).body.key).not.toBe(key);
  expect((await fetch(`${base}/job`, bearer(key))).status).toBe(401);

  await call("POST", "auth/remove", { name: other.name }, owner.token);
  expect((await call("GET", "state", undefined, member)).status).toBe(401);
  await call("POST", "auth/logout", {}, owner.token);
  expect((await call("GET", "state", undefined, owner.token)).status).toBe(401);
  s.stop();
});

test("auth: repeated wrong passwords are refused, even the right one after them, also when sent at once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-auth-")),
    s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const post = (path: string, body: unknown) =>
    fetch(`http://localhost:${s.server.port}/api/auth/${path}`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const ada = { name: "ada", password: "correct horse" };
  await post("register", ada);
  const guesses = await Promise.all(Array.from({ length: 8 }, () => post("login", { ...ada, password: "wrong password" })));
  expect(guesses.map((r) => r.status).sort()).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
  const locked = await post("login", ada);
  expect(locked.status).toBe(429);
  expect(+locked.headers.get("retry-after")!).toBeGreaterThan(0);
  s.stop();
});

test("auth: another server joins a run only with the host's join key", async () => {
  const boot = async () => {
    const dir = mkdtempSync(join(tmpdir(), "jabuti-auth-")),
      s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
    let token = "";
    const call = async (method: string, path: string, body?: unknown) =>
      (
        await fetch(`http://localhost:${s.server.port}/api/${path}`, {
          method,
          body: body ? JSON.stringify(body) : undefined,
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        })
      ).json() as Promise<any>;
    token = (await call("POST", "auth/register", { name: "ada", password: "correct horse" })).token;
    return { s, call };
  };
  const host = await boot(),
    guest = await boot(),
    url = `localhost:${host.s.server.port}`;
  await Bun.write(join(tmpdir(), "jabuti-auth-corpus", "a.txt"), "abcabcabc ".repeat(40));
  await host.call("PUT", "workspace", {
    sources: [{ id: "c", kind: "folder", modality: "text", path: join(tmpdir(), "jabuti-auth-corpus") }],
    mixtures: [{ id: "m", entries: [{ source: "c", weight: 1, tokenizer: "text/bytes" }] }],
  });
  // the host's own workers get the key by themselves; enough steps that the run is still going when the guest arrives
  await host.call("POST", "train", { mixture: "m", steps: 400, strategy: "async", workers: 1, batch: 2, ctx: 8, dim: 16, heads: 2, layers: 1, lr: 0.003 });
  expect((await guest.call("POST", "join", { url })).error).toContain("join key");
  const { key } = await host.call("GET", "auth/join-key");
  expect(await guest.call("POST", "join", { url, key, workers: 1 })).toEqual({ ok: true });
  expect((await guest.call("GET", "join")).job.steps).toBe(400);
  let workers = 0;
  for (let i = 0; i < 100 && workers < 2; i++) {
    await Bun.sleep(100);
    workers = (await host.call("GET", "job")).workers;
  }
  expect(workers).toBe(2); // the host's own worker and the guest's both got in
  await guest.call("POST", "leave");
  await host.call("POST", "stop");
  guest.s.stop();
  host.s.stop();
}, 40_000);

test("auth: a script token works like a session, cannot mint more, and can be revoked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-token-")),
    s = startServer({ port: 0, workspacePath: join(dir, "w.json"), ckptPath: join(dir, "m.ckpt") });
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const r = await fetch(`http://localhost:${s.server.port}/api/${path}`, {
      method,
      body: body ? JSON.stringify(body) : undefined,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
    return { status: r.status, body: (await r.json()) as any };
  };
  const me = (await call("POST", "auth/register", { name: "ada", password: "correct horse" })).body.token;
  expect((await call("POST", "auth/token", {})).status).toBe(401);
  const script = (await call("POST", "auth/token", {}, me)).body.token;
  expect((await call("GET", "state", undefined, script)).status).toBe(200);
  expect((await call("POST", "auth/token", {}, script)).status).toBe(403);
  expect((await call("POST", "auth/token", { revoke: true }, me)).body).toEqual({ ok: true });
  expect((await call("GET", "state", undefined, script)).status).toBe(401);
  expect((await call("GET", "state", undefined, me)).status).toBe(200);
  s.stop();
});

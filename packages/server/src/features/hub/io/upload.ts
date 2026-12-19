/** Writing to the Hugging Face Hub over its HTTP API: create a repo, send big or binary files through Git LFS, then commit. */
const HUB = () => process.env.HF_HUB_URL ?? "https://huggingface.co";

export type RepoType = "model" | "dataset";
/** What goes into the repo: text made here, or a file on disk. */
export type HubFile = { path: string; content: string } | { path: string; file: string };
const INLINE_MAX = 5 * 1024 ** 2;

const call = async (token: string, url: string, init: RequestInit = {}) => {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers as Record<string, string>) } });
  const body = (await res.json().catch(() => ({}))) as Record<string, any>;
  return { ok: res.ok, status: res.status, body };
};
const must = async (token: string, url: string, init?: RequestInit) => {
  const r = await call(token, url, init);
  if (!r.ok)
    throw new Error(r.status === 401 || r.status === 403 ? "Hugging Face refused the token: it needs write access to this repository" : (r.body.error ?? `Hugging Face answered HTTP ${r.status}`));
  return r.body;
};

/** Create the repository, or reuse one of the same visibility. `name` is "name" (under the token's user) or "owner/name". */
export const ensureRepo = async (token: string, type: RepoType, name: string, isPrivate: boolean) => {
  const parts = name.split("/");
  if (parts.length > 2 || !parts.every((p) => /^(?!\.)[\w.-]{1,96}$/.test(p))) throw new Error("repository: name or owner/name, with letters, digits, . _ -");
  const me = (await must(token, `${HUB()}/api/whoami-v2`)).name as string,
    [owner, short] = parts.length === 2 ? (parts as [string, string]) : [me, parts[0]!],
    id = `${owner}/${short}`;
  const made = await call(token, `${HUB()}/api/repos/create`, { method: "POST", body: JSON.stringify({ type, name: short, private: isPrivate, ...(owner === me ? {} : { organization: owner }) }) });
  if (made.status === 409) {
    // never push something meant to be private into a repository the world can read
    const info = await must(token, `${HUB()}/api/${type}s/${id}`);
    if (isPrivate && !info.private) throw new Error(`${id} already exists and is public: pick another name, or export it as public`);
  } else if (!made.ok) throw new Error(made.body.error ?? `Hugging Face answered HTTP ${made.status}`);
  return { id, url: `${HUB()}/${type === "dataset" ? "datasets/" : ""}${id}` };
};

const sha256File = async (path: string) => {
  const h = new Bun.CryptoHasher("sha256");
  for await (const chunk of Bun.file(path).stream()) h.update(chunk);
  return h.digest("hex");
};

/** Upload every file as one commit on main. */
export const commit = async (token: string, type: RepoType, id: string, files: HubFile[], summary: string) => {
  const lines: object[] = [{ key: "header", value: { summary } }],
    big: { path: string; file: string; oid: string; size: number }[] = [];
  for (const f of files) {
    if ("content" in f) lines.push({ key: "file", value: { path: f.path, content: Buffer.from(f.content).toString("base64"), encoding: "base64" } });
    else if (/\.(md|json|txt)$/i.test(f.path) && Bun.file(f.file).size <= INLINE_MAX)
      lines.push({ key: "file", value: { path: f.path, content: Buffer.from(await Bun.file(f.file).bytes()).toString("base64"), encoding: "base64" } });
    else big.push({ ...f, oid: await sha256File(f.file), size: Bun.file(f.file).size });
  }
  const lfs = { accept: "application/vnd.git-lfs+json", "content-type": "application/vnd.git-lfs+json" };
  // ponytail: "basic" transfers only, so one file is at most 5 GB; offer "multipart" when a model outgrows that
  for (let i = 0; i < big.length; i += 100) {
    const part = big.slice(i, i + 100),
      r = await must(token, `${HUB()}/${type === "dataset" ? "datasets/" : ""}${id}.git/info/lfs/objects/batch`, {
        method: "POST",
        headers: lfs,
        body: JSON.stringify({ operation: "upload", transfers: ["basic"], hash_algo: "sha256", objects: part.map(({ oid, size }) => ({ oid, size })) }),
      });
    for (const o of r.objects ?? []) {
      const f = part.find((x) => x.oid === o.oid)!;
      if (o.error) throw new Error(`${f.path}: ${o.error.message}`);
      const up = o.actions?.upload;
      if (!up) continue; // the Hub already has these bytes
      const sent = await fetch(up.href, { method: "PUT", headers: up.header ?? {}, body: Bun.file(f.file) });
      if (!sent.ok) throw new Error(`uploading ${f.path} failed (HTTP ${sent.status})`);
      if (o.actions.verify) await must(token, o.actions.verify.href, { method: "POST", headers: { ...lfs, ...o.actions.verify.header }, body: JSON.stringify({ oid: f.oid, size: f.size }) });
    }
  }
  for (const f of big) lines.push({ key: "lfsFile", value: { path: f.path, algo: "sha256", oid: f.oid, size: f.size } });
  await must(token, `${HUB()}/api/${type}s/${id}/commit/main`, { method: "POST", headers: { "content-type": "application/x-ndjson" }, body: lines.map((l) => JSON.stringify(l)).join("\n") });
};

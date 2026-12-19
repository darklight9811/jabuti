import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Storage, STORAGE_ROOT } from "../../storage/index.ts";
import type { SourceConfig } from "../domain/source.ts";

/** A generated dataset: files of text, one sample each (a folder source reads every file as one sample). */
export interface GeneratedFile {
  path: string;
  text: string;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

/** Readable text of an HTML page: scripts, styles and page chrome dropped, tags stripped, entities decoded, blank lines kept between blocks. */
export const htmlToText = (html: string) =>
  html
    .replace(/<(script|style|noscript|svg|nav|header|footer|form)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|pre|blockquote)>|<br\s*\/?>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (e) => ENTITIES[e]!)
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const MAX_PAGE_BYTES = 2_000_000,
  DEFAULT_PAGES = 10,
  MAX_PAGES = 500,
  SKIP_LINK = /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|gz|mp[34]|webm|woff2?|css|js|xml)$/i;

/** Same-site links of a page (fragments dropped, files that are not text skipped). */
const linksOf = (html: string, base: string) => {
  const out = new Set<string>(),
    host = new URL(base).hostname;
  for (const m of html.matchAll(/<a\s[^>]*?href\s*=\s*["']([^"'#]+)/gi)) {
    try {
      const u = new URL(m[1]!, base);
      if (/^https?:$/.test(u.protocol) && u.hostname === host && !SKIP_LINK.test(u.pathname)) out.add(u.href);
    } catch {
      /* bad href */
    }
  }
  return [...out];
};

/** Crawl breadth-first from the start URLs, following links on the same site, until `limit` pages were fetched (default 10, at most 500). One file per page that gave text; failures are reported, not fatal. `cancelled` stops the crawl early and keeps what was fetched. */
export const scrape = async (urls: string[], o: { limit?: number; get?: typeof fetch; onProgress?: (done: number, total: number) => void; cancelled?: () => boolean } = {}) => {
  const get = o.get ?? fetch,
    limit = Math.min(MAX_PAGES, Math.max(1, Math.floor(o.limit ?? DEFAULT_PAGES) || DEFAULT_PAGES));
  const files: GeneratedFile[] = [],
    failed: { url: string; why: string }[] = [],
    queue = [...urls],
    seen = new Set(urls);
  o.onProgress?.(0, limit);
  for (let fetched = 0; queue.length && fetched < limit && !o.cancelled?.(); fetched++) {
    const url = queue.shift()!;
    try {
      if (!/^https?:\/\//i.test(url)) throw new Error("only http(s) URLs");
      const res = await get(url, { signal: AbortSignal.timeout(10_000), headers: { "user-agent": "jabuti-dataset-builder" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = (await res.text()).slice(0, MAX_PAGE_BYTES),
        html = /html/i.test(res.headers.get("content-type") ?? "") || /^\s*</.test(raw),
        text = html ? htmlToText(raw) : raw.trim();
      if (html)
        for (const l of linksOf(raw, url))
          if (!seen.has(l)) {
            seen.add(l);
            queue.push(l);
          }
      if (!text) throw new Error("no text");
      files.push({ path: `${String(files.length + 1).padStart(3, "0")}-${new URL(url).hostname}.txt`, text: `${url}\n\n${text}` });
    } catch (e) {
      failed.push({ url, why: (e as Error).message });
    }
    o.onProgress?.(fetched + 1, limit);
  }
  return { files, failed };
};

/** Raw text becomes one file per document; documents are separated by a line holding only `---`. */
export const fromText = (text: string): GeneratedFile[] =>
  text
    .split(/^---\s*$/m)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t, i) => ({ path: `${String(i + 1).padStart(3, "0")}.txt`, text: t }));

const TEXT_EXT = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "py",
  "rs",
  "go",
  "java",
  "kt",
  "c",
  "h",
  "cpp",
  "hpp",
  "cs",
  "rb",
  "php",
  "swift",
  "sh",
  "sql",
  "lua",
  "md",
  "mdx",
  "txt",
  "rst",
  "json",
  "yaml",
  "yml",
  "toml",
  "html",
  "css",
  "scss",
]);
const SKIP_DIR = /(^|\/)(\.git|node_modules|dist|build|target|vendor|\.next|__pycache__)(\/|$)/,
  SKIP_FILE = /(^|\/)(bun\.lock|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock)$|\.min\.(js|css)$/;
const MAX_FILES = 2000,
  MAX_FILE_BYTES = 200_000;

/** Text and code files of a checked-out repository, each prefixed with its path. */
export const collectRepo = (dir: string): GeneratedFile[] => {
  const out: GeneratedFile[] = [];
  for (const rel of [...new Bun.Glob("**/*").scanSync({ cwd: dir, onlyFiles: true, dot: true })].sort()) {
    const p = rel.replaceAll("\\", "/");
    if (out.length >= MAX_FILES || SKIP_DIR.test(p) || SKIP_FILE.test(p) || !TEXT_EXT.has(p.split(".").pop()!.toLowerCase())) continue;
    if (statSync(join(dir, rel)).size > MAX_FILE_BYTES) continue;
    out.push({ path: p, text: `# file: ${p}\n` });
  }
  return out.map((f) => ({ ...f, text: f.text + readFileSync(join(dir, f.path), "utf8") }));
};

const GIT_URL = /^https?:\/\/[^\s]+$/i;
const gitEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0" });

/** Throws unless the repository answers. */
export const checkRepo = async (url: string) => {
  if (!GIT_URL.test(url)) throw new Error("git URL must be http(s)");
  const p = Bun.spawn(["git", "ls-remote", "--", url, "HEAD"], { stdout: "ignore", stderr: "pipe", env: gitEnv() });
  if ((await p.exited) !== 0) throw new Error(`cannot read the repository: ${(await new Response(p.stderr).text()).trim().slice(0, 300)}`);
};

/** Shallow clone of a public repository (http(s) only, no other transport), then collectRepo. `cancelled` kills the clone and returns no files. */
export const fromGit = async (url: string, o: { cancelled?: () => boolean } = {}) => {
  if (!GIT_URL.test(url)) throw new Error("git URL must be http(s)");
  const dir = mkdtempSync(join(tmpdir(), "jabuti-git-"));
  try {
    const p = Bun.spawn(["git", "clone", "--depth", "1", "--quiet", "--", url, dir], { stdout: "ignore", stderr: "pipe", env: gitEnv() });
    const watch = setInterval(() => {
      if (o.cancelled?.()) p.kill();
    }, 300);
    const code = await p.exited.finally(() => clearInterval(watch));
    if (o.cancelled?.()) return [];
    if (code !== 0) throw new Error(`git clone failed: ${(await new Response(p.stderr).text()).trim().slice(0, 300)}`);
    return collectRepo(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/** Where a generated dataset lives and the folder source that reads it. */
export const folderSource = (name: string, meta: { license?: string; origin?: string } = {}) => {
  if (!NAME.test(name)) throw new Error("name: letters, digits, - and _ only");
  const dir = join(STORAGE_ROOT, "datasets", name);
  const source: SourceConfig = { id: name, kind: "folder", modality: "text", path: dir, ...(meta.license ? { license: meta.license } : {}), ...(meta.origin ? { origin: meta.origin } : {}) };
  return { dir, source };
};

/** Write the files under <storage>/datasets/<name>/ and return the folder source that reads them. */
export const saveDataset = async (name: string, files: GeneratedFile[], meta: { license?: string; origin?: string } = {}) => {
  if (!NAME.test(name)) throw new Error("name: letters, digits, - and _ only");
  if (!files.length) throw new Error("nothing to save: no text found");
  const store = new Storage(STORAGE_ROOT);
  for (const f of files) await store.put(`datasets/${name}/${f.path}`, new TextEncoder().encode(f.text));
  mkdirSync(join(STORAGE_ROOT, "datasets", name), { recursive: true });
  const source: SourceConfig = {
    id: name,
    kind: "folder",
    modality: "text",
    path: join(STORAGE_ROOT, "datasets", name),
    ...(meta.license ? { license: meta.license } : {}),
    ...(meta.origin ? { origin: meta.origin } : {}),
  };
  return { source, files: files.length, chars: files.reduce((n, f) => n + f.text.length, 0) };
};

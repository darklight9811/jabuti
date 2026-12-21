import { existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { loadWorkspace, openSource, type SourceConfig } from "../../datasets/index.ts";
import { toGPT2 } from "../../model/index.ts";
import { writeSafetensors } from "../../model/io/safetensors.ts";
import { BPE, ensureTokenizers, get, saveBPE } from "../../tokenizers/index.ts";
import { loadCheckpoint } from "../../training/index.ts";
import type { Ctx } from "../../../context.ts";
import type { HubFile, RepoType } from "../io/upload.ts";

export type Kind = "dataset" | "run" | "base" | "adapter" | "tokenizer";
export const repoType = (kind: Kind): RepoType => (kind === "dataset" ? "dataset" : "model");

/** What is only read from Hugging Face is not sent back there: it is someone else's, and already published. A copy you keep may be exported; its card names the origin and licence. */
const HUB_ORIGIN = /^(huggingface:|https?:\/\/([\w-]+\.)?(huggingface\.co|hf\.co)\/)/i;
const refuse = (what: string) => new Error(`this ${what} came from Hugging Face: it is not exported back`);

const card = (title: string, body: string[], meta: Record<string, string> = {}) =>
  `---\n${Object.entries(meta)
    .map(([k, v]) => `${k}: ${JSON.stringify(v)}\n`)
    .join("")}tags:\n- jabuti\n---\n\n# ${title}\n\n${body.join("\n\n")}\n`;

/** What an export would upload, checked before anything is created on the Hub. The returned function writes the files (using `tmp` for the ones made here). */
export const collect = async (c: Ctx, kind: Kind, name: string): Promise<(tmp: string) => Promise<HubFile[]>> => {
  const w = await loadWorkspace(c.workspacePath);
  await ensureTokenizers(w.tokenizers);
  if (kind === "dataset") {
    const src = w.sources.find((s) => s.id === name);
    if (!src) throw new Error("no such dataset");
    // a copy kept in the workspace (a folder) may go out, with its origin and licence in the card; what is only streamed holds nothing of ours to send
    if (src.kind === "huggingface" || (src.kind !== "folder" && HUB_ORIGIN.test(src.origin ?? "")) || (src.kind === "git" && HUB_ORIGIN.test(src.url))) throw refuse("dataset");
    openSource(src); // refuses evaluation folders, which are held out
    return (tmp) => datasetFiles(src, tmp);
  }
  if (kind === "tokenizer") {
    const tok = get(name);
    if (!(tok instanceof BPE)) throw new Error("only BPE tokenizers can be exported");
    if (imported(c, w.tokenizers, name)) throw refuse("tokenizer");
    return async (tmp) => {
      await saveBPE(tmp, tok);
      return [
        { path: "README.md", content: card(name, ["Byte-level BPE tokenizer (GPT-2 layout: `vocab.json` and `merges.txt`)."]) },
        ...["vocab.json", "merges.txt"].map((f) => ({ path: f, file: join(tmp, f) })),
      ];
    };
  }
  if (kind !== "run" && kind !== "base" && kind !== "adapter") throw new Error("unknown kind of export");
  if (!/^[\w.-]+$/.test(name)) throw new Error("bad name"); // it becomes a file path (tokenizer ids have a slash, and are looked up instead)
  const ext = kind === "adapter" ? ".adapter" : ".ckpt",
    file = join(kind === "adapter" ? c.adaptersDir : kind === "base" ? c.baseDir : c.runsDir, name + ext);
  if (!existsSync(file)) throw new Error("no such model");
  // a base model imported from a GPT-2 style folder is a downloaded checkpoint; what you train or merge on it is yours
  if (kind === "base" && (await header(file)).imported) throw refuse("model");
  return (tmp) => modelFiles(kind, name, file, ext, tmp);
};

const header = async (file: string) => JSON.parse((await Bun.file(file).slice(0, 16384).text()).split("\n")[0]!) as { tokenizer?: string; base?: string; imported?: string };

/** A tokenizer that was not trained here: it came with an imported checkpoint. */
export const imported = (c: Ctx, specs: { id: string; dir?: string }[] | undefined, id: string) => {
  const dir = specs?.find((t) => t.id === id)?.dir;
  return !!dir && !resolve(dir).startsWith(resolve(dirname(c.ckptPath), "tokenizers") + sep);
};

/** Text goes through the source's own reader, so PII rules, deletions and dedup hold for what leaves this machine too. */
const datasetFiles = async (src: SourceConfig, tmp: string) => {
  const files: HubFile[] = [];
  let lines: string[] = [],
    size = 0,
    rows = 0;
  const flush = async () => {
    if (!lines.length) return;
    const path = `data/train-${String(files.length).padStart(5, "0")}.jsonl`,
      file = join(tmp, `${files.length}.jsonl`);
    await Bun.write(file, lines.join("\n") + "\n");
    files.push({ path, file });
    lines = [];
    size = 0;
  };
  // the reader applies the rules itself
  for await (const s of openSource(src).samples()) {
    rows++;
    if (typeof s.raw === "string") {
      const line = JSON.stringify({ text: s.raw });
      lines.push(line);
      if ((size += line.length) >= 50e6) await flush();
    } else {
      const rel = s.id.slice(src.id.length + 1),
        out = join(tmp, "media", rel);
      await Bun.write(out, s.raw as Uint8Array);
      files.push({ path: `data/${rel.replaceAll("\\", "/")}`, file: out });
    }
  }
  await flush();
  if (!rows) throw new Error("this dataset has nothing to export");
  const body = [`${rows.toLocaleString("en")} ${src.modality} sample(s).`, ...(src.origin ? [`Origin: ${src.origin}`] : [])];
  return [{ path: "README.md", content: card(src.id, body, src.license ? { license_name: src.license, license: "other" } : {}) }, ...files];
};

const modelFiles = async (kind: "run" | "base" | "adapter", name: string, file: string, ext: string, tmp: string) => {
  const files: HubFile[] = [{ path: name + ext, file }],
    head = await header(file),
    tok = head.tokenizer ? get(head.tokenizer) : undefined;
  if (tok instanceof BPE) {
    await saveBPE(tmp, tok);
    files.push({ path: "vocab.json", file: join(tmp, "vocab.json") }, { path: "merges.txt", file: join(tmp, "merges.txt") });
  }
  const notes = [`A jabuti ${kind === "adapter" ? `LoRA adapter on \`${head.base}\`` : "model"}. \`${name + ext}\` is the file as jabuti loads it.`];
  if (kind !== "adapter") {
    const { model } = await loadCheckpoint(file),
      { vocab, ctx, dim, heads, layers, moe, mla, lora } = model.cfg;
    if (!moe && !mla && !lora) {
      // a plain GPT-2 shape: also write what `transformers` loads
      const config = {
        model_type: "gpt2",
        architectures: ["GPT2LMHeadModel"],
        vocab_size: vocab,
        n_positions: ctx,
        n_embd: dim,
        n_head: heads,
        n_layer: layers,
        n_inner: 4 * dim,
        activation_function: "gelu_new",
        tie_word_embeddings: true,
      };
      const weights = join(tmp, "model.safetensors");
      await Bun.write(weights, writeSafetensors(toGPT2(model)));
      files.push({ path: "model.safetensors", file: weights }, { path: "config.json", content: JSON.stringify(config, null, 2) });
      notes.push("`model.safetensors` and `config.json` load with `transformers` (GPT-2 architecture).");
    }
  }
  return [{ path: "README.md", content: card(name, notes) }, ...files];
};

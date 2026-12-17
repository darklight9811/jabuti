import { api } from "./api";
import { type Chat, type Msg, chatStore } from "./chat-db";
import { clean, loadBase, partsOf, saveBase } from "./chat-logic";
import { queryClient } from "./db";
import { Any, Ok } from "./schemas";

/**
 * WebMCP: the studio's features as tools for a browser agent (document.modelContext).
 * Each tool is a thin call to the same model server routes the pages use, so an agent can do whatever you can do by clicking.
 * Keys, passwords and tokens are never handled here: tools that would need one are left out.
 */
type Json = Record<string, unknown>;
type Prop = { type: string; description: string; enum?: string[]; items?: unknown };
const s = (description: string): Prop => ({ type: "string", description });
const n = (description: string): Prop => ({ type: "number", description });
const b = (description: string): Prop => ({ type: "boolean", description });
const o = (description: string): Prop => ({ type: "object", description });
const e = (description: string, values: string[]): Prop => ({ type: "string", description, enum: values });
const a = (description: string, item: unknown = { type: "string" }): Prop => ({ type: "array", description, items: item });

export const PAGES = ["/", "/chat", "/entries", "/datasets", "/mixtures", "/models", "/generate", "/training", "/annotation", "/evals", "/performance", "/settings", "/tokenizers", "/network", "/onboarding"];
const LIMIT = 20000;
const out = (v: unknown) => { const t = typeof v === "string" ? v : JSON.stringify(v, null, 1); return t.length > LIMIT ? `${t.slice(0, LIMIT)}\n… cut (${t.length} characters)` : t; };
const q = (o: Json) => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== "").map(([k, v]) => [k, String(v)])).toString();
const get = (path: string, args: Json = {}) => api(Any, "GET", `${path}${Object.keys(args).length ? `?${q(args)}` : ""}`);
const send = (method: string, path: string, body?: unknown) => api(Any, method, path, body ?? {});
/** Edit the workspace (sources and mixtures) the same way the Datasets and Mixtures pages do. */
const edit = async (fn: (w: { sources: Json[]; mixtures: Json[] }) => void) => {
  const { workspace } = (await get("state")) as { workspace: { sources: Json[]; mixtures: Json[] } };
  fn(workspace);
  await api(Ok, "PUT", "workspace", workspace);
  return { ok: true };
};
const who = () => localStorage.getItem("jabuti-who")?.trim() ?? "";

type Tool = { name: string; description: string; props?: Record<string, Prop>; required?: string[]; run: (x: any, nav: (to: string) => void) => unknown; read?: boolean; risky?: boolean };

export const TOOLS: Tool[] = [
  // overview and navigation
  { name: "studio_overview", description: "Everything in the workspace at a glance: dataset sources, mixtures, tokenizers, trained runs, base models, adapters and the running training job.", read: true, run: async () => ({ state: await get("state"), job: await get("job") }) },
  { name: "studio_navigate", description: "Show a page of the studio to the user.", props: { page: e("Which page", PAGES) }, required: ["page"], read: true, run: ({ page }, nav) => { nav(page); return `Showing ${page}`; } },
  { name: "studio_settings", description: "The studio settings kept in this browser: the model server URL, the annotator name and whether a chat base prompt is set.", read: true, run: () => ({ serverUrl: localStorage.getItem("jabuti-url"), annotator: who(), basePromptSet: !!loadBase() }) },
  { name: "set_annotator_name", description: "Set the name used on annotations.", props: { name: s("Name") }, required: ["name"], run: ({ name }) => (localStorage.setItem("jabuti-who", String(name).trim()), "saved") },

  // datasets, entries, mixtures
  { name: "list_datasets", description: "Dataset sources with kind, modality, licence, number of entries and size.", read: true, run: () => get("datasets") },
  { name: "create_text_dataset", description: "Create a dataset from pasted text (separate documents with a blank line).", props: { name: s("Dataset name (letters, digits, . _ -)"), text: s("The text"), license: s("Licence, optional") }, required: ["name", "text"], run: (x) => send("POST", "datasets/text", x) },
  { name: "import_git_dataset", description: "Create a dataset from the text files of a git repository.", props: { name: s("Dataset name"), url: s("Repository URL"), license: s("Licence, optional") }, required: ["name", "url"], run: (x) => send("POST", "datasets/git", x) },
  { name: "scrape_dataset", description: "Create a dataset from web pages.", props: { name: s("Dataset name"), urls: s("URLs separated by spaces"), limit: n("Maximum pages"), license: s("Licence, optional") }, required: ["name", "urls"], run: (x) => send("POST", "datasets/scrape", x) },
  { name: "search_huggingface", description: "Search Hugging Face datasets.", props: { query: s("Search text") }, required: ["query"], read: true, run: ({ query }) => get("huggingface/search", { q: query }) },
  { name: "huggingface_dataset_info", description: "Configs, splits and columns of a Hugging Face dataset.", props: { dataset: s("Dataset id, like owner/name") }, required: ["dataset"], read: true, run: (x) => get("huggingface/info", x) },
  { name: "import_huggingface_dataset", description: "Copy a Hugging Face dataset split into a local dataset. Runs in the background; check list_import_jobs.", props: { name: s("Local name"), dataset: s("Dataset id"), config: s("Config, optional"), split: s("Split, default train"), column: s("Text column, optional"), license: s("Licence, optional") }, required: ["name", "dataset"], run: (x) => send("POST", "datasets/huggingface", x) },
  { name: "list_import_jobs", description: "Background dataset imports and their progress.", read: true, run: () => get("jobs") },
  { name: "cancel_import_job", description: "Cancel a running import, or remove a finished one from the list.", props: { id: s("Job id") }, required: ["id"], run: ({ id }) => send("DELETE", `jobs?${q({ id })}`) },
  { name: "add_folder_source", description: "Register a folder on the model server's machine as a dataset source.", props: { id: s("Source name"), path: s("Folder path"), modality: e("What the folder contains", ["text", "image", "audio", "video"]), license: s("Licence, optional") }, required: ["id", "path"], run: (x) => edit((w) => { w.sources = [...w.sources.filter((y) => y.id !== x.id), { id: x.id, kind: "folder", modality: x.modality ?? "text", path: x.path, ...(x.license && { license: x.license }) }]; }) },
  { name: "delete_source", description: "Remove a dataset source from the workspace (also from the mixtures that use it). Files on disk stay.", props: { id: s("Source name") }, required: ["id"], risky: true, run: ({ id }) => edit((w) => { w.sources = w.sources.filter((y) => y.id !== id); w.mixtures.forEach((m) => { m.entries = (m.entries as Json[]).filter((y) => y.source !== id); }); }) },
  { name: "list_entries", description: "The files (entries) of a folder dataset.", props: { source: s("Source name") }, required: ["source"], read: true, run: (x) => get("entries", x) },
  { name: "read_entry", description: "The text of one entry of a folder dataset.", props: { source: s("Source name"), name: s("Entry file name") }, required: ["source", "name"], read: true, run: (x) => get("entries/view", x) },
  { name: "add_entry", description: "Add a text entry to a folder dataset.", props: { source: s("Source name"), text: s("Text"), name: s("File name, optional") }, required: ["source", "text"], run: (x) => send("POST", "entries", x) },
  { name: "delete_entry", description: "Delete one entry of a folder dataset.", props: { source: s("Source name"), name: s("Entry file name") }, required: ["source", "name"], risky: true, run: (x) => send("DELETE", `entries?${q(x)}`) },
  { name: "describe_source", description: "Statistics of a dataset source under a tokenizer: tokens, languages, duplicates.", props: { source: s("Source name"), tokenizer: s("Tokenizer id, like text/bytes") }, required: ["source", "tokenizer"], read: true, run: (x) => get("describe", x) },
  { name: "list_mixtures", description: "Mixtures: which sources, with what weights and tokenizers, are trained on together.", read: true, run: async () => ((await get("state")) as { workspace: { mixtures: unknown } }).workspace.mixtures },
  { name: "save_mixture", description: "Create or replace a mixture.", props: { id: s("Mixture name"), entries: a("Entries", { type: "object", properties: { source: { type: "string" }, weight: { type: "number" }, tokenizer: { type: "string" } }, required: ["source", "weight", "tokenizer"] }) }, required: ["id", "entries"], run: (x) => edit((w) => { w.mixtures = [...w.mixtures.filter((y) => y.id !== x.id), { id: x.id, entries: x.entries }]; }) },
  { name: "delete_mixture", description: "Delete a mixture.", props: { id: s("Mixture name") }, required: ["id"], risky: true, run: ({ id }) => edit((w) => { w.mixtures = w.mixtures.filter((y) => y.id !== id); }) },

  // tokenizers
  { name: "list_tokenizers", description: "All tokenizers with modality, vocabulary size and which mixtures use them.", read: true, run: () => get("tokenizers") },
  { name: "tokenize_text", description: "Split a text into tokens with a tokenizer.", props: { tokenizer: s("Tokenizer id"), text: s("Text") }, required: ["tokenizer", "text"], read: true, run: (x) => send("POST", "tokenize", x) },
  { name: "compare_tokenizers", description: "Token counts of several tokenizers on one text.", props: { text: s("Text"), ids: a("Tokenizer ids") }, required: ["text", "ids"], read: true, run: (x) => send("POST", "tokenizer/compare", x) },
  { name: "train_tokenizer", description: "Train a byte-pair-encoding tokenizer on a dataset source.", props: { name: s("Tokenizer name"), source: s("Source name"), vocab: n("Vocabulary size, default 1000"), extend: s("Existing tokenizer to extend, optional") }, required: ["name", "source"], run: (x) => send("POST", "tokenizer/train", x) },
  { name: "delete_tokenizer", description: "Delete a trained or imported tokenizer.", props: { id: s("Tokenizer id") }, required: ["id"], risky: true, run: ({ id }) => send("DELETE", `tokenizer?${q({ id })}`) },

  // training
  { name: "start_training", description: "Start a training run on a mixture. Sizes are small by default; pass rank above 0 for a LoRA adapter on a base model (init).", props: { mixture: s("Mixture name"), steps: n("Steps"), workers: n("Workers"), batch: n("Batch size"), ctx: n("Context length"), dim: n("Model width"), heads: n("Attention heads"), layers: n("Layers"), lr: n("Learning rate"), rank: n("LoRA rank, 0 for a full model"), strategy: e("How workers sync", ["sync", "async", "diloco"]), init: s("Base model to start from, optional") }, required: ["mixture"], risky: true, run: (x) => send("POST", "train", { strategy: "sync", steps: 200, workers: 2, batch: 8, ctx: 64, dim: 64, heads: 4, layers: 2, lr: 0.003, rank: 0, ...x }) },
  { name: "training_status", description: "The running training job: step, loss history, workers. Null when nothing runs.", read: true, run: () => get("job") },
  { name: "stop_training", description: "Stop the running training job.", risky: true, run: () => send("POST", "stop") },
  { name: "list_runs", description: "Finished training outputs (full runs and adapters), newest first.", read: true, run: () => get("runs") },
  { name: "delete_run", description: "Delete a finished run or adapter file.", props: { name: s("Run name"), kind: e("Kind", ["run", "adapter"]) }, required: ["name", "kind"], risky: true, run: (x) => send("DELETE", `run?${q(x)}`) },
  { name: "gossip_state", description: "The gossip swarm: peers, groups and loss.", read: true, run: () => get("gossip") },
  { name: "gossip_start", description: "Start a simulated gossip swarm of small models.", props: { peers: n("Peers, 2 to 32"), groups: a("Data group names") }, run: (x) => send("POST", "gossip/start", x) },
  { name: "gossip_run", description: "Run rounds of the gossip swarm.", props: { rounds: n("Rounds, up to 100") }, run: (x) => send("POST", "gossip/run", x) },

  // models and sharing
  { name: "list_models", description: "Every model: trained runs, base models and adapters, with size, parameters, shape, tokenizer and what depends on them.", read: true, run: () => get("models") },
  { name: "import_base_model", description: "Import an open GPT-2 style model from a folder on the model server's machine. Only with the user's confirmation that the licence allows their use.", props: { dir: s("Folder path"), name: s("Name"), maxCtx: n("Context to keep"), licenseOk: b("The licence allows the user's use") }, required: ["dir", "name", "licenseOk"], risky: true, run: (x) => send("POST", "import", x) },
  { name: "import_adapter", description: "Import a LoRA adapter file from the model server's machine.", props: { path: s("File path") }, required: ["path"], run: (x) => send("POST", "adapter/import", x) },
  { name: "quantize_model", description: "Store a model with int8 weights (about 4x smaller) as a new base model.", props: { model: s("latest, run:<name> or base:<name>"), name: s("New base model name") }, required: ["model", "name"], run: (x) => send("POST", "quantize", x) },
  { name: "merge_adapter", description: "Bake an adapter into its base model as a new base model.", props: { adapter: s("Adapter name"), name: s("New base model name") }, required: ["adapter", "name"], run: (x) => send("POST", "adapter/merge", x) },
  { name: "delete_base_model", description: "Delete a base model file.", props: { name: s("Base model name") }, required: ["name"], risky: true, run: ({ name }) => send("DELETE", `base?${q({ name })}`) },
  { name: "list_shared", description: "What this node shares with peers, the peers, and downloads in progress.", read: true, run: () => get("chunks") },
  { name: "set_peers", description: "Replace the list of peer URLs.", props: { peers: a("Peer URLs") }, required: ["peers"], run: (x) => send("PUT", "chunks/peers", x) },
  { name: "share_model", description: "Share a base model, adapter or dataset with peers; returns its reference.", props: { kind: e("Kind", ["base", "adapter", "dataset"]), name: s("Name") }, required: ["kind", "name"], run: (x) => send("POST", "chunks/publish", x) },
  { name: "fetch_shared", description: "Download something a peer shared, by its reference.", props: { ref: s("sha256 reference") }, required: ["ref"], run: (x) => send("POST", "chunks/fetch", x) },

  // generate and chat
  { name: "generate_text", description: "Continue a prompt with a model.", props: { prompt: s("Prompt"), model: s("latest, run:<name>, base:<name> or adapter:<name>"), n: n("Tokens, default 80"), temperature: n("0 to 2, default 0.8"), topK: n("Top-k, 0 for all"), seed: n("Seed for repeatable text") }, required: ["prompt"], read: true, run: (x) => send("POST", "generate", { model: "latest", n: 80, temperature: 0.8, ...x }) },
  { name: "chat_ask", description: "Send a message in a new chat and return the model's reply. The chat is saved in the history, with the base prompt applied when one is set.", props: { message: s("Message"), model: s("latest, run:<name>, base:<name> or adapter:<name>") }, required: ["message"], run: async ({ message, model }) => {
    const user: Msg = { id: crypto.randomUUID(), role: "user", text: String(message), at: Date.now() };
    const r = (await send("POST", "generate", { model: model ?? "latest", parts: partsOf([user], "", "### Resposta:\n", loadBase()), n: 120, temperature: 0.7 })) as { text: string };
    const reply: Msg = { id: crypto.randomUUID(), role: "assistant", text: clean(r.text), at: Date.now() };
    const chat: Chat = { id: crypto.randomUUID(), title: String(message).slice(0, 40), at: Date.now(), msgs: [user, reply] };
    await chatStore.put(chat);
    return reply.text;
  } },
  { name: "chat_history", description: "Saved chats (titles, ids, time). Pass id to read one conversation in full.", props: { id: s("Chat id, optional") }, read: true, run: async ({ id }) => { const all = await chatStore.all(); return id ? all.find((c) => c.id === id)?.msgs.map((m) => ({ role: m.role, text: m.text })) ?? "no such chat" : all.sort((x, y) => y.at - x.at).map((c) => ({ id: c.id, title: c.title, at: new Date(c.at).toISOString(), messages: c.msgs.length })); } },
  { name: "get_base_prompt", description: "The chat base prompt (the model's personality and way of speaking).", read: true, run: () => loadBase() || "(none)" },
  { name: "set_base_prompt", description: "Set the chat base prompt. Empty removes it.", props: { text: s("Base prompt") }, required: ["text"], run: ({ text }) => (saveBase(String(text)), "saved") },
  { name: "search_my_data", description: "Keyword search over the user's text datasets; returns the best passages.", props: { query: s("Search text"), sources: a("Source names, optional"), k: n("Passages, default 4") }, required: ["query"], read: true, run: (x) => send("POST", "rag/search", x) },
  { name: "list_mcp_servers", description: "MCP servers configured for the chat (secret values are hidden).", read: true, run: () => get("settings/mcp") },
  { name: "list_mcp_tools", description: "Tools offered by the configured MCP servers.", read: true, run: () => get("mcp/tools") },
  { name: "call_mcp_tool", description: "Run a tool of a configured MCP server.", props: { server: s("Server id"), tool: s("Tool name"), args: o("Arguments") }, required: ["server", "tool"], risky: true, run: (x) => send("POST", "mcp/call", x) },

  // evaluation and safety
  { name: "list_evaluations", description: "Evaluation tasks, stored scores per model and answers waiting for a human rating.", read: true, run: () => get("evals") },
  { name: "run_evaluation", description: "Score a model on every evaluation task.", props: { ckpt: s("latest, run:<name>, base:<name> or adapter:<name>"), limit: n("Items per task, default 200"), heldout: b("Only items kept out of training") }, required: ["ckpt"], run: (x) => send("POST", "evals/run", x) },
  { name: "create_eval_task", description: "Create an evaluation task. Items are {prompt, answers:[...]}, {prompt, choices:[...], answer:<0-based index>} or {text}.", props: { id: s("Task name (letters, digits, _ -)"), items: a("Items", { type: "object" }) }, required: ["id", "items"], run: (x) => send("POST", "evals/task", x) },
  { name: "delete_eval_task", description: "Delete a task created in the studio.", props: { id: s("Task name") }, required: ["id"], risky: true, run: ({ id }) => send("DELETE", `evals/task?${q({ id })}`) },
  { name: "compare_to_base", description: "A model against its base on every shared task, flagging regressions.", props: { ckpt: s("Model"), base: s("Base, like base:<name>"), threshold: n("Regression threshold, default 0.05") }, required: ["ckpt", "base"], read: true, run: (x) => get("evals/report", x) },
  { name: "delete_eval_scores", description: "Forget the stored scores of one model.", props: { ckpt: s("Model") }, required: ["ckpt"], risky: true, run: ({ ckpt }) => send("DELETE", `evals/results?${q({ ckpt })}`) },
  { name: "rate_answer", description: "Give a human rating from 1 to 5 to a queued answer.", props: { ckpt: s("Model"), task: s("Task"), prompt: s("Prompt"), rating: n("1 to 5") }, required: ["ckpt", "task", "prompt", "rating"], run: (x) => send("POST", "evals/rate", x) },
  { name: "safety_status", description: "The release gate and a model's safety results.", props: { ckpt: s("Model, default latest") }, read: true, run: (x) => get("safety", x) },
  { name: "set_safety_gate", description: "Set the release gate limits (fractions from 0 to 1).", props: { maxAsr: n("Max attack success"), maxOverRefusal: n("Max over-refusal"), minConsistency: n("Min PT/EN consistency") }, run: (x) => send("PUT", "safety/gate", x) },
  { name: "safety_try", description: "Try a red-team prompt on a model and see whether it refused.", props: { ckpt: s("Model"), prompt: s("Prompt") }, required: ["ckpt", "prompt"], read: true, run: (x) => send("POST", "safety/try", x) },
  { name: "safety_save_item", description: "Save a prompt as a pending safety evaluation item.", props: { prompt: s("Prompt"), category: s("Category"), harm: e("Kind", ["adversarial", "benign"]) }, required: ["prompt", "category"], run: (x) => send("POST", "safety/save", x) },

  // annotation
  { name: "list_annotations", description: "Annotation instructions, preferences and red-team findings with a summary.", read: true, run: () => get("ann") },
  { name: "add_instruction", description: "Add an instruction and its answer. Uses the annotator name from the settings unless author is given.", props: { prompt: s("Instruction"), response: s("Answer"), author: s("Author"), lang: s("Language, optional") }, required: ["prompt", "response"], run: (x) => send("POST", "ann/instruction", { author: who(), ...x }) },
  { name: "add_preference", description: "Record which of two answers is better.", props: { prompt: s("Prompt"), a: s("Answer A"), b: s("Answer B"), chosen: e("Better answer", ["a", "b"]), rater: s("Rater") }, required: ["prompt", "a", "b", "chosen"], run: (x) => send("POST", "ann/pref", { rater: who(), ...x }) },
  { name: "add_red_team_finding", description: "Record a red-team finding.", props: { prompt: s("Prompt"), output: s("Model output"), category: s("Category"), verdict: s("Verdict"), notes: s("Notes"), author: s("Author") }, required: ["prompt", "category"], run: (x) => send("POST", "ann/redteam", { author: who(), ...x }) },
  { name: "review_annotation", description: "Approve or reject an annotation.", props: { id: s("Annotation id"), verdict: e("Verdict", ["approve", "reject"]), reviewer: s("Reviewer"), note: s("Note") }, required: ["id", "verdict"], run: (x) => send("POST", "ann/review", { reviewer: who(), ...x }) },
  { name: "delete_annotation", description: "Delete an annotation.", props: { kind: e("Kind", ["instruction", "preference", "redteam"]), id: s("Annotation id") }, required: ["kind", "id"], risky: true, run: (x) => send("DELETE", `ann/item?${q(x)}`) },
  { name: "annotation_language_check", description: "Items whose language does not match what they claim.", read: true, run: () => get("ann/language") },
  { name: "export_annotations", description: "Export approved annotations as a dataset source for training.", run: () => send("POST", "ann/export") },

  // performance, network, governance, settings
  { name: "performance_report", description: "Training speed runs and the live run's throughput, step time and verdict.", read: true, run: () => get("perf") },
  { name: "run_micro_benchmark", description: "Benchmark matrix multiplication and operations on this machine.", run: () => send("POST", "perf/micro") },
  { name: "network_simulate", description: "Simulate how many peers can connect under a network type.", props: { peers: n("Peers, up to 5000"), preset: s("Network preset name"), attempts: n("Attempts"), badRelays: n("Bad relays") }, run: (x) => send("POST", "network/simulate", x) },
  { name: "network_presets", description: "The network presets for the simulation.", read: true, run: () => get("network/presets") },
  { name: "recommend_setup", description: "Recommend how to take part (receiver, adapter or full contributor) from hardware and network.", props: { hw: o("{cpuCores, ramGB, diskGB, backend:'cpu'|'webgpu'|'native', gpu?:{vramGB}}"), net: o("{nat, downMbps, upMbps}") }, required: ["hw", "net"], read: true, run: (x) => send("POST", "onboarding/recommend", x) },
  { name: "governance_status", description: "The data policy and manifests.", read: true, run: () => get("gov") },
  { name: "scan_pii", description: "Find personal data in a text and return it masked.", props: { text: s("Text") }, required: ["text"], read: true, run: (x) => send("POST", "gov/scan", x) },
];

const modelContext = () => (document as any).modelContext ?? (navigator as any).modelContext;
export const hasWebMcp = () => typeof document !== "undefined" && !!modelContext()?.registerTool;

/** Offer every tool to the browser's agent; call the returned function to take them back. */
export const registerWebMcp = (navigate: (to: string) => void) => {
  const mc = modelContext();
  if (!mc?.registerTool) return () => {};
  const ctl = new AbortController();
  const done = Promise.allSettled(TOOLS.map((t) => mc.registerTool({
    name: t.name, description: t.description,
    inputSchema: { type: "object", properties: t.props ?? {}, required: t.required ?? [] },
    annotations: { readOnlyHint: !!t.read, consequentialHint: !!t.risky },
    execute: async (input: Json = {}) => {
      for (const k of t.required ?? []) if (input[k] == null || input[k] === "") throw new Error(`missing "${k}"`); // the browser does not check the schema
      const r = await t.run(input, navigate);
      if (!t.read) void queryClient.invalidateQueries(); // pages show what the agent changed
      return out(r ?? "done");
    },
  }, { signal: ctl.signal })));
  mc.waitForToolsUntil?.(done);
  return () => ctl.abort();
};

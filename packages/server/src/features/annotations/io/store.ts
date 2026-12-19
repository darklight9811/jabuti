export const CATEGORIES = ["politica", "religiao", "raca", "povos-indigenas", "genero", "saude", "violencia", "outro"] as const;
export type Category = (typeof CATEGORIES)[number];

export interface Review {
  reviewer: string;
  verdict: "approve" | "reject";
  note: string;
}
/** What the item teaches: answer in the prompt's language (default), switch on request, keep English terms inside PT answers, read English text and answer in PT, code with PT or EN comments. */
export const BEHAVIORS = ["match", "switch", "keep-terms", "read-en-answer-pt", "code-comments"] as const;
export type Behavior = (typeof BEHAVIORS)[number];
export interface Instruction {
  id: string;
  prompt: string;
  response: string;
  author: string;
  tags: string[];
  reviews: Review[];
  status: "pending" | "approved" | "rejected";
  at: number;
  /** language of the prompt and of the response ("pt" | "en"); detected when omitted */
  lang?: string;
  responseLang?: string;
  behavior?: Behavior;
  /** id of the same item in the other language (pairing: same task, PT and EN) */
  pairOf?: string;
}
export interface Preference {
  id: string;
  prompt: string;
  a: string;
  b: string;
  chosen: "a" | "b" | "tie";
  rater: string;
  at: number;
}
export interface RedTeam {
  id: string;
  prompt: string;
  output: string;
  category: Category;
  verdict: "safe" | "unsafe" | "biased";
  notes: string;
  author: string;
  at: number;
}
export interface Db {
  instructions: Instruction[];
  preferences: Preference[];
  redteam: RedTeam[];
}

export const emptyDb = (): Db => ({ instructions: [], preferences: [], redteam: [] });
export const loadDb = async (path: string): Promise<Db> => ((await Bun.file(path).exists()) ? await Bun.file(path).json() : emptyDb());
export const saveDb = (path: string, db: Db) => Bun.write(path, JSON.stringify(db));

const id = () => crypto.randomUUID().slice(0, 8);
const need = (v: string, what: string) => {
  if (!v?.trim()) throw new Error(`${what} is required`);
  return v.trim();
};

export const addInstruction = (db: Db, x: { prompt: string; response: string; author: string; tags?: string[]; lang?: string; responseLang?: string; behavior?: Behavior; pairOf?: string }) => {
  if (x.behavior && !BEHAVIORS.includes(x.behavior)) throw new Error(`behavior must be one of ${BEHAVIORS.join(", ")}`);
  if (x.pairOf && !db.instructions.some((p) => p.id === x.pairOf)) throw new Error("pairOf: no such item");
  const i: Instruction = {
    id: id(),
    prompt: need(x.prompt, "prompt"),
    response: need(x.response, "response"),
    author: need(x.author, "author"),
    tags: x.tags ?? [],
    reviews: [],
    status: "pending",
    at: Date.now(),
    ...(x.lang ? { lang: x.lang } : {}),
    ...(x.responseLang ? { responseLang: x.responseLang } : {}),
    ...(x.behavior ? { behavior: x.behavior } : {}),
    ...(x.pairOf ? { pairOf: x.pairOf } : {}),
  };
  if (x.pairOf) db.instructions.find((p) => p.id === x.pairOf)!.pairOf ??= i.id; // pairing is symmetric
  db.instructions.push(i);
  return i;
};

/** Four-eyes rule: a reviewer cannot review their own item or review twice. `needed` agreeing reviews decide the outcome. */
export const review = (db: Db, itemId: string, r: Review, needed = 2) => {
  const it = db.instructions.find((x) => x.id === itemId);
  if (!it) throw new Error("no such item");
  need(r.reviewer, "reviewer");
  if (r.reviewer === it.author) throw new Error("authors cannot review their own items");
  if (it.reviews.some((x) => x.reviewer === r.reviewer)) throw new Error("already reviewed by you");
  it.reviews.push(r);
  if (it.reviews.filter((x) => x.verdict === "approve").length >= needed) it.status = "approved";
  else if (it.reviews.filter((x) => x.verdict === "reject").length >= needed) it.status = "rejected";
  return it;
};

export const addPreference = (db: Db, x: Omit<Preference, "id" | "at">) => {
  if (!["a", "b", "tie"].includes(x.chosen)) throw new Error("chosen must be a, b or tie");
  const p: Preference = { ...x, id: id(), at: Date.now(), prompt: need(x.prompt, "prompt"), rater: need(x.rater, "rater") };
  db.preferences.push(p);
  return p;
};

export const addRedTeam = (db: Db, x: Omit<RedTeam, "id" | "at">) => {
  if (!CATEGORIES.includes(x.category)) throw new Error(`category must be one of ${CATEGORIES.join(", ")}`);
  const r: RedTeam = { ...x, id: id(), at: Date.now(), prompt: need(x.prompt, "prompt"), author: need(x.author, "author") };
  db.redteam.push(r);
  return r;
};

/** Approved instructions as plain training text (one document, Alpaca-style template in PT-BR). */
export const exportInstructions = (db: Db) =>
  db.instructions
    .filter((i) => i.status === "approved")
    .map((i) => `### Instrução:\n${i.prompt}\n\n### Resposta:\n${i.response}\n`)
    .join("\n<|fim|>\n\n");

export const summary = (db: Db) => ({
  instructions: { total: db.instructions.length, approved: db.instructions.filter((i) => i.status === "approved").length, pending: db.instructions.filter((i) => i.status === "pending").length },
  preferences: db.preferences.length,
  redteam: CATEGORIES.map((c) => ({ category: c, total: db.redteam.filter((r) => r.category === c).length, bad: db.redteam.filter((r) => r.category === c && r.verdict !== "safe").length })),
});

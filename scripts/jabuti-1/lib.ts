// Shared pieces of the data generator: a seeded random source and the exact prompt layout the chat uses
// (apps/studio/src/features/chat/helpers/prompt.ts), so the model is trained on what it will be shown.

export type Lang = "pt" | "en";
export const LANGS: Lang[] = ["pt", "en"];

export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next() {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(a: number, b: number) {
    return a + Math.floor(this.next() * (b - a + 1));
  }
  chance(p: number) {
    return this.next() < p;
  }
  pick<T>(xs: readonly T[]): T {
    return xs[Math.floor(this.next() * xs.length)]!;
  }
  shuffle<T>(xs: readonly T[]): T[] {
    const a = [...xs];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j]!, a[i]!];
    }
    return a;
  }
  sample<T>(xs: readonly T[], n: number): T[] {
    return this.shuffle(xs).slice(0, n);
  }
  /** a hex id like the studio's ("49d7dd34") */
  hex(n = 8) {
    return Array.from({ length: n }, () => "0123456789abcdef"[this.int(0, 15)]).join("");
  }
}

/** Templates keep one phrasing back for the held-out test: training never sees the last of each list, the evaluation sees only it. */
export const phrasing = <T>(rng: Rng, xs: readonly T[], held: boolean): T => (held ? xs[xs.length - 1]! : rng.pick(xs.length > 1 ? xs.slice(0, -1) : xs));

export interface ToolDef {
  server: string;
  name: string;
  description: string;
  props: Record<string, { type?: string; description?: string; enum?: string[] }>;
  required: string[];
}

/** The tools block the chat writes: `- server.tool(arg, arg): description`, at most 12 of them. */
export const toolBlock = (tools: ToolDef[]) =>
  tools.length
    ? `### Ferramentas:\n${tools
        .slice(0, 12)
        .map((t) => `- ${t.server}.${t.name}(${Object.keys(t.props).join(", ")}): ${t.description.replace(/\s+/g, " ").slice(0, 100)}`)
        .join("\n")}\nPara usar uma ferramenta escreva <tool>{"name":"servidor.ferramenta","arguments":{}}</tool>\n\n`
    : "";

export const ctxBlock = (rows: string[]) => (rows.length ? `### Contexto:\n${rows.map((x, i) => `[${i + 1}] ${x.slice(0, 600)}`).join("\n")}\n\n` : "");

export const SYSTEM = {
  pt: ["Você é o Jabuti, um assistente pequeno e honesto. Responda em português.", "Você é o Jabuti. Use as ferramentas quando precisar e diga quando não souber."],
  en: ["You are Jabuti, a small and honest assistant. Answer in English.", "You are Jabuti. Use the tools when you need them and say so when you do not know."],
};

export type Step = { call: { name: string; arguments: object }; result: string };
export interface Turn {
  system?: string;
  context?: string[];
  tools?: ToolDef[];
  user: string;
  steps?: Step[];
  answer: string;
}

/** The whole text the model sees and writes: the prompt as the chat builds it, then its turn, each tool call followed by the result and a new "### Resposta:". */
export const render = (t: Turn) =>
  `${t.system ? `### Sistema:\n${t.system}\n\n` : ""}${ctxBlock(t.context ?? [])}${toolBlock(t.tools ?? [])}### Instrução:\n${t.user}\n\n### Resposta:\n` +
  (t.steps ?? []).map((s) => `<tool>${JSON.stringify(s.call)}</tool>\n\n### Resultado:\n${s.result.slice(0, 800)}\n\n### Resposta:\n`).join("") +
  `${t.answer}\n\n`;

/** What a studio tool returns as text: JSON indented by one space (see `out` in studio-tools.ts). */
export const out = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 1));
export const list = (xs: string[], lang: Lang) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${lang === "pt" ? "e" : "and"} ${xs.at(-1)}`);
export const fill = (tpl: string, v: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? `{${k}}`));

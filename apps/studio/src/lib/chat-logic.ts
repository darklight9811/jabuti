import type { Chat, Ctx, Msg } from "./chat-db";
import type { McpToolT } from "./mcp";

export type Settings = { model: string; n: string; temperature: string; think: boolean; thinkN: string; rag: boolean; ragSources: string[]; ragK: string; tools: boolean; toolServers: string[] };
export const DEFAULTS: Settings = { model: "latest", n: "120", temperature: "0.7", think: false, thinkN: "80", rag: false, ragSources: [], ragK: "3", tools: false, toolServers: [] };
const KEY = "jabuti-chat";
export const loadSettings = (): Settings => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return DEFAULTS; } };
export const saveSettings = (s: Settings) => localStorage.setItem(KEY, JSON.stringify(s));

/** The base prompt: who the model is and how it speaks. Edited in Settings, kept in this browser. */
const BASE = "jabuti-chat-base";
export const loadBase = () => localStorage.getItem(BASE)?.trim() ?? "";
export const saveBase = (t: string) => (t.trim() ? localStorage.setItem(BASE, t.trim()) : localStorage.removeItem(BASE));

export type Part = { text: string } | { kind: "image" | "audio"; data: string };

/** A plain language model keeps writing: cut its output where it starts a new section or turn. */
export const clean = (s: string) => s.split(/<\|fim\|>|### (?:Instrução|Resposta|Raciocínio|Contexto|Ferramentas|Resultado|Sistema)/)[0]!.trim();
/** `<think>…</think>` (models trained that way) is shown as reasoning, not as the answer. */
export const splitThink = (s: string) => {
  const m = /<think>([\s\S]*?)(?:<\/think>|$)/.exec(s);
  return m ? { reasoning: m[1]!.trim(), text: (s.slice(0, m.index) + s.slice(m.index + m[0].length)).trim() } : { reasoning: "", text: s };
};
/** The tool the model asked for: `<tool>{"name":"server.tool","arguments":{…}}</tool>`. */
export const parseCall = (s: string) => {
  const m = /<tool>([\s\S]*?)<\/tool>/.exec(s);
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]!), [server, ...rest] = String(j.name).split("."), tool = rest.join(".");
    return server && tool ? { server, tool, args: (j.arguments ?? {}) as object, raw: m[0] } : null;
  } catch { return null; }
};
/** What the model is told about its tools, in the same plain-section style as the rest of the prompt. */
export const toolBlock = (tools: { server: string; tool: McpToolT }[]) => !tools.length ? "" :
  `### Ferramentas:\n${tools.slice(0, 12).map(({ server, tool }) => `- ${server}.${tool.name}(${Object.keys((tool.inputSchema as { properties?: object } | undefined)?.properties ?? {}).join(", ")}): ${(tool.description ?? "").replace(/\s+/g, " ").slice(0, 100)}`).join("\n")}\nPara usar uma ferramenta escreva <tool>{"name":"servidor.ferramenta","arguments":{}}</tool>\n\n`;
const ctxBlock = (c: Ctx[] = []) => (c.length ? `### Contexto:\n${c.map((x, i) => `[${i + 1}] ${x.text.slice(0, 600)}`).join("\n")}\n\n` : "");

/**
 * The conversation as the format the exported annotation instructions use. Media goes in front of the text of its turn.
 * The last message must be the user's: it gets the base prompt ("### Sistema:", right before the turn so a short context window never drops it), its context and the tools, and `tail` (what the model should continue) is appended.
 */
export const partsOf = (msgs: Msg[], tools: string, tail: string, base = ""): Part[] => {
  const ok = msgs.filter((m) => !m.error), last = ok.length - 1;
  const parts = ok.flatMap((m, i): Part[] => m.role === "user"
    ? [...(m.files ?? []).map((a) => ({ kind: a.kind, data: a.data })), { text: `${i === last ? (base ? `### Sistema:\n${base}\n\n` : "") + ctxBlock(m.context) + tools : ""}### Instrução:\n${m.text}\n\n${i === last ? "" : "### Resposta:\n"}` }]
    : [{ text: `${m.text}\n\n` }]);
  const t = parts.at(-1) as { text: string };
  t.text += tail;
  return parts;
};

/** The name a model proposed, or "" when it is not a usable one (tiny models often write noise). */
export const cleanTitle = (raw: string) => {
  const t = clean(raw).split("\n")[0]!.replace(/^["'“”`#*\s-]+|["'“”`*\s.]+$/g, "").replace(/\s+/g, " ");
  const letters = [...t].filter((c) => /[\p{L}\p{N} ]/u.test(c)).length;
  return t.length >= 3 && t.length <= 60 && letters / t.length >= 0.85 ? t : "";
};

const DAY = 86_400_000;
export const groupOf = (at: number, now = Date.now()) => {
  const start = new Date(now).setHours(0, 0, 0, 0);
  return at >= start ? "Today" : at >= start - DAY ? "Yesterday" : at >= start - 7 * DAY ? "Previous 7 days" : "Older";
};
export const GROUPS = ["Today", "Yesterday", "Previous 7 days", "Older"] as const;
export const byGroup = (chats: Chat[]) => GROUPS.map((g) => [g, chats.filter((c) => groupOf(c.at) === g)] as const).filter(([, l]) => l.length);

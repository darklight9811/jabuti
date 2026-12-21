import type { Compacted, Ctx, Msg, Part } from "../domain/types";
import type { McpToolT } from "@/features/mcp/domain/schemas";

/** A plain language model keeps writing: keep its own turn, cutting where it starts a new section. Some repeat the "### Resposta:" heading first. */
export const clean = (s: string) =>
  s
    .replace(/^\s*### Resposta:/, "")
    .split(/<\|fim\|>|### (?:Instrução|Resposta|Raciocínio|Contexto|Ferramentas|Resultado|Sistema|Resumo)/)[0]!
    .trim();
/** `<think>…</think>` (models trained that way) is shown as reasoning, not as the answer. */
export const splitThink = (s: string) => {
  const m = /<think>([\s\S]*?)(?:<\/think>|$)/.exec(s);
  return m ? { reasoning: m[1]!.trim(), text: (s.slice(0, m.index) + s.slice(m.index + m[0].length)).trim() } : { reasoning: "", text: s };
};
/** The tool the model asked for: `<tool>{"name":"server.tool","arguments":{…}}</tool>`. Only in its own turn: the text it runs on with repeats the instructions, example call included. */
export const parseCall = (s: string) => {
  const m = /<tool>([\s\S]*?)<\/tool>/.exec(clean(s));
  if (!m) return null;
  try {
    const j = JSON.parse(m[1]!),
      name = String(j.name ?? "");
    return name ? { name, args: (j.arguments ?? {}) as object, raw: m[0] } : null;
  } catch {
    return null;
  }
};
/** What the model is told about its tools, in the same plain-section style as the rest of the prompt. */
export const toolBlock = (tools: { server: string; tool: McpToolT }[]) =>
  !tools.length
    ? ""
    : `### Ferramentas:\n${[...tools]
        .sort((a, b) => +(b.server === "jabuti") - +(a.server === "jabuti")) // the built-in search must always fit in the twelve a small window shows
        .slice(0, 12)
        .map(
          ({ server, tool }) =>
            `- ${server}.${tool.name}(${Object.keys((tool.inputSchema as { properties?: object } | undefined)?.properties ?? {}).join(", ")}): ${(tool.description ?? "").replace(/\s+/g, " ").slice(0, 100)}`,
        )
        .join("\n")}\nPara usar uma ferramenta escreva <tool>{"name":"servidor.ferramenta","arguments":{}}</tool>\n\n`;
const ctxBlock = (c: Ctx[] = []) => (c.length ? `### Contexto:\n${c.map((x, i) => `[${i + 1}] ${x.text.slice(0, 600)}`).join("\n")}\n\n` : "");

/**
 * The conversation as the format the exported annotation instructions use. Media goes in front of the text of its turn.
 * The last message must be the user's: it gets the base prompt ("### Sistema:", right before the turn so a short context window never drops it), its context and the tools, and `tail` (what the model should continue) is appended.
 */
export const partsOf = (msgs: Msg[], tools: string, tail: string, base = "", summary = ""): Part[] => {
  const ok = msgs.filter((m) => !m.error),
    last = ok.length - 1;
  const parts = ok.flatMap((m, i): Part[] =>
    m.role === "user"
      ? [
          ...(m.files ?? []).map((a, j) => ({ kind: a.kind, data: a.data, ...(j ? {} : { turn: true }) })),
          {
            ...(m.files?.length ? {} : { turn: true }),
            text: `${i === last ? (base ? `### Sistema:\n${base}\n\n` : "") + (summary ? `### Resumo:\n${summary}\n\n` : "") + ctxBlock(m.context) + tools : ""}### Instrução:\n${m.text}\n\n${i === last ? "" : "### Resposta:\n"}`,
          },
        ]
      : [{ text: `${m.text}\n\n` }],
  );
  const t = parts.at(-1) as { text: string };
  t.text += tail;
  return parts;
};

/** Titles are trained as "Título: …": anything else is a model rambling, and the chat keeps its first message as the name. */
export const cleanTitle = (raw: string) => {
  const t =
    /^T[íi]tulo:\s*(.+)/
      .exec(clean(raw))?.[1]
      ?.replace(/\s+/g, " ")
      .replace(/[\s.]+$/, "") ?? "";
  return t.length >= 3 && t.length <= 60 ? t : "";
};

/** A message cut to its first sentence, `max` characters at most. */
const short = (s: string, max = 100) => {
  const one = s.replace(/\s+/g, " ").trim(),
    end = /[.!?。！？](\s|$)/.exec(one),
    first = end ? one.slice(0, end.index + 1) : one;
  return first.length > max ? `${first.slice(0, max)}…` : first;
};
const lines = (msgs: Msg[], before: string) =>
  [...(before ? [before] : []), ...msgs.filter((m) => !m.error && m.text).map((m) => `${m.role === "user" ? "Usuário" : "Jabuti"}: ${short(m.text)}`)].join("\n");
/** What the model is asked when the chat is compacted. `before` is the summary of an earlier compaction. Only the end is sent when it is longer than `max` characters. */
export const compactPrompt = (msgs: Msg[], before = "", focus = "", max = 2000) =>
  `### Instrução:\nResuma esta conversa${focus ? `, com foco em ${focus}` : ""}:\n${lines(msgs, before).slice(-max)}\n\n### Resposta:\n`;
/** Summaries are trained as "Resumo: …", like titles. A model that answers otherwise is rambling: the summary is then the first sentence of each message. */
export const summaryOf = (raw: string, msgs: Msg[], before = "") => {
  const said = /^Resumo:\s*([\s\S]+)/.exec(clean(raw))?.[1]?.trim();
  return said ? { summary: said, written: true } : { summary: lines(msgs, before).slice(-1200), written: false };
};
/** Where the window goes, in tokens: estimated from characters with the ratio the last reply measured. */
export const usageOf = (msgs: Msg[], compacted: Compacted | undefined, system: string, tools: string, reply: number, ratio: number) => {
  const all = msgs.slice(compacted?.upTo ?? 0).filter((m) => !m.error),
    size = (l: Msg[]) => l.reduce((n, m) => n + m.text.length + 30, 0), // 30: the section headings around a message
    newest = all.at(-1)?.role === "user" ? 1 : 0; // while a reply is being made the last message is the one being answered
  const parts = {
    system: Math.round(system.length * ratio),
    tools: Math.round(tools.length * ratio),
    summary: Math.round((compacted?.summary.length ?? 0) * ratio),
    history: Math.round(size(all.slice(0, all.length - newest)) * ratio),
    message: newest ? Math.round((size(all.slice(-1)) + ctxBlock(all.at(-1)!.context).length) * ratio) : 0,
    reply,
  };
  return { ...parts, total: parts.system + parts.tools + parts.summary + parts.history + parts.message + parts.reply };
};

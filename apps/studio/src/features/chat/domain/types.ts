import { type } from "arktype";

export type Att = { kind: "image" | "audio"; name: string; blob: Blob; data: string }; // data: base64 of what the server reads (PNG / 8 kHz WAV)
/** Text handed to the model along with a user message: passages found in the user's data, or the result of an MCP tool the user ran. */
export type Ctx = { kind: "data" | "tool"; label: string; text: string };
/** A tool the model asked for during a reply, and what it returned. */
export type Call = { server: string; tool: string; args: unknown; result: string; isError: boolean };
export type Msg = { id: string; role: "user" | "assistant"; text: string; at: number; files?: Att[]; context?: Ctx[]; reasoning?: string; calls?: Call[]; error?: string; note?: string };
export type Compacted = { upTo: number; summary: string; written: boolean };
/** A folder of the chat list; `parent` is another folder. `closed`: shown folded. */
export type Folder = { id: string; name: string; parent?: string; closed?: boolean };
/** `parent`: the chat this one is a thread of, or the folder it is in. */
export type Chat = { id: string; title: string; at: number; msgs: Msg[]; parent?: string; titled?: boolean; compacted?: Compacted; usage?: { ratio: number; ctx: number } }; // compacted: the model gets `summary` instead of the first `upTo` messages (`written` by it, or cut from them). usage: tokens per prompt character and the window, as the last reply measured them. titled: the model (or you) already chose the name

export type Settings = {
  model: string;
  n: string;
  temperature: string;
  think: boolean;
  thinkN: string;
  rag: boolean;
  ragSources: string[];
  ragK: string;
  tools: boolean;
  code: boolean;
  toolServers: string[];
  compact: string; // how full the window gets, in percent, before the chat is compacted on its own; "off" = never
};
export const DEFAULTS: Settings = {
  model: "latest",
  n: "120",
  temperature: "0.7",
  think: false,
  thinkN: "80",
  rag: false,
  ragSources: [],
  ragK: "3",
  tools: false,
  code: false,
  toolServers: [],
  compact: "75",
};
export type Part = ({ text: string } | { kind: "image" | "audio"; data: string }) & { turn?: boolean };

export const Out = type({ text: "string", "promptTokens?": "number", "ctx?": "number", "dropped?": "number" });
export const Hits = type({ hits: type({ source: "string", file: "string", text: "string", score: "number" }).array() });
export const SUGGESTIONS = ["Oi! Tudo bem?", "O que é um jabuti?", "Resuma o que você sabe sobre os meus dados"];

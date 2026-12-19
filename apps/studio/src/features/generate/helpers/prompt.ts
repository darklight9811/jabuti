import type { Gen, Opts } from "../domain/schemas";

/** The same prompt format the chat and the annotation export use, so an instruction-tuned model answers instead of rambling on. */
export const wrap = (o: Opts) => (o.template === "instruction" ? `### Instrução:\n${o.prompt}\n\n### Resposta:\n` : o.prompt);
/** What a past generation actually sent. */
export const wrapped = (g: Gen) => wrap({ ...g.opts, prompt: g.prompt });
export const modelLabel = (m: string) => (m === "latest" ? "latest run" : m === "training" ? "run in progress" : m.replace(":", " "));

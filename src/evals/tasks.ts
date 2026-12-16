import { join } from "node:path";

/** choice: pick the best continuation (ENEM/OAB/BLUEX/ASSIN/HateBR all reduce to this). text: perplexity. prompt: human-rated. */
export type Task =
  | { id: string; kind: "choice"; items: { prompt: string; choices: string[]; answer: number }[] }
  | { id: string; kind: "text"; items: { text: string }[] }
  | { id: string; kind: "human"; items: { prompt: string }[] };

/** Every *.jsonl in `dir` is a task named after the file. Kind is inferred from the first line's fields. */
export const loadTasks = async (dir: string): Promise<Task[]> => {
  const out: Task[] = [];
  const files = (() => { try { return [...new Bun.Glob("*.jsonl").scanSync({ cwd: dir })].sort(); } catch { return []; } })(); // no folder yet = no tasks
  for (const f of files) {
    const items = (await Bun.file(join(dir, f)).text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const id = f.slice(0, -6), first = items[0] ?? {};
    if (first.choices) out.push({ id, kind: "choice", items });
    else if (first.text !== undefined) out.push({ id, kind: "text", items });
    else if (first.prompt !== undefined) out.push({ id, kind: "human", items });
  }
  return out;
};

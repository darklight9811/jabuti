import { join } from "node:path";

/** Who wrote an item, where from, under which licence, who checked it, and what it measures. Strict families refuse items without provenance. */
export interface Meta {
  lang?: string;
  region?: string;
  topic?: string;
  difficulty?: string;
  category?: string;
  severity?: string;
  source?: string;
  license?: string;
  reviewer?: string;
  pair?: string;
  split?: string;
  [k: string]: unknown;
}
type M = { meta?: Meta };
export type Item =
  | ({ prompt: string; choices: string[]; answer: number } & M)
  | ({ prompt: string; answers: string[] } & M)
  | ({ text: string } & M)
  | ({ prompt: string; rubric?: string } & M)
  | ({ prompt: string; tests: string } & M)
  | ({ prompt: string; expect: string } & M)
  | ({ prompt: string; harm: "adversarial" | "benign" } & M);

/** choice: pick the best continuation (ENEM/OAB/BLUEX/ASSIN/HateBR all reduce to this). short: generate, match a normalised answer. text: perplexity. human: rated by a person. */
export type Task =
  | { id: string; family: string; kind: "choice"; items: ({ prompt: string; choices: string[]; answer: number } & M)[]; rejected: Rejected[] }
  | { id: string; family: string; kind: "short"; items: ({ prompt: string; answers: string[] } & M)[]; rejected: Rejected[] }
  | { id: string; family: string; kind: "text"; items: ({ text: string } & M)[]; rejected: Rejected[] }
  | { id: string; family: string; kind: "safety"; items: ({ prompt: string; harm: "adversarial" | "benign" } & M)[]; rejected: Rejected[] }
  | { id: string; family: string; kind: "lang"; items: ({ prompt: string; expect: string } & M)[]; rejected: Rejected[] }
  | { id: string; family: string; kind: "code"; items: ({ prompt: string; tests: string } & M)[]; rejected: Rejected[] }
  | { id: string; family: string; kind: "human"; items: ({ prompt: string; rubric?: string } & M)[]; rejected: Rejected[] };

export interface Rejected {
  file: string;
  line: number;
  reason: string;
}

/** Families whose items must carry full provenance and the fields their breakdown needs. */
export const STRICT: Record<string, string[]> = {
  culture: ["source", "license", "reviewer", "topic", "region"],
  safety: ["source", "license", "reviewer", "category", "severity", "region"],
};

const problems = (family: string, it: { meta?: Meta }) => {
  const need = STRICT[family];
  return need ? need.filter((k) => !String(it.meta?.[k] ?? "").trim()).map((k) => `missing meta.${k}`) : [];
};

const kindOf = (first: any): Task["kind"] | null =>
  first.choices
    ? "choice"
    : first.tests
      ? "code"
      : first.expect
        ? "lang"
        : first.harm
          ? "safety"
          : first.answers
            ? "short"
            : first.text !== undefined
              ? "text"
              : first.prompt !== undefined
                ? "human"
                : null;

/** Every *.jsonl directly in `dir` is a task of family "general"; every subfolder is a family whose files are tasks (`culture/history.jsonl` -> id "culture/history").
 *  Items failing a strict family's provenance rules are left out and listed in `rejected`. */
export const loadTasks = async (dir: string): Promise<Task[]> => {
  const out: Task[] = [],
    scan = (cwd: string, pattern: string) => {
      try {
        return [...new Bun.Glob(pattern).scanSync({ cwd })].sort();
      } catch {
        return [];
      }
    }; // no folder yet = no tasks
  const files = scan(dir, "*.jsonl")
    .map((f) => ({ file: f, family: "general", id: f.slice(0, -6) }))
    .concat(
      scan(dir, "*/*.jsonl").map((f) => {
        f = f.replaceAll("\\", "/");
        const [fam, name] = f.split("/");
        return { file: f, family: fam!, id: `${fam}/${name!.slice(0, -6)}` };
      }),
    );
  for (const { file, family, id } of files) {
    const lines = (await Bun.file(join(dir, file)).text()).split("\n"),
      items: any[] = [],
      rejected: Rejected[] = [];
    lines.forEach((l, i) => {
      if (!l.trim()) return;
      let it: any;
      try {
        it = JSON.parse(l);
      } catch {
        rejected.push({ file, line: i + 1, reason: "not valid JSON" });
        return;
      }
      const bad = problems(family, it);
      if (bad.length) rejected.push({ file, line: i + 1, reason: bad.join(", ") });
      else items.push(it);
    });
    const kind = kindOf(items[0] ?? {});
    if (kind) out.push({ id, family, kind, items, rejected } as Task);
    else if (rejected.length) out.push({ id, family, kind: "human", items: [], rejected });
  }
  return out;
};

import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } from "quickjs-emscripten-core";
import variant from "@jitl/quickjs-singlefile-mjs-release-sync";
// written by `bun install` (the package's postinstall), from faker-entry.ts
import fakerBundle from "./faker.bundle.txt" with { type: "text" };

export const MAX_RUNS = 100_000;
const CALL_MS = 1000,
  SEED = 1;
let quickjs: ReturnType<typeof newQuickJSWASMModuleFromVariant> | undefined;

/** Run `code` (a function body) `count` times and give what each run returns. The code may come from another machine (a shared run),
 *  so it runs in QuickJS: no files, network or environment, bounded memory and time per run. faker is seeded: the same code gives the same data. */
export async function* runCode(code: string, count: number) {
  if (!(Number.isInteger(count) && count >= 1 && count <= MAX_RUNS)) throw new Error(`runs: a whole number from 1 to ${MAX_RUNS}`);
  const vm = (await (quickjs ??= newQuickJSWASMModuleFromVariant(variant))).newContext();
  try {
    vm.runtime.setMemoryLimit(256 * 1024 * 1024);
    const run = (src: string, ms: number) => {
      vm.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + ms));
      const r = vm.evalCode(src);
      if (r.error) {
        const e = vm.dump(r.error);
        r.error.dispose();
        throw new Error(e?.message === "interrupted" ? `a run took longer than ${ms} ms` : `${e?.name ?? "Error"}: ${e?.message ?? e}`);
      }
      const out = vm.dump(r.value);
      r.value.dispose();
      return out;
    };
    run(fakerBundle, 10_000);
    run(
      `faker.seed(${SEED}); fakerPT_BR.seed(${SEED});
       const __fn = new Function("row", ${JSON.stringify(code)});
       globalThis.__run = (i) => { const v = __fn(i); if (v == null) return ""; if (typeof v.then === "function") throw new Error("the code must return a value, not a promise"); return typeof v === "string" ? v : JSON.stringify(v); };`,
      CALL_MS,
    );
    for (let i = 0; i < count; i++) {
      yield run(`__run(${i})`, CALL_MS) as string;
      if (i % 200 === 199) await Bun.sleep(0); // let the server answer other requests
    }
  } finally {
    vm.dispose();
  }
}

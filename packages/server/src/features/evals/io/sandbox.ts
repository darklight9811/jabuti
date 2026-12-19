import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scriptCommand } from "../../../self.ts";

/** Run model-written JS plus its tests in a throwaway Bun subprocess: empty env (no tokens), temp cwd, hard wall-clock kill, output cap. Pass = exit 0.
 *  ponytail: process isolation only, not a security boundary (no network or fs namespace). Run untrusted benchmarks in a container/VM; upgrade path = docker run --network none. */
export const runSandboxed = async (code: string, tests: string, timeoutMs = 3000): Promise<{ ok: boolean; reason?: string }> => {
  const dir = mkdtempSync(join(tmpdir(), "jabuti-sbx-"));
  try {
    writeFileSync(join(dir, "main.js"), `${code}\n;\n${tests}\n`);
    const p = Bun.spawn(scriptCommand("main.js"), { cwd: dir, env: {}, stdout: "ignore", stderr: "pipe" });
    const timer = setTimeout(() => p.kill(), timeoutMs);
    const err = (await new Response(p.stderr).text()).slice(0, 300),
      code_ = await p.exited;
    clearTimeout(timer);
    return code_ === 0 ? { ok: true } : { ok: false, reason: code_ === null || p.killed ? "timeout" : err.split("\n")[0] || `exit ${code_}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** The completion may be a bare body or wrapped in a ``` fence; keep only the code. */
export const extractCode = (out: string) => out.match(/```(?:\w+)?\n([\s\S]*?)```/)?.[1] ?? out;

// How this program starts another copy of itself. From source that is Bun running a file; the downloadable
// executable is not the `bun` command, so it takes subcommands instead (scripts/standalone.ts).
import { fileURLToPath } from "node:url";

/** `cli.ts`, ready for its arguments. */
export const cliCommand = () => (Bun.isStandaloneExecutable ? [process.execPath] : [process.execPath, fileURLToPath(new URL("./cli.ts", import.meta.url))]);
/** Run a plain JavaScript file in its own process. */
export const scriptCommand = (file: string) => (Bun.isStandaloneExecutable ? [process.execPath, "sandbox", file] : [process.execPath, file]);

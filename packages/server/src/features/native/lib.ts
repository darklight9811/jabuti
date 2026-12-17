import { existsSync } from "node:fs";

/** Where the Rust library lives: `JABUTI_NATIVE`, else a local build (`bun run build:native`), else the prebuilt one `bun run fetch:native` downloads into `native/bin/`. */
const file = process.platform === "win32" ? "jabuti_native.dll" : process.platform === "darwin" ? "libjabuti_native.dylib" : "libjabuti_native.so";
const at = (rel: string) => new URL(`../../../../../native/${rel}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
export const prebuiltName = `${process.platform}-${process.arch}-${file}`;
export const libPath = () => process.env.JABUTI_NATIVE ?? (existsSync(at(`target/release/${file}`)) ? at(`target/release/${file}`) : at(`bin/${prebuiltName}`));
export const libBuilt = () => existsSync(libPath());

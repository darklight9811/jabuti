import { existsSync } from "node:fs";

/** Where the Rust library (`native/`, built with `bun run build:native`) lives. `JABUTI_NATIVE` points at another copy. */
const file = process.platform === "win32" ? "jabuti_native.dll" : process.platform === "darwin" ? "libjabuti_native.dylib" : "libjabuti_native.so";
export const libPath = () => process.env.JABUTI_NATIVE ?? new URL(`../../../../../native/target/release/${file}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
export const libBuilt = () => existsSync(libPath());

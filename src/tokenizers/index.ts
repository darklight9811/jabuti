import { register } from "./registry.ts";
import { bytes } from "./text/bytes.ts";

register(bytes);

export * from "./tokenizer.ts";
export { register, get, list } from "./registry.ts";

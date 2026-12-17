import { type } from "arktype";

export const StorageList = type({ keys: "string[]", empty: "boolean" });
export const Steps = type({ step: "string", text: "string" }).array();

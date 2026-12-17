import { type } from "arktype";

export const Ratios = type({ targets: "Record<string, number> | null", realized: "Record<string, number>" });
/** Languages a source can be tagged with, and the ones a mixture can set a target ratio for. */
export const LANGS = ["pt", "en", "code", "parallel", "other"];
export const TARGET_LANGS = ["pt", "en", "code", "parallel"];

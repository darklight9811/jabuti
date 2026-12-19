import { KINDS, type Model } from "../domain/schemas";

/** 7920 -> "8K", 1.2e6 -> "1.2M". */
export const count = (n: number | null) => (n == null ? "–" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(0)}K` : String(n));
/** What to tell the user before a model file is deleted. */
export const deleteWarning = (m: Model) =>
  m.kind === "base" && m.usedBy.length ? `Delete base model "${m.name}"? Adapters made on it (${m.usedBy.join(", ")}) will stop working.` : `Delete ${KINDS[m.kind]} "${m.name}"? Its file is removed.`;
/** The name a model has in requests: run:<n>, base:<n> or adapter:<n>. */
export const modelRef = (m: Pick<Model, "kind" | "name">) => `${m.kind}:${m.name}`;

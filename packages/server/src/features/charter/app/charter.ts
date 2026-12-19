// ================= licence compatibility =================
/** ASSUMPTION-LEVEL matrix (a draft for legal review, not advice): can material under `input` licence be used to train a model released under `out`? */
const PERMISSIVE = ["CC0-1.0", "MIT", "Apache-2.0", "BSD-3-Clause", "CC-BY-4.0", "public-domain"];
const SHARE_ALIKE = ["CC-BY-SA-4.0", "GPL-3.0", "AGPL-3.0"];
const NON_COMMERCIAL = ["CC-BY-NC-4.0", "CC-BY-NC-SA-4.0", "CC-BY-NC-ND-4.0"];
export interface Finding {
  source: string;
  license: string;
  level: "ok" | "warn" | "block";
  why: string;
}
export const checkLicences = (inputs: { id: string; license?: string; kind?: "data" | "base" }[], out: { license: string; commercialUse: boolean }) => {
  const f: Finding[] = [];
  for (const s of inputs) {
    const l = s.license ?? "(none)",
      add = (level: Finding["level"], why: string) => f.push({ source: s.id, license: l, level, why });
    if (!s.license) add("block", "no licence recorded: provenance missing, cannot be used");
    else if (PERMISSIVE.includes(s.license)) add("ok", "permissive: keep attribution in the model card");
    else if (SHARE_ALIKE.includes(s.license))
      add(out.license === s.license ? "ok" : "warn", out.license === s.license ? "share-alike satisfied" : "share-alike: whether model weights are derivative works is unsettled; needs legal review");
    else if (NON_COMMERCIAL.includes(s.license))
      add(out.commercialUse ? "block" : "warn", out.commercialUse ? "non-commercial licence conflicts with commercial use of the model" : "allowed for a non-commercial release only");
    else if (/llama|gemma|openrail|rail/i.test(s.license))
      add(s.kind === "base" ? "warn" : "ok", s.kind === "base" ? "base-model terms flow down (acceptable-use, naming, size limits): the model must carry them" : "custom terms: read them");
    else add("warn", "unrecognised licence: needs review");
  }
  return { ok: !f.some((x) => x.level === "block"), findings: f };
};

// ================= release gate =================
export interface ReleaseRecord {
  ref: string;
  type: "nightly" | "stable" | "emergency";
  version: string;
  gatesPassed: string[];
  card?: { gaps: string[] };
  licences?: { ok: boolean };
}
export const REQUIRED_GATES = ["evals", "safety", "culture", "regression"];
/** Everything a stable release needs before it is published. Nightly builds are allowed with fewer checks but are labelled experimental. */
export const releaseBlockers = (r: ReleaseRecord) => {
  const b: string[] = [];
  if (r.type === "nightly") return b;
  for (const g of REQUIRED_GATES) if (r.type === "stable" && !r.gatesPassed.includes(g)) b.push(`gate not passed: ${g}`);
  if (r.type === "stable" && !r.card) b.push("model card missing");
  if (r.card?.gaps.length && r.type === "stable") b.push(`model card has gaps: ${r.card.gaps.join(", ")}`);
  if (r.type === "stable" && !r.licences?.ok) b.push("licence compatibility check missing or failing");
  return b;
};

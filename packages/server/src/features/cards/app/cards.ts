import { sha256 } from "../../governance/index.ts";

/** Everything a card is generated from. Slices fill it through their own APIs; the generator never reads internals, never calls a network or a model. Missing data becomes a gap, never invented text. */
export interface ReleaseInput {
  identity?: {
    name: string;
    version: string;
    type: "nightly" | "stable" | "emergency";
    manifestHash: string;
    base?: { name: string; license: string; hash: string };
    adapterBaseHash?: string;
    tokenizer?: { id: string; hash: string };
    params?: number;
    contextLength?: number;
    precision?: string;
  };
  authored?: { intendedUse?: string; outOfScope?: string; limitations?: string; failureModes?: string; reviewed?: boolean };
  training?: {
    steps: number;
    tokens: number;
    mixture: { source: string; lang?: string; share: number; realized?: number }[];
    hyper?: Record<string, number | string>;
    strategy?: string;
    nodes?: Record<string, number> /* role -> count */;
    computeHours?: number;
    kWh?: number;
    gridGCo2PerKWh?: number;
    wallClockHours?: number;
  };
  evals?: { suite: string; version: string; datasetHash: string; score: number; ci?: [number, number]; base?: number; previous?: number; breakdown?: Record<string, number>; contamination?: string }[];
  safety?: {
    attackSuccessRate?: number;
    overRefusalRate?: number;
    byCategory?: Record<string, { asr: number; overRefusal: number }>;
    findings?: string[];
    mitigations?: string[];
    residual?: string[];
    /** never rendered */ restrictedItems?: string[];
  };
  licences?: { weights: string; acceptableUse: string; compatible: boolean; attribution?: string[] };
  governance?: { approvals: { node: string; at: number }[]; gates: string[]; contact: string; deletionUrl?: string; /** never rendered */ nodeIds?: string[] };
  repro?: { seed: number; codeVersion: string; jobHash: string; evalCommand: string };
  datasheets?: string[]; // ids of the datasheets of the mixtures used
}

export interface Card {
  schema: "jabuti.card/1";
  release: Record<string, unknown>;
  sections: Record<string, unknown>;
  gaps: string[];
  needsReview: string[];
  hash: string;
}
export const REQUIRED: Record<"nightly" | "stable" | "emergency", string[]> = {
  nightly: ["identity"],
  emergency: ["identity", "governance"],
  stable: ["identity", "authored", "training", "evals", "safety", "licences", "governance", "repro"],
};
const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

/** Pure and deterministic: same input, byte-identical card. Node identifiers and restricted items are dropped here, not hidden later. */
export const buildCard = (r: ReleaseInput): Card => {
  const type = r.identity?.type ?? "nightly",
    gaps: string[] = [],
    review: string[] = [];
  for (const k of REQUIRED[type]) if (!r[k as keyof ReleaseInput]) gaps.push(k);
  const a = r.authored;
  if (a) {
    for (const k of ["intendedUse", "outOfScope", "limitations", "failureModes"] as const) if (!a[k]) gaps.push(`authored.${k}`);
    if (!a.reviewed) review.push("authored");
  }
  if (r.evals && !r.evals.some((e) => /culture/.test(e.suite))) gaps.push("evals.culture");
  if (r.safety && r.safety.attackSuccessRate === undefined) gaps.push("safety.attackSuccessRate");
  const t = r.training,
    co2 = t?.kWh !== undefined && t.gridGCo2PerKWh !== undefined ? round((t.kWh * t.gridGCo2PerKWh) / 1000, 2) : undefined;
  if (t && t.kWh === undefined) gaps.push("training.energy");
  const evals = (r.evals ?? []).map((e) => ({
    suite: e.suite,
    version: e.version,
    datasetHash: e.datasetHash,
    score: round(e.score),
    ci: e.ci,
    vsBase: e.base === undefined ? undefined : round(e.score - e.base),
    vsPrevious: e.previous === undefined ? undefined : round(e.score - e.previous),
    regression: e.previous !== undefined && e.score < e.previous - 1e-9,
    breakdown: e.breakdown,
    contamination: e.contamination ?? "not assessed",
  }));
  const s = r.safety && {
    attackSuccessRate: r.safety.attackSuccessRate,
    overRefusalRate: r.safety.overRefusalRate,
    byCategory: r.safety.byCategory,
    findings: r.safety.findings,
    mitigations: r.safety.mitigations,
    residual: r.safety.residual,
  }; // restrictedItems deliberately absent
  const g = r.governance && {
    approvals: r.governance.approvals.length,
    approvedAt: r.governance.approvals.map((x) => x.at).sort(),
    gates: r.governance.gates,
    contact: r.governance.contact,
    deletionUrl: r.governance.deletionUrl,
  }; // approver node ids deliberately absent
  const sections: Record<string, unknown> = {
    identity: r.identity,
    authored: a && { ...a, reviewed: undefined },
    training: t && { ...t, co2Kg: co2, nodes: t.nodes, mixture: t.mixture.map((m) => ({ ...m, share: round(m.share), realized: m.realized === undefined ? undefined : round(m.realized) })) },
    evaluation: evals,
    safety: s,
    licences: r.licences,
    governance: g,
    reproducibility: r.repro,
    datasheets: r.datasheets ?? [],
  };
  const body = JSON.stringify({ sections, gaps: gaps.sort(), review });
  return {
    schema: "jabuti.card/1",
    release: { name: r.identity?.name, version: r.identity?.version, type },
    sections: JSON.parse(body).sections,
    gaps: gaps.sort(),
    needsReview: review,
    hash: sha256(body),
  };
};
/** The release pipeline calls this: stable releases are refused with gaps or unreviewed authored fields. */
export const cardBlockers = (c: Card) => (c.release.type === "stable" ? [...c.gaps.map((g) => `missing: ${g}`), ...c.needsReview.map((n) => `needs review: ${n}`)] : []);

// ---------------- rendering (PT and EN share data, only prose differs) ----------------
const T = {
  en: {
    identity: "Identity",
    authored: "Intended use and limits",
    training: "Training",
    evaluation: "Evaluation",
    safety: "Safety",
    licences: "Licences and terms",
    governance: "Governance",
    reproducibility: "Reproducibility",
    datasheets: "Datasheets",
    gaps: "Missing information",
    review: "Needs review",
    intended: "Intended use",
    out: "Out of scope",
    limits: "Limitations",
    fails: "Known failure modes",
    mix: "Data mixture (target / realized)",
    score: "score",
    base: "vs base",
    prev: "vs previous",
    reg: "REGRESSION",
    asr: "Attack success rate",
    over: "Over-refusal rate",
    nodes: "Contributing nodes by role",
    co2: "CO2 estimate (kg, stated grid intensity)",
    appr: "Quorum approvals",
    contact: "Report problems",
    none: "none",
  },
  pt: {
    identity: "Identidade",
    authored: "Uso pretendido e limites",
    training: "Treinamento",
    evaluation: "Avaliação",
    safety: "Segurança",
    licences: "Licenças e termos",
    governance: "Governança",
    reproducibility: "Reprodutibilidade",
    datasheets: "Fichas de dados",
    gaps: "Informações ausentes",
    review: "Precisa de revisão",
    intended: "Uso pretendido",
    out: "Fora do escopo",
    limits: "Limitações",
    fails: "Modos de falha conhecidos",
    mix: "Mistura de dados (alvo / realizado)",
    score: "nota",
    base: "vs base",
    prev: "vs anterior",
    reg: "REGRESSÃO",
    asr: "Taxa de sucesso de ataque",
    over: "Taxa de recusa excessiva",
    nodes: "Nós contribuintes por papel",
    co2: "Estimativa de CO2 (kg, intensidade da rede informada)",
    appr: "Aprovações do quórum",
    contact: "Reportar problemas",
    none: "nenhum",
  },
} as const;
const pct = (x: unknown) => (typeof x === "number" ? (x * 100).toFixed(1) + "%" : "n/a");
export const renderCard = (c: Card, lang: "en" | "pt" = "en") => {
  const w = T[lang],
    S = c.sections as any,
    L: string[] = [`# ${c.release.name ?? "?"} ${c.release.version ?? ""} (${c.release.type})`, ""];
  if (c.gaps.length) L.push(`## ${w.gaps}`, ...c.gaps.map((g) => `- ${g}`), "");
  if (c.needsReview.length) L.push(`## ${w.review}`, ...c.needsReview.map((g) => `- ${g}`), "");
  if (S.identity)
    L.push(
      `## ${w.identity}`,
      ...Object.entries(S.identity)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `- ${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`),
      "",
    );
  if (S.authored)
    L.push(
      `## ${w.authored}`,
      `- ${w.intended}: ${S.authored.intendedUse ?? "?"}`,
      `- ${w.out}: ${S.authored.outOfScope ?? "?"}`,
      `- ${w.limits}: ${S.authored.limitations ?? "?"}`,
      `- ${w.fails}: ${S.authored.failureModes ?? "?"}`,
      "",
    );
  if (S.training)
    L.push(
      `## ${w.training}`,
      `- steps: ${S.training.steps}, tokens: ${S.training.tokens}, strategy: ${S.training.strategy ?? "?"}`,
      `- ${w.nodes}: ${JSON.stringify(S.training.nodes ?? {})}`,
      `- kWh: ${S.training.kWh ?? "?"}, ${w.co2}: ${S.training.co2Kg ?? "?"}`,
      `### ${w.mix}`,
      ...S.training.mixture.map((m: any) => `- ${m.source}${m.lang ? ` (${m.lang})` : ""}: ${pct(m.share)} / ${pct(m.realized)}`),
      "",
    );
  if (S.evaluation?.length)
    L.push(
      `## ${w.evaluation}`,
      ...S.evaluation.map(
        (e: any) =>
          `- ${e.suite} v${e.version} [${e.datasetHash.slice(0, 8)}]: ${w.score} ${e.score}${e.ci ? ` (CI ${e.ci[0]}–${e.ci[1]})` : ""}, ${w.base} ${e.vsBase ?? "n/a"}, ${w.prev} ${e.vsPrevious ?? "n/a"}${e.regression ? ` ⚠ ${w.reg}` : ""}${
            e.breakdown
              ? ` — ${Object.entries(e.breakdown)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(", ")}`
              : ""
          }`,
      ),
      "",
    );
  if (S.safety) L.push(`## ${w.safety}`, `- ${w.asr}: ${pct(S.safety.attackSuccessRate)}, ${w.over}: ${pct(S.safety.overRefusalRate)}`, ...(S.safety.findings ?? []).map((f: string) => `- ${f}`), "");
  if (S.licences) L.push(`## ${w.licences}`, `- weights: ${S.licences.weights}, use: ${S.licences.acceptableUse}, compatible: ${S.licences.compatible}`, "");
  if (S.governance) L.push(`## ${w.governance}`, `- ${w.appr}: ${S.governance.approvals}, gates: ${S.governance.gates.join(", ") || w.none}`, `- ${w.contact}: ${S.governance.contact}`, "");
  if (S.reproducibility)
    L.push(`## ${w.reproducibility}`, `- seed ${S.reproducibility.seed}, code ${S.reproducibility.codeVersion}, job ${S.reproducibility.jobHash}`, `- \`${S.reproducibility.evalCommand}\``, "");
  if (S.datasheets.length) L.push(`## ${w.datasheets}`, ...S.datasheets.map((d: string) => `- ${d}`), "");
  L.push(`card hash: ${c.hash}`);
  return L.join("\n");
};
/** Hugging Face model card front matter (the rest is the Markdown above). */
export const hfFrontMatter = (c: Card) => {
  const S = c.sections as any;
  return ["---", `license: ${S.licences?.weights ?? "other"}`, "language:", "- pt", "- en", `base_model: ${S.identity?.base?.name ?? ""}`, "tags:", "- jabuti", "---"].join("\n");
};
/** What changed between two cards, for the studio diff view. */
export const diffCards = (a: Card, b: Card) => {
  const out: { path: string; from: unknown; to: unknown }[] = [],
    walk = (p: string, x: any, y: any) => {
      if (JSON.stringify(x) === JSON.stringify(y)) return;
      if (x && y && typeof x === "object" && typeof y === "object" && !Array.isArray(x) && !Array.isArray(y))
        for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(`${p}.${k}`, x[k], y[k]);
      else out.push({ path: p.slice(1), from: x, to: y });
    };
  walk("", a.sections, b.sections);
  return out;
};
/** Verify what a receiver got against the card hash published with the release. */
export const cardIntact = (c: Card) => {
  const { hash, ...rest } = c;
  return sha256(JSON.stringify({ sections: rest.sections, gaps: rest.gaps, review: rest.needsReview })) === hash;
};

// ---------------- datasheets ----------------
export interface DatasheetInput {
  id: string;
  motivation?: string;
  sources: { id: string; license?: string; origin?: string; lang?: string; region?: string; samples: number; tokens: number }[];
  collection?: string;
  preprocessing?: { dedupRemoved?: number; filtered?: number; piiRedacted?: number; piiDropped?: number };
  uses?: string;
  misuses?: string;
  terms?: string;
  maintenance?: string;
  deletion?: string;
}
export const buildDatasheet = (d: DatasheetInput) => {
  const total = d.sources.reduce((s, x) => s + x.tokens, 0) || 1,
    by = (k: "lang" | "region") => {
      const m: Record<string, number> = {};
      for (const s of d.sources) m[s[k] ?? "unknown"] = (m[s[k] ?? "unknown"] ?? 0) + s.tokens / total;
      return Object.fromEntries(Object.entries(m).map(([a, b]) => [a, round(b)]));
    };
  const gaps = (["motivation", "collection", "uses", "misuses", "terms", "maintenance", "deletion"] as const).filter((k) => !d[k]).concat(d.preprocessing ? [] : ["preprocessing" as never]);
  const regions = by("region"),
    skew = Object.entries(regions)
      .filter(([, v]) => v > 0.5)
      .map(([k]) => k);
  return {
    id: d.id,
    composition: {
      sources: d.sources.length,
      samples: d.sources.reduce((s, x) => s + x.samples, 0),
      tokens: total === 1 && !d.sources.length ? 0 : d.sources.reduce((s, x) => s + x.tokens, 0),
      byLanguage: by("lang"),
      byRegion: regions,
      licences: [...new Set(d.sources.map((s) => s.license ?? "(none)"))].sort(),
    },
    biasNotes: [...skew.map((r) => `over half of the tokens come from region "${r}"`), ...(regions.unknown ? [`${(regions.unknown * 100).toFixed(0)}% of the tokens have no region metadata`] : [])],
    preprocessing: d.preprocessing,
    motivation: d.motivation,
    collection: d.collection,
    uses: d.uses,
    misuses: d.misuses,
    terms: d.terms,
    maintenance: d.maintenance,
    deletion: d.deletion,
    gaps,
  };
};

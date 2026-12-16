import { sha256, sign, verify, type Identity } from "../governance/index.ts";
import type { Nat } from "../network/index.ts";
import { acceptJob, type SignedJob } from "../root/index.ts";

export type Lang = "en" | "pt";
export const STEPS = ["welcome", "identity", "terms", "check", "limits", "data", "join", "first", "done"] as const;
export type Step = (typeof STEPS)[number];
/** Every user-visible string in both languages; a test fails if one is missing. */
export const T: Record<string, Record<Lang, string>> = {
  welcome: { en: "Welcome. A node trains a shared Brazilian model with other people's computers. Only model updates leave your machine; your files never do unless you choose to contribute data.", pt: "Bem-vindo. Um nó treina um modelo brasileiro compartilhado com os computadores de outras pessoas. Só atualizações do modelo saem da sua máquina; seus arquivos nunca saem, a menos que você escolha contribuir com dados." },
  modes: { en: "Pick a mode: receiver (use the model), contributor (lend compute), or contributor + data.", pt: "Escolha um modo: receptor (usar o modelo), contribuidor (emprestar computação) ou contribuidor + dados." },
  identity: { en: "A secret key is created on this computer. It is your identity: keep a backup. If you lose it, nobody can recover it for you (unless you register a recovery key).", pt: "Uma chave secreta é criada neste computador. Ela é sua identidade: guarde uma cópia. Se perdê-la, ninguém consegue recuperá-la (a menos que você registre uma chave de recuperação)." },
  terms: { en: "Read and accept the contributor terms, acceptable-use policy and privacy notice (drafts pending legal review).", pt: "Leia e aceite os termos de contribuição, a política de uso aceitável e o aviso de privacidade (rascunhos aguardando revisão jurídica)." },
  check: { en: "We check your hardware and connection and suggest a role. We will not promise more than your machine can do.", pt: "Verificamos seu hardware e sua conexão e sugerimos um papel. Não prometemos mais do que sua máquina consegue fazer." },
  limits: { en: "Set your limits: CPU/GPU share, memory, bandwidth, monthly data, hours, only on power, only when idle. Defaults are conservative.", pt: "Defina seus limites: uso de CPU/GPU, memória, banda, dados por mês, horários, só na tomada, só quando ociosa. Os padrões são conservadores." },
  data: { en: "Optional: share data. You see exactly what will be shared, PII is removed locally first, and nothing leaves before you confirm each source.", pt: "Opcional: compartilhar dados. Você vê exatamente o que será compartilhado, dados pessoais são removidos localmente antes, e nada sai sem você confirmar cada fonte." },
  join: { en: "Connecting to your sponsor, checking signatures and hashes of the job and model.", pt: "Conectando ao seu patrocinador e verificando assinaturas e hashes da tarefa e do modelo." },
  first: { en: "Running a small verified task so you can see your first contribution.", pt: "Executando uma pequena tarefa verificada para você ver sua primeira contribuição." },
  done: { en: "Done. You can pause or leave at any time, rotate your key, request data deletion, and report problems from the dashboard.", pt: "Pronto. Você pode pausar ou sair a qualquer momento, trocar sua chave, pedir a remoção de dados e relatar problemas no painel." },
  "rec.receiver": { en: "Your machine is better used as a receiver (use the model).", pt: "Sua máquina é mais útil como receptor (usar o modelo)." },
  "rec.adapter": { en: "Contributor with adapters only: small updates suit your hardware.", pt: "Contribuidor apenas com adaptadores: atualizações pequenas combinam com seu hardware." },
  "rec.full": { en: "Contributor: your hardware can train full model shards.", pt: "Contribuidor: seu hardware consegue treinar fatias completas do modelo." },
  "rec.relay": { en: "Needs a relay: your network blocks direct connections, traffic will go through a volunteer relay.", pt: "Precisa de relay: sua rede bloqueia conexões diretas, o tráfego passará por um relay voluntário." },
  "rec.refuse": { en: "Terms declined: you cannot join.", pt: "Termos recusados: você não pode entrar." },
};
export const t = (k: string, l: Lang) => T[k]?.[l] ?? `?${k}`;

// ---------------- terms ----------------
export const TERMS_VERSION = "2026-01-draft";
export interface Consents { compute: boolean; data: boolean; publicCredit: boolean; relay: boolean }
export interface Acceptance { node: string; termsVersion: string; consents: Consents; at: number; sig: string }
const aMsg = (a: Omit<Acceptance, "sig">) => `jabuti-terms|${a.node}|${a.termsVersion}|${JSON.stringify(a.consents)}|${a.at}`;
export const acceptTerms = async (id: Identity, node: string, consents: Consents, version = TERMS_VERSION, at = Date.now()): Promise<Acceptance> => { const a = { node, termsVersion: version, consents, at }; return { ...a, sig: await sign(id, aMsg(a)) }; };
export const validAcceptance = async (a: Acceptance | undefined, key: string, current = TERMS_VERSION) => !!a && a.termsVersion === current && (await verify(key, aMsg(a), a.sig).catch(() => false)); // re-required whenever the terms version changes

// ---------------- hardware + network -> recommendation ----------------
export interface Hardware { cpuCores: number; ramGB: number; diskGB: number; gpu?: { vramGB: number; webgpu?: boolean }; backend: "cpu" | "webgpu" | "native"; benchMs?: number /* time of the short benchmark step */ }
export interface Net { nat: Nat; downMbps: number; upMbps: number }
export interface Recommendation { role: "receiver" | "contributor"; mode: "receiver" | "adapter" | "full"; relayNeeded: boolean; relayCapable: boolean; monthlyGB: number; notes: string[] }
export const recommend = (hw: Hardware, net: Net): Recommendation => {
  const score = hw.cpuCores * 1 + hw.ramGB * 0.5 + (hw.gpu ? hw.gpu.vramGB * 2 : 0) + (hw.benchMs !== undefined ? Math.max(0, 20 - hw.benchMs / 100) : 0);
  const notes: string[] = [];
  const relayNeeded = ["symmetric", "cgnat", "udp-blocked", "fw-443"].includes(net.nat), relayCapable = net.nat === "open" && net.upMbps >= 20;
  let mode: Recommendation["mode"] = score >= 24 ? "full" : score >= 8 ? "adapter" : "receiver";
  if (hw.ramGB < 2 || hw.diskGB < 5) { mode = "receiver"; notes.push("rec.receiver"); }
  else if (net.upMbps < 1) { mode = "receiver"; notes.push("rec.receiver"); } else notes.push(mode === "full" ? "rec.full" : mode === "adapter" ? "rec.adapter" : "rec.receiver");
  if (relayNeeded) notes.push("rec.relay");
  const monthlyGB = mode === "receiver" ? 1 : Math.round(Math.min(net.upMbps, 100) * 0.05 * 24 * 30 / 8 * (mode === "full" ? 0.3 : 0.05)); // rough: hours of exchange x delta size; documented estimate
  return { role: mode === "receiver" ? "receiver" : "contributor", mode, relayNeeded, relayCapable, monthlyGB, notes };
};

// ---------------- limits and schedule ----------------
export interface Limits { cpuPct: number; gpuPct: number; memGB: number; mbps: number; monthlyGB: number; hours?: [number, number]; onlyOnPower: boolean; onlyWhenIdle: boolean; paused: boolean }
export const defaultLimits: Limits = { cpuPct: 25, gpuPct: 25, memGB: 2, mbps: 5, monthlyGB: 20, onlyOnPower: true, onlyWhenIdle: true, paused: false }; // conservative
export const allowedNow = (l: Limits, ctx: { hour: number; onBattery: boolean; idle: boolean; usedGB: number }) => {
  if (l.paused) return { ok: false, why: "paused" };
  if (l.onlyOnPower && ctx.onBattery) return { ok: false, why: "on battery" };
  if (l.onlyWhenIdle && !ctx.idle) return { ok: false, why: "machine in use" };
  if (l.hours && !(l.hours[0] <= l.hours[1] ? ctx.hour >= l.hours[0] && ctx.hour < l.hours[1] : ctx.hour >= l.hours[0] || ctx.hour < l.hours[1])) return { ok: false, why: "outside hours" };
  if (ctx.usedGB >= l.monthlyGB) return { ok: false, why: "monthly data cap reached" };
  return { ok: true, why: "" };
};

// ---------------- the flow ----------------
export interface State { step: Step; lang: Lang; mode?: "receiver" | "contributor" | "contributor+data"; node?: string; identity?: boolean; acceptance?: Acceptance; rec?: Recommendation; limits: Limits; sources: { id: string; license?: string; confirmed: boolean; pii: number }[]; joined?: { role: string; parent: string }; first?: { ok: boolean; samples: number }; declined?: boolean }
export class Flow {
  s: State;
  constructor(lang: Lang = "en") { this.s = { step: "welcome", lang, limits: { ...defaultLimits }, sources: [] }; }
  private at(i: Step) { if (STEPS.indexOf(this.s.step) < STEPS.indexOf(i)) throw new Error(`finish "${this.s.step}" first`); }
  private go(next: Step) { if (STEPS.indexOf(next) > STEPS.indexOf(this.s.step)) this.s.step = next; }
  text() { return t(this.s.step, this.s.lang); }
  chooseMode(m: NonNullable<State["mode"]>) { this.s.mode = m; this.go("identity"); }
  identity(node: string) { this.at("identity"); this.s.node = node; this.s.identity = true; this.go("terms"); }
  async terms(a: Acceptance, key: string) {
    this.at("terms");
    if (!(await validAcceptance(a, key))) throw new Error("terms acceptance missing, invalid, or for an old version");
    if (!a.consents.compute && !a.consents.data) { this.s.declined = true; throw new Error(t("rec.refuse", this.s.lang)); }
    this.s.acceptance = a; this.go("check");
  }
  check(hw: Hardware, net: Net) { this.at("check"); this.s.rec = recommend(hw, net); if (this.s.mode !== "receiver" && this.s.rec.mode === "receiver") this.s.mode = "receiver"; this.go("limits"); return this.s.rec; } // never over-promise: weak hardware gets receiver-only
  limits(l: Partial<Limits>) { this.at("limits"); this.s.limits = { ...this.s.limits, ...l }; this.go("data"); }
  /** Data sources need a per-source confirmation after the local PII preview; nothing is "shared" until then. */
  addSource(id: string, license: string | undefined, pii: number) { this.at("data"); this.s.sources.push({ id, license, confirmed: false, pii }); }
  confirmSource(id: string) { const x = this.s.sources.find((y) => y.id === id); if (!x) throw new Error("unknown source"); if (!x.license) throw new Error("set a licence for this source first"); x.confirmed = true; }
  shared() { return this.s.sources.filter((x) => x.confirmed).map((x) => x.id); }
  skipData() { this.at("data"); this.go("join"); }
  nextFromData() { this.at("data"); this.go("join"); }
  /** Join refuses anything unsigned: the node only runs declarative jobs signed by a trusted root. */
  async join(job: SignedJob, trusted: string[], role: string, parent: string) { this.at("join"); await acceptJob(job, trusted); this.s.joined = { role, parent }; this.go("first"); }
  firstContribution(r: { ok: boolean; samples: number }) { this.at("first"); this.s.first = r; if (r.ok) this.go("done"); }
}

// ---------------- leave and delete, funnel ----------------
/** What a one-click leave does; the caller executes the list. Deletion also files the data-rights request. */
export const leavePlan = (o: { deleteKeys: boolean; deleteData: boolean; node: string }) => [
  { do: "stop jobs and close connections" }, { do: "end sponsorship and notify the sponsor" },
  ...(o.deleteKeys ? [{ do: "securely delete the local key (irreversible, identity is lost)" }] : [{ do: "keep the encrypted key file" }]),
  ...(o.deleteData ? [{ do: "delete caches and contributed data from this machine" }, { do: "file a data-deletion request (LGPD)", request: { kind: "delete" as const, subject: o.node } }] : []),
];
export type Stage = "invited" | "installed" | "joined" | "first" | "d7" | "d30";
/** Funnel without personal data: counts per stage, and the most common stop reasons. */
export const funnel = (evs: { id: string; stage: Stage; failure?: string }[]) => { const by = new Map<Stage, Set<string>>(); const why = new Map<string, number>(); for (const e of evs) { (by.get(e.stage) ?? by.set(e.stage, new Set()).get(e.stage)!).add(e.id); if (e.failure) why.set(e.failure, (why.get(e.failure) ?? 0) + 1); } const order: Stage[] = ["invited", "installed", "joined", "first", "d7", "d30"]; return { stages: order.map((s) => ({ stage: s, n: by.get(s)?.size ?? 0 })), reasons: [...why].sort((a, b) => b[1] - a[1]).map(([reason, n]) => ({ reason, n })) }; };
export const diagnosticsBundle = (o: Record<string, unknown>) => JSON.parse(JSON.stringify(o, (k, v) => (/key|secret|token|password|path|email|ip/i.test(k) ? "[redacted]" : v))); // redacted before leaving the machine
export const hashOf = sha256;

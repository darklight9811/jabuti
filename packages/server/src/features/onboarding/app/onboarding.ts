import type { Nat } from "../../network/index.ts";

export type Lang = "en" | "pt";
export const STEPS = ["welcome", "check", "limits", "data", "join", "first", "done"] as const;
export type Step = (typeof STEPS)[number];
/** Every user-visible string in both languages; a test fails if one is missing. */
export const T: Record<string, Record<Lang, string>> = {
  welcome: {
    en: "Welcome. A node trains a shared Brazilian model with other people's computers. Only model updates leave your machine; your files never do unless you choose to contribute data.",
    pt: "Bem-vindo. Um nó treina um modelo brasileiro compartilhado com os computadores de outras pessoas. Só atualizações do modelo saem da sua máquina; seus arquivos nunca saem, a menos que você escolha contribuir com dados.",
  },
  modes: {
    en: "Pick a mode: receiver (use the model), contributor (lend compute), or contributor + data.",
    pt: "Escolha um modo: receptor (usar o modelo), contribuidor (emprestar computação) ou contribuidor + dados.",
  },
  check: {
    en: "We check your hardware and connection and suggest a role. We will not promise more than your machine can do.",
    pt: "Verificamos seu hardware e sua conexão e sugerimos um papel. Não prometemos mais do que sua máquina consegue fazer.",
  },
  limits: {
    en: "Set your limits: CPU/GPU share, memory, bandwidth, monthly data, hours, only on power, only when idle. Defaults are conservative.",
    pt: "Defina seus limites: uso de CPU/GPU, memória, banda, dados por mês, horários, só na tomada, só quando ociosa. Os padrões são conservadores.",
  },
  data: {
    en: "Optional: share data. You see exactly what will be shared, PII is removed locally first, and nothing leaves before you confirm each source.",
    pt: "Opcional: compartilhar dados. Você vê exatamente o que será compartilhado, dados pessoais são removidos localmente antes, e nada sai sem você confirmar cada fonte.",
  },
  join: { en: "Connecting to the model server and fetching the job and model.", pt: "Conectando ao servidor de modelos e baixando a tarefa e o modelo." },
  first: { en: "Running a small verified task so you can see your first contribution.", pt: "Executando uma pequena tarefa verificada para você ver sua primeira contribuição." },
  done: {
    en: "Done. You can pause or leave at any time, request data deletion, and report problems from the dashboard.",
    pt: "Pronto. Você pode pausar ou sair a qualquer momento, pedir a remoção de dados e relatar problemas no painel.",
  },
  "rec.receiver": { en: "Your machine is better used as a receiver (use the model).", pt: "Sua máquina é mais útil como receptor (usar o modelo)." },
  "rec.adapter": { en: "Contributor with adapters only: small updates suit your hardware.", pt: "Contribuidor apenas com adaptadores: atualizações pequenas combinam com seu hardware." },
  "rec.full": { en: "Contributor: your hardware can train full model shards.", pt: "Contribuidor: seu hardware consegue treinar fatias completas do modelo." },
  "rec.relay": {
    en: "Needs a relay: your network blocks direct connections, traffic will go through a volunteer relay.",
    pt: "Precisa de relay: sua rede bloqueia conexões diretas, o tráfego passará por um relay voluntário.",
  },
};
export const t = (k: string, l: Lang) => T[k]?.[l] ?? `?${k}`;

// ---------------- hardware + network -> recommendation ----------------
export interface Hardware {
  cpuCores: number;
  ramGB: number;
  diskGB: number;
  gpu?: { vramGB: number; webgpu?: boolean };
  backend: "cpu" | "webgpu" | "native";
  benchMs?: number; /* time of the short benchmark step */
}
export interface Net {
  nat: Nat;
  downMbps: number;
  upMbps: number;
}
export interface Recommendation {
  role: "receiver" | "contributor";
  mode: "receiver" | "adapter" | "full";
  relayNeeded: boolean;
  relayCapable: boolean;
  monthlyGB: number;
  notes: string[];
}
export const recommend = (hw: Hardware, net: Net): Recommendation => {
  const score = hw.cpuCores * 1 + hw.ramGB * 0.5 + (hw.gpu ? hw.gpu.vramGB * 2 : 0) + (hw.benchMs !== undefined ? Math.max(0, 20 - hw.benchMs / 100) : 0);
  const notes: string[] = [];
  const relayNeeded = ["symmetric", "cgnat", "udp-blocked", "fw-443"].includes(net.nat),
    relayCapable = net.nat === "open" && net.upMbps >= 20;
  let mode: Recommendation["mode"] = score >= 24 ? "full" : score >= 8 ? "adapter" : "receiver";
  if (hw.ramGB < 2 || hw.diskGB < 5) {
    mode = "receiver";
    notes.push("rec.receiver");
  } else if (net.upMbps < 1) {
    mode = "receiver";
    notes.push("rec.receiver");
  } else notes.push(mode === "full" ? "rec.full" : mode === "adapter" ? "rec.adapter" : "rec.receiver");
  if (relayNeeded) notes.push("rec.relay");
  const monthlyGB = mode === "receiver" ? 1 : Math.round(((Math.min(net.upMbps, 100) * 0.05 * 24 * 30) / 8) * (mode === "full" ? 0.3 : 0.05)); // rough: hours of exchange x delta size; documented estimate
  return { role: mode === "receiver" ? "receiver" : "contributor", mode, relayNeeded, relayCapable, monthlyGB, notes };
};

// ---------------- limits and schedule ----------------
export interface Limits {
  cpuPct: number;
  gpuPct: number;
  memGB: number;
  mbps: number;
  monthlyGB: number;
  hours?: [number, number];
  onlyOnPower: boolean;
  onlyWhenIdle: boolean;
  paused: boolean;
}
export const defaultLimits: Limits = { cpuPct: 25, gpuPct: 25, memGB: 2, mbps: 5, monthlyGB: 20, onlyOnPower: true, onlyWhenIdle: true, paused: false }; // conservative
export const allowedNow = (l: Limits, ctx: { hour: number; onBattery: boolean; idle: boolean; usedGB: number }) => {
  if (l.paused) return { ok: false, why: "paused" };
  if (l.onlyOnPower && ctx.onBattery) return { ok: false, why: "on battery" };
  if (l.onlyWhenIdle && !ctx.idle) return { ok: false, why: "machine in use" };
  if (l.hours && !(l.hours[0] <= l.hours[1] ? ctx.hour >= l.hours[0] && ctx.hour < l.hours[1] : ctx.hour >= l.hours[0] || ctx.hour < l.hours[1])) return { ok: false, why: "outside hours" };
  if (ctx.usedGB >= l.monthlyGB) return { ok: false, why: "monthly data cap reached" };
  return { ok: true, why: "" };
};

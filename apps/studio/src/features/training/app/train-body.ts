import { TrainForm } from "../domain/schemas";

type V = Record<"mixture" | "init" | "strategy" | "codec" | "teacher" | "backend" | "alpha" | "span", string> &
  Record<"checkpointing" | "secure" | "lowMem" | "safeMemory" | "greedyMemory" | "idleMemory" | "cleanData" | "rope", boolean>;
/** What the form sends. `n` reads a numeric field. The alpha is the LoRA alpha with a rank, the distillation weight with a teacher. */
export const trainBody = (v: V, n: (k: string) => number, mixture: string | undefined) => ({
  mixture,
  strategy: v.strategy,
  steps: n("steps"),
  workers: n("workers"),
  batch: n("batch"),
  ctx: n("ctx"),
  dim: n("dim"),
  heads: n("heads"),
  layers: n("layers"),
  lr: n("lr"),
  rank: n("rank"),
  localSteps: n("localSteps"),
  codec: v.codec,
  checkpointing: v.checkpointing,
  rope: v.rope,
  ...(n("span") ? { span: n("span") } : {}),
  kvRank: n("kvRank"),
  qRank: n("qRank"),
  temp: n("temp"),
  backend: v.backend,
  clip: n("clip"),
  noise: n("noise"),
  maxEps: n("maxEps"),
  secure: v.secure,
  lowMem: v.lowMem,
  safeMemory: v.safeMemory,
  greedyMemory: v.greedyMemory,
  idleMemory: v.idleMemory,
  cleanData: v.cleanData,
  microBatch: n("microBatch"),
  ...(v.init ? { init: v.init } : {}),
  ...(v.teacher ? { teacher: v.teacher } : {}),
  ...(v.alpha ? { alpha: n("alpha") } : {}),
});
export const validateTrain = (body: ReturnType<typeof trainBody>) => TrainForm(body);

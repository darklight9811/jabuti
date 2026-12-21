/** Starting points for the form: each sets the size and schedule fields, everything else goes back to the defaults.
 *  Named by what the model can be expected to do, so the sizes are large: small ones babble. Sized for the CUDA and native (Rust) backends;
 *  `heavy` ones are slow on the plain CPU backend. One worker each: more on a single GPU only splits its memory. */
export const PRESETS: { id: string; label: string; hint: string; heavy?: boolean; set: Record<string, string | boolean> }[] = [
  {
    id: "quick",
    label: "Quick check",
    hint: "A minute: checks that data and setup work",
    set: { steps: "50", batch: "8", ctx: "128", dim: "64", heads: "4", layers: "2", lr: "0.003", kvRank: "32", qRank: "0" },
  },
  {
    id: "toy",
    label: "Toy",
    hint: "Basic talking: short answers and simple facts. About 7M parameters, a few hours on a laptop GPU",
    set: { steps: "20000", batch: "16", ctx: "1024", dim: "320", heads: "5", layers: "6", lr: "0.001", kvRank: "160", qRank: "0" },
  },
  {
    id: "balanced",
    label: "Balanced",
    hint: "Basic tasks with a 10,000-token window. About 40M parameters, weeks on a 6 GB GPU: run it a level at a time",
    heavy: true,
    set: { steps: "120000", batch: "2", ctx: "10000", dim: "512", heads: "8", layers: "12", lr: "0.0006", checkpointing: true, span: "1024", lowMem: true, kvRank: "256", qRank: "0" },
  },
  {
    id: "advanced",
    label: "Advanced",
    hint: "Aims at simple coding tasks, given a lot of code data. About 300M parameters: wants a 12 GB+ GPU and weeks of training",
    heavy: true,
    set: { steps: "500000", batch: "8", ctx: "4096", dim: "1024", heads: "16", layers: "24", lr: "0.0003", checkpointing: true, kvRank: "512", qRank: "0" },
  },
  {
    id: "professional",
    label: "Professional",
    hint: "The largest, about 1.6B parameters: needs several machines or a 48 GB+ GPU. Building whole projects also takes far more data than this schedule reads",
    heavy: true,
    set: { steps: "1000000", batch: "4", ctx: "8192", dim: "2048", heads: "32", layers: "32", lr: "0.0002", checkpointing: true, kvRank: "1024", qRank: "0" },
  },
  {
    id: "lora",
    label: "Fine-tune (LoRA)",
    hint: "Small adapter on a base model: pick one under Start from",
    set: { steps: "1000", batch: "4", ctx: "2048", lr: "0.0002", rank: "16", alpha: "32", checkpointing: true },
  },
];
export const FORM_DEFAULTS = {
  steps: "20000",
  workers: "1",
  batch: "16",
  ctx: "1024",
  dim: "320",
  heads: "5",
  layers: "6",
  lr: "0.001",
  rank: "0",
  alpha: "",
  checkpointing: false,
  rope: true,
  span: "0",
  kvRank: "160",
  qRank: "0",
  lowMem: false,
};
/** The fastest backend this server offers: CUDA, then the Rust kernels, then whatever comes first. */
export const bestBackend = (offered: string[] | undefined) => ["cuda", "native"].find((b) => offered?.includes(b)) ?? "cpu";

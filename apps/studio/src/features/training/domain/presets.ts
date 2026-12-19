/** Starting points for the form: each sets the size and schedule fields, everything else goes back to the defaults.
 *  Sized for the CUDA and native (Rust) backends; `heavy` ones are slow on the plain CPU backend. */
export const PRESETS: { id: string; label: string; hint: string; heavy?: boolean; set: Record<string, string | boolean> }[] = [
  { id: "quick", label: "Quick check", hint: "A minute: checks that data and setup work", set: { steps: "50", batch: "8", ctx: "128", dim: "64", heads: "4", layers: "2", lr: "0.003" } },
  {
    id: "small",
    label: "Small model",
    hint: "256 wide, 4 layers, window 1024 (about 3M parameters)",
    set: { steps: "3000", batch: "16", ctx: "1024", dim: "256", heads: "8", layers: "4", lr: "0.002" },
  },
  {
    id: "medium",
    label: "Medium model",
    hint: "512 wide, 8 layers, window 2048 (about 25M parameters)",
    heavy: true,
    set: { steps: "15000", batch: "8", ctx: "2048", dim: "512", heads: "8", layers: "8", lr: "0.001", workers: "1", checkpointing: true },
  },
  {
    id: "large",
    label: "Large model",
    hint: "768 wide, 12 layers, window 4096 (about 85M parameters). Lower the batch if the GPU runs out of memory",
    heavy: true,
    set: { steps: "30000", batch: "4", ctx: "4096", dim: "768", heads: "12", layers: "12", lr: "0.0006", workers: "1", checkpointing: true },
  },
  {
    id: "lora",
    label: "Fine-tune (LoRA)",
    hint: "Small adapter on a base model: pick one under Start from",
    set: { steps: "1000", batch: "4", ctx: "2048", lr: "0.0002", rank: "16", alpha: "32", workers: "1", checkpointing: true },
  },
];
export const FORM_DEFAULTS = { steps: "3000", workers: "2", batch: "16", ctx: "1024", dim: "256", heads: "8", layers: "4", lr: "0.002", rank: "0", alpha: "", checkpointing: false };
/** The fastest backend this server offers: CUDA, then the Rust kernels, then whatever comes first. */
export const bestBackend = (offered: string[] | undefined) => ["cuda", "native"].find((b) => offered?.includes(b)) ?? "cpu";

/** Starting points for the form: each sets the size and schedule fields, everything else goes back to the defaults. */
export const PRESETS: { id: string; label: string; hint: string; set: Record<string, string | boolean> }[] = [
  { id: "quick", label: "Quick run", hint: "A minute: checks that everything works", set: { steps: "20", batch: "4", ctx: "32", dim: "32", heads: "2", layers: "1", lr: "0.003" } },
  { id: "small", label: "Small model", hint: "64 wide, 2 layers", set: { steps: "500", batch: "8", ctx: "64", dim: "64", heads: "4", layers: "2", lr: "0.003" } },
  { id: "medium", label: "Medium model", hint: "128 wide, 4 layers", set: { steps: "2000", batch: "16", ctx: "128", dim: "128", heads: "4", layers: "4", lr: "0.002" } },
  { id: "large", label: "Large model", hint: "256 wide, 6 layers: slow on CPU", set: { steps: "5000", batch: "16", ctx: "256", dim: "256", heads: "8", layers: "6", lr: "0.001", checkpointing: true } },
  { id: "lora", label: "Fine-tune (LoRA)", hint: "Small adapter on a base model: pick one under Start from", set: { steps: "300", batch: "8", ctx: "128", lr: "0.0003", rank: "8", alpha: "16" } },
];
export const FORM_DEFAULTS = { steps: "200", workers: "2", batch: "8", ctx: "64", dim: "64", heads: "4", layers: "2", lr: "0.003", rank: "0", alpha: "", checkpointing: false };

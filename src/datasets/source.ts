import type { Modality } from "../tokenizers/tokenizer.ts";

/** One piece of training data, before tokenization. */
export interface Sample { id: string; modality: Modality; raw: unknown; meta?: Record<string, unknown> }

/** Anything that yields samples: a folder, a URL list, a generator. */
export interface DataSource {
  readonly id: string;
  readonly modality: Modality;
  samples(): AsyncIterable<Sample>;
}

/** A recipe the studio edits: which sources, how much of each, which tokenizer. */
export interface Mixture { entries: { source: string; weight: number; tokenizer: string }[] }

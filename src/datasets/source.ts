import type { Modality, TokenizerSpec } from "../tokenizers/index.ts";

/** One piece of training data, before tokenization. */
export interface Sample { id: string; modality: Modality; raw: unknown }

/** Anything that yields samples: a folder, a URL list, a generator. */
export interface DataSource {
  readonly id: string;
  readonly modality: Modality;
  samples(): AsyncIterable<Sample>;
}

/** Serializable description of a source (what the studio edits). `raw` is a string for text, bytes otherwise. */
export type SourceConfig = (
  | { kind: "folder"; modality: Modality; path: string }
  | { kind: "inline"; modality: "text"; text: string }
  /** A folder addressed by content hash; fetched from `peers` on whichever machine reads it. */
  | { kind: "ref"; modality: Modality; ref: string; peers: string[] }
) & {
  id: string; license?: string; origin?: string;
  /** Applied while reading (so remote workers apply it too): PII handling for text, and hashes of samples that must not be used. */
  pii?: "off" | "redact" | "drop"; exclude?: string[];
};

/** A recipe: which sources, relative weight of each, which tokenizer reads it. */
export interface Mixture { id: string; entries: { source: string; weight: number; tokenizer: string }[] }

export interface Workspace { sources: SourceConfig[]; mixtures: Mixture[]; tokenizers?: TokenizerSpec[] }

import type { Modality, TokenizerSpec } from "../../tokenizers/index.ts";

/** One piece of training data, before tokenization. */
export interface Sample {
  id: string;
  modality: Modality;
  raw: unknown;
}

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
  /** A Hugging Face split read while training instead of copied to disk: one text column, a window of it in memory at a time. */
  | { kind: "huggingface"; modality: "text"; dataset: string; config: string; split: string; column: string }
  /** A repository cloned each time it is read (training, tokenizing) and never stored. */
  | { kind: "git"; modality: "text"; url: string }
  /** JavaScript run `count` times in a sandbox each time the source is read; every run returns one sample. */
  | { kind: "synthetic"; modality: "text"; code: string; count: number }
  /** Folder of *.jsonl with {pt, en, id?, license?, origin?} pairs; alignment-filtered, emitted as tagged PT<->EN training text carrying the pair id. */
  | { kind: "parallel"; modality: "text"; path: string; direction?: "both" | "pt-en" | "en-pt" }
  /** A folder addressed by content hash; fetched from `peers` on whichever machine reads it. */
  | { kind: "ref"; modality: Modality; ref: string; peers: string[] }
) & {
  id: string;
  license?: string;
  origin?: string;
  /** Applied while reading (so remote workers apply it too): PII handling for text, and hashes of samples that must not be used. */
  pii?: "off" | "redact" | "drop";
  exclude?: string[];
  /** Drop paragraphs (blank-line separated) already seen earlier in this source, ignoring case and spacing: less compute spent re-learning the same text. */
  dedup?: boolean;
  /** Also drop paragraphs that are at least this similar (0..1, Jaccard over 3-word shingles) to one already kept, e.g. 0.8: boilerplate and lightly edited copies. Runs after `dedup`. */
  nearDedup?: number;
};

/** One source in a mixture. */
export interface SourceEntry {
  source: string;
  weight: number;
  /** curriculum: weight moves linearly from `weight` to this over training */ weightEnd?: number;
  tokenizer: string;
  /** "pt" | "en" | "code" | "parallel" | ...; omitted = detected from the source's text */ lang?: string;
}
/** Another mixture taken whole as one part of this one: its `weight` is the share of this mixture the other one fills, split inside it by the other's own weights. */
export interface MixtureEntry {
  mixture: string;
  weight: number;
  /** curriculum, as for a source */ weightEnd?: number;
}
/** A recipe: which sources (or other mixtures), relative weight of each, which tokenizer reads it. */
export interface Mixture {
  id: string;
  entries: (SourceEntry | MixtureEntry)[];
  /** Target share per language (fractions). When set, the batcher draws a language first, then an entry of that language by weight; weights only matter within a language. A nested mixture's own targets are ignored: the outer ones rule. */
  targets?: Record<string, number>;
}
/** A mixture with its nested mixtures worked out: sources only. What training reads. */
export type FlatMixture = Omit<Mixture, "entries"> & { entries: SourceEntry[] };

export interface Workspace {
  sources: SourceConfig[];
  mixtures: Mixture[];
  tokenizers?: TokenizerSpec[];
}

export type Modality = "text" | "image" | "audio" | "video" | (string & {});

/** Every modality implements this. Add a new one by dropping a folder in tokenizers/ and calling register(). */
export interface Tokenizer<Raw = unknown> {
  readonly id: string;
  readonly modality: Modality;
  readonly vocabSize: number;
  encode(raw: Raw): Int32Array;
  decode(ids: Int32Array): Raw;
}

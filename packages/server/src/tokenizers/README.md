# tokenizers
Toggleable per modality. Implement `Tokenizer`, call `register()`. `text/` ships bytes now (BPE later); `image/` (patch/VQ) and `audio/` (codec) are placeholders for your own.

`text/bpe.ts`: GPT-2 byte-level BPE (`loadBPE(id, dir)` from vocab.json + merges.txt). `TokenizerSpec` lets the workspace and jobs describe tokenizers so restarts and remote workers rebuild them.

`trainBPE(id, texts, vocabSize)` trains a GPT-2-compatible byte-level BPE (deterministic); `compare(text, tokenizers)` reports tokens/word and chars/token. The studio's tokenizer lab trains on any text source and compares against others.

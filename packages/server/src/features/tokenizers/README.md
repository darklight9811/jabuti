# tokenizers
Toggleable per modality. Implement `Tokenizer`, call `register()`. `text/` ships bytes now (BPE later); `image/` (patch/VQ) and `audio/` (codec) are placeholders for your own.

`text/bpe.ts`: GPT-2 byte-level BPE (`loadBPE(id, dir)` from vocab.json + merges.txt). `TokenizerSpec` lets the workspace and jobs describe tokenizers so restarts and remote workers rebuild them.

`trainBPE(id, texts, vocabSize)` trains a GPT-2-compatible byte-level BPE (deterministic); `compare(text, tokenizers)` reports tokens/word and chars/token. The studio's tokenizer lab trains on any text source and compares against others.

**Bilingual training (issue 33):** `trainBPEWeighted(id, [{texts, weight}], vocab, base?)` weights corpora by relative influence (independent of size) and can extend a base BPE: its ids and merges are kept and new merges are appended, so models trained on the base vocab still read old ids. `efficiency(tok, {pt, en, code})` reports tokens per character. Studio: weighted source mix, "extend base tokenizer", and a PT/EN/code efficiency table across all tokenizers. Extension only adds merges (never removes), so English/code can only get cheaper or stay equal on text the base already covered; the test states a 2% tolerance.

**Image, audio, video (`media/`):** built-in baselines, each takes the file's bytes (or already-decoded pixels/samples). `image/patch`: 64×64, 8×8 patches, each patch's average colour on an 8³ grid, 64 tokens/image, vocab 512. `audio/mulaw`: mono 8 kHz, μ-law 8-bit, 1 token per sample (8000/s), vocab 256. `video/frames`: 2 fps, at most 128 frames, each `[separator, ...image tokens]`, silent, vocab 513. `imagePatch/audioMuLaw/videoFrames(opts)` build variants to `register()`. PNG and WAV decode natively; JPEG, WebP, MP3, MP4 etc. need ffmpeg on PATH. Folder sources of these modalities only read matching file extensions.

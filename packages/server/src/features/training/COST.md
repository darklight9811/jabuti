# Cost levers (PR 24)
| lever | where | effect |
|---|---|---|
| activation checkpointing | `cfg.checkpoint` (studio: checkpointing) | each block recomputed in backward; same loss/grads, ~half the graph nodes kept, ~1/3 more compute |
| bf16 transport | `codec: "bf16"` | half the bytes per push, ~3 digits |
| int8 checkpoints | `quantizeCheckpoint` (studio: quantize) | ~4x smaller on disk and in the chunk store, loads as a normal checkpoint |
| dedup | `source.dedup`, `source.nearDedup` | repeated paragraphs dropped (case/space-insensitive) |
| curriculum | mixture entry `weightEnd` | source weights move linearly over training |
| distillation | `job.distill {teacher, alpha, temp}` | loss = a*CE + (1-a)*T^2*CE(student/T, teacher/T); teacher loaded by each worker (path or `ref:`) |
| inference-only node | `src/inference/node.ts`, `cli infer` | follows a coordinator's weights via `/job` + `/weights` without joining, serves `/generate` |
Honest limits: compute stays float32 (no real mixed-precision compute in pure TS; bf16 is transport only); dedup is exact-paragraph (`nearDedup: 0.8` on a source also drops paragraphs that are at least that similar by 3-word-shingle Jaccard, found with min-hash buckets); teacher must share the student's vocabulary.

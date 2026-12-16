# training
AdamW (global-norm clip, cosine LR), `computeGrads` (worker side) and `applyGrads` (optimizer side) split so `distributed` can reuse them, checkpoints, local `train()`.

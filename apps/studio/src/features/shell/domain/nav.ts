export const NAV_GROUPS = [
  ["", [["/", "Home"]]],
  [
    "Dataset",
    [
      ["/entries", "Entries"],
      ["/mixtures", "Mixtures"],
    ],
  ],
  [
    "Inference",
    [
      ["/models", "Models"],
      ["/generate", "Generate"],
    ],
  ],
  [
    "Training",
    [
      ["/training", "Training"],
      ["/annotation", "Annotation"],
      ["/evals", "Evaluation"],
      ["/performance", "Performance"],
    ],
  ],
  [
    "Config",
    [
      ["/settings", "Settings"],
      ["/tokenizers", "Tokenizers"],
    ],
  ],
] as const;

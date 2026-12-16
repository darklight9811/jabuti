# evals
Drop `*.jsonl` files into `data/evals/`; each is a task named after the file.
- **choice**: `{"prompt": "...", "choices": ["A", "B", ...], "answer": 0}`. Scored by length-normalised log-likelihood of each choice. Any multiple-choice or classification benchmark (ENEM, OAB, BLUEX, ASSIN/ASSIN2, HateBR) converts to this. Convert them yourself from the official releases and check each licence; none are bundled.
- **text**: `{"text": "..."}`. Perplexity (lower is better).
- **human**: `{"prompt": "..."}`. Outputs go to a rating queue in the studio (1-5); score is the mean rating. Use this for the held-out domain set (legal, bureaucracy, health triage, support) with Brazilian raters.

Every finished training run is evaluated automatically and shows up on the leaderboard.

import {
  add,
  attention,
  checkpoint,
  embedding,
  gatherRows,
  gelu,
  layerNorm,
  matmul,
  moeCombine,
  mul,
  reshape,
  scale,
  softmax,
  sum,
  tensor,
  Tensor,
  noGrad,
  topkGate,
  transpose,
  rng,
  randn,
} from "../../tensor/index.ts";

export type LoraTarget = "q" | "k" | "v" | "o" | "w1" | "w2";
/** Low-rank adapters on the chosen matrices: y = xW + (x A B) * alpha/rank. The base is frozen; only A and B train. */
export interface LoraConfig {
  rank: number;
  alpha: number;
  targets: LoraTarget[];
}
/** Multi-head latent attention: keys and values are rebuilt per head from one shared `kvRank`-wide latent per token (`x*Wdkv`, then `c*Wuk_h`, `c*Wuv_h`), and queries optionally pass through a `qRank` bottleneck. Fewer parameters, and a decoder only has to keep the latent per token (`kvRank` floats per layer instead of `2*dim`).
 *  With `rope` the positions are decoupled as in DeepSeek's MLA: each head's query and key get `ropeDim` extra rotary dims (default half the head width, even) and the rotary key is one projection of `x` shared by all heads, so the decoder keeps `kvRank + ropeDim` floats per token. The content dims carry no position. */
export interface MlaConfig {
  kvRank: number;
  qRank?: number;
  ropeDim?: number;
}
/** Mixture of experts: every block's feed-forward becomes `experts` feed-forwards of `hidden` (default 4*dim) units, and each token goes through its `topk` best by a learned router. `aux` weights the load-balancing loss (default 0.01). */
export interface MoeConfig {
  experts: number;
  topk: number;
  hidden?: number;
  aux?: number;
}
export interface GPTConfig {
  vocab: number;
  ctx: number;
  dim: number;
  heads: number;
  layers: number;
  /** rotary positions (RoPE) instead of a learned position table: nothing to learn per position, so `ctx` costs no parameters and a trained model's window can be raised later */
  rope?: boolean;
  /** local attention: a token looks back this many tokens at most, except in every fourth layer, which sees everything. Time then grows with the window instead of its square */
  span?: number;
  lora?: LoraConfig;
  moe?: MoeConfig;
  mla?: MlaConfig;
  /** recompute each block in backward instead of storing its activations (less memory, ~1/3 more compute) */ checkpoint?: boolean;
  /** with `checkpoint`: also recompute each attention head on its own, so only one head's [T,T] scores exist at a time (memory for long windows, a little more compute) */
  headCheckpoint?: boolean;
  /** training only: run the batch in slices of this many sequences and sum the gradients, so memory follows the slice, not the batch */
  microBatch?: number;
  /** memory safe mode: when a step runs out of memory, switch to leaner settings and retry it instead of failing (see training/app/step.ts) */
  safeMemory?: boolean;
  /** with `safeMemory`: go back to the fastest settings as soon as other programs free GPU memory, without waiting for the periodic retry */
  greedyMemory?: boolean;
  /** with `safeMemory`: run lean (the settings it starts with) while someone is at the machine, and take the fast settings (`idleFast`) once there has been no input for `IDLE_AFTER` s; back to lean on the next input */
  idleMemory?: boolean;
  idleFast?: { microBatch?: number; checkpoint?: boolean };
  /** training only: compute the loss over this many rows of logits at a time, recomputing each slice in backward, so [tokens, vocab] never exists whole */
  lossChunk?: number;
}
/** What a decoder has already read: the keys and values of every head (`layer * heads + head`), and how many tokens they cover. */
export interface KVCache {
  len: number;
  k: Float32Array[];
  v: Float32Array[];
  merged?: MergedHeads[];
}
/** One block's head matrices side by side, so a decoding step does one matmul where it would do one per head. */
interface MergedHeads {
  q: Tensor;
  k: Tensor;
  v: Tensor;
  o: Tensor;
  qb: Tensor;
  kb: Tensor;
  vb: Tensor;
}
export interface Param {
  name: string;
  t: Tensor;
  adapter?: boolean;
}

/** GPT-style decoder. Heads are separate weight matrices (no permute op needed): outputs are summed, which equals concat + Wo. */
export class GPT {
  params: Param[] = [];
  /** Load-balancing loss of the last forward pass (MoE models), for the trainer to add to the loss. */
  aux: Tensor | null = null;
  private p = new Map<string, Tensor>();
  /** Rotary dims added to every head by MLA with RoPE (0 otherwise), and the width a head's q, k and v rows have in the attention: content + rotary. */
  ropeDim = 0;
  private hw: number;

  /** `init: false` skips the random draw (zeros instead) for callers that overwrite every weight straight away: loading a checkpoint, importing GPT-2. */
  constructor(
    public cfg: GPTConfig,
    seed = 1,
    init = true,
  ) {
    const { vocab, ctx, dim, heads, layers } = cfg,
      hs = dim / heads,
      r = rng(seed);
    if (dim % heads) throw new Error("dim must be divisible by heads");
    this.ropeDim = cfg.mla && cfg.rope ? (cfg.mla.ropeDim ?? 2 * Math.max(1, Math.floor(hs / 4))) : 0;
    if (this.ropeDim % 2) throw new Error("mla ropeDim must be even");
    const W = (this.hw = hs + this.ropeDim);
    if (cfg.moe && cfg.checkpoint) throw new Error("moe does not combine with activation checkpointing");
    const make = (name: string, shape: number[], std: number, fill?: number, adapter = false) => {
      const n = shape.reduce((a, b) => a * b, 1);
      const d = new Float32Array(n);
      if (fill !== undefined) d.fill(fill);
      else if (init) for (let i = 0; i < n; i++) d[i] = randn(r) * std;
      const t = new Tensor(d, shape, true);
      this.p.set(name, t);
      this.params.push({ name, t, adapter });
    };
    make("wte", [vocab, dim], 0.02);
    if (cfg.rope && (dim / heads) % 2) throw new Error("rope needs an even head width (dim / heads)");
    if (!cfg.rope) make("wpe", [ctx, dim], 0.02);
    const proj = 0.02 / Math.sqrt(2 * layers);
    for (let l = 0; l < layers; l++) {
      make(`${l}.ln1.g`, [dim], 0, 1);
      make(`${l}.ln1.b`, [dim], 0, 0);
      if (cfg.mla) {
        const { kvRank, qRank } = cfg.mla;
        make(`${l}.dkv`, [dim, kvRank], 0.02);
        if (this.ropeDim) make(`${l}.kr`, [dim, this.ropeDim], 0.02); // the rotary key, one for all heads
        if (qRank) make(`${l}.dq`, [dim, qRank], 0.02);
        for (const [n, k] of [["nkv", kvRank], ...(qRank ? [["nq", qRank]] : [])] as [string, number][]) {
          make(`${l}.${n}.g`, [k], 0, 1); // each latent is normalised before it is used, so the two-stage projections start at the scale of one-stage ones
          make(`${l}.${n}.b`, [k], 0, 0);
        }
        for (let h = 0; h < heads; h++) {
          make(`${l}.${h}.q`, [qRank ?? dim, W], 0.02); // content dims, then the rotary ones
          make(`${l}.${h}.uk`, [kvRank, hs], 0.02); // content only: the rotary key does not come from the latent
          make(`${l}.${h}.uv`, [kvRank, W], 0.02);
          make(`${l}.${h}.o`, [W, dim], proj);
          make(`${l}.${h}.qb`, [W], 0, 0);
        }
      } else
        for (let h = 0; h < heads; h++) {
          make(`${l}.${h}.q`, [dim, hs], 0.02);
          make(`${l}.${h}.k`, [dim, hs], 0.02);
          make(`${l}.${h}.v`, [dim, hs], 0.02);
          make(`${l}.${h}.o`, [hs, dim], proj);
          for (const b of ["qb", "kb", "vb"]) make(`${l}.${h}.${b}`, [hs], 0, 0); // zero-init; GPT-2 checkpoints carry them
        }
      make(`${l}.bo`, [dim], 0, 0);
      make(`${l}.ln2.g`, [dim], 0, 1);
      make(`${l}.ln2.b`, [dim], 0, 0);
      if (cfg.moe) {
        const H = cfg.moe.hidden ?? 4 * dim;
        make(`${l}.router`, [dim, cfg.moe.experts], 0.02);
        for (let e = 0; e < cfg.moe.experts; e++) {
          make(`${l}.e${e}.w1`, [dim, H], 0.02);
          make(`${l}.e${e}.b1`, [H], 0, 0);
          make(`${l}.e${e}.w2`, [H, dim], proj);
          make(`${l}.e${e}.b2`, [dim], 0, 0);
        }
      } else {
        make(`${l}.w1`, [dim, 4 * dim], 0.02);
        make(`${l}.b1`, [4 * dim], 0, 0);
        make(`${l}.w2`, [4 * dim, dim], proj);
        make(`${l}.b2`, [dim], 0, 0);
      }
    }
    make("lnf.g", [dim], 0, 1);
    make("lnf.b", [dim], 0, 0);

    if (cfg.lora) {
      // adapters are appended after all base params, so base order never changes
      const { rank, targets } = cfg.lora,
        base = [...this.params];
      for (const { name, t } of base) {
        if (!targets.includes(name.split(".").at(-1) as LoraTarget) || t.shape.length !== 2) continue;
        make(`${name}.A`, [t.shape[0]!, rank], 1 / Math.sqrt(t.shape[0]!), undefined, true);
        make(`${name}.B`, [rank, t.shape[1]!], 0, 0, true);
      }
      for (const { t } of base) t.requiresGrad = false;
    }
  }

  /** Parameters that receive gradients (everything, or only the adapters under LoRA). */
  get trainable() {
    return this.params.filter((p) => p.t.requiresGrad);
  }

  private w = (n: string) => this.p.get(n)!;

  /** How far layer `l` looks back; 0 = everything. */
  private spanOf = (l: number) => (this.cfg.span && (l + 1) % 4 ? this.cfg.span : 0);

  /** Token vectors, plus the learned position vectors when the model has them (RoPE puts positions into the attention instead). */
  private embed(ids: Int32Array, pos: () => Int32Array) {
    const x = embedding(this.w("wte"), ids);
    return this.cfg.rope ? x : add(x, embedding(this.w("wpe"), pos()));
  }

  private turn?: Tensor;
  /** RoPE: turns each pair of q or k values by an angle that grows with the position, so their dot product depends on the distance between the two tokens. `x` is [rows, width], row r at position `first + r % T`. With decoupled MLA only the last `ropeDim` columns turn; the content columns pass through. */
  private rotary(first: number, T: number, rows: number) {
    const W = this.hw,
      rd = this.ropeDim || W,
      f = W - rd,
      cos = new Float32Array(rows * W).fill(1),
      sin = new Float32Array(rows * W);
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < rd; i += 2) {
        const a = (first + (r % T)) / 10000 ** (i / rd);
        cos[r * W + f + i] = cos[r * W + f + i + 1] = Math.cos(a);
        sin[r * W + f + i] = sin[r * W + f + i + 1] = Math.sin(a);
      }
    if (!this.turn) {
      const J = new Float32Array(W * W); // x·J = (-x1, x0, -x3, x2, …) on the turning columns
      for (let i = 0; i < rd; i += 2) {
        J[(f + i + 1) * W + f + i] = -1;
        J[(f + i) * W + f + i + 1] = 1;
      }
      this.turn = new Tensor(J, [W, W]);
    }
    const c = new Tensor(cos, [rows, W]),
      s = new Tensor(sin, [rows, W]);
    return (x: Tensor) => add(mul(x, c), mul(matmul(x, this.turn!), s));
  }

  /** MLA's shared latents of `h`: the key/value one (`"kv"`) or the query one (`"q"`), down-projected and layer-normalised. */
  private latent(h: Tensor, l: number, which: "kv" | "q") {
    const n = which === "kv" ? "nkv" : "nq";
    return layerNorm(this.lin(h, `${l}.${which === "kv" ? "dkv" : "dq"}`), this.w(`${l}.${n}.g`), this.w(`${l}.${n}.b`));
  }

  private pad?: { keep: Tensor; rope: Tensor };
  /** Constant 0/1 matrices that place [hs] content values or [ropeDim] rotary ones into a head's [hs + ropeDim] row, so concatenating is a matmul. */
  private placers() {
    if (!this.pad) {
      const hs = this.cfg.dim / this.cfg.heads,
        W = this.hw,
        a = new Float32Array(hs * W),
        b = new Float32Array(this.ropeDim * W);
      for (let i = 0; i < hs; i++) a[i * W + i] = 1;
      for (let i = 0; i < this.ropeDim; i++) b[i * W + hs + i] = 1;
      this.pad = { keep: new Tensor(a, [hs, W]), rope: new Tensor(b, [this.ropeDim, W]) };
    }
    return this.pad;
  }
  /** The rotary key of MLA with RoPE for every row of `h`: one projection of x, turned, in the rotary columns of a [rows, hs + ropeDim] row (zeros elsewhere), shared by every head. */
  private ropeKey(h: Tensor, l: number, turn: (x: Tensor) => Tensor) {
    return turn(matmul(h, matmul(this.w(`${l}.kr`), this.placers().rope)));
  }
  /** Keys of head `i` from the latent: content from `uk`, plus the shared rotary key when the model has one. [rows, hs + ropeDim] */
  private mlaKeys(c: Tensor, l: number, i: number, kr: Tensor | null) {
    return kr ? add(matmul(c, matmul(this.w(`${l}.${i}.uk`), this.placers().keep)), kr) : matmul(c, this.w(`${l}.${i}.uk`));
  }

  /** x·W, plus the low-rank path when `name` has an adapter. */
  private lin = (x: Tensor, name: string) => {
    const y = matmul(x, this.w(name)),
      a = this.p.get(`${name}.A`);
    return a ? add(y, scale(matmul(matmul(x, a), this.w(`${name}.B`)), this.cfg.lora!.alpha / this.cfg.lora!.rank)) : y;
  };

  /** Routed feed-forward: each token runs through its top-k experts only (the matmuls see just the rows routed to them), outputs mixed by the gates. Also records the load-balancing loss. */
  private moeFfn(h: Tensor, l: number) {
    const { experts: E, topk: K } = this.cfg.moe!,
      N = h.shape[0]!,
      w = this.w,
      lin = this.lin;
    const logits = matmul(h, w(`${l}.router`)),
      { gates, idx } = topkGate(logits, K);
    const rows: number[][] = Array.from({ length: E }, () => []),
      slots: number[][] = Array.from({ length: E }, () => []);
    for (let t = 0; t < N; t++)
      for (let j = 0; j < K; j++) {
        const e = idx[t * K + j]!;
        rows[e]!.push(t);
        slots[e]!.push(j);
      }
    const used = rows.flatMap((r, e) => (r.length ? [e] : [])),
      ys = used.map((e) => {
        const xe = gatherRows(h, Int32Array.from(rows[e]!));
        return add(lin(gelu(add(lin(xe, `${l}.e${e}.w1`), w(`${l}.e${e}.b1`))), `${l}.e${e}.w2`), w(`${l}.e${e}.b2`));
      });
    // Switch-style balance: E * sum_e (share of routed slots sent to e) * (mean router probability of e); minimal when both are uniform
    const f = Float32Array.from(rows, (r) => r.length / (N * K)),
      aux = scale(sum(mul(softmax(logits), tensor(f, [E]))), E / N);
    this.aux = this.aux ? add(this.aux, aux) : aux;
    return moeCombine(
      gates,
      ys,
      used.map((e) => Int32Array.from(rows[e]!)),
      used.map((e) => Int32Array.from(slots[e]!)),
      N,
    );
  }

  /** The buffers `stepMLA` fills: per layer, `ctx * kvRank` latents, then (decoupled RoPE) `ctx * ropeDim` rotary keys per layer after all of those. */
  newLatentCache(): Float32Array[] {
    const { ctx, layers, mla } = this.cfg;
    return [...Array.from({ length: layers }, () => new Float32Array(ctx * mla!.kvRank)), ...(this.ropeDim ? Array.from({ length: layers }, () => new Float32Array(ctx * this.ropeDim)) : [])];
  }

  /** One decoding step for a latent-attention model: the token at position `pos` goes in, the logits of the next token come out. `cache` (see `newLatentCache`) keeps only the latent (`kvRank` floats per layer per token), plus `ropeDim` rotary-key floats with decoupled RoPE; scores and values are taken against it directly
   *  by folding the key and value up-projections into the query and the output (`q*Wuk^T`, `(p*C)*Wuv`), so keys and values are never rebuilt. Same numbers as `forward`, one token at a time. */
  stepMLA(id: number, pos: number, cache: Float32Array[]): Float32Array {
    const mla = this.cfg.mla;
    if (!mla || this.cfg.span) throw new Error("stepMLA needs a model with cfg.mla and no local attention");
    const { dim, heads, layers } = this.cfg,
      hs = dim / heads,
      W = this.hw,
      rd = this.ropeDim,
      w = this.w,
      lin = this.lin,
      r = mla.kvRank;
    let x = this.embed(Int32Array.of(id), () => Int32Array.of(pos));
    const turn = rd ? this.rotary(pos, 1, 1) : null;
    for (let l = 0; l < layers; l++) {
      const h = layerNorm(x, w(`${l}.ln1.g`), w(`${l}.ln1.b`));
      cache[l]!.set(this.latent(h, l, "kv").data, pos * r);
      if (rd) cache[layers + l]!.set(this.ropeKey(h, l, turn!).data.subarray(hs), pos * rd);
      const C = new Tensor(cache[l]!.subarray(0, (pos + 1) * r), [pos + 1, r]),
        KR = rd ? new Tensor(cache[layers + l]!.subarray(0, (pos + 1) * rd), [pos + 1, rd]) : null,
        cq = mla.qRank ? this.latent(h, l, "q") : h;
      let att: Tensor | null = null;
      for (let i = 0; i < heads; i++) {
        let q = add(lin(cq, `${l}.${i}.q`), w(`${l}.${i}.qb`));
        if (turn) q = turn(q);
        const qa = matmul(new Tensor(q.data.subarray(0, hs), [1, hs]), transpose(w(`${l}.${i}.uk`)));
        let sc = matmul(qa, transpose(C));
        if (KR) sc = add(sc, matmul(new Tensor(q.data.subarray(hs), [1, rd]), transpose(KR)));
        const p = softmax(scale(sc, 1 / Math.sqrt(W))),
          o = lin(matmul(matmul(p, C), w(`${l}.${i}.uv`)), `${l}.${i}.o`);
        att = att ? add(att, o) : o;
      }
      x = add(x, add(att!, w(`${l}.bo`)));
      const h2 = layerNorm(x, w(`${l}.ln2.g`), w(`${l}.ln2.b`));
      x = add(x, this.cfg.moe ? this.moeFfn(h2, l) : add(lin(gelu(add(lin(h2, `${l}.w1`), w(`${l}.b1`))), `${l}.w2`), w(`${l}.b2`)));
    }
    return matmul(layerNorm(x, w("lnf.g"), w("lnf.b")), transpose(w("wte"))).data;
  }

  newCache(): KVCache {
    const { ctx, heads, layers } = this.cfg,
      make = () => Array.from({ length: layers * heads }, () => new Float32Array(ctx * this.hw));
    return { len: 0, k: make(), v: make() };
  }

  /** Logits of the token that follows `ids`, which continue what `cache` has read: the same numbers as the last row of `forward`, without recomputing the past. Give the whole prompt first, then one token at a time. */
  step(ids: Int32Array, cache: KVCache): Float32Array {
    if (cache.len && ids.length !== 1) throw new Error("after the prompt, feed one token at a time");
    return noGrad(() => {
      // past the prompt, all heads go together; adapters add a second path per matrix, so they keep the per-head one
      const h = cache.len && !this.cfg.lora ? this.decode(ids[0]!, cache) : this.hidden(ids, 1, ids.length, cache);
      const last = reshape(embedding(h, Int32Array.of(h.shape[0]! - 1)), [this.cfg.dim, 1]);
      cache.len += ids.length;
      return matmul(this.w("wte"), last).data; // wte·h: the same logits as h·wteᵀ without transposing the table
    });
  }

  private mergeHeads(l: number): MergedHeads {
    const { heads, mla } = this.cfg,
      of = (name: string) => Array.from({ length: heads }, (_, i) => this.p.get(`${l}.${i}.${name}`)),
      W = this.hw;
    /** [rows, c] matrices (or [c] vectors) of every head -> [rows, heads*W], a head's c columns first and zeros after (the rotary dims of keys); heads without the parameter (MLA has no key bias) count as zeros */
    const columns = (name: string, c: number) => {
      const ts = of(name),
        rows = ts[0]?.shape.length === 2 ? ts[0].shape[0]! : 1,
        out = new Float32Array(rows * heads * W);
      ts.forEach((t, i) => {
        for (let r = 0; t && r < rows; r++) out.set(t.data.subarray(r * c, (r + 1) * c), (r * heads + i) * W);
      });
      return new Tensor(out, ts[0]?.shape.length === 2 ? [rows, heads * W] : [heads * W]);
    };
    const hs = this.cfg.dim / heads,
      os = of("o") as Tensor[],
      o = new Float32Array(heads * os[0]!.size);
    os.forEach((t, i) => o.set(t.data, i * t.size)); // one above the other: [heads*W, dim]
    return {
      q: columns("q", W),
      k: columns(mla ? "uk" : "k", mla ? hs : W),
      v: columns(mla ? "uv" : "v", W),
      o: new Tensor(o, [heads * W, this.cfg.dim]),
      qb: columns("qb", W),
      kb: columns("kb", W),
      vb: columns("vb", W),
    };
  }

  /** `hidden` for the one token that follows the cache, with each block's heads merged. */
  private decode(id: number, cache: KVCache): Tensor {
    const { ctx, heads, layers, mla } = this.cfg,
      hs = this.hw, // a head's row: content, plus the rotary dims of decoupled MLA
      w = this.w,
      lin = this.lin,
      past = cache.len,
      sc = 1 / Math.sqrt(hs);
    if (past >= ctx) throw new Error(`T=${past + 1} > ctx=${ctx}`);
    cache.merged ??= Array.from({ length: layers }, (_, l) => this.mergeHeads(l));
    this.aux = null;
    let x = this.embed(Int32Array.of(id), () => Int32Array.of(past));
    const turn = this.cfg.rope ? this.rotary(past, 1, heads) : null, // one row per head of the new token
      turn1 = this.ropeDim ? this.rotary(past, 1, 1) : null; // the shared rotary key
    for (let l = 0; l < layers; l++) {
      const h = layerNorm(x, w(`${l}.ln1.g`), w(`${l}.ln1.b`)),
        m = cache.merged[l]!,
        c = mla ? this.latent(h, l, "kv") : h;
      let q = add(matmul(mla?.qRank ? this.latent(h, l, "q") : h, m.q), m.qb),
        k = add(matmul(c, m.k), m.kb);
      if (turn) {
        q = reshape(turn(reshape(q, [heads, hs])), [1, heads * hs]);
        k = turn1 ? reshape(add(reshape(k, [heads, hs]), reshape(this.ropeKey(h, l, turn1), [hs])), [1, heads * hs]) : reshape(turn(reshape(k, [heads, hs])), [1, heads * hs]);
      }
      const v = add(matmul(c, m.v), m.vb),
        from = this.spanOf(l) ? Math.max(0, past - this.spanOf(l)) : 0,
        a = new Float32Array(heads * hs);
      for (let i = 0; i < heads; i++) {
        const K = cache.k[l * heads + i]!,
          V = cache.v[l * heads + i]!,
          seen = (b: Float32Array) => new Tensor(b.subarray(from * hs, (past + 1) * hs), [past + 1 - from, hs]);
        K.set(k.data.subarray(i * hs, (i + 1) * hs), past * hs);
        V.set(v.data.subarray(i * hs, (i + 1) * hs), past * hs);
        const scores = reshape(matmul(seen(K), new Tensor(q.data.subarray(i * hs, (i + 1) * hs), [hs, 1])), [1, past + 1 - from]); // K·q, so the keys are not copied to transpose them
        a.set(matmul(softmax(scale(scores, sc)), seen(V)).data, i * hs);
      }
      x = add(x, add(matmul(new Tensor(a, [1, heads * hs]), m.o), w(`${l}.bo`)));
      const h2 = layerNorm(x, w(`${l}.ln2.g`), w(`${l}.ln2.b`));
      x = add(x, this.cfg.moe ? this.moeFfn(h2, l) : add(lin(gelu(add(lin(h2, `${l}.w1`), w(`${l}.b1`))), `${l}.w2`), w(`${l}.b2`)));
    }
    return layerNorm(x, w("lnf.g"), w("lnf.b"));
  }

  /** ids: B*T tokens row-major -> logits [B*T, vocab]. Output head is tied to wte. */
  forward(ids: Int32Array, B: number, T: number): Tensor {
    return matmul(this.hidden(ids, B, T), transpose(this.w("wte")));
  }

  /** Logits of some rows of `hidden` only (a row gather, so gradients flow back to those rows). */
  logitsRows(hidden: Tensor, rows: Int32Array): Tensor {
    return matmul(embedding(hidden, rows), transpose(this.w("wte")));
  }

  /** Final-layer-normed states [B*T, dim], before the output head. */
  hidden(ids: Int32Array, B: number, T: number, cache?: KVCache): Tensor {
    const { ctx, heads, layers } = this.cfg,
      hs = this.hw, // a head's row in the attention: content, plus the rotary dims of decoupled MLA
      w = this.w,
      lin = this.lin;
    const past = cache?.len ?? 0;
    if (past + T > ctx) throw new Error(`T=${past + T} > ctx=${ctx}`);
    this.aux = null;
    let x = this.embed(ids, () => new Int32Array(B * T).map((_, i) => past + (i % T)));
    const turn = this.cfg.rope ? this.rotary(past, T, B * T) : null;
    const rd = this.ropeDim;
    const block = (l: number, x: Tensor) => {
      const h = layerNorm(x, w(`${l}.ln1.g`), w(`${l}.ln1.b`));
      let att: Tensor | null = null;
      const mla = this.cfg.mla;
      /** MLA's shared latent projections; a checkpointed head is replayed from `h` alone and cannot close over them, so it makes its own */
      const proj = (h: Tensor) => ({ c: mla ? this.latent(h, l, "kv") : null, cq: mla?.qRank ? this.latent(h, l, "q") : h, kr: rd ? this.ropeKey(h, l, turn!) : null });
      const head = (i: number, h: Tensor, { c, cq, kr }: ReturnType<typeof proj>) => {
        const at = (x: Tensor) => reshape(turn ? turn(x) : x, [B, T, hs]);
        const q = at(add(lin(mla ? cq : h, `${l}.${i}.q`), w(`${l}.${i}.qb`)));
        const k = mla ? reshape(this.mlaKeys(c!, l, i, kr), [B, T, hs]) : at(add(lin(h, `${l}.${i}.k`), w(`${l}.${i}.kb`)));
        const v = reshape(mla ? lin(c!, `${l}.${i}.uv`) : add(lin(h, `${l}.${i}.v`), w(`${l}.${i}.vb`)), [B, T, hs]);
        let a: Tensor;
        if (cache) {
          cache.k[l * heads + i]!.set(k.data, past * hs);
          cache.v[l * heads + i]!.set(v.data, past * hs);
        }
        if (!past) a = attention(q, k, v, this.spanOf(l));
        else {
          // one new token against everything cached: nothing to mask
          const from = this.spanOf(l) ? Math.max(0, past - this.spanOf(l)) : 0,
            seen = (c: Float32Array) => new Tensor(c.subarray(from * hs, (past + 1) * hs), [past + 1 - from, hs]);
          const scores = reshape(matmul(seen(cache!.k[l * heads + i]!), reshape(q, [hs, 1])), [1, past + 1 - from]); // K·q, so the keys are not copied to transpose them
          a = matmul(softmax(scale(scores, 1 / Math.sqrt(hs))), seen(cache!.v[l * heads + i]!));
        }
        return lin(reshape(a, [B * T, hs]), `${l}.${i}.o`);
      };
      const shared = this.cfg.headCheckpoint && !cache ? null : proj(h);
      for (let i = 0; i < heads; i++) {
        const o = shared ? head(i, h, shared) : checkpoint((hi) => head(i, hi, proj(hi)), h); // a checkpointed head's graph is dropped now and rebuilt, alone, when backward reaches it
        att = att ? add(att, o) : o;
      }
      x = add(x, add(att!, w(`${l}.bo`)));
      const h2 = layerNorm(x, w(`${l}.ln2.g`), w(`${l}.ln2.b`));
      if (this.cfg.moe) return add(x, this.moeFfn(h2, l));
      return add(x, add(lin(gelu(add(lin(h2, `${l}.w1`), w(`${l}.b1`))), `${l}.w2`), w(`${l}.b2`)));
    };
    for (let l = 0; l < layers; l++) x = this.cfg.checkpoint && !cache ? checkpoint((xi) => block(l, xi), x) : block(l, x);
    return layerNorm(x, w("lnf.g"), w("lnf.b"));
  }
}

/** The same model reading a longer window, to be trained further at that length. RoPE and local attention need nothing new; learned positions start as copies of the ones already learned. */
export const widen = (m: GPT, ctx: number) => {
  const wide = new GPT({ ...m.cfg, ctx }, 1, false);
  for (const { name, t } of wide.params) {
    const from = m.params.find((p) => p.name === name)!.t.data;
    for (let i = 0; i < t.data.length; i += from.length) t.data.set(from.subarray(0, Math.min(from.length, t.data.length - i)), i);
  }
  return wide;
};

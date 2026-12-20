import { nvmlFree } from "./nvml.ts";
import { ptr } from "bun:ffi";
import { deviceLeaf, opDev, type Tensor } from "../domain/tensor.ts";
import type { AdamState, Dev, DeviceOps } from "../domain/backend.ts";

/**
 * The elementwise / row-wise ops as PTX, generated from small bodies. Every kernel runs one thread per output element (or per row, or per column for the
 * column sums) and has `n` as its thread count. Floats are f32 throughout, exp/log/tanh go through ex2/lg2 so the driver needs nothing but the base ISA.
 */
const T = { p: "u64", u: "u32", f: "f32" } as const;
const hex = (x: number) => "0f" + new Uint32Array(Float32Array.of(x).buffer)[0]!.toString(16).toUpperCase().padStart(8, "0");
const LOG2E = hex(Math.LOG2E),
  LN2 = hex(Math.LN2),
  ONE = hex(1),
  HALF = hex(0.5),
  GC = hex(Math.sqrt(2 / Math.PI)),
  G3 = hex(0.044715);
const ad = (d: string, base: string, ix: string) => `mul.wide.u32 ${d}, ${ix}, 4; add.u64 ${d}, ${d}, ${base};`;
const ldg = (f: string, base: string, ix: string, d = "%d0") => `${ad(d, base, ix)} ld.global.f32 ${f}, [${d}];`;
const stg = (f: string, base: string, ix: string, d = "%d1") => `${ad(d, base, ix)} st.global.f32 [${d}], ${f};`;
const red = (f: string, base: string, ix: string, d = "%d1") => `${ad(d, base, ix)} red.global.add.f32 [${d}], ${f};`;
let lbl = 0;
const loop = (v: string, lim: string, body: string) => {
  const l = `L${lbl++}`;
  return `mov.u32 ${v}, 0; ${l}: setp.ge.u32 %q7, ${v}, ${lim}; @%q7 bra ${l}E; ${body} add.u32 ${v}, ${v}, 1; bra ${l}; ${l}E:`;
};
/** Like `loop` but starts at `from` and steps by 32 (a warp's lanes). */
const loopS = (v: string, from: string, lim: string, body: string) => {
  const l = `L${lbl++}`;
  return `mov.u32 ${v}, ${from}; ${l}: setp.ge.u32 %q7, ${v}, ${lim}; @%q7 bra ${l}E; ${body} add.u32 ${v}, ${v}, 32; bra ${l}; ${l}E:`;
};
/** %f4/%f5 are scratch: t = tanh(sqrt(2/pi) * (x + 0.044715 x^3)), with tanh(u) = 1 - 2 / (e^2u + 1). */
const tanhG = (x: string, t: string) =>
  `mul.f32 %f4, ${x}, ${x}; mul.f32 %f4, %f4, ${x}; fma.rn.f32 %f4, %f4, ${G3}, ${x}; mul.f32 %f4, %f4, ${GC}; mul.f32 %f4, %f4, ${hex(2 * Math.LOG2E)}; ex2.approx.f32 %f4, %f4; add.f32 %f4, %f4, ${ONE}; div.rn.f32 %f5, ${hex(2)}, %f4; mov.f32 ${t}, ${ONE}; sub.f32 ${t}, ${t}, %f5;`;

const defs: Record<string, [string, string]> = {
  add: ["o:p a:p b:p n:u nb:u", `rem.u32 %r3, %i, %nb; ${ldg("%f0", "%a", "%i")} ${ldg("%f1", "%b", "%r3", "%d2")} add.f32 %f0, %f0, %f1; ${stg("%f0", "%o", "%i")}`],
  mul: ["o:p a:p b:p n:u nb:u", `rem.u32 %r3, %i, %nb; ${ldg("%f0", "%a", "%i")} ${ldg("%f1", "%b", "%r3", "%d2")} mul.f32 %f0, %f0, %f1; ${stg("%f0", "%o", "%i")}`],
  scale: ["o:p a:p s:f n:u", `${ldg("%f0", "%a", "%i")} mul.f32 %f0, %f0, %s; ${stg("%f0", "%o", "%i")}`],
  axpy: ["y:p x:p s:f n:u", `${ldg("%f0", "%x", "%i")} ${ldg("%f1", "%y", "%i", "%d2")} fma.rn.f32 %f1, %f0, %s, %f1; ${stg("%f1", "%y", "%i")}`],
  redmod: ["y:p x:p n:u nb:u", `rem.u32 %r3, %i, %nb; ${ldg("%f0", "%x", "%i")} ${red("%f0", "%y", "%r3")}`],
  mulga: [
    "y:p g:p b:p n:u nb:u",
    `rem.u32 %r3, %i, %nb; ${ldg("%f0", "%g", "%i")} ${ldg("%f1", "%b", "%r3", "%d2")} ${ldg("%f2", "%y", "%i", "%d3")} fma.rn.f32 %f2, %f0, %f1, %f2; ${stg("%f2", "%y", "%i")}`,
  ],
  mulgb: ["y:p g:p a:p n:u nb:u", `rem.u32 %r3, %i, %nb; ${ldg("%f0", "%g", "%i")} ${ldg("%f1", "%a", "%i", "%d2")} mul.f32 %f0, %f0, %f1; ${red("%f0", "%y", "%r3")}`],
  sumk: ["o:p a:p n:u", `${ldg("%f0", "%a", "%i")} red.global.add.f32 [%o], %f0;`],
  bcast: ["y:p gs:p n:u", `ld.global.f32 %f0, [%gs]; ${ldg("%f1", "%y", "%i")} add.f32 %f1, %f1, %f0; ${stg("%f1", "%y", "%i", "%d2")}`],
  transp: [
    "o:p a:p R:u C:u n:u acc:u",
    `mul.lo.u32 %r3, %R, %C; div.u32 %r4, %i, %r3; rem.u32 %r5, %i, %r3; div.u32 %r6, %r5, %C; rem.u32 %r7, %r5, %C;
    mad.lo.u32 %r8, %r7, %R, %r6; mad.lo.u32 %r8, %r4, %r3, %r8; ${ldg("%f0", "%a", "%i")} ${ad("%d1", "%o", "%r8")}
    setp.ne.u32 %q1, %acc, 0; @%q1 ld.global.f32 %f1, [%d1]; @%q1 add.f32 %f0, %f0, %f1; st.global.f32 [%d1], %f0;`,
  ],
  smax: [
    "o:p a:p n:u D:u",
    `mul.lo.u32 %r3, %i, %D; mov.f32 %f0, ${hex(-Infinity)}; mov.f32 %f2, 0f00000000;
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%a", "%r5")} max.f32 %f0, %f0, %f1;`)}
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%a", "%r5")} sub.f32 %f1, %f1, %f0; mul.f32 %f1, %f1, ${LOG2E}; ex2.approx.f32 %f1, %f1; add.f32 %f2, %f2, %f1; ${stg("%f1", "%o", "%r5")}`)}
    rcp.rn.f32 %f3, %f2;
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%o", "%r5")} mul.f32 %f1, %f1, %f3; ${stg("%f1", "%o", "%r5")}`)}`,
  ],
  smaxb: [
    "y:p g:p o:p n:u D:u",
    `mul.lo.u32 %r3, %i, %D; mov.f32 %f0, 0f00000000;
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%g", "%r5")} ${ldg("%f2", "%o", "%r5", "%d2")} fma.rn.f32 %f0, %f1, %f2, %f0;`)}
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%g", "%r5")} ${ldg("%f2", "%o", "%r5", "%d2")} sub.f32 %f1, %f1, %f0; ${ldg("%f3", "%y", "%r5", "%d3")} fma.rn.f32 %f3, %f2, %f1, %f3; ${stg("%f3", "%y", "%r5")}`)}`,
  ],
  gelu: ["o:p a:p n:u", `${ldg("%f0", "%a", "%i")} ${tanhG("%f0", "%f1")} add.f32 %f2, %f1, ${ONE}; mul.f32 %f2, %f2, %f0; mul.f32 %f2, %f2, ${HALF}; ${stg("%f2", "%o", "%i")}`],
  gelub: [
    "y:p g:p a:p n:u",
    `${ldg("%f0", "%a", "%i")} ${tanhG("%f0", "%f1")}
    add.f32 %f2, %f1, ${ONE}; mul.f32 %f2, %f2, ${HALF}; mul.f32 %f3, %f1, %f1; mov.f32 %f6, ${ONE}; sub.f32 %f3, %f6, %f3; mul.f32 %f3, %f3, %f0; mul.f32 %f3, %f3, ${HALF}; mul.f32 %f3, %f3, ${GC};
    mul.f32 %f7, %f0, %f0; fma.rn.f32 %f7, %f7, ${hex(3 * 0.044715)}, ${ONE}; fma.rn.f32 %f2, %f3, %f7, %f2;
    ${ldg("%f8", "%g", "%i", "%d2")} ${ldg("%f9", "%y", "%i", "%d3")} fma.rn.f32 %f9, %f2, %f8, %f9; ${stg("%f9", "%y", "%i")}`,
  ],
  ln: [
    "o:p xh:p inv:p x:p gam:p be:p n:u D:u eps:f",
    `mul.lo.u32 %r3, %i, %D; cvt.rn.f32.u32 %f9, %D; mov.f32 %f0, 0f00000000; mov.f32 %f2, 0f00000000;
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%x", "%r5")} add.f32 %f0, %f0, %f1;`)}
    div.rn.f32 %f0, %f0, %f9;
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%x", "%r5")} sub.f32 %f1, %f1, %f0; fma.rn.f32 %f2, %f1, %f1, %f2;`)}
    div.rn.f32 %f2, %f2, %f9; add.f32 %f2, %f2, %eps; sqrt.rn.f32 %f2, %f2; rcp.rn.f32 %f2, %f2; ${stg("%f2", "%inv", "%i")}
    ${loop(
      "%r4",
      "%D",
      `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%x", "%r5")} sub.f32 %f1, %f1, %f0; mul.f32 %f1, %f1, %f2; ${stg("%f1", "%xh", "%r5")}
      ${ldg("%f3", "%gam", "%r4", "%d2")} ${ldg("%f6", "%be", "%r4", "%d3")} fma.rn.f32 %f3, %f1, %f3, %f6; ${stg("%f3", "%o", "%r5")}`,
    )}`,
  ],
  lnx: [
    "y:p xh:p inv:p g:p gam:p n:u D:u",
    `mul.lo.u32 %r3, %i, %D; cvt.rn.f32.u32 %f9, %D; mov.f32 %f0, 0f00000000; mov.f32 %f1, 0f00000000;
    ${loop("%r4", "%D", `add.u32 %r5, %r3, %r4; ${ldg("%f2", "%g", "%r5")} ${ldg("%f3", "%gam", "%r4", "%d2")} mul.f32 %f2, %f2, %f3; add.f32 %f0, %f0, %f2; ${ldg("%f4", "%xh", "%r5", "%d3")} fma.rn.f32 %f1, %f2, %f4, %f1;`)}
    ${ldg("%f5", "%inv", "%i")} div.rn.f32 %f5, %f5, %f9;
    ${loop(
      "%r4",
      "%D",
      `add.u32 %r5, %r3, %r4; ${ldg("%f2", "%g", "%r5")} ${ldg("%f3", "%gam", "%r4", "%d2")} mul.f32 %f2, %f2, %f3; mul.f32 %f2, %f2, %f9; sub.f32 %f2, %f2, %f0;
      ${ldg("%f4", "%xh", "%r5", "%d3")} mul.f32 %f4, %f4, %f1; sub.f32 %f2, %f2, %f4; mul.f32 %f2, %f2, %f5; ${ldg("%f6", "%y", "%r5", "%d4")} add.f32 %f6, %f6, %f2; ${stg("%f6", "%y", "%r5")}`,
    )}`,
  ],
  lng: [
    "gg:p gb:p xh:p g:p n:u rows:u",
    `mov.f32 %f0, 0f00000000; mov.f32 %f1, 0f00000000;
    ${loop("%r4", "%rows", `mad.lo.u32 %r5, %r4, %n, %i; ${ldg("%f2", "%g", "%r5")} ${ldg("%f3", "%xh", "%r5", "%d2")} add.f32 %f1, %f1, %f2; fma.rn.f32 %f0, %f2, %f3, %f0;`)}
    mul.wide.u32 %d3, %i, 4; add.u64 %d4, %d3, %gg; add.u64 %d5, %d3, %gb;
    setp.ne.u64 %q1, %gg, 0; @%q1 ld.global.f32 %f4, [%d4]; @%q1 add.f32 %f4, %f4, %f0; @%q1 st.global.f32 [%d4], %f4;
    setp.ne.u64 %q2, %gb, 0; @%q2 ld.global.f32 %f5, [%d5]; @%q2 add.f32 %f5, %f5, %f1; @%q2 st.global.f32 [%d5], %f5;`,
  ],
  emb: [
    "o:p t:p ids:p n:u D:u",
    `div.u32 %r3, %i, %D; rem.u32 %r4, %i, %D; ${ad("%d0", "%ids", "%r3")} ld.global.u32 %r5, [%d0]; mad.lo.u32 %r6, %r5, %D, %r4; ${ldg("%f0", "%t", "%r6", "%d2")} ${stg("%f0", "%o", "%i")}`,
  ],
  embb: [
    "y:p ids:p g:p n:u D:u",
    `div.u32 %r3, %i, %D; rem.u32 %r4, %i, %D; ${ad("%d0", "%ids", "%r3")} ld.global.u32 %r5, [%d0]; mad.lo.u32 %r6, %r5, %D, %r4; ${ldg("%f0", "%g", "%i", "%d2")} ${red("%f0", "%y", "%r6")}`,
  ],
  // one warp per row: lanes stride over the vocab (coalesced) and combine max and sum with shuffles. `n` = rows * 32.
  xent: [
    "p:p loss:p lg:p tg:p n:u V:u invN:f",
    `shr.u32 %r10, %i, 5; and.b32 %r11, %i, 31; mul.lo.u32 %r3, %r10, %V; mov.f32 %f0, ${hex(-Infinity)}; mov.f32 %f2, 0f00000000;
    ${loopS("%r4", "%r11", "%V", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%lg", "%r5")} max.f32 %f0, %f0, %f1;`)}
    ${[16, 8, 4, 2, 1].map((o) => `shfl.sync.bfly.b32 %f8, %f0, ${o}, 31, 0xffffffff; max.f32 %f0, %f0, %f8;`).join(" ")}
    ${loopS("%r4", "%r11", "%V", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%lg", "%r5")} sub.f32 %f1, %f1, %f0; mul.f32 %f1, %f1, ${LOG2E}; ex2.approx.f32 %f1, %f1; add.f32 %f2, %f2, %f1; ${stg("%f1", "%p", "%r5")}`)}
    ${[16, 8, 4, 2, 1].map((o) => `shfl.sync.bfly.b32 %f8, %f2, ${o}, 31, 0xffffffff; add.f32 %f2, %f2, %f8;`).join(" ")}
    rcp.rn.f32 %f3, %f2;
    ${loopS("%r4", "%r11", "%V", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%p", "%r5")} mul.f32 %f1, %f1, %f3; ${stg("%f1", "%p", "%r5")}`)}
    ${ad("%d0", "%tg", "%r10")} ld.global.u32 %r6, [%d0]; add.u32 %r6, %r3, %r6; ${ldg("%f4", "%lg", "%r6", "%d2")}
    sub.f32 %f4, %f4, %f0; lg2.approx.f32 %f5, %f2; mul.f32 %f5, %f5, ${LN2}; sub.f32 %f4, %f4, %f5; neg.f32 %f4, %f4; mul.f32 %f4, %f4, %invN;
    setp.eq.u32 %q1, %r11, 0; @%q1 red.global.add.f32 [%loss], %f4;`,
  ],
  adamw: [
    "w:p g:p m:p v:p n:u lr:f b1:f b2:f eps:f wd:f k:f c1:f c2:f",
    `${ldg("%f0", "%g", "%i")} mul.f32 %f0, %f0, %k;
    ${ldg("%f1", "%m", "%i", "%d2")} sub.f32 %f6, ${ONE}, %b1; mul.f32 %f1, %f1, %b1; fma.rn.f32 %f1, %f6, %f0, %f1; ${stg("%f1", "%m", "%i", "%d3")}
    ${ldg("%f2", "%v", "%i", "%d4")} sub.f32 %f6, ${ONE}, %b2; mul.f32 %f2, %f2, %b2; mul.f32 %f7, %f0, %f0; fma.rn.f32 %f2, %f6, %f7, %f2; ${stg("%f2", "%v", "%i", "%d5")}
    div.rn.f32 %f1, %f1, %c1; div.rn.f32 %f2, %f2, %c2; sqrt.rn.f32 %f2, %f2; add.f32 %f2, %f2, %eps; div.rn.f32 %f1, %f1, %f2;
    ${ldg("%f3", "%w", "%i", "%d6")} fma.rn.f32 %f1, %wd, %f3, %f1; mul.f32 %f1, %f1, %lr; sub.f32 %f3, %f3, %f1; ${stg("%f3", "%w", "%i", "%d7")}`,
  ],
  // attention, a warp per query row (`n` = rows * 32) over the W keys from position j0 on; row r sits at position i0 + r and sees [r - span, r]
  asmax: [
    "p:p n:u W:u i0:u j0:u span:u s:f",
    `shr.u32 %r10, %i, 5; and.b32 %r11, %i, 31; mul.lo.u32 %r3, %r10, %W; add.u32 %r12, %i0, %r10;
    sub.u32 %r13, %r12, %j0; add.u32 %r13, %r13, 1; min.u32 %r13, %r13, %W;
    mov.u32 %r14, 0; setp.gt.u32 %q1, %r12, %span; @%q1 sub.u32 %r14, %r12, %span; setp.gt.u32 %q2, %r14, %j0; mov.u32 %r15, 0; @%q2 sub.u32 %r15, %r14, %j0;
    add.u32 %r16, %r15, %r11; mov.f32 %f0, ${hex(-Infinity)}; mov.f32 %f2, 0f00000000;
    ${loopS("%r4", "%r16", "%r13", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%p", "%r5")} mul.f32 %f1, %f1, %s; max.f32 %f0, %f0, %f1;`)}
    ${[16, 8, 4, 2, 1].map((o) => `shfl.sync.bfly.b32 %f8, %f0, ${o}, 31, 0xffffffff; max.f32 %f0, %f0, %f8;`).join(" ")}
    ${loopS("%r4", "%r16", "%r13", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%p", "%r5")} mul.f32 %f1, %f1, %s; sub.f32 %f1, %f1, %f0; mul.f32 %f1, %f1, ${LOG2E}; ex2.approx.f32 %f1, %f1; add.f32 %f2, %f2, %f1; ${stg("%f1", "%p", "%r5")}`)}
    ${[16, 8, 4, 2, 1].map((o) => `shfl.sync.bfly.b32 %f8, %f2, ${o}, 31, 0xffffffff; add.f32 %f2, %f2, %f8;`).join(" ")}
    rcp.rn.f32 %f3, %f2; mov.f32 %f9, 0f00000000;
    ${loopS("%r4", "%r11", "%r15", `add.u32 %r5, %r3, %r4; ${stg("%f9", "%p", "%r5")}`)}
    ${loopS("%r4", "%r16", "%r13", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%p", "%r5")} mul.f32 %f1, %f1, %f3; ${stg("%f1", "%p", "%r5")}`)}
    add.u32 %r17, %r13, %r11;
    ${loopS("%r4", "%r17", "%W", `add.u32 %r5, %r3, %r4; ${stg("%f9", "%p", "%r5")}`)}`,
  ],
  // d (= dout . v^T on the way in) becomes dscores: scale * p * (d - sum(p * d))
  asmaxb: [
    "d:p p:p n:u W:u s:f",
    `shr.u32 %r10, %i, 5; and.b32 %r11, %i, 31; mul.lo.u32 %r3, %r10, %W; mov.f32 %f0, 0f00000000;
    ${loopS("%r4", "%r11", "%W", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%d", "%r5")} ${ldg("%f2", "%p", "%r5", "%d2")} fma.rn.f32 %f0, %f1, %f2, %f0;`)}
    ${[16, 8, 4, 2, 1].map((o) => `shfl.sync.bfly.b32 %f8, %f0, ${o}, 31, 0xffffffff; add.f32 %f0, %f0, %f8;`).join(" ")}
    ${loopS("%r4", "%r11", "%W", `add.u32 %r5, %r3, %r4; ${ldg("%f1", "%d", "%r5")} ${ldg("%f2", "%p", "%r5", "%d2")} sub.f32 %f1, %f1, %f0; mul.f32 %f1, %f1, %f2; mul.f32 %f1, %f1, %s; ${stg("%f1", "%d", "%r5", "%d3")}`)}`,
  ],
  xentb: [
    "y:p p:p tg:p gs:p n:u V:u invN:f",
    `div.u32 %r3, %i, %V; rem.u32 %r4, %i, %V; ${ad("%d0", "%tg", "%r3")} ld.global.u32 %r5, [%d0]; ${ldg("%f0", "%p", "%i", "%d2")}
    setp.eq.u32 %q1, %r4, %r5; @%q1 sub.f32 %f0, %f0, ${ONE}; ld.global.f32 %f1, [%gs]; mul.f32 %f1, %f1, %invN; ${ldg("%f2", "%y", "%i", "%d3")} fma.rn.f32 %f2, %f0, %f1, %f2; ${stg("%f2", "%y", "%i")}`,
  ],
};
export const sigs: Record<string, string> = {
  q8w_0: "pppuuuuuu",
  q8w_1: "pppuuuuuu",
  q8t_0: "pppuuuuuu",
  q8t_1: "pppuuuuuu",
  g8_00: "pppppuuuu",
  g8_01: "pppppuuuu",
  g8_10: "pppppuuuu",
  g8_11: "pppppuuuu",
};
const kern = (name: string, params: string, body: string) => {
  const ps = params.split(" ").map((s) => s.split(":") as [string, keyof typeof T]);
  sigs[name] = ps.map(([, t]) => t).join("");
  return `.visible .entry ${name}(${ps.map(([n, t]) => `.param .${T[t]} P_${n}`).join(", ")})
{
  .reg .pred %q<8>; .reg .u32 %r<24>; .reg .u64 %d<8>; .reg .f32 %f<16>; .reg .u32 %i;
  ${ps.map(([n, t]) => `.reg .${T[t]} %${n};`).join(" ")}
  ${ps.map(([n, t]) => `ld.param.${T[t]} %${n}, [P_${n}];`).join(" ")}
  mov.u32 %r0, %ctaid.x; mov.u32 %r1, %ntid.x; mov.u32 %r2, %tid.x; mad.lo.u32 %i, %r0, %r1, %r2; setp.ge.u32 %q0, %i, %n; @%q0 bra DONE;
  ${body}
DONE:
  ret;
}
`;
};
export const KERNELS = Object.entries(defs)
  .map(([n, [p, b]]) => kern(n, p, b))
  .join("\n");
export const KERNEL_NAMES = Object.keys(defs);

/** Device-resident tensors on top of a loaded module. `c` is the driver, `fns` the kernel handles (including `matmul`), `ck` throws on a CUDA error. */
export const makeOps = (c: any, fns: Record<string, bigint>, ck: (r: number, what: string) => void, fp8 = false): DeviceOps => {
  const pool = new Map<number, bigint[]>(),
    live = new Set<Dev>(),
    attached: Tensor[] = [];
  let params: Tensor[] = [];
  const cell = new BigUint64Array(1),
    slots = new BigUint64Array(16),
    u32 = new Uint32Array(slots.buffer),
    f32 = new Float32Array(slots.buffer);
  const slotPtrs = new BigUint64Array(16);
  for (let i = 0; i < 16; i++) slotPtrs[i] = BigInt(ptr(slots, i * 8));

  const flush = () => {
    for (const [, ps] of pool) for (const p of ps) c.cuMemFree_v2(p);
    pool.clear();
  };
  const info = new BigUint64Array(2); // free, total
  const fits = (bytes: number) => ops.reserve === undefined || (c.cuMemGetInfo_v2(info, info.subarray(1)), Number(info[0]) - bytes >= ops.reserve);
  const alloc = (bytes: number): Dev => {
    bytes = Math.max(4, bytes);
    let p = pool.get(bytes)?.pop();
    if (p === undefined) {
      if (!fits(bytes) || c.cuMemAlloc_v2(cell, bytes) !== 0) {
        // out of memory: the pool is what we can give back
        flush();
        if (!fits(bytes)) throw new Error(`CUDA out of memory: ${bytes} bytes would not leave the ${ops.reserve} reserved bytes free`);
        ck(c.cuMemAlloc_v2(cell, bytes), "alloc");
      }
      p = cell[0]!;
    }
    const d = { p, bytes };
    live.add(d);
    return d;
  };
  const zeros = (bytes: number) => {
    const d = alloc(bytes);
    ck(c.cuMemsetD32_v2(d.p, 0, d.bytes / 4), "memset");
    return d;
  };
  const put = (host: ArrayBufferView) => {
    const d = alloc(host.byteLength);
    ck(c.cuMemcpyHtoD_v2(d.p, host, host.byteLength), "upload");
    return d;
  };
  const dev = (t: Tensor) => {
    if (!t.dev) {
      t.dev = put(t.data);
      attached.push(t);
    }
    return t.dev;
  };
  const gd = (t: Tensor) => (t.gdev ??= zeros(t.size * 4));
  const mk = (d: Dev, shape: number[], parents: Tensor[], back: (g: Dev) => void) => {
    const t = opDev(d, shape, parents, back);
    attached.push(t);
    return t;
  };

  const run = (name: string, grid: [number, number, number], block: [number, number], args: (bigint | number)[]) => {
    const sig = sigs[name] ?? "pppuuuuuu";
    args.forEach((v, i) => {
      slots[i] = 0n;
      if (typeof v === "bigint") slots[i] = v;
      else if (sig[i] === "f") f32[2 * i] = v;
      else u32[2 * i] = v;
    });
    ck(c.cuLaunchKernel(fns[name]!, grid[0], grid[1], grid[2], block[0], block[1], 1, 0, null, slotPtrs, null), name);
  };
  const L = (name: string, n: number, ...args: (bigint | number)[]) => {
    if (n > 0) run(name, [Math.ceil(n / 256), 1, 1], [256, 1], args);
  };
  /** `batch` matmuls in one launch, `sa`/`sb`/`so` elements apart. Wide shapes use the 4x4-per-thread kernel, narrow ones (the attention heads) the small one. */
  const mm = (o: bigint, a: bigint, b: bigint, M: number, K: number, N: number, ta: number, tb: number, acc: number, batch = 1, sa = 0, sb = 0, so = 0) => {
    const big = M >= 64 && N >= 64,
      t = big ? 64 : 16;
    run(big ? "matmulbig" : "matmul", [Math.ceil(N / t), Math.ceil(M / t), batch], [16, 16], [o, a, b, M, K, N, ta, tb, acc, sa, sb, so]);
  };
  /** FP8 matmul on the tensor cores: quantize both operands (per row of the contracted dimension, into zero-padded buffers), multiply, scale. `fa`/`fb`: 0 = E4M3, 1 = E5M2. */
  const mm8 = (o: bigint, a: bigint, b: bigint, M: number, K: number, N: number, ta: number, tb: number, acc: number, fa: 0 | 1, fb: 0 | 1) => {
    const Kp = Math.ceil(K / 128) * 128,
      nK = Kp / 128,
      Rm = Math.ceil(M / 64) * 64,
      Rn = Math.ceil(N / 64) * 64; // 64 x 64 tiles, K in chunks of 128 (one scale each): padding is zeros
    const qa = alloc(Rm * Kp),
      sa = alloc(Rm * nK * 4),
      qb = alloc(Rn * Kp),
      sb = alloc(Rn * nK * 4);
    const quant = (f: 0 | 1, q: bigint, s: bigint, src: bigint, rows: number, padded: number, sr: number, sk: number) =>
      sk === 1 // contiguous rows: a warp per (row, chunk) coalesces; strided ones go a thread per (row, chunk), adjacent rows adjacent
        ? run(`q8w_${f}`, [Math.ceil((padded * nK) / 4), 1, 1], [128, 1], [q, s, src, rows, K, sr, sk, Kp, padded])
        : run(`q8t_${f}`, [Math.ceil((padded * nK) / 128), 1, 1], [128, 1], [q, s, src, rows, K, sr, sk, Kp, padded]);
    quant(fa, qa.p, sa.p, a, M, Rm, ta ? 1 : K, ta ? M : 1); // A[m, k]
    quant(fb, qb.p, sb.p, b, N, Rn, tb ? K : 1, tb ? 1 : N); // Bt[n, k]
    run(`g8_${fa}${fb}`, [Math.ceil(N / 64), Math.ceil(M / 64), 1], [128, 1], [o, qa.p, sa.p, qb.p, sb.p, M, N, Kp, acc]);
    [qa, sa, qb, sb].forEach(release); // the stream is in order, so the next op may reuse them straight away
  };
  const release = (d: Dev) => {
    live.delete(d);
    (pool.get(d.bytes) ?? pool.set(d.bytes, []).get(d.bytes)!).push(d.p);
  };
  const moments = new FinalizationRegistry<bigint[]>((ps) => ps.forEach((p) => c.cuMemFree_v2(p)));
  const at = (d: Dev, elems: number) => d.p + BigInt(elems * 4);

  const ops: DeviceOps = {
    free: nvmlFree,
    trim: flush,
    begin(ps) {
      params = ps;
      ps.forEach(dev);
    },
    end() {
      for (const t of params)
        if (t.gdev) {
          t.grad = new Float32Array(t.size);
          ck(c.cuMemcpyDtoH_v2(t.grad, t.gdev.p, t.size * 4), "download");
        }
      for (const t of attached) {
        t.dev = null;
        t.gdev = null;
      }
      for (const d of live) {
        (pool.get(d.bytes) ?? pool.set(d.bytes, []).get(d.bytes)!).push(d.p);
      }
      live.clear();
      attached.length = 0;
      params = [];
    },
    adam(sizes) {
      const total = sizes.reduce((x, y) => x + y, 0),
        offs = sizes.map((_, i) => sizes.slice(0, i).reduce((x, y) => x + y, 0));
      const [m, v] = [0, 1].map(() => {
        ck(c.cuMemAlloc_v2(cell, total * 4), "alloc");
        const p = cell[0]!;
        ck(c.cuMemsetD32_v2(p, 0, total), "memset");
        return p;
      }) as [bigint, bigint];
      const hw = new Float32Array(total),
        hg = new Float32Array(total); // host staging: one upload and one download per step instead of one per tensor
      const state: AdamState = {
        step(ps, o) {
          ps.forEach((p, i) => {
            hw.set(p.data, offs[i]!);
            if (p.grad) hg.set(p.grad, offs[i]!);
            else hg.fill(0, offs[i]!, offs[i]! + p.size);
          });
          const w = put(hw),
            g = put(hg);
          ps.forEach((p, i) => {
            if (p.grad)
              L(
                "adamw",
                p.size,
                at(w, offs[i]!),
                at(g, offs[i]!),
                m + BigInt(offs[i]! * 4),
                v + BigInt(offs[i]! * 4),
                p.size,
                o.lr,
                o.b1,
                o.b2,
                o.eps,
                p.shape.length >= 2 ? o.wd : 0,
                o.k,
                o.c1,
                o.c2,
              );
          });
          ck(c.cuMemcpyDtoH_v2(hw, w.p, w.bytes), "download"); // blocks until the kernels are done
          ps.forEach((p, i) => {
            if (p.grad) p.data.set(hw.subarray(offs[i]!, offs[i]! + p.size));
          });
          release(w);
          release(g);
        },
        save() {
          const [a, b] = [m, v].map((p) => {
            const h = new Float32Array(total);
            ck(c.cuMemcpyDtoH_v2(h, p, total * 4), "download");
            return h;
          }) as [Float32Array, Float32Array];
          return { m: a, v: b };
        },
        load(a, b) {
          if (a.length !== total || b.length !== total) throw new Error("saved optimizer state does not match the model");
          ck(c.cuMemcpyHtoD_v2(m, a, total * 4), "upload");
          ck(c.cuMemcpyHtoD_v2(v, b, total * 4), "upload");
        },
      };
      moments.register(state, [m, v]);
      return state;
    },
    checkpoint(fn, x) {
      const dx = dev(x),
        n = x.size;
      if (x.requiresGrad) gd(x); // allocated before the mark: it outlives the block
      /** Free what a block run allocated since `mark`, except `keep` and the gradient buffers of leaves (parameters accumulate across blocks). */
      const drop = (mark: Set<Dev>, from: number, keep: Dev[]) => {
        const leafGrads = new Set<Dev>(keep);
        for (const t of [...params, x]) if (t.gdev) leafGrads.add(t.gdev);
        for (const d of [...live]) if (!mark.has(d) && !leafGrads.has(d)) release(d);
        for (const t of attached.splice(from)) {
          if (t.dev && !live.has(t.dev) && !keep.includes(t.dev)) t.dev = null;
          if (t.gdev && !live.has(t.gdev)) t.gdev = null;
        }
      };
      const mark = new Set(live),
        from = attached.length,
        y = fn(x);
      if (!y.dev) throw new Error("checkpointed block left the device");
      const kept = y.dev,
        shape = y.shape,
        rg = y.requiresGrad;
      drop(mark, from, [kept]);
      return mk(kept, shape, [x], (g) => {
        const m2 = new Set(live),
          f2 = attached.length,
          xi = deviceLeaf(dx, x.shape, x.requiresGrad),
          r = fn(xi);
        r.gdev = zeros(r.size * 4);
        L("axpy", r.size, r.gdev.p, g.p, 1, r.size); // own copy: the replay releases it as it goes, `g` belongs to the caller
        if (rg) r.backward();
        if (x.requiresGrad && xi.gdev) {
          L("axpy", n, gd(x).p, xi.gdev.p, 1, n);
          release(xi.gdev);
          xi.gdev = null;
        }
        drop(m2, f2, []);
      });
    },
    spent(t) {
      if (t.gdev && t.backFn) {
        release(t.gdev);
        t.gdev = null;
      }
    }, // leaves (parameters) have no backFn and keep their grad
    download(t) {
      const h = new Float32Array(t.size);
      ck(c.cuMemcpyDtoH_v2(h, t.dev!.p, t.size * 4), "download");
      return h;
    },
    seed(t) {
      t.gdev = put(Float32Array.of(1));
    },

    add(a, b) {
      const n = a.size,
        nb = b.size,
        da = dev(a),
        db = dev(b),
        out = alloc(n * 4);
      L("add", n, out.p, da.p, db.p, n, nb);
      return mk(out, a.shape, [a, b], (g) => {
        if (a.requiresGrad) L("axpy", n, gd(a).p, g.p, 1, n);
        if (b.requiresGrad) L("redmod", n, gd(b).p, g.p, n, nb);
      });
    },
    mul(a, b) {
      const n = a.size,
        nb = b.size,
        da = dev(a),
        db = dev(b),
        out = alloc(n * 4);
      L("mul", n, out.p, da.p, db.p, n, nb);
      return mk(out, a.shape, [a, b], (g) => {
        if (a.requiresGrad) L("mulga", n, gd(a).p, g.p, db.p, n, nb);
        if (b.requiresGrad) L("mulgb", n, gd(b).p, g.p, da.p, n, nb);
      });
    },
    scale(a, s) {
      const n = a.size,
        da = dev(a),
        out = alloc(n * 4);
      L("scale", n, out.p, da.p, s, n);
      return mk(out, a.shape, [a], (g) => L("axpy", n, gd(a).p, g.p, s, n));
    },
    sum(a) {
      const n = a.size,
        da = dev(a),
        out = zeros(4);
      L("sumk", n, out.p, da.p, n);
      return mk(out, [1], [a], (g) => L("bcast", n, gd(a).p, g.p, n));
    },
    reshape(a, shape) {
      const n = a.size,
        da = dev(a); // same buffer, new shape
      return mk(da, shape, [a], (g) => L("axpy", n, gd(a).p, g.p, 1, n));
    },
    transpose(a) {
      const [R, C] = a.shape.slice(-2) as [number, number],
        n = a.size,
        da = dev(a),
        out = alloc(n * 4);
      L("transp", n, out.p, da.p, R, C, n, 0);
      return mk(out, [...a.shape.slice(0, -2), C, R], [a], (g) => L("transp", n, gd(a).p, g.p, C, R, n, 1));
    },
    matmul(a, b) {
      const [M, K] = a.shape.slice(-2) as [number, number],
        N = b.shape[b.shape.length - 1]!,
        shared = b.shape.length === 2;
      const prod = (s: number[]) => s.reduce((x, y) => x * y, 1);
      if (!shared && prod(a.shape.slice(0, -2)) !== prod(b.shape.slice(0, -2))) throw new Error(`matmul batch ${a.shape} x ${b.shape}`);
      const batch = shared ? 1 : a.size / (M * K),
        Mt = shared ? a.size / K : M,
        da = dev(a),
        db = dev(b),
        out = alloc((shared ? Mt : batch * M) * N * 4);
      const f8 = fp8 && shared; // weight matmuls only; attention's batched activation-by-activation ones stay f32
      if (f8) mm8(out.p, da.p, db.p, Mt, K, N, 0, 0, 0, 0, 0);
      else mm(out.p, da.p, db.p, Mt, K, N, 0, 0, 0, batch, Mt * K, K * N, Mt * N);
      return mk(out, [...a.shape.slice(0, -1), N], [a, b], (g) => {
        const ga = a.requiresGrad ? gd(a) : null,
          gb = b.requiresGrad ? gd(b) : null;
        if (f8) {
          if (ga) mm8(ga.p, g.p, db.p, Mt, N, K, 0, 1, 1, 1, 0); // g (E5M2) . W^T
          if (gb) mm8(gb.p, da.p, g.p, K, Mt, N, 1, 0, 1, 0, 1); // a^T . g
          return;
        }
        if (ga) mm(ga.p, g.p, db.p, Mt, N, K, 0, 1, 1, batch, Mt * N, K * N, Mt * K);
        if (gb) mm(gb.p, da.p, g.p, K, Mt, N, 1, 0, 1, batch, Mt * K, Mt * N, K * N);
      });
    },
    attention(q, k, v, scale, span) {
      const [B, T, hs] = q.shape as [number, number, number],
        dq = dev(q),
        dk = dev(k),
        dv = dev(v),
        out = alloc(q.size * 4),
        far = span || T,
        STEP = 256; // query rows at a time: what exists at once is [STEP, window], never [T, T]
      /** Runs `fn` on every block: its queries [i0, i0+R), the keys [j0, j0+W) they see, and their probabilities. */
      const blocks = (fn: (o: { at0: number; atW: number; R: number; W: number; p: Dev }) => void) => {
        for (let b = 0; b < B; b++)
          for (let i0 = 0; i0 < T; i0 += STEP) {
            const R = Math.min(STEP, T - i0),
              j0 = Math.max(0, i0 - far),
              W = i0 + R - j0,
              o = { at0: (b * T + i0) * hs, atW: (b * T + j0) * hs, R, W, p: alloc(R * W * 4) };
            mm(o.p.p, at(dq, o.at0), at(dk, o.atW), R, hs, W, 0, 1, 0);
            run("asmax", [R, 1, 1], [32, 1], [o.p.p, R * 32, W, i0, j0, far, scale]);
            fn(o);
            release(o.p);
          }
      };
      blocks(({ at0, atW, R, W, p }) => mm(at(out, at0), p.p, at(dv, atW), R, W, hs, 0, 0, 0));
      return mk(out, q.shape, [q, k, v], (g) => {
        const gq = q.requiresGrad ? gd(q) : null,
          gk = k.requiresGrad ? gd(k) : null,
          gv = v.requiresGrad ? gd(v) : null;
        blocks(({ at0, atW, R, W, p }) => {
          if (gv) mm(at(gv, atW), p.p, at(g, at0), W, R, hs, 1, 0, 1);
          if (!gq && !gk) return;
          const ds = alloc(R * W * 4);
          mm(ds.p, at(g, at0), at(dv, atW), R, hs, W, 0, 1, 0);
          run("asmaxb", [R, 1, 1], [32, 1], [ds.p, p.p, R * 32, W, scale]);
          if (gq) mm(at(gq, at0), ds.p, at(dk, atW), R, W, hs, 0, 0, 1);
          if (gk) mm(at(gk, atW), ds.p, at(dq, at0), W, R, hs, 1, 0, 1);
          release(ds);
        });
      });
    },
    softmax(a) {
      const D = a.shape[a.shape.length - 1]!,
        rows = a.size / D,
        da = dev(a),
        out = alloc(a.size * 4);
      L("smax", rows, out.p, da.p, rows, D);
      return mk(out, a.shape, [a], (g) => L("smaxb", rows, gd(a).p, g.p, out.p, rows, D));
    },
    gelu(a) {
      const n = a.size,
        da = dev(a),
        out = alloc(n * 4);
      L("gelu", n, out.p, da.p, n);
      return mk(out, a.shape, [a], (g) => L("gelub", n, gd(a).p, g.p, da.p, n));
    },
    layerNorm(x, gamma, beta, eps) {
      const D = x.shape[x.shape.length - 1]!,
        rows = x.size / D,
        dx = dev(x),
        dg = dev(gamma),
        db = dev(beta),
        out = alloc(x.size * 4),
        xh = alloc(x.size * 4),
        inv = alloc(rows * 4);
      L("ln", rows, out.p, xh.p, inv.p, dx.p, dg.p, db.p, rows, D, eps);
      return mk(out, x.shape, [x, gamma, beta], (g) => {
        if (x.requiresGrad) L("lnx", rows, gd(x).p, xh.p, inv.p, g.p, dg.p, rows, D);
        if (gamma.requiresGrad || beta.requiresGrad) L("lng", D, gamma.requiresGrad ? gd(gamma).p : 0n, beta.requiresGrad ? gd(beta).p : 0n, xh.p, g.p, D, rows);
      });
    },
    embedding(table, ids) {
      const D = table.shape[1]!,
        n = ids.length * D,
        dt = dev(table),
        di = put(ids),
        out = alloc(n * 4);
      L("emb", n, out.p, dt.p, di.p, n, D);
      return mk(out, [ids.length, D], [table], (g) => L("embb", n, gd(table).p, di.p, g.p, n, D));
    },
    crossEntropy(logits, targets) {
      const V = logits.shape[1]!,
        N = targets.length,
        dl = dev(logits),
        dt = put(targets),
        p = alloc(logits.size * 4),
        loss = zeros(4);
      L("xent", N * 32, p.p, loss.p, dl.p, dt.p, N * 32, V, 1 / N);
      return mk(loss, [1], [logits], (g) => L("xentb", logits.size, gd(logits).p, p.p, dt.p, g.p, logits.size, V, 1 / N));
    },
  };
  return ops;
};

/**
 * FP8 matmul on the GPU's tensor cores (Ada and newer, compute capability 8.9+), as a second PTX module because it needs `.target sm_89`.
 * Operands are quantized on the device to 8-bit floats with one scale per row per 128 values of the contracted dimension (the 1x128 tiles of the DeepSeek-V3 recipe: per token for
 * activations, per output channel for weights, per row for gradients), then `mma.sync.m16n8k32` multiplies them. Each 128-wide chunk of K is accumulated on its own and folded into an f32
 * accumulator with the two chunk scales, so an outlier only costs the precision of its own 128 values. E4M3 for weights and activations, E5M2 for gradients.
 * Buffers are padded to 64 rows and to a multiple of 128 in K with zeros, so the multiply loop has no bounds checks.
 */
const hex = (x: number) => "0f" + new Uint32Array(Float32Array.of(x).buffer)[0]!.toString(16).toUpperCase().padStart(8, "0");

const FMT = [
  { n: "e4m3", max: 448 },
  { n: "e5m2", max: 57344 },
] as const;
const BFLY = (f: string, op: string) => [16, 8, 4, 2, 1].map((o) => `shfl.sync.bfly.b32 %f8, ${f}, ${o}, 31, 0xffffffff; ${op}.f32 ${f}, ${f}, %f8;`).join(" ");

/** scale = amax / max (1 if the chunk is all zeros); `%f4` = max / amax is what values are multiplied by before rounding. Needs %f0 = amax, sets %f4, %f5. */
const scaleOf = (f: (typeof FMT)[number]) => `
  setp.eq.f32 %p3, %f0, 0f00000000; mov.f32 %f2, ${hex(f.max)}; mov.f32 %f3, 0f3F800000;
  div.rn.f32 %f4, %f2, %f0; selp.f32 %f4, 0f00000000, %f4, %p3;
  div.rn.f32 %f5, %f0, %f2; selp.f32 %f5, %f3, %f5, %p3;`;

/** Rows contiguous in memory (`sk == 1`): one warp per (row, 128-chunk), lanes read k = lane + 32 j so every load coalesces, amax by shuffle, one byte stored per lane and j.
 *  Unit u = ctaid.x * 4 + warp is row u / nK, chunk u % nK. Rows past `rows` and k past K read as zero. */
const quantW = (f: (typeof FMT)[number], i: number) => `
.visible .entry q8w_${i}(.param .u64 po, .param .u64 ps, .param .u64 pa, .param .u32 prows, .param .u32 pK, .param .u32 psr, .param .u32 psk, .param .u32 pKp, .param .u32 pRp)
{
  .reg .pred %p<8>; .reg .b32 %r<24>; .reg .b64 %d<8>; .reg .f32 %f<12>; .reg .f32 %v<4>; .reg .b16 %h<2>; .reg .u16 %u;
  ld.param.u64 %d1, [po]; ld.param.u64 %d2, [ps]; ld.param.u64 %d3, [pa];
  ld.param.u32 %r1, [prows]; ld.param.u32 %r2, [pK]; ld.param.u32 %r3, [psr]; ld.param.u32 %r5, [pKp]; ld.param.u32 %r6, [pRp];
  shr.u32 %r12, %r5, 7; mul.lo.u32 %r6, %r6, %r12;                                                                   // nK, number of units
  mov.u32 %r7, %ctaid.x; mov.u32 %r9, %tid.x; shr.u32 %r8, %r9, 5; and.b32 %r11, %r9, 31; mad.lo.u32 %r10, %r7, 4, %r8;   // unit, lane %r11
  setp.ge.u32 %p0, %r10, %r6; @%p0 bra DONE;
  div.u32 %r13, %r10, %r12; rem.u32 %r14, %r10, %r12;                                                                // row, chunk
  setp.lt.u32 %p1, %r13, %r1;
  mad.lo.u32 %r15, %r14, 128, %r11;                                                                                  // first k of this lane
  mul.lo.u32 %r16, %r13, %r3;                                                                                        // row * sr
  mov.f32 %f0, 0f00000000;
  ${[0, 1, 2, 3].map((j) => `add.u32 %r17, %r15, ${32 * j}; setp.lt.u32 %p2, %r17, %r2; and.pred %p2, %p2, %p1; mov.f32 %v${j}, 0f00000000; add.u32 %r18, %r16, %r17; mul.wide.u32 %d4, %r18, 4; add.u64 %d4, %d4, %d3; @%p2 ld.global.f32 %v${j}, [%d4]; abs.f32 %f1, %v${j}; max.f32 %f0, %f0, %f1;`).join("\n  ")}
  ${BFLY("%f0", "max")}
  ${scaleOf(f)}
  setp.eq.u32 %p4, %r11, 0; mul.wide.u32 %d5, %r10, 4; add.u64 %d5, %d5, %d2; @%p4 st.global.f32 [%d5], %f5;
  mul.lo.u32 %r19, %r13, %r5;
  ${[0, 1, 2, 3].map((j) => `mul.f32 %f6, %v${j}, %f4; mov.f32 %f7, 0f00000000; cvt.rn.satfinite.${f.n}x2.f32 %h0, %f7, %f6; mov.b16 %u, %h0; add.u32 %r17, %r15, ${32 * j}; add.u32 %r18, %r19, %r17; cvt.u64.u32 %d6, %r18; add.u64 %d6, %d6, %d1; st.global.u8 [%d6], %u;`).join("\n  ")}
DONE:
  ret;
}
`;

/** Strided rows (`sk != 1`, the operand is read transposed): one thread per (row, chunk) with adjacent threads on adjacent rows, so the reads still coalesce. Unit u is row u % Rp, chunk u / Rp. */
const quantT = (f: (typeof FMT)[number], i: number) => `
.visible .entry q8t_${i}(.param .u64 po, .param .u64 ps, .param .u64 pa, .param .u32 prows, .param .u32 pK, .param .u32 psr, .param .u32 psk, .param .u32 pKp, .param .u32 pRp)
{
  .reg .pred %p<8>; .reg .b32 %r<24>; .reg .b64 %d<8>; .reg .f32 %f<12>; .reg .b16 %h<2>;
  ld.param.u64 %d1, [po]; ld.param.u64 %d2, [ps]; ld.param.u64 %d3, [pa];
  ld.param.u32 %r1, [prows]; ld.param.u32 %r2, [pK]; ld.param.u32 %r3, [psr]; ld.param.u32 %r4, [psk]; ld.param.u32 %r5, [pKp]; ld.param.u32 %r6, [pRp];
  shr.u32 %r12, %r5, 7; mul.lo.u32 %r20, %r6, %r12;                                                                  // nK, number of units
  mov.u32 %r7, %ctaid.x; mov.u32 %r8, %ntid.x; mov.u32 %r9, %tid.x; mad.lo.u32 %r10, %r7, %r8, %r9;
  setp.ge.u32 %p0, %r10, %r20; @%p0 bra DONE;
  rem.u32 %r13, %r10, %r6; div.u32 %r14, %r10, %r6;                                                                  // row, chunk
  setp.lt.u32 %p1, %r13, %r1;
  shl.b32 %r15, %r14, 7;                                                                                             // first k of the chunk
  mul.lo.u32 %r16, %r13, %r3;                                                                                        // row * sr
  mov.f32 %f0, 0f00000000; mov.u32 %r17, 0;
AMAX:
  add.u32 %r18, %r15, %r17; setp.lt.u32 %p2, %r18, %r2; and.pred %p2, %p2, %p1; @!%p2 bra ASKIP;
  mad.lo.u32 %r19, %r18, %r4, %r16; mul.wide.u32 %d4, %r19, 4; add.u64 %d4, %d4, %d3; ld.global.f32 %f1, [%d4]; abs.f32 %f1, %f1; max.f32 %f0, %f0, %f1;
ASKIP:
  add.u32 %r17, %r17, 1; setp.lt.u32 %p5, %r17, 128; @%p5 bra AMAX;
  ${scaleOf(f)}
  mad.lo.u32 %r21, %r13, %r12, %r14; mul.wide.u32 %d5, %r21, 4; add.u64 %d5, %d5, %d2; st.global.f32 [%d5], %f5;
  mul.lo.u32 %r21, %r13, %r5; add.u32 %r21, %r21, %r15; cvt.u64.u32 %d6, %r21; add.u64 %d6, %d6, %d1;                // this chunk's bytes
  mov.u32 %r17, 0;
PACK:
  add.u32 %r18, %r15, %r17; add.u32 %r22, %r18, 1;
  mov.f32 %f6, 0f00000000; mov.f32 %f7, 0f00000000;
  setp.lt.u32 %p2, %r18, %r2; and.pred %p2, %p2, %p1; setp.lt.u32 %p6, %r22, %r2; and.pred %p6, %p6, %p1;
  mad.lo.u32 %r19, %r18, %r4, %r16; mul.wide.u32 %d4, %r19, 4; add.u64 %d4, %d4, %d3; @%p2 ld.global.f32 %f6, [%d4];
  mad.lo.u32 %r19, %r22, %r4, %r16; mul.wide.u32 %d4, %r19, 4; add.u64 %d4, %d4, %d3; @%p6 ld.global.f32 %f7, [%d4];
  mul.f32 %f6, %f6, %f4; mul.f32 %f7, %f7, %f4;
  cvt.rn.satfinite.${f.n}x2.f32 %h0, %f7, %f6;
  cvt.u64.u32 %d7, %r17; add.u64 %d7, %d7, %d6; st.global.b16 [%d7], %h0;
  add.u32 %r17, %r17, 2; setp.lt.u32 %p5, %r17, 128; @%p5 bra PACK;
DONE:
  ret;
}
`;

/** 64 x 64 output tile per block of four warps (each warp 32 x 32: two m16 by four n8 MMA tiles), K walked 64 bytes at a time. Both operand tiles are staged in shared memory
 *  (row stride 80 bytes, so the fragment loads hit 32 different banks) and the next K step is fetched into registers while the current one multiplies. Every 128 of K (two steps)
 *  the partial sums are scaled by the row and column chunk scales and added to the f32 accumulators, then cleared. */
const gemm = (a: (typeof FMT)[number], b: (typeof FMT)[number], i: number, j: number) => {
  const mmaOf = (buf: number) => {
    let mma = "";
    for (let ks = 0; ks < 2; ks++) {
      for (let im = 0; im < 2; im++) {
        const o = im * 1280 + ks * 32 + buf * 5120;
        mma += `
  ld.shared.b32 %fa${im * 4}, [%ra+${o}]; ld.shared.b32 %fa${im * 4 + 1}, [%ra+${o + 640}]; ld.shared.b32 %fa${im * 4 + 2}, [%ra+${o + 16}]; ld.shared.b32 %fa${im * 4 + 3}, [%ra+${o + 656}];`;
      }
      for (let jn = 0; jn < 4; jn++) {
        mma += `
  ld.shared.b32 %fb0, [%rb+${jn * 640 + ks * 32 + buf * 5120}]; ld.shared.b32 %fb1, [%rb+${jn * 640 + ks * 32 + 16 + buf * 5120}];`;
        for (let im = 0; im < 2; im++) {
          const c = (im * 4 + jn) * 4;
          mma += `
  mma.sync.aligned.m16n8k32.row.col.f32.${a.n}.${b.n}.f32 {%q${c}, %q${c + 1}, %q${c + 2}, %q${c + 3}}, {%fa${im * 4}, %fa${im * 4 + 1}, %fa${im * 4 + 2}, %fa${im * 4 + 3}}, {%fb0, %fb1}, {%q${c}, %q${c + 1}, %q${c + 2}, %q${c + 3}};`;
        }
      }
    }
    return mma;
  };
  /** One 64-byte K step: wait for its tile, barrier (also proves every warp is done with the buffer the next copy will overwrite), start the copy of the following step, multiply. */
  const step = (buf: number, more: string) => `
  cp.async.wait_group 0;
  bar.sync 0;
  ${more}
  ${mmaOf(buf)}`;
  /** Copy the next 64 bytes of K of both operand tiles into buffer `buf`, straight from global to shared memory (no register round trip). */
  const issue = (buf: number, guard: string) => `
  @${guard} cp.async.cg.shared.global [%r16+${buf * 5120}], [%g0], 16; @${guard} cp.async.cg.shared.global [%r16+${buf * 5120 + 2560}], [%g1], 16;
  @${guard} cp.async.cg.shared.global [%r17+${buf * 5120}], [%g2], 16; @${guard} cp.async.cg.shared.global [%r17+${buf * 5120 + 2560}], [%g3], 16;
  @${guard} add.u64 %g0, %g0, 64; @${guard} add.u64 %g1, %g1, 64; @${guard} add.u64 %g2, %g2, 64; @${guard} add.u64 %g3, %g3, 64;
  cp.async.commit_group;`;
  let promote = "";
  for (let k = 0; k < 4; k++)
    promote += `
  add.u32 %r31, %rowb, ${(k >> 1) * 16 + (k & 1) * 8}; mad.lo.u32 %r30, %r31, %r24, %r23; mul.wide.u32 %d13, %r30, 4; add.u64 %d13, %d13, %d3; ld.global.f32 %srv${k}, [%d13];`;
  for (let k = 0; k < 8; k++)
    promote += `
  add.u32 %r31, %colb, ${(k >> 1) * 8 + (k & 1)}; mad.lo.u32 %r30, %r31, %r24, %r23; mul.wide.u32 %d13, %r30, 4; add.u64 %d13, %d13, %d5; ld.global.f32 %scv${k}, [%d13];`;
  for (let im = 0; im < 2; im++)
    for (let jn = 0; jn < 4; jn++)
      for (let ri = 0; ri < 2; ri++)
        for (let cj = 0; cj < 2; cj++) {
          const x = (im * 4 + jn) * 4 + ri * 2 + cj;
          promote += `
  mul.f32 %f40, %q${x}, %srv${im * 2 + ri}; fma.rn.f32 %f${x}, %f40, %scv${jn * 2 + cj}, %f${x};`;
        }
  let out = "";
  for (let im = 0; im < 2; im++)
    for (let jn = 0; jn < 4; jn++)
      for (let ri = 0; ri < 2; ri++)
        for (let cj = 0; cj < 2; cj++) {
          const acc = `%f${(im * 4 + jn) * 4 + ri * 2 + cj}`;
          out += `
  add.u32 %r40, %rowb, ${im * 16 + ri * 8}; add.u32 %r41, %colb, ${jn * 8 + cj};
  setp.lt.u32 %p2, %r40, %r1; setp.lt.u32 %p3, %r41, %r2; and.pred %p4, %p2, %p3;
  mad.lo.u32 %r42, %r40, %r2, %r41; mul.wide.u32 %d13, %r42, 4; add.u64 %d13, %d13, %d1;
  setp.ne.u32 %p5, %r4, 0; and.pred %p6, %p5, %p4; mov.f32 %f43, 0f00000000; @%p6 ld.global.f32 %f43, [%d13]; add.f32 %f42, ${acc}, %f43;
  @%p4 st.global.f32 [%d13], %f42;`;
        }
  return `
.visible .entry g8_${i}${j}(.param .u64 po, .param .u64 pa, .param .u64 psa, .param .u64 pb, .param .u64 psb, .param .u32 pM, .param .u32 pN, .param .u32 pKp, .param .u32 pacc)
{
  .reg .pred %p<8>; .reg .b32 %r<48>; .reg .b64 %d<16>; .reg .f32 %f<48>; .reg .f32 %q<32>; .reg .f32 %srv<4>; .reg .f32 %scv<8>; .reg .b32 %fa<8>; .reg .b32 %fb<2>; .reg .b32 %ra; .reg .b32 %rb; .reg .b32 %rowb; .reg .b32 %colb; .reg .b64 %g<4>;
  .shared .align 16 .b8 sA[10240];
  .shared .align 16 .b8 sB[10240];
  ld.param.u64 %d1, [po]; ld.param.u64 %d2, [pa]; ld.param.u64 %d3, [psa]; ld.param.u64 %d4, [pb]; ld.param.u64 %d5, [psb];
  ld.param.u32 %r1, [pM]; ld.param.u32 %r2, [pN]; ld.param.u32 %r3, [pKp]; ld.param.u32 %r4, [pacc];
  shr.u32 %r24, %r3, 7;                                                                                // chunks per row
  mov.u32 %r5, %tid.x; and.b32 %r6, %r5, 31; shr.u32 %r7, %r5, 5; shr.u32 %r8, %r6, 2; and.b32 %r9, %r6, 3;  // lane, warp, group id, thread in group
  mov.u32 %r10, %ctaid.x; shl.b32 %r10, %r10, 6;                                                       // n0 of the block
  mov.u32 %r11, %ctaid.y; shl.b32 %r11, %r11, 6;                                                       // m0
  // cooperative loads: chunk c = tid + 128 q (16 bytes each), row c >> 2, 16-byte column c & 3
  shr.u32 %r12, %r5, 2; and.b32 %r13, %r5, 3; shl.b32 %r13, %r13, 4;
  add.u32 %r14, %r11, %r12; mad.lo.u32 %r14, %r14, %r3, %r13; cvt.u64.u32 %g0, %r14; add.u64 %g0, %g0, %d2;
  mul.wide.u32 %d6, %r3, 32; add.u64 %g1, %g0, %d6;                                                    // q = 1: 32 rows lower
  add.u32 %r14, %r10, %r12; mad.lo.u32 %r14, %r14, %r3, %r13; cvt.u64.u32 %g2, %r14; add.u64 %g2, %g2, %d4; add.u64 %g3, %g2, %d6;
  mad.lo.u32 %r15, %r12, 80, %r13; mov.u32 %r16, sA; add.u32 %r16, %r16, %r15; mov.u32 %r17, sB; add.u32 %r17, %r17, %r15;
  // fragment bases: warp (wm = w >> 1, wn = w & 1) owns rows wm*32.., columns wn*32..
  shr.u32 %r18, %r7, 1; and.b32 %r19, %r7, 1; shl.b32 %r18, %r18, 5; shl.b32 %r19, %r19, 5;
  add.u32 %r20, %r18, %r8; mul.lo.u32 %r20, %r20, 80; mad.lo.u32 %r21, %r9, 4, %r20; mov.u32 %ra, sA; add.u32 %ra, %ra, %r21;
  add.u32 %r20, %r19, %r8; mul.lo.u32 %r20, %r20, 80; mad.lo.u32 %r21, %r9, 4, %r20; mov.u32 %rb, sB; add.u32 %rb, %rb, %r21;
  add.u32 %rowb, %r11, %r18; add.u32 %rowb, %rowb, %r8;                                                  // output row of this thread's first fragment row
  add.u32 %colb, %r10, %r19; mad.lo.u32 %colb, %r9, 2, %colb;
  ${Array.from({ length: 32 }, (_, k) => `mov.f32 %f${k}, 0f00000000;`).join(" ")}
  mov.u32 %r22, 0; mov.u32 %r23, 0; setp.ne.u32 %p7, %r3, 0;
  ${issue(0, "%p7")}
LOOP:
  ${Array.from({ length: 32 }, (_, k) => `mov.f32 %q${k}, 0f00000000;`).join(" ")}
  ${step(0, issue(1, "%p7"))}
  add.u32 %r25, %r22, 128; setp.lt.u32 %p1, %r25, %r3;
  ${step(1, issue(0, "%p1"))}
  ${promote}
  add.u32 %r23, %r23, 1; mov.u32 %r22, %r25;
  @%p1 bra LOOP;
OUT:${out}
  ret;
}
`;
};

export const FP8_PTX =
  `
.version 8.4
.target sm_89
.address_size 64
` +
  FMT.map((f, i) => quantW(f, i) + quantT(f, i)).join("") +
  FMT.flatMap((a, i) => FMT.map((b, j) => gemm(a, b, i, j))).join("");
export const FP8_NAMES = ["q8w_0", "q8w_1", "q8t_0", "q8t_1", "g8_00", "g8_01", "g8_10", "g8_11"];

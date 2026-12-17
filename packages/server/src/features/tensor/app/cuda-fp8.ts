/**
 * FP8 matmul on the GPU's tensor cores (Ada and newer, compute capability 8.9+), as a second PTX module because it needs `.target sm_89`.
 * Operands are quantized on the device to 8-bit floats with one scale per row of the contracted dimension (per token for activations, per output channel for weights, per row for gradients),
 * then `mma.sync.m16n8k32` multiplies them with f32 accumulation and the scales are applied to the result. E4M3 for weights and activations, E5M2 for gradients.
 * Buffers are padded to 16 rows / 8 columns / 32 in K with zeros, so the multiply loop has no bounds checks.
 */
const hex = (x: number) => "0f" + new Uint32Array(Float32Array.of(x).buffer)[0]!.toString(16).toUpperCase().padStart(8, "0");

const FMT = [{ n: "e4m3", max: 448 }, { n: "e5m2", max: 57344 }] as const;

/** One thread per padded row: scale = amax / max, bytes = round(x / scale). Rows past `rows` (padding) are zero. `src[r * sr + k * sk]` lets one kernel read A or B in either storage order. */
const quant = (f: (typeof FMT)[number], i: number) => `
.visible .entry q8_${i}(.param .u64 po, .param .u64 ps, .param .u64 pa, .param .u32 prows, .param .u32 pK, .param .u32 psr, .param .u32 psk, .param .u32 pKp, .param .u32 pRp)
{
  .reg .pred %p<8>; .reg .b32 %r<20>; .reg .b64 %d<8>; .reg .f32 %f<8>; .reg .b16 %h<2>;
  ld.param.u64 %d1, [po]; ld.param.u64 %d2, [ps]; ld.param.u64 %d3, [pa];
  ld.param.u32 %r1, [prows]; ld.param.u32 %r2, [pK]; ld.param.u32 %r3, [psr]; ld.param.u32 %r4, [psk]; ld.param.u32 %r5, [pKp]; ld.param.u32 %r6, [pRp];
  mov.u32 %r7, %ctaid.x; mov.u32 %r8, %ntid.x; mov.u32 %r9, %tid.x; mad.lo.u32 %r10, %r7, %r8, %r9;   // this thread's row
  setp.ge.u32 %p0, %r10, %r6; @%p0 bra DONE;
  mul.wide.u32 %d4, %r10, %r5; add.u64 %d4, %d4, %d1;                                               // start of this row's bytes
  mul.wide.u32 %d5, %r10, 4; add.u64 %d5, %d5, %d2;                                                 // its scale
  setp.ge.u32 %p1, %r10, %r1; @%p1 bra ZERO;
  mov.f32 %f0, 0f00000000; mov.u32 %r11, 0;
AMAX:
  setp.ge.u32 %p2, %r11, %r2; @%p2 bra AMAXE;
  mad.lo.u32 %r12, %r10, %r3, 0; mad.lo.u32 %r12, %r11, %r4, %r12; mul.wide.u32 %d6, %r12, 4; add.u64 %d6, %d6, %d3; ld.global.f32 %f1, [%d6]; abs.f32 %f1, %f1; max.f32 %f0, %f0, %f1;
  add.u32 %r11, %r11, 1; bra AMAX;
AMAXE:
  setp.eq.f32 %p3, %f0, 0f00000000;
  mov.f32 %f2, ${hex(f.max)}; mov.f32 %f3, 0f3F800000;
  div.rn.f32 %f4, %f2, %f0; selp.f32 %f4, 0f00000000, %f4, %p3;                                      // x * (max / amax)
  div.rn.f32 %f5, %f0, %f2; selp.f32 %f5, %f3, %f5, %p3;                                             // dequant factor amax / max
  st.global.f32 [%d5], %f5;
  mov.u32 %r11, 0;
PACK:
  setp.ge.u32 %p2, %r11, %r5; @%p2 bra DONE;
  mov.f32 %f6, 0f00000000; mov.f32 %f7, 0f00000000;
  setp.lt.u32 %p4, %r11, %r2; add.u32 %r13, %r11, 1; setp.lt.u32 %p5, %r13, %r2;
  mad.lo.u32 %r12, %r10, %r3, 0; mad.lo.u32 %r12, %r11, %r4, %r12; mul.wide.u32 %d6, %r12, 4; add.u64 %d6, %d6, %d3; @%p4 ld.global.f32 %f6, [%d6];
  mad.lo.u32 %r12, %r10, %r3, 0; mad.lo.u32 %r12, %r13, %r4, %r12; mul.wide.u32 %d6, %r12, 4; add.u64 %d6, %d6, %d3; @%p5 ld.global.f32 %f7, [%d6];
  mul.f32 %f6, %f6, %f4; mul.f32 %f7, %f7, %f4;
  cvt.rn.satfinite.${f.n}x2.f32 %h0, %f7, %f6;                                                       // first value in the low byte
  cvt.u64.u32 %d7, %r11; add.u64 %d7, %d7, %d4; st.global.b16 [%d7], %h0;
  add.u32 %r11, %r11, 2; bra PACK;
ZERO:
  mov.f32 %f5, 0f00000000; st.global.f32 [%d5], %f5; mov.u32 %r11, 0;
ZL:
  setp.ge.u32 %p2, %r11, %r5; @%p2 bra DONE;
  mov.u32 %r14, 0; cvt.u64.u32 %d7, %r11; add.u64 %d7, %d7, %d4; st.global.u32 [%d7], %r14; add.u32 %r11, %r11, 4; bra ZL;
DONE:
  ret;
}
`;

/** The same for rows that are contiguous in memory (`sk == 1`): one warp per row, lanes stride over K so the loads coalesce, amax by shuffle. Block of 128 threads = 4 rows. */
const quantW = (f: (typeof FMT)[number], i: number) => `
.visible .entry q8w_${i}(.param .u64 po, .param .u64 ps, .param .u64 pa, .param .u32 prows, .param .u32 pK, .param .u32 psr, .param .u32 psk, .param .u32 pKp, .param .u32 pRp)
{
  .reg .pred %p<8>; .reg .b32 %r<20>; .reg .b64 %d<8>; .reg .f32 %f<10>; .reg .b16 %h<2>;
  ld.param.u64 %d1, [po]; ld.param.u64 %d2, [ps]; ld.param.u64 %d3, [pa];
  ld.param.u32 %r1, [prows]; ld.param.u32 %r2, [pK]; ld.param.u32 %r3, [psr]; ld.param.u32 %r5, [pKp]; ld.param.u32 %r6, [pRp];
  mov.u32 %r7, %ctaid.x; mov.u32 %r9, %tid.x; shr.u32 %r8, %r9, 5; and.b32 %r11, %r9, 31; mad.lo.u32 %r10, %r7, 4, %r8;   // row, lane %r11
  setp.ge.u32 %p0, %r10, %r6; @%p0 bra DONE;
  mul.wide.u32 %d4, %r10, %r5; add.u64 %d4, %d4, %d1;
  setp.ge.u32 %p1, %r10, %r1;
  mul.lo.u32 %r12, %r10, %r3; mul.wide.u32 %d5, %r12, 4; add.u64 %d5, %d5, %d3;                                       // this row's floats
  mov.f32 %f0, 0f00000000; mov.u32 %r13, %r11;
AMAX:
  setp.ge.u32 %p2, %r13, %r2; @%p2 bra AMAXE; @%p1 bra AMAXE;
  mul.wide.u32 %d6, %r13, 4; add.u64 %d6, %d6, %d5; ld.global.f32 %f1, [%d6]; abs.f32 %f1, %f1; max.f32 %f0, %f0, %f1;
  add.u32 %r13, %r13, 32; bra AMAX;
AMAXE:
  ${[16, 8, 4, 2, 1].map((o) => `shfl.sync.bfly.b32 %f8, %f0, ${o}, 31, 0xffffffff; max.f32 %f0, %f0, %f8;`).join(" ")}
  setp.eq.f32 %p3, %f0, 0f00000000;
  mov.f32 %f2, ${hex(f.max)}; mov.f32 %f3, 0f3F800000;
  div.rn.f32 %f4, %f2, %f0; selp.f32 %f4, 0f00000000, %f4, %p3;
  div.rn.f32 %f5, %f0, %f2; selp.f32 %f5, %f3, %f5, %p3; selp.f32 %f5, 0f00000000, %f5, %p1;
  setp.eq.u32 %p4, %r11, 0; mul.wide.u32 %d6, %r10, 4; add.u64 %d6, %d6, %d2; @%p4 st.global.f32 [%d6], %f5;
  shl.b32 %r13, %r11, 1;                                                                                           // pairs, 32 lanes x 2 values per step
PACK:
  setp.ge.u32 %p2, %r13, %r5; @%p2 bra DONE;
  mov.f32 %f6, 0f00000000; mov.f32 %f7, 0f00000000; add.u32 %r14, %r13, 1;
  setp.lt.u32 %p5, %r13, %r2; setp.lt.u32 %p6, %r14, %r2; not.pred %p7, %p1; and.pred %p5, %p5, %p7; and.pred %p6, %p6, %p7;
  mul.wide.u32 %d6, %r13, 4; add.u64 %d6, %d6, %d5; @%p5 ld.global.f32 %f6, [%d6];
  mul.wide.u32 %d6, %r14, 4; add.u64 %d6, %d6, %d5; @%p6 ld.global.f32 %f7, [%d6];
  mul.f32 %f6, %f6, %f4; mul.f32 %f7, %f7, %f4;
  cvt.rn.satfinite.${f.n}x2.f32 %h0, %f7, %f6;
  cvt.u64.u32 %d7, %r13; add.u64 %d7, %d7, %d4; st.global.b16 [%d7], %h0;
  add.u32 %r13, %r13, 64; bra PACK;
DONE:
  ret;
}
`;

/** For strided rows (`sk != 1`: the operand is read transposed): a 32 x 8 block, 32 adjacent rows by 8 slices of K, so reads stay coalesced across rows and the long K loop is split 8 ways. */
const quantT = (f: (typeof FMT)[number], i: number) => `
.visible .entry q8t_${i}(.param .u64 po, .param .u64 ps, .param .u64 pa, .param .u32 prows, .param .u32 pK, .param .u32 psr, .param .u32 psk, .param .u32 pKp, .param .u32 pRp)
{
  .reg .pred %p<8>; .reg .b32 %r<24>; .reg .b64 %d<8>; .reg .f32 %f<10>; .reg .b16 %h<2>;
  .shared .align 4 .f32 part[256];
  .shared .align 4 .f32 sc[32];
  ld.param.u64 %d1, [po]; ld.param.u64 %d2, [ps]; ld.param.u64 %d3, [pa];
  ld.param.u32 %r1, [prows]; ld.param.u32 %r2, [pK]; ld.param.u32 %r3, [psr]; ld.param.u32 %r4, [psk]; ld.param.u32 %r5, [pKp]; ld.param.u32 %r6, [pRp];
  mov.u32 %r7, %ctaid.x; mov.u32 %r9, %tid.x; mov.u32 %r8, %tid.y; mad.lo.u32 %r10, %r7, 32, %r9;                    // row, slice %r8
  setp.ge.u32 %p0, %r10, %r1;                                                                                           // padding row: all zeros, but still takes part in the barriers
  mul.lo.u32 %r12, %r10, %r3; mov.f32 %f0, 0f00000000; mov.u32 %r13, %r8;
AMAX:
  setp.ge.u32 %p2, %r13, %r2; @%p2 bra AMAXE; @%p0 bra AMAXE;
  mad.lo.u32 %r14, %r13, %r4, %r12; mul.wide.u32 %d6, %r14, 4; add.u64 %d6, %d6, %d3; ld.global.f32 %f1, [%d6]; abs.f32 %f1, %f1; max.f32 %f0, %f0, %f1;
  add.u32 %r13, %r13, 8; bra AMAX;
AMAXE:
  mov.u32 %r15, part; mad.lo.u32 %r16, %r8, 32, %r9; shl.b32 %r16, %r16, 2; add.u32 %r16, %r16, %r15; st.shared.f32 [%r16], %f0;
  bar.sync 0;
  setp.ne.u32 %p3, %r8, 0; @%p3 bra WAIT;
  mov.f32 %f0, 0f00000000;
  ${Array.from({ length: 8 }, (_, s) => `ld.shared.f32 %f1, [%r16+${s * 128}]; max.f32 %f0, %f0, %f1;`).join(" ")}
  setp.eq.f32 %p4, %f0, 0f00000000; mov.f32 %f2, ${hex(f.max)}; mov.f32 %f3, 0f3F800000;
  div.rn.f32 %f4, %f2, %f0; selp.f32 %f4, 0f00000000, %f4, %p4;
  div.rn.f32 %f5, %f0, %f2; selp.f32 %f5, %f3, %f5, %p4; selp.f32 %f5, 0f00000000, %f5, %p0;
  mov.u32 %r17, sc; mad.lo.u32 %r17, %r9, 4, %r17; st.shared.f32 [%r17], %f4;       // x * (max / amax)
  setp.ge.u32 %p5, %r10, %r6; mul.wide.u32 %d6, %r10, 4; add.u64 %d6, %d6, %d2; @!%p5 st.global.f32 [%d6], %f5;
WAIT:
  bar.sync 0;
  setp.ge.u32 %p5, %r10, %r6; @%p5 bra DONE;
  mov.u32 %r17, sc; mad.lo.u32 %r17, %r9, 4, %r17; ld.shared.f32 %f4, [%r17];
  mul.wide.u32 %d4, %r10, %r5; add.u64 %d4, %d4, %d1;
  shl.b32 %r13, %r8, 1;                                                                                                  // pairs: slice s takes k = 2s, 2s+16, ...
PACK:
  setp.ge.u32 %p2, %r13, %r5; @%p2 bra DONE;
  mov.f32 %f6, 0f00000000; mov.f32 %f7, 0f00000000; add.u32 %r14, %r13, 1;
  setp.lt.u32 %p6, %r13, %r2; setp.lt.u32 %p7, %r14, %r2; not.pred %p4, %p0; and.pred %p6, %p6, %p4; and.pred %p7, %p7, %p4;
  mad.lo.u32 %r18, %r13, %r4, %r12; mul.wide.u32 %d6, %r18, 4; add.u64 %d6, %d6, %d3; @%p6 ld.global.f32 %f6, [%d6];
  mad.lo.u32 %r18, %r14, %r4, %r12; mul.wide.u32 %d6, %r18, 4; add.u64 %d6, %d6, %d3; @%p7 ld.global.f32 %f7, [%d6];
  mul.f32 %f6, %f6, %f4; mul.f32 %f7, %f7, %f4;
  cvt.rn.satfinite.${f.n}x2.f32 %h0, %f7, %f6;
  cvt.u64.u32 %d7, %r13; add.u64 %d7, %d7, %d4; st.global.b16 [%d7], %h0;
  add.u32 %r13, %r13, 16; bra PACK;
DONE:
  ret;
}
`;

/** 64 x 64 output tile per block of four warps (each warp 32 x 32: two m16 by four n8 MMA tiles), K walked 64 bytes at a time. Both operand tiles are staged in shared memory
 *  (row stride 80 bytes, so the fragment loads hit 32 different banks) and the next K step is fetched into registers while the current one multiplies. */
const gemm = (a: (typeof FMT)[number], b: (typeof FMT)[number], i: number, j: number) => {
  const ld = (q: number, dst: string, ptr: string) => `ld.global.v4.b32 {${dst}}, [${ptr}];`;
  const pf = (r: number) => `%pf${r * 4}, %pf${r * 4 + 1}, %pf${r * 4 + 2}, %pf${r * 4 + 3}`;
  const loads = (guard: string) => [0, 1, 2, 3].map((r) => `@${guard} ${ld(r, pf(r), `%g${r}`)}`).join(" ");
  let mma = "";
  for (let ks = 0; ks < 2; ks++) {
    for (let im = 0; im < 2; im++) {
      const o = im * 1280 + ks * 32;
      mma += `
  ld.shared.b32 %fa${im * 4}, [%ra+${o}]; ld.shared.b32 %fa${im * 4 + 1}, [%ra+${o + 640}]; ld.shared.b32 %fa${im * 4 + 2}, [%ra+${o + 16}]; ld.shared.b32 %fa${im * 4 + 3}, [%ra+${o + 656}];`;
    }
    for (let jn = 0; jn < 4; jn++) {
      mma += `
  ld.shared.b32 %fb0, [%rb+${jn * 640 + ks * 32}]; ld.shared.b32 %fb1, [%rb+${jn * 640 + ks * 32 + 16}];`;
      for (let im = 0; im < 2; im++) {
        const c = (im * 4 + jn) * 4;
        mma += `
  mma.sync.aligned.m16n8k32.row.col.f32.${a.n}.${b.n}.f32 {%f${c}, %f${c + 1}, %f${c + 2}, %f${c + 3}}, {%fa${im * 4}, %fa${im * 4 + 1}, %fa${im * 4 + 2}, %fa${im * 4 + 3}}, {%fb0, %fb1}, {%f${c}, %f${c + 1}, %f${c + 2}, %f${c + 3}};`;
      }
    }
  }
  let out = "";
  for (let im = 0; im < 2; im++) for (let jn = 0; jn < 4; jn++) for (let ri = 0; ri < 2; ri++) for (let cj = 0; cj < 2; cj++) {
    const acc = `%f${(im * 4 + jn) * 4 + ri * 2 + cj}`;
    out += `
  add.u32 %r40, %rowb, ${im * 16 + ri * 8}; add.u32 %r41, %colb, ${jn * 8 + cj};
  setp.lt.u32 %p2, %r40, %r1; setp.lt.u32 %p3, %r41, %r2; and.pred %p4, %p2, %p3;
  mul.wide.u32 %d13, %r40, 4; add.u64 %d13, %d13, %d3; mov.f32 %f40, 0f00000000; @%p4 ld.global.f32 %f40, [%d13];
  mul.wide.u32 %d13, %r41, 4; add.u64 %d13, %d13, %d5; mov.f32 %f41, 0f00000000; @%p4 ld.global.f32 %f41, [%d13];
  mul.f32 %f42, ${acc}, %f40; mul.f32 %f42, %f42, %f41;
  mad.lo.u32 %r42, %r40, %r2, %r41; mul.wide.u32 %d13, %r42, 4; add.u64 %d13, %d13, %d1;
  setp.ne.u32 %p5, %r4, 0; and.pred %p6, %p5, %p4; mov.f32 %f43, 0f00000000; @%p6 ld.global.f32 %f43, [%d13]; add.f32 %f42, %f42, %f43;
  @%p4 st.global.f32 [%d13], %f42;`;
  }
  return `
.visible .entry g8_${i}${j}(.param .u64 po, .param .u64 pa, .param .u64 psa, .param .u64 pb, .param .u64 psb, .param .u32 pM, .param .u32 pN, .param .u32 pKp, .param .u32 pacc)
{
  .reg .pred %p<8>; .reg .b32 %r<48>; .reg .b64 %d<16>; .reg .f32 %f<48>; .reg .b32 %pf<16>; .reg .b32 %fa<8>; .reg .b32 %fb<2>; .reg .b32 %ra; .reg .b32 %rb; .reg .b32 %rowb; .reg .b32 %colb; .reg .b64 %g<4>;
  .shared .align 16 .b8 sA[5120];
  .shared .align 16 .b8 sB[5120];
  ld.param.u64 %d1, [po]; ld.param.u64 %d2, [pa]; ld.param.u64 %d3, [psa]; ld.param.u64 %d4, [pb]; ld.param.u64 %d5, [psb];
  ld.param.u32 %r1, [pM]; ld.param.u32 %r2, [pN]; ld.param.u32 %r3, [pKp]; ld.param.u32 %r4, [pacc];
  mov.u32 %r5, %tid.x; and.b32 %r6, %r5, 31; shr.u32 %r7, %r5, 5; shr.u32 %r8, %r6, 2; and.b32 %r9, %r6, 3;  // lane, warp, group id, thread in group
  mov.u32 %r10, %ctaid.x; shl.b32 %r10, %r10, 6;                                                       // n0 of the block
  mov.u32 %r11, %ctaid.y; shl.b32 %r11, %r11, 6;                                                       // m0
  // cooperative loads: chunk c = tid + 128 q (16 bytes each), row c >> 2, 16-byte column c & 3
  shr.u32 %r12, %r5, 2; and.b32 %r13, %r5, 3; shl.b32 %r13, %r13, 4;                                   // row (q = 0), byte column
  add.u32 %r14, %r11, %r12; mad.lo.u32 %r14, %r14, %r3, %r13; cvt.u64.u32 %g0, %r14; add.u64 %g0, %g0, %d2;
  mul.wide.u32 %d6, %r3, 32; add.u64 %g1, %g0, %d6;                                                    // q = 1: 32 rows lower
  add.u32 %r14, %r10, %r12; mad.lo.u32 %r14, %r14, %r3, %r13; cvt.u64.u32 %g2, %r14; add.u64 %g2, %g2, %d4; add.u64 %g3, %g2, %d6;
  mad.lo.u32 %r15, %r12, 80, %r13; mov.u32 %r16, sA; add.u32 %r16, %r16, %r15; mov.u32 %r17, sB; add.u32 %r17, %r17, %r15; // this thread's smem slot (q = 0); q = 1 is 32 rows on
  // fragment bases: warp (wm = w >> 1, wn = w & 1) owns rows wm*32.., columns wn*32..
  shr.u32 %r18, %r7, 1; and.b32 %r19, %r7, 1; shl.b32 %r18, %r18, 5; shl.b32 %r19, %r19, 5;           // wm*32, wn*32
  add.u32 %r20, %r18, %r8; mad.lo.u32 %r20, %r20, 80, 0; mad.lo.u32 %r21, %r9, 4, %r20; mov.u32 %ra, sA; add.u32 %ra, %ra, %r21;
  add.u32 %r20, %r19, %r8; mad.lo.u32 %r20, %r20, 80, 0; mad.lo.u32 %r21, %r9, 4, %r20; mov.u32 %rb, sB; add.u32 %rb, %rb, %r21;
  add.u32 %rowb, %r11, %r18; add.u32 %rowb, %rowb, %r8;                                                  // output row of this thread's first fragment row
  add.u32 %colb, %r10, %r19; mad.lo.u32 %colb, %r9, 2, %colb;
  ${Array.from({ length: 32 }, (_, k) => `mov.f32 %f${k}, 0f00000000;`).join(" ")}
  mov.u32 %r22, 0; setp.lt.u32 %p1, %r22, %r3;
  ${loads("%p1")}
LOOP:
  st.shared.v4.b32 [%r16], {${pf(0)}}; st.shared.v4.b32 [%r16+2560], {${pf(1)}};
  st.shared.v4.b32 [%r17], {${pf(2)}}; st.shared.v4.b32 [%r17+2560], {${pf(3)}};
  bar.sync 0;
  add.u32 %r22, %r22, 64; setp.lt.u32 %p1, %r22, %r3;
  @%p1 add.u64 %g0, %g0, 64; @%p1 add.u64 %g1, %g1, 64; @%p1 add.u64 %g2, %g2, 64; @%p1 add.u64 %g3, %g3, 64;
  ${loads("%p1")}
  ${mma}
  bar.sync 0;
  @%p1 bra LOOP;
OUT:${out}
  ret;
}
`;
};

export const FP8_PTX = `
.version 8.4
.target sm_89
.address_size 64
` + FMT.map((f, i) => quant(f, i) + quantW(f, i) + quantT(f, i)).join("") + FMT.flatMap((a, i) => FMT.map((b, j) => gemm(a, b, i, j))).join("");
export const FP8_NAMES = ["q8_0", "q8_1", "q8w_0", "q8w_1", "q8t_0", "q8t_1", "g8_00", "g8_01", "g8_10", "g8_11"];

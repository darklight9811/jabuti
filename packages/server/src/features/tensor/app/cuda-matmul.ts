/**
 * Shared-memory tiled matmul in PTX, generated for a thread tile of T x T outputs: `matmul` (T=1, 16x16 block tile) for narrow shapes and `matmulbig` (T=4, 64x64 block tile,
 * 16 accumulators per thread) for wide ones. 16x16 threads, K walked 16 at a time. `ta`/`tb` say that a / b are stored transposed, so one kernel serves the forward
 * pass and both backward matmuls; `acc` adds into the output. `ctaid.z` indexes a batch whose strides (in elements) are `sa`, `sb`, `so`.
 */
const kernel = (name: string, T: 1 | 4) => {
  const BM = 16 * T,
    lg = T === 1 ? 4 : 6,
    SZ = BM * 16,
    v = T === 4;
  const loadTile = (shared: string, mapT: string, base: string, rowBase: string, rowLim: string, tr: string) => {
    // One tile element per thread per q. `tr` (stored transposed) decides which of m/kk is contiguous in memory, so the global loads coalesce.
    let s = "";
    for (let q = 0; q < T; q++) {
      s += `
  add.u32 %r40, %r31, ${256 * q};
  and.b32 %r41, %r40, ${BM - 1}; shr.u32 %r42, %r40, 4; selp.u32 %r43, ${mapT === "a" ? "%r41, %r42" : "%r42, %r41"}, ${tr};   // m (or n)
  shr.u32 %r44, %r40, ${lg}; and.b32 %r45, %r40, 15; selp.u32 %r46, ${mapT === "a" ? "%r44, %r45" : "%r45, %r44"}, ${tr};   // kk
  add.u32 %r47, ${rowBase}, %r43; add.u32 %r48, %r15, %r46;
  setp.lt.u32 %p8, %r47, ${rowLim}; setp.lt.u32 %p9, %r48, %r2; and.pred %p8, %p8, %p9;
  ${mapT === "a" ? "mad.lo.u32 %r49, %r48, %r1, %r47; mad.lo.u32 %r50, %r47, %r2, %r48;" : "mad.lo.u32 %r49, %r47, %r2, %r48; mad.lo.u32 %r50, %r48, %r3, %r47;"} selp.u32 %r49, %r49, %r50, ${tr};
  mul.wide.u32 %rd4, %r49, 4; add.u64 %rd5, ${base}, %rd4; mov.f32 %f40, 0f00000000; @%p8 ld.global.f32 %f40, [%rd5];
  mad.lo.u32 %r51, %r46, ${BM}, %r43; shl.b32 %r51, %r51, 2; add.u32 %r51, %r51, ${shared}; st.shared.f32 [%r51], %f40;`;
    }
    return s;
  };
  const fma = Array.from({ length: 16 }, (_, kk) => {
    const a = v
      ? `ld.shared.v4.f32 {%f16, %f17, %f18, %f19}, [%r20+${kk * BM * 4}]; ld.shared.v4.f32 {%f20, %f21, %f22, %f23}, [%r21+${kk * BM * 4}];`
      : `ld.shared.f32 %f16, [%r20+${kk * BM * 4}]; ld.shared.f32 %f20, [%r21+${kk * BM * 4}];`;
    let m = "";
    for (let i = 0; i < T; i++) for (let j = 0; j < T; j++) m += ` fma.rn.f32 %f${i * T + j}, %f${16 + i}, %f${20 + j}, %f${i * T + j};`;
    return `  ${a}${m}`;
  }).join("\n");
  let store = "";
  for (let i = 0; i < T; i++) {
    store += `\n  add.u32 %r52, %r22, ${i}; setp.lt.u32 %p10, %r52, %r1; mul.lo.u32 %r53, %r52, %r3;`;
    for (let j = 0; j < T; j++)
      store += `
  add.u32 %r54, %r23, ${j}; setp.lt.u32 %p11, %r54, %r3; and.pred %p11, %p11, %p10; add.u32 %r55, %r53, %r54; mul.wide.u32 %rd8, %r55, 4; add.u64 %rd9, %rd1, %rd8;
  and.pred %p12, %p11, %p7; @%p12 ld.global.f32 %f24, [%rd9]; @%p12 add.f32 %f${i * T + j}, %f${i * T + j}, %f24; @%p11 st.global.f32 [%rd9], %f${i * T + j};`;
  }
  return `
.visible .entry ${name}(.param .u64 po, .param .u64 pa, .param .u64 pb, .param .u32 pM, .param .u32 pK, .param .u32 pN, .param .u32 pta, .param .u32 ptb, .param .u32 pacc, .param .u32 psa, .param .u32 psb, .param .u32 pso)
{
  .reg .pred %p<16>; .reg .b32 %r<64>; .reg .b64 %rd<16>; .reg .f32 %f<48>;
  .shared .align 16 .f32 sA${name}[${SZ}];
  .shared .align 16 .f32 sB${name}[${SZ}];
  ld.param.u64 %rd1, [po]; ld.param.u64 %rd2, [pa]; ld.param.u64 %rd3, [pb];
  ld.param.u32 %r1, [pM]; ld.param.u32 %r2, [pK]; ld.param.u32 %r3, [pN]; ld.param.u32 %r4, [pta]; ld.param.u32 %r5, [ptb]; ld.param.u32 %r6, [pacc];
  ld.param.u32 %r61, [psa]; ld.param.u32 %r62, [psb]; ld.param.u32 %r63, [pso];
  mov.u32 %r30, %ctaid.z;
  mul.wide.u32 %rd10, %r30, %r61; shl.b64 %rd10, %rd10, 2; add.u64 %rd2, %rd2, %rd10;
  mul.wide.u32 %rd10, %r30, %r62; shl.b64 %rd10, %rd10, 2; add.u64 %rd3, %rd3, %rd10;
  mul.wide.u32 %rd10, %r30, %r63; shl.b64 %rd10, %rd10, 2; add.u64 %rd1, %rd1, %rd10;
  mov.u32 %r9, %tid.x; mov.u32 %r13, %tid.y; mad.lo.u32 %r31, %r13, 16, %r9;
  mov.u32 %r7, %ctaid.x; shl.b32 %r10, %r7, ${lg};   // first column of this block
  mov.u32 %r11, %ctaid.y; shl.b32 %r14, %r11, ${lg}; // first row
  setp.ne.u32 %p5, %r4, 0; setp.ne.u32 %p6, %r5, 0; setp.ne.u32 %p7, %r6, 0;
  ${Array.from({ length: T * T }, (_, i) => `mov.f32 %f${i}, 0f00000000;`).join(" ")}
  mov.u32 %r15, 0; mov.u32 %r26, sA${name}; mov.u32 %r27, sB${name};
  mul.lo.u32 %r20, %r13, ${T * 4}; add.u32 %r20, %r20, %r26;   // this thread's rows of the A tile
  mul.lo.u32 %r21, %r9, ${T * 4}; add.u32 %r21, %r21, %r27;    // and columns of the B tile
  mad.lo.u32 %r22, %r13, ${T}, %r14; mad.lo.u32 %r23, %r9, ${T}, %r10;
LOOP:
  setp.ge.u32 %p4, %r15, %r2;
  @%p4 bra STORE;${loadTile("%r26", "a", "%rd2", "%r14", "%r1", "%p5")}${loadTile("%r27", "b", "%rd3", "%r10", "%r3", "%p6")}
  bar.sync 0;
${fma}
  bar.sync 0;
  add.u32 %r15, %r15, 16;
  bra LOOP;
STORE:${store}
  ret;
}
`;
};

export const MATMUL_PTX = kernel("matmul", 1) + kernel("matmulbig", 4);

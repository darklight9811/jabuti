use crate::par::{threads, P};
use rayon::prelude::*;
use std::cell::RefCell;

// BLIS-style GEMM: C (+)= op(A) . op(B), with A and B copied into small contiguous panels (which is also where a transposed operand is absorbed) and a register-tiled
// microkernel (6x16 with AVX2+FMA, a portable one elsewhere) walking them. Row blocks of C are the unit of parallelism.
const MR: usize = 6;
const NR: usize = 16;
const MC: usize = 96; // multiple of MR
const KC: usize = 256;
const NC: usize = 1024; // multiple of NR

thread_local! { static BUF: RefCell<(Vec<f32>, Vec<f32>)> = const { RefCell::new((Vec::new(), Vec::new())) }; }

#[derive(Clone, Copy)]
struct Op { a: *const f32, b: *const f32, m: usize, k: usize, n: usize, ta: bool, tb: bool }

pub(crate) fn use_avx2() -> bool {
    #[cfg(target_arch = "x86_64")]
    { static F: std::sync::OnceLock<bool> = std::sync::OnceLock::new(); *F.get_or_init(|| is_x86_feature_detected!("avx2") && is_x86_feature_detected!("fma")) }
    #[cfg(not(target_arch = "x86_64"))]
    { false }
}

/// A(i, kk) for the panel [ic, ic+mc) x [pc, pc+kc), MR rows at a time, k-major inside a panel, zero padded.
unsafe fn pack_a(dst: &mut [f32], o: Op, ic: usize, mc: usize, pc: usize, kc: usize) {
    let mut d = 0;
    for ir in (0..mc).step_by(MR) {
        let rows = MR.min(mc - ir);
        for kk in 0..kc {
            for r in 0..MR {
                dst[d + kk * MR + r] = if r < rows {
                    let (i, k) = (ic + ir + r, pc + kk);
                    *if o.ta { o.a.add(k * o.m + i) } else { o.a.add(i * o.k + k) }
                } else { 0.0 };
            }
        }
        d += kc * MR;
    }
}

/// B(kk, j) for [pc, pc+kc) x [jc, jc+nc), NR columns at a time, zero padded.
unsafe fn pack_b(dst: &mut [f32], o: Op, pc: usize, kc: usize, jc: usize, nc: usize) {
    let mut d = 0;
    for jr in (0..nc).step_by(NR) {
        let cols = NR.min(nc - jr);
        for kk in 0..kc {
            for c in 0..NR {
                dst[d + kk * NR + c] = if c < cols {
                    let (k, j) = (pc + kk, jc + jr + c);
                    *if o.tb { o.b.add(j * o.k + k) } else { o.b.add(k * o.n + j) }
                } else { 0.0 };
            }
        }
        d += kc * NR;
    }
}

/// tile (MR x NR, row-major) into C, `mr` x `nr` of it; overwrite on the first k block of a non-accumulating call, add otherwise.
#[inline(always)]
unsafe fn store(tile: &[f32; MR * NR], c: *mut f32, ldc: usize, mr: usize, nr: usize, first: bool) {
    for i in 0..mr {
        let row = c.add(i * ldc);
        for j in 0..nr {
            let v = tile[i * NR + j];
            *row.add(j) = if first { v } else { *row.add(j) + v };
        }
    }
}

unsafe fn ukr_generic(kc: usize, ap: *const f32, bp: *const f32, c: *mut f32, ldc: usize, mr: usize, nr: usize, first: bool) {
    let mut acc = [0f32; MR * NR];
    for p in 0..kc {
        let a = ap.add(p * MR);
        let b = bp.add(p * NR);
        for i in 0..MR {
            let ai = *a.add(i);
            for j in 0..NR { acc[i * NR + j] += ai * *b.add(j); }
        }
    }
    store(&acc, c, ldc, mr, nr, first);
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2,fma")]
unsafe fn ukr_avx2(kc: usize, ap: *const f32, bp: *const f32, c: *mut f32, ldc: usize, mr: usize, nr: usize, first: bool) {
    use std::arch::x86_64::*;
    let z = _mm256_setzero_ps();
    let (mut c00, mut c01, mut c10, mut c11, mut c20, mut c21) = (z, z, z, z, z, z);
    let (mut c30, mut c31, mut c40, mut c41, mut c50, mut c51) = (z, z, z, z, z, z);
    for p in 0..kc {
        let a = ap.add(p * MR);
        let b = bp.add(p * NR);
        let (b0, b1) = (_mm256_loadu_ps(b), _mm256_loadu_ps(b.add(8)));
        let x = _mm256_broadcast_ss(&*a); c00 = _mm256_fmadd_ps(x, b0, c00); c01 = _mm256_fmadd_ps(x, b1, c01);
        let x = _mm256_broadcast_ss(&*a.add(1)); c10 = _mm256_fmadd_ps(x, b0, c10); c11 = _mm256_fmadd_ps(x, b1, c11);
        let x = _mm256_broadcast_ss(&*a.add(2)); c20 = _mm256_fmadd_ps(x, b0, c20); c21 = _mm256_fmadd_ps(x, b1, c21);
        let x = _mm256_broadcast_ss(&*a.add(3)); c30 = _mm256_fmadd_ps(x, b0, c30); c31 = _mm256_fmadd_ps(x, b1, c31);
        let x = _mm256_broadcast_ss(&*a.add(4)); c40 = _mm256_fmadd_ps(x, b0, c40); c41 = _mm256_fmadd_ps(x, b1, c41);
        let x = _mm256_broadcast_ss(&*a.add(5)); c50 = _mm256_fmadd_ps(x, b0, c50); c51 = _mm256_fmadd_ps(x, b1, c51);
    }
    if mr == MR && nr == NR { // full tile: straight to C
        let rows = [(c00, c01), (c10, c11), (c20, c21), (c30, c31), (c40, c41), (c50, c51)];
        for (i, (l, h)) in rows.into_iter().enumerate() {
            let r = c.add(i * ldc);
            if first { _mm256_storeu_ps(r, l); _mm256_storeu_ps(r.add(8), h); }
            else { _mm256_storeu_ps(r, _mm256_add_ps(_mm256_loadu_ps(r), l)); _mm256_storeu_ps(r.add(8), _mm256_add_ps(_mm256_loadu_ps(r.add(8)), h)); }
        }
        return;
    }
    let mut tile = [0f32; MR * NR];
    let t = tile.as_mut_ptr();
    for (i, (l, h)) in [(c00, c01), (c10, c11), (c20, c21), (c30, c31), (c40, c41), (c50, c51)].into_iter().enumerate() {
        _mm256_storeu_ps(t.add(i * NR), l);
        _mm256_storeu_ps(t.add(i * NR + 8), h);
    }
    store(&tile, c, ldc, mr, nr, first);
}

#[cfg(target_arch = "aarch64")]
#[target_feature(enable = "neon")]
unsafe fn ukr_neon(kc: usize, ap: *const f32, bp: *const f32, c: *mut f32, ldc: usize, mr: usize, nr: usize, first: bool) {
    use std::arch::aarch64::*;
    let mut acc = [[vdupq_n_f32(0.0); 4]; MR]; // 24 of the 32 vector registers
    for p in 0..kc {
        let a = ap.add(p * MR);
        let b = bp.add(p * NR);
        let (b0, b1, b2, b3) = (vld1q_f32(b), vld1q_f32(b.add(4)), vld1q_f32(b.add(8)), vld1q_f32(b.add(12)));
        let (a03, a45) = (vld1q_f32(a), vld1_f32(a.add(4))); // two floats for the last rows: never read past the panel
        macro_rules! row { ($i:expr, $f:ident, $l:literal, $v:expr) => { acc[$i][0] = $f::<$l>(acc[$i][0], b0, $v); acc[$i][1] = $f::<$l>(acc[$i][1], b1, $v); acc[$i][2] = $f::<$l>(acc[$i][2], b2, $v); acc[$i][3] = $f::<$l>(acc[$i][3], b3, $v); } }
        row!(0, vfmaq_laneq_f32, 0, a03); row!(1, vfmaq_laneq_f32, 1, a03); row!(2, vfmaq_laneq_f32, 2, a03); row!(3, vfmaq_laneq_f32, 3, a03);
        row!(4, vfmaq_lane_f32, 0, a45); row!(5, vfmaq_lane_f32, 1, a45);
    }
    if mr == MR && nr == NR { // full tile: straight to C
        for i in 0..MR {
            let r = c.add(i * ldc);
            for q in 0..4 { let d = r.add(q * 4); vst1q_f32(d, if first { acc[i][q] } else { vaddq_f32(vld1q_f32(d), acc[i][q]) }); }
        }
        return;
    }
    let mut tile = [0f32; MR * NR];
    for i in 0..MR { for q in 0..4 { vst1q_f32(tile.as_mut_ptr().add(i * NR + q * 4), acc[i][q]); } }
    store(&tile, c, ldc, mr, nr, first);
}

unsafe fn micro(avx: bool, kc: usize, ap: *const f32, bp: *const f32, c: *mut f32, ldc: usize, mr: usize, nr: usize, first: bool) {
    let _ = avx;
    #[cfg(target_arch = "x86_64")]
    if avx { return ukr_avx2(kc, ap, bp, c, ldc, mr, nr, first); }
    #[cfg(target_arch = "aarch64")]
    { ukr_neon(kc, ap, bp, c, ldc, mr, nr, first) } // NEON is part of every aarch64 CPU
    #[cfg(not(target_arch = "aarch64"))]
    ukr_generic(kc, ap, bp, c, ldc, mr, nr, first)
}

/// One block of rows [ic, ic+mc) of C against all of B.
unsafe fn row_block(o: Op, c: *mut f32, ic: usize, avx: bool, acc: bool) {
    let mc = MC.min(o.m - ic);
    BUF.with(|b| {
        let (ap, bp) = &mut *b.borrow_mut();
        if ap.len() < MC * KC { ap.resize(MC * KC, 0.0); }
        if bp.len() < KC * NC { bp.resize(KC * NC, 0.0); }
        for jc in (0..o.n).step_by(NC) {
            let nc = NC.min(o.n - jc);
            for pc in (0..o.k).step_by(KC) {
                let kc = KC.min(o.k - pc);
                pack_b(bp, o, pc, kc, jc, nc);
                pack_a(ap, o, ic, mc, pc, kc);
                let first = pc == 0 && !acc;
                for jr in (0..nc).step_by(NR) {
                    for ir in (0..mc).step_by(MR) {
                        micro(avx, kc, ap.as_ptr().add(ir / MR * kc * MR), bp.as_ptr().add(jr / NR * kc * NR), c.add((ic + ir) * o.n + jc + jr), o.n, MR.min(mc - ir), NR.min(nc - jr), first);
                    }
                }
            }
        }
    });
}

/// One row times a matrix, or a matrix times one column: what a decoding step is made of. Copying the operands into panels costs more than these products.
#[inline(always)]
unsafe fn vector(c: *mut f32, o: Op, acc: bool) {
    let len = |p: *const f32, n: usize| std::slice::from_raw_parts(p, n);
    let c = std::slice::from_raw_parts_mut(c, o.m * o.n);
    if !acc { c.fill(0.0); }
    if o.m == 1 { // c[j] += a[k] * b[k][j], four rows of B per pass over c
        let (a, row) = (len(o.a, o.k), |k: usize| len(o.b.add(k * o.n), o.n));
        let mut k = 0;
        while k + 4 <= o.k {
            let (r0, r1, r2, r3) = (row(k), row(k + 1), row(k + 2), row(k + 3));
            for j in 0..o.n { c[j] += a[k] * r0[j] + a[k + 1] * r1[j] + a[k + 2] * r2[j] + a[k + 3] * r3[j]; }
            k += 4;
        }
        for k in k..o.k { for (c, &v) in c.iter_mut().zip(row(k)) { *c += a[k] * v; } }
    } else { // c[i] += row i of A . b, sixteen lanes at a time (float sums are not vectorized on their own)
        let b = len(o.b, o.k);
        for (i, c) in c.iter_mut().enumerate() {
            let (x, y) = (len(o.a.add(i * o.k), o.k).chunks_exact(16), b.chunks_exact(16));
            let mut sum: f32 = x.remainder().iter().zip(y.remainder()).map(|(x, y)| x * y).sum();
            let mut lanes = [0f32; 16];
            for (x, y) in x.zip(y) { for l in 0..16 { lanes[l] += x[l] * y[l]; } }
            sum += lanes.iter().sum::<f32>();
            *c += sum;
        }
    }
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2,fma")]
unsafe fn vector_avx2(c: *mut f32, o: Op, acc: bool) { vector(c, o, acc) }

unsafe fn gemm(c: *mut f32, o: Op, acc: bool) {
    if o.m == 0 || o.n == 0 { return; }
    if o.k == 0 {
        if !acc { std::slice::from_raw_parts_mut(c, o.m * o.n).fill(0.0); }
        return;
    }
    let avx = use_avx2();
    let small = 2 * o.m * o.n * o.k < 4_000_000;
    // row-major operands as they lie in memory: a lone row of B's columns (tb) or a transposed A would need strides
    if small && ((o.m == 1 && !o.tb) || (o.n == 1 && !o.ta)) {
        #[cfg(target_arch = "x86_64")]
        if avx { return vector_avx2(c, o, acc); }
        return vector(c, o, acc);
    }
    let blocks = o.m.div_ceil(MC);
    let cp = P(c);
    let (a, b) = (P::new(o.a), P::new(o.b));
    let work = |blk: usize| { let o = Op { a: a.ptr(), b: b.ptr(), ..o }; row_block(o, cp.ptr(), blk * MC, avx, acc) };
    if small || threads() == 1 { (0..blocks).for_each(work) } else { (0..blocks).into_par_iter().for_each(work) }
}

/// out (+)= op(a) . op(b); op(a) is m x k (a stored k x m when `ta`), op(b) is k x n (b stored n x k when `tb`).
///
/// # Safety
/// All pointers must be valid for the sizes implied by the dimensions, and `out` must not overlap `a` or `b`.
#[no_mangle]
pub unsafe extern "C" fn jb_matmul(out: *mut f32, a: *const f32, b: *const f32, m: u32, k: u32, n: u32, ta: u32, tb: u32, acc: u32) {
    gemm(out, Op { a, b, m: m as usize, k: k as usize, n: n as usize, ta: ta != 0, tb: tb != 0 }, acc != 0);
}

/// `batch` independent matmuls whose operands are `sa`/`sb`/`so` elements apart. Small ones run side by side across the pool.
///
/// # Safety
/// As `jb_matmul`, for every batch item; the outputs must not overlap each other.
#[no_mangle]
pub unsafe extern "C" fn jb_matmul_batch(out: *mut f32, a: *const f32, b: *const f32, m: u32, k: u32, n: u32, ta: u32, tb: u32, acc: u32, batch: u32, sa: u32, sb: u32, so: u32) {
    let (m, k, n) = (m as usize, k as usize, n as usize);
    let (po, pa, pb) = (P(out), P::new(a), P::new(b));
    let one = move |i: usize| {
        let o = Op { a: pa.ptr().add(i * sa as usize), b: pb.ptr().add(i * sb as usize), m, k, n, ta: ta != 0, tb: tb != 0 };
        gemm_serial(po.ptr().add(i * so as usize), o, acc != 0)
    };
    if batch > 1 && 2 * m * n * k < 4_000_000 && threads() > 1 { (0..batch as usize).into_par_iter().for_each(|i| one(i)) }
    else { for i in 0..batch as usize { let o = Op { a: pa.ptr().add(i * sa as usize), b: pb.ptr().add(i * sb as usize), m, k, n, ta: ta != 0, tb: tb != 0 }; gemm(po.ptr().add(i * so as usize), o, acc != 0) } }
}

/// `gemm` without the pool, for use inside a parallel batch.
unsafe fn gemm_serial(c: *mut f32, o: Op, acc: bool) {
    if o.m == 0 || o.n == 0 { return; }
    if o.k == 0 { if !acc { std::slice::from_raw_parts_mut(c, o.m * o.n).fill(0.0); } return; }
    let avx = use_avx2();
    for blk in 0..o.m.div_ceil(MC) { row_block(o, c, blk * MC, avx, acc) }
}

/// `c (+)= op(a) . op(b)` on the calling thread (for kernels that already run inside a parallel loop).
///
/// # Safety
/// As `jb_matmul`.
pub(crate) unsafe fn sgemm(c: *mut f32, a: *const f32, b: *const f32, m: usize, k: usize, n: usize, ta: bool, tb: bool, acc: bool) {
    gemm_serial(c, Op { a, b, m, k, n, ta, tb }, acc)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn naive(a: &[f32], b: &[f32], m: usize, k: usize, n: usize, ta: bool, tb: bool) -> Vec<f32> {
        let mut c = vec![0f32; m * n];
        for i in 0..m { for j in 0..n { for p in 0..k {
            let x = if ta { a[p * m + i] } else { a[i * k + p] };
            let y = if tb { b[j * k + p] } else { b[p * n + j] };
            c[i * n + j] += x * y;
        } } }
        c
    }

    fn fill(n: usize, seed: u32) -> Vec<f32> { let mut s = seed; (0..n).map(|_| { s = s.wrapping_mul(1664525).wrapping_add(1013904223); (s >> 8) as f32 / 16777216.0 - 0.5 }).collect() }

    /// Every transpose combination on shapes that are not multiples of the tile (6x16), the panel depth (256) or the row block (96): the kernel in use on this CPU against the obvious loop.
    #[test]
    fn gemm_matches_the_naive_loop() {
        for &(m, k, n) in &[(1, 1, 1), (5, 7, 3), (6, 16, 16), (7, 17, 33), (97, 300, 19), (100, 257, 130)] {
            for &(ta, tb) in &[(false, false), (true, false), (false, true), (true, true)] {
                let (a, b) = (fill(m * k, 1), fill(k * n, 2));
                let mut c = vec![0f32; m * n];
                unsafe { jb_matmul(c.as_mut_ptr(), a.as_ptr(), b.as_ptr(), m as u32, k as u32, n as u32, ta as u32, tb as u32, 0) };
                let want = naive(&a, &b, m, k, n, ta, tb);
                let err = c.iter().zip(&want).map(|(x, y)| (x - y).abs()).fold(0f32, f32::max);
                assert!(err < 1e-3 * (k as f32).sqrt(), "{m}x{k}x{n} ta={ta} tb={tb}: max error {err}");
                unsafe { jb_matmul(c.as_mut_ptr(), a.as_ptr(), b.as_ptr(), m as u32, k as u32, n as u32, ta as u32, tb as u32, 1) }; // accumulate: twice the result
                let err2 = c.iter().zip(&want).map(|(x, y)| (x - 2.0 * y).abs()).fold(0f32, f32::max);
                assert!(err2 < 2e-3 * (k as f32).sqrt(), "accumulate {m}x{k}x{n}: {err2}");
            }
        }
    }

    #[test]
    fn the_portable_kernel_agrees_too() {
        let (m, k, n) = (MR, 37, NR);
        let (a, b) = (fill(m * k, 3), fill(k * n, 4));
        let o = Op { a: a.as_ptr(), b: b.as_ptr(), m, k, n, ta: false, tb: false };
        let (mut ap, mut bp, mut c) = (vec![0f32; MR * k], vec![0f32; NR * k], vec![0f32; m * n]);
        unsafe { pack_a(&mut ap, o, 0, m, 0, k); pack_b(&mut bp, o, 0, k, 0, n); ukr_generic(k, ap.as_ptr(), bp.as_ptr(), c.as_mut_ptr(), n, m, n, true); }
        let want = naive(&a, &b, m, k, n, false, false);
        assert!(c.iter().zip(&want).all(|(x, y)| (x - y).abs() < 1e-3));
    }
}

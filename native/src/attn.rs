//! Fused causal attention for one head: out = softmax(scale * q k^T, causal) v, per sequence, without ever building the [t, t] score matrix.
//! Forward keeps one row of scores at a time and the log-sum-exp of each row; backward recomputes the probabilities from it (two passes, so each output row has one writer).
//! Work is done in blocks of 64 query rows through the GEMM kernel (scores of a block against the keys it can see, softmax, then the weighted sum), so memory is O(64 t) instead of O(t^2) and the masked half is skipped.
use crate::fastmath::fexp;
use crate::matmul::sgemm;
use crate::par::{ranges, P};

type Cf = *const f32;
type Mf = *mut f32;

/// Dot product in eight independent lanes: the compiler vectorizes this (a plain running sum it may not reorder).
#[inline(always)]
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut acc = [0f32; 8];
    let (ca, cb) = (a.chunks_exact(8), b.chunks_exact(8));
    let (ra, rb) = (ca.remainder(), cb.remainder());
    for (x, y) in ca.zip(cb) { for l in 0..8 { acc[l] += x[l] * y[l]; } }
    acc.iter().sum::<f32>() + ra.iter().zip(rb).map(|(x, y)| x * y).sum::<f32>()
}

const BQ: usize = 64;

#[derive(Clone, Copy)]
struct A { out: P<f32>, lse: P<f32>, q: P<f32>, k: P<f32>, v: P<f32>, g: P<f32>, d: P<f32>, dq: P<f32>, dk: P<f32>, dv: P<f32>, t: usize, hs: usize, scale: f32 }

/// Query blocks `[lo, hi)` of the flattened [batch * blocks].
#[inline(always)]
unsafe fn fwd_body(a: A, lo: usize, hi: usize) {
    let (t, hs) = (a.t, a.hs);
    let nb = t.div_ceil(BQ);
    let mut s = vec![0f32; BQ * t];
    for blk in lo..hi {
        let (b, i0) = (blk / nb, (blk % nb) * BQ);
        let (rows, l, base) = (BQ.min(t - i0), (i0 + BQ).min(t), b * t * hs);
        sgemm(s.as_mut_ptr(), a.q.0.add(base + i0 * hs), a.k.0.add(base), rows, hs, l, false, true, false);
        for r in 0..rows {
            let (i, row) = (i0 + r, &mut s[r * l..(r + 1) * l]);
            let m = row[..=i].iter().fold(f32::NEG_INFINITY, |m, &x| m.max(x * a.scale));
            let mut sum = 0f32;
            for x in row[..=i].iter_mut() { *x = fexp(*x * a.scale - m); sum += *x; }
            let inv = 1.0 / sum;
            for x in row[..=i].iter_mut() { *x *= inv; }
            row[i + 1..].fill(0.0);
            *a.lse.0.add(b * t + i) = m + sum.ln();
        }
        sgemm(a.out.0.add(base + i0 * hs), s.as_ptr(), a.v.0.add(base), rows, l, hs, false, false, false);
    }
}

/// D[r] = dout_r . out_r
unsafe fn dd(a: A, lo: usize, hi: usize) {
    for r in lo..hi { *a.d.0.add(r) = dot(std::slice::from_raw_parts(a.g.0.add(r * a.hs), a.hs), std::slice::from_raw_parts(a.out.0.add(r * a.hs), a.hs)); }
}

/// dq of query blocks `[lo, hi)`: P = exp(scale S - lse), dS = P (dP - D), dq += scale dS K.
#[inline(always)]
unsafe fn dq_body(a: A, lo: usize, hi: usize) {
    let (t, hs) = (a.t, a.hs);
    let nb = t.div_ceil(BQ);
    let (mut p, mut dp) = (vec![0f32; BQ * t], vec![0f32; BQ * t]);
    for blk in lo..hi {
        let (b, i0) = (blk / nb, (blk % nb) * BQ);
        let (rows, l, base) = (BQ.min(t - i0), (i0 + BQ).min(t), b * t * hs);
        sgemm(p.as_mut_ptr(), a.q.0.add(base + i0 * hs), a.k.0.add(base), rows, hs, l, false, true, false);
        sgemm(dp.as_mut_ptr(), a.g.0.add(base + i0 * hs), a.v.0.add(base), rows, hs, l, false, true, false);
        for r in 0..rows {
            let (i, lse, d) = (i0 + r, *a.lse.0.add(b * t + i0 + r), *a.d.0.add(b * t + i0 + r));
            for j in 0..l {
                let (pp, i_) = (&mut p[r * l + j], r * l + j);
                *pp = if j <= i { fexp(*pp * a.scale - lse) } else { 0.0 };
                dp[i_] = *pp * (dp[i_] - d) * a.scale;
            }
        }
        sgemm(a.dq.0.add(base + i0 * hs), dp.as_ptr(), a.k.0.add(base), rows, l, hs, false, false, true);
    }
}

/// dk and dv of key blocks `[lo, hi)`: the queries from the block's first row on are the ones that see it.
#[inline(always)]
unsafe fn dkv_body(a: A, lo: usize, hi: usize) {
    let (t, hs) = (a.t, a.hs);
    let nb = t.div_ceil(BQ);
    let (mut p, mut dp) = (vec![0f32; BQ * t], vec![0f32; BQ * t]);
    for blk in lo..hi {
        let (b, j0) = (blk / nb, (blk % nb) * BQ);
        let (kb, m, base) = (BQ.min(t - j0), t - j0, b * t * hs);
        sgemm(p.as_mut_ptr(), a.q.0.add(base + j0 * hs), a.k.0.add(base + j0 * hs), m, hs, kb, false, true, false); // [queries j0.., keys of the block]
        sgemm(dp.as_mut_ptr(), a.g.0.add(base + j0 * hs), a.v.0.add(base + j0 * hs), m, hs, kb, false, true, false);
        for r in 0..m {
            let (i, lse, d) = (j0 + r, *a.lse.0.add(b * t + j0 + r), *a.d.0.add(b * t + j0 + r));
            for c in 0..kb {
                let (pp, i_) = (&mut p[r * kb + c], r * kb + c);
                *pp = if j0 + c <= i { fexp(*pp * a.scale - lse) } else { 0.0 };
                dp[i_] = *pp * (dp[i_] - d) * a.scale;
            }
        }
        if !a.dk.0.is_null() { sgemm(a.dk.0.add(base + j0 * hs), dp.as_ptr(), a.q.0.add(base + j0 * hs), kb, m, hs, true, false, true); }
        // p still holds the (masked) probabilities: dv += P^T dout
        if !a.dv.0.is_null() { sgemm(a.dv.0.add(base + j0 * hs), p.as_ptr(), a.g.0.add(base + j0 * hs), kb, m, hs, true, false, true); }
    }
}

macro_rules! variants {
    ($name:ident, $avx:ident, $body:ident) => {
        #[cfg(target_arch = "x86_64")]
        #[target_feature(enable = "avx2,fma")]
        unsafe fn $avx(a: A, lo: usize, hi: usize) { $body(a, lo, hi) }
        unsafe fn $name(a: A, lo: usize, hi: usize) {
            #[cfg(target_arch = "x86_64")]
            if crate::matmul::use_avx2() { return $avx(a, lo, hi); }
            $body(a, lo, hi)
        }
    };
}
variants!(fwd, fwd_avx, fwd_body);
variants!(dq, dq_avx, dq_body);
variants!(dkv, dkv_avx, dkv_body);

/// Causal attention of `batch` sequences of `t` rows of width `hs`. `lse` receives one log-sum-exp per row, which backward needs.
///
/// # Safety
/// `q`, `k`, `v`, `out` hold `batch * t * hs` floats and `lse` `batch * t`; `out` and `lse` do not overlap the inputs.
#[no_mangle]
pub unsafe extern "C" fn jb_attn(out: Mf, lse: Mf, q: Cf, k: Cf, v: Cf, batch: u32, t: u32, hs: u32, scale: f32) {
    let (batch, t, hs) = (batch as usize, t as usize, hs as usize);
    if t == 0 || hs == 0 { return; }
    let z = P(std::ptr::null_mut::<f32>());
    let a = A { out: P(out), lse: P(lse), q: P::new(q), k: P::new(k), v: P::new(v), g: z, d: z, dq: z, dk: z, dv: z, t, hs, scale };
    ranges(batch * t.div_ceil(BQ), BQ * t * hs, move |lo, hi| fwd(a, lo, hi));
}

/// Gradients of `jb_attn`: `dq`, `dk`, `dv` (each may be null when that input needs none) are accumulated into.
///
/// # Safety
/// As `jb_attn`; `g` is the output gradient and `out`/`lse` come from the forward pass.
#[no_mangle]
pub unsafe extern "C" fn jb_attn_back(dq_: Mf, dk_: Mf, dv_: Mf, g: Cf, out: Cf, lse: Cf, q: Cf, k: Cf, v: Cf, batch: u32, t: u32, hs: u32, scale: f32) {
    let (batch, t, hs) = (batch as usize, t as usize, hs as usize);
    if t == 0 || hs == 0 { return; }
    let mut dvec = vec![0f32; batch * t];
    let a = A { out: P::new(out), lse: P::new(lse), q: P::new(q), k: P::new(k), v: P::new(v), g: P::new(g), d: P(dvec.as_mut_ptr()), dq: P(dq_), dk: P(dk_), dv: P(dv_), t, hs, scale };
    ranges(batch * t, hs, move |lo, hi| dd(a, lo, hi));
    let blocks = batch * t.div_ceil(BQ);
    if !dq_.is_null() { ranges(blocks, BQ * t * hs, move |lo, hi| dq(a, lo, hi)); }
    if !dk_.is_null() || !dv_.is_null() { ranges(blocks, BQ * t * hs, move |lo, hi| dkv(a, lo, hi)); }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fill(n: usize, seed: u32) -> Vec<f32> { let mut s = seed; (0..n).map(|_| { s = s.wrapping_mul(1664525).wrapping_add(1013904223); (s >> 8) as f32 / 16777216.0 - 0.5 }).collect() }

    /// The matrix way: scores, causal softmax, weighted sum, and the textbook backward.
    fn reference(q: &[f32], k: &[f32], v: &[f32], g: &[f32], b: usize, t: usize, hs: usize, scale: f32) -> (Vec<f32>, Vec<f32>, Vec<f32>, Vec<f32>) {
        let (mut out, mut dq, mut dk, mut dv) = (vec![0f32; b * t * hs], vec![0f32; b * t * hs], vec![0f32; b * t * hs], vec![0f32; b * t * hs]);
        for bi in 0..b {
            let o = bi * t * hs;
            let mut p = vec![0f32; t * t];
            for i in 0..t {
                let mut m = f32::NEG_INFINITY;
                for j in 0..=i { let s: f32 = (0..hs).map(|d| q[o + i * hs + d] * k[o + j * hs + d]).sum::<f32>() * scale; p[i * t + j] = s; m = m.max(s); }
                let mut l = 0f32;
                for j in 0..=i { p[i * t + j] = (p[i * t + j] - m).exp(); l += p[i * t + j]; }
                for j in 0..=i { p[i * t + j] /= l; for d in 0..hs { out[o + i * hs + d] += p[i * t + j] * v[o + j * hs + d]; } }
            }
            for i in 0..t {
                let dp: Vec<f32> = (0..=i).map(|j| (0..hs).map(|d| g[o + i * hs + d] * v[o + j * hs + d]).sum()).collect();
                let dot: f32 = (0..=i).map(|j| p[i * t + j] * dp[j]).sum();
                for j in 0..=i {
                    let ds = p[i * t + j] * (dp[j] - dot) * scale;
                    for d in 0..hs { dq[o + i * hs + d] += ds * k[o + j * hs + d]; dk[o + j * hs + d] += ds * q[o + i * hs + d]; dv[o + j * hs + d] += p[i * t + j] * g[o + i * hs + d]; }
                }
            }
        }
        (out, dq, dk, dv)
    }

    #[test]
    fn matches_the_matrix_formulation() {
        for &(b, t, hs) in &[(1, 1, 4), (2, 5, 8), (3, 17, 12), (2, 64, 32), (1, 100, 7)] {
            let n = b * t * hs;
            let (q, k, v, g) = (fill(n, 1), fill(n, 2), fill(n, 3), fill(n, 4));
            let scale = 1.0 / (hs as f32).sqrt();
            let (mut out, mut lse, mut dq, mut dk, mut dv) = (vec![0f32; n], vec![0f32; b * t], vec![0f32; n], vec![0f32; n], vec![0f32; n]);
            unsafe {
                jb_attn(out.as_mut_ptr(), lse.as_mut_ptr(), q.as_ptr(), k.as_ptr(), v.as_ptr(), b as u32, t as u32, hs as u32, scale);
                jb_attn_back(dq.as_mut_ptr(), dk.as_mut_ptr(), dv.as_mut_ptr(), g.as_ptr(), out.as_ptr(), lse.as_ptr(), q.as_ptr(), k.as_ptr(), v.as_ptr(), b as u32, t as u32, hs as u32, scale);
            }
            let (ro, rq, rk, rv) = reference(&q, &k, &v, &g, b, t, hs, scale);
            let close = |x: &[f32], y: &[f32], what: &str| { let e = x.iter().zip(y).map(|(a, b)| (a - b).abs()).fold(0f32, f32::max); assert!(e < 2e-4, "{b}x{t}x{hs} {what}: {e}"); };
            close(&out, &ro, "out"); close(&dq, &rq, "dq"); close(&dk, &rk, "dk"); close(&dv, &rv, "dv");
            // one gradient at a time: an adapter on keys or values alone asks for exactly that
            let (mut only_k, mut only_v) = (vec![0f32; n], vec![0f32; n]);
            unsafe {
                let none = std::ptr::null_mut();
                jb_attn_back(none, only_k.as_mut_ptr(), none, g.as_ptr(), out.as_ptr(), lse.as_ptr(), q.as_ptr(), k.as_ptr(), v.as_ptr(), b as u32, t as u32, hs as u32, scale);
                jb_attn_back(none, none, only_v.as_mut_ptr(), g.as_ptr(), out.as_ptr(), lse.as_ptr(), q.as_ptr(), k.as_ptr(), v.as_ptr(), b as u32, t as u32, hs as u32, scale);
            }
            close(&only_k, &rk, "dk alone"); close(&only_v, &rv, "dv alone");
        }
    }
}

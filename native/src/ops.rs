//! Elementwise and row-wise ops with their backward passes. Naming follows the TypeScript ops they replace; `y` is an accumulator (`y += ...`), `out` is overwritten.
use crate::fastmath::{fexp, ftanh};
use crate::par::{ranges, P};
use rayon::prelude::*;

type Cf = *const f32;
type Mf = *mut f32;

/// Walk `[lo, hi)` of a tensor whose second operand repeats every `nb` elements, in runs that never cross a repeat (so the inner loops over `j..j+len` vectorize).
#[inline(always)]
fn runs(lo: usize, hi: usize, nb: usize, mut f: impl FnMut(usize, usize, usize)) {
    let mut i = lo;
    while i < hi {
        let j = i % nb;
        let len = (nb - j).min(hi - i);
        f(i, j, len);
        i += len;
    }
}

macro_rules! bin {
    ($name:ident, $op:tt) => {
        /// out[i] = a[i] op b[i % nb]
        ///
        /// # Safety
        /// `out` and `a` hold `n` floats, `b` holds `nb`, and `n % nb == 0`.
        #[no_mangle]
        pub unsafe extern "C" fn $name(out: Mf, a: Cf, b: Cf, n: u32, nb: u32) {
            let (n, nb) = (n as usize, nb as usize);
            let (po, pa, pb) = (P(out), P::new(a), P::new(b));
            ranges(n, 1, move |lo, hi| {
                let (o, a, b) = (po.s(n), pa.s(n), pb.s(nb));
                if nb == 1 { let s = b[0]; for i in lo..hi { o[i] = a[i] $op s; } }
                else { runs(lo, hi, nb, |i, j, len| for t in 0..len { o[i + t] = a[i + t] $op b[j + t]; }) }
            });
        }
    };
}
bin!(jb_add, +);
bin!(jb_mul, *);

/// out = a * s
///
/// # Safety
/// `out` and `a` hold `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_scale(out: Mf, a: Cf, s: f32, n: u32) {
    let n = n as usize;
    let (po, pa) = (P(out), P::new(a));
    ranges(n, 1, move |lo, hi| { let (o, a) = (po.s(n), pa.s(n)); for i in lo..hi { o[i] = a[i] * s; } });
}

/// y += x * s
///
/// # Safety
/// `y` and `x` hold `n` floats and do not overlap.
#[no_mangle]
pub unsafe extern "C" fn jb_axpy(y: Mf, x: Cf, s: f32, n: u32) {
    let n = n as usize;
    let (py, px) = (P(y), P::new(x));
    ranges(n, 1, move |lo, hi| { let (y, x) = (py.s(n), px.s(n)); for i in lo..hi { y[i] += x[i] * s; } });
}

/// y[i % nb] += x[i]: the gradient of a broadcast operand. Split over columns so no two tasks touch one output.
///
/// # Safety
/// `x` holds `n` floats, `y` holds `nb`, `n % nb == 0`.
#[no_mangle]
pub unsafe extern "C" fn jb_addmod(y: Mf, x: Cf, n: u32, nb: u32) {
    let (n, nb) = (n as usize, nb as usize);
    let (py, px) = (P(y), P::new(x));
    let rows = n / nb;
    ranges(nb, rows, move |c0, c1| { let (y, x) = (py.s(nb), px.s(n)); for r in 0..rows { for j in c0..c1 { y[j] += x[r * nb + j]; } } });
}

/// y[i] += g[i] * b[i % nb]
///
/// # Safety
/// `y` and `g` hold `n` floats, `b` holds `nb`, `n % nb == 0`.
#[no_mangle]
pub unsafe extern "C" fn jb_mulga(y: Mf, g: Cf, b: Cf, n: u32, nb: u32) {
    let (n, nb) = (n as usize, nb as usize);
    let (py, pg, pb) = (P(y), P::new(g), P::new(b));
    ranges(n, 1, move |lo, hi| {
        let (y, g, b) = (py.s(n), pg.s(n), pb.s(nb));
        runs(lo, hi, nb, |i, j, len| for t in 0..len { y[i + t] += g[i + t] * b[j + t]; })
    });
}

/// y[i % nb] += g[i] * a[i]
///
/// # Safety
/// `g` and `a` hold `n` floats, `y` holds `nb`, `n % nb == 0`.
#[no_mangle]
pub unsafe extern "C" fn jb_mulgb(y: Mf, g: Cf, a: Cf, n: u32, nb: u32) {
    let (n, nb) = (n as usize, nb as usize);
    let (py, pg, pa) = (P(y), P::new(g), P::new(a));
    let rows = n / nb;
    ranges(nb, rows, move |c0, c1| { let (y, g, a) = (py.s(nb), pg.s(n), pa.s(n)); for r in 0..rows { for j in c0..c1 { y[j] += g[r * nb + j] * a[r * nb + j]; } } });
}

/// Sum of `n` floats, accumulated in f64.
///
/// # Safety
/// `a` holds `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_sum(a: Cf, n: u32) -> f32 {
    let a = std::slice::from_raw_parts(a, n as usize);
    if a.len() < crate::par::PAR { return a.iter().map(|&x| x as f64).sum::<f64>() as f32; }
    a.par_chunks(1 << 14).map(|c| c.iter().map(|&x| x as f64).sum::<f64>()).sum::<f64>() as f32
}

/// Swap the last two dims of `batch` matrices of R x C: out[c * R + r] (+)= a[r * C + c].
///
/// # Safety
/// `out` and `a` hold `batch * r * c` floats and do not overlap.
#[no_mangle]
pub unsafe extern "C" fn jb_transpose(out: Mf, a: Cf, batch: u32, r: u32, c: u32, acc: u32) {
    const T: usize = 32;
    let (batch, r, c, acc) = (batch as usize, r as usize, c as usize, acc != 0);
    let (po, pa) = (P(out), P::new(a));
    let tiles = r.div_ceil(T);
    let total = batch * r * c;
    let task = move |t: usize| {
        let (b, r0) = (t / tiles, t % tiles * T);
        let (o, a) = (po.s(total), pa.s(total));
        let base = b * r * c;
        for c0 in (0..c).step_by(T) {
            for rr in r0..(r0 + T).min(r) {
                for cc in c0..(c0 + T).min(c) {
                    let v = a[base + rr * c + cc];
                    let d = &mut o[base + cc * r + rr];
                    if acc { *d += v } else { *d = v }
                }
            }
        }
    };
    if total < crate::par::PAR { (0..batch * tiles).for_each(task) } else { (0..batch * tiles).into_par_iter().for_each(task) }
}

#[inline(always)]
fn softmax_body(y: &mut [f32], x: &[f32], m: f32) {
    for (y, &x) in y.iter_mut().zip(x) { *y = fexp(x - m); } // the exponentials vectorize on their own; the sum below is a plain running sum
    let s: f32 = y.iter().sum();
    let inv = 1.0 / s;
    for v in y.iter_mut() { *v *= inv; }
}
#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2,fma")]
unsafe fn softmax_avx(y: &mut [f32], x: &[f32], m: f32) { softmax_body(y, x, m) }
fn softmax_row(y: &mut [f32], x: &[f32], m: f32) {
    #[cfg(target_arch = "x86_64")]
    if crate::matmul::use_avx2() { return unsafe { softmax_avx(y, x, m) }; }
    softmax_body(y, x, m)
}

/// Softmax over the last dim of `rows` x `d`.
///
/// # Safety
/// `out` and `a` hold `rows * d` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_softmax(out: Mf, a: Cf, rows: u32, d: u32) {
    let (rows, d) = (rows as usize, d as usize);
    let (po, pa) = (P(out), P::new(a));
    ranges(rows, d, move |lo, hi| {
        let (o, a) = (po.s(rows * d), pa.s(rows * d));
        for r in lo..hi {
            let (x, y) = (&a[r * d..(r + 1) * d], &mut o[r * d..(r + 1) * d]);
            let m = x.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
            softmax_row(y, x, m);
        }
    });
}

/// y += o * (g - sum(g * o)) per row, `o` being the softmax output.
///
/// # Safety
/// All three hold `rows * d` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_softmax_back(y: Mf, g: Cf, o: Cf, rows: u32, d: u32) {
    let (rows, d) = (rows as usize, d as usize);
    let (py, pg, po) = (P(y), P::new(g), P::new(o));
    ranges(rows, d, move |lo, hi| {
        let (y, g, o) = (py.s(rows * d), pg.s(rows * d), po.s(rows * d));
        for r in lo..hi {
            let (g, o, y) = (&g[r * d..(r + 1) * d], &o[r * d..(r + 1) * d], &mut y[r * d..(r + 1) * d]);
            let dot: f32 = g.iter().zip(o).map(|(a, b)| a * b).sum();
            for j in 0..d { y[j] += o[j] * (g[j] - dot); }
        }
    });
}

const GC: f32 = 0.797_884_6; // sqrt(2 / pi)
const G3: f32 = 0.044715;

#[inline(always)]
fn gelu_body(o: &mut [f32], a: &[f32]) { for (o, &x) in o.iter_mut().zip(a) { *o = 0.5 * x * (1.0 + ftanh(GC * (x + G3 * x * x * x))); } }
#[inline(always)]
fn gelu_back_body(y: &mut [f32], g: &[f32], a: &[f32]) {
    for ((y, &g), &x) in y.iter_mut().zip(g).zip(a) {
        let t = ftanh(GC * (x + G3 * x * x * x));
        *y += g * (0.5 * (1.0 + t) + 0.5 * x * (1.0 - t * t) * GC * (1.0 + 3.0 * G3 * x * x));
    }
}
/// The same loops compiled for AVX2+FMA as well, picked at run time: the polynomial exp vectorizes to 8 lanes there.
#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2,fma")]
unsafe fn gelu_avx(o: &mut [f32], a: &[f32]) { gelu_body(o, a) }
#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "avx2,fma")]
unsafe fn gelu_back_avx(y: &mut [f32], g: &[f32], a: &[f32]) { gelu_back_body(y, g, a) }
fn gelu_run(o: &mut [f32], a: &[f32]) {
    #[cfg(target_arch = "x86_64")]
    if crate::matmul::use_avx2() { return unsafe { gelu_avx(o, a) }; }
    gelu_body(o, a)
}
fn gelu_back_run(y: &mut [f32], g: &[f32], a: &[f32]) {
    #[cfg(target_arch = "x86_64")]
    if crate::matmul::use_avx2() { return unsafe { gelu_back_avx(y, g, a) }; }
    gelu_back_body(y, g, a)
}

/// # Safety
/// `out` and `a` hold `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_gelu(out: Mf, a: Cf, n: u32) {
    let n = n as usize;
    let (po, pa) = (P(out), P::new(a));
    ranges(n, 8, move |lo, hi| {
        let (o, a) = (po.s(n), pa.s(n));
        gelu_run(&mut o[lo..hi], &a[lo..hi]);
    });
}

/// y += g * gelu'(a)
///
/// # Safety
/// All hold `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_gelu_back(y: Mf, g: Cf, a: Cf, n: u32) {
    let n = n as usize;
    let (py, pg, pa) = (P(y), P::new(g), P::new(a));
    ranges(n, 8, move |lo, hi| {
        let (y, g, a) = (py.s(n), pg.s(n), pa.s(n));
        gelu_back_run(&mut y[lo..hi], &g[lo..hi], &a[lo..hi]);
    });
}

/// Layer norm over the last dim; also writes the normalised input (`xh`) and 1/std per row (`inv`) for the backward pass.
///
/// # Safety
/// `out`, `xh`, `x` hold `rows * d` floats, `inv` holds `rows`, `gam` and `be` hold `d`.
#[no_mangle]
pub unsafe extern "C" fn jb_layernorm(out: Mf, xh: Mf, inv: Mf, x: Cf, gam: Cf, be: Cf, rows: u32, d: u32, eps: f32) {
    let (rows, d) = (rows as usize, d as usize);
    let (po, pxh, pinv, px, pg, pb) = (P(out), P(xh), P(inv), P::new(x), P::new(gam), P::new(be));
    ranges(rows, d, move |lo, hi| {
        let (o, xh, inv, x, g, b) = (po.s(rows * d), pxh.s(rows * d), pinv.s(rows), px.s(rows * d), pg.s(d), pb.s(d));
        for r in lo..hi {
            let row = &x[r * d..(r + 1) * d];
            let mu = row.iter().sum::<f32>() / d as f32;
            let var = row.iter().map(|v| (v - mu) * (v - mu)).sum::<f32>() / d as f32;
            let iv = 1.0 / (var + eps).sqrt();
            inv[r] = iv;
            for j in 0..d { let h = (row[j] - mu) * iv; xh[r * d + j] = h; o[r * d + j] = h * g[j] + b[j]; }
        }
    });
}

/// y += dL/dx, per row.
///
/// # Safety
/// `y`, `xh`, `g` hold `rows * d` floats, `inv` holds `rows`, `gam` holds `d`.
#[no_mangle]
pub unsafe extern "C" fn jb_layernorm_back_x(y: Mf, xh: Cf, inv: Cf, g: Cf, gam: Cf, rows: u32, d: u32) {
    let (rows, d) = (rows as usize, d as usize);
    let (py, pxh, pinv, pg, pgam) = (P(y), P::new(xh), P::new(inv), P::new(g), P::new(gam));
    ranges(rows, d, move |lo, hi| {
        let (y, xh, inv, g, gam) = (py.s(rows * d), pxh.s(rows * d), pinv.s(rows), pg.s(rows * d), pgam.s(d));
        let df = d as f32;
        for r in lo..hi {
            let (mut s1, mut s2) = (0f32, 0f32);
            for j in 0..d { let dx = g[r * d + j] * gam[j]; s1 += dx; s2 += dx * xh[r * d + j]; }
            let k = inv[r] / df;
            for j in 0..d { y[r * d + j] += k * (df * g[r * d + j] * gam[j] - s1 - xh[r * d + j] * s2); }
        }
    });
}

/// gg += sum over rows of g * xh, gb += sum over rows of g. Either may be null (that grad is not needed).
///
/// # Safety
/// `xh` and `g` hold `rows * d` floats; non-null `gg`/`gb` hold `d`.
#[no_mangle]
pub unsafe extern "C" fn jb_layernorm_back_p(gg: Mf, gb: Mf, xh: Cf, g: Cf, rows: u32, d: u32) {
    let (rows, d) = (rows as usize, d as usize);
    let (pgg, pgb, pxh, pg) = (P(gg), P(gb), P::new(xh), P::new(g));
    ranges(d, rows, move |c0, c1| {
        let (xh, g) = (pxh.s(rows * d), pg.s(rows * d));
        for j in c0..c1 {
            let (mut a, mut b) = (0f32, 0f32);
            for r in 0..rows { let v = g[r * d + j]; a += v * xh[r * d + j]; b += v; }
            if !pgg.ptr().is_null() { *pgg.ptr().add(j) += a; }
            if !pgb.ptr().is_null() { *pgb.ptr().add(j) += b; }
        }
    });
}

/// out[i, :] = table[ids[i], :]
///
/// # Safety
/// `ids` holds `n` indices into `table`'s rows; `out` holds `n * d`.
#[no_mangle]
pub unsafe extern "C" fn jb_embedding(out: Mf, table: Cf, ids: *const i32, n: u32, d: u32) {
    let (n, d) = (n as usize, d as usize);
    let (po, pt, pi) = (P(out), P::new(table), P::new(ids));
    ranges(n, d, move |lo, hi| {
        let (o, ids) = (po.s(n * d), pi.s(n));
        for i in lo..hi { std::ptr::copy_nonoverlapping(pt.ptr().add(ids[i] as usize * d), o.as_mut_ptr().add(i * d), d); }
    });
}

/// y[ids[i], :] += g[i, :]. Ids repeat, so this runs on one thread.
///
/// # Safety
/// `ids` holds `n` valid row indices of `y`; `g` holds `n * d`.
#[no_mangle]
pub unsafe extern "C" fn jb_embedding_back(y: Mf, ids: *const i32, g: Cf, n: u32, d: u32) {
    let (n, d) = (n as usize, d as usize);
    let ids = std::slice::from_raw_parts(ids, n);
    for i in 0..n {
        let row = std::slice::from_raw_parts_mut(y.add(ids[i] as usize * d), d);
        let src = std::slice::from_raw_parts(g.add(i * d), d);
        for j in 0..d { row[j] += src[j]; }
    }
}

/// Mean cross entropy of `n` rows of `v` logits; writes the softmax to `p` for the backward pass and returns the loss.
///
/// # Safety
/// `p`, `lg` hold `n * v` floats; `tg` holds `n` indices below `v`.
#[no_mangle]
pub unsafe extern "C" fn jb_xent(p: Mf, lg: Cf, tg: *const i32, n: u32, v: u32) -> f32 {
    let (n, v) = (n as usize, v as usize);
    let mut loss = vec![0f32; n];
    let (pp, pl, pt, pls) = (P(p), P::new(lg), P::new(tg), P(loss.as_mut_ptr()));
    ranges(n, v, move |lo, hi| {
        let (p, l, t, ls) = (pp.s(n * v), pl.s(n * v), pt.s(n), pls.s(n));
        for r in lo..hi {
            let (x, y) = (&l[r * v..(r + 1) * v], &mut p[r * v..(r + 1) * v]);
            let m = x.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
            let mut s = 0f32;
            for j in 0..v { let e = (x[j] - m).exp(); y[j] = e; s += e; }
            let inv = 1.0 / s;
            for q in y.iter_mut() { *q *= inv; }
            ls[r] = -(x[t[r] as usize] - m - s.ln()); // log-sum-exp form: ln(p) would be -inf when p underflows
        }
    });
    (loss.iter().map(|&x| x as f64).sum::<f64>() / n as f64) as f32
}

/// y += s * (p - onehot(tg)) for each row; `s` is the upstream grad over n.
///
/// # Safety
/// `y`, `p` hold `n * v` floats; `tg` holds `n` indices below `v`.
#[no_mangle]
pub unsafe extern "C" fn jb_xent_back(y: Mf, p: Cf, tg: *const i32, s: f32, n: u32, v: u32) {
    let (n, v) = (n as usize, v as usize);
    let (py, pp, pt) = (P(y), P::new(p), P::new(tg));
    ranges(n, v, move |lo, hi| {
        let (y, p, t) = (py.s(n * v), pp.s(n * v), pt.s(n));
        for r in lo..hi {
            for j in 0..v { y[r * v + j] += s * p[r * v + j]; }
            y[r * v + t[r] as usize] -= s;
        }
    });
}

/// One AdamW update of `n` weights; `k` is the clip factor, `c1`/`c2` the bias corrections.
///
/// # Safety
/// All four arrays hold `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_adamw(w: Mf, g: Cf, m: Mf, v: Mf, n: u32, lr: f32, b1: f32, b2: f32, eps: f32, wd: f32, k: f32, c1: f32, c2: f32) {
    let n = n as usize;
    let (pw, pg, pm, pv) = (P(w), P::new(g), P(m), P(v));
    ranges(n, 8, move |lo, hi| {
        let (w, g, m, v) = (pw.s(n), pg.s(n), pm.s(n), pv.s(n));
        for j in lo..hi {
            let gj = g[j] * k;
            m[j] = b1 * m[j] + (1.0 - b1) * gj;
            v[j] = b2 * v[j] + (1.0 - b2) * gj * gj;
            w[j] -= lr * ((m[j] / c1) / ((v[j] / c2).sqrt() + eps) + wd * w[j]);
        }
    });
}

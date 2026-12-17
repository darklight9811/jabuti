//! Per-token log-probabilities and per-token-weighted softmax backward: what a policy-gradient loss needs from the output layer
//! (`xent` only returns the mean loss and a uniform backward).
use crate::par::{ranges, P};

type Cf = *const f32;
type Mf = *mut f32;

/// `p` = softmax of each row of `lg` [n, v]; `lp[r]` = log-probability of its target, by log-sum-exp (`ln(p)` is -inf when p underflows).
///
/// # Safety
/// `p`, `lg` hold `n * v` floats; `tg` holds `n` indices below `v`; `lp` holds `n`.
#[no_mangle]
pub unsafe extern "C" fn jb_logp(p: Mf, lp: Mf, lg: Cf, tg: *const i32, n: u32, v: u32) {
    let (n, v) = (n as usize, v as usize);
    let (pp, plp, pl, pt) = (P(p), P(lp), P::new(lg), P::new(tg));
    ranges(n, v, move |lo, hi| {
        let (p, lp, l, t) = (pp.s(n * v), plp.s(n), pl.s(n * v), pt.s(n));
        for r in lo..hi {
            let (x, y) = (&l[r * v..(r + 1) * v], &mut p[r * v..(r + 1) * v]);
            let m = x.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
            let mut s = 0f32;
            for j in 0..v { let e = (x[j] - m).exp(); y[j] = e; s += e; }
            let inv = 1.0 / s;
            for q in y.iter_mut() { *q *= inv; }
            lp[r] = x[t[r] as usize] - m - s.ln();
        }
    });
}

/// y[r, :] += w[r] * (p[r, :] - onehot(tg[r])) for each row.
///
/// # Safety
/// `y`, `p` hold `n * v` floats; `tg` holds `n` indices below `v`; `w` holds `n`.
#[no_mangle]
pub unsafe extern "C" fn jb_xent_back_w(y: Mf, p: Cf, tg: *const i32, w: Cf, n: u32, v: u32) {
    let (n, v) = (n as usize, v as usize);
    let (py, pp, pt, pw) = (P(y), P::new(p), P::new(tg), P::new(w));
    ranges(n, v, move |lo, hi| {
        let (y, p, t, w) = (py.s(n * v), pp.s(n * v), pt.s(n), pw.s(n));
        for r in lo..hi {
            if w[r] == 0.0 { continue; }
            for j in 0..v { y[r * v + j] += w[r] * p[r * v + j]; }
            y[r * v + t[r] as usize] -= w[r];
        }
    });
}

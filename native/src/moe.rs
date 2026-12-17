//! Mixture-of-experts routing: top-k gating, and the gather / weighted scatter that move only the routed rows through each expert, so an expert's matmul
//! runs on the tokens it was picked for and nothing else. Row lists passed to `gather`, `scatter_add` and `combine` are one expert's tokens, hence unique.
use crate::par::{ranges, P};

type Cf = *const f32;
type Mf = *mut f32;

/// Top-`k` experts of every row of `logits` [n, e] (ties: lower index first) and softmax gates over just those `k` logits.
///
/// # Safety
/// `logits` holds `n * e`; `idx` and `gates` hold `n * k`; `k <= e`.
#[no_mangle]
pub unsafe extern "C" fn jb_topk_gate(logits: Cf, idx: *mut i32, gates: Mf, n: u32, e: u32, k: u32) {
    let (n, e, k) = (n as usize, e as usize, k as usize);
    let (pl, pi, pg) = (P::new(logits), P(idx), P(gates));
    ranges(n, e, move |lo, hi| {
        let (l, ix, g) = (pl.s(n * e), pi.s(n * k), pg.s(n * k));
        for r in lo..hi {
            let row = &l[r * e..(r + 1) * e];
            let (ix, g) = (&mut ix[r * k..(r + 1) * k], &mut g[r * k..(r + 1) * k]);
            for j in 0..k { // selection by repeated scan: k is small (1-8)
                let mut best = usize::MAX;
                for c in 0..e { if !ix[..j].contains(&(c as i32)) && (best == usize::MAX || row[c] > row[best]) { best = c; } }
                ix[j] = best as i32;
            }
            let m = ix.iter().fold(f32::NEG_INFINITY, |m, &c| m.max(row[c as usize]));
            let mut s = 0.0;
            for j in 0..k { g[j] = (row[ix[j] as usize] - m).exp(); s += g[j]; }
            for v in g.iter_mut() { *v /= s; }
        }
    });
}

/// Backward of the gate softmax: `gl[row, idx[j]] += gate_j * (g_j - sum(g * gate))`.
///
/// # Safety
/// `gl` holds `n * e`; `g`, `gates`, `idx` hold `n * k`.
#[no_mangle]
pub unsafe extern "C" fn jb_topk_gate_back(gl: Mf, g: Cf, gates: Cf, idx: *const i32, n: u32, e: u32, k: u32) {
    let (n, e, k) = (n as usize, e as usize, k as usize);
    let (pl, pg, pt, pi) = (P(gl), P::new(g), P::new(gates), P::new(idx));
    ranges(n, e, move |lo, hi| {
        let (gl, g, t, ix) = (pl.s(n * e), pg.s(n * k), pt.s(n * k), pi.s(n * k));
        for r in lo..hi {
            let (g, t, ix) = (&g[r * k..(r + 1) * k], &t[r * k..(r + 1) * k], &ix[r * k..(r + 1) * k]);
            let dot: f32 = g.iter().zip(t).map(|(a, b)| a * b).sum();
            for j in 0..k { gl[r * e + ix[j] as usize] += t[j] * (g[j] - dot); }
        }
    });
}

/// out[i, :] = src[rows[i], :]
///
/// # Safety
/// `rows` holds `n` valid row indices of `src`; `out` holds `n * d`.
#[no_mangle]
pub unsafe extern "C" fn jb_gather(out: Mf, src: Cf, rows: *const i32, n: u32, d: u32) {
    let (n, d) = (n as usize, d as usize);
    let (po, ps, pr) = (P(out), P::new(src), P::new(rows));
    ranges(n, d, move |lo, hi| {
        let (o, r) = (po.s(n * d), pr.s(n));
        for i in lo..hi { std::ptr::copy_nonoverlapping(ps.ptr().add(r[i] as usize * d), o.as_mut_ptr().add(i * d), d); }
    });
}

/// y[rows[i], :] += g[i, :] (rows unique)
///
/// # Safety
/// `rows` holds `n` distinct valid row indices of `y`; `g` holds `n * d`.
#[no_mangle]
pub unsafe extern "C" fn jb_scatter_add(y: Mf, g: Cf, rows: *const i32, n: u32, d: u32) {
    let (n, d) = (n as usize, d as usize);
    let (py, pg, pr) = (P(y), P::new(g), P::new(rows));
    ranges(n, d, move |lo, hi| {
        let (g, r) = (pg.s(n * d), pr.s(n));
        for i in lo..hi { let row = std::slice::from_raw_parts_mut(py.ptr().add(r[i] as usize * d), d); for j in 0..d { row[j] += g[i * d + j]; } }
    });
}

/// out[rows[i], :] += w[i] * y[i, :] (rows unique)
///
/// # Safety
/// `rows` holds `n` distinct valid row indices of `out`; `y` holds `n * d`; `w` holds `n`.
#[no_mangle]
pub unsafe extern "C" fn jb_combine(out: Mf, y: Cf, rows: *const i32, w: Cf, n: u32, d: u32) {
    let (n, d) = (n as usize, d as usize);
    let (po, py, pr, pw) = (P(out), P::new(y), P::new(rows), P::new(w));
    ranges(n, d, move |lo, hi| {
        let (y, r, w) = (py.s(n * d), pr.s(n), pw.s(n));
        for i in lo..hi { let row = std::slice::from_raw_parts_mut(po.ptr().add(r[i] as usize * d), d); for j in 0..d { row[j] += w[i] * y[i * d + j]; } }
    });
}

/// Backward of `combine`: `gy[i, :] += w[i] * g[rows[i], :]` and `gw[i] = g[rows[i], :] . y[i, :]`.
///
/// # Safety
/// As `jb_combine`; `gy` holds `n * d`, `gw` holds `n`.
#[no_mangle]
pub unsafe extern "C" fn jb_combine_back(gy: Mf, gw: Mf, g: Cf, y: Cf, rows: *const i32, w: Cf, n: u32, d: u32) {
    let (n, d) = (n as usize, d as usize);
    let (pgy, pgw, pg, py, pr, pw) = (P(gy), P(gw), P::new(g), P::new(y), P::new(rows), P::new(w));
    ranges(n, d, move |lo, hi| {
        let (gy, gw, y, r, w) = (pgy.s(n * d), pgw.s(n), py.s(n * d), pr.s(n), pw.s(n));
        for i in lo..hi {
            let gr = std::slice::from_raw_parts(pg.ptr().add(r[i] as usize * d), d);
            let mut dot = 0.0;
            for j in 0..d { gy[i * d + j] += w[i] * gr[j]; dot += gr[j] * y[i * d + j]; }
            gw[i] = dot;
        }
    });
}

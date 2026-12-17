//! FP8 mixed-precision matmul numerics. `fq` rounds a matrix to 8-bit floats (E4M3 for weights and activations, E5M2 for gradients) with a scale per tile, and hands back the
//! dequantized f32 values: feeding those to the f32 GEMM is what an FP8 tensor-core GEMM with f32 accumulation computes, since every product of two 8-bit floats is exact in f32.
//! Fine-grained scaling as in DeepSeek-V3: one scale per `tr x tc` tile (activations 1x128, weights 128x128), so an outlier only costs its own tile its precision.
use crate::par::{ranges, P};

type Cf = *const f32;
type Mf = *mut f32;

/// Nearest value with `mbits` mantissa bits, exponent no lower than `emin` (subnormals below), ties to even, saturating at `maxv`.
#[inline(always)]
fn round8(x: f32, emin: i32, mbits: i32, maxv: f32) -> f32 {
    if x == 0.0 || !x.is_finite() { return x; }
    let a = x.abs();
    let e = (((a.to_bits() >> 23) & 0xff) as i32 - 127).max(emin);
    let step = f32::from_bits(((e - mbits + 127) as u32) << 23);
    ((a / step).round_ties_even() * step).min(maxv).copysign(x)
}

/// `out = dequant(quant(src))` for a `rows x cols` matrix in `tr x tc` tiles, each scaled so its largest magnitude lands on the format's maximum. `fmt` 0 = E4M3 (max 448), 1 = E5M2 (max 57344).
///
/// # Safety
/// `src` and `out` hold `rows * cols` floats and do not overlap.
#[no_mangle]
pub unsafe extern "C" fn jb_fp8_fq(out: Mf, src: Cf, rows: u32, cols: u32, tr: u32, tc: u32, fmt: u32) {
    let (rows, cols, tr, tc) = (rows as usize, cols as usize, (tr as usize).max(1), (tc as usize).max(1));
    let (emin, mbits, maxv) = if fmt == 0 { (-6, 3, 448.0f32) } else { (-14, 2, 57344.0f32) };
    let (po, ps) = (P(out), P::new(src));
    let blocks = rows.div_ceil(tr);
    ranges(blocks, tr * cols, move |lo, hi| {
        let (o, s) = (po.s(rows * cols), ps.s(rows * cols));
        let nct = cols.div_ceil(tc);
        let mut amax = vec![0f32; nct];
        for b in lo..hi {
            let (r0, r1) = (b * tr, ((b + 1) * tr).min(rows));
            amax.fill(0.0);
            if tc == 1 { // columns-wise tiles: scan whole rows so the inner loops run over contiguous memory
                for r in r0..r1 { for (m, v) in amax.iter_mut().zip(&s[r * cols..(r + 1) * cols]) { *m = m.max(v.abs()); } }
                for r in r0..r1 {
                    for c in 0..cols {
                        let m = amax[c];
                        o[r * cols + c] = if m == 0.0 || !m.is_finite() { s[r * cols + c] } else { round8(s[r * cols + c] * (maxv / m), emin, mbits, maxv) * (m / maxv) };
                    }
                }
                continue;
            }
            for r in r0..r1 { for t in 0..nct { let m = s[r * cols + t * tc..r * cols + ((t + 1) * tc).min(cols)].iter().fold(0f32, |m, v| m.max(v.abs())); amax[t] = amax[t].max(m); } }
            for r in r0..r1 {
                for t in 0..nct {
                    let (c0, c1) = (r * cols + t * tc, r * cols + ((t + 1) * tc).min(cols));
                    let m = amax[t];
                    if m == 0.0 || !m.is_finite() { o[c0..c1].copy_from_slice(&s[c0..c1]); continue; }
                    let (k, inv) = (maxv / m, m / maxv);
                    for i in c0..c1 { o[i] = round8(s[i] * k, emin, mbits, maxv) * inv; }
                }
            }
        }
    });
}

//! Flat-vector kernels for the distributed, privacy and model-import paths: update codecs, clipping and noise, secure-aggregation masks, half-precision decoding.
//! Each mirrors a TypeScript loop that stays as the fallback and the reference; the codecs and masks are bit-exact with it because peers may mix implementations.
use crate::par::{ranges, P};
use rayon::prelude::*;
use sha2::{Digest, Sha256};

type Cf = *const f32;
type Mf = *mut f32;

/// JavaScript's Math.round: halves go towards +infinity.
#[inline(always)]
fn js_round(v: f64) -> f64 { (v + 0.5).floor() }

/// Math.max: a NaN poisons the result (f64::max would skip it).
#[inline(always)]
fn js_max(a: f64, b: f64) -> f64 { if a.is_nan() || b.is_nan() { f64::NAN } else { a.max(b) } }

/// Sum of squares in f64, chunk by chunk in a fixed order so the result does not depend on the thread count.
///
/// # Safety
/// `x` holds `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_sumsq(x: Cf, n: u32) -> f64 {
    let x = std::slice::from_raw_parts(x, n as usize);
    let part: Vec<f64> = x.par_chunks(1 << 16).map(|c| c.iter().map(|&v| v as f64 * v as f64).sum::<f64>()).collect();
    part.iter().sum()
}

/// bfloat16: the top 16 bits of each f32, rounded to nearest even; `out` takes 2 little-endian bytes per value.
///
/// # Safety
/// `x` holds `n` floats, `out` `2 * n` bytes.
#[no_mangle]
pub unsafe extern "C" fn jb_bf16_enc(out: *mut u8, x: Cf, n: u32) {
    let n = n as usize;
    let (po, px) = (P(out), P::new(x));
    ranges(n, 1, move |lo, hi| {
        let (o, x) = (po.s(2 * n), px.s(n));
        for i in lo..hi {
            let u = x[i].to_bits();
            let h: u16 = if x[i].is_nan() { 0x7fc0 } else { (u.wrapping_add(0x7fff + ((u >> 16) & 1)) >> 16) as u16 };
            o[2 * i..2 * i + 2].copy_from_slice(&h.to_le_bytes());
        }
    });
}

/// # Safety
/// `b` holds `2 * n` bytes (any alignment), `out` `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_bf16_dec(out: Mf, b: *const u8, n: u32) {
    let n = n as usize;
    let (po, pb) = (P(out), P::new(b));
    ranges(n, 1, move |lo, hi| {
        let (o, b) = (po.s(n), pb.s(2 * n));
        for i in lo..hi { o[i] = f32::from_bits((u16::from_le_bytes([b[2 * i], b[2 * i + 1]]) as u32) << 16); }
    });
}

/// IEEE half precision to f32.
///
/// # Safety
/// `b` holds `2 * n` bytes (any alignment), `out` `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_f16_dec(out: Mf, b: *const u8, n: u32) {
    let n = n as usize;
    let (po, pb) = (P(out), P::new(b));
    ranges(n, 1, move |lo, hi| {
        let (o, b) = (po.s(n), pb.s(2 * n));
        for i in lo..hi {
            let h = u16::from_le_bytes([b[2 * i], b[2 * i + 1]]) as u32;
            let (s, e, m) = (h >> 15, (h >> 10) & 31, h & 1023);
            o[i] = match e {
                0 => (if s == 1 { -1.0 } else { 1.0 }) * m as f32 * (-24f32).exp2(),
                31 => if m != 0 { f32::NAN } else if s == 1 { f32::NEG_INFINITY } else { f32::INFINITY },
                _ => f32::from_bits(s << 31 | (e + 112) << 23 | m << 13),
            };
        }
    });
}

const BLOCK: usize = 256;

/// Per-block symmetric int8: [f32 scale][int8 x block] for each block of 256. `out` takes `4 * blocks + n` bytes.
///
/// # Safety
/// `x` holds `n` floats, `out` `ceil(n / 256) * 4 + n` bytes.
#[no_mangle]
pub unsafe extern "C" fn jb_int8_enc(out: *mut u8, x: Cf, n: u32) {
    let n = n as usize;
    let blocks = n.div_ceil(BLOCK);
    let (po, px) = (P(out), P::new(x));
    ranges(blocks, BLOCK, move |lo, hi| {
        let (o, x) = (po.s(blocks * 4 + n), px.s(n));
        for b in lo..hi {
            let (s, e) = (b * BLOCK, ((b + 1) * BLOCK).min(n));
            let m = x[s..e].iter().fold(0f64, |m, &v| js_max(m, (v as f64).abs()));
            let mut scale = m / 127.0;
            if scale == 0.0 || scale.is_nan() { scale = 1.0 }
            let at = b * 4 + s;
            o[at..at + 4].copy_from_slice(&(scale as f32).to_le_bytes());
            for i in s..e { o[at + 4 + i - s] = js_round(x[i] as f64 / scale).clamp(-127.0, 127.0) as i8 as u8; }
        }
    });
}

/// # Safety
/// `b` holds the encoding of `n` values, `out` `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_int8_dec(out: Mf, b: *const u8, n: u32) {
    let n = n as usize;
    let blocks = n.div_ceil(BLOCK);
    let (po, pb) = (P(out), P::new(b));
    ranges(blocks, BLOCK, move |lo, hi| {
        let (o, b) = (po.s(n), pb.s(blocks * 4 + n));
        for blk in lo..hi {
            let (s, e) = (blk * BLOCK, ((blk + 1) * BLOCK).min(n));
            let at = blk * 4 + s;
            let scale = f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]);
            for i in s..e { o[i] = (b[at + 4 + i - s] as i8) as f32 * scale; }
        }
    });
}

/// Keep the `k` largest entries by magnitude (ties by position): [u32 m][u32 idx x m][f32 x m], or with `int8` [u32 m][u32 idx x m][f32 scale][int8 x m]. Returns the bytes written.
///
/// # Safety
/// `x` holds `n` floats; `out` holds `4 + 4 * k + (if int8 { 4 + k } else { 4 * k })` bytes.
#[no_mangle]
pub unsafe extern "C" fn jb_topk_enc(out: *mut u8, x: Cf, n: u32, k: u32, int8: u32) -> u32 {
    let (n, k) = (n as usize, k as usize);
    let x = std::slice::from_raw_parts(x, n);
    let mut mags: Vec<f32> = x.iter().map(|v| v.abs()).collect();
    let thr = *mags.select_nth_unstable_by(n - k, |a, b| a.total_cmp(b)).1;
    let idx: Vec<usize> = (0..n).filter(|&i| x[i].abs() >= thr && (thr > 0.0 || x[i] != 0.0)).take(k).collect();
    let m = idx.len();
    let vbytes = if int8 != 0 { 4 + m } else { 4 * m };
    let o = std::slice::from_raw_parts_mut(out, 4 + 4 * m + vbytes);
    o[0..4].copy_from_slice(&(m as u32).to_le_bytes());
    for (j, &i) in idx.iter().enumerate() { o[4 + 4 * j..8 + 4 * j].copy_from_slice(&(i as u32).to_le_bytes()); }
    let base = 4 + 4 * m;
    if int8 == 0 {
        for (j, &i) in idx.iter().enumerate() { o[base + 4 * j..base + 4 * j + 4].copy_from_slice(&x[i].to_le_bytes()); }
    } else {
        let mut scale = idx.iter().fold(0f64, |a, &i| js_max(a, (x[i] as f64).abs())) / 127.0;
        if scale == 0.0 || scale.is_nan() { scale = 1.0 }
        o[base..base + 4].copy_from_slice(&(scale as f32).to_le_bytes());
        for (j, &i) in idx.iter().enumerate() { o[base + 4 + j] = js_round(x[i] as f64 / scale).clamp(-127.0, 127.0) as i8 as u8; }
    }
    (4 + 4 * m + vbytes) as u32
}

/// # Safety
/// `b` holds `blen` bytes of a top-k encoding of `n` values; `out` holds `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_topk_dec(out: Mf, b: *const u8, blen: u32, n: u32, int8: u32) {
    let (n, blen) = (n as usize, blen as usize);
    let (o, b) = (std::slice::from_raw_parts_mut(out, n), std::slice::from_raw_parts(b, blen));
    o.fill(0.0);
    let word = |at: usize| u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]);
    let m = word(0) as usize;
    let base = 4 + 4 * m;
    let scale = if int8 != 0 { f32::from_bits(word(base)) } else { 1.0 };
    for j in 0..m {
        let i = word(4 + 4 * j) as usize;
        if i < n { o[i] = if int8 != 0 { (b[base + 4 + j] as i8) as f32 * scale } else { f32::from_bits(word(base + 4 * j)) }; }
    }
}

/// Standard normals from the OS CSPRNG (Box-Muller): differential-privacy noise must not come from a predictable generator.
///
/// # Safety
/// `out` holds `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_gaussians(out: Mf, n: u32) {
    let n = n as usize;
    let po = P(out);
    ranges(n.div_ceil(2), 2, move |lo, hi| {
        let o = po.s(n);
        let mut raw = vec![0u8; 8 * (hi - lo)];
        getrandom::getrandom(&mut raw).expect("the OS has no random source");
        for (p, r) in (lo..hi).zip(raw.chunks_exact(8)) {
            let a = (u32::from_le_bytes([r[0], r[1], r[2], r[3]]) as f64 + 1.0) / 4294967297.0;
            let b = u32::from_le_bytes([r[4], r[5], r[6], r[7]]) as f64 / 4294967296.0;
            let rad = (-2.0 * a.ln()).sqrt();
            o[2 * p] = (rad * (2.0 * std::f64::consts::PI * b).cos()) as f32;
            if 2 * p + 1 < n { o[2 * p + 1] = (rad * (2.0 * std::f64::consts::PI * b).sin()) as f32; }
        }
    });
}

/// q[i] = round(x[i] * scale) as a wrapping u32: the fixed-point form secure aggregation sums.
///
/// # Safety
/// `q` and `x` hold `n` values.
#[no_mangle]
pub unsafe extern "C" fn jb_fixed(q: *mut u32, x: Cf, scale: f64, n: u32) {
    let n = n as usize;
    let (pq, px) = (P(q), P::new(x));
    ranges(n, 1, move |lo, hi| { let (q, x) = (pq.s(n), px.s(n)); for i in lo..hi { q[i] = js_round(x[i] as f64 * scale) as i64 as u32; } });
}

/// q += (or -=) a pseudo-random stream, mod 2^32: SHA-256(secret || label || counter as u32 big-endian), 8 words per digest, so the pairwise masks of secure aggregation cancel.
///
/// # Safety
/// `q` holds `n` u32; `secret` is 32 bytes; `label` holds `llen`.
#[no_mangle]
pub unsafe extern "C" fn jb_mask(q: *mut u32, n: u32, secret: *const u8, label: *const u8, llen: u32, subtract: u32) {
    let n = n as usize;
    let (secret, label) = (std::slice::from_raw_parts(secret, 32), std::slice::from_raw_parts(label, llen as usize));
    let pq = P(q);
    let blocks = n.div_ceil(8);
    ranges(blocks, 8, move |lo, hi| {
        let q = pq.s(n);
        for c in lo..hi {
            let d = Sha256::new().chain_update(secret).chain_update(label).chain_update((c as u32).to_be_bytes()).finalize();
            for k in 0..8 {
                let o = c * 8 + k;
                if o >= n { break; }
                let v = u32::from_be_bytes([d[4 * k], d[4 * k + 1], d[4 * k + 2], d[4 * k + 3]]);
                q[o] = if subtract != 0 { q[o].wrapping_sub(v) } else { q[o].wrapping_add(v) };
            }
        }
    });
}

/// x *= s, in place.
///
/// # Safety
/// `x` holds `n` floats.
#[no_mangle]
pub unsafe extern "C" fn jb_scale_in(x: Mf, s: f32, n: u32) {
    let n = n as usize;
    let px = P(x);
    ranges(n, 1, move |lo, hi| { for v in &mut px.s(n)[lo..hi] { *v *= s; } });
}

/// acc += p, mod 2^32.
///
/// # Safety
/// Both hold `n` u32 (`p` at any alignment).
#[no_mangle]
pub unsafe extern "C" fn jb_add_u32(acc: *mut u32, p: *const u8, n: u32) {
    let n = n as usize;
    let (pa, pp) = (P(acc), P::new(p));
    ranges(n, 1, move |lo, hi| {
        let (a, p) = (pa.s(n), pp.s(4 * n));
        for i in lo..hi { a[i] = a[i].wrapping_add(u32::from_le_bytes([p[4 * i], p[4 * i + 1], p[4 * i + 2], p[4 * i + 3]])); }
    });
}

/// out[i] = (acc[i] as i32) / scale: the signed fixed-point sum back to floats.
///
/// # Safety
/// Both hold `n` values.
#[no_mangle]
pub unsafe extern "C" fn jb_unfix(out: Mf, acc: *const u32, scale: f64, n: u32) {
    let n = n as usize;
    let (po, pa) = (P(out), P::new(acc));
    ranges(n, 1, move |lo, hi| { let (o, a) = (po.s(n), pa.s(n)); for i in lo..hi { o[i] = (a[i] as i32 as f64 / scale) as f32; } });
}

//! exp and tanh the compiler can vectorize: no libm call, no branch. `exp` is 2^round(x log2 e) times a degree-6 polynomial on the remainder (relative error about 1.5e-7, f32 rounding level).

const LOG2E: f32 = std::f32::consts::LOG2_E;
const LN2_HI: f32 = 0.693_359_4; // ln 2 split in two so that n * LN2_HI is exact: x - n ln2 keeps its low bits for large |x|
const LN2_LO: f32 = -2.121_944_4e-4;
const MAGIC: f32 = 12582912.0; // 1.5 * 2^23: adding and subtracting it rounds to the nearest integer without a rounding instruction

#[inline(always)]
pub fn fexp(x: f32) -> f32 {
    let x = x.clamp(-87.0, 88.0);
    let n = (x * LOG2E + MAGIC) - MAGIC; // nearest integer
    let r = (x - n * LN2_HI) - n * LN2_LO; // |r| <= ln2 / 2
    // Taylor series of e^r through r^6 (the remaining term is below 1.4e-7 relative on this range)
    let p = 1.0 + r * (1.0 + r * (0.5 + r * (1.0 / 6.0 + r * (1.0 / 24.0 + r * (1.0 / 120.0 + r * (1.0 / 720.0))))));
    p * f32::from_bits(((n as i32 + 127) as u32) << 23)
}

#[inline(always)]
pub fn ftanh(x: f32) -> f32 { 1.0 - 2.0 / (fexp(2.0 * x) + 1.0) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_to_libm() {
        let mut worst_e = 0f64; let mut worst_t = 0f64;
        let mut x = -20.0f32;
        while x < 20.0 {
            worst_e = worst_e.max(((fexp(x) as f64 - (x as f64).exp()) / (x as f64).exp()).abs());
            worst_t = worst_t.max((ftanh(x) as f64 - (x as f64).tanh()).abs());
            x += 0.0137;
        }
        assert!(worst_e < 3e-7, "exp relative error {worst_e}");
        assert!(worst_t < 2e-6, "tanh absolute error {worst_t}");
        assert!(fexp(-1000.0) >= 0.0 && fexp(1000.0).is_finite() && ftanh(1e9) == 1.0 && ftanh(-1e9) == -1.0);
    }
}

use rayon::prelude::*;
use std::sync::OnceLock;

/// A raw pointer that may cross threads. Every kernel hands each task a disjoint range, which is what makes this sound.
#[derive(Clone, Copy)]
pub struct P<T>(pub *mut T);
unsafe impl<T> Send for P<T> {}
unsafe impl<T> Sync for P<T> {}
impl<T> P<T> {
    pub fn new(p: *const T) -> Self { P(p as *mut T) }
    /// Taken by method so a closure captures the whole (Sync) wrapper, not its raw field.
    pub fn ptr(self) -> *mut T { self.0 }
    /// # Safety
    /// `[0, n)` must be valid, and no other live reference may overlap what the caller touches.
    pub unsafe fn s<'a>(self, n: usize) -> &'a mut [T] { std::slice::from_raw_parts_mut(self.0, n) }
}

/// Below this many elements a kernel runs on the calling thread: waking the pool costs more than the work.
pub const PAR: usize = 1 << 15;

fn init() {
    static ONCE: OnceLock<()> = OnceLock::new();
    ONCE.get_or_init(|| {
        let n = std::env::var("JABUTI_THREADS").ok().and_then(|s| s.parse().ok()).filter(|&n| n > 0);
        if let Some(n) = n { let _ = rayon::ThreadPoolBuilder::new().num_threads(n).build_global(); }
    });
}

pub fn threads() -> usize { init(); rayon::current_num_threads() }

/// Run `f(start, end)` over `[0, n)` in contiguous pieces, in parallel when there is enough work (`n * weight` elements).
pub fn ranges(n: usize, weight: usize, f: impl Fn(usize, usize) + Sync) {
    init();
    if n == 0 { return; }
    if n * weight < PAR || rayon::current_num_threads() == 1 { return f(0, n); }
    let per = n.div_ceil(rayon::current_num_threads() * 4).max(1);
    (0..n.div_ceil(per)).into_par_iter().for_each(|c| f(c * per, ((c + 1) * per).min(n)));
}

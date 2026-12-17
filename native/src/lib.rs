//! Native CPU kernels for the tensor library, called from Bun through `bun:ffi` with raw pointers into `Float32Array`s (no copies).
//! Everything is f32 row-major and mirrors the TypeScript ops in `packages/server/src/features/tensor`, which remain the fallback and the reference in the tests.
mod matmul;
mod ops;
mod bpe;
mod dedup;
mod par;
mod pii;
mod vec;

pub use matmul::*;
pub use bpe::*;
pub use dedup::*;
pub use ops::*;
pub use pii::*;
pub use vec::*;

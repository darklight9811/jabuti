//! Native CPU kernels for the tensor library, called from Bun through `bun:ffi` with raw pointers into `Float32Array`s (no copies).
//! Everything is f32 row-major and mirrors the TypeScript ops in `packages/server/src/features/tensor`, which remain the fallback and the reference in the tests.
mod attn;
mod bpe;
mod dedup;
mod fastmath;
mod fp8;
mod grpo;
mod matmul;
mod moe;
mod ops;
mod par;
mod pii;
mod vec;

pub use attn::*;
pub use matmul::*;
pub use bpe::*;
pub use dedup::*;
pub use fp8::*;
pub use grpo::*;
pub use moe::*;
pub use ops::*;
pub use pii::*;
pub use vec::*;

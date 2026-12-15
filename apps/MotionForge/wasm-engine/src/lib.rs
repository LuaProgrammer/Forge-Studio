//! MotionForge engine (Rust → WebAssembly): GIF frames, the shape builder's booleans and ZIP files, together with the
//! geometry engine it shares with VectorForge (`../wasm-geometry`: booleans, offsets, curve fitting, strokes, halftones,
//! metaballs, picture adjustments, spelling). One module holds them all.
pub mod boolean;
pub mod gif;
pub mod zip;
pub use wasm_geometry;

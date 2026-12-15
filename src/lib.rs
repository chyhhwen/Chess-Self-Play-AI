//! 西洋棋自我對弈 AI 的 Rust 部分：規則、盤面編碼、走法編號、搜尋、同時下很多盤的對局池。
//! Python 綁定在 python.rs，只在 `python` feature 打開時編進去（maturin 建置時）。

pub mod baseline;
pub mod encode;
pub mod mcts;
pub mod moveindex;
pub mod pool;
pub mod rng;
pub mod rules;

#[cfg(feature = "python")]
mod python;

pub use cozy_chess;

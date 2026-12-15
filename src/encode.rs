//! 盤面編碼：20 張 8×8 平面，從輪到走的那方來看（規劃文件第 3 節）。
//!
//! 輸出是 [平面][橫列][直行] 攤平的 20 × 64 個 f32，橫列 0 是輪到走那方的第一橫列
//! （白方走時是第 1 橫列，黑方走時是第 8 橫列，也就是上下翻轉；左右不翻）。
//!
//! | 平面   | 內容 |
//! | 0..6   | 我方 國王、皇后、城堡、主教、騎士、士兵 |
//! | 6..12  | 對方，同上 |
//! | 12     | 這個局面之前出現過（含現在共 2 次以上）整張 1 |
//! | 13..17 | 我方短、長入堡，對方短、長入堡，整張 1 或 0 |
//! | 17     | 能合法吃過路兵的話，吃過去的那一格是 1 |
//! | 18     | 半回合計數 ÷ 100 |
//! | 19     | 整張 1 |

use cozy_chess::Piece;

use crate::moveindex::persp;
use crate::rules::{legal_ep_square, Game};

pub const PLANES: usize = 20;
pub const ENCODED_SIZE: usize = PLANES * 64;

const PIECE_ORDER: [Piece; 6] = [Piece::King, Piece::Queen, Piece::Rook, Piece::Bishop, Piece::Knight, Piece::Pawn];

/// 把 game 目前的局面寫進 out（長度 ENCODED_SIZE）
pub fn encode_into(game: &Game, out: &mut [f32]) {
    assert_eq!(out.len(), ENCODED_SIZE);
    out.fill(0.0);
    let board = game.board();
    let us = board.side_to_move();
    let mut fill = |plane: usize, v: f32| out[plane * 64..(plane + 1) * 64].fill(v);
    if game.repetitions() >= 2 {
        fill(12, 1.0);
    }
    for (i, color) in [us, !us].into_iter().enumerate() {
        let rights = board.castle_rights(color);
        if rights.short.is_some() {
            fill(13 + 2 * i, 1.0);
        }
        if rights.long.is_some() {
            fill(14 + 2 * i, 1.0);
        }
    }
    fill(18, board.halfmove_clock() as f32 / 100.0);
    fill(19, 1.0);
    drop(fill);

    for (side, color) in [us, !us].into_iter().enumerate() {
        for (k, &piece) in PIECE_ORDER.iter().enumerate() {
            for sq in board.colored_pieces(color, piece) {
                out[(side * 6 + k) * 64 + persp(sq, us)] = 1.0;
            }
        }
    }
    if let Some(sq) = legal_ep_square(board) {
        out[17 * 64 + persp(sq, us)] = 1.0;
    }
}

pub fn encode(game: &Game) -> Vec<f32> {
    let mut v = vec![0.0; ENCODED_SIZE];
    encode_into(game, &mut v);
    v
}

//! 走法編號：AlphaZero 的 73 × 8 × 8 = 4672 種（規劃文件第 3 節）。
//!
//! 編號 = 平面 × 64 + 出發格，全部從輪到走的那方來看：黑方走時棋盤上下翻轉（格子 sq → sq ^ 56），
//! 所以「往前」永遠是往第 8 橫列。格子編號 a1 = 0、b1 = 1 …… h8 = 63。
//!
//! 平面：
//! - 0..56：像皇后一樣直走或斜走，方向 × 7 + (距離 − 1)，方向依序是 北、東北、東、東南、南、西南、西、西北。
//!   升皇后、入堡（國王橫走兩格）也在這裡
//! - 56..64：騎士的 8 種跳法（KNIGHT_JUMPS 的順序）
//! - 64..73：低升變，(橫移 + 1) × 3 + 棋子，橫移是 −1 左斜吃、0 直走、+1 右斜吃，棋子依序是騎士、主教、城堡

use cozy_chess::{Board, Color, File, Move, Piece, Rank, Square};

use crate::rules::{from_uci, is_castle};

pub const POLICY_SIZE: usize = 73 * 64;

/// (橫移, 縱移)：北、東北、東、東南、南、西南、西、西北
const DIRS: [(i32, i32); 8] = [(0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)];
const KNIGHT_JUMPS: [(i32, i32); 8] = [(1, 2), (2, 1), (2, -1), (1, -2), (-1, -2), (-2, -1), (-2, 1), (-1, 2)];
const UNDER: [Piece; 3] = [Piece::Knight, Piece::Bishop, Piece::Rook];

/// 從 color 的角度看的格子編號
pub fn persp(sq: Square, color: Color) -> usize {
    let i = sq as usize;
    if color == Color::White { i } else { i ^ 56 }
}

fn unpersp(i: usize, color: Color) -> Square {
    Square::index(if color == Color::White { i } else { i ^ 56 })
}

/// 走法（cozy-chess 格式，入堡是國王吃城堡）→ 編號。mv 要是 board 上的合法走法
pub fn move_to_index(board: &Board, mv: Move) -> usize {
    let color = board.side_to_move();
    let to_sq = if is_castle(board, mv) {
        let file = if mv.to.file() > mv.from.file() { File::G } else { File::C };
        Square::new(file, mv.from.rank())
    } else {
        mv.to
    };
    let from = persp(mv.from, color);
    let to = persp(to_sq, color);
    let df = (to % 8) as i32 - (from % 8) as i32;
    let dr = (to / 8) as i32 - (from / 8) as i32;

    let plane = if let Some(p) = mv.promotion.filter(|&p| p != Piece::Queen) {
        let piece = UNDER.iter().position(|&u| u == p).expect("升變只會是騎士、主教、城堡、皇后");
        64 + (df + 1) as usize * 3 + piece
    } else if let Some(k) = KNIGHT_JUMPS.iter().position(|&j| j == (df, dr)) {
        56 + k
    } else {
        let dist = df.abs().max(dr.abs());
        let dir = DIRS.iter().position(|&d| d == (df.signum(), dr.signum())).expect("走法方向");
        assert!(dist >= 1 && dist <= 7 && (df == 0 || dr == 0 || df.abs() == dr.abs()));
        dir * 7 + (dist as usize - 1)
    };
    plane * 64 + from
}

/// 編號 → board 上的合法走法；不合法（或根本不是走法）回傳 None
pub fn index_to_move(board: &Board, index: usize) -> Option<Move> {
    if index >= POLICY_SIZE {
        return None;
    }
    let color = board.side_to_move();
    let (plane, from) = (index / 64, index % 64);
    let (ff, fr) = ((from % 8) as i32, (from / 8) as i32);
    let (df, dr, under) = match plane {
        0..=55 => {
            let (dx, dy) = DIRS[plane / 7];
            let dist = (plane % 7) as i32 + 1;
            (dx * dist, dy * dist, None)
        }
        56..=63 => {
            let (dx, dy) = KNIGHT_JUMPS[plane - 56];
            (dx, dy, None)
        }
        _ => {
            let p = plane - 64;
            ((p / 3) as i32 - 1, 1, Some(UNDER[p % 3]))
        }
    };
    let (tf, tr) = (ff + df, fr + dr);
    if !(0..8).contains(&tf) || !(0..8).contains(&tr) {
        return None;
    }
    let from_sq = unpersp(from, color);
    let to_sq = unpersp((tr * 8 + tf) as usize, color);
    let pawn = board.piece_on(from_sq) == Some(Piece::Pawn) && board.color_on(from_sq) == Some(color);
    let last_rank = to_sq.rank() == Rank::Eighth.relative_to(color);
    let promotion = match under {
        Some(p) => Some(p),
        None if pawn && last_rank => Some(Piece::Queen),
        None => None,
    };
    let mut uci = format!("{from_sq}{to_sq}");
    if let Some(p) = promotion {
        uci.push(char::from(p).to_ascii_lowercase());
    }
    from_uci(board, &uci)
}

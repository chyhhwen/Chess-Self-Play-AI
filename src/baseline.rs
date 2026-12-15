//! 固定的對照組：亂走、只算子力。訓練中的網路都拿來跟它們下，量進步用。

use cozy_chess::{Color, Move, Piece};

use crate::rng::Rng;
use crate::rules::Game;

/// 士兵 1、騎士 3、主教 3、城堡 5、皇后 9
const VALUES: [(Piece, i32); 5] =
    [(Piece::Pawn, 1), (Piece::Knight, 3), (Piece::Bishop, 3), (Piece::Rook, 5), (Piece::Queen, 9)];
const MATE: i32 = 10_000;

/// 從 color 看的子力差
pub fn material(game: &Game, color: Color) -> i32 {
    let b = game.board();
    VALUES
        .iter()
        .map(|&(p, v)| v * (b.colored_pieces(color, p).len() as i32 - b.colored_pieces(!color, p).len() as i32))
        .sum()
}

pub fn random_move(game: &Game, rng: &mut Rng) -> Move {
    let moves = game.legal_moves();
    moves[rng.below(moves.len())]
}

/// 只算子力：往下看 depth 個半回合（極小化極大），將死算最大，和棋算 0；一樣好的步隨機挑一個。
/// depth = 1 就是「這步走完子力差最大的」：會吃送上門的子、會走一步殺，但不管自己的子會不會被吃。
pub fn material_move(game: &Game, depth: u32, rng: &mut Rng) -> Move {
    let moves = game.legal_moves();
    let mut best = Vec::new();
    let mut best_score = i32::MIN;
    for &mv in &moves {
        let mut child = game.clone();
        child.play(mv).expect("合法步");
        let score = -negamax(&child, depth.max(1) - 1);
        if score > best_score {
            best_score = score;
            best.clear();
        }
        if score == best_score {
            best.push(mv);
        }
    }
    best[rng.below(best.len())]
}

/// 從輪到走的那方看的分數
fn negamax(game: &Game, depth: u32) -> i32 {
    if let Some(o) = game.outcome() {
        return match o.winner {
            None => 0,
            // 越早將死越好：剩下的深度越多，分數絕對值越大
            Some(c) if c == game.turn() => MATE + depth as i32,
            Some(_) => -MATE - depth as i32,
        };
    }
    if depth == 0 {
        return material(game, game.turn());
    }
    let mut best = i32::MIN + 1;
    for mv in game.legal_moves() {
        let mut child = game.clone();
        child.play(mv).expect("合法步");
        best = best.max(-negamax(&child, depth - 1));
    }
    best
}

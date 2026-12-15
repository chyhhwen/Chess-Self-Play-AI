//! perft：從一個局面窮舉 N 層的合法走法數，跟公認的數字比（規劃文件第 6 節第一層）。
//! 局面和數字取自 cozy-chess 自己的測試（src/board/movegen/tests.rs），
//! 也就是 chessprogramming wiki「Perft Results」那幾個標準局面：涵蓋入堡、吃過路兵、升變。

use chesszero::cozy_chess::Board;
use chesszero::rules::{from_uci, legal_moves, to_uci};

/// 用本專案的 legal_moves 數
fn perft(board: &Board, depth: u32) -> u64 {
    let moves = legal_moves(board);
    if depth == 1 {
        return moves.len() as u64;
    }
    moves
        .into_iter()
        .map(|mv| {
            let mut b = board.clone();
            b.play_unchecked(mv);
            perft(&b, depth - 1)
        })
        .sum()
}

/// 每一步都轉成 UCI 再轉回來，確認一模一樣，然後走「轉回來的那步」：
/// 入堡（e1g1 ↔ e1h1）、升變的轉換錯了，數字就會對不上
fn perft_uci(board: &Board, depth: u32) -> u64 {
    if depth == 0 {
        return 1;
    }
    let mut n = 0;
    for mv in legal_moves(board) {
        let uci = to_uci(board, mv);
        let back = from_uci(board, &uci).unwrap_or_else(|| panic!("{uci} 轉不回來"));
        assert_eq!(back, mv, "{uci}");
        let mut b = board.clone();
        b.play_unchecked(back);
        n += perft_uci(&b, depth - 1);
    }
    n
}

const CASES: &[(&str, &str, &[u64])] = &[
    ("開局", "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        &[20, 400, 8902, 197281, 4865609]),
    ("Kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
        &[48, 2039, 97862, 4085603, 193690690]),
    ("局面 3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
        &[14, 191, 2812, 43238, 674624, 11030083]),
    ("局面 4", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
        &[6, 264, 9467, 422333, 15833292]),
    ("局面 5", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
        &[44, 1486, 62379, 2103487, 89941194]),
    ("局面 6", "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10",
        &[46, 2079, 89890, 3894594, 164075551]),
];

#[test]
fn perft_standard_positions() {
    for (name, fen, expected) in CASES {
        let board = Board::from_fen(fen, false).unwrap();
        for (i, &want) in expected.iter().enumerate() {
            let depth = i as u32 + 1;
            let got = perft(&board, depth);
            println!("perft {name} 第 {depth} 層：{got}（應為 {want}）");
            assert_eq!(got, want, "{name} 第 {depth} 層");
        }
    }
}

#[test]
fn perft_through_uci() {
    for (name, fen, expected) in CASES {
        let board = Board::from_fen(fen, false).unwrap();
        let depth = expected.len().min(3);
        let got = perft_uci(&board, depth as u32);
        println!("UCI 來回 perft {name} 第 {depth} 層：{got}（應為 {}）", expected[depth - 1]);
        assert_eq!(got, expected[depth - 1], "{name}");
    }
}

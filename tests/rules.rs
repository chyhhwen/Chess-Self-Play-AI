//! 結束規則的幾個指定局面（規劃文件第 5 節）。同樣的局面也放在 tools/randgames 的固定對局裡，
//! 交叉檢查時會拿去跟網站的 game.js 比。

use chesszero::rules::{Game, Reason};

fn play(fen: &str, moves: &str) -> Game {
    let mut g = Game::from_fen(fen, 400).unwrap();
    for m in moves.split_whitespace() {
        g.play_uci(m).unwrap_or_else(|e| panic!("{m}: {e}"));
    }
    g
}

fn reason(g: &Game) -> Option<&'static str> {
    g.outcome().map(|o| o.reason.as_str())
}

#[test]
fn insufficient_material_like_chess_js() {
    let cases = [
        ("4k3/8/8/8/8/8/8/4K3 w - - 0 1", true),        // 單王對單王
        ("4k3/8/8/8/8/8/8/4KB2 w - - 0 1", true),       // 王＋主教
        ("4k3/8/8/8/8/8/8/4KN2 w - - 0 1", true),       // 王＋騎士
        ("4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1", true),     // 主教都在深色格（f8、c1）
        ("4k1b1/8/8/8/8/8/8/2B1K3 w - - 0 1", false),   // 一淺一深（g8 淺、c1 深）
        ("4kn2/8/8/8/8/8/8/4KN2 w - - 0 1", false),     // 騎士對騎士：chess.js 不算不足
        ("4k3/8/8/8/8/8/8/3NKN2 w - - 0 1", false),     // 兩個騎士
        ("4k3/8/8/8/8/8/8/2B1KB2 w - - 0 1", false),    // 同一方兩個不同色格主教
    ];
    for (fen, want) in cases {
        let g = Game::from_fen(fen, 400).unwrap();
        assert_eq!(reason(&g) == Some("insufficient"), want, "{fen}");
    }
}

#[test]
fn threefold_and_pinned_en_passant() {
    // 黑王 a4、白城堡 h4 中間隔著黑兵 c4。b2b4 之後 c4 的兵在 b4 旁邊，但吃過路兵會讓黑王被將軍，不能吃。
    // chess.js（網站）：吃過路兵算進局面 → b2b4 後的局面跟之後同盤面的局面不同 → 第 10 個半回合才三次重複
    // FIDE：不能吃就不算 → 第 9 個半回合就三次重複
    // 本專案照網站
    let shuffle = "b2b4 g8f6 g1f3 f6g8 f3g1 g8f6 g1f3 f6g8 f3g1";
    let pinned = "6n1/8/8/8/k1p4R/8/1P6/4K1N1 w - - 0 1";
    let g = play(pinned, shuffle);
    assert_eq!(reason(&g), None, "照 chess.js，第 9 個半回合還不算三次重複");
    assert!(!g.fen().contains(" b3 ") && !g.fen().contains(" b6 "));
    let g = play(pinned, &format!("{shuffle} g8f6"));
    assert_eq!(reason(&g), Some("threefold"));
    assert_eq!(g.ply(), 10);

    // 旁邊沒有兵：兩種定義都一樣，第 9 個半回合三次重複
    let g = play("6n1/8/7k/8/8/8/1P6/4K1N1 w - - 0 1", shuffle);
    assert_eq!(reason(&g), Some("threefold"));
    assert_eq!(g.ply(), 9);
}

#[test]
fn fen_writes_en_passant_only_when_legal() {
    let g = play("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "e2e4");
    assert_eq!(g.fen(), "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1");
    let g = play("rnbqkbnr/ppp1pppp/8/8/3p4/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "e2e4");
    assert_eq!(g.fen(), "rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1");
}

#[test]
fn fifty_moves_and_truncation() {
    let g = play("4k3/8/8/8/8/8/8/R3K3 w - - 98 60", "a1a2 e8d8");
    assert_eq!(reason(&g), Some("fifty"));
    let mut g = Game::from_fen("4k3/8/8/8/8/8/8/R3K3 w - - 0 1", 3).unwrap();
    for m in ["a1a2", "e8d8", "a2a3"] {
        g.play_uci(m).unwrap();
    }
    assert_eq!(g.outcome().unwrap().reason, Reason::Truncated);
    assert!(g.play_uci("d8e8").is_err(), "結束後不能再走");
}

#[test]
fn checkmate_and_stalemate() {
    let g = play("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "f2f3 e7e5 g2g4 d8h4");
    let o = g.outcome().unwrap();
    assert_eq!((o.reason, o.winner.map(chesszero::rules::color_char)), (Reason::Checkmate, Some('b')));
    let g = Game::from_fen("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", 400).unwrap();
    assert_eq!(reason(&g), Some("stalemate"));
}

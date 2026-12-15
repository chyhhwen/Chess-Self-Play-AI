//! 走法編號來回轉換、顏色翻轉對稱（規劃文件第 6 節第一層）。
//! 局面來自亂走的對局：從開局和幾個 perft 局面出發，每一步都測。

use std::collections::HashSet;

use chesszero::cozy_chess::Color;
use chesszero::encode::encode;
use chesszero::moveindex::{index_to_move, move_to_index, POLICY_SIZE};
use chesszero::rng::Rng;
use chesszero::rules::{to_uci, Game, START_FEN};

const STARTS: &[&str] = &[
    START_FEN,
    "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1",
    "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1",
    "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8",
    // 兩邊都快升變：低升變的編號
    "1n2k3/PPP5/8/8/8/8/5ppp/4K1N1 w - - 0 1",
];

/// 顏色鏡像的 FEN：上下翻轉、黑白對調、換對方走
fn mirror_fen(fen: &str) -> String {
    let f: Vec<&str> = fen.split(' ').collect();
    let swap = |s: &str| -> String {
        s.chars().map(|c| if c.is_ascii_uppercase() { c.to_ascii_lowercase() } else { c.to_ascii_uppercase() }).collect()
    };
    let placement: Vec<String> = f[0].split('/').rev().map(swap).collect();
    let side = if f[1] == "w" { "b" } else { "w" };
    let castling = if f[2] == "-" {
        "-".to_string()
    } else {
        let s = swap(f[2]);
        "KQkq".chars().filter(|c| s.contains(*c)).collect()
    };
    let ep = if f[3] == "-" { "-".to_string() } else { mirror_square(f[3]) };
    format!("{} {} {} {} {} {}", placement.join("/"), side, castling, ep, f[4], f[5])
}

fn mirror_square(sq: &str) -> String {
    let b = sq.as_bytes();
    format!("{}{}", b[0] as char, (b'1' + b'8' - b[1]) as char)
}

fn mirror_uci(uci: &str) -> String {
    format!("{}{}{}", mirror_square(&uci[0..2]), mirror_square(&uci[2..4]), &uci[4..])
}

#[test]
fn move_index_round_trip() {
    let mut rng = Rng::new(1);
    let (mut positions, mut moves, mut full_scans) = (0u64, 0u64, 0u64);
    for game_no in 0..3000 {
        let mut g = Game::from_fen(STARTS[game_no % STARTS.len()], 400).unwrap();
        loop {
            let legal = g.legal_moves();
            let mut seen = HashSet::new();
            for &mv in &legal {
                let i = move_to_index(g.board(), mv);
                assert!(i < POLICY_SIZE);
                assert!(seen.insert(i), "編號重複：{} {}", g.fen(), to_uci(g.board(), mv));
                assert_eq!(index_to_move(g.board(), i), Some(mv), "{} {}", g.fen(), to_uci(g.board(), mv));
                moves += 1;
            }
            // 一部分局面把 4672 個編號全部試一次：轉得出合法走法的，剛好就是合法走法那幾個
            if positions % 50 == 0 {
                let ok: HashSet<usize> = (0..POLICY_SIZE).filter(|&i| index_to_move(g.board(), i).is_some()).collect();
                assert_eq!(ok, seen, "{}", g.fen());
                full_scans += 1;
            }
            positions += 1;
            if g.is_over() {
                break;
            }
            let mv = legal[rng.below(legal.len())];
            g.play(mv).unwrap();
        }
    }
    println!("編號來回：{positions} 個局面、{moves} 個合法走法全部一致；其中 {full_scans} 個局面窮舉了 4672 個編號");
}

#[test]
fn colour_flip_symmetry() {
    let mut rng = Rng::new(2);
    let (mut positions, mut moves, mut rep_planes) = (0u64, 0u64, 0u64);
    for game_no in 0..3000 {
        let start = STARTS[game_no % STARTS.len()];
        let mut g = Game::from_fen(start, 400).unwrap();
        let mut m = Game::from_fen(&mirror_fen(start), 400).unwrap();
        loop {
            // 全回合數不比：鏡像那盤由另一方先走，回合數本來就差一
            let head = |f: String| f.rsplitn(2, ' ').nth(1).unwrap().to_string();
            assert_eq!(head(m.fen()), head(mirror_fen(&g.fen())));
            assert_eq!(encode(&g), encode(&m), "{} vs {}", g.fen(), m.fen());
            if g.repetitions() >= 2 {
                rep_planes += 1;
            }
            let legal = g.legal_moves();
            assert_eq!(legal.len(), m.legal_moves().len());
            for &mv in &legal {
                let uci = to_uci(g.board(), mv);
                let mirrored = chesszero::rules::from_uci(m.board(), &mirror_uci(&uci)).expect("鏡像走法合法");
                assert_eq!(move_to_index(g.board(), mv), move_to_index(m.board(), mirrored), "{} {uci}", g.fen());
                moves += 1;
            }
            positions += 1;
            let (go, mo) = (g.outcome(), m.outcome());
            assert_eq!(go.map(|o| o.reason), mo.map(|o| o.reason));
            assert_eq!(go.and_then(|o| o.winner), mo.and_then(|o| o.winner).map(|c| !c));
            if g.is_over() {
                break;
            }
            let uci = to_uci(g.board(), legal[rng.below(legal.len())]);
            g.play_uci(&uci).unwrap();
            m.play_uci(&mirror_uci(&uci)).unwrap();
        }
    }
    println!("翻轉對稱：{positions} 個局面的編碼、{moves} 個走法編號都跟鏡像一致；其中 {rep_planes} 個局面的重複平面是 1");
}

#[test]
fn black_to_move_is_flipped() {
    // 開局白方 e2e4 和黑方 e7e5 從各自角度看是同一個編號
    let mut g = Game::new();
    let white = move_to_index(g.board(), chesszero::rules::from_uci(g.board(), "e2e4").unwrap());
    g.play_uci("g1f3").unwrap();
    let black = move_to_index(g.board(), chesszero::rules::from_uci(g.board(), "e7e5").unwrap());
    assert_eq!(white, black);
    assert_eq!(g.turn(), Color::Black);
    // 北、距離 2，從 e2（編號 12）出發
    assert_eq!(white, 1 * 64 + 12);
}

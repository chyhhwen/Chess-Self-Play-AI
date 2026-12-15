//! 亂走對亂走，把對局匯出成 JSONL，給 tools/crosscheck.mjs 用網站的 js/game.js 重播比對。
//!
//!   cargo run --release --bin randgames -- --games 20000 --seed 1 --out tools/out/games.jsonl
//!
//! 每行一盤：
//!   fen     起始局面（從標準開局開始的省略）
//!   moves   UCI 棋步
//!   check   每個局面（含起始局面）的檢查碼：FNV-1a 32 位元（FEN + "|" + 排序後的合法走法用逗號接起來）
//!   winner  "w"、"b" 或 null；reason 結束原因；max_plies 步數上限
//!
//! 前幾盤是固定的局面或開頭棋步（入堡、吃過路兵、升變、子力不足、重複局面的特例），之後照亂走下完。

use std::fs::File;
use std::io::{BufWriter, Write};

use chesszero::rng::Rng;
use chesszero::rules::{color_char, to_uci, Game, MAX_PLIES, START_FEN};

/// (起始局面, 開頭的固定棋步)
const FIXED: &[(&str, &str)] = &[
    // 被牽制的兵旁邊有兵走兩格：網站照 chess.js 在第 10 個半回合判三次重複（見 tests/rules.rs）
    ("6n1/8/8/8/k1p4R/8/1P6/4K1N1 w - - 0 1", "b2b4 g8f6 g1f3 f6g8 f3g1 g8f6 g1f3 f6g8 f3g1 g8f6"),
    // 同樣的走法，旁邊沒有兵
    ("6n1/8/7k/8/8/8/1P6/4K1N1 w - - 0 1", "b2b4 g8f6 g1f3 f6g8 f3g1 g8f6 g1f3 f6g8 f3g1"),
    // 能合法吃過路兵
    ("6n1/8/7k/8/2p5/8/1P6/4K1N1 w - - 0 1", "b2b4 g8f6 g1f3 f6g8 f3g1 g8f6 g1f3 f6g8 f3g1 g8f6"),
    // 第 100 個半回合
    ("4k3/8/8/8/8/8/8/R3K3 w - - 98 60", "a1a2 e8d8"),
    // 子力不足、不算不足的邊界
    ("4k3/8/8/8/8/8/8/4K3 w - - 0 1", ""),
    ("4k3/8/8/8/8/8/8/4KB2 w - - 0 1", ""),
    ("4k3/8/8/8/8/8/8/4KN2 w - - 0 1", ""),
    ("4kb2/8/8/8/8/8/8/2B1K3 w - - 0 1", ""),
    ("4k1b1/8/8/8/8/8/8/2B1K3 w - - 0 1", ""),
    ("4kn2/8/8/8/8/8/8/4KN2 w - - 0 1", ""),
    ("4k3/8/8/8/8/8/8/2B1KB2 w - - 0 1", ""),
    // 吃掉最後一個子變成子力不足
    ("4k3/8/8/8/8/8/3r4/3RK3 b - - 0 1", "d2d1 e1d1"),
    // 將死、逼和
    (START_FEN, "f2f3 e7e5 g2g4 d8h4"),
    ("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", ""),
    ("7k/8/6K1/8/8/8/8/5Q2 w - - 0 1", "f1f7"),
    // 入堡、升變、低升變
    (START_FEN, "e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1 f8c5 d2d4 d8e7 b1c3 d7d6 c1g5 c8d7 d1d2 e8c8"),
    ("1n2k3/PPP5/8/8/8/8/5ppp/3K2N1 w - - 0 1", "a7b8n f2f1r d1c2"),
    ("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", ""),
    ("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", ""),
    ("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", ""),
    ("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", ""),
    ("r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", ""),
];

fn fnv1a(s: &str) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for b in s.bytes() {
        h ^= b as u32;
        h = h.wrapping_mul(0x01000193);
    }
    h
}

fn check(g: &Game) -> u32 {
    let mut legal: Vec<String> = g.legal_moves().into_iter().map(|m| to_uci(g.board(), m)).collect();
    legal.sort();
    fnv1a(&format!("{}|{}", g.fen(), legal.join(",")))
}

fn arg(args: &[String], name: &str, default: &str) -> String {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned().unwrap_or(default.to_string())
}

fn main() -> std::io::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    let games: usize = arg(&args, "--games", "20000").parse().expect("--games");
    let seed: u64 = arg(&args, "--seed", "1").parse().expect("--seed");
    let out = arg(&args, "--out", "tools/out/games.jsonl");
    if let Some(dir) = std::path::Path::new(&out).parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut w = BufWriter::new(File::create(&out)?);
    let mut rng = Rng::new(seed);
    let total = games.max(FIXED.len());
    let mut plies = 0usize;
    for n in 0..total {
        let (fen, opening) = FIXED.get(n).copied().unwrap_or((START_FEN, ""));
        let mut g = Game::from_fen(fen, MAX_PLIES).unwrap();
        let mut moves = Vec::new();
        let mut checks = vec![check(&g)];
        let mut fixed = opening.split_whitespace();
        while !g.is_over() {
            let uci = match fixed.next() {
                Some(m) => m.to_string(),
                None => {
                    let legal = g.legal_moves();
                    to_uci(g.board(), legal[rng.below(legal.len())])
                }
            };
            g.play_uci(&uci).unwrap_or_else(|e| panic!("第 {n} 盤：{e}"));
            moves.push(format!("\"{uci}\""));
            checks.push(check(&g));
        }
        plies += moves.len();
        let o = g.outcome().unwrap();
        let winner = o.winner.map_or("null".to_string(), |c| format!("\"{}\"", color_char(c)));
        let fen_field = if fen == START_FEN { String::new() } else { format!("\"fen\":\"{fen}\",") };
        let checks: Vec<String> = checks.iter().map(|c| c.to_string()).collect();
        writeln!(
            w,
            "{{{fen_field}\"moves\":[{}],\"check\":[{}],\"winner\":{winner},\"reason\":\"{}\",\"max_plies\":{MAX_PLIES}}}",
            moves.join(","),
            checks.join(","),
            o.reason.as_str()
        )?;
    }
    w.flush()?;
    eprintln!("{total} 盤、{plies} 個半回合 → {out}");
    Ok(())
}

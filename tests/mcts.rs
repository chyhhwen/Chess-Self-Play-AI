//! Gumbel 搜尋、對局池、對照組的測試（階段 1 過關條件第 1 條）。
//! 網路用「全部輸出 0」代替：每步機率一樣、每個局面價值 0，搜尋只能靠棋局結束的節點分出好壞。

use chesszero::baseline::{material_move, random_move};
use chesszero::mcts::{considered_visits, Search, SearchConfig};
use chesszero::moveindex::POLICY_SIZE;
use chesszero::pool::{Player, Pool, PoolConfig};
use chesszero::rng::Rng;
use chesszero::rules::{to_uci, Game, START_FEN};

fn run(game: &Game, cfg: SearchConfig, seed: u64) -> chesszero::mcts::SearchResult {
    let zeros = vec![0f32; POLICY_SIZE];
    let mut s = Search::new(game.clone(), cfg, seed);
    let mut evals = 0;
    while s.leaf().is_some() {
        s.respond(&zeros, 0.0);
        evals += 1;
    }
    assert!(evals <= s.simulations_done() + 1);
    s.result()
}

fn best_uci(game: &Game, r: &chesszero::mcts::SearchResult) -> String {
    to_uci(game.board(), r.moves[r.best])
}

#[test]
fn sequential_halving_schedule_like_mctx() {
    // mctx 的 get_sequence_of_considered_visits(4, 8)
    assert_eq!(considered_visits(4, 8), vec![0, 0, 0, 0, 1, 1, 2, 2]);
    // m = 16、n = 32：前 16 次每個候選一次，然後 8 個各一次，再 4 個……
    let s = considered_visits(16, 32);
    assert_eq!(s.len(), 32);
    assert!(s[..16].iter().all(|&v| v == 0));
    assert!(s[16..24].iter().all(|&v| v == 1));
    // 只有一個候選：第 k 次就是那步被訪問 k 次
    assert_eq!(considered_visits(1, 5), vec![0, 1, 2, 3, 4]);
}

#[test]
fn visits_policy_and_determinism() {
    let mut g = Game::new();
    for m in "e2e4 e7e5 g1f3 b8c6".split(' ') {
        g.play_uci(m).unwrap();
    }
    for sims in [1, 8, 32, 64] {
        let cfg = SearchConfig { simulations: sims, ..SearchConfig::default() };
        let r = run(&g, cfg.clone(), 7);
        assert_eq!(r.visits.iter().sum::<u32>() as usize, sims, "訪問次數加總 = 模擬次數");
        let total: f32 = r.policy.iter().sum();
        assert!((total - 1.0).abs() < 1e-5, "改良策略加總 {total}");
        assert!(r.policy.iter().all(|&p| p > 0.0));
        let considered = r.visits.iter().filter(|&&v| v > 0).count();
        assert_eq!(considered, sims.min(16), "第一輪每個候選步各一次");
        // 固定種子：結果一樣
        let r2 = run(&g, cfg, 7);
        assert_eq!(r.visits, r2.visits);
        assert_eq!(r.best, r2.best);
        assert_eq!(r.policy, r2.policy);
    }
    // 換種子：Gumbel 雜訊不一樣，挑的候選步也不一樣
    let a = run(&g, SearchConfig::default(), 1);
    let b = run(&g, SearchConfig::default(), 2);
    assert_ne!(a.visits, b.visits);
}

#[test]
fn finds_mate_in_one_with_zero_network() {
    // 底線殺：a1a8#（另外還有十幾步合法走法）
    let cases = [
        ("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", "a1a8"),
        // 黑方走：一樣從輪到走的那方看
        ("r5k1/8/8/8/8/8/5PPP/6K1 b - - 0 1", "a8a1"),
        // 學者殺
        ("r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4", "h5f7"),
    ];
    for (fen, mate) in cases {
        let g = Game::from_fen(fen, 400).unwrap();
        let n = g.legal_moves().len();
        // 關掉 mate_check，測搜尋本身。候選步數 ≥ 合法步數：每步至少被訪問一次，殺棋的 q 會一路留到最後
        for (gumbel_scale, seeds) in [(0.0, 1u64), (1.0, 20)] {
            for seed in 0..seeds {
                let cfg = SearchConfig { simulations: 4 * n, considered: n, gumbel_scale, mate_check: false, ..SearchConfig::default() };
                let r = run(&g, cfg, seed);
                assert_eq!(best_uci(&g, &r), mate, "{fen} gumbel={gumbel_scale} seed={seed}");
                assert!(r.value > 0.0, "找到殺棋，根節點價值要是正的：{}", r.value);
                let i = r.best;
                // 殺棋的 q = 1 × 折扣 0.99
                assert!((r.q[i].unwrap() - 0.99).abs() < 1e-6, "{:?}", r.q[i]);
                let top = r.policy.iter().cloned().fold(0.0, f32::max);
                assert_eq!(r.policy[i], top, "改良策略最高的是殺棋");
            }
        }
    }
}

#[test]
fn mate_check_plays_mate_without_network() {
    // 兩個一步殺（a1a8、b2b8 都是底線殺），網路從頭到尾不用評估
    let g = Game::from_fen("6k1/5ppp/8/8/8/8/1Q6/R5K1 w - - 0 1", 400).unwrap();
    let mut s = Search::new(g.clone(), SearchConfig::default(), 0);
    assert!(s.leaf().is_none(), "有一步殺就不用問網路");
    let r = s.result();
    let mates: Vec<String> = (0..r.moves.len())
        .filter(|&i| r.policy[i] > 0.0)
        .map(|i| to_uci(g.board(), r.moves[i]))
        .collect();
    let mut expected: Vec<String> = chesszero::mcts::mates_in_one(&g);
    expected.sort();
    let mut got = mates.clone();
    got.sort();
    assert_eq!(got, expected);
    assert!(expected.len() >= 2, "{expected:?}");
    let total: f32 = r.policy.iter().sum();
    assert!((total - 1.0).abs() < 1e-6);
    assert!(expected.contains(&best_uci(&g, &r)));
    assert!((r.value - 0.99).abs() < 1e-6);
    // 跟規則的結束判定一致：亂走 200 盤，每個局面都比
    let mut rng = Rng::new(11);
    let mut found = 0;
    for _ in 0..200 {
        let mut g = Game::new();
        while !g.is_over() {
            let by_rules: Vec<String> = g
                .legal_moves()
                .into_iter()
                .filter(|&m| {
                    let mut c = g.clone();
                    c.play(m).is_ok() && c.outcome().is_some_and(|o| o.winner.is_some())
                })
                .map(|m| to_uci(g.board(), m))
                .collect();
            let fast = chesszero::mcts::mates_in_one(&g);
            assert_eq!(fast, by_rules, "{}", g.fen());
            found += fast.len();
            let mv = random_move(&g, &mut rng);
            g.play(mv).unwrap();
        }
    }
    assert!(found > 0);
    // 沒有一步殺的局面照常搜尋：第一個 leaf() 是根節點
    let mut s = Search::new(Game::new(), SearchConfig::default(), 0);
    assert!(s.leaf().is_some());
}

#[test]
fn discount_scales_values_per_ply() {
    let g = Game::from_fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", 400).unwrap();
    let n = g.legal_moves().len();
    for discount in [1.0f32, 0.99, 0.9] {
        let cfg = SearchConfig { simulations: 4 * n, considered: n, gumbel_scale: 0.0, discount, mate_check: false, ..SearchConfig::default() };
        let r = run(&g, cfg, 0);
        assert_eq!(best_uci(&g, &r), "a1a8");
        assert!((r.q[r.best].unwrap() - discount).abs() < 1e-6, "一步殺的 q = 折扣：{:?}", r.q[r.best]);
        // 其他走過的步：網路價值 0，子孫裡沒有結束的節點，q 是 0
        for (i, q) in r.q.iter().enumerate() {
            if i != r.best {
                assert!(q.is_none_or(|q| q.abs() <= discount * discount + 1e-6), "{q:?}");
            }
        }
    }
}

#[test]
fn avoids_stepping_into_mate() {
    // 1.e4 e5 2.Bc4 Nc6 3.Qh5，黑方走：白方威脅 Qxf7#，很多步都擋不住。
    // 網路全部輸出 0，搜尋要自己往下兩層看到殺棋，選的步走完之後白方不能再一步殺。
    // 每個候選步平均要訪問幾十次才看得到白方的殺棋，所以模擬次數給到合法步數的 64 倍
    let g = Game::from_fen("r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3", 400).unwrap();
    let n = g.legal_moves().len();
    let cfg = SearchConfig { simulations: 64 * n, considered: n, gumbel_scale: 0.0, ..SearchConfig::default() };
    let r = run(&g, cfg, 0);
    let best = best_uci(&g, &r);
    let mut after = g.clone();
    after.play_uci(&best).unwrap();
    let mates: Vec<_> = after
        .legal_moves()
        .into_iter()
        .filter(|&m| {
            let mut x = after.clone();
            x.play(m).unwrap();
            x.outcome().is_some_and(|o| o.winner.is_some())
        })
        .collect();
    assert!(mates.is_empty(), "選了 {best}，白方還能一步殺");
}

#[test]
fn baselines() {
    let mut rng = Rng::new(3);
    // 只算子力：吃掉送上門的皇后
    let g = Game::from_fen("4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1", 400).unwrap();
    assert_eq!(to_uci(g.board(), material_move(&g, 1, &mut rng)), "e4d5");
    // 會走一步殺
    let g = Game::from_fen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1", 400).unwrap();
    assert_eq!(to_uci(g.board(), material_move(&g, 1, &mut rng)), "a1a8");
    // 看兩層：不去吃有保護的兵（吃了皇后被城堡吃回）
    let g = Game::from_fen("3rk3/8/8/3p4/8/8/3Q4/4K3 w - - 0 1", 400).unwrap();
    for _ in 0..20 {
        assert_ne!(to_uci(g.board(), material_move(&g, 2, &mut rng)), "d2d5");
    }
    let g = Game::new();
    let mv = random_move(&g, &mut rng);
    assert!(g.legal_moves().contains(&mv));
}

fn pool_cfg(players: [Player; 2]) -> PoolConfig {
    PoolConfig {
        slots: 8,
        games: 16,
        search: SearchConfig { simulations: 8, considered: 4, ..SearchConfig::default() },
        max_plies: 120,
        random_plies: 0,
        record: true,
        players,
        swap_colors: true,
        starts: vec![],
        seed: 5,
        resign: None,
        resign_check: 0.0,
    }
}

fn drive(pool: &mut Pool) {
    let mut planes = Vec::new();
    let mut models = Vec::new();
    while !pool.done() {
        pool.request(&mut planes, &mut models);
        let b = models.len();
        pool.respond(&vec![0.0; b * POLICY_SIZE], &vec![0.0; b]).unwrap();
    }
}

#[test]
fn pool_plays_and_records() {
    let mut pool = Pool::new(pool_cfg([Player::Net(0), Player::Random])).unwrap();
    drive(&mut pool);
    let results = pool.take_results();
    assert_eq!(results.len(), 16);
    // 換顏色：A 下白、黑各 8 盤
    let net_white = results.iter().filter(|r| r.white == Player::Net(0)).count();
    assert_eq!(net_white, 8);
    // 只有網路那方記錄；樣本數 = 網路走的步數
    let records = pool.take_records();
    let net_moves: usize = results
        .iter()
        .map(|r| if r.white == Player::Net(0) { r.plies.div_ceil(2) } else { r.plies / 2 })
        .sum();
    assert_eq!(records.len(), net_moves);
    for r in &records {
        let s: f32 = r.prob[..r.nlegal].iter().sum();
        assert!((s - 1.0).abs() < 1e-4);
        assert!(r.prob[r.nlegal..].iter().all(|&p| p == 0.0));
        // 結果 × 0.99^(離結束幾個半回合)
        let k = if r.z == 0.0 { 0.0 } else { r.z.abs().ln() / 0.99f32.ln() };
        assert!(r.z == 0.0 || (k.round() >= 1.0 && k.round() <= 120.0 && (k - k.round()).abs() < 1e-2), "z = {}", r.z);
        assert!(r.planes.iter().enumerate().all(|(i, &v)| v <= if i / 64 == 18 { 100 } else { 1 }));
    }
    assert!(results.iter().all(|r| r.plies <= 120));
}

#[test]
fn pool_discounts_value_targets() {
    // 白方一步殺（a1a8），候選步 ≥ 合法步數，第一步就殺：唯一的樣本 z = 0.99
    let mut cfg = pool_cfg([Player::Net(0), Player::Random]);
    cfg.games = 4;
    cfg.slots = 4;
    cfg.swap_colors = false;
    cfg.search = SearchConfig { simulations: 128, considered: 32, ..SearchConfig::default() };
    cfg.starts = vec!["6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1".into()];
    let mut pool = Pool::new(cfg).unwrap();
    drive(&mut pool);
    let results = pool.take_results();
    assert!(results.iter().all(|r| r.plies == 1 && r.winner.is_some()));
    let records = pool.take_records();
    assert_eq!(records.len(), 4);
    assert!(records.iter().all(|r| (r.z - 0.99).abs() < 1e-6), "{:?}", records.iter().map(|r| r.z).collect::<Vec<_>>());
}

#[test]
fn pool_is_reproducible_and_pairs_openings() {
    let mut cfg = pool_cfg([Player::Net(0), Player::Net(1)]);
    cfg.random_plies = 4;
    cfg.record = false;
    cfg.search.gumbel_scale = 0.0;
    cfg.starts = vec![START_FEN.into(), "4k3/8/8/8/8/8/8/Q3K3 w - - 0 1".into()];
    let mut a = Pool::new(cfg.clone()).unwrap();
    drive(&mut a);
    let mut b = Pool::new(cfg).unwrap();
    drive(&mut b);
    let ra = a.take_results();
    let rb = b.take_results();
    let key = |r: &chesszero::pool::GameResult| (r.game, r.plies, r.winner, r.reason, r.start);
    let mut ka: Vec<_> = ra.iter().map(key).collect();
    let mut kb: Vec<_> = rb.iter().map(key).collect();
    ka.sort_by_key(|k| k.0);
    kb.sort_by_key(|k| k.0);
    assert_eq!(ka, kb, "同樣的種子、確定的網路：結果一樣");
    // 第 2k、2k+1 盤用同一個起始局面，顏色相反
    for r in &ra {
        let partner = ra.iter().find(|p| p.game == r.game ^ 1).unwrap();
        assert_eq!(r.start, partner.start);
        assert_eq!(r.white, partner.black);
    }
}

#[test]
fn pool_resigns_and_keeps_check_games() {
    // 全 0 的網路：搜尋價值約 0，門檻 0.5 → 網路第一次走就認輸；抽到量誤判率的棋局照常下完
    let mut cfg = pool_cfg([Player::Net(0), Player::Random]);
    cfg.games = 64;
    cfg.slots = 16;
    let mut off = Pool::new(cfg.clone()).unwrap();
    drive(&mut off);
    let base = off.take_results();
    assert!(base.iter().all(|r| r.resign_off && r.reason != "resign"));

    cfg.resign = Some(0.5);
    cfg.resign_check = 0.25;
    let mut pool = Pool::new(cfg).unwrap();
    drive(&mut pool);
    let results = pool.take_results();
    assert_eq!(results.len(), 64);
    let checks: Vec<_> = results.iter().filter(|r| r.resign_off).collect();
    assert!((8..=24).contains(&checks.len()), "抽到 {} 盤不准認輸", checks.len());
    for r in &results {
        let net_white = r.white == Player::Net(0);
        let net = if net_white { 0 } else { 1 };
        assert!(r.min_value[net].is_some() && r.min_value[1 - net].is_none(), "只記網路那方");
        if r.resign_off {
            // 跟沒開認輸時同一盤下得一模一樣
            let b = base.iter().find(|b| b.game == r.game).unwrap();
            assert_eq!((r.plies, r.winner, r.reason), (b.plies, b.winner, b.reason));
            assert!(r.min_value[net].unwrap() < 0.5);
        } else {
            assert_eq!(r.reason, "resign");
            assert_eq!(r.plies, if net_white { 0 } else { 1 }, "網路第一次走就認輸");
            let winner = if net_white { cozy_chess::Color::Black } else { cozy_chess::Color::White };
            assert_eq!(r.winner, Some(winner));
        }
    }
    // 認輸那一步的樣本：結果 -1，離結束 0 個半回合
    let records = pool.take_records();
    let resigned = results.iter().filter(|r| !r.resign_off).count();
    assert_eq!(records.iter().filter(|r| r.z == -1.0).count(), resigned);
}

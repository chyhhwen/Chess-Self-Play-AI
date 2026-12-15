//! Gumbel AlphaZero 的搜尋（Danihelka 等人 2022，"Policy improvement by planning with Gumbel"）。
//! 寫法照 DeepMind 的 mctx（gumbel_muzero_policy），兩人零和、沒有中間獎勵。
//!
//! 一次搜尋 = 根節點評估一次 + `simulations` 次模擬。網路評估交給呼叫的人：
//! `leaf()` 給出下一個要評估的局面，`respond()` 把網路輸出（4672 個 logit、一個價值）交回來。
//! 這樣很多盤棋的葉節點可以湊成一批丟給 GPU（pool.rs）。
//!
//! 價值一律從「輪到走的那方」來看，範圍 -1..1：+1 是輪到走的人贏。
//! 每往上傳一步價值乘上 `discount`（預設 0.99）：一步殺是 0.99，三步後才贏是 0.99³，
//! 所以越快贏分數越高、輸的話越晚輸越好。訓練的價值目標用同一個折扣（pool.rs）。
//!
//! - 根節點：先依 Gumbel 雜訊 + logit 挑出 `considered` 個候選步，再用「連續減半」分配模擬次數，
//!   每輪留下 g + logit + σ(q) 比較高的一半。最後剩下的那步就是要走的棋。
//! - 其他節點：選 π'(a) − N(a)/(1+ΣN) 最大的步，π' = softmax(logit + σ(補完的 q))。
//! - 沒走過的步的 q 用「混合價值」補上：網路價值和已走過子節點 q 的加權平均。
//! - σ(q) = (50 + 最多的訪問次數) × 0.1 × q，q 先用同一個節點的最小、最大值拉到 0..1。
//! - 訓練用的策略目標：softmax(logit + σ(補完的 q))，只在合法步上。
//! - `mate_check`（預設開）：搜尋前先看有沒有走了馬上將死對方的步。有的話不問網路、不模擬，
//!   直接走第一個，策略目標平均分給這些殺棋。網路常把殺棋排在後段，搜尋只看前幾名會看不到。

use cozy_chess::Move;

use crate::moveindex::{move_to_index, POLICY_SIZE};
use crate::rng::Rng;
use crate::rules::Game;

#[derive(Clone, Debug)]
pub struct SearchConfig {
    /// 根節點評估之後的模擬次數
    pub simulations: usize,
    /// 根節點最多考慮幾個候選步（論文的 m）
    pub considered: usize,
    /// Gumbel 雜訊的大小：自我對弈 1.0（會探索），評估 0（固定下最好的）
    pub gumbel_scale: f32,
    /// σ 的 c_scale（mctx 的 value_scale）
    pub value_scale: f32,
    /// σ 的 c_visit（mctx 的 maxvisit_init）
    pub maxvisit_init: f32,
    /// 每一步的價值折扣，1.0 = 不折扣
    pub discount: f32,
    /// 先查一步殺：有的話直接走，不搜尋
    pub mate_check: bool,
}

impl Default for SearchConfig {
    fn default() -> Self {
        SearchConfig { simulations: 32, considered: 16, gumbel_scale: 1.0, value_scale: 0.1, maxvisit_init: 50.0, discount: 0.99, mate_check: true }
    }
}

const NONE: u32 = u32::MAX;

struct Node {
    game: Game,
    /// 棋局在這裡結束的話，從輪到走的那方看的結果
    terminal: Option<f32>,
    expanded: bool,
    moves: Vec<Move>,
    indices: Vec<u16>,
    logits: Vec<f32>,
    children: Vec<u32>,
    /// 網路給這個局面的價值
    raw_value: f32,
    visits: u32,
    /// 從這個節點輪到走的那方看，累加的價值
    value_sum: f32,
}

impl Node {
    fn new(game: Game) -> Self {
        let terminal = terminal_value(&game);
        Node {
            game,
            terminal,
            expanded: false,
            moves: Vec::new(),
            indices: Vec::new(),
            logits: Vec::new(),
            children: Vec::new(),
            raw_value: 0.0,
            visits: 0,
            value_sum: 0.0,
        }
    }
}

/// 走了馬上將死對方的步（UCI）
pub fn mates_in_one(game: &Game) -> Vec<String> {
    let b = game.board();
    game.legal_moves().into_iter().filter(|&m| gives_mate(game, m)).map(|m| crate::rules::to_uci(b, m)).collect()
}

/// 走了 mv 之後對方被將死
pub fn gives_mate(game: &Game, mv: Move) -> bool {
    let mut b = game.board().clone();
    b.play_unchecked(mv);
    !b.checkers().is_empty() && !b.generate_moves(|_| true)
}

/// 棋局結束的話，從輪到走的那方看的結果：被將死 -1、和棋 0
pub fn terminal_value(game: &Game) -> Option<f32> {
    game.outcome().map(|o| match o.winner {
        None => 0.0,
        Some(c) if c == game.turn() => 1.0,
        Some(_) => -1.0,
    })
}

/// 搜尋做完的結果，陣列都跟 moves 對齊（合法步，cozy-chess 格式）
#[derive(Clone, Debug)]
pub struct SearchResult {
    pub moves: Vec<Move>,
    pub indices: Vec<u16>,
    /// 訓練用的改良策略，加總 1
    pub policy: Vec<f32>,
    pub visits: Vec<u32>,
    /// 每步的 q（走過才有），從輪到走的那方看
    pub q: Vec<Option<f32>>,
    /// 要走的那步（moves 的位置）
    pub best: usize,
    /// 網路給根節點的價值
    pub raw_value: f32,
    /// 搜尋後根節點的平均價值
    pub value: f32,
}

pub struct Search {
    cfg: SearchConfig,
    nodes: Vec<Node>,
    gumbel: Vec<f32>,
    /// 第 k 次模擬時，根節點要選「已經被訪問幾次」的候選步
    table: Vec<u32>,
    sims: usize,
    /// 等網路評估的路徑（最後一個是葉節點）；空的 = 沒有在等
    pending: Vec<u32>,
    rng: Rng,
    /// mate_check 找到的殺棋（根節點 moves 的位置）；空的 = 沒有，照常搜尋
    mates: Vec<usize>,
}

impl Search {
    /// game 不能是已經結束的棋局
    pub fn new(game: Game, cfg: SearchConfig, seed: u64) -> Self {
        assert!(!game.is_over(), "棋局已經結束，不能搜尋");
        let mut s = Search {
            nodes: vec![Node::new(game)],
            gumbel: Vec::new(),
            table: Vec::new(),
            sims: 0,
            pending: vec![0],
            rng: Rng::new(seed),
            mates: Vec::new(),
            cfg,
        };
        if s.cfg.mate_check {
            let root = &mut s.nodes[0];
            let moves = root.game.legal_moves();
            let mates: Vec<usize> = (0..moves.len()).filter(|&i| gives_mate(&root.game, moves[i])).collect();
            if !mates.is_empty() {
                let board = root.game.board();
                root.indices = moves.iter().map(|&m| move_to_index(board, m) as u16).collect();
                root.logits = vec![0.0; moves.len()];
                root.children = vec![NONE; moves.len()];
                root.moves = moves;
                root.expanded = true;
                s.mates = mates;
                s.pending.clear();
                s.sims = s.cfg.simulations;
            }
        }
        s
    }

    pub fn simulations_done(&self) -> usize {
        self.sims
    }

    /// 下一個要網路評估的局面；None = 搜尋做完了。
    /// 中途走到棋局結束的節點不需要網路，直接用結果回傳、算一次模擬。
    pub fn leaf(&mut self) -> Option<&Game> {
        if self.pending.is_empty() {
            while self.sims < self.cfg.simulations {
                let path = self.select();
                let leaf = *path.last().unwrap() as usize;
                if let Some(v) = self.nodes[leaf].terminal {
                    self.backup(&path, v);
                    self.sims += 1;
                } else {
                    self.pending = path;
                    break;
                }
            }
        }
        self.pending.last().map(|&i| &self.nodes[i as usize].game)
    }

    /// 交回 leaf() 那個局面的網路輸出：logits 長度 4672（照走法編號），value 從輪到走的那方看
    pub fn respond(&mut self, logits: &[f32], value: f32) {
        assert_eq!(logits.len(), POLICY_SIZE);
        let path = std::mem::take(&mut self.pending);
        let leaf = *path.last().expect("沒有在等評估的局面") as usize;
        let node = &mut self.nodes[leaf];
        let moves = node.game.legal_moves();
        let board = node.game.board();
        node.indices = moves.iter().map(|&m| move_to_index(board, m) as u16).collect();
        node.logits = node.indices.iter().map(|&i| logits[i as usize]).collect();
        node.children = vec![NONE; moves.len()];
        node.moves = moves;
        node.raw_value = value;
        node.expanded = true;
        if leaf == 0 {
            node.visits = 1;
            node.value_sum = value;
            let n = node.moves.len();
            let scale = self.cfg.gumbel_scale;
            self.gumbel = (0..n).map(|_| scale * gumbel(&mut self.rng)).collect();
            let m = self.cfg.considered.min(n);
            self.table = considered_visits(m, self.cfg.simulations);
        } else {
            self.backup(&path, value);
            self.sims += 1;
        }
    }

    fn select(&mut self) -> Vec<u32> {
        let mut path = vec![0u32];
        let mut node = 0usize;
        loop {
            let a = if node == 0 { self.root_action() } else { self.interior_action(node) };
            let mut child = self.nodes[node].children[a];
            if child == NONE {
                let mut g = self.nodes[node].game.clone();
                g.play(self.nodes[node].moves[a]).expect("合法步");
                child = self.nodes.len() as u32;
                self.nodes.push(Node::new(g));
                self.nodes[node].children[a] = child;
            }
            path.push(child);
            let c = &self.nodes[child as usize];
            if c.terminal.is_some() || !c.expanded {
                return path;
            }
            node = child as usize;
        }
    }

    fn backup(&mut self, path: &[u32], mut v: f32) {
        for &i in path.iter().rev() {
            let n = &mut self.nodes[i as usize];
            n.visits += 1;
            n.value_sum += v;
            v = -self.cfg.discount * v;
        }
    }

    /// (子節點訪問次數, 子節點 q)，q 從這個節點輪到走的那方看，沒走過是 None
    fn children_stats(&self, node: usize) -> (Vec<u32>, Vec<Option<f32>>) {
        let n = &self.nodes[node];
        n.children
            .iter()
            .map(|&c| {
                if c == NONE || self.nodes[c as usize].visits == 0 {
                    (0, None)
                } else {
                    let cn = &self.nodes[c as usize];
                    (cn.visits, Some(-self.cfg.discount * cn.value_sum / cn.visits as f32))
                }
            })
            .unzip()
    }

    /// σ(補完的 q)，跟 mctx 的 qtransform_completed_by_mix_value 一樣
    fn completed_q(&self, node: usize) -> (Vec<f32>, Vec<u32>) {
        let n = &self.nodes[node];
        let (visits, q) = self.children_stats(node);
        let priors = softmax(&n.logits);
        let sum_n: u32 = visits.iter().sum();
        let mixed = if sum_n > 0 {
            let mut sum_p = 0.0;
            let mut wq = 0.0;
            for (p, q) in priors.iter().zip(&q) {
                if let Some(q) = q {
                    let p = p.max(f32::MIN_POSITIVE);
                    sum_p += p;
                    wq += p * q;
                }
            }
            (n.raw_value + sum_n as f32 * wq / sum_p) / (sum_n as f32 + 1.0)
        } else {
            n.raw_value
        };
        let mut c: Vec<f32> = q.iter().map(|q| q.unwrap_or(mixed)).collect();
        let lo = c.iter().cloned().fold(f32::INFINITY, f32::min);
        let hi = c.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
        let max_visits = visits.iter().copied().max().unwrap_or(0);
        let scale = (self.cfg.maxvisit_init + max_visits as f32) * self.cfg.value_scale;
        let range = (hi - lo).max(1e-8);
        for x in &mut c {
            *x = (*x - lo) / range * scale;
        }
        (c, visits)
    }

    fn score_considered(&self, considered_visit: u32, cq: &[f32], visits: &[u32]) -> usize {
        let logits = &self.nodes[0].logits;
        let max_logit = logits.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
        argmax((0..logits.len()).map(|i| {
            if visits[i] != considered_visit {
                f32::NEG_INFINITY
            } else {
                (self.gumbel[i] + logits[i] - max_logit + cq[i]).max(-1e9)
            }
        }))
    }

    fn root_action(&self) -> usize {
        let (cq, visits) = self.completed_q(0);
        let considered_visit = self.table[self.sims.min(self.table.len() - 1)];
        self.score_considered(considered_visit, &cq, &visits)
    }

    fn interior_action(&self, node: usize) -> usize {
        let (cq, visits) = self.completed_q(node);
        let n = &self.nodes[node];
        let z: Vec<f32> = n.logits.iter().zip(&cq).map(|(l, q)| l + q).collect();
        let probs = softmax(&z);
        let total = 1.0 + visits.iter().sum::<u32>() as f32;
        argmax(probs.iter().zip(&visits).map(|(p, &v)| p - v as f32 / total))
    }

    /// 搜尋做完之後（leaf() 回傳 None）的結果
    pub fn result(&self) -> SearchResult {
        let root = &self.nodes[0];
        assert!(root.expanded, "根節點還沒評估");
        if !self.mates.is_empty() {
            let n = root.moves.len();
            let k = self.mates.len() as f32;
            let mut policy = vec![0.0; n];
            let mut q = vec![None; n];
            for &i in &self.mates {
                policy[i] = 1.0 / k;
                q[i] = Some(self.cfg.discount);
            }
            return SearchResult {
                moves: root.moves.clone(),
                indices: root.indices.clone(),
                policy,
                visits: vec![0; n],
                q,
                best: self.mates[0],
                raw_value: self.cfg.discount,
                value: self.cfg.discount,
            };
        }
        let (cq, visits) = self.completed_q(0);
        let (_, q) = self.children_stats(0);
        let considered_visit = visits.iter().copied().max().unwrap_or(0);
        let best = self.score_considered(considered_visit, &cq, &visits);
        let z: Vec<f32> = root.logits.iter().zip(&cq).map(|(l, q)| l + q).collect();
        SearchResult {
            moves: root.moves.clone(),
            indices: root.indices.clone(),
            policy: softmax(&z),
            visits,
            q,
            best,
            raw_value: root.raw_value,
            value: root.value_sum / root.visits as f32,
        }
    }
}

/// 標準 Gumbel(0, 1) 亂數
fn gumbel(rng: &mut Rng) -> f32 {
    let u = ((rng.next_u64() >> 11) as f64 + 0.5) / (1u64 << 53) as f64;
    (-(-u.ln()).ln()) as f32
}

pub fn softmax(x: &[f32]) -> Vec<f32> {
    let m = x.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
    let e: Vec<f32> = x.iter().map(|v| (v - m).exp()).collect();
    let s: f32 = e.iter().sum();
    e.into_iter().map(|v| v / s).collect()
}

/// 第一個最大值的位置
fn argmax(it: impl Iterator<Item = f32>) -> usize {
    let mut best = (0, f32::NEG_INFINITY);
    for (i, v) in it.enumerate() {
        if v > best.1 {
            best = (i, v);
        }
    }
    best.0
}

/// 連續減半：第 k 次模擬時，根節點要選訪問次數等於多少的候選步。
/// 照 mctx 的 get_sequence_of_considered_visits：每輪平均分給還留著的候選步，然後候選步減半（最少留 2 個）。
pub fn considered_visits(m: usize, n: usize) -> Vec<u32> {
    if m <= 1 {
        return (0..n as u32).collect();
    }
    let log2max = (m as f64).log2().ceil() as usize;
    let mut seq = Vec::with_capacity(n);
    let mut visits = vec![0u32; m];
    let mut considered = m;
    while seq.len() < n {
        let extra = (n / (log2max * considered)).max(1);
        for _ in 0..extra {
            seq.extend_from_slice(&visits[..considered]);
            for v in &mut visits[..considered] {
                *v += 1;
            }
        }
        considered = (considered / 2).max(2);
    }
    seq.truncate(n);
    seq
}

//! 同時下很多盤棋，把每盤搜尋要評估的局面湊成一批交給網路（Python 那邊跑 PyTorch）。
//!
//! 用法（Python 包一層，見 python.rs）：
//!   loop { request() 拿到一批局面 → 網路算 → respond() 交回 }，直到 done()。
//!
//! 每盤棋的兩邊各是一個 Player：網路（帶編號，評估「新版對舊版」時兩個網路分開算）、亂走、只算子力。
//! 自我對弈兩邊都是 net:0，而且記錄訓練資料；評估時不記錄、Gumbel 雜訊關掉，
//! 開頭先亂走幾步讓每盤不一樣，同一個開頭兩邊顏色各下一次。

use cozy_chess::{Color, Move};

use crate::baseline::{material_move, random_move};
use crate::encode::{encode_into, ENCODED_SIZE};
use crate::mcts::{Search, SearchConfig, SearchResult};
use crate::rng::Rng;
use crate::rules::{to_uci, Game, Reason};

/// 一個局面最多 218 種合法走法；訓練資料的策略目標補齊到這個長度
pub const MAX_LEGAL: usize = 218;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Player {
    /// 網路，數字是第幾個網路（request() 會一起回傳）
    Net(u8),
    Random,
    /// 只算子力，數字是往下看幾個半回合
    Material(u8),
}

impl Player {
    /// "net:0"、"random"、"material:1"
    pub fn parse(s: &str) -> Result<Player, String> {
        let (name, arg) = s.split_once(':').unwrap_or((s, ""));
        let num = |default: u8| -> Result<u8, String> {
            if arg.is_empty() { Ok(default) } else { arg.parse().map_err(|_| format!("看不懂的棋手：{s}")) }
        };
        match name {
            "net" => Ok(Player::Net(num(0)?)),
            "random" => Ok(Player::Random),
            "material" => Ok(Player::Material(num(1)?)),
            _ => Err(format!("看不懂的棋手：{s}（net:0、random、material:1）")),
        }
    }

    pub fn name(self) -> String {
        match self {
            Player::Net(i) => format!("net:{i}"),
            Player::Random => "random".into(),
            Player::Material(d) => format!("material:{d}"),
        }
    }
}

#[derive(Clone, Debug)]
pub struct PoolConfig {
    /// 同時下幾盤
    pub slots: usize,
    /// 總共下幾盤，0 = 一直下
    pub games: usize,
    pub search: SearchConfig,
    pub max_plies: usize,
    /// 開頭先亂走幾個半回合
    pub random_plies: usize,
    /// 要不要記錄訓練資料
    pub record: bool,
    /// [A, B]：A 下白、B 下黑
    pub players: [Player; 2],
    /// true：第 2k、2k+1 盤用同一個開頭，第 2k+1 盤 A、B 換顏色
    pub swap_colors: bool,
    /// 起始局面（FEN），依序輪流用；空的 = 標準開局
    pub starts: Vec<String>,
    pub seed: u64,
}

/// 一個訓練樣本
#[derive(Clone, Debug)]
pub struct Record {
    /// 盤面編碼，0/1；第 18 張（半回合計數 ÷ 100）存成 0..100 的整數
    pub planes: Vec<u8>,
    pub nlegal: usize,
    /// 合法走法的編號、改良策略，長度 MAX_LEGAL，nlegal 之後補 0
    pub idx: Vec<u16>,
    pub prob: Vec<f32>,
    /// 這盤的結果，從輪到走的那方看：贏 1、和 0、輸 -1，
    /// 再乘上 discount^(離結束還有幾個半回合)
    pub z: f32,
}

#[derive(Clone, Debug)]
pub struct GameResult {
    /// 第幾盤（從 0 算）
    pub game: usize,
    pub white: Player,
    pub black: Player,
    pub winner: Option<Color>,
    pub reason: Reason,
    pub plies: usize,
    /// 用了 starts 的第幾個
    pub start: usize,
}

/// 網路最近一次搜尋的摘要，給觀戰畫面
#[derive(Clone, Debug)]
pub struct MoveInfo {
    pub mover: Color,
    pub ply: usize,
    /// (UCI, 改良策略的機率, 訪問次數, q)，照機率排，最多 5 個
    pub candidates: Vec<(String, f32, u32, Option<f32>)>,
    /// 搜尋後的價值、網路原始價值，從 mover 看
    pub value: f32,
    pub raw_value: f32,
    pub played: String,
}

pub struct Slot {
    pub game_no: usize,
    pub start: usize,
    pub game: Game,
    pub white: Player,
    pub black: Player,
    pub last: Option<String>,
    pub info: Option<MoveInfo>,
    rng: Rng,
    opening_rng: Rng,
    search: Option<Search>,
    /// (樣本, 輪到誰走, 第幾個半回合)
    samples: Vec<(Record, Color, usize)>,
}

enum Step {
    /// 等第幾個網路評估
    Eval(u8),
    Over,
}

impl Slot {
    fn mover(&self) -> Player {
        if self.game.turn() == Color::White { self.white } else { self.black }
    }

    fn play(&mut self, mv: Move) {
        self.last = Some(to_uci(self.game.board(), mv));
        self.game.play(mv).expect("合法步");
    }

    /// 一直走到要網路評估、或棋局結束為止
    fn advance(&mut self, cfg: &PoolConfig) -> Step {
        loop {
            if self.game.is_over() {
                return Step::Over;
            }
            if self.game.ply() < cfg.random_plies {
                let mv = random_move(&self.game, &mut self.opening_rng);
                self.play(mv);
                continue;
            }
            match self.mover() {
                Player::Random => {
                    let mv = random_move(&self.game, &mut self.rng);
                    self.play(mv);
                }
                Player::Material(d) => {
                    let mv = material_move(&self.game, d as u32, &mut self.rng);
                    self.play(mv);
                }
                Player::Net(m) => {
                    if self.search.is_none() {
                        let seed = self.rng.next_u64();
                        self.search = Some(Search::new(self.game.clone(), cfg.search.clone(), seed));
                    }
                    let s = self.search.as_mut().unwrap();
                    if s.leaf().is_some() {
                        return Step::Eval(m);
                    }
                    let r = s.result();
                    self.search = None;
                    if cfg.record {
                        self.samples.push((make_record(&self.game, &r), self.game.turn(), self.game.ply()));
                    }
                    self.info = Some(move_info(&self.game, &r));
                    self.play(r.moves[r.best]);
                }
            }
        }
    }
}

fn make_record(game: &Game, r: &SearchResult) -> Record {
    let mut planes = vec![0f32; ENCODED_SIZE];
    encode_into(game, &mut planes);
    let planes = planes
        .iter()
        .enumerate()
        .map(|(i, &v)| if i / 64 == 18 { (v * 100.0).round() as u8 } else { v as u8 })
        .collect();
    let n = r.moves.len();
    let mut idx = vec![0u16; MAX_LEGAL];
    let mut prob = vec![0f32; MAX_LEGAL];
    idx[..n].copy_from_slice(&r.indices);
    prob[..n].copy_from_slice(&r.policy);
    Record { planes, nlegal: n, idx, prob, z: 0.0 }
}

fn move_info(game: &Game, r: &SearchResult) -> MoveInfo {
    let mut order: Vec<usize> = (0..r.moves.len()).collect();
    order.sort_by(|&a, &b| r.policy[b].total_cmp(&r.policy[a]));
    let board = game.board();
    MoveInfo {
        mover: game.turn(),
        ply: game.ply(),
        candidates: order
            .iter()
            .take(5)
            .map(|&i| (to_uci(board, r.moves[i]), r.policy[i], r.visits[i], r.q[i]))
            .collect(),
        value: r.value,
        raw_value: r.raw_value,
        played: to_uci(board, r.moves[r.best]),
    }
}

/// splitmix64：從種子和編號算出另一個種子
fn mix(seed: u64, k: u64) -> u64 {
    let mut z = seed ^ k.wrapping_mul(0x9e3779b97f4a7c15);
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
    z ^ (z >> 31)
}

pub struct Pool {
    pub cfg: PoolConfig,
    pub slots: Vec<Option<Slot>>,
    /// 每個位置上一盤的結果（觀戰畫面用）
    pub prev: Vec<Option<GameResult>>,
    next_game: usize,
    waiting: Vec<usize>,
    records: Vec<Record>,
    results: Vec<GameResult>,
    /// 累計：網路評估了幾個局面、走了幾步
    pub evals: u64,
    pub moves: u64,
}

impl Pool {
    pub fn new(cfg: PoolConfig) -> Result<Pool, String> {
        for fen in &cfg.starts {
            let g = Game::from_fen(fen, cfg.max_plies)?;
            if g.is_over() {
                return Err(format!("起始局面已經結束：{fen}"));
            }
        }
        let mut pool = Pool {
            slots: Vec::new(),
            prev: vec![None; cfg.slots],
            next_game: 0,
            waiting: Vec::new(),
            records: Vec::new(),
            results: Vec::new(),
            evals: 0,
            moves: 0,
            cfg,
        };
        pool.slots = (0..pool.cfg.slots).map(|_| pool.new_slot()).collect();
        Ok(pool)
    }

    fn new_slot(&mut self) -> Option<Slot> {
        let k = self.next_game;
        if self.cfg.games > 0 && k >= self.cfg.games {
            return None;
        }
        self.next_game += 1;
        let pair = if self.cfg.swap_colors { k / 2 } else { k };
        let swapped = self.cfg.swap_colors && k % 2 == 1;
        let [a, b] = self.cfg.players;
        let (white, black) = if swapped { (b, a) } else { (a, b) };
        let (game, start) = if self.cfg.starts.is_empty() {
            (Game::from_fen(crate::rules::START_FEN, self.cfg.max_plies).unwrap(), 0)
        } else {
            let s = pair % self.cfg.starts.len();
            (Game::from_fen(&self.cfg.starts[s], self.cfg.max_plies).unwrap(), s)
        };
        Some(Slot {
            game_no: k,
            start,
            game,
            white,
            black,
            last: None,
            info: None,
            rng: Rng::new(mix(self.cfg.seed, 2 * k as u64 + 1)),
            opening_rng: Rng::new(mix(self.cfg.seed, 2 * pair as u64)),
            search: None,
            samples: Vec::new(),
        })
    }

    fn finish(&mut self, i: usize) {
        let slot = self.slots[i].take().unwrap();
        let o = slot.game.outcome().unwrap();
        self.moves += slot.game.ply() as u64;
        let end = slot.game.ply();
        let discount = self.cfg.search.discount;
        for (mut rec, color, ply) in slot.samples {
            let sign = match o.winner {
                None => 0.0,
                Some(c) if c == color => 1.0,
                Some(_) => -1.0,
            };
            rec.z = sign * discount.powi((end - ply) as i32);
            self.records.push(rec);
        }
        let res = GameResult {
            game: slot.game_no,
            white: slot.white,
            black: slot.black,
            winner: o.winner,
            reason: o.reason,
            plies: slot.game.ply(),
            start: slot.start,
        };
        self.prev[i] = Some(res.clone());
        self.results.push(res);
        self.slots[i] = self.new_slot();
    }

    /// 推進每一盤，直到每盤都在等網路評估（或下完）。
    /// 回傳要評估的局面（每個 ENCODED_SIZE 個 f32 接在一起）和各自要用第幾個網路。
    pub fn request(&mut self, planes: &mut Vec<f32>, models: &mut Vec<u8>) {
        planes.clear();
        models.clear();
        self.waiting.clear();
        for i in 0..self.slots.len() {
            loop {
                let Some(slot) = self.slots[i].as_mut() else { break };
                match slot.advance(&self.cfg) {
                    Step::Over => self.finish(i),
                    Step::Eval(m) => {
                        let leaf = slot.search.as_mut().unwrap().leaf().unwrap();
                        let start = planes.len();
                        planes.resize(start + ENCODED_SIZE, 0.0);
                        encode_into(leaf, &mut planes[start..]);
                        models.push(m);
                        self.waiting.push(i);
                        break;
                    }
                }
            }
        }
        self.evals += self.waiting.len() as u64;
    }

    /// 交回上一次 request() 那批局面的網路輸出：logits 每個局面 4672 個，values 每個局面一個
    pub fn respond(&mut self, logits: &[f32], values: &[f32]) -> Result<(), String> {
        let n = self.waiting.len();
        let p = crate::moveindex::POLICY_SIZE;
        if values.len() != n || logits.len() != n * p {
            return Err(format!("要 {n} 個局面的輸出，收到 logits {} 個、values {} 個", logits.len(), values.len()));
        }
        for (j, &i) in self.waiting.iter().enumerate() {
            let s = self.slots[i].as_mut().unwrap().search.as_mut().unwrap();
            s.respond(&logits[j * p..(j + 1) * p], values[j]);
        }
        self.waiting.clear();
        Ok(())
    }

    pub fn done(&self) -> bool {
        self.slots.iter().all(|s| s.is_none())
    }

    pub fn take_records(&mut self) -> Vec<Record> {
        std::mem::take(&mut self.records)
    }

    pub fn take_results(&mut self) -> Vec<GameResult> {
        std::mem::take(&mut self.results)
    }
}

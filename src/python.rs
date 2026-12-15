//! Python 綁定（import chesszero）。走法一律用標準 UCI 字串，顏色用 'w'、'b'。

use numpy::{PyArray1, PyArrayMethods, PyReadonlyArray2, PyReadonlyArray1};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use pyo3::types::PyDict;

use crate::encode::{encode_into, ENCODED_SIZE, PLANES};
use crate::mcts::SearchConfig;
use crate::moveindex::{index_to_move, move_to_index, POLICY_SIZE};
use crate::pool::{GameResult, Player, Pool, PoolConfig, MAX_LEGAL};
use crate::rules::{color_char, from_uci, to_uci, Game, MAX_PLIES, START_FEN};

#[pyclass(name = "Game", module = "chesszero")]
#[derive(Clone)]
struct PyGame(Game);

#[pymethods]
impl PyGame {
    #[new]
    #[pyo3(signature = (fen = None, max_plies = MAX_PLIES))]
    fn new(fen: Option<&str>, max_plies: usize) -> PyResult<Self> {
        Game::from_fen(fen.unwrap_or(START_FEN), max_plies).map(PyGame).map_err(PyValueError::new_err)
    }

    /// FEN（寫法跟 chess.js 一樣）
    #[getter]
    fn fen(&self) -> String {
        self.0.fen()
    }
    /// 輪到誰：'w' 或 'b'
    #[getter]
    fn turn(&self) -> char {
        color_char(self.0.turn())
    }
    /// 從這盤的起始局面算起走了幾個半回合
    #[getter]
    fn ply(&self) -> usize {
        self.0.ply()
    }
    #[getter]
    fn is_over(&self) -> bool {
        self.0.is_over()
    }
    #[getter]
    fn in_check(&self) -> bool {
        self.0.in_check()
    }
    /// 目前局面出現過幾次（含現在）
    #[getter]
    fn repetitions(&self) -> usize {
        self.0.repetitions()
    }

    /// 結束了的話回傳 (勝方 'w'／'b'／None, 原因)，還沒結束回傳 None
    fn outcome(&self) -> Option<(Option<char>, &'static str)> {
        self.0.outcome().map(|o| (o.winner.map(color_char), o.reason.as_str()))
    }

    /// 合法走法（UCI）
    fn legal_moves(&self) -> Vec<String> {
        let b = self.0.board();
        self.0.legal_moves().into_iter().map(|m| to_uci(b, m)).collect()
    }

    /// 走一步；不合法或已經結束會丟 ValueError
    fn push(&mut self, uci: &str) -> PyResult<()> {
        self.0.play_uci(uci).map_err(PyValueError::new_err)
    }

    /// 盤面編碼：float32，形狀 (20, 8, 8)，從輪到走的那方來看
    fn encode<'py>(&self, py: Python<'py>) -> PyResult<Bound<'py, PyAny>> {
        let mut v = vec![0.0f32; ENCODED_SIZE];
        encode_into(&self.0, &mut v);
        Ok(PyArray1::from_vec(py, v).reshape([PLANES, 8, 8])?.into_any())
    }

    /// 合法走法的編號（0..4672），順序跟 legal_moves() 一樣
    fn legal_indices(&self) -> Vec<usize> {
        let b = self.0.board();
        self.0.legal_moves().into_iter().map(|m| move_to_index(b, m)).collect()
    }

    /// UCI → 編號；不合法丟 ValueError
    fn move_index(&self, uci: &str) -> PyResult<usize> {
        let b = self.0.board();
        from_uci(b, uci).map(|m| move_to_index(b, m)).ok_or_else(|| PyValueError::new_err(format!("不合法的走法：{uci}")))
    }

    /// 編號 → UCI；不是合法走法回傳 None
    fn index_move(&self, index: usize) -> Option<String> {
        let b = self.0.board();
        index_to_move(b, index).map(|m| to_uci(b, m))
    }

    /// 走了馬上將死對方的步（UCI）
    fn mates_in_one(&self) -> Vec<String> {
        let b = self.0.board();
        self.0
            .legal_moves()
            .into_iter()
            .filter(|&m| {
                let mut g = self.0.clone();
                g.play(m).is_ok() && g.outcome().is_some_and(|o| o.winner.is_some())
            })
            .map(|m| to_uci(b, m))
            .collect()
    }

    fn copy(&self) -> Self {
        self.clone()
    }

    fn __repr__(&self) -> String {
        format!("Game('{}', ply={})", self.0.fen(), self.0.ply())
    }
}

/// 同時下很多盤棋，把要評估的局面湊成一批（見 src/pool.rs）
#[pyclass(name = "Pool", module = "chesszero")]
struct PyPool(Pool);

fn result_dict<'py>(py: Python<'py>, r: &GameResult) -> PyResult<Bound<'py, PyDict>> {
    let d = PyDict::new(py);
    d.set_item("game", r.game)?;
    d.set_item("white", r.white.name())?;
    d.set_item("black", r.black.name())?;
    d.set_item("winner", r.winner.map(color_char))?;
    d.set_item("reason", r.reason)?;
    d.set_item("plies", r.plies)?;
    d.set_item("start", r.start)?;
    d.set_item("resign_off", r.resign_off)?;
    d.set_item("min_value", (r.min_value[0], r.min_value[1]))?;
    Ok(d)
}

#[pymethods]
impl PyPool {
    /// players：(A, B)，A 下白、B 下黑；"net:0"、"net:1"、"random"、"material:1"
    /// swap_colors：同一個開頭下兩盤，第二盤 A、B 換顏色
    /// discount：每一步的價值折扣（搜尋和訓練目標 z 都用），1.0 = 不折扣
    /// mate_check：先查一步殺，有就直接走
    /// resign：認輸門檻，網路搜尋後的價值低於這個就認輸；None = 不認輸（評估一律不認輸）
    /// resign_check：不准認輸、下完量誤判率的棋局比例
    #[new]
    #[pyo3(signature = (slots = 64, games = 0, sims = 32, considered = 16, gumbel_scale = 1.0,
                        max_plies = MAX_PLIES, random_plies = 0, record = true,
                        players = ("net:0".to_string(), "net:0".to_string()), swap_colors = false,
                        starts = Vec::new(), seed = 0, discount = 0.99, mate_check = true,
                        resign = None, resign_check = 0.1))]
    #[allow(clippy::too_many_arguments)]
    fn new(
        slots: usize,
        games: usize,
        sims: usize,
        considered: usize,
        gumbel_scale: f32,
        max_plies: usize,
        random_plies: usize,
        record: bool,
        players: (String, String),
        swap_colors: bool,
        starts: Vec<String>,
        seed: u64,
        discount: f32,
        mate_check: bool,
        resign: Option<f32>,
        resign_check: f32,
    ) -> PyResult<Self> {
        let p = |s: &str| Player::parse(s).map_err(PyValueError::new_err);
        let cfg = PoolConfig {
            slots,
            games,
            search: SearchConfig { simulations: sims, considered, gumbel_scale, discount, mate_check, ..SearchConfig::default() },
            max_plies,
            random_plies,
            record,
            players: [p(&players.0)?, p(&players.1)?],
            swap_colors,
            starts,
            seed,
            resign,
            resign_check,
        };
        Pool::new(cfg).map(PyPool).map_err(PyValueError::new_err)
    }

    /// 推進每一盤直到都在等網路。回傳 (局面 float32 (B, 20, 8, 8), 網路編號 uint8 (B,))；B 可能是 0
    fn request<'py>(&mut self, py: Python<'py>) -> PyResult<(Bound<'py, PyAny>, Bound<'py, PyAny>)> {
        let mut planes = Vec::new();
        let mut models = Vec::new();
        let pool = &mut self.0;
        py.detach(|| pool.request(&mut planes, &mut models));
        let b = models.len();
        let x = PyArray1::from_vec(py, planes).reshape([b, PLANES, 8, 8])?.into_any();
        Ok((x, PyArray1::from_vec(py, models).into_any()))
    }

    /// 交回網路輸出：logits float32 (B, 4672)、values float32 (B,)，從輪到走的那方看
    fn respond(&mut self, py: Python<'_>, logits: PyReadonlyArray2<f32>, values: PyReadonlyArray1<f32>) -> PyResult<()> {
        let l = logits.as_slice()?;
        let v = values.as_slice()?;
        let pool = &mut self.0;
        py.detach(|| pool.respond(l, v)).map_err(PyValueError::new_err)
    }

    /// 全部下完了（games > 0 時才會發生）
    #[getter]
    fn done(&self) -> bool {
        self.0.done()
    }
    /// 累計網路評估的局面數
    #[getter]
    fn evals(&self) -> u64 {
        self.0.evals
    }
    /// 累計下完的棋步（只算下完的棋局）
    #[getter]
    fn moves(&self) -> u64 {
        self.0.moves
    }

    /// 拿走累積的訓練樣本：dict，planes uint8 (N, 20, 8, 8)（第 18 張是 0..100）、
    /// nlegal uint8 (N,)、idx uint16 (N, 218)、prob float32 (N, 218)、z float32 (N,)
    fn take_records<'py>(&mut self, py: Python<'py>) -> PyResult<Bound<'py, PyDict>> {
        let recs = self.0.take_records();
        let n = recs.len();
        let mut planes = Vec::with_capacity(n * ENCODED_SIZE);
        let mut nlegal = Vec::with_capacity(n);
        let mut idx = Vec::with_capacity(n * MAX_LEGAL);
        let mut prob = Vec::with_capacity(n * MAX_LEGAL);
        let mut z = Vec::with_capacity(n);
        for r in recs {
            planes.extend_from_slice(&r.planes);
            nlegal.push(r.nlegal as u8);
            idx.extend_from_slice(&r.idx);
            prob.extend_from_slice(&r.prob);
            z.push(r.z);
        }
        let d = PyDict::new(py);
        d.set_item("planes", PyArray1::from_vec(py, planes).reshape([n, PLANES, 8, 8])?)?;
        d.set_item("nlegal", PyArray1::from_vec(py, nlegal))?;
        d.set_item("idx", PyArray1::from_vec(py, idx).reshape([n, MAX_LEGAL])?)?;
        d.set_item("prob", PyArray1::from_vec(py, prob).reshape([n, MAX_LEGAL])?)?;
        d.set_item("z", PyArray1::from_vec(py, z))?;
        Ok(d)
    }

    /// 拿走累積的對局結果：list of dict（game、white、black、winner、reason、plies、start、
    /// resign_off、min_value = (白, 黑) 網路搜尋價值的最低點）
    fn take_results<'py>(&mut self, py: Python<'py>) -> PyResult<Vec<Bound<'py, PyDict>>> {
        self.0.take_results().iter().map(|r| result_dict(py, r)).collect()
    }

    /// 第 i 個位置現在的棋局，給觀戰畫面；這個位置已經沒有棋局的話回傳 None
    fn snapshot<'py>(&self, py: Python<'py>, i: usize) -> PyResult<Option<Bound<'py, PyDict>>> {
        let Some(Some(s)) = self.0.slots.get(i) else { return Ok(None) };
        let d = PyDict::new(py);
        d.set_item("slot", i)?;
        d.set_item("game", s.game_no)?;
        d.set_item("fen", s.game.fen())?;
        d.set_item("last", s.last.clone())?;
        d.set_item("ply", s.game.ply())?;
        d.set_item("white", s.white.name())?;
        d.set_item("black", s.black.name())?;
        if let Some(info) = &s.info {
            let sign = if info.mover == cozy_chess::Color::White { 1.0 } else { -1.0 };
            let x = PyDict::new(py);
            x.set_item("ply", info.ply)?;
            x.set_item("mover", color_char(info.mover))?;
            x.set_item("played", &info.played)?;
            x.set_item("candidates", info.candidates.clone())?;
            // 評估條：從白方看
            x.set_item("value_white", sign * info.value)?;
            x.set_item("raw_white", sign * info.raw_value)?;
            d.set_item("search", x)?;
        }
        if let Some(r) = &self.0.prev[i] {
            d.set_item("prev", result_dict(py, r)?)?;
        }
        Ok(Some(d))
    }
}

#[pymodule]
fn chesszero(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<PyGame>()?;
    m.add_class::<PyPool>()?;
    m.add("MAX_LEGAL", MAX_LEGAL)?;
    m.add("POLICY_SIZE", POLICY_SIZE)?;
    m.add("PLANES", PLANES)?;
    m.add("MAX_PLIES", MAX_PLIES)?;
    m.add("START_FEN", START_FEN)?;
    Ok(())
}

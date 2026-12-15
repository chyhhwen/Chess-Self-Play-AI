//! Python 綁定（import chesszero）。走法一律用標準 UCI 字串，顏色用 'w'、'b'。

use numpy::{PyArray1, PyArrayMethods};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;

use crate::encode::{encode_into, ENCODED_SIZE, PLANES};
use crate::moveindex::{index_to_move, move_to_index, POLICY_SIZE};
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

    fn copy(&self) -> Self {
        self.clone()
    }

    fn __repr__(&self) -> String {
        format!("Game('{}', ply={})", self.0.fen(), self.0.ply())
    }
}

#[pymodule]
fn chesszero(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_class::<PyGame>()?;
    m.add("POLICY_SIZE", POLICY_SIZE)?;
    m.add("PLANES", PLANES)?;
    m.add("MAX_PLIES", MAX_PLIES)?;
    m.add("START_FEN", START_FEN)?;
    Ok(())
}

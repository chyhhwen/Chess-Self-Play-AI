//! 棋局：cozy-chess 的盤面 + 重複局面紀錄 + 訓練用的結束規則（規劃文件第 5 節）。
//!
//! 結束規則跟網站 js/game.js 對齊，判定順序也一樣：
//! 將死 → 逼和 → 子力不足（照 chess.js 的 isInsufficientMaterial）→ 三次重複 → 100 個半回合 → 步數上限。
//! 網站上三次重複、100 個半回合要由棋手要求，訓練時直接當和棋結束。
//!
//! 走法對外一律用標準 UCI（入堡是 e1g1）；cozy-chess 內部把入堡寫成「國王吃自己的城堡」（e1h1），
//! 進出這個模組時轉換。

use cozy_chess::{BitBoard, Board, Color, File, Move, Piece, Rank, Square};

/// 預設步數上限（半回合），超過判和、標記截斷
pub const MAX_PLIES: usize = 400;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Reason {
    Checkmate,
    Stalemate,
    Insufficient,
    Threefold,
    Fifty,
    /// 超過步數上限
    Truncated,
}

impl Reason {
    /// 跟網站 game.js 的 reason 同名（truncated 是訓練專用）
    pub fn as_str(self) -> &'static str {
        match self {
            Reason::Checkmate => "checkmate",
            Reason::Stalemate => "stalemate",
            Reason::Insufficient => "insufficient",
            Reason::Threefold => "threefold",
            Reason::Fifty => "fifty",
            Reason::Truncated => "truncated",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Outcome {
    /// None 是和棋
    pub winner: Option<Color>,
    pub reason: Reason,
}

pub const START_FEN: &str = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/// 吃過路兵的 Zobrist 值（每個直行一個）。只用在重複局面的 key，任意固定的亂數即可
const EP_KEYS: [u64; 8] = [
    0x9d39247e33776d41, 0x2af7398005aaa5c7, 0x44db015024623547, 0x9c15f73e62a76ae2,
    0x75834465489c0c89, 0x3290ac3a203001bf, 0x0fbbad1f61042279, 0xe83a908ff2fb60ca,
];

#[derive(Clone, Debug)]
pub struct Game {
    board: Board,
    /// 每個出現過的局面的重複 key，含起始局面；keys.len() = 已走半回合數 + 1
    keys: Vec<u64>,
    max_plies: usize,
    outcome: Option<Outcome>,
}

impl Game {
    pub fn new() -> Self {
        Self::from_board(Board::default(), MAX_PLIES)
    }

    pub fn from_fen(fen: &str, max_plies: usize) -> Result<Self, String> {
        let board = Board::from_fen(fen, false).map_err(|e| format!("FEN 不合法：{fen}（{e:?}）"))?;
        Ok(Self::from_board(board, max_plies))
    }

    fn from_board(board: Board, max_plies: usize) -> Self {
        let mut g = Game { keys: vec![repetition_key(&board)], board, max_plies, outcome: None };
        g.outcome = g.evaluate();
        g
    }

    pub fn board(&self) -> &Board {
        &self.board
    }
    pub fn turn(&self) -> Color {
        self.board.side_to_move()
    }
    /// 這盤從起始局面算起走了幾個半回合
    pub fn ply(&self) -> usize {
        self.keys.len() - 1
    }
    pub fn max_plies(&self) -> usize {
        self.max_plies
    }
    pub fn outcome(&self) -> Option<Outcome> {
        self.outcome
    }
    pub fn is_over(&self) -> bool {
        self.outcome.is_some()
    }
    pub fn in_check(&self) -> bool {
        !self.board.checkers().is_empty()
    }
    /// 重複局面用的 key（見 repetition_key）
    pub fn key(&self) -> u64 {
        *self.keys.last().unwrap()
    }

    /// 目前局面出現過幾次（含現在這次）：1 = 第一次出現
    pub fn repetitions(&self) -> usize {
        let k = self.key();
        self.keys.iter().filter(|&&x| x == k).count()
    }

    /// 合法走法（cozy-chess 內部格式；轉成 UCI 用 to_uci）。棋局結束後一樣回傳盤面上的合法走法
    pub fn legal_moves(&self) -> Vec<Move> {
        legal_moves(&self.board)
    }

    /// 走一步。不合法或棋局已經結束時回傳 Err，盤面不動
    pub fn play(&mut self, mv: Move) -> Result<(), String> {
        if self.is_over() {
            return Err("棋局已經結束".into());
        }
        if !self.board.is_legal(mv) {
            return Err(format!("不合法的走法：{}", to_uci(&self.board, mv)));
        }
        self.board.play_unchecked(mv);
        self.keys.push(repetition_key(&self.board));
        self.outcome = self.evaluate();
        Ok(())
    }

    pub fn play_uci(&mut self, uci: &str) -> Result<(), String> {
        let mv = from_uci(&self.board, uci).ok_or_else(|| format!("不合法的走法：{uci}"))?;
        self.play(mv)
    }

    /// FEN，寫法跟 chess.js 的 fen() 一樣：吃過路兵格只在真的能合法吃過路兵時才寫
    pub fn fen(&self) -> String {
        fen(&self.board)
    }

    /// 判定順序跟 game.js 的 #evaluate、claimable() 一樣
    fn evaluate(&self) -> Option<Outcome> {
        let b = &self.board;
        let end = |winner, reason| Some(Outcome { winner, reason });
        if !b.generate_moves(|_| true) {
            return if b.checkers().is_empty() {
                end(None, Reason::Stalemate)
            } else {
                end(Some(!b.side_to_move()), Reason::Checkmate)
            };
        }
        if insufficient_material(b) {
            return end(None, Reason::Insufficient);
        }
        if self.repetitions() >= 3 {
            return end(None, Reason::Threefold);
        }
        if b.halfmove_clock() >= 100 {
            return end(None, Reason::Fifty);
        }
        if self.ply() >= self.max_plies {
            return end(None, Reason::Truncated);
        }
        None
    }
}

impl Default for Game {
    fn default() -> Self {
        Self::new()
    }
}

pub fn legal_moves(board: &Board) -> Vec<Move> {
    let mut out = Vec::with_capacity(64);
    board.generate_moves(|pm| {
        out.extend(pm);
        false
    });
    out
}

/// 這步是不是入堡（cozy-chess 的寫法：國王走到自己城堡的格子）
pub fn is_castle(board: &Board, mv: Move) -> bool {
    board.piece_on(mv.from) == Some(Piece::King) && board.colors(board.side_to_move()).has(mv.to)
}

/// cozy-chess 的走法 → 標準 UCI（入堡 e1h1 → e1g1）
pub fn to_uci(board: &Board, mv: Move) -> String {
    if is_castle(board, mv) {
        let file = if mv.to.file() > mv.from.file() { File::G } else { File::C };
        let to = Square::new(file, mv.from.rank());
        return format!("{}{}", mv.from, to);
    }
    mv.to_string()
}

/// 標準 UCI → cozy-chess 的走法；格式錯或不合法回傳 None
pub fn from_uci(board: &Board, uci: &str) -> Option<Move> {
    let mut mv: Move = uci.parse().ok()?;
    // cozy-chess 的入堡寫法（e1h1）不是標準 UCI，不接受
    if is_castle(board, mv) {
        return None;
    }
    if board.piece_on(mv.from) == Some(Piece::King) && mv.from.file() == File::E {
        let df = mv.to.file() as i32 - mv.from.file() as i32;
        if df.abs() == 2 && mv.to.rank() == mv.from.rank() {
            let rook = if df > 0 { File::H } else { File::A };
            mv.to = Square::new(rook, mv.from.rank());
        }
    }
    board.is_legal(mv).then_some(mv)
}

/// 現在能合法吃過路兵的話，回傳吃過去的那一格（例如 d6）
pub fn legal_ep_square(board: &Board) -> Option<Square> {
    let file = board.en_passant()?;
    let target = Square::new(file, Rank::Sixth.relative_to(board.side_to_move()));
    let mut found = false;
    board.generate_moves_for(board.colored_pieces(board.side_to_move(), Piece::Pawn), |pm| {
        found = pm.into_iter().any(|m| m.to == target);
        found
    });
    found.then_some(target)
}

pub fn fen(board: &Board) -> String {
    let s = board.to_string();
    let mut f: Vec<&str> = s.split(' ').collect();
    let ep = legal_ep_square(board).map(|sq| sq.to_string());
    f[3] = ep.as_deref().unwrap_or("-");
    f.join(" ")
}

/// 重複局面的 key：盤面、輪到誰、入堡權，加上吃過路兵。
///
/// 吃過路兵照 chess.js 的算法（網站判三次重複用的就是它）：上一步是兵走兩格、
/// 而且輪到的一方有兵在它旁邊，就算進去，不管那個兵會不會因為被牽制而不能吃。
/// FIDE 的定義是「真的能合法吃」才算；兩者只在「旁邊的兵被牽制」時不同。
/// 這裡跟網站一致，訓練規則才會跟網站一樣（規劃文件第 6 節的交叉檢查）。
pub fn repetition_key(board: &Board) -> u64 {
    board.hash_without_ep() ^ chessjs_ep_file(board).map_or(0, |f| EP_KEYS[f as usize])
}

/// chess.js 會把吃過路兵算進局面的話，回傳那個直行
fn chessjs_ep_file(board: &Board) -> Option<File> {
    let file = board.en_passant()?;
    let us = board.side_to_move();
    let target = Square::new(file, Rank::Sixth.relative_to(us));
    let start = Square::new(file, Rank::Seventh.relative_to(us));
    let pushed = Square::new(file, Rank::Fifth.relative_to(us));
    if board.occupied().has(start) || board.occupied().has(target) {
        return None;
    }
    if !board.colored_pieces(!us, Piece::Pawn).has(pushed) {
        return None;
    }
    let mut beside = BitBoard::EMPTY;
    if file > File::A {
        beside |= Square::new(File::index(file as usize - 1), pushed.rank()).bitboard();
    }
    if file < File::H {
        beside |= Square::new(File::index(file as usize + 1), pushed.rank()).bitboard();
    }
    (!(board.colored_pieces(us, Piece::Pawn) & beside).is_empty()).then_some(file)
}

/// 子力不足，照 chess.js 的 isInsufficientMaterial：
/// 單王對單王；只多一個騎士或主教；國王以外全是主教、而且都在同一色格
pub fn insufficient_material(board: &Board) -> bool {
    let n = board.occupied().len();
    let bishops = board.pieces(Piece::Bishop);
    let knights = board.pieces(Piece::Knight);
    if n == 2 {
        return true;
    }
    if n == 3 && (bishops.len() == 1 || knights.len() == 1) {
        return true;
    }
    if n == bishops.len() + 2 {
        let light = bishops.iter().filter(|sq| is_light(*sq)).count() as u32;
        return light == 0 || light == bishops.len();
    }
    false
}

pub fn is_light(sq: Square) -> bool {
    (sq.file() as usize + sq.rank() as usize) % 2 == 1
}

pub fn color_char(c: Color) -> char {
    if c == Color::White { 'w' } else { 'b' }
}

# chess-zero

只靠規則、從零自我對弈的西洋棋 AI。分階段路線見規劃文件第 9 節。

目前做到**階段 0：規則、編碼、觀戰畫面**，還沒有神經網路。

## 資料夾

| 路徑 | 內容 |
| --- | --- |
| `src/rules.rs` | 棋局：cozy-chess 的盤面 + 重複局面紀錄 + 訓練用的結束規則 |
| `src/encode.rs` | 盤面編碼：20 張 8×8 平面，從輪到走的那方來看 |
| `src/moveindex.rs` | 走法編號：AlphaZero 的 73 × 64 = 4672 種 |
| `src/rng.rs` | 小型亂數產生器，固定種子可以重現同一批亂走對局 |
| `src/python.rs` | Python 模組 `chesszero`（PyO3 + maturin） |
| `src/bin/randgames.rs` | 亂走對局匯出成 JSONL，給交叉檢查用 |
| `tests/` | perft、編號來回、翻轉對稱、結束規則（`cargo test`） |
| `python_tests/` | Python 模組的冒煙測試 |
| `tools/crosscheck.mjs` | 用 chess 網站的 `js/game.js` 重播對局，跟 Rust 比 |
| `tools/check_gpu.py` | 確認 CUDA 版 PyTorch 看得到顯卡 |
| `selfplay.py` | 自我對弈（階段 0 是亂走對亂走），寫 `runs/<名稱>/live.json` |
| `viewer/` | 即時畫面：`server.py`（標準函式庫）+ 網頁 |
| `config.toml` | `chess_site`：chess 網站專案的本機路徑 |

`runs/`、`tools/out/`、`target/`、`.venv/` 是產生出來的，不進版控。

## 規則：跟網站對齊

訓練時沒有人按「要求和棋」，所以網站上「可以要求」的和棋直接結束。判定順序跟 `js/game.js` 一樣：

1. 將死、逼和
2. 子力不足：照 chess.js 的 `isInsufficientMaterial`（騎士對騎士不算不足）
3. 三次重複
4. 100 個半回合沒吃子、沒動兵
5. 超過 400 個半回合：判和，原因標 `truncated`（網站沒有這條）

**重複局面怎麼算吃過路兵：照 chess.js，不照 FIDE。** 兵走兩格、旁邊有對方的兵，
chess.js 就把吃過路兵算進局面，不管那個兵是不是被牽制、其實不能吃；FIDE 只算真的能吃的。
網站用 chess.js 判重複，訓練規則要跟網站一樣，所以照 chess.js。
亂走 10 萬盤量過：3,238 萬個局面裡有 227 個是「旁邊有兵但不能吃」，出現在 226 盤（0.23%）。
`tests/rules.rs` 有一個例子：同一串棋步，網站在第 10 個半回合判三次重複，FIDE 是第 9 個。

FEN 的吃過路兵欄位也照 chess.js：只有真的能合法吃才寫。
盤面編碼的吃過路兵平面同樣只標能合法吃的那格。

## 在自己電腦上裝

以下指令在專案資料夾裡跑。Windows 用 PowerShell，跟 Linux 不同的地方分開寫。

### 1. 工具

需要 Rust、Python 3.11 以上、Node.js 18 以上（交叉檢查用）。Rust 從 https://rustup.rs 裝。

```
cargo --version
python --version
node --version
```

三行都要印出版本號，Python 要 3.11 以上。

### 2. Python 虛擬環境

```
python -m venv .venv
```

啟用（Windows）：

```
.venv\Scripts\Activate.ps1
```

PowerShell 說「無法載入，因為這個系統上已停用指令碼執行」的話，先跑這行再啟用：

```
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

啟用（Linux）：

```
source .venv/bin/activate
```

確認：下面這行印出的路徑結尾是 `.venv`。

```
python -c "import sys; print(sys.prefix)"
```

### 3. 編譯 Rust 模組

```
pip install maturin numpy
maturin develop --release
```

確認：印出 `4672`。

```
python -c "import chesszero; print(chesszero.POLICY_SIZE)"
```

### 4. 指到 chess 網站專案

打開 `config.toml`，`chess_site` 改成 chess 網站專案的路徑（相對於這個資料夾，或絕對路徑）。
預設是 `../chess`，也就是兩個專案放在同一層。
路徑不對的話，第 6、7 步會直接說找不到哪個檔案。

### 5. 測試

```
cargo test
python -m unittest discover python_tests
```

確認：`cargo test` 每一段都是 `test result: ok`（共 10 個測試），unittest 最後一行是 `OK`。

### 6. 跟網站交叉檢查

```
cargo run --release --bin randgames -- --games 20000
node tools/crosscheck.mjs
```

第一行產生 `tools/out/games.jsonl`（約 110 MB），第二行用網站的 `js/game.js` 重播。
chess.js 比較慢，會用上全部 CPU 核心；開發機 4 核心重播 2 萬盤花了約 35 分鐘。
只想快速看一下可以改成 `--games 2000`。

確認：最後印出 `不一致：0 盤`，結束碼 0。

### 7. 亂走對局 + 即時畫面

開兩個終端機（都要先啟用 `.venv`）：

```
python selfplay.py
```

```
python viewer/server.py
```

瀏覽器開 http://127.0.0.1:8080 ：四盤棋每 0.15 秒走一步，右邊是結束原因的統計。
右上角要顯示「已連線」。`selfplay.py --delay 0 --games 2000` 是全速下 2000 盤、量速度。

### 8. CUDA 版 PyTorch（階段 1 才會用到）

先確認驅動程式：`nvidia-smi` 要列出 RTX 4070，右上角的 `CUDA Version` 是驅動程式支援的最高版本。

```
nvidia-smi
```

到 https://pytorch.org/get-started/locally/ 選 Stable、你的作業系統、Pip、Python、
CUDA（選不高於 `nvidia-smi` 那個版本的最新一個），把它給的 `pip3 install …` 指令貼到
已啟用 `.venv` 的終端機。只需要 `torch`，`torchvision`、`torchaudio` 可以從指令裡拿掉。

確認：最後一行印出 `GPU 可以用`。

```
python tools/check_gpu.py
```

印出「裝到的是 CPU 版」就是 pip 裝到了沒有 CUDA 的版本：`pip uninstall torch` 後重裝。

## Python 模組

```python
import chesszero
g = chesszero.Game()            # 或 chesszero.Game(fen, max_plies=400)
g.legal_moves()                 # ['a2a3', …]，標準 UCI，入堡是 e1g1
g.push("e2e4")                  # 不合法、已經結束會丟 ValueError
g.encode()                      # numpy float32 (20, 8, 8)
g.legal_indices()               # 合法走法的編號，順序跟 legal_moves() 一樣
g.move_index("e2e4")            # 76；黑方走 e7e5 從黑方看也是 76
g.index_move(76)                # 'e7e5'（輪到黑方時）
g.outcome()                     # None 或 ('w'/'b'/None, 'checkmate' …)
g.fen, g.turn, g.ply, g.repetitions, g.in_check, g.is_over
```

編碼和編號的定義寫在 `src/encode.rs`、`src/moveindex.rs` 開頭的註解。

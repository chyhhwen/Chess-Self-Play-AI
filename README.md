# chess-zero

只靠規則、從零自我對弈的西洋棋 AI：Rust 跑規則和搜尋，PyTorch 訓練網路，不用任何棋譜。

目前做到**階段 1：小網路自我對弈，整條流程跑通**。自我對弈、訓練、存檔、評估、觀戰畫面都接起來了，
在雲端 CPU 上量過：王后殺王、對亂走、對只算子力都有進步；下棋時有殺必殺，但網路本身還不認得一步殺（見「階段 1：雲端實測」）。長時間訓練要在 4070 上跑。

## 資料夾

| 路徑 | 內容 |
| --- | --- |
| `src/rules.rs` | 棋局：cozy-chess 的盤面 + 重複局面紀錄 + 訓練用的結束規則 |
| `src/encode.rs` | 盤面編碼：20 張 8×8 平面，從輪到走的那方來看 |
| `src/moveindex.rs` | 走法編號：AlphaZero 的 73 × 64 = 4672 種 |
| `src/mcts.rs` | Gumbel AlphaZero 搜尋（照 DeepMind 的 mctx 寫） |
| `src/pool.rs` | 同時下很多盤，把要網路評估的局面湊成一批 |
| `src/baseline.rs` | 對照組：亂走、只算子力 |
| `src/rng.rs` | 小型亂數產生器，固定種子可以重現同一批對局 |
| `src/python.rs` | Python 模組 `chesszero`（PyO3 + maturin） |
| `src/bin/randgames.rs` | 亂走對局匯出成 JSONL，給交叉檢查用 |
| `tests/` | perft、編號來回、翻轉對稱、結束規則、搜尋（`cargo test`） |
| `net.py` | 網路（殘差網路）、存檔讀檔、把一批局面丟給網路 |
| `train.py` | 主程式：自我對弈 → 訓練 → 存檔 → 評估，一直循環 |
| `evaluate.py` | 跟亂走、只算子力、舊版下棋，加一步殺、王后殺王兩個測試 |
| `python_tests/` | Python 模組、網路、訓練一步的冒煙測試 |
| `tools/crosscheck.mjs` | 用 chess 網站的 `js/game.js` 重播對局，跟 Rust 比 |
| `tools/check_gpu.py` | 確認 CUDA 版 PyTorch 看得到顯卡 |
| `tools/bench.py` | 量自我對弈速度，Rust 和網路各佔多少時間 |
| `selfplay.py` | 亂走對亂走（不用網路），看畫面、量規則速度用 |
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

Rust 程式改過（例如從階段 0 換成階段 1）都要再跑一次 `maturin develop --release`。

確認：印出 `4672 218`。只印出錯誤、說沒有 `MAX_LEGAL`，就是還在用階段 0 編出來的版本。

```
python -c "import chesszero; print(chesszero.POLICY_SIZE, chesszero.MAX_LEGAL)"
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

確認：`cargo test` 每一段都是 `test result: ok`（共 20 個測試），unittest 最後一行是 `OK`。
unittest 共 8 個測試；還沒裝 PyTorch 的話，網路的 2 個會顯示 skipped，裝了第 8 步再跑一次。

### 6. 跟網站交叉檢查

```
cargo run --release --bin randgames -- --games 20000
node tools/crosscheck.mjs
```

第一行產生 `tools/out/games.jsonl`（約 110 MB），第二行用網站的 `js/game.js` 重播。
chess.js 比較慢，會用上全部 CPU 核心；開發機 4 核心重播 2 萬盤花了約 35 分鐘。
只想快速看一下可以改成 `--games 2000`。

確認：最後印出 `不一致：0 盤`，結束碼 0。

### 7. 亂走對局 + 即時畫面（不用網路）

開兩個終端機（都要先啟用 `.venv`）：

```
python selfplay.py
```

```
python viewer/server.py
```

瀏覽器開 http://127.0.0.1:8080 ：四盤棋每 0.15 秒走一步，右邊是結束原因的統計。
右上角要顯示「已連線」。`selfplay.py --delay 0 --games 2000` 是全速下 2000 盤、量速度。

### 8. CUDA 版 PyTorch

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

### 9. 訓練 + 即時畫面

先用 4070 量一下速度（30 秒）：

```
python tools/bench.py
```

確認：印出「每秒評估 … 個局面」和 Rust、網路各佔多少。Rust 佔一半以上，代表 CPU 這邊跟不上顯卡（見最後一節）。

再用「王＋后 對 單王」確認整條流程學得動（約 20 分鐘，可以先跳過）：

```
python train.py --preset kqk --run kqk --minutes 20
```

確認：每隔 5 分鐘印一行「評估」，`kqk` 從一兩成升到九成以上。

正式訓練，開兩個終端機（都要先啟用 `.venv`）：

```
python train.py --preset 4070 --run main
```

```
python viewer/server.py --run main
```

確認：第一行印出 `網路 6×64 …，cuda`（印 `cpu` 就是 PyTorch 沒抓到顯卡，回第 8 步）。
接著先評估一次還沒訓練的網路（約 1 分鐘），然後每輪印一行「第 N 輪」。
瀏覽器開 http://127.0.0.1:8080 ：四盤棋、每盤下面是剛才那步的候選步和評估條，右邊是統計和三張曲線。

要停就按 Ctrl+C，會先存檔。同一個 `--run main` 再跑一次就接著練。

### 10. 評估

```
python evaluate.py runs/main/latest.pt
```

確認：印出一步殺（不搜尋、實際下棋兩個數字）、王后殺王的比例，和對亂走、對只算子力各 100 盤的得分。
實際下棋的一步殺應該是 100%（一步殺檢查開著）。
`--vs runs/main/net_0003.pt` 是跟舊版下；`--untrained --blocks 6 --channels 64` 量沒訓練過的網路當對照。

## 階段 1：怎麼運作

`train.py` 一輪做四件事（細節寫在檔案開頭）：

1. **自我對弈：** 同時下很多盤，兩邊都是目前的網路。每一步用 Gumbel AlphaZero 搜尋 32 次模擬：
   先用 Gumbel 雜訊 + 網路機率挑 16 個候選步，再「連續減半」把模擬次數集中到比較好的步上。
   Rust 一直下到每盤都在等網路，Python 把這批局面一次丟給網路，算完交回去（`src/pool.rs`）。
   搜尋前先看有沒有走了馬上將死對方的步，有就直接走，不問網路；訓練目標平均分給這些殺棋。
   網路常把殺棋排在合法步的後段，搜尋只看前 16 名會看不到（見「階段 1：雲端實測」）。
2. **訓練：** 策略目標是搜尋改良過的機率 softmax(logit + σ(q))，價值目標是這盤最後的結果（從輪到走的那方看）
   乘上 0.99^(離結束還有幾個半回合)。
   搜尋時價值每往上傳一步也乘 0.99，所以越快贏分數越高（`--discount 1.0` 就是不折扣）。
   沒有折扣時，網路覺得已經贏了就不急著殺，常原地繞到和棋（見「階段 1：雲端實測」）。
   損失 = 策略交叉熵（只算合法步）+ 價值均方誤差。每個新局面平均被抽到 2 次。
3. **存檔：** `runs/<名稱>/latest.pt`。
4. **評估：** 每隔一段時間跟固定的尺比：亂走、只算子力（貪吃一層）、上一次評估的網路，加一步殺命中率。
   評估時不加雜訊、折扣固定 0.99、一步殺檢查開著，開頭先亂走 2 個半回合讓每盤不同，同一個開頭兩邊顏色各下一次。

對局上限 400 個半回合（王后殺王 100 個），到了判和。

| 設定 | 網路 | 同時下 | 每輪新局面 | 訓練資料 | 批次 | 評估間隔 |
| --- | --- | --- | --- | --- | --- | --- |
| `4070` | 6 × 64 | 512 盤 | 10 萬 | 最近 50 萬個局面 | 512 | 30 分鐘、每項 100 盤 |
| `cpu` | 4 × 48 | 64 盤 | 2 萬 | 最近 20 萬個局面 | 256 | 15 分鐘、每項 60 盤 |
| `kqk` | 4 × 32 | 64 盤 | 1 萬 | 最近 10 萬個局面 | 256 | 5 分鐘、200 個局面 |

每個設定都能從命令列改，例如 `--sims 64`、`--slots 1024`。
`runs/<名稱>/` 底下：`metrics.jsonl`（每輪、每次評估一行）、`net_XXXX.pt`（每次評估的網路）、`config.json`。
訓練資料不存檔，接著跑時會先重新下滿一輪。

## 階段 1：雲端實測

雲端 4 核心 CPU、沒有顯卡（2026-12-15），全部用腳本量。

王后殺王（`--preset kqk`，4 × 32，25 分鐘）：200 個固定測試局面，強方 100 個半回合內將死的比例。

| 訓練時間 | 下完幾盤 | 將死比例 |
| --- | --- | --- |
| 0（未訓練） | 0 | 14.5% |
| 5.5 分鐘 | 2,359 | 23.0% |
| 10.9 分鐘 | 4,371 | 89.0% |
| 16.2 分鐘 | 6,836 | 98.5% |
| 21.5 分鐘 | 9,860 | 100.0% |

整盤（`--preset cpu`，4 × 48，各 90 分鐘）：跑了三次，每次多加一項改動。
訓練完都用現在的 `evaluate.py --games 200` 量（評估時一步殺檢查開著）。

| 項目 | 未訓練 | 不折扣 | 折扣 0.99 | 折扣＋一步殺檢查 |
| --- | --- | --- | --- | --- |
| 下完幾盤 | 0 | 6,253 | 7,313 | 9,254 |
| 對亂走（得分） | 88.0% | 99.5% | 100.0% | 100.0% |
| 對只算子力 1 層（得分） | 5.0% | 42.5% | 65.5% | 81.8% |
| 對前一版（得分） | — | — | 78.0% | 64.0% |
| 一步殺（不搜尋，網路第一名，1,000 局面） | 5.1% | 6.9% | 6.1% | 5.8% |
| 王后殺王（整盤網路，200 局面） | 21.5% | 28.5% | 44.0% | 49.5% |
| 自我對弈最後 1,000 盤：將死 | — | 445 | 619 | 791 |
| 自我對弈最後 1,000 盤：五十步、三次重複 | — | 431 | 285 | 104 |

- 一步殺改量實際下棋（`evaluate.py` 的「一步殺（實際下棋）」）：同 1,000 個局面讓搜尋走一步，四個版本都是 100%。
  關掉一步殺檢查時，最後一版只有 61%，所以這個數字量得出檢查有沒有在作用。自我對弈 200 盤，155 次機會也全殺。
- 網路本身還不認得一步殺：不搜尋的命中三次都沒到未訓練的 3 倍。拿自我對弈裡能一步殺的局面考網路第一名，
  訓練過的三版只有 0.3%–1.3%，未訓練是 4%–9%。這留給 4070 長時間訓練再看。
- 速度：每秒約 9,900 個局面評估、每小時約 4,100–6,100 盤；Rust（含一步殺檢查）只佔 2%–5% 的時間。
- 寫觀戰資料佔總時間 0.11%–0.27%。

在 4070 上要量的目標（不是這階段的過關條件）：

- `python tools/bench.py` 的 Rust 佔比。超過一半，就是 CPU 這邊要改成多執行緒。
- 長時間訓練後對只算子力 1 層贏過一半，一步殺（網路第一名）是未訓練的 3 倍以上。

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
g.mates_in_one()                # 一步殺的走法（評估用）
g.fen, g.turn, g.ply, g.repetitions, g.in_check, g.is_over

pool = chesszero.Pool(slots=64, games=0, sims=32, considered=16,
                      players=("net:0", "random"), swap_colors=True,
                      discount=0.99, mate_check=True)
while not pool.done:            # games=0 就一直下
    x, ids = pool.request()     # (B, 20, 8, 8) 和每個局面用哪個網路
    pool.respond(logits, values)  # (B, 4672)、(B,)，從輪到走的那方看
pool.take_records()             # 訓練資料：planes、nlegal、idx、prob、z
pool.take_results()             # 下完的對局
pool.snapshot(0)                # 觀戰畫面用的一盤
```

對手寫法：`net:0`、`net:1`（第幾個網路）、`random`、`material:1`（只算子力，看 1 層）。
`net.py` 的 `drive(pool, infer)` 就是上面那個迴圈。

編碼和編號的定義寫在 `src/encode.rs`、`src/moveindex.rs` 開頭的註解。

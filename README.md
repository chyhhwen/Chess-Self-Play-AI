# chess-zero

只靠規則、從零自我對弈的西洋棋 AI：Rust 跑規則和搜尋，PyTorch 訓練網路，不用任何棋譜。

目前做到**階段 2**：10 × 128 的網路在 4070 上訓練 22 小時（77 萬盤），對只算子力穩定 99% 以上、
王后殺王和城堡殺王都能將死、認輸誤判率 0.5%，`plan.md` 階段 2 的三項過關條件都過了。
2026-12-18 訓練到 67 小時（267 萬盤）停過一次，2026-12-19 晚上接著練，2026-12-20 下午停在 84 小時（366 萬盤）。
進步變慢：每約 5 小時一段、各 200 盤，最近三段是 Elo +24 ± 48、+38 ± 48、+44 ± 49，已經到「連續兩次在 ±50 以內」的標準。
2026-12-20 晚上起先試放大：15 × 192 從頭練（`runs/big`）。跟練一樣久的 10 × 128 各下 200 盤，約 22 小時是 Elo -137 ± 52、
約 46 小時是 -104 ± 50，沒追上，也看不出差距在縮小，2026-12-22 停在 47.6 小時。
接下來回到 10 × 128，試每步搜尋 64 次。見 TRAINING.md「放大到 15 × 192」。
怎麼訓練、看哪些數字、什麼時候停見 [TRAINING.md](TRAINING.md)；雲端 CPU 的小規模驗證見「階段 2：雲端驗證」。

階段 3（放上網站）：網站上可以跟電腦下，有弱、中、強三種強度（都不搜尋），「強」是 `net_0158`（4070 訓練 84 小時）。
手機上實際玩過、走得很快（沒量毫秒數）。見「階段 3：網站用的檔案」「階段 3：網站之後要做的」。

階段 1（小網路自我對弈、整條流程跑通）的結果在「階段 1：雲端實測」。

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
| `src/bin/randgames.rs` | 亂走對局匯出成 JSONL，給交叉檢查用；加 `--encode` 多匯出每個局面的編碼和走法編號 |
| `tests/` | perft、編號來回、翻轉對稱、結束規則、搜尋（`cargo test`） |
| `net.py` | 網路（殘差網路）、存檔讀檔、把一批局面丟給網路 |
| `train.py` | 主程式：自我對弈 → 訓練 → 存檔 → 評估，一直循環 |
| `export_onnx.py` | 網路匯出成 ONNX（給網站），比對 PyTorch 和 onnxruntime 的數字 |
| `evaluate.py` | 跟亂走、只算子力、舊版下棋（附 Elo 差），加一步殺、王后殺王、城堡殺王三個測試 |
| `python_tests/` | Python 模組、網路、訓練的測試（含過擬合測試） |
| `tools/crosscheck.mjs` | 用 chess 網站的 `js/game.js` 重播對局，跟 Rust 比 |
| `tools/check_gpu.py` | 確認 CUDA 版 PyTorch 看得到顯卡 |
| `tools/bench.py` | 量自我對弈速度，Rust 和網路各佔多少時間；`--overlap` 量兩個對局池輪流 |
| `tools/onnx_fixture.py` | 給網站測試用的對照資料：PyTorch 對一批局面算的合法走法 logit 和價值 |
| `tools/levels.py` | 挑網站的三種強度：照網站的走法規則（不搜尋）讓幾個候選循環對戰 |
| `tools/bench_infer.py` | 只量網路推論：同一批局面比較幾種寫法（併 BatchNorm、fp16、channels_last、CUDA Graphs）的速度和數字 |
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

Windows 上 `python --version` 什麼都沒印：那是 Microsoft Store 的空殼，不是真的 Python。
改用 `py -0p` 列出裝了哪些版本，第 2 步建虛擬環境時把 `python` 換成 `py -3.15`（照列出的版本）。
建好、啟用 `.venv` 之後，`python` 就是虛擬環境裡那個，後面的指令照寫。

4070 開發機實測可用（2026-12-15）：Python 3.15.2、Rust 1.99.1、Node 24.20.0，PyO3 0.30 編得過 3.15。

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

不想改這個設定也可以不啟用：之後指令開頭的 `python` 都換成 `.venv\Scripts\python.exe`，
`pip` 換成 `.venv\Scripts\python.exe -m pip`，`maturin` 換成 `.venv\Scripts\maturin.exe`（會自己找到 `.venv`）。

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

`config.toml` 會進版控，寫絕對路徑會把本機的使用者名稱、資料夾一起推上 GitHub。
網站專案不在 `../chess` 時，不改檔也行：`viewer/server.py` 和 `tools/crosscheck.mjs` 都可以加 `--site <路徑>`。

### 5. 測試

```
cargo test
python -m unittest discover python_tests
```

確認：`cargo test` 每一段都是 `test result: ok`（共 21 個測試），unittest 最後一行是 `OK`。
unittest 共 14 個測試；還沒裝 PyTorch 的話，要 PyTorch 的 7 個會顯示 skipped，裝了第 8 步再跑一次。
ONNX 那 1 個還要裝 onnxscript、onnxruntime（第 10 步），沒裝也是 skipped。

### 6. 跟網站交叉檢查

```
cargo run --release --bin randgames -- --games 20000
node tools/crosscheck.mjs
```

第一行產生 `tools/out/games.jsonl`（約 110 MB），第二行用網站的 `js/game.js` 重播。
chess.js 比較慢，會用上全部 CPU 核心；開發機 4 核心重播 2 萬盤花了約 35 分鐘。
只想快速看一下可以改成 `--games 2000`：4070 那台（12 個邏輯核心）重播 2,000 盤花了 151 秒、不一致 0 盤。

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

先確認驅動程式：`nvidia-smi` 要列出 RTX 4070，右上角的 `CUDA Version`（新版驅動寫成 `CUDA UMD Version`）
是驅動程式支援的最高版本。

```
nvidia-smi
```

到 https://pytorch.org/get-started/locally/ 選 Stable、你的作業系統、Pip、Python、
CUDA（選不高於 `nvidia-smi` 那個版本的最新一個），把它給的 `pip3 install …` 指令貼到
已啟用 `.venv` 的終端機。只需要 `torch`，`torchvision`、`torchaudio` 可以從指令裡拿掉。

4070 開發機（驅動 617.14、`CUDA UMD Version 13.4`、Python 3.15）實際用的是：

```
pip install torch --index-url https://download.pytorch.org/whl/cu130
```

裝到 `torch 2.14.1+cu130`，裝完整個 `.venv` 3.2 GB。`cu128` 那個網址沒有給 Python 3.15 的版本，`cu126` 有。

確認：最後一行印出 `GPU 可以用`。

```
python tools/check_gpu.py
```

印出「裝到的是 CPU 版」就是 pip 裝到了沒有 CUDA 的版本：`pip uninstall torch` 後重裝。

### 9. 訓練、評估

怎麼開始、停止、接著練，看哪些數字、什麼情況調什麼，都在 [TRAINING.md](TRAINING.md)。

### 10. 匯出 ONNX（給網站）

```
pip install onnxscript onnxruntime
python export_onnx.py runs/main/latest.pt
```

第一行裝兩個套件（onnxscript 會順便裝 onnx），只有匯出要用，訓練不用。
第二行產生 `runs/main/latest.onnx`，再拿 1,000 個亂走對局裡的局面，各用 PyTorch 和 onnxruntime 跑一次比數字。
還沒有訓練好的網路時，可以用 `--random` 試整條流程（10 × 128 隨機權重，寫到 `tools/out/random-10x128.onnx`）。

確認：最後一行印出 `一致`，結束碼 0。上面幾行是 logit、價值、合法走法機率的最大差（上限 1e-3、1e-4、1e-4）。

### 11. 網站用的編碼對照表

```
cargo run --release --bin randgames -- --games 30 --encode --out tools/out/encoding.jsonl
```

確認：印出 `30 盤、4950 個半回合`，檔案約 2.1 MB。同一版程式每次產生的檔案都一樣。
這個檔要複製到 chess 網站專案，給網站的 `node --test` 用（見「階段 3：網站之後要做的」）。
Rust 的規則或編碼改過（例如套了 FIDE 補丁），要重新產生一次再複製。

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
  訓練過的三版只有 0.3%–1.3%，未訓練是 4%–9%。4070 上長時間訓練之後就認得了，見下面。
- 速度：每秒約 9,900 個局面評估、每小時約 4,100–6,100 盤；Rust（含一步殺檢查）只佔 2%–5% 的時間。
- 寫觀戰資料佔總時間 0.11%–0.27%。

在 4070 上要量的目標（不是這階段的過關條件），都量過了：

- `python tools/bench.py` 的 Rust 佔比，超過一半就是 CPU 這邊要改成多執行緒：26%（10 × 128、512 盤），不用改。
  後來改成 CPU、顯卡同時算，見「自我對弈推論加速」。
- 長時間訓練後對只算子力 1 層贏過一半：10 × 128 訓練 2.7 小時起都在 99% 以上。
- 一步殺（網路第一名）是未訓練的 3 倍以上：未訓練 4.5%，訓練 16 小時以後 37%–49%。

## 階段 2：改了什麼

1. **網路放大：** `--preset 4070` 改成 10 個殘差塊 × 128 通道（320 萬個參數，6 × 64 是 56 萬）。
   每步搜尋還是 32 次模擬。階段 1 的設定留成 `--preset 4070-6x64`，可以同時間比兩個大小。
2. **認輸（`src/pool.rs`）：** 輪到網路走、搜尋後的價值（從自己看）低於門檻 `--resign`（預設 -0.9）就認輸，
   對方贏，訓練資料照常記。`--resign -1` 是不認輸。只有自我對弈會認輸，評估一律下完，尺不會變。
3. **量認輸誤判率：** 每盤開始抽籤，`--resign-check`（預設 10%）的棋局不准認輸、一直下完，
   記下兩邊搜尋價值的最低點。誤判 = 價值曾經低於門檻、最後卻沒輸（贏或和）。
   因為記的是最低點，同一批棋局可以事後算任何門檻：每輪印一行 -0.98、-0.95、-0.9、-0.8、-0.7 各自的誤判率。
   抽籤用另一組亂數，開不開認輸，沒抽中認輸的棋局下法都一樣（`tests/mcts.rs` 有測）。
4. **城堡殺王：** 跟王后殺王一樣，200 個固定的「王＋城堡 對 單王」局面，網路下強方、亂走下單王，
   100 個半回合內將死的比例。整盤訓練的評估都會量，畫在「勝率與命中率」圖上。
   認輸會讓自我對弈少下殘局，這項用來看網路還會不會收官。
5. **Elo 曲線：** 每次評估把「對上一版」的得分換成 Elo 差，從 0 開始累加；
   另外把「對只算子力」的得分換成 Elo 差，這把尺固定，可以跨 run 比。
   Elo 差 = 400 × log10(得分 ÷ (1 − 得分))；0% 或 100% 換算不出來，當成少輸（贏）半盤。
   累加的那條每次評估都有誤差（每項 100 盤約 ± 70），會越累越大，看趨勢就好。

系統多了什麼：程式 +268 −45 行（含測試 +91），沒有新檔。規則多 1 條（認輸門檻）和 1 個抽籤比例；
設定從 3 個變 4 個（多了 `4070-6x64`）；評估多 1 項（城堡殺王，沿用王后殺王的產生器）和 2 個 Elo 數字
（用評估本來就在下的棋局換算，不多下棋）。`src/rules.rs` 沒動，FIDE 補丁照樣套得上。

## 階段 2：雲端驗證

雲端 4 核心 CPU、沒有顯卡（2026-12-15），全部用腳本量。10 × 128 在 CPU 上太慢（`tools/bench.py` 每秒約 900 個局面，
4 × 48 約 8,200 個），所以整盤訓練用 `--preset cpu`（4 × 48、認輸 -0.9、10% 不准認輸）跑 90 分鐘：
64 輪、10,703 盤，最後每小時約 7,100 盤。

訓練中每 15 分鐘的評估（每項 60 盤；城堡殺王 200 個局面）：

| 訓練時間 | 下完幾盤 | 對只算子力 | 對上一版 | 城堡殺王 | Elo（累計） | Elo（對只算子力） |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 0 | 1.7% | — | 3.5% | 0 | -708 |
| 16 分鐘 | 1,620 | 25.0% | 88.3% | 25.0% | +352 | -191 |
| 33 分鐘 | 3,496 | 52.5% | 84.2% | 15.0% | +642 | +17 |
| 50 分鐘 | 5,586 | 61.7% | 74.2% | 26.5% | +825 | +83 |
| 67 分鐘 | 7,798 | 84.2% | 63.3% | 30.5% | +920 | +290 |
| 84 分鐘 | 9,992 | 90.0% | 50.8% | 39.5% | +926 | +382 |

訓練完用 `evaluate.py --games 200` 量（未訓練是同一個 run 的 `net_0000.pt`）：

| 項目 | 未訓練 | 90 分鐘 |
| --- | --- | --- |
| 對亂走 | 88.0% | 100.0% |
| 對只算子力 1 層 | 5.0%（Elo 差 -512 ± 110） | 83.0%（+275 ± 64） |
| 對未訓練 | — | 100.0%（200 勝） |
| 城堡殺王（200 局面） | 3.5% | 28.0% |
| 王后殺王（200 局面） | 21.5% | 44.0% |
| 一步殺（不搜尋／實際下棋） | 5.1%／100% | 7.2%／100% |

- 城堡殺王起伏很大：84 分鐘那版 39.5%，一輪之後的最後一版 28.0%。看曲線的趨勢，不要看單一點。
- 累計 Elo 的上升在後段變慢，是因為對上一版的得分從 88% 降到 51%；對只算子力那條還在升。

認輸：自我對弈裡不准認輸的棋局（最後統計 2,000 盤以內）：

| 門檻 | 價值低於門檻的棋局 | 誤判（最後沒輸） |
| --- | --- | --- |
| -0.95 | 57 | 0.0% |
| -0.9 | 147 | 0.7% |
| -0.8 | 302 | 5.6% |
| -0.7 | 427 | 11.7% |

再拿最後的網路下 400 盤自我對弈，同樣的種子、只改認輸門檻（不准認輸的比例設 0），比平均長度：

| 認輸門檻 | 認輸的棋局 | 平均半回合 | 比不認輸少 | 誤判（不認輸那 400 盤算） |
| --- | --- | --- | --- | --- |
| 不認輸 | — | 118.9 | — | — |
| -0.9 | 43 | 117.9 | 0.8% | 0.0%（43 盤） |
| -0.8 | 102 | 112.1 | 5.7% | 8.8%（102 盤） |
| -0.7 | 176 | 103.6 | 12.9% | 15.8%（177 盤） |

- 這個強度下，-0.9 幾乎不省時間：價值掉到 -0.9 時，通常再幾步就被將死了。
  要省一成以上得降到 -0.7，誤判就超過一成。網路變強後，輸棋的局面會早一點認出來，省多少要在 4070 上量。
  4070 上量到的（10 × 128、-0.9、訓練 16～22 小時）：約 64% 的棋局認輸，平均長度比不准認輸的棋局短約 8%
  （113 對 124 個半回合）。
- 每小時盤數這幾次差很多（同設定 8,500–9,200 盤），CPU 計時不穩，所以比平均長度，不比每小時盤數。
- 認輸那一步的價值目標是 -1，沒有算進「被將死之前還有幾步」的折扣，比實際離輸棋的距離近一點。

## 自我對弈推論加速

2026-12-17 在 4070 上改的，用 `net_0085.pt`（10 × 128）量。量的時候主訓練同時在跑、搶同一張顯卡，
所以只能比相對快慢，絕對數字不準。

**`net.Infer` 改了三件事：**

1. **推論用複本：** 每個「卷積 → BatchNorm」併成一個卷積，整個網路轉 fp16（不用 autocast）、改 channels_last。
   訓練的網路不動（訓練要用每批的統計值，不能併）；權重改過要呼叫 `infer.refresh()`，`train.py` 每輪訓練完會叫。
2. **CUDA Graphs：** 整個網路錄成一張圖，批次補到 2 的次方，每批只送一次。
   Windows 上 CPU 一個個送約 70 個 kernel 要 6 ms，比顯卡算一批 512 個局面（約 5 ms）還久。
3. **`submit()` / `collect()`：** 送出一批就回來，輸入、輸出都經過鎖頁記憶體
   （一般記憶體搬到顯卡時 CUDA 會先等前一批算完，就不是同時了）。

**`train.py` 開兩個對局池（`--pools 2`，各 `--slots` 盤）輪流：** 一個池的這批在顯卡上算時，
CPU 去推進另一個池（Rust 的 respond、request）。`4070`、`4070-6x64` 預設 2 個，`cpu`、`kqk` 是 1 個。
觀戰畫面只顯示第一個池。同時進行的棋局從 512 盤變成 1,024 盤，每盤跨的權重版本多一點。

推論寫法（`tools/bench_infer.py`，50 批 × 512 個局面，20 輪中位數）：

| 寫法 | 每批 ms | 對舊寫法 |
| --- | ---: | ---: |
| 舊的 `Infer`：NCHW、fp16 autocast、BatchNorm 沒併 | 9.15 | 1.00× |
| 只併 BatchNorm | 8.70 | 1.05× |
| 併 BatchNorm、整個轉 fp16 | 7.97 | 1.15× |
| 再改 channels_last | 6.94 | 1.32× |
| 再加 CUDA Graphs | 6.59 | 1.39× |

- 這張表是一批送完等結果再送下一批，送 kernel 的時間有一部分跟顯卡重疊了，所以 CUDA Graphs 看起來只多 5%；
  改成兩個池輪流以後，省下來的 CPU 時間可以拿去跑 Rust，差別才出來。
- 跟 float32、沒併的原網路比：logit 最大差約 0.1、價值最大差 1e-3 以內，舊寫法本身也是這個量級（fp16 的誤差）；
  第一名走法一致。

整個自我對弈（`tools/bench.py --checkpoint runs/main/net_0085.pt`，30 秒）：

| 寫法 | 每秒評估局面 | CPU 時間 |
| --- | ---: | --- |
| 一個池 512 盤（新 `Infer`，送完就等） | 約 30,000 | Rust 25%、網路 75% |
| 兩個池各 256 盤 | 41,159 | Rust 48%、送出 11%、等顯卡 41% |
| 兩個池各 512 盤（現在的 `4070`） | 49,373 | Rust 51%、送出 8%、等顯卡 41% |

- 等顯卡還有 41%，瓶頸變成顯卡；這時主訓練也在用顯卡，單獨跑應該更快，下次重開訓練看 `evals_per_sec`。
- `--preset 4070 --pools 2` 實際訓練 4 輪（另一個 run，跑完刪掉），每輪正常訓練、存檔，
  每秒 3.6 萬–4.8 萬個局面（也是跟主訓練搶顯卡）。

## 階段 3：網站用的檔案

這次只做不用訓練好權重的部分，雲端 4 核心 CPU（2026-12-15）量的數字。

**ONNX（`export_onnx.py`）：** 輸入 `planes` (N, 20, 8, 8)，輸出 `policy` (N, 4672) 和 `value` (N,)，
跟 `net.py` 一樣都從輪到走的那方看；N 可以是任何批次大小，BatchNorm 匯出時已經併進卷積。
ONNX 檔的 metadata 記了 blocks、channels、planes、policy_size 和來源存檔。

| 比對 | 局面 | logit 最大差 | 價值最大差 |
| --- | --- | --- | --- |
| 10 × 128 隨機權重：PyTorch 對 onnxruntime 1.32（Python） | 1,000 | 8.9e-7 | 2.5e-7 |
| 4 × 32 訓練 3 分鐘的存檔：同上 | 1,000 | 3.8e-6 | 4.4e-7 |
| 10 × 128 隨機權重：PyTorch 對 onnxruntime-web 1.31（Node，WASM） | 300 | 8.9e-7 | 2.1e-7 |
| 4 × 32 存檔：同上 | 300 | 3.0e-6 | 2.4e-7 |

- 合法走法 softmax 後的機率最大差 2.5e-7，網路第一名走法 100% 一致；改成一次一個局面（批次 1）跑，差也在同一個量級。
- 隨機權重會把 BatchNorm 的統計值打亂再匯出，不然預設值（平均 0、變異數 1）併進卷積等於沒併，比不出錯。
  只把一個 BatchNorm 的平均值加 0.01（2 × 16 的小網路），比對就會印 `不一致`（logit 差 1.1e-3）。
- 10 × 128 的 ONNX 檔 12.9 MB（float32）。
- 速度參考：onnxruntime-web 在 Node 單執行緒，10 × 128 一個局面約 16 ms（批次 8、32 每個局面也差不多），
  所以每步搜尋 32 次約 0.5 秒。瀏覽器的實際速度要在網站上量。
- onnxruntime-web 那兩行是另外寫腳本量的，沒有放進專案（要另裝 npm 套件）。
  訓練好的網路改由網站的 `tests/ai-engine.test.js` 比（見下面「`net_0085`」）。

**`net_0085`（2026-12-17）：** 4070 訓練 47 小時的 10 × 128，`python export_onnx.py runs/main/net_0085.pt`
→ `runs/main/net_0085.onnx`（12.9 MB），複製到網站的 `ai/`。

- Python 3.15 在 Windows 上還沒有 `onnxruntime` 的套件（pip 找不到），`export_onnx.py` 寫完 `.onnx` 之後的比對那一步會失敗、
  結束碼 1；檔案本身是好的。改用 `tools/onnx_fixture.py` 出對照資料，在網站實際用的 onnxruntime-web 上比：

  ```
  python tools/onnx_fixture.py runs/main/net_0085.pt --out ../chess/tests/fixtures/onnx-net_0085.json
  ```

  200 個亂走對局裡的局面（含開局）、5,170 個合法走法，存 FEN、重複與否、PyTorch（CPU、float32）的合法走法 logit 和價值（191 KB）。
  網站的 `tests/ai-engine.test.js` 從 FEN 用 JS 編碼、onnxruntime-web 1.31.1（Node、WASM）跑：
  logit 最大差 1.9e-5、價值 4.6e-6、合法走法機率 2.5e-6，第一名走法 200 個全一致；chess.js 的合法走法跟 Rust 一樣。
- 速度：Node 單執行緒一個局面約 19 ms；headless Edge（這台桌機）模型載入 421 ms、一次評估 24.6 ms。
- 開局局面網路給 e2e4 100%，不加隨機的話電腦執白每盤都下 1.e4。

**`net_0125`（2026-12-19，換掉網站的 `net_0085`）：** 4070 訓練 67 小時，匯出和比對的做法同上，檔案一樣大。
網站測試的 200 個局面：logit 最大差 2.6e-5、價值 2.2e-6、合法走法機率 3.1e-6，第一名走法全一致。
開局局面給 d2d4 78.2%，電腦執白每盤都下 1.d4。

**`net_0158`（2026-12-22，換掉網站的 `net_0125`）：** 4070 訓練 84 小時，匯出和比對的做法同上，檔案一樣大。
網站測試的 200 個局面：logit 最大差 2.5e-5、價值 2.5e-6、合法走法機率 2.9e-6，第一名走法全一致。
開局局面給 e2e4 99.9%，電腦執白每盤都下 1.e4。

**編碼對照表（`randgames --encode`）：** 每盤多一個 `enc` 欄位，每個局面（含起始局面，跟 `check` 對齊）一項：

```
{"planes": [[4], 0, [31], …, 0, 1], "legal": [["b2b3", 9], ["b2b4", 73], …]}
```

- `planes` 20 項對應 `src/encode.rs` 的 20 張平面，每張攤平成 [橫列][直行] 64 格。
  數字 = 整張都是這個值；陣列 = 這些格子是 1、其他是 0。半回合計數 ÷ 100 是 f32，JS 比的時候先 `Math.fround`。
- `legal` 是合法走法（UCI，入堡是 e1g1）和編號，照 UCI 排序。
- `--games 30`：前 22 盤是交叉檢查本來就有的固定局面（入堡、吃過路兵、升變、子力不足、重複局面），後 8 盤亂走。
  4,980 個局面、108,989 個合法走法；其中黑方走 2,482 個、吃過路兵平面有標的 10 個、重複平面是 1 的 40 個、
  入堡走法 239 個、低升變走法 678 個、入堡權利的組合 15 種。
- 照 JS 的讀法展開，跟 Python 模組（`encode()`、`legal_indices()`、`index_move()`）逐局面比過：0 不一致。
- 沒加 `--encode` 時輸出跟以前一字不差，交叉檢查不受影響。

系統多了什麼：新檔 1 個（`export_onnx.py`，156 行），`randgames.rs` +39 −1 行，`python_tests/test_net.py` 多 1 個測試。
新依賴 2 個 Python 套件，只有匯出和那個測試會用：`onnxscript`（PyTorch 2.9 之後內建的匯出器要它，會帶 onnx、onnx_ir、ml_dtypes）、
`onnxruntime`（比對用）。沒寫進 `pyproject.toml`，跟 PyTorch 一樣手動裝。Rust 沒有新依賴。

## 階段 3：網站之後要做的

這些要改 chess 網站專案。

1. **已完成（2026-12-16）：** 網站的 `js/ai-encode.js`（盤面編碼、走法編號）和 `tests/ai-encode.test.js`。
   測試用 `js/game.js` 重播 `tests/fixtures/encoding.jsonl`（就是上面的對照表，30 盤），
   4,980 個局面的 20 張平面、108,989 個走法編號逐一比對，編號在同一個局面裡不重複（能反查）。
   合法走法的集合沒在那邊比：交叉檢查已經拿同一份 `game.js` 比過，逐格列出要多 13 秒。
   重複次數要從網站的 `Game` 拿，`game.js` 多了唯讀的 `repeats`。
   Rust 的規則或編碼改過（例如套了 FIDE 補丁），要重新產生對照表、複製到網站的 `tests/fixtures/`。
2. **已完成（2026-12-17）：跟電腦下可以玩。** 細節在網站的架構文件里程碑 7，這裡只記跟訓練有關的：
   - `js/ai-engine.js`：onnxruntime-web 跑網路，`policy` 只取合法走法的編號再 softmax，`value` 從輪到走那方看。
     不搜尋；有一步殺就殺（跟訓練的搜尋前檢查一樣，網路本身認得的約六成）。`temperature` 留給弱一點的對手
   - `js/ai-worker.js`（Web Worker）、`js/ai.js`（主執行緒：開 worker、交出 `fen` 和 `repeats`、收回走法）
   - `main.js`：跟電腦下是本機對下加一個 `aiColor`；大廳多一張「跟電腦下」卡片（執白、執黑、隨機，不計時）
   - 網站多了 `ai/net_0085.onnx`（2026-12-19 換成 `net_0125`，2026-12-22 換成 `net_0158`）、`vendor/onnxruntime-web/`（只有 WASM 版三個檔）、`tests/ai-engine.test.js`、`tools/ai-bench.html`
   - 模型還沒載入好時有下載進度條：worker 自己下載 WASM 和模型、回報進度。GitHub Pages 用 gzip 傳，實際下載約 16 MB
     （`.wasm` 14.8 MB → 3.9 MB；模型 12.9 MB → 11.9 MB，float32 的權重幾乎壓不下去）
   - 大檔直接放進網站 repo。之後要常換模型或放三個模型，再考慮把模型轉成 float16（約減半）或 Git LFS
3. **已完成（2026-12-18）：三種強度。** 網站 `js/ai.js` 的 `LEVELS`，都不搜尋。用 `tools/levels.py` 挑的
   （照網站的走法規則、每對 400 盤；`evaluate.py` 量的是有搜尋的，不能直接拿來用）：

   ```
   python tools/levels.py random material runs/main/net_0003.pt@1 runs/main/net_0010.pt runs/main/net_0085.pt --games 400 --seed 1
   python tools/levels.py runs/main/net_0010.pt runs/main/net_0125.pt runs/main/net_0158.pt --games 400 --seed 1
   ```

   | 強度 | 網路 | temperature | 跟下一級對下 400 盤 |
   | --- | --- | --- | --- |
   | 弱 | `net_0003`（1.6 小時） | 1（照機率抽） | 對「只算子力、看 1 層」85.5% |
   | 中 | `net_0010`（5.4 小時） | 0 | 98.4% |
   | 強 | `net_0158`（84 小時） | 0 | 98.6% |

   「強」原本是 `net_0085`（47 小時，對中 95.6%），2026-12-19 換成當時最後一份快照 `net_0125`（67 小時，對中 97.0%）：
   同樣不搜尋，對 `net_0085` 下 400 盤得分 68.5%（Elo +135 ± 37）。
   2026-12-22 再換成 `net_0158`：對 `net_0125` 下 1,000 盤得分 56.5%（Elo +45 ± 22）。
4. **還沒做、還沒定的：**
   - 網站上要不要搜尋、搜幾次：桌機一次評估約 25 ms。手機上不搜尋實際玩過、走得很快，但沒有毫秒數；
     要加搜尋的話，先在手機上開網站的 `tools/ai-bench.html` 量
   - 換模型時要重跑 `tools/onnx_fixture.py`，網站測試的模型路徑、對照資料檔名跟著改；
     網站 `js/ai.js` 的 `LEVELS`（檔名和 `bytes`，算下載進度用）也要改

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
                      discount=0.99, mate_check=True,
                      resign=None, resign_check=0.1)   # resign=-0.9 開認輸
while not pool.done:            # games=0 就一直下
    x, ids = pool.request()     # (B, 20, 8, 8) 和每個局面用哪個網路
    pool.respond(logits, values)  # (B, 4672)、(B,)，從輪到走的那方看
pool.take_records()             # 訓練資料：planes、nlegal、idx、prob、z
pool.take_results()             # 下完的對局；reason 多一種 'resign'，
                                # resign_off（這盤不准認輸）、min_value（白、黑價值最低點）
pool.snapshot(0)                # 觀戰畫面用的一盤
```

對手寫法：`net:0`、`net:1`（第幾個網路）、`random`、`material:1`（只算子力，看 1 層）。
`net.py` 的 `drive(pool, infer)` 就是上面那個迴圈。

編碼和編號的定義寫在 `src/encode.rs`、`src/moveindex.rs` 開頭的註解。

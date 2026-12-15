# 三次重複改照 FIDE：網站和 chess-zero 怎麼改

**結論：升級 chess.js 沒有用，網站要自己改。建議用改法一（只改 `js/game.js`，+10 −3 行）。**
兩種改法都已經在網站的副本上試做，網站原有的 150 個測試都過，也跟 python-chess（照 FIDE）比對過。
patch 都在 `patches/`。網站改完、`patches/chess-zero-fide.diff` 套用之後，這份文件和 `patches/` 就可以刪掉。

查的是網站 commit `0635973`（2026-12-14），以下行號都是這個版本的。

## 差在哪裡

兵走兩格之後，旁邊有對方的兵，但那個兵被牽制、吃過路兵會讓自己國王被將軍：

- **FIDE**：不能吃，所以這個局面跟同盤面、沒有吃過路兵的局面算同一個
- **網站現在**：只要旁邊有兵就算「有吃過路兵」，跟同盤面的局面算不同

只有這種局面會不一樣。亂走 10 萬盤量過，226 盤（0.23%）出現過這種局面。

## 網站現在怎麼判

- chess.js 版本：**1.4.0**（`vendor/chess.js`，網站 `README.md` 第 134 行寫的版本）
- `js/game.js`
  - 第 87 行：`#counts`，局面 → 出現次數
  - 第 328 行 `#repeats()`、第 330–333 行 `#count()`：key 用的是 `this.#chess.hash()`
  - 第 149 行 `claimable()`：出現 3 次可以要求和棋
  - 第 341 行 `#evaluate()`：出現 5 次自動和棋
- `vendor/chess.js`
  - 第 2635–2654 行：兵走兩格時，旁邊有對方的兵就把吃過路兵算進 `hash()`，不看能不能合法吃
  - 第 1887 行起的 `fen()`（吃過路兵在第 1928–1967 行）：會真的試走一次，能合法吃才寫進 FEN
  - 第 2330 行 chess.js 自己的 `isThreefoldRepetition()`：網站沒有用到

所以網站判重複不照 FIDE，是因為 `game.js` 拿 `hash()` 當 key。同一個 chess.js 的 `fen()` 已經是照 FIDE 寫的。

## 新版 chess.js 有沒有修

**沒有。**

- npm 上最新版就是 1.4.0（2025-06-14 發布），跟網站用的一樣。
  來源：`npm view chess.js versions`、https://www.npmjs.com/package/chess.js
- GitHub 主線最新的 commit 是 `d43e668`（2026-08-11）。
  `src/chess.ts` 第 1900–1923 行兵走兩格的邏輯跟 1.4.0 一樣，還是只看旁邊有沒有兵。
  來源：https://github.com/jhlywa/chess.js/blob/master/src/chess.ts
- v1.4.0 之後有 17 個 commit，其中 8 個改到 `src/chess.ts`，沒有一個改到 hash 怎麼算吃過路兵。
  最接近的是 `f2f1fc6`「Fix forceEnpassantSquare for when there is no capturing pawn」，改的是 `fen()` 的參數。
- chess.js 的 GitHub issue 沒有查到：這台機器上的 GitHub API 不能用。

## 兩種改法對照

| | 改法一：`game.js` 用 FEN 當 key | 改法二：改 `vendor/chess.js` |
|---|---|---|
| 做法 | key 從 `hash()` 換成 `fen()` 的前 4 欄（盤面、輪到誰、入堡權、吃過路兵格） | 兵走兩格、讀 FEN、`put`/`remove` 之後，沒有兵能合法吃，就把吃過路兵從 hash 拿掉 |
| 改哪些檔 | `js/game.js` | `vendor/chess.js` |
| 改動行數 | +10 −3 | +34 −0 |
| 系統變簡單還是變複雜 | 差不多：key 來源換一個，第三方程式不動 | 變複雜：第三方程式多一段自己的改動，升級 chess.js 要重做 |
| 網站原有測試 | 150 個全過 | 150 個全過 |
| 加上 `patches/fide.test.js` | 151 個全過（沒改的網站：這個新測試不過） | 151 個全過 |
| 例子局面（見下面） | 第 10 → 第 9 個半回合可要求和棋 | 同左 |
| 跟 python-chess 比對 | 4,000 盤、96 萬個局面的重複次數 0 不一致 | 同左 |
| 速度 | 每走一步多一次 `fen()`：1.37 µs，`hash()` 是 0.04 µs | 產生走法變慢：perft 第 3 局面深度 5 從 681 ms 變 771 ms（+13%），開局和 Kiwipete 差不到 5% |
| perft 數字 | chess.js 沒動 | 開局深度 4、Kiwipete 深度 3、第 3 局面深度 5 都跟原版一樣 |
| chess.js 自己的 `hash()`、`isThreefoldRepetition()` | 照舊，不照 FIDE（網站沒用到） | 也變成照 FIDE |

建議用改法一：只動自己的程式，chess.js 以後照樣可以直接換新版。

### 兩種改法都要決定的事

**1. 協定版本要不要加 1**

新舊版對「這個局面能不能要求和棋」看法不同，只差在被牽制的局面。
如果一方是新版、一方是舊版，新版那方提早要求和棋，舊版會覺得這個事件不合法。
舊版收到之後實際會怎樣，我沒有測。

- 加 1：`js/protocol.js` 第 5 行 `PROTO = 4` 改成 `5`。版本不同時，舊版那方會被提示重新整理（`session.js` 第 398–401 行）。
- 不改：只有更新後那幾分鐘、還有人開著舊網頁、又剛好碰上這種局面才會出事。

`PROTO` 的註解寫「訊息格式一改就加 1」，這次訊息格式沒變，所以要不要加由你決定。

**2. 存檔裡的對局**

改完之後，重複次數只會變多、不會變少：舊規則分開算的兩個局面，新規則併成一個。
4,000 盤裡有 7 盤的重複次數不同，7 盤都是新規則比較多。
所以舊存檔裡已經成立的「要求和棋」照樣成立。

可能出事的只有一種情況：新規則讓「五次重複自動和棋」提早成立，存檔裡之後的棋步就重播不了。
這要同一個被牽制的局面出現 5 次。4,000 盤裡，三次重複和五次重複第一次成立的半回合，改前改後都一樣，沒有一盤提早。

## 改法一怎麼套用

假設網站和 chess-zero 放在同一層（`config.toml` 預設的 `../chess`）。在網站資料夾裡：

```
git apply --check ../chess-zero/patches/site-gamejs-fide.diff
git apply ../chess-zero/patches/site-gamejs-fide.diff
cp -n ../chess-zero/patches/fide.test.js tests/
npm test
```

確認：

- 第一行沒有印任何東西（有印就是網站的 `game.js` 跟查的版本不一樣，先別套）
- `npm test` 最後是 `# pass 151`、`# fail 0`

patch 內容（`patches/site-gamejs-fide.diff`）：

```diff
-  #counts = new Map();   // 局面 hash → 出現次數，用來判斷重複局面（含起始局面）
+  #counts = new Map();   // 局面 key → 出現次數，用來判斷重複局面（含起始局面）
...
-  #repeats() { return this.#counts.get(this.#chess.hash()) ?? 0; }
+  #repeats() { return this.#counts.get(this.#key()) ?? 0; }
+
+  /**
+   * 重複局面的 key（FIDE）：盤面、輪到誰、入堡權、吃過路兵格，也就是 FEN 的前 4 欄。
+   * chess.js 的 fen() 只在真的能合法吃過路兵時才寫那一格（被牽制的兵不算），
+   * 不用 hash()：它只要旁邊有兵就算，不管能不能吃
+   */
+  #key() { return this.#chess.fen().split(' ', 4).join(' '); }

   #count() {
-    const h = this.#chess.hash();
+    const h = this.#key();
```

## 改法二怎麼套用

在網站資料夾裡：

```
git apply --check ../chess-zero/patches/site-chessjs-fide.diff
git apply ../chess-zero/patches/site-chessjs-fide.diff
cp -n ../chess-zero/patches/fide.test.js tests/
npm test
```

確認方式同改法一。這個 patch 加了一個 `_dropIllegalEp()`：
用 `fen()` 已經在用的「試走一次、看國王會不會被將軍」來判斷，在三個地方呼叫：
走完一步（`_makeMove` 最後）、讀 FEN（`load`）、`put`/`remove` 之後（`_updateEnPassantSquare`）。
以後換新版 chess.js，要重新套這個 patch。

## 測試局面

就是 chess-zero `tests/rules.rs` 那個例子：

- FEN：`6n1/8/8/8/k1p4R/8/1P6/4K1N1 w - - 0 1`
- 黑王 a4、黑兵 c4、白城堡 h4。`b2b4` 之後 c4 吃過路兵會讓黑王被將軍，不能吃
- 棋步：`b2b4 g8f6 g1f3 f6g8 f3g1 g8f6 g1f3 f6g8 f3g1 g8f6`

| | 第幾個半回合可以要求三次重複和棋 |
|---|---|
| 現在的網站 | 第 10 個 |
| 改法一、改法二、FIDE | 第 9 個 |
| 對照：黑王改放 h6（`6n1/8/7k/8/8/8/1P6/4K1N1 w - - 0 1`），c4 沒有兵 | 三個版本都是第 9 個 |

`patches/fide.test.js` 測的就是這個：第 8 個半回合還不行，第 9 個半回合可以。

## 網站改完後，chess-zero 要配合改的地方

一個 patch：`patches/chess-zero-fide.diff`。

| 檔案 | 行數 | 改什麼 |
|---|---|---|
| `src/rules.rs` | +4 −31 | `repetition_key` 改用 `legal_ep_square`（FEN 和盤面編碼本來就在用的），刪掉 `chessjs_ep_file` |
| `tests/rules.rs` | +3 −7 | 例子局面改成第 9 個半回合三次重複 |
| `src/bin/randgames.rs` | +2 −2 | 固定局面的棋步少一步（第 9 個半回合就結束） |
| `README.md` | +4 −5 | 規則說明改成照 FIDE |

盤面編碼的重複平面（第 12 個）跟著 `repetition_key` 走，不用另外改。`tools/crosscheck.mjs` 不用改。

**順序：網站先改，再套這個 patch。** chess-zero 要跟網站一樣，只改一邊交叉檢查就會不一致。

在 chess-zero 資料夾裡（`.venv` 要先啟用）：

```
git apply --check patches/chess-zero-fide.diff
git apply patches/chess-zero-fide.diff
cargo test
maturin develop --release
```

然後照 `README.md` 第 6 步重跑交叉檢查（想快就用 `--games 2000`）。

確認：

- `cargo test` 每一段都是 `test result: ok`
- 交叉檢查最後印 `不一致：0 盤`

我在這裡實際跑過的結果（2,000 盤，含 22 個固定局面）：

| chess-zero 套了 patch，對上 | 不一致 |
|---|---|
| 改法一的網站 | 0 盤 |
| 改法二的網站 | 0 盤 |
| 現在的網站（沒改） | 1 盤，就是例子局面：chess-zero 判三次重複，網站還沒 |

最後一列表示：如果只改 chess-zero、忘了改網站，交叉檢查抓得到。

## 怎麼量的

- **跟 FIDE 比**：用 python-chess 2.0.0 當標準。它判重複時，吃過路兵只算能合法吃的（`has_legal_en_passant`）。
  每個局面算「這是第幾次出現」，跟現在的網站、改法一、改法二比。
- **2,000 盤普通亂走**：660,137 個局面，只有 5 個是被牽制的局面，而且都沒有重複，四種算法完全一樣。
  亂走很少碰到這種局面，所以另外做了下面這組。
- **2,000 盤「重複多」的亂走**：85% 的時候挑不動兵、不吃子的走法，最多 150 個半回合。
  四種開局輪流用：標準開局、例子局面、斜向牽制（`6n1/6k1/8/8/3p4/8/4P3/B3K1N1 w - - 0 1`，先走 `e2e4`）、
  一個兵被牽制另一個能吃（`6n1/6k1/8/8/3p1p2/8/4P3/B3K1N1 w - - 0 1`，先走 `e2e4`）。
  共 299,877 個局面、1,000 個被牽制的局面。結果：現在的網站有 7 盤跟 FIDE 不同，改法一、改法二都是 0 盤。
- 改法二另外每一步都檢查兩件事，兩組合計 96 萬個局面都是 0 個錯：
  hash 跟從頭重算的一樣；有吃過路兵格時，FEN 一定也寫了。

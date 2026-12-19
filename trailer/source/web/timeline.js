// 時間軸：畫面（shots）和聲音（audio.mjs）共用這一份，音效才會剛好落在畫面的動作上。
// 120 BPM：一拍 0.5 秒、一小節 2 秒，60 fps 時一拍剛好 30 格。單位都是秒。
export const BEAT = 0.5, BAR = 2;
export const DURATION = 76;

/** 每個鏡頭：[名稱, 開始, 結束] */
export const SHOTS = [
  ['eyes', 0, 2],            // 黑暗中一雙眼睛
  ['alone', 2, 4.5],         // 燈亮：一隻小貓
  ['look', 4.5, 6.5],        // 左看右看
  ['rules', 6.5, 8.5],       // 可以走的格子亮起來
  ['mirror', 8.5, 12],       // 對面亮燈：另一個自己
  ['rain', 12, 14],          // 棋子從天而降
  ['zero', 14, 18],          // 第 0 小時：亂走
  ['many', 18, 24],          // 同時 512 盤
  ['climb', 24, 31],         // 爬上 Elo 的階梯
  ['hush', 31, 32],          // 靜一拍
  ['army', 32, 34],          // 重拍：全部都是貓
  ['p', 34, 35], ['n', 35, 36], ['b', 36, 37], ['r', 37, 38], ['q', 38, 39], ['k', 39, 40],
  ['lobby', 40, 42],         // 大廳：選「強」
  ['play', 42, 46],          // 真的在下
  ['popup', 46, 48],         // 棋盤立起來
  ['sac', 48, 50],           // 棄后
  ['mate', 50, 53],          // 騎士飛撲，將死
  ['result', 53, 54],        // 你被將死了
  ['room', 54, 56],          // 房間碼
  ['friends', 56, 60],       // 兩台裝置對下
  ['emotes', 60, 62],        // 六種表情
  ['rush', 62, 64],          // 快剪
  ['dark', 64, 68],          // 輪到你了
  ['title', 68, 73],         // 片名
  ['gag', 73, 76],           // 貓會把東西推下去
];
export const at = name => SHOTS.find(s => s[0] === name)[1];

/* ─── 開場 ─── */
export const EYES = { open: 0.75, blink: [1.45] };
export const LIGHT_A = 2.0, LIGHT_B = 9.0;
export const HOP_RULES = 7.75;                         // 小貓往前跳一步的時間
export const RULE_DOTS = [6.75, 7.0];                  // 兩個點亮起來
/** 棋子落地：[時間, 格子]。先兩側再中間，最後是兩個國王 */
export const RAIN = (() => {
  const out = [], order = 'ahbgcfde';
  [...order].forEach((f, i) => {
    const t = 12.0 + i * 0.125;
    out.push([t, f + '2'], [t + 0.0625, f + '7']);
  });
  const back = [['a', 13], ['h', 13], ['b', 13.125], ['g', 13.125], ['c', 13.25], ['f', 13.25], ['d', 13.375], ['e', 13.5]];
  for (const [f, t] of back) out.push([t, f + '1'], [t, f + '8']);
  return out;
})();

/* ─── 第 0 小時：#410 的前 16 步，一步 1/4 秒 ─── */
export const ZERO = { id: 410, plies: 16, start: 14, step: 0.25, dur: 0.22 };

/* ─── 階梯：小貓跳上哪一階、什麼時候（索引是第幾次評估，metrics.jsonl） ─── */
export const CLIMB = {
  // [時間, 階]；中間用跳的
  hops: [[24.5, 1], [25.0, 2], [25.5, 3], [26.5, 5], [26.75, 7], [27.0, 10], [28.0, 16], [28.25, 23], [28.5, 31], [28.75, 40], [29.0, 50], [29.25, 60], [29.5, 70], [29.75, 78], [30.0, 85]],
  flags: [[25.5, 3, '弱'], [27.0, 10, '中'], [30.0, 85, '強']],
  promote: 30.5,
};

/* ─── 遊戲實錄：#845。play 的 4 秒播前 34 步，後面交給 3D ─── */
export const PLAY = { from: 42.25 };                     // 第一步出現的時間；之後越來越快，46 秒前走完 39 步
/** 第 i 步（1 起算）在什麼時候出現在畫面上：越來越快 */
export const PLY_AT = (() => { const a = []; let t = PLAY.from; for (let i = 1; i <= 39; i++) { a[i] = t; t += i < 5 ? 0.25 : i < 13 ? 0.125 : 0.0625; } return a; })();
export const TAP_AT = [40.75, 41.25, 41.75];           // 貓掌點：強、白方、開始
export const POP = { rise: 46.4, turn: 47.08 };        // 像素貓站起來、變成立體的
export const NET_PLY = i => 56.0 + i * 0.125;          // 連線對局第 i 步（28 步）
export const YARN = [55.25, 55.95];                    // 毛線球滾過去
export const CARD_AT = { p: 34, n: 35, b: 36, r: 37, q: 38, k: 39 };
export const CUT_AT = [62, 62.25, 62.5, 62.75, 63, 63.125, 63.25, 63.375, 63.5, 63.5625, 63.625, 63.6875, 63.75, 63.8125];
export const GUEST_AT = [69.25, 69.5, 69.75, 70.0, 70.25];              // 貓一隻一隻跳上片名
export const SAC = { q: 48.5, take: 49.25 };           // 39…Qxe2+、40.Qxe2
export const MATE = { jump: 50.5, land: 52.0 };        // 41…Nc2#

export const CODE_AT = [54.5, 54.625, 54.75, 54.875, 55.0, 55.125];   // 房間碼一個字一個字
export const EMOTE_AT = [['happy', 60], ['surprised', 60.25], ['thinking', 60.5], ['crying', 60.75], ['angry', 61], ['love', 61.25]];

/* ─── 結尾 ─── */
export const ARMY_EYES = [64.5, 65.0, 65.25, 65.5, 65.625, 65.75, 65.875, 66];
export const YOUR_TURN = [66.0, 66.5];                 // 「現在，」「輪到你了。」
export const TITLE_DROPS = [68, 68.125, 68.25, 68.5, 68.75, 69.0];      // P 2 P 西 洋 棋
export const GAG = { look: 73.25, push: [73.75, 74.125, 74.5], fall: 74.5, hit: 75.0, stare: 75.1, end: 75.6 };

// 算圖引擎（WebGL2）：一格畫面疊很多張子樣本，每張的時間、鏡頭位置、光源位置都差一點點，平均起來就有
// 動態模糊、景深、柔影、環境光遮蔽和反鋸齒，跟離線算圖一樣的作法。離線輸出，不求即時。
import { lookAt, frustum, ortho, mul4, disk, radical, norm, sub, add, mul, cross, rnd, clamp, dot } from './math.js';

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aNM;
layout(location=2) in vec3 aCol;
layout(location=3) in vec4 iA;
layout(location=4) in vec4 iB;
layout(location=5) in vec4 iC;
layout(location=6) in vec4 iTint;
uniform mat4 uVP;
out vec3 vW; out vec3 vL; out vec3 vC; out vec3 vAx; out vec3 vAy; out vec3 vAz;
flat out vec3 vNL; flat out float vM; flat out vec4 vT;
void main() {
  vec4 p = vec4(aPos, 1.0);
  vW = vec3(dot(iA, p), dot(iB, p), dot(iC, p));
  vAx = vec3(iA.x, iB.x, iC.x); vAy = vec3(iA.y, iB.y, iC.y); vAz = vec3(iA.z, iB.z, iC.z);
  vL = aPos; vNL = aNM.xyz; vM = aNM.w; vC = aCol; vT = iTint;
  gl_Position = uVP * vec4(vW, 1.0);
}`;

const VS_DEPTH = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos;
layout(location=3) in vec4 iA;
layout(location=4) in vec4 iB;
layout(location=5) in vec4 iC;
uniform mat4 uVP;
void main() {
  vec4 p = vec4(aPos, 1.0);
  gl_Position = uVP * vec4(dot(iA, p), dot(iB, p), dot(iC, p), 1.0);
}`;
const FS_DEPTH = `#version 300 es
precision mediump float;
void main() {}`;

const FS = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vW; in vec3 vL; in vec3 vC; in vec3 vAx; in vec3 vAy; in vec3 vAz;
flat in vec3 vNL; flat in float vM; flat in vec4 vT;
uniform vec3 uEye;
uniform vec4 uKeyPos;        // w = 1 點光（聚光燈）、0 平行光（xyz 是往光源的方向）
uniform vec3 uKeyAxis; uniform vec2 uKeyCone; uniform vec3 uKeyCol; uniform float uKeyRef;
uniform mat4 uKeyVP; uniform mat4 uSkyVP;
uniform sampler2DShadow uKeyMap; uniform sampler2DShadow uSkyMap;
uniform float uKeyTexel; uniform float uSkyTexel;
uniform vec3 uSkyDir; uniform vec3 uSkyTop; uniform vec3 uSkyHor; uniform vec3 uGround;
uniform vec3 uRimDir; uniform vec3 uRimCol;
uniform vec3 uFill;
uniform vec4 uFog; uniform vec2 uFogRange;
uniform sampler2D uRefl; uniform vec2 uRes; uniform vec2 uReflJit; uniform float uGloss;
uniform float uPass;         // 0 主畫面、1 倒影
uniform float uVox;          // 體素的稜線強度
out vec4 oCol;

float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float keyShadow(vec3 p, vec3 n) {
  vec4 q = uKeyVP * vec4(p + n * uKeyTexel * 1.6, 1.0);
  vec3 s = q.xyz / q.w * 0.5 + 0.5;
  if (q.w <= 0.0 || any(lessThan(s, vec3(0.0))) || any(greaterThan(s, vec3(1.0)))) return 1.0;
  return texture(uKeyMap, vec3(s.xy, s.z - 0.0004));
}
float skyShadow(vec3 p, vec3 n) {
  vec4 q = uSkyVP * vec4(p + n * uSkyTexel * 1.6, 1.0);
  vec3 s = q.xyz * 0.5 + 0.5;
  if (any(lessThan(s, vec3(0.0))) || any(greaterThan(s, vec3(1.0)))) return 1.0;
  return texture(uSkyMap, vec3(s.xy, s.z - 0.0006));
}
float ggx(float nh, float a) { float a2 = a * a; float d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (3.14159 * d * d + 1e-5); }

void main() {
  int mat = int(vM + 0.5);
  vec3 ax = normalize(vAx), ay = normalize(vAy), az = normalize(vAz);
  vec3 nl = vNL;
  vec3 alb = pow(vC, vec3(2.2)) * vT.rgb;
  float emissive = vT.a;

  // 體素的稜線：靠近格線的地方把法線往外翻一點，像一顆一顆倒了角的方塊
  bool tile = mat == 7;
  if (!tile && mat != 9 && uVox > 0.0) {
    vec3 f = fract(vL + 1e-4) - 0.5;
    vec3 w = fwidth(vL) + 1e-5;
    vec3 t = 1.0 - abs(vNL);
    float px = max(max(w.x * t.x, w.y * t.y), w.z * t.z);
    float fade = uVox * smoothstep(0.42, 0.12, px);
    vec3 edge = smoothstep(vec3(0.39), vec3(0.5), abs(f)) * t;
    nl = normalize(vNL + sign(f) * edge * 0.5 * fade);
    alb *= 1.0 - 0.10 * fade * clamp(edge.x + edge.y + edge.z, 0.0, 1.0);
    vec3 cell = floor(vL - vNL * 0.5);
    alb *= 1.0 + (hash(cell + 17.0) - 0.5) * (mat == 4 ? 0.07 : 0.11);
  }
  vec3 N = normalize(ax * nl.x + ay * nl.y + az * nl.z);
  vec3 Ng = normalize(ax * vNL.x + ay * vNL.y + az * vNL.z);
  vec3 V = normalize(uEye - vW);

  float rough = 0.75, spec = 0.02;
  vec3 f0 = vec3(0.03);
  float metal = 0.0;
  if (mat == 1) { rough = 0.3; metal = 0.62; f0 = alb; }
  else if (mat == 2) { rough = 0.12; f0 = vec3(0.08); }
  else if (mat == 3) { rough = 0.1; f0 = vec3(0.06); }
  else if (mat == 6) { rough = 0.55; f0 = vec3(0.04); }
  else if (tile) { rough = 0.32; f0 = vec3(0.04); }

  // 主光
  vec3 L; float att = 1.0;
  if (uKeyPos.w > 0.5) {
    vec3 d = uKeyPos.xyz - vW; float r = length(d); L = d / r;
    att = (uKeyRef * uKeyRef) / (r * r) * smoothstep(uKeyCone.y, uKeyCone.x, dot(-L, uKeyAxis));
  } else L = uKeyPos.xyz;
  float sh = att > 0.0 ? keyShadow(vW, Ng) : 0.0;
  float nd = max(dot(N, L), 0.0) * step(0.0, dot(Ng, L) + 0.02);
  vec3 key = uKeyCol * att * sh;
  vec3 col = alb * (1.0 - metal) * key * nd;
  vec3 H = normalize(L + V);
  vec3 F = f0 + (1.0 - f0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  col += key * nd * F * ggx(max(dot(N, H), 0.0), rough * rough) * 0.25;

  // 天空光：每個子樣本只取一個方向、各做一張陰影圖，平均起來就是環境光遮蔽
  float nsky = max(dot(N, uSkyDir), 0.0);
  vec3 sky = mix(uSkyHor, uSkyTop, clamp(uSkyDir.y, 0.0, 1.0));
  float ssh = nsky > 0.0 ? skyShadow(vW, Ng) : 0.0;
  col += alb * (1.0 - metal) * sky * 2.0 * nsky * ssh;
  col += alb * (1.0 - metal) * uGround * (0.5 - 0.5 * N.y);
  col += alb * (1.0 - metal) * uFill;

  // 輪廓光
  float nr = max(dot(N, uRimDir), 0.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  if (!tile) col += uRimCol * (alb * nr + fres * nr * 0.35);

  // 金屬、寶石、眼睛反射一個簡單的環境
  if (metal > 0.5 || mat == 2 || mat == 3) {
    vec3 R = reflect(-V, N);
    vec3 env = mix(uGround, mix(uSkyHor, uSkyTop, clamp(R.y, 0.0, 1.0)), smoothstep(-0.2, 0.15, R.y));
    env += uKeyCol * smoothstep(0.75, 1.0, dot(R, L)) * 0.9 + uRimCol * smoothstep(0.6, 1.0, dot(R, uRimDir)) * 0.8;
    vec3 Fr = f0 + (1.0 - f0) * pow(1.0 - max(dot(N, V), 0.0), 5.0);
    col += env * Fr * (metal > 0.5 ? 1.3 : 0.6);
  }

  // 棋盤：平滑的表面，映出上面的貓
  if (tile && uPass < 0.5 && Ng.y > 0.5) {
    vec2 uv = gl_FragCoord.xy / uRes + uReflJit;
    vec3 r = texture(uRefl, uv).rgb;
    float fr = 0.05 + 0.95 * pow(1.0 - max(dot(Ng, V), 0.0), 4.0);
    col = mix(col, r, clamp(fr * uGloss, 0.0, 0.85));
  }
  col += alb * emissive;
  if (mat == 9) col = alb * max(emissive, 1.0);

  // 霧：遠處淡進背景
  float dist = length(uEye - vW);
  float fog = clamp((dist - uFogRange.x) / (uFogRange.y - uFogRange.x), 0.0, 1.0);
  col = mix(col, uFog.rgb, fog * fog * uFog.a);
  oCol = vec4(col, 1.0);
}`;

const VS_FULL = `#version 300 es
precision highp float;
out vec2 vUV;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUV = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const FS_BG = `#version 300 es
precision highp float;
in vec2 vUV; out vec4 oCol;
uniform vec3 uTop; uniform vec3 uBot; uniform vec4 uGlow; uniform vec3 uGlowCol; uniform float uAspect;
void main() {
  vec3 c = mix(uBot, uTop, smoothstep(0.0, 1.0, vUV.y));
  vec2 d = (vUV - uGlow.xy) * vec2(uAspect, 1.0);
  c += uGlowCol * uGlow.w * exp(-dot(d, d) / (uGlow.z * uGlow.z));
  oCol = vec4(c, 1.0);
}`;

// 貼圖的平面（遊戲畫面）：自己發光，圓角
const VS_QUAD = `#version 300 es
precision highp float;
uniform mat4 uVP; uniform vec4 uA, uB, uC; uniform vec4 uRect;
out vec2 vUV; out vec3 vW;
void main() {
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vUV = mix(uRect.xy, uRect.zw, vec2(p.x, 1.0 - p.y));
  vec4 q = vec4(p.x - 0.5, p.y - 0.5, 0.0, 1.0);
  vW = vec3(dot(uA, q), dot(uB, q), dot(uC, q));
  gl_Position = uVP * vec4(vW, 1.0);
}`;
const FS_QUAD = `#version 300 es
precision highp float;
in vec2 vUV; in vec3 vW; out vec4 oCol;
uniform sampler2D uTex; uniform sampler2D uTexB; uniform float uMix; uniform float uGain; uniform vec4 uRect; uniform vec3 uSize; // 寬、高、圓角（世界單位）
uniform vec3 uTintQ; uniform float uExact;
// 色調映射的反函數：介面截圖經過最後的調色之後，還是原本的顏色
vec3 invTone(vec3 y) { y = min(y, 0.985); vec3 a = 2.51 - 2.43 * y, b = 0.03 - 0.59 * y, c = -0.14 * y; return (-b + sqrt(b * b - 4.0 * a * c)) / (2.0 * a) / 0.72; }
void main() {
  vec2 t = (vUV - uRect.xy) / (uRect.zw - uRect.xy);
  vec2 p = abs(t - 0.5) * uSize.xy - (uSize.xy * 0.5 - uSize.z);
  float d = length(max(p, 0.0)) + min(max(p.x, p.y), 0.0) - uSize.z;
  if (d > 0.0) discard;
  vec4 a = texture(uTex, vUV);
  if (uMix > 0.0) a = mix(a, texture(uTexB, vUV), uMix);
  if (a.a < 0.02) discard;
  vec3 l = pow(a.rgb, vec3(2.2));
  oCol = vec4((uExact > 0.5 ? invTone(l * uGain * uTintQ) : l * uGain * uTintQ), 1.0);
}`;

const FS_ADD = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec2 vUV; out vec4 oCol;
uniform sampler2D uCol; uniform sampler2D uDepth; uniform sampler2DShadow uKeyMap;
uniform mat4 uInvVP; uniform mat4 uKeyVP; uniform vec3 uEye; uniform vec4 uKeyPos; uniform vec3 uKeyAxis; uniform vec2 uKeyCone; uniform vec3 uKeyCol; uniform float uKeyRef;
uniform float uVol; uniform float uStep; uniform float uMax; uniform vec3 uVolCol;
float h2(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec3 c = texture(uCol, vUV).rgb;
  if (uVol > 0.0) {
    float z = texture(uDepth, vUV).r;
    vec4 q = uInvVP * vec4(vUV * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
    vec3 p = q.xyz / q.w;
    vec3 d = p - uEye; float far = min(length(d), uMax); d = normalize(d);
    float t = far * fract(uStep + h2(gl_FragCoord.xy));     // 每個子樣本走一步，平均起來就是沿著視線積分
    vec3 s = uEye + d * t;
    vec3 l = uKeyPos.xyz - s; float r = length(l); l /= r;
    float cone = smoothstep(uKeyCone.y, uKeyCone.x, dot(-l, uKeyAxis));
    if (cone > 0.0) {
      vec4 k = uKeyVP * vec4(s, 1.0); vec3 m = k.xyz / k.w * 0.5 + 0.5;
      float sh = texture(uKeyMap, vec3(m.xy, m.z - 0.0005));
      c += uVolCol * cone * sh * (uKeyRef * uKeyRef) / (r * r) * uVol * far;
    }
  }
  oCol = vec4(min(c, vec3(60.0)), 1.0);
}`;

const FS_DOWN = `#version 300 es
precision highp float;
in vec2 vUV; out vec4 oCol; uniform sampler2D uTex; uniform vec2 uPx; uniform float uScale; uniform float uFirst;
vec3 s(vec2 o) { vec3 c = texture(uTex, vUV + o * uPx).rgb * uScale; return uFirst > 0.5 ? c / (1.0 + max(c.r, max(c.g, c.b)) * 0.08) : c; }
void main() {
  vec3 c = s(vec2(0)) * 0.125;
  c += (s(vec2(-2,2)) + s(vec2(2,2)) + s(vec2(-2,-2)) + s(vec2(2,-2))) * 0.03125;
  c += (s(vec2(0,2)) + s(vec2(0,-2)) + s(vec2(-2,0)) + s(vec2(2,0))) * 0.0625;
  c += (s(vec2(-1,1)) + s(vec2(1,1)) + s(vec2(-1,-1)) + s(vec2(1,-1))) * 0.125;
  oCol = vec4(c, 1.0);
}`;
const FS_UP = `#version 300 es
precision highp float;
in vec2 vUV; out vec4 oCol; uniform sampler2D uTex; uniform sampler2D uBase; uniform vec2 uPx; uniform float uMixUp;
vec3 s(vec2 o) { return texture(uTex, vUV + o * uPx).rgb; }
void main() {
  vec3 c = s(vec2(0)) * 4.0 + (s(vec2(1,0)) + s(vec2(-1,0)) + s(vec2(0,1)) + s(vec2(0,-1))) * 2.0 + s(vec2(1,1)) + s(vec2(-1,1)) + s(vec2(1,-1)) + s(vec2(-1,-1));
  oCol = vec4(mix(texture(uBase, vUV).rgb, c / 16.0, uMixUp), 1.0);
}`;

const FS_FINAL = `#version 300 es
precision highp float;
in vec2 vUV; out vec4 oCol;
uniform sampler2D uAcc; uniform sampler2D uBloom; uniform sampler2D uText;
uniform float uInv, uExposure, uBloomAmt, uVig, uGrain, uSeed, uFade, uSat, uCA, uContrast; uniform vec3 uTint; uniform vec4 uFlash; uniform vec3 uFadeCol;
uniform vec2 uRes; uniform float uTextShadow;
uniform vec4 uBars;
float h(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
vec3 tone(vec3 x) {   // ACES（Narkowicz 的近似），暗部多留一點
  x *= 0.72;
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 fetch(vec2 uv) { return texture(uAcc, uv).rgb * uInv; }
void main() {
  vec2 uv = vec2(vUV.x, 1.0 - vUV.y);      // 上下翻：讀回去的第一列就是最上面那列
  vec2 c = uv - 0.5;
  vec3 col;
  if (uCA > 0.0) { vec2 o = c * dot(c, c) * uCA; col = vec3(fetch(uv + o).r, fetch(uv).g, fetch(uv - o).b); }
  else col = fetch(uv);
  vec3 b = texture(uBloom, uv).rgb;
  col = mix(col, b, uBloomAmt);
  col *= uExposure * uTint;
  float v = dot(c * vec2(1.05, 1.0), c * vec2(1.05, 1.0));
  col *= mix(1.0, smoothstep(0.75, 0.12, v), uVig);
  col = tone(col);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast);
  col = pow(col, vec3(1.0 / 2.2));
  col = mix(col, uFadeCol, uFade);
  vec4 t = texture(uText, vUV);
  col = col * (1.0 - t.a) + t.rgb;
  col = mix(col, uFlash.rgb, uFlash.a);
  float g = h(vec3(gl_FragCoord.xy, uSeed)) + h(vec3(gl_FragCoord.yx + 91.7, uSeed + 3.1)) - 1.0;
  col += g * uGrain * (0.35 + 0.65 * (1.0 - abs(l * 2.0 - 1.0)));
  col += (h(vec3(gl_FragCoord.xy, uSeed + 7.0)) - 0.5) / 255.0;
  oCol = vec4(col, 1.0);
}`;

const IDENT16 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** 反矩陣（4×4，直行優先） */
function inv4(m) {
  const a = Array.from(m), o = Array.from(IDENT16);
  const A = (r, c) => c * 4 + r;
  for (let i = 0; i < 4; i++) {
    let p = i;
    for (let r = i + 1; r < 4; r++) if (Math.abs(a[A(r, i)]) > Math.abs(a[A(p, i)])) p = r;
    if (p !== i) for (let c = 0; c < 4; c++) {
      [a[A(i, c)], a[A(p, c)]] = [a[A(p, c)], a[A(i, c)]];
      [o[A(i, c)], o[A(p, c)]] = [o[A(p, c)], o[A(i, c)]];
    }
    const d = 1 / a[A(i, i)];
    for (let c = 0; c < 4; c++) { a[A(i, c)] *= d; o[A(i, c)] *= d; }
    for (let r = 0; r < 4; r++) if (r !== i) {
      const f = a[A(r, i)];
      for (let c = 0; c < 4; c++) { a[A(r, c)] -= f * a[A(i, c)]; o[A(r, c)] -= f * o[A(i, c)]; }
    }
  }
  return new Float32Array(o);
}

/** 一個子樣本要畫的東西。add() 收 3×4 矩陣；shadow: false 不投影子（灰塵、發光的東西） */
export class Scene {
  constructor() {
    this.lists = new Map();
    this.quads = [];
  }
  add(mesh, m, tint = [1, 1, 1], emissive = 0, shadow = true) {
    const k = shadow ? mesh : `${mesh}|ns`;
    let l = this.lists.get(k);
    if (!l) this.lists.set(k, l = { mesh, shadow, data: [] });
    l.data.push(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], tint[0], tint[1], tint[2], emissive);
    return this;
  }
  /** 很多個（遠景的棋盤）：data 是排好的 Float32Array，每個 16 個數 */
  bulk(mesh, data, count, shadow = true) {
    this.lists.set(`${mesh}|bulk${this.lists.size}`, { mesh, shadow, data, count });
    return this;
  }
  /** 貼圖平面：m 把單位正方形（中心在原點、朝 +z）擺進世界 */
  quad(tex, m, { w = 1, h = 1, radius = 0, gain = 1, rect = [0, 0, 1, 1], texB = null, mix = 0, tint = [1, 1, 1], reflect = true, exact = false } = {}) {
    this.quads.push({ tex, m, size: [w, h, radius], gain, rect, texB, mix, tint, reflect, exact });
    return this;
  }
}

export class Engine {
  constructor(canvas, W, H) {
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    for (const e of ['EXT_color_buffer_float', 'EXT_float_blend', 'OES_texture_float_linear']) if (!gl.getExtension(e)) throw new Error(`顯卡不支援 ${e}`);
    this.W = W; this.H = H;
    this.meshes = new Map();
    this.textures = new Map();
    this.prog = {};
    for (const [k, vs, fs] of [['main', VS, FS], ['depth', VS_DEPTH, FS_DEPTH], ['bg', VS_FULL, FS_BG], ['quad', VS_QUAD, FS_QUAD], ['add', VS_FULL, FS_ADD],
      ['down', VS_FULL, FS_DOWN], ['up', VS_FULL, FS_UP], ['final', VS_FULL, FS_FINAL]]) this.prog[k] = this.#program(vs, fs);
    this.empty = gl.createVertexArray();
    this.SK = 4096; this.SS = 2048;
    this.keyMap = this.#depthTarget(this.SK);
    this.skyMap = this.#depthTarget(this.SS);
    this.main = this.#target(W, H, gl.RGBA16F, gl.HALF_FLOAT, true);
    this.refl = this.#target(W >> 1, H >> 1, gl.RGBA16F, gl.HALF_FLOAT, true);
    this.acc = this.#target(W, H, gl.RGBA32F, gl.FLOAT, false);
    this.out = this.#target(W, H, gl.RGBA8, gl.UNSIGNED_BYTE, false);
    this.mips = [];
    for (let i = 0, w = W, h = H; i < 7; i++) {
      w = Math.max(2, w >> 1); h = Math.max(2, h >> 1);
      this.mips.push({ a: this.#target(w, h, gl.RGBA16F, gl.HALF_FLOAT, false), b: this.#target(w, h, gl.RGBA16F, gl.HALF_FLOAT, false), w, h });
    }
    this.text = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.text);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.#texParams(gl.LINEAR);
    this.ibuf = gl.createBuffer();
    this.icap = 0;
    this.scratch = new Float32Array(16 * 4096);
  }

  #program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }
  #texParams(f, wrap) {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap ?? gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap ?? gl.CLAMP_TO_EDGE);
  }
  #target(w, h, fmt, type, depth) {
    const gl = this.gl, tex = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, type, null);
    this.#texParams(gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    let dt = null;
    if (depth) {
      dt = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, dt);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, w, h, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
      this.#texParams(gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, dt, 0);
    }
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer 不完整');
    return { tex, fbo, depth: dt, w, h };
  }
  #depthTarget(s) {
    const gl = this.gl, tex = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT32F, s, s, 0, gl.DEPTH_COMPONENT, gl.FLOAT, null);
    this.#texParams(gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo, w: s, h: s };
  }

  /** 登記一個模型（models.js 的 greedy／boxMesh 給的） */
  mesh(name, { verts, idx }) {
    const gl = this.gl, vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 40, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 40, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 40, 28);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    for (let i = 3; i < 7; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribDivisor(i, 1); }
    gl.bindVertexArray(null);
    this.meshes.set(name, { vao, n: idx.length });
  }
  /** 貼圖：圖片或 canvas。pixel = true 用最近點取樣，放大還是清楚的方格 */
  texture(name, src, { pixel = false, mip = true } = {}) {
    const gl = this.gl, t = this.textures.get(name)?.t ?? gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.#texParams(pixel ? gl.NEAREST : gl.LINEAR);
    if (mip && !pixel) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    }
    this.textures.set(name, { t, w: src.width, h: src.height });
  }

  /** 把一個子樣本的實例資料整批送進顯卡，記下每個模型從哪裡開始 */
  #upload(scene) {
    const gl = this.gl;
    let total = 0;
    for (const l of scene.lists.values()) total += l.count ? l.count * 16 : l.data.length;
    if (total > this.scratch.length) this.scratch = new Float32Array(Math.ceil(total * 1.3));
    let off = 0;
    const draws = [];
    for (const l of scene.lists.values()) {
      const n = l.count ?? l.data.length / 16;
      if (!n) continue;
      const m = this.meshes.get(l.mesh);
      if (!m) throw new Error(`沒有模型 ${l.mesh}`);
      if (l.count) this.scratch.set(l.data.subarray(0, l.count * 16), off);
      else this.scratch.set(l.data, off);
      draws.push({ m, off: off * 4, n, shadow: l.shadow });
      off += n * 16;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibuf);
    if (!total) return draws;                                        // 長度 0 會被當成整個陣列
    if (total * 4 > this.icap) this.icap = Math.ceil(total * 4 * 1.3);
    gl.bufferData(gl.ARRAY_BUFFER, this.icap, gl.DYNAMIC_DRAW);       // 每次換一塊新的，不用等顯卡用完舊的
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.scratch, 0, total);
    return draws;
  }
  #draw(draws, shadowOnly) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ibuf);
    for (const d of draws) {
      if (shadowOnly && !d.shadow) continue;
      gl.bindVertexArray(d.m.vao);
      for (let i = 0; i < 4; i++) gl.vertexAttribPointer(3 + i, 4, gl.FLOAT, false, 64, d.off + i * 16);
      gl.drawElementsInstanced(gl.TRIANGLES, d.m.n, gl.UNSIGNED_INT, 0, d.n);
    }
    gl.bindVertexArray(null);
  }
  #full(prog) {
    this.gl.useProgram(prog.p);
    this.gl.bindVertexArray(this.empty);
  }
  #bind(unit, tex, loc) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(loc, unit);
  }

  /**
   * 算一格。shot(t) 回傳那個時間的 { scene, cam, key, sky, rim, fog, bg, gloss, post }；
   * samples 是子樣本數、shutter 是快門開多久（秒）
   */
  render(shot, t, { samples = 64, shutter = 1 / 120, seed = 0, text = null } = {}) {
    const gl = this.gl, { W, H } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc.fbo);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    let post = null;
    for (let s = 0; s < samples; s++) {
      const ts = t + shutter * ((s + 0.5) / samples);
      const f = shot(ts, s, samples);
      post = f.post ?? {};
      this.#sample(f, s, samples);
    }
    this.#post(samples, post, seed, text);
  }

  #sample(f, s, n) {
    const gl = this.gl, { W, H } = this, { cam, key, sky } = f;
    // 時間、鏡頭、光源、天空各用不同的順序，才不會互相對齊出條紋
    const jx = radical(s + 1, 2) - 0.5, jy = radical(s + 1, 3) - 0.5;
    const perm = (s * 37 + 11) % n, perm2 = (s * 23 + 5) % n;
    const [lx, ly] = disk(perm, n);
    const basis = lookAt(cam.pos, cam.target, cam.up);
    const ap = cam.aperture ?? 0;
    const eye = add(cam.pos, add(mul(basis.right, lx * ap), mul(basis.up, ly * ap)));
    const focus = cam.focus ?? Math.hypot(...sub(cam.target, cam.pos));
    const near = cam.near ?? 1, far = cam.far ?? 6000;
    const hh = near * Math.tan((cam.fov ?? 30) * Math.PI / 360), hw = hh * W / H;
    const sx = -lx * ap * near / focus + (cam.shiftX ?? 0) * hw * 2, sy = -ly * ap * near / focus + (cam.shiftY ?? 0) * hh * 2;
    const ox = jx / W * 2 * hw, oy = jy / H * 2 * hh;
    const proj = frustum(-hw + sx + ox, hw + sx + ox, -hh + sy + oy, hh + sy + oy, near, far);
    const V = new Float32Array(basis.m);
    const r = basis.right, u = basis.up, w = basis.fwd;
    V[12] = -dot(r, eye); V[13] = -dot(u, eye); V[14] = dot(w, eye);
    const VP = mul4(proj, V);

    const draws = this.#upload(f.scene);

    // 主光的陰影圖
    const [kx, ky] = disk(perm2, n, 0.7);
    let keyVP, keyPos, keyAxis, keyTexel;
    if (key.pos) {
      const kb = lookAt(key.pos, key.target, Math.abs(norm(sub(key.target, key.pos))[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0]);
      const p = add(key.pos, add(mul(kb.right, kx * key.radius), mul(kb.up, ky * key.radius)));
      const b = lookAt(p, key.target, Math.abs(norm(sub(key.target, p))[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0]);
      const d = Math.hypot(...sub(key.target, key.pos));
      const kn = key.near ?? d * 0.15, kf = key.far ?? d * 2.2, kh = kn * Math.tan((key.outer + 1.5) * Math.PI / 180);
      keyVP = mul4(frustum(-kh, kh, -kh, kh, kn, kf), b.m);
      keyPos = [...p, 1];
      keyAxis = b.fwd;
      keyTexel = 2 * d * Math.tan((key.outer + 1.5) * Math.PI / 180) / this.SK;
    } else {
      const c = key.center ?? [0, 0, 0], R = key.size ?? 200, dir = norm(key.dir);
      const kb = lookAt(add(c, mul(dir, R * 3)), c, Math.abs(dir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0]);
      const dj = norm(add(dir, add(mul(kb.right, kx * key.radius), mul(kb.up, ky * key.radius))));
      const b = lookAt(add(c, mul(dj, R * 3)), c, Math.abs(dj[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0]);
      keyVP = mul4(ortho(-R, R, -R, R, R * 0.5, R * 6), b.m);
      keyPos = [...dj, 0];
      keyAxis = [0, -1, 0];
      keyTexel = 2 * R / this.SK;
    }
    // 天空光的陰影圖：方向在上半球均勻分布
    const q1 = (perm + 0.5) / n, q2 = radical(perm + 1, 2);
    const cz = 1 - q1 * 0.985, sz = Math.sqrt(1 - cz * cz), ph = q2 * Math.PI * 2;
    const sdir = [sz * Math.cos(ph), cz, sz * Math.sin(ph)];
    const sc = sky.center ?? [0, 0, 0], SR = sky.size ?? 160;
    const sb = lookAt(add(sc, mul(sdir, SR * 3)), sc, Math.abs(sdir[1]) > 0.98 ? [0, 0, 1] : [0, 1, 0]);
    const skyVP = mul4(ortho(-SR, SR, -SR, SR, SR * 0.5, SR * 6), sb.m);

    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.CULL_FACE);
    gl.useProgram(this.prog.depth.p);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    for (const [target, vp] of [[this.keyMap, keyVP], [this.skyMap, skyVP]]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(this.prog.depth.u.uVP, false, vp);
      this.#draw(draws, true);
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);

    const common = pass => {
      const { u } = this.prog.main;
      gl.useProgram(this.prog.main.p);
      gl.uniform3fv(u.uEye, eye);
      gl.uniform4fv(u.uKeyPos, keyPos);
      gl.uniform3fv(u.uKeyAxis, keyAxis);
      gl.uniform2f(u.uKeyCone, Math.cos((key.inner ?? 20) * Math.PI / 180), Math.cos((key.outer ?? 30) * Math.PI / 180));
      gl.uniform3fv(u.uKeyCol, mul(key.color, key.intensity));
      gl.uniform1f(u.uKeyRef, key.pos ? Math.hypot(...sub(key.target, key.pos)) : 1);
      gl.uniformMatrix4fv(u.uKeyVP, false, keyVP);
      gl.uniformMatrix4fv(u.uSkyVP, false, skyVP);
      gl.uniform1f(u.uKeyTexel, keyTexel);
      gl.uniform1f(u.uSkyTexel, 2 * SR / this.SS);
      gl.uniform3fv(u.uSkyDir, sdir);
      gl.uniform3fv(u.uSkyTop, sky.top);
      gl.uniform3fv(u.uSkyHor, sky.horizon);
      gl.uniform3fv(u.uGround, sky.ground);
      gl.uniform3fv(u.uFill, sky.fill ?? [0, 0, 0]);
      gl.uniform3fv(u.uRimDir, norm(f.rim?.dir ?? [0, 1, -1]));
      gl.uniform3fv(u.uRimCol, f.rim ? mul(f.rim.color, f.rim.intensity ?? 1) : [0, 0, 0]);
      gl.uniform4fv(u.uFog, [...(f.fog?.color ?? [0, 0, 0]), f.fog?.amount ?? 0]);
      gl.uniform2fv(u.uFogRange, f.fog?.range ?? [1e6, 2e6]);
      gl.uniform2f(u.uRes, W, H);
      const gj = disk((s * 13 + 3) % n, n, 2.1), gr = f.glossBlur ?? 0.006;
      gl.uniform2f(u.uReflJit, gj[0] * gr * H / W, gj[1] * gr);
      gl.uniform1f(u.uGloss, f.gloss ?? 0);
      gl.uniform1f(u.uPass, pass);
      gl.uniform1f(u.uVox, f.vox ?? 1);
      this.#bind(0, this.keyMap.tex, u.uKeyMap);
      this.#bind(1, this.skyMap.tex, u.uSkyMap);
      this.#bind(2, pass ? this.mips[6].a.tex : this.refl.tex, u.uRefl);
    };
    const background = (flip) => {
      const { u } = this.prog.bg;
      this.#full(this.prog.bg);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      const bg = f.bg ?? { top: [0, 0, 0], bottom: [0, 0, 0] };
      gl.uniform3fv(u.uTop, flip ? bg.bottom : bg.top);
      gl.uniform3fv(u.uBot, flip ? bg.top : bg.bottom);
      const g = bg.glow ?? { x: 0.5, y: 0.5, r: 0.4, color: [0, 0, 0], amount: 0 };
      gl.uniform4f(u.uGlow, g.x, flip ? 1 - g.y : g.y, g.r, g.amount);
      gl.uniform3fv(u.uGlowCol, g.color);
      gl.uniform1f(u.uAspect, W / H);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.enable(gl.DEPTH_TEST);
    };
    const quads = (vp, mirror) => {
      if (!f.scene.quads.length) return;
      const { u } = this.prog.quad;
      gl.useProgram(this.prog.quad.p);
      gl.bindVertexArray(this.empty);
      gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(u.uVP, false, vp);
      for (const q of f.scene.quads) {
        if (mirror && !q.reflect) continue;
        const m = q.m, T = this.textures.get(q.tex);
        if (!T) throw new Error(`沒有貼圖 ${q.tex}`);
        gl.uniform4f(u.uA, m[0], m[1], m[2], m[3]);
        gl.uniform4f(u.uB, m[4], m[5], m[6], m[7]);
        gl.uniform4f(u.uC, m[8], m[9], m[10], m[11]);
        gl.uniform4fv(u.uRect, q.rect);
        gl.uniform3fv(u.uSize, q.size);
        gl.uniform1f(u.uGain, q.gain);
        gl.uniform3fv(u.uTintQ, q.tint);
        gl.uniform1f(u.uExact, q.exact ? 1 : 0);
        gl.uniform1f(u.uMix, q.texB ? q.mix : 0);
        this.#bind(3, T.t, u.uTex);
        this.#bind(4, (q.texB ? this.textures.get(q.texB) : T).t, u.uTexB);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.enable(gl.CULL_FACE);
    };

    // 倒影：把鏡頭對棋盤表面（y = 0）做鏡像再畫一次
    if (f.gloss > 0) {
      const M = new Float32Array(IDENT16);
      M[5] = -1;
      const rvp = mul4(VP, M);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.refl.fbo);
      gl.viewport(0, 0, this.refl.w, this.refl.h);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      background(true);
      gl.enable(gl.CULL_FACE);
      gl.frontFace(gl.CW);
      common(1);
      gl.uniformMatrix4fv(this.prog.main.u.uVP, false, rvp);
      this.#draw(draws.filter(d => !d.m.floor), false);
      gl.frontFace(gl.CCW);
      quads(rvp, true);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.main.fbo);
    gl.viewport(0, 0, W, H);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    background(false);
    gl.enable(gl.CULL_FACE);
    common(0);
    gl.uniformMatrix4fv(this.prog.main.u.uVP, false, VP);
    this.#draw(draws, false);
    quads(VP, false);

    // 加進累積的畫面，順便沿著視線走一步算光束
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc.fbo);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const { u: a } = this.prog.add;
    this.#full(this.prog.add);
    gl.uniformMatrix4fv(a.uInvVP, false, inv4(VP));
    gl.uniformMatrix4fv(a.uKeyVP, false, keyVP);
    gl.uniform3fv(a.uEye, eye);
    gl.uniform4fv(a.uKeyPos, keyPos);
    gl.uniform3fv(a.uKeyAxis, keyAxis);
    gl.uniform2f(a.uKeyCone, Math.cos((key.inner ?? 20) * Math.PI / 180), Math.cos((key.outer ?? 30) * Math.PI / 180));
    gl.uniform3fv(a.uKeyCol, mul(key.color, key.intensity));
    gl.uniform1f(a.uKeyRef, key.pos ? Math.hypot(...sub(key.target, key.pos)) : 1);
    gl.uniform1f(a.uVol, key.pos ? (key.volume ?? 0) : 0);
    gl.uniform1f(a.uStep, s / n);
    gl.uniform3fv(a.uVolCol, mul(key.volColor ?? key.color, key.intensity));
    gl.uniform1f(a.uMax, key.volumeMax ?? 1200);
    this.#bind(0, this.main.tex, a.uCol);
    this.#bind(1, this.main.depth, a.uDepth);
    this.#bind(2, this.keyMap.tex, a.uKeyMap);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND);
  }

  #post(n, p, seed, text) {
    const gl = this.gl, { W, H } = this;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    // 光暈：一層一層縮小再放大疊回來
    const { u: d } = this.prog.down;
    this.#full(this.prog.down);
    let src = this.acc.tex, w = W, h = H;
    this.mips.forEach((m, i) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.a.fbo);
      gl.viewport(0, 0, m.w, m.h);
      this.#bind(0, src, d.uTex);
      gl.uniform2f(d.uPx, 1 / w, 1 / h);
      gl.uniform1f(d.uScale, i ? 1 : 1 / n);
      gl.uniform1f(d.uFirst, i ? 0 : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      src = m.a.tex; w = m.w; h = m.h;
    });
    const { u: up } = this.prog.up;
    this.#full(this.prog.up);
    for (let i = this.mips.length - 2; i >= 0; i--) {
      const m = this.mips[i], below = this.mips[i + 1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, m.b.fbo);
      gl.viewport(0, 0, m.w, m.h);
      this.#bind(0, i === this.mips.length - 2 ? below.a.tex : below.b.tex, up.uTex);
      this.#bind(1, m.a.tex, up.uBase);
      gl.uniform2f(up.uPx, 1 / below.w, 1 / below.h);
      gl.uniform1f(up.uMixUp, p.bloomSpread ?? 0.62);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (text) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.text);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, text);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    }
    const { u } = this.prog.final;
    this.#full(this.prog.final);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.out.fbo);
    gl.viewport(0, 0, W, H);
    this.#bind(0, this.acc.tex, u.uAcc);
    this.#bind(1, this.mips[0].b.tex, u.uBloom);
    this.#bind(2, this.text, u.uText);
    gl.uniform1f(u.uInv, 1 / n);
    gl.uniform1f(u.uExposure, p.exposure ?? 1);
    gl.uniform1f(u.uBloomAmt, p.bloom ?? 0.1);
    gl.uniform1f(u.uVig, p.vignette ?? 0.5);
    gl.uniform1f(u.uGrain, p.grain ?? 0.018);
    gl.uniform1f(u.uSeed, (seed * 7.13) % 997);
    gl.uniform1f(u.uFade, clamp(p.fade ?? 0));
    gl.uniform3fv(u.uFadeCol, p.fadeColor ?? [0, 0, 0]);
    gl.uniform1f(u.uSat, p.saturation ?? 1.06);
    gl.uniform1f(u.uContrast, p.contrast ?? 0.12);
    gl.uniform1f(u.uCA, p.ca ?? 0.006);
    gl.uniform3fv(u.uTint, p.tint ?? [1, 1, 1]);
    gl.uniform4fv(u.uFlash, p.flash ?? [1, 1, 1, 0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** 讀回這一格的像素（RGBA，第一列是最上面） */
  read(buf) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.out.fbo);
    gl.readPixels(0, 0, this.W, this.H, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    const e = gl.getError();
    if (e) throw new Error(`WebGL 錯誤 ${e}`);
  }
}

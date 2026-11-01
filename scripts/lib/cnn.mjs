/**
 * Свёрточная сеть классификатора для обучения на Node: прямой и обратный проход.
 * Прямой проход — тот же, что learnedProbabilities() в src/lib/audio/learned.ts
 * и learnedProbs() в прошивке; правите здесь — правьте и там.
 *
 * Все веса — один Float32Array, куски по LAYOUT. Свёртки — [фильтр][канал][отвод].
 */

export function layout({ T, C, K, F1, F2, W, H, N }) {
  const D = 2 * F2 + W;
  const parts = [
    ["c1w", F1 * C * K, C * K], ["c1b", F1, 0],
    ["c2w", F2 * F1 * K, F1 * K], ["c2b", F2, 0],
    ["d1w", H * D, D], ["d1b", H, 0],
    ["d2w", N * H, H], ["d2b", N, 0],
  ];
  const at = {};
  let total = 0;
  for (const [name, size, fanIn] of parts) {
    at[name] = { from: total, size, fanIn };
    total += size;
  }
  return { at, total, D };
}

/** Начальные веса: He для ReLU-слоёв, смещения — нули. */
export function initParams(cfg, params, seed = 12345) {
  const { at } = layout(cfg);
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  for (const { from, size, fanIn } of Object.values(at)) {
    for (let i = 0; i < size; i++) params[from + i] = fanIn ? gauss() * Math.sqrt(2 / fanIn) : 0;
  }
}

/**
 * Сеть с буферами под один пример: forward() и backward() без выделений памяти.
 * `dropout` — доля входов и нейронов полносвязного слоя, выключаемых при обучении
 * (forward(..., true)): сеть не может запомнить запись по одному признаку.
 */
export function makeNet(cfg, params, dropout = 0, seed = 1) {
  const { T, C, K, F1, F2, W, H, N } = cfg;
  const { at, D } = layout(cfg);
  const half = K >> 1;
  const o = Object.fromEntries(Object.entries(at).map(([k, v]) => [k, v.from]));
  const a1 = new Float32Array(T * F1);
  const a2 = new Float32Array(T * F2);
  const z0 = new Float32Array(D);
  const argmax = new Int32Array(F2);
  const h = new Float32Array(H);
  const p = new Float64Array(N);
  const dz = new Float64Array(N);
  const dh = new Float64Array(H);
  const dz0 = new Float64Array(2 * F2);
  const da2 = new Float64Array(T * F2);
  const da1 = new Float64Array(T * F1);
  let x = null;
  const keepZ = new Float32Array(D).fill(1);
  const keepH = new Float32Array(H).fill(1);
  let s = seed >>> 0;
  const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const drop = (mask, on) => {
    for (let i = 0; i < mask.length; i++) mask[i] = !on || rand() >= dropout ? (on ? 1 / (1 - dropout) : 1) : 0;
  };

  function conv(input, cin, out, cout, w, b) {
    for (let t = 0; t < T; t++) {
      for (let f = 0; f < cout; f++) {
        let sum = params[b + f];
        for (let j = 0; j < K; j++) {
          const src = t + j - half;
          if (src < 0 || src >= T) continue;
          const wi = w + f * cin * K + j;
          const xi = src * cin;
          for (let c = 0; c < cin; c++) sum += params[wi + c * K] * input[xi + c];
        }
        out[t * cout + f] = sum > 0 ? sum : 0;
      }
    }
  }

  function forward(seq, win, train = false) {
    x = seq;
    const on = train && dropout > 0;
    drop(keepZ, on);
    drop(keepH, on);
    conv(seq, C, a1, F1, o.c1w, o.c1b);
    conv(a1, F1, a2, F2, o.c2w, o.c2b);
    for (let f = 0; f < F2; f++) {
      let sum = 0, max = 0, arg = 0;
      for (let t = 0; t < T; t++) {
        const v = a2[t * F2 + f];
        sum += v;
        if (v > max) { max = v; arg = t; }
      }
      z0[f] = sum / T;
      z0[F2 + f] = max;
      argmax[f] = arg;
    }
    z0.set(win, 2 * F2);
    for (let i = 0; i < D; i++) z0[i] *= keepZ[i];
    for (let j = 0; j < H; j++) {
      let sum = params[o.d1b + j];
      const row = o.d1w + j * D;
      for (let i = 0; i < D; i++) sum += params[row + i] * z0[i];
      h[j] = sum > 0 ? sum * keepH[j] : 0;
    }
    let max = -Infinity;
    for (let k = 0; k < N; k++) {
      let sum = params[o.d2b + k];
      const row = o.d2w + k * H;
      for (let j = 0; j < H; j++) sum += params[row + j] * h[j];
      p[k] = sum;
      if (sum > max) max = sum;
    }
    let total = 0;
    for (let k = 0; k < N; k++) { p[k] = Math.exp(p[k] - max); total += p[k]; }
    for (let k = 0; k < N; k++) p[k] /= total;
    return p;
  }

  /**
   * Градиент взвешенной кросс-энтропии последнего forward() с целевым
   * распределением `target` (сумма 1), накапливается в `g`.
   */
  function backward(target, weight, g) {
    for (let k = 0; k < N; k++) dz[k] = weight * (p[k] - target[k]);
    dh.fill(0);
    for (let k = 0; k < N; k++) {
      const d = dz[k];
      g[o.d2b + k] += d;
      const row = o.d2w + k * H;
      for (let j = 0; j < H; j++) { g[row + j] += d * h[j]; dh[j] += d * params[row + j]; }
    }
    dz0.fill(0);
    for (let j = 0; j < H; j++) {
      if (h[j] <= 0) continue;
      const d = dh[j] * keepH[j];
      g[o.d1b + j] += d;
      const row = o.d1w + j * D;
      for (let i = 0; i < D; i++) g[row + i] += d * z0[i];
      for (let i = 0; i < 2 * F2; i++) dz0[i] += d * params[row + i];
    }
    for (let i = 0; i < 2 * F2; i++) dz0[i] *= keepZ[i];
    for (let t = 0; t < T; t++) {
      for (let f = 0; f < F2; f++) {
        const idx = t * F2 + f;
        da2[idx] = a2[idx] > 0 ? dz0[f] / T + (argmax[f] === t ? dz0[F2 + f] : 0) : 0;
      }
    }
    da1.fill(0);
    for (let t = 0; t < T; t++) {
      for (let f = 0; f < F2; f++) {
        const d = da2[t * F2 + f];
        if (d === 0) continue;
        g[o.c2b + f] += d;
        for (let j = 0; j < K; j++) {
          const src = t + j - half;
          if (src < 0 || src >= T) continue;
          const wi = o.c2w + f * F1 * K + j;
          for (let c = 0; c < F1; c++) {
            g[wi + c * K] += d * a1[src * F1 + c];
            da1[src * F1 + c] += d * params[wi + c * K];
          }
        }
      }
    }
    for (let t = 0; t < T; t++) {
      for (let f = 0; f < F1; f++) {
        const idx = t * F1 + f;
        const d = a1[idx] > 0 ? da1[idx] : 0;
        if (d === 0) continue;
        g[o.c1b + f] += d;
        for (let j = 0; j < K; j++) {
          const src = t + j - half;
          if (src < 0 || src >= T) continue;
          const wi = o.c1w + f * C * K + j;
          for (let c = 0; c < C; c++) g[wi + c * K] += d * x[src * C + c];
        }
      }
    }
  }

  return { forward, backward, p };
}

/**
 * Входы сети для строки кэша `r` (её кадр — последний в окне): спектрограмма
 * [T][C] из этого и предыдущих кадров той же записи и признаки окна, нормированные.
 */
export function makeInputs(cfg, data, ROW, HEAD, norm) {
  const { T, C, W } = cfg;
  const RAW = C - 1;
  const seq = new Float32Array(T * C);
  const win = new Float32Array(W);
  return function inputs(r) {
    const base = r * ROW;
    const frame = data[base + 8];
    const n = Math.min(frame, T - 1) + 1;
    let peak = -Infinity;
    for (let i = 0; i < n; i++) peak = Math.max(peak, data[(r - i) * ROW + 9]);
    seq.fill(0);
    for (let i = 0; i < n; i++) {
      const src = (r - n + 1 + i) * ROW;
      const row = (T - n + i) * C;
      for (let c = 0; c < RAW; c++) seq[row + c] = (data[src + HEAD + W + c] - norm.seqMean[c]) / norm.seqStd[c];
      const level = Math.max(-1.5, Math.min(0, (data[src + 9] - peak) / 40));
      seq[row + RAW] = (level - norm.seqMean[RAW]) / norm.seqStd[RAW];
    }
    for (let i = 0; i < W; i++) win[i] = (data[base + HEAD + i] - norm.winMean[i]) / norm.winStd[i];
    return { seq, win };
  };
}

/**
 * «Голова» поверх нейросети: маленький классификатор, который учится на ваших
 * записях. YAMNet для каждого звука отдаёт «отпечаток» из 1024 чисел; здесь
 * по этим отпечаткам учится многоклассовая логистическая регрессия (одна
 * матрица 1024 × число классов). Учится за секунды прямо в браузере.
 *
 * Чистые функции, без браузера: проверяются в Node.
 */

export const EMBEDDING_SIZE = 1024;

export interface Sample {
  /** Какой записи принадлежит отсчёт: соседние отсчёты почти одинаковы. */
  session: string;
  label: string;
  embedding: ArrayLike<number>;
}

export interface Head {
  classes: string[];
  /** Среднее и разброс отпечатков при обучении: вход нормируется ими. */
  mean: number[];
  scale: number[];
  /** weights[c * EMBEDDING_SIZE + i], bias[c]. */
  weights: number[];
  bias: number[];
  trainedOn: number;
  trainedAt: number;
}

export interface TrainOptions {
  epochs?: number;
  learningRate?: number;
  /** Сила штрафа за большие веса: защита от «зубрёжки» малого числа записей. */
  l2?: number;
}

/** Делит записи на обучающие и проверочные ЦЕЛИКОМ, по `session`. */
export function splitBySession<T extends { session: string; label: string }>(
  samples: readonly T[],
  holdoutEvery = 4,
): { train: T[]; test: T[] } {
  const byLabel = new Map<string, string[]>();
  for (const s of samples) {
    const list = byLabel.get(s.label) ?? [];
    if (!list.includes(s.session)) list.push(s.session);
    byLabel.set(s.label, list);
  }
  const testSessions = new Set<string>();
  for (const [, sessions] of byLabel) {
    // Проверка возможна, только если у класса не меньше двух записей.
    if (sessions.length < 2) continue;
    sessions.forEach((id, i) => {
      if ((i + 1) % holdoutEvery === 0 || (sessions.length < holdoutEvery && i === sessions.length - 1)) testSessions.add(id);
    });
  }
  return {
    train: samples.filter((s) => !testSessions.has(s.session)),
    test: samples.filter((s) => testSessions.has(s.session)),
  };
}

function softmax(logits: number[]): number[] {
  const max = Math.max(...logits);
  const exp = logits.map((v) => Math.exp(v - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  return exp.map((v) => v / sum);
}

export function trainHead(samples: readonly Sample[], classes: readonly string[], options: TrainOptions = {}): Head {
  const epochs = options.epochs ?? 300;
  const lr = options.learningRate ?? 0.05;
  const l2 = options.l2 ?? 1e-3;
  const n = samples.length;
  const d = EMBEDDING_SIZE;
  const k = classes.length;
  if (n === 0) throw new Error("no samples");

  const mean = new Array<number>(d).fill(0);
  for (const s of samples) for (let i = 0; i < d; i += 1) mean[i] += s.embedding[i] / n;
  const scale = new Array<number>(d).fill(0);
  for (const s of samples) for (let i = 0; i < d; i += 1) scale[i] += (s.embedding[i] - mean[i]) ** 2 / n;
  for (let i = 0; i < d; i += 1) scale[i] = Math.sqrt(scale[i]) + 1e-3;

  const x = samples.map((s) => Float32Array.from({ length: d }, (_, i) => (s.embedding[i] - mean[i]) / scale[i]));
  const y = samples.map((s) => Math.max(0, classes.indexOf(s.label)));

  // Классов разное число записей: вес обратно пропорционален, чтобы «шум» (его
  // обычно больше всего) не подавлял редкие классы.
  const counts = new Array<number>(k).fill(0);
  for (const c of y) counts[c] += 1;
  const classWeight = counts.map((c) => (c ? n / (k * c) : 0));

  const w = new Float32Array(k * d);
  const b = new Float32Array(k);
  // Adam: быстро и без подбора шага.
  const mW = new Float32Array(k * d);
  const vW = new Float32Array(k * d);
  const mB = new Float32Array(k);
  const vB = new Float32Array(k);
  const beta1 = 0.9;
  const beta2 = 0.999;

  for (let epoch = 1; epoch <= epochs; epoch += 1) {
    const gW = new Float32Array(k * d);
    const gB = new Float32Array(k);
    for (let s = 0; s < n; s += 1) {
      const logits = new Array<number>(k);
      for (let c = 0; c < k; c += 1) {
        let sum = b[c];
        const row = c * d;
        const xs = x[s];
        for (let i = 0; i < d; i += 1) sum += w[row + i] * xs[i];
        logits[c] = sum;
      }
      const p = softmax(logits);
      const weight = classWeight[y[s]] / n;
      for (let c = 0; c < k; c += 1) {
        const err = (p[c] - (c === y[s] ? 1 : 0)) * weight;
        gB[c] += err;
        const row = c * d;
        const xs = x[s];
        for (let i = 0; i < d; i += 1) gW[row + i] += err * xs[i];
      }
    }
    const t1 = 1 - Math.pow(beta1, epoch);
    const t2 = 1 - Math.pow(beta2, epoch);
    for (let j = 0; j < k * d; j += 1) {
      const g = gW[j] + l2 * w[j];
      mW[j] = beta1 * mW[j] + (1 - beta1) * g;
      vW[j] = beta2 * vW[j] + (1 - beta2) * g * g;
      w[j] -= (lr * (mW[j] / t1)) / (Math.sqrt(vW[j] / t2) + 1e-8);
    }
    for (let c = 0; c < k; c += 1) {
      mB[c] = beta1 * mB[c] + (1 - beta1) * gB[c];
      vB[c] = beta2 * vB[c] + (1 - beta2) * gB[c] * gB[c];
      b[c] -= (lr * (mB[c] / t1)) / (Math.sqrt(vB[c] / t2) + 1e-8);
    }
  }

  return {
    classes: [...classes],
    mean,
    scale,
    weights: Array.from(w),
    bias: Array.from(b),
    trainedOn: n,
    trainedAt: Date.now(),
  };
}

/** Вероятности классов для одного отпечатка. */
export function predictHead(head: Head, embedding: ArrayLike<number>): { label: string; probability: number; all: number[] } {
  const d = EMBEDDING_SIZE;
  const logits = head.classes.map((_, c) => {
    let sum = head.bias[c];
    const row = c * d;
    for (let i = 0; i < d; i += 1) sum += head.weights[row + i] * ((embedding[i] - head.mean[i]) / head.scale[i]);
    return sum;
  });
  const p = softmax(logits);
  let best = 0;
  for (let c = 1; c < p.length; c += 1) if (p[c] > p[best]) best = c;
  return { label: head.classes[best], probability: p[best], all: p };
}

export interface HeadReport {
  accuracy: number;
  perClass: Record<string, { right: number; total: number }>;
}

/**
 * Точность на записях. `minProbability` — то же правило, что на сайте: человек
 * или собака засчитываются, только если голова в них достаточно уверена.
 */
export function evaluateHead(head: Head, samples: readonly Sample[], minProbability = 0): HeadReport {
  const perClass: Record<string, { right: number; total: number }> = {};
  for (const c of head.classes) perClass[c] = { right: 0, total: 0 };
  let right = 0;
  for (const s of samples) {
    const r = predictHead(head, s.embedding);
    const label = r.label !== "other" && r.probability < minProbability ? "other" : r.label;
    const slot = (perClass[s.label] ??= { right: 0, total: 0 });
    slot.total += 1;
    if (label === s.label) {
      slot.right += 1;
      right += 1;
    }
  }
  return { accuracy: samples.length ? right / samples.length : 0, perClass };
}

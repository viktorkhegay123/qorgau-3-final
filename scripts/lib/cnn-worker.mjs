/**
 * Поток обучения (scripts/train-classifier.mjs): считает градиент по своей
 * части пакета или вердикты сети по своей части проверочных строк. Данные и
 * веса — общие SharedArrayBuffer, копий нет.
 */
import { parentPort, workerData } from "node:worker_threads";
import { makeInputs, makeNet } from "./cnn.mjs";

const { cfg, ROW, HEAD, norm } = workerData;
const N = cfg.N;
const data = new Float32Array(workerData.data);
const params = new Float32Array(workerData.params);
const grad = new Float64Array(workerData.grad);
const order = new Int32Array(workerData.order);
const targets = new Float32Array(workerData.targets);
const weights = new Float32Array(workerData.weights);
const evalRows = new Int32Array(workerData.evalRows);
const evalOut = new Float32Array(workerData.evalOut);

const net = makeNet(cfg, params, workerData.dropout, workerData.seed);
const inputs = makeInputs(cfg, data, ROW, HEAD, norm);

parentPort.on("message", ({ mode, from, to }) => {
  if (mode === "grad") {
    grad.fill(0);
    let loss = 0;
    for (let n = from; n < to; n++) {
      const r = order[n];
      const target = targets.subarray(r * N, r * N + N);
      const { seq, win } = inputs(r);
      const p = net.forward(seq, win, true);
      for (let k = 0; k < N; k++) if (target[k] > 0) loss -= weights[r] * target[k] * Math.log(p[k] + 1e-12);
      net.backward(target, weights[r], grad);
    }
    parentPort.postMessage(loss);
  } else {
    // Вероятности всех классов для строк evalRows[from..to).
    for (let n = from; n < to; n++) {
      const { seq, win } = inputs(evalRows[n]);
      const p = net.forward(seq, win);
      for (let k = 0; k < N; k++) evalOut[n * N + k] = p[k];
    }
    parentPort.postMessage(0);
  }
});

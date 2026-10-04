#!/usr/bin/env python3
"""
Быстрое обучение «головы по кадру» на numpy (softmax-регрессия, Adam, l2, веса классов)
с поддержкой параллельного обучения 5 подборок (multiprocessing на 4 ядрах).
"""
import argparse
import json
import os
import time
from multiprocessing import Pool
import numpy as np

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
CACHE = os.path.join(ROOT, "corpus-cache")
CLASSES = ["voice", "dog", "animal", "gunshot", "chainsaw", "vehicle", "other"]

def get_parser():
    ap = argparse.ArgumentParser()
    ap.add_argument("--key", required=True, help="имя головы в кэше: head-<key>-f<fold>-e<epochs>-l<l2>.json")
    ap.add_argument("--folds", default="1,2,3,4,5")
    ap.add_argument("--final", action="store_true", help="обучить на всех данных и записать --out")
    ap.add_argument("--out", default="")
    ap.add_argument("--epochs", type=int, default=60)
    ap.add_argument("--l2", type=float, default=0.001)
    ap.add_argument("--lr", type=float, default=0.05)
    ap.add_argument("--fsd-vehicle", type=float, default=0.0, help="доля FSD50K-транспорта (0..1)")
    ap.add_argument("--fsd-gunshot", type=float, default=1.0)
    ap.add_argument("--fsd-other", type=float, default=1.0)
    ap.add_argument("--boost", default="", help="множитель веса класса: chainsaw=2.0,vehicle=1.0")
    ap.add_argument("--kind-boost", default="", help="множитель веса по виду записи: neg-nature-wind=2.0")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--workers", type=int, default=4)
    return ap

def train_worker(args_dict, idx, fold_num, out_name):
    t0 = time.time()
    meta = json.load(open(os.path.join(CACHE, "samples.json"), encoding="utf8"))
    X = np.fromfile(os.path.join(CACHE, "samples.bin"), dtype=np.float32).reshape(len(meta), 1024)
    label = np.array([CLASSES.index(m["label"]) for m in meta])
    kind = np.array([m["kind"] for m in meta])
    
    boost = np.ones(len(CLASSES), dtype=np.float32)
    for kv in filter(None, args_dict["boost"].split(",")):
        k, v = kv.split("=")
        boost[CLASSES.index(k)] = float(v)
        
    kind_boost = {}
    for kv in filter(None, args_dict["kind_boost"].split(",")):
        k, v = kv.split("=")
        kind_boost[k] = float(v)
        
    sample_boost = np.ones(len(meta), dtype=np.float32)
    for k, v in kind_boost.items():
        sample_boost[kind == k] = v

    x = X[idx]
    y = label[idx]
    n = len(idx)
    mean = x.mean(0)
    scale = np.sqrt(((x - mean) ** 2).mean(0)) + 1e-3
    z = ((x - mean) / scale).astype(np.float32)
    k, d = len(CLASSES), z.shape[1]
    
    counts = np.bincount(y, minlength=k)
    cw = np.where(counts > 0, n / (k * np.maximum(counts, 1)), 0.0).astype(np.float32) * boost
    wt = (cw[y] * sample_boost[idx] / n).astype(np.float32)
    onehot = np.eye(k, dtype=np.float32)[y]
    
    w = np.zeros((k, d), np.float32)
    b = np.zeros(k, np.float32)
    mw, vw = np.zeros_like(w), np.zeros_like(w)
    mb, vb = np.zeros_like(b), np.zeros_like(b)
    b1, b2 = 0.9, 0.999
    
    for ep in range(1, args_dict["epochs"] + 1):
        logits = z @ w.T + b
        logits -= logits.max(1, keepdims=True)
        p = np.exp(logits)
        p /= p.sum(1, keepdims=True)
        err = (p - onehot) * wt[:, None]
        gw = err.T @ z
        gb = err.sum(0)
        g = gw + args_dict["l2"] * w
        t1, t2 = 1 - b1**ep, 1 - b2**ep
        mw = b1 * mw + (1 - b1) * g
        vw = b2 * vw + (1 - b2) * g * g
        w -= args_dict["lr"] * (mw / t1) / (np.sqrt(vw / t2) + 1e-8)
        mb = b1 * mb + (1 - b1) * gb
        vb = b2 * vb + (1 - b2) * gb * gb
        b -= args_dict["lr"] * (mb / t1) / (np.sqrt(vb / t2) + 1e-8)
        
    res = {
        "classes": CLASSES,
        "mean": [float(f"{v:.5g}") for v in mean],
        "scale": [float(f"{v:.5g}") for v in scale],
        "weights": [float(f"{v:.5g}") for v in w.reshape(-1)],
        "bias": [float(f"{v:.5g}") for v in b],
        "trainedOn": int(n),
        "trainedAt": int(time.time() * 1000),
    }
    with open(out_name, "w", encoding="utf8") as fp:
        json.dump(res, fp, separators=(",", ":"))
    print(f"[{fold_num}] обучено на {n} отсчётах за {time.time()-t0:.1f} с -> {os.path.basename(out_name)}", flush=True)

def main():
    args = get_parser().parse_args()
    meta = json.load(open(os.path.join(CACHE, "samples.json"), encoding="utf8"))
    label = np.array([CLASSES.index(m["label"]) for m in meta])
    fold = np.array([m["fold"] for m in meta])
    src = np.array([m["src"] for m in meta])
    rng = np.random.default_rng(args.seed)

    keep = np.ones(len(meta), bool)
    is_fsd = src == "fsd"
    for cls, frac in (("vehicle", args.fsd_vehicle), ("gunshot", args.fsd_gunshot), ("other", args.fsd_other)):
        sel = is_fsd & (label == CLASSES.index(cls))
        if frac < 1.0:
            drop = sel & (rng.random(len(meta)) >= frac)
            keep &= ~drop

    args_dict = vars(args)

    if args.final:
        idx = np.where(keep)[0]
        out = args.out or os.path.join(ROOT, "public", "models", "head-frame.json")
        train_worker(args_dict, idx, "final", out)
    else:
        folds = [int(v) for v in args.folds.split(",")]
        tasks = []
        for f in folds:
            idx = np.where(keep & (fold != f))[0]
            out_file = os.path.join(CACHE, f"head-{args.key}-f{f}-e{args.epochs}-l{args.l2}.json")
            tasks.append((args_dict, idx, f, out_file))

        print(f"Обучение {len(tasks)} подборок на {args.workers} процессах...", flush=True)
        t_start = time.time()
        with Pool(processes=args.workers) as pool:
            pool.starmap(train_worker, tasks)
        print(f"Все подборки обучены за {time.time()-t_start:.1f} с!", flush=True)

if __name__ == "__main__":
    main()

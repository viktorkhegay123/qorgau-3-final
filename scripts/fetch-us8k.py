"""Скачивает из UrbanSound8K (CC BY-NC 3.0, через публичный datasets-server Hugging Face)
записи выстрелов (gun_shot), двигателей (engine_idling) и «похожих» шумов (drilling, jackhammer, car_horn)
для обучения и проверки. Запускать из корня проекта: python3 scripts/fetch-us8k.py
Записи ложатся в corpus-ext/us8k (в git не попадает), подборки (fold) — в INDEX.json."""
import json, os, sys, time, urllib.request, urllib.parse
OUT = "corpus-ext/us8k"
WANT = {"gun_shot": 400, "engine_idling": 220, "drilling": 120, "jackhammer": 120, "car_horn": 80}
UA = {"User-Agent": "QorgauEval/0.1 (https://github.com/adilzhan2012/qorgau; local evaluation)"}
def get(url, tries=6):
    for a in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read()
        except Exception as e:
            time.sleep(3 * (a + 1))
    raise RuntimeError(url)
got = {k: [] for k in WANT}
off = 0
while off < 8732:
    q = urllib.parse.urlencode({"dataset": "danavery/urbansound8K", "config": "default", "split": "train", "offset": off, "length": 100})
    d = json.loads(get("https://datasets-server.huggingface.co/rows?" + q))
    for r in d["rows"]:
        row = r["row"]; c = row["class"]
        if c in WANT and len(got[c]) < WANT[c]:
            got[c].append({"name": row["slice_file_name"], "fold": row["fold"], "src": row["audio"][0]["src"]})
    off += 100
print({k: len(v) for k, v in got.items()}, flush=True)
n = 0
for c, rows in got.items():
    os.makedirs(f"{OUT}/{c}", exist_ok=True)
    for r in rows:
        path = f"{OUT}/{c}/{r['name']}"
        if os.path.exists(path) and os.path.getsize(path) > 1000: continue
        try:
            open(path, "wb").write(get(r["src"]))
        except Exception as e:
            print("пропуск", r["name"], e); continue
        n += 1
        if n % 100 == 0: print("скачано", n, flush=True)
json.dump(got, open(f"{OUT}/INDEX.json", "w"), indent=1)
print("готово", n, flush=True)

"""Скачивает из FSD50K (16 кГц, лицензии CC: см. INDEX.json; через публичный datasets-server Hugging Face)
записи выстрелов и техники (двигатели, мотоциклы, грузовики, проезд). Бензопилы в этом наборе нет.
Запускать из корня проекта: python3 scripts/fetch-fsd50k.py  (около 500 запросов, 10–15 минут).
Файлы приходят в формате FLAC под именем .wav: после скачивания node scripts/convert-flac.mjs corpus-ext/fsd50k/gunshot corpus-ext/fsd50k/vehicle
Записи ложатся в corpus-ext/fsd50k (в git не попадает)."""
import json, os, time, urllib.request, urllib.parse
OUT = "corpus-ext/fsd50k"
# запрос (метка FSD50K) -> (папка, сколько максимум)
WANT = {
    "Chainsaw": ("chainsaw", 400),
    "Gunshot_and_gunfire": ("gunshot", 250),
    "Engine": ("vehicle", 160),
    "Motorcycle": ("vehicle", 80),
    "Truck": ("vehicle", 80),
    "Car_passing_by": ("vehicle", 60),
}
UA = {"User-Agent": "QorgauEval/0.1 (https://github.com/adilzhan2012/qorgau; local evaluation)"}
def get(url, tries=6):
    for a in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120).read()
        except Exception:
            time.sleep(3 * (a + 1))
    raise RuntimeError(url)
index, seen, got = [], set(), {k: 0 for k in WANT}
def wanted(labels):
    for label, (folder, cap) in WANT.items():
        if label in labels and got[label] < cap:
            return label, folder
    return None
off, total = 0, 51197
while off < total:
    q = urllib.parse.urlencode({"dataset": "quinnlue/FSD50K-16k", "config": "default", "split": "train", "offset": off, "length": 100})
    try:
        d = json.loads(get("https://datasets-server.huggingface.co/rows?" + q))
    except Exception as e:
        print("страница не вышла", off, e, flush=True); off += 100; continue
    total = d.get("num_rows_total", total)
    for r in d.get("rows", []):
        row = r["row"]
        labels = row["labels"] if isinstance(row["labels"], list) else str(row["labels"])
        hit = wanted(labels)
        fid = str(row["freesound_id"])
        if not hit or fid in seen: continue
        if float(row.get("duration_seconds") or 0) < 1.0: continue
        label, folder = hit
        seen.add(fid)
        os.makedirs(f"{OUT}/{folder}", exist_ok=True)
        path = f"{OUT}/{folder}/fsd-{fid}.wav"
        try:
            if not os.path.exists(path) or os.path.getsize(path) < 1000:
                open(path, "wb").write(get(row["audio"][0]["src"]))
        except Exception as e:
            print("пропуск", fid, e, flush=True); continue
        got[label] += 1
        index.append({"file": path, "id": fid, "label": label, "labels": labels, "license": row.get("license"), "duration": float(row.get("duration_seconds") or 0)})
    off += 100
    if (off // 100) % 20 == 0:
        print("страниц", off // 100, got, flush=True)
    if all(got[k] >= WANT[k][1] for k in WANT): break
    json.dump(index, open(f"{OUT}/INDEX.json", "w"), ensure_ascii=False)
json.dump(index, open(f"{OUT}/INDEX.json", "w"), ensure_ascii=False, indent=1)
print("готово", got, flush=True)

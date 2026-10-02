# Neural network for the laptop microphone

The laptop microphone answers with three classes: **person**, **dog**, **other noise**.
Frame-by-frame rules (`src/lib/audio/classify.ts`) are only a fallback, used while the
network downloads or if it cannot load. Boards keep the rule classifier: they send
features, not sound.

## The model

**YAMNet** by Google (Apache License 2.0), trained on AudioSet, 521 sound classes.
The file is the ONNX export published at `audiomagic/yamnet-onnx` on Hugging Face
(converted with `tf2onnx`, weights unchanged). It takes raw 16 kHz audio and computes the
spectrogram itself.

| File | What |
|---|---|
| `public/models/yamnet.onnx` | the model, 16 MB |
| `public/models/yamnet-classes.json` | 521 AudioSet class names |
| `public/models/ort/` | ONNX Runtime Web wasm runtime, served from the site itself |

Everything is served from the site: nothing is fetched from a third party at run time.
The browser caches it, so the 16 MB is downloaded once.

## How the answer is made

`src/lib/audio/aiThree.ts`: the last 2 seconds of sound go through the model every ~0.6 s.
The strongest "speech-like" score (speech, laughter, shouting, crying, cough…) is compared
with the strongest "dog" score (dog, bark, howl…). The higher one wins if it passes its
threshold; otherwise the answer is *other noise*. A person or dog is also dropped when a
machine sound (chainsaw, engine, gunshot…) is stronger.

## Measured accuracy

`scripts/eval-three.mjs` (rules) and `scripts/dump-yamnet.mjs` + `scripts/eval-ast-three.mjs`
(network), on the ESC-50 corpus (`npm run corpus`) + demo sounds + degraded copies (far, forest
noise). Same 395 recordings:

| | rules | YAMNet |
|---|---|---|
| person found | 45 % | 98 % |
| dog found | 48 % | 91 % |
| noise without a false alarm | 73 % | 89 % |

The corpus "person" class is laughing / crying / coughing, not conversation; real speech is
easier. Thresholds in `AI_THREE_TUNING` were picked on this same set, so treat the numbers as
an upper bound and check on your own recordings (`npm run eval-three -- --dir recordings`).

## Teaching the site your own sounds

The Sensors panel has **Teach the site your sounds**. YAMNet gives every sound a 1024-number
"fingerprint" (embedding). On top of it a small softmax-regression head (one 1024 x 3 matrix,
`src/lib/audio/head.ts`) learns from recordings you make with *your* microphone in *your* room.
It trains in a few seconds in the browser; no sound is stored, only the fingerprints (IndexedDB).

- Record 15 s of each class (person / dog / other noise), several times, with different sources.
- **Train** holds out whole recordings, compares the new head with the built-in thresholds on them
  and shows Before / After.
- The new head is switched on **only if** it has at least 30 segments per class, is not more than
  5 points worse on any class, and is better on average. Otherwise it is kept but off, with the reason.
- A person/dog verdict from the head needs a probability of at least 0.85.
- **Download data** exports the fingerprints, so the training can be redone or analysed offline
  (`node scripts/eval-head.mjs`).

Measured offline on held-out ESC-50 recordings (generic data, no microphone adaptation):
person 83 -> 85 %, dog 76 -> 87 %, noise without a false alarm 94 -> 96 %. With too few examples
the head is *worse* than the thresholds (it confidently calls a car or a gunshot a voice), which is
why the safety rule above exists.


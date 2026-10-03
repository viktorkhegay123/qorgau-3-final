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

## The default head (dog accuracy)

`public/models/head-default.json` (44 KB) is a head trained by `scripts/train-default-head.mjs` on
YAMNet fingerprints of ESC-50 (all 40 dogs, 16 classes of hard negatives such as cat, cow, hen, crow,
frog, crying baby, siren, knocking, clapping; plus the demo sounds and degraded copies).
`scripts/fetch-dog-corpus.mjs` downloads the recordings (not committed: CC BY-NC 3.0).

How the site decides (`hybridVerdict` in `aiThree.ts`):

1. The head says dog with probability >= 0.7 to enter, >= 0.4 to stay (2 s memory): lets a series
   of barks stay one alert instead of blinking.
2. The head says person with >= 0.7, **or** the built-in thresholds hear clear speech (>= 0.55).
3. Otherwise other noise. A head you trained yourself (see above) replaces all of this.
4. A dog alert is held 1.5 s and ends after 1.2 s of quiet (a voice: 0.7 s / 0.45 s).

Honest numbers: 5-fold cross-validation over the official ESC-50 folds (`scripts/eval-head-cv.mjs`),
window level, 6330 windows incl. 16 hard-negative classes:

| | built-in thresholds | default head + speech rescue |
|---|---|---|
| dog found | 87 % | 92 % |
| other sounds without a false alarm | 80 % | 85 % |
| person (laughing, coughing, crying) | 93 % | 90 % |

The person row drops a little because the corpus "person" class is laughing and crying, which the
head learned to tell apart from animals; clear speech is rescued by the thresholds. ESC-50 has only 40
dogs, mostly large and loud, so on your own dog and microphone the numbers will differ: record your
dog with **Teach the site your sounds** to adapt it.

## Birds

Birds are the fourth sound of the laptop microphone: they are **named, with no alarm** (the class is
`animal`, shown as "Birds"; nothing is written to the incident log). The default head has four
classes and was trained with all 160 ESC-50 bird recordings (`scripts/fetch-bird-corpus.mjs`: chirping
birds, crow, hen, rooster). Cross-validation over the ESC-50 folds (`scripts/eval-head-cv.mjs`,
window level, 11 881 windows):

| | built-in thresholds | default head |
|---|---|---|
| person | 87 % | 87 % |
| dog | 83 % | 93 % |
| birds | 88 % | 90 % |
| other sounds without a false alarm | 81 % | 86 % |

Two rules came from measurements: the head sometimes calls whistling a person, so birds win when the
thresholds see them clearly stronger than speech (score >= 0.75); and birds are held on the display for
1.5 s between phrases (`BirdGate`, enter 0.6 / keep 0.35). A bird *call* heard first as a dog can still
raise a short dog alert (about 1.5 % of bird windows).


### Birds without delay (last frame)

The 2 s window averages its frames, which smears a 0.2 s chirp: the name came late and the first frame
of a song was sometimes heard as a person. Birds are now decided separately on the **last full frame**
of the model (0.975 s, `parseYamnetOutput` → `out.last`) at every poll (~0.2 s), by its own head
`public/models/head-birds.json` (`src/lib/audio/streamVerdict.ts`, `LiveVerdict`). Dog and person stay
on the 2 s window, decided at their old pace (every 0.3 s), so their alarms did not change.

- The bird head was trained on last-frame fingerprints of ESC-50 *and* on "background → sound →
  background" streams (`scripts/build-bird-streams.mjs`), so it knows the very start of a sound —
  including the start of engines, rain, cats and other sounds that are *not* birds.
- Birds are named only if AudioSet itself hears a bird in that frame (score >= 0.05): on near-silence
  the head alone confidently says "birds".
- A sure person/dog (>= 90 %) beats birds, unless the bird head is sure (>= 0.9) and AudioSet hears a
  bird stronger than a voice or a dog in the frame (a bird whistle the window takes for a person).
  An unsure person/dog right after birds does not interrupt them.
- In the browser ort-web transfers the input buffer to the model worker (proxy mode): the window
  length must be read **before** `session.run`, otherwise "last" becomes the oldest frame.

Measured (cross-validation over ESC-50 folds, `scripts/eval-bird-stream.mjs --modes site2s,live`,
120 chirping streams "forest noise → birds → noise"; the old head saw these recordings, so its numbers
are optimistic):

| chirping birds | before (2 s window) | now |
|---|---|---|
| found | 90 % | 92 % |
| delay, median / 90 % | 0.60 / 1.56 s | 0.38 / 1.17 s |
| name held while birds sing | 96 % | 98 % |
| flickers per stream | 0.14 | 0.11 |
| birds taken for a person/dog | 7 % | 3 % |
| false "Birds" on 828 other-sound streams | 13 % | 10 % |

The browser path itself (auto-gain, quiet detector, 2 s buffer, display hold of alarms) is replayed by
`scripts/sim-mic-streams.mjs` (`--collect`, then report). Real Chrome with a fake microphone on six
species no head has seen (Wikimedia Commons, `corpus-ext/`, not committed): clean song (tit, nightingale,
vireo) is named in 0.4–0.6 s. It is slower (1.5–2.3 s) when the 2 s window first raises a false
"dog"/"person" at the start of a song: that alarm is held on screen for 0.7–1.5 s (`readings.ts`) and
hides the birds. This happens on the current site too; `threatConfirmBirdish` (off by default) asks such
alarms to repeat, at the cost of slower real alarms.

/**
 * Общее для загрузчиков из datasets-server Hugging Face (fetch-more-corpus.mjs,
 * fetch-audioset-unbalanced.mjs): запрос с повторами и FLAC → WAV.
 *
 *   npm i --no-save @wasm-audio-decoders/flac   (декодер не входит в зависимости)
 */
const UA = { "User-Agent": "QorgauTrain/0.1 (local model training)" };

export async function get(url, binary = false) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    let wait = 3000 * (attempt + 1);
    try {
      // Без тайм-аута подвисшее соединение держит загрузчик вечно (так встало на 1,5 часа).
      const response = await fetch(url, { headers: UA, signal: AbortSignal.timeout(90000) });
      if (response.ok) return binary ? Buffer.from(await response.arrayBuffer()) : await response.text();
      // 429 — HuggingFace просит притормозить; Retry-After говорит, на сколько.
      const after = Number(response.headers.get("retry-after"));
      if (response.status === 429) wait = Math.max(wait, (after || 20) * 1000);
      if (attempt === 9) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      if (attempt === 9) throw error;
    }
    await new Promise((r) => setTimeout(r, wait));
  }
}

export const rowsUrl = (dataset, config, split, offset, length = 100) =>
  "https://datasets-server.huggingface.co/rows?" +
  new URLSearchParams({ dataset, config, split, offset: String(offset), length: String(length) });

const { FLACDecoder } = await import("@wasm-audio-decoders/flac");
const decoder = new FLACDecoder();
await decoder.ready;

/** Декодер один, а загрузок много: по очереди, иначе reset() одной рвёт другую. */
let decoding = Promise.resolve();
function decodeFlac(buf) {
  const run = decoding.then(async () => {
    await decoder.reset();
    return decoder.decodeFile(new Uint8Array(buf));
  });
  decoding = run.catch(() => {});
  return run;
}

/** FLAC (или WAV) → 16-битный моно WAV, не длиннее maxSeconds. */
export async function toWav(buf, maxSeconds = 10) {
  let x, rate;
  if (buf.subarray(0, 4).toString() === "fLaC") {
    const decoded = await decodeFlac(buf);
    rate = decoded.sampleRate;
    const ch = decoded.channelData;
    x = new Float32Array(ch[0].length);
    for (const c of ch) for (let i = 0; i < x.length; i++) x[i] += c[i] / ch.length;
  } else {
    return buf;
  }
  x = x.subarray(0, Math.min(x.length, rate * maxSeconds));
  const out = Buffer.alloc(44 + x.length * 2);
  out.write("RIFF", 0); out.writeUInt32LE(36 + x.length * 2, 4); out.write("WAVE", 8); out.write("fmt ", 12);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write("data", 36);
  out.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  return out;
}

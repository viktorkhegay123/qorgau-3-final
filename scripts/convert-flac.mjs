/**
 * Превращает FLAC-файлы с расширением .wav (так приходит FSD50K) в настоящие WAV 16 бит, на месте.
 *
 *   npm i --no-save @wasm-audio-decoders/flac      (декодер не входит в зависимости проекта)
 *   node scripts/convert-flac.mjs corpus-ext/fsd50k/gunshot corpus-ext/fsd50k/vehicle
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const { FLACDecoder } = await import("@wasm-audio-decoders/flac");
const decoder = new FLACDecoder();
await decoder.ready;
let done = 0;
let failed = 0;
for (const dir of process.argv.slice(2)) {
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".wav")) continue;
    const file = `${dir}/${name}`;
    const buf = readFileSync(file);
    if (buf.subarray(0, 4).toString() !== "fLaC") continue; // уже WAV
    try {
      await decoder.reset();
      const { channelData, sampleRate } = await decoder.decodeFile(new Uint8Array(buf));
      const x = channelData[0];
      const out = Buffer.alloc(44 + x.length * 2);
      out.write("RIFF", 0);
      out.writeUInt32LE(36 + x.length * 2, 4);
      out.write("WAVEfmt ", 8);
      out.writeUInt32LE(16, 16);
      out.writeUInt16LE(1, 20); // PCM
      out.writeUInt16LE(1, 22); // моно
      out.writeUInt32LE(sampleRate, 24);
      out.writeUInt32LE(sampleRate * 2, 28);
      out.writeUInt16LE(2, 32);
      out.writeUInt16LE(16, 34);
      out.write("data", 36);
      out.writeUInt32LE(x.length * 2, 40);
      for (let i = 0; i < x.length; i += 1) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))), 44 + i * 2);
      writeFileSync(file, out);
      done += 1;
    } catch (err) {
      failed += 1;
      console.log("ошибка", file, String(err).slice(0, 80));
    }
  }
}
console.log(`сконвертировано ${done}, ошибок ${failed}`);

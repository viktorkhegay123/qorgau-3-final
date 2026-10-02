/**
 * Пересчёт звука с частоты звуковой карты (44,1 или 48 кГц) на 16 кГц.
 *
 * Потоковый: звук приходит кусками, а результат не зависит от того, как его
 * порезали. Это важно — раньше каждый 64-миллисекундный кусок пересчитывался
 * отдельно усреднением, и на стыках появлялись щелчки и «ступеньки».
 *
 * Фильтр — окно Ханна на sinc, срез на 92 % от новой частоты Найквиста (7,36 кГц).
 * Всё, что выше 8 кГц, гасится, а не заворачивается в речевую полосу (усреднение
 * гасило их плохо: шипение и электрические наводки превращались в «тон» посреди
 * голоса).
 */

/** Сколько «лепестков» sinc берём с каждой стороны. */
const LOBES = 8;
const CUTOFF_OF_NYQUIST = 0.92;

export class StreamResampler {
  private readonly step: number;
  private readonly half: number;
  private readonly fc: number;
  private buf: Float32Array = new Float32Array(0);
  /** Позиция следующего выходного отсчёта во входном буфере (дробная). */
  private pos = 0;

  constructor(
    readonly inRate: number,
    readonly outRate: number = 16000,
  ) {
    this.step = inRate / outRate;
    this.half = Math.ceil(LOBES * Math.max(1, this.step));
    // Срез в долях входной частоты дискретизации (циклов на отсчёт).
    this.fc = (0.5 / Math.max(1, this.step)) * CUTOFF_OF_NYQUIST;
  }

  /** Принимает очередной кусок входного звука, возвращает готовые отсчёты 16 кГц. */
  push(input: Float32Array): Float32Array {
    if (Math.abs(this.step - 1) < 1e-9) return Float32Array.from(input);

    const merged = new Float32Array(this.buf.length + input.length);
    merged.set(this.buf);
    merged.set(input, this.buf.length);
    this.buf = merged;

    const buf = this.buf;
    const out = new Float32Array(Math.ceil(buf.length / this.step) + 2);
    let n = 0;
    const half = this.half;
    const fc2 = 2 * this.fc;
    // Для понижения нужен звук на `half` отсчётов вперёд; повышение (редкий
    // случай — микрофон ниже 16 кГц) идёт линейной интерполяцией.
    if (this.step < 1) {
      while (this.pos + 1 < buf.length) {
        const i = Math.floor(this.pos);
        const f = this.pos - i;
        out[n++] = buf[i] * (1 - f) + buf[i + 1] * f;
        this.pos += this.step;
      }
      const keep = Math.max(0, Math.floor(this.pos));
      this.buf = buf.slice(keep);
      this.pos -= keep;
      return out.subarray(0, n);
    }

    while (this.pos + half < buf.length) {
      const center = this.pos;
      const from = Math.max(0, Math.ceil(center - half));
      const to = Math.floor(center + half);
      let acc = 0;
      let norm = 0;
      for (let i = from; i <= to; i += 1) {
        const x = i - center;
        const arg = Math.PI * fc2 * x;
        const sinc = Math.abs(x) < 1e-9 ? 1 : Math.sin(arg) / arg;
        const hann = 0.5 * (1 + Math.cos((Math.PI * x) / half));
        const h = sinc * hann;
        acc += h * buf[i];
        norm += h;
      }
      out[n++] = norm !== 0 ? acc / norm : 0;
      this.pos += this.step;
    }

    const keep = Math.max(0, Math.floor(this.pos - half) - 1);
    this.buf = buf.slice(keep);
    this.pos -= keep;
    return out.subarray(0, n);
  }

  /** Сколько входных отсчётов нужно дописать нулями, чтобы выдать хвост. */
  get tailPadding(): number {
    return this.half + 1;
  }
}

/** Пересчёт готового куска целиком (диагностика, тесты). */
export function resampleTo16k(samples: Float32Array, rate: number, outRate = 16000): Float32Array {
  if (rate === outRate) return Float32Array.from(samples);
  const r = new StreamResampler(rate, outRate);
  const padded = new Float32Array(samples.length + r.tailPadding);
  padded.set(samples);
  const out = r.push(padded);
  return out.slice(0, Math.floor((samples.length * outRate) / rate));
}

/**
 * Снимает звук с узла Web Audio БЕЗ пропусков.
 *
 * Раньше кадры брались по таймеру: каждые 64 мс читалось «последнее, что есть в
 * анализаторе». Пока страница свободна, это работает. Но на странице крутятся
 * карта и визуализатор, главный поток иногда занят, таймер опаздывает — и часть
 * звука читается дважды, а часть не читается вообще. Нейросеть получала звук с
 * дырками и повторами и ошибалась.
 *
 * AudioWorklet работает в звуковом потоке и отдаёт все отсчёты подряд, пачками по
 * 1024. Если главный поток занят, пачки ждут в очереди, но не теряются.
 * Запасной вариант — ScriptProcessor (устарел, но есть везде).
 */

const WORKLET_NAME = "qorgau-capture";
const BLOCK = 1024;

const WORKLET_SOURCE = `
class QorgauCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(${BLOCK});
    this.n = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i += 1) {
        this.buf[this.n] = channel[i];
        this.n += 1;
        if (this.n === ${BLOCK}) {
          this.port.postMessage(this.buf);
          this.buf = new Float32Array(${BLOCK});
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("${WORKLET_NAME}", QorgauCapture);
`;

const loaded = new WeakSet<BaseAudioContext>();

export interface Capture {
  stop(): void;
}

export async function startCapture(
  context: AudioContext,
  node: AudioNode,
  onBlock: (samples: Float32Array) => void,
): Promise<Capture> {
  const mute = context.createGain();
  mute.gain.value = 0;

  try {
    if (!context.audioWorklet) throw new Error("AudioWorklet is not available");
    if (!loaded.has(context)) {
      const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: "application/javascript" }));
      try {
        await context.audioWorklet.addModule(url);
      } finally {
        URL.revokeObjectURL(url);
      }
      loaded.add(context);
    }
    // Моно: стерео-файл склеивается в один канал самим браузером.
    const worklet = new AudioWorkletNode(context, WORKLET_NAME, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
    });
    worklet.port.onmessage = (event: MessageEvent<Float32Array>) => onBlock(event.data);
    node.connect(worklet);
    // Без соединения с выходом браузер может не тянуть звук.
    worklet.connect(mute);
    mute.connect(context.destination);
    return {
      stop() {
        worklet.port.onmessage = null;
        for (const [from, to] of [[node, worklet], [worklet, mute], [mute, context.destination]] as const) {
          try {
            from.disconnect(to as AudioNode);
          } catch {
            // Уже разобрано.
          }
        }
        worklet.disconnect();
      },
    };
  } catch (err) {
    console.warn("[QORGAU] AudioWorklet unavailable, falling back to ScriptProcessor:", err);
    const processor = context.createScriptProcessor(BLOCK, 1, 1);
    processor.onaudioprocess = (e) => onBlock(new Float32Array(e.inputBuffer.getChannelData(0)));
    node.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
    return {
      stop() {
        processor.onaudioprocess = null;
        try {
          node.disconnect(processor);
        } catch {
          // Уже разобрано.
        }
        processor.disconnect();
        mute.disconnect();
      },
    };
  }
}

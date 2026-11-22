/**
 * ESP32-P4 camera over the USB cable (firmware esp32-object-cam, USB_STREAM=1).
 *
 * The board writes JPEG frames to its UART port (CH343 on the board), each as
 *   "QCAM" · JPEG length (u32 LE) · width (u16 LE) · height (u16 LE) · JPEG bytes.
 * Anything else on the line — the boot log at 115200 baud after a reset — is
 * skipped until the next "QCAM".
 */

/** Must match USB_BAUD in the firmware's settings.h. */
export const ESP32_CAM_BAUD = 2_000_000;

const MAGIC = [0x51, 0x43, 0x41, 0x4d]; // "QCAM"
const HEADER = 12;
/** A JPEG bigger than this is a misread length, not a frame. */
const MAX_JPEG = 1 << 20;

export interface CamFrame {
  jpeg: Uint8Array;
  width: number;
  height: number;
}

/**
 * Splits the byte stream into frames. Keeps what is left of a frame between
 * calls; drops bytes that cannot belong to one.
 */
export class FrameParser {
  private buf = new Uint8Array(0);

  push(chunk: Uint8Array): CamFrame[] {
    const joined = new Uint8Array(this.buf.length + chunk.length);
    joined.set(this.buf);
    joined.set(chunk, this.buf.length);
    let data = joined;
    const frames: CamFrame[] = [];

    for (;;) {
      const at = findMagic(data);
      if (at < 0) {
        // Keep a possible start of "QCAM" split across chunks.
        data = data.slice(Math.max(0, data.length - (MAGIC.length - 1)));
        break;
      }
      if (at > 0) data = data.slice(at);
      if (data.length < HEADER) break;

      const len = (data[4] | (data[5] << 8) | (data[6] << 16) | (data[7] << 24)) >>> 0;
      const width = data[8] | (data[9] << 8);
      const height = data[10] | (data[11] << 8);
      if (len < 4 || len > MAX_JPEG || !width || !height) {
        data = data.slice(1); // not a real header: look for the next one
        continue;
      }
      if (data.length < HEADER + len) break; // the rest is still on its way

      const jpeg = data.slice(HEADER, HEADER + len);
      data = data.slice(HEADER + len);
      // SOI … EOI, otherwise bytes were lost on the way.
      if (jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[len - 2] === 0xff && jpeg[len - 1] === 0xd9) {
        frames.push({ jpeg, width, height });
      }
    }

    this.buf = data;
    return frames;
  }
}

function findMagic(data: Uint8Array): number {
  outer: for (let i = 0; i + MAGIC.length <= data.length; i++) {
    for (let k = 0; k < MAGIC.length; k++) if (data[i + k] !== MAGIC[k]) continue outer;
    return i;
  }
  return -1;
}

interface SerialPortLike {
  open(options: { baudRate: number; bufferSize?: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  setSignals?(signals: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
}

interface SerialLike {
  requestPort(): Promise<SerialPortLike>;
}

function serialApi(): SerialLike | null {
  if (typeof navigator === "undefined") return null;
  return ((navigator as unknown as { serial?: SerialLike }).serial ?? null);
}

export function isSerialSupported(): boolean {
  return serialApi() !== null;
}

export interface Esp32SerialCamera {
  close(): Promise<void>;
}

/**
 * Asks for the board's port (must run inside a click), opens it and calls
 * `onFrame` for every whole frame. `onEnd` fires once if the cable is pulled
 * or the port fails; not after `close()`.
 */
export async function openEsp32SerialCamera(
  onFrame: (frame: CamFrame) => void,
  onEnd: (err: unknown) => void,
): Promise<Esp32SerialCamera> {
  const api = serialApi();
  if (!api) throw Object.assign(new Error("Web Serial unavailable"), { name: "NotSupportedError" });
  const port = await api.requestPort();
  await port.open({ baudRate: ESP32_CAM_BAUD, bufferSize: 1 << 20 });
  try {
    // Both lines low: the auto-reset circuit leaves the board running.
    await port.setSignals?.({ dataTerminalReady: false, requestToSend: false });
  } catch {
    /* some drivers cannot set the lines; the board may then reset once */
  }

  let closed = false;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const parser = new FrameParser();

  const pump = async () => {
    try {
      while (!closed && port.readable) {
        reader = port.readable.getReader();
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) for (const frame of parser.push(value)) onFrame(frame);
          }
        } finally {
          reader.releaseLock();
          reader = null;
        }
      }
      if (!closed) onEnd(new Error("port closed"));
    } catch (err) {
      if (!closed) onEnd(err);
    }
  };
  void pump();

  return {
    async close() {
      if (closed) return;
      closed = true;
      try {
        await reader?.cancel();
      } catch {
        /* already gone */
      }
      try {
        await port.close();
      } catch {
        /* the cable was pulled: nothing to close */
      }
    },
  };
}

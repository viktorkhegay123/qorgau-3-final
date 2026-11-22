/**
 * Frames of the ESP32-P4 camera that reach the site through the Wi-Fi
 * receiver (firmware/wifi_gateway 3.1+): the camera sends them to the
 * receiver over QORGAU-NET, the receiver prints each as a JSON line on the
 * same USB port as the trap packets:
 *
 *   {"cam":"CAM-1","event":"connected"}
 *   {"cam":"CAM-1","w":800,"h":640,"jpg":"<base64 JPEG>"}
 *
 * The serial reader (src/lib/audio/serialSensor.ts) hands them here; the
 * camera panel listens. A tiny bus keeps the receiver's port and the camera
 * panel apart: whichever board connection reads the line, the panel gets it.
 */

export interface GatewayCamFrame {
  /** "CAM-1" — the camera's number from its firmware (CAM_ID). */
  id: string;
  width: number;
  height: number;
  jpeg: Uint8Array;
}

type Listener = (frame: GatewayCamFrame) => void;

const listeners = new Set<Listener>();
let lastFrameAt = 0;
let lastConnected: string | null = null;

export function onGatewayCamFrame(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function emitGatewayCamFrame(frame: GatewayCamFrame): void {
  lastFrameAt = Date.now();
  for (const listener of listeners) listener(frame);
}

/** When the last frame arrived (ms), 0 if never. */
export function lastGatewayCamFrameAt(): number {
  return lastFrameAt;
}

export function noteGatewayCamConnected(id: string): void {
  lastConnected = id;
}

/** The camera that last said hello to the receiver, if any. */
export function lastGatewayCam(): string | null {
  return lastConnected;
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** One serial line → frame, or null if the line is not a camera frame. */
export function parseGatewayCamLine(packet: Record<string, unknown>): GatewayCamFrame | null {
  if (typeof packet.cam !== "string" || typeof packet.jpg !== "string") return null;
  const width = Number(packet.w);
  const height = Number(packet.h);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  const jpeg = base64ToBytes(packet.jpg);
  // SOI … EOI, otherwise the line was cut.
  const n = jpeg.length;
  if (n < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[n - 2] !== 0xff || jpeg[n - 1] !== 0xd9) return null;
  return { id: packet.cam, width, height, jpeg };
}

import { AUDIO } from "./en/audio";
import { CALIBRATION } from "./en/calibration";
import { MICDIAG } from "./en/micdiag";
import { TRAIN } from "./en/train";
import { COMMON } from "./en/common";
import { PAGES } from "./en/pages";
import { SENSOR } from "./en/sensor";

/**
 * English text, keyed by the Russian original used in the code.
 * One file per area of the app lives in ./en; add new strings there.
 */
export const EN: Record<string, string> = {
  ...COMMON,
  ...SENSOR,
  ...AUDIO,
  ...CALIBRATION,
  ...MICDIAG,
  ...TRAIN,
  ...PAGES,
};

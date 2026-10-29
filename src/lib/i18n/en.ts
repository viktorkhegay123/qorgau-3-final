import { AUDIO } from "./en/audio";
import { CLOUD } from "./en/cloud";
import { ALERTS } from "./en/alerts";
import { MICDIAG } from "./en/micdiag";
import { COMMON } from "./en/common";
import { PAGES } from "./en/pages";
import { SENSOR } from "./en/sensor";
import { VISION } from "./en/vision";
import { WILDLIFE } from "./en/wildlife";

/**
 * English text, keyed by the Russian original used in the code.
 * One file per area of the app lives in ./en; add new strings there.
 */
export const EN: Record<string, string> = {
  ...ALERTS,
  ...COMMON,
  ...SENSOR,
  ...AUDIO,
  ...MICDIAG,
  ...PAGES,
  ...VISION,
  ...CLOUD,
  ...WILDLIFE,
};


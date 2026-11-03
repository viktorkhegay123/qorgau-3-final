/**
 * Какие метки AudioSet (их же используют FSD50K и YAMNet) — наши классы.
 * Одно место для загрузки записей (fetch-more-corpus.mjs) и для учителя
 * (yamnet-teacher.mjs), чтобы «птица» значила одно и то же.
 */

/** Метки в одном виде: «Bird vocalization, bird call» и Bird_vocalization_and_bird_call → bird_vocalization_and_bird_call. */
export const norm = (s) => s.toLowerCase().replace(/, /g, "_and_").replace(/ /g, "_");

export const GROUPS = {
  dog: ["dog", "bark", "howl", "bow-wow", "yip", "whimper_(dog)"],
  voice: [
    "speech", "male_speech_and_man_speaking", "female_speech_and_woman_speaking", "child_speech_and_kid_speaking",
    "conversation", "narration_and_monologue", "laughter", "shout", "yell", "screaming", "crying_and_sobbing",
    "baby_cry_and_infant_cry", "whispering", "cough", "sneeze",
  ],
  animal: [
    "bird", "bird_vocalization_and_bird_call_and_bird_song", "chirp_and_tweet", "crow", "caw", "fowl",
    "chicken_and_rooster", "crowing_and_cock-a-doodle-doo", "frog", "croak", "insect", "cricket", "cat", "meow",
    "cattle_and_bovinae", "moo", "pig", "oink", "sheep", "bleat", "goat", "owl", "pigeon_and_dove", "coo",
    "squawk", "duck", "quack", "goose",
  ],
  vehicle: [
    "car", "car_passing_by", "engine", "motor_vehicle_(road)", "truck", "bus", "motorcycle", "idling",
    "accelerating_and_revving_and_vroom", "medium_engine_(mid_frequency)", "heavy_engine_(low_frequency)", "engine_starting",
  ],
  chainsaw: ["chainsaw"],
  gunshot: ["gunshot_and_gunfire", "machine_gun", "fusillade", "artillery_fire", "cap_gun"],
  nature: [
    "rain", "raindrop", "rain_on_surface", "wind", "rustling_leaves", "thunder", "thunderstorm", "stream",
    "waterfall", "ocean", "waves_and_surf", "fire", "crackle", "wind_noise_(microphone)",
  ],
};

/** «Трудные отрицательные»: звуки, похожие на тревожные, но не они. */
export const OTHER_LABELS = [
  "drill", "hammer", "jackhammer", "sawing", "knock", "door", "clapping", "walk_and_footsteps", "typing",
  "computer_keyboard", "siren", "bell", "church_bell", "tick-tock", "clock", "keys_jangling", "scissors",
  "zipper_(clothing)", "lawn_mower", "power_tool", "slam", "chopping_(food)", "wood",
];

/** Широкие родители: с ними запись — не «другое», даже если наш класс не назван. */
export const BROAD_LABELS = ["human_voice", "vehicle", "animal", "domestic_animals_and_pets", "wild_animals", "music", "explosion", "fireworks"];

const lookup = new Map();
for (const [cls, labels] of Object.entries(GROUPS)) for (const l of labels) lookup.set(l, cls);
const otherSet = new Set(OTHER_LABELS);
const broadSet = new Set(BROAD_LABELS);

/**
 * Наш класс записи по её меткам или null. Берётся, только если метки указывают ровно
 * на один класс: «птица и ветер» или «речь и собака» — непонятно, чему учить.
 */
export function classOf(labels) {
  const hits = new Set();
  let other = false, broad = false;
  for (const raw of labels) {
    const l = norm(raw);
    if (lookup.has(l)) hits.add(lookup.get(l));
    if (otherSet.has(l)) other = true;
    if (broadSet.has(l)) broad = true;
  }
  if (hits.size === 1) return [...hits][0];
  if (hits.size === 0 && other && !broad) return "other";
  return null;
}

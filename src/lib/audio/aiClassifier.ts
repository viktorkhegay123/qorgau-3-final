/**
 * Нейросетевой классификатор звука на базе Audio Spectrogram Transformer (AST).
 * 
 * Модель обучена на корпусе Google AudioSet (2+ млн размеченных аудиозаписей, 527 классов).
 * Работает полностью в браузере через ONNX Runtime / WebAssembly (Transformers.js)
 * без обращения к серверу.
 */

import { tr } from "@/lib/i18n";
import type { Classification, SoundClass } from "@/lib/types";

export interface AiPrediction {
  label: string;
  score: number;
}

export interface AiVerdict {
  classification: Classification;
  top: SoundClass;
  topValue: number;
  rawTopLabel: string;
  danger: boolean;
  reasons: string[];
}

// Маппинг 527 классов AudioSet в 8 целевых категорий системы QORGAU
const AUDIOSET_TO_QORGAU: Record<string, SoundClass> = {
  // Выстрелы и взрывы (Опасность: Браконьерство)
  "Gunshot, gunfire": "gunshot",
  "Machine gun": "gunshot",
  "Cap gun": "gunshot",
  "Fusillade": "gunshot",
  "Artillery fire": "gunshot",
  "Explosion": "gunshot",
  "Burst, pop": "gunshot",
  "Fireworks": "gunshot",
  "Firecracker": "gunshot",
  "Bang": "gunshot",
  "Blast": "gunshot",
  "Eruption": "gunshot",

  // Бензопилы и вырубка (Опасность: Незаконная рубка)
  "Chainsaw": "chainsaw",
  "Sawing": "chainsaw",
  "Handsaw, sawing": "chainsaw",
  "Power tool": "chainsaw",
  "Wood": "chainsaw",
  "Lawn mower": "chainsaw",
  "Weed trimmer": "chainsaw",
  "Drill": "chainsaw",
  "Jackhammer": "chainsaw",
  "Hammer": "chainsaw",

  // Транспорт и техника (Подозрительная активность)
  "Vehicle": "vehicle",
  "Motor vehicle (road)": "vehicle",
  "Car": "vehicle",
  "Car passing by": "vehicle",
  "Truck": "vehicle",
  "Motorcycle": "vehicle",
  "Engine": "vehicle",
  "Engine starting": "vehicle",
  "Idling": "vehicle",
  "Accelerating, revving, vroom": "vehicle",
  "Traffic noise, roadway noise": "vehicle",
  "Bus": "vehicle",
  "Train": "vehicle",
  "Emergency vehicle": "vehicle",
  "Siren": "vehicle",
  "Boat, Water vehicle": "vehicle",
  "Motorboat, speedboat": "vehicle",
  "Aircraft": "vehicle",
  "Helicopter": "vehicle",
  "Heavy engine (low frequency)": "vehicle",
  "Jet engine": "vehicle",

  // Лай собак (Браконьерская охота)
  "Dog": "dog",
  "Bark": "dog",
  "Yip": "dog",
  "Howl": "dog",
  "Bow-wow": "dog",
  "Growling": "dog",
  "Whimper (dog)": "dog",
  "Canidae, dogs, wolves": "dog",

  // Голоса людей (Нарушители в зоне покоя)
  "Speech": "voice",
  "Male speech, man speaking": "voice",
  "Female speech, woman speaking": "voice",
  "Child speech, kid speaking": "voice",
  "Human voice": "voice",
  "Conversation": "voice",
  "Narration, monologue": "voice",
  "Babbling": "voice",
  "Speech babble": "voice",
  "Hubbub, speech noise, speech babble": "voice",
  "Shout": "voice",
  "Bellow": "voice",
  "Whoop": "voice",
  "Yell": "voice",
  "Children shouting": "voice",
  "Screaming": "voice",
  "Whispering": "voice",
  "Laughter": "voice",
  "Giggle": "voice",
  "Snicker": "voice",
  "Belly laugh": "voice",
  "Chuckle, chortle": "voice",
  "Crying, sobbing": "voice",
  "Baby cry, infant cry": "voice",
  "Whimper": "voice",
  "Wail, moan": "voice",
  "Sigh": "voice",
  "Singing": "voice",
  "Choir": "voice",
  "Chant": "voice",
  "Mantra": "voice",
  "Cough": "voice",
  "Throat clearing": "voice",
  "Sneeze": "voice",
  "Gasp": "voice",
  "Pant": "voice",
  "Snort": "voice",
  "Yawn": "voice",
  "Cheering": "voice",
  "Applause": "voice",
  "Crowd": "voice",
  "Breathing": "voice",
  "Clapping": "voice",
  "Footsteps": "voice",

  // Дикие звери и редкие птицы (Фауна нацпарка)
  "Animal": "animal",
  "Wild animals": "animal",
  "Bird": "animal",
  "Bird vocalization, bird call, bird song": "animal",
  "Chirp, tweet": "animal",
  "Squawk": "animal",
  "Pigeon, dove": "animal",
  "Coo": "animal",
  "Crow": "animal",
  "Caw": "animal",
  "Owl": "animal",
  "Hoot": "animal",
  "Bird flight, flapping wings": "animal",
  "Roaring cats (lions, tigers)": "animal",
  "Roar": "animal",
  "Cat": "animal",
  "Purr": "animal",
  "Meow": "animal",
  "Hiss": "animal",
  "Livestock, farm animals": "animal",
  "Cattle, bovinae": "animal",
  "Moo": "animal",
  "Sheep": "animal",
  "Bleat": "animal",
  "Goat": "animal",
  "Horse": "animal",
  "Neigh, whinny": "animal",
  "Fowl": "animal",
  "Chicken, rooster": "animal",
  "Cluck": "animal",
  "Crowing, cock-a-doodle-doo": "animal",
  "Duck": "animal",
  "Quack": "animal",
  "Goose": "animal",
  "Honk": "animal",
  "Frog": "animal",
  "Croak": "animal",
  "Snake": "animal",
  "Rattle": "animal",
  "Rodents, rats, mice": "animal",
  "Insect": "animal",
  "Cricket": "animal",
  "Mosquito": "animal",
  "Fly, housefly": "animal",
  "Buzz": "animal",

  // Природные шумы (Фон)
  "Wind": "nature",
  "Wind noise (microphone)": "nature",
  "Rustling leaves": "nature",
  "Thunderstorm": "nature",
  "Thunder": "nature",
  "Water": "nature",
  "Rain": "nature",
  "Raindrop": "nature",
  "Rain on surface": "nature",
  "Stream, creek": "nature",
  "Waterfall": "nature",
  "Ocean": "nature",
  "Waves, surf": "nature",

  // Тишина и фоновые шумы
  "Silence": "other",
  "White noise": "other",
  "Pink noise": "other",
  "Static": "other",
  "Hum": "other",
  "Noise": "other",
  "Music": "other",
  "Musical instrument": "other",
};

// Функция сопоставления произвольного названия AudioSet в класс QORGAU
export function mapAudioSetLabel(rawLabel: string): SoundClass {
  const clean = rawLabel.trim();
  if (AUDIOSET_TO_QORGAU[clean]) {
    return AUDIOSET_TO_QORGAU[clean];
  }

  const lower = clean.toLowerCase();
  if (/gun|shot|firearm|explos|artillery|firework|blast|bullet|rifle|pistol|weapon|cannon|pop\b/i.test(lower)) return "gunshot";
  if (/chainsaw|sawing|handsaw|woodcut|mower|power tool|trimmer|saw\b|jackhammer|axe|chopping/i.test(lower)) return "chainsaw";
  if (/vehicle|car\b|motor|truck|engine|traffic|siren|aircraft|boat|train|helicopter|tractor|bus\b|vroom|idling/i.test(lower)) return "vehicle";
  if (/dog|bark|howl|canine|puppy|growl|bow-wow|wolf|wolves/i.test(lower)) return "dog";
  if (/speech|voice|speak|shout|scream|laugh|sing|whisper|yell|human|talk|monologue|dialog|conversation|narration|babbl|cough|gasp|sneeze|footstep|applause|cheer|crowd|mumble|grunt|sigh|throat|snicker|chuckle/i.test(lower)) return "voice";
  if (/bird|chirp|animal|cat\b|feline|wildlife|roar|croak|insect|tweet|squawk|caw|owl|frog|duck|goose|hen|rooster|bee|cricket|horse|cattle|moo|quack|growl|purr|meow|snarl|hiss/i.test(lower)) return "animal";
  if (/wind|rain|water|thunder|stream|waterfall|nature|leaves|storm|waves|ocean|sea|weather|creek/i.test(lower)) return "nature";

  return "other";
}

let classifierPipeline: any = null;
let modelLoadingPromise: Promise<any> | null = null;
let modelLoadError: string | null = null;

export function isAiModelReady(): boolean {
  return classifierPipeline !== null;
}

export function getAiModelError(): string | null {
  return modelLoadError;
}

/**
 * Инициализирует и загружает веса модели AST в браузере.
 */
export async function loadAiClassifier(
  onProgress?: (progress: { status: string; progress?: number; file?: string }) => void,
): Promise<any> {
  if (classifierPipeline) return classifierPipeline;
  if (modelLoadingPromise) return modelLoadingPromise;

  modelLoadingPromise = (async () => {
    try {
      // @ts-ignore - Optional runtime dependency for experimental AST AI
      const { pipeline, env } = await import("@huggingface/transformers");

      // Настройка кэша и бэкенда
      if (typeof window !== "undefined") {
        env.allowLocalModels = false;
        env.useBrowserCache = true;
      }

      const classifier = await pipeline(
        "audio-classification",
        "Xenova/ast-finetuned-audioset-10-10-0.4593",
        {
          dtype: "q8",
          progress_callback: onProgress,
        },
      );

      classifierPipeline = classifier;
      modelLoadError = null;
      return classifier;
    } catch (err) {
      modelLoadError = err instanceof Error ? err.message : String(err);
      console.warn("[QORGAU AI] Failed to load AST Audio model:", err);
      modelLoadingPromise = null;
      throw err;
    }
  })();

  return modelLoadingPromise;
}

/**
 * Запускает классификацию порции аудио (Float32Array 16 kHz) через нейросеть AST.
 */
export async function classifyAudioWithAi(
  audioData: Float32Array,
): Promise<AiVerdict | null> {
  if (!classifierPipeline) {
    try {
      await loadAiClassifier();
    } catch {
      return null;
    }
  }

  try {
    // Получаем топ-8 предсказаний нейросети
    const results: AiPrediction[] = await classifierPipeline(audioData, { top_k: 8 });
    if (!results || results.length === 0) return null;

    // Аккумулируем вероятности по 8 классам QORGAU
    const classScores: Record<SoundClass, number> = {
      gunshot: 0,
      chainsaw: 0,
      vehicle: 0,
      dog: 0,
      voice: 0,
      animal: 0,
      nature: 0,
      other: 0,
    };

    let highestSingleScore = 0;
    let topMatchedLabel = results[0].label;
    let topMatchedClass: SoundClass = "other";

    for (const pred of results) {
      const targetClass = mapAudioSetLabel(pred.label);
      const score = Math.max(0, Math.min(1, pred.score));
      classScores[targetClass] += score;

      if (score > highestSingleScore) {
        highestSingleScore = score;
        topMatchedLabel = pred.label;
        topMatchedClass = targetClass;
      }
    }

    // Нормализуем распределение в шкалу 0..100%
    const sum = Object.values(classScores).reduce((a, b) => a + b, 0);
    const classification: Classification = {
      gunshot: Math.round(Math.min(100, sum > 0 ? (classScores.gunshot / sum) * 100 : 0)),
      chainsaw: Math.round(Math.min(100, sum > 0 ? (classScores.chainsaw / sum) * 100 : 0)),
      vehicle: Math.round(Math.min(100, sum > 0 ? (classScores.vehicle / sum) * 100 : 0)),
      dog: Math.round(Math.min(100, sum > 0 ? (classScores.dog / sum) * 100 : 0)),
      voice: Math.round(Math.min(100, sum > 0 ? (classScores.voice / sum) * 100 : 0)),
      animal: Math.round(Math.min(100, sum > 0 ? (classScores.animal / sum) * 100 : 0)),
      nature: Math.round(Math.min(100, sum > 0 ? (classScores.nature / sum) * 100 : 0)),
      other: Math.round(Math.min(100, sum > 0 ? (classScores.other / sum) * 100 : 0)),
    };

    // Находим доминирующий класс
    let topClass: SoundClass = topMatchedClass;
    let topVal = classification[topClass];

    for (const [k, v] of Object.entries(classification)) {
      if (v > topVal) {
        topVal = v;
        topClass = k as SoundClass;
      }
    }

    const isDanger = topClass === "gunshot" || topClass === "chainsaw";

    const reasons: string[] = [
      tr("Нейросеть AST: обнаружен паттерн «{label}» ({pct}%)", {
        label: topMatchedLabel,
        pct: Math.round(highestSingleScore * 100),
      }),
      tr("Класс AudioSet: {name}", { name: topClass.toUpperCase() }),
    ];

    if (results.length > 1 && results[1].score > 0.15) {
      reasons.push(
        tr("Вторичный признак: «{label}» ({pct}%)", {
          label: results[1].label,
          pct: Math.round(results[1].score * 100),
        }),
      );
    }

    return {
      classification,
      top: topClass,
      topValue: topVal,
      rawTopLabel: topMatchedLabel,
      danger: isDanger,
      reasons,
    };
  } catch (err) {
    console.error("[QORGAU AI] Inference error:", err);
    return null;
  }
}


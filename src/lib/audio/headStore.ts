import type { Head } from "./head";

/**
 * Обученная «голова» хранится в браузере (localStorage, ~60 КБ) и применяется,
 * пока включён переключатель «Использовать моё обучение».
 */

const HEAD_KEY = "qorgau.head.v1";
const USE_KEY = "qorgau.head.use.v1";

let cached: Head | null | undefined;
let enabled: boolean | undefined;

function readHead(): Head | null {
  try {
    const raw = localStorage.getItem(HEAD_KEY);
    if (!raw) return null;
    const head = JSON.parse(raw) as Head;
    return Array.isArray(head.classes) && Array.isArray(head.weights) ? head : null;
  } catch {
    return null;
  }
}

export function loadStoredHead(): Head | null {
  if (cached === undefined) cached = readHead();
  return cached;
}

export function saveHead(head: Head): void {
  cached = head;
  try {
    localStorage.setItem(HEAD_KEY, JSON.stringify(head));
  } catch {
    // Переполнено или запрещено: голова останется на время сессии.
  }
}

export function clearHead(): void {
  cached = null;
  try {
    localStorage.removeItem(HEAD_KEY);
  } catch {
    // Нечего чистить.
  }
}

export function isHeadEnabled(): boolean {
  if (enabled === undefined) {
    try {
      enabled = localStorage.getItem(USE_KEY) !== "0";
    } catch {
      enabled = true;
    }
  }
  return enabled;
}

export function setHeadEnabled(on: boolean): void {
  enabled = on;
  try {
    localStorage.setItem(USE_KEY, on ? "1" : "0");
  } catch {
    // Не запомнится — переключится заново при следующем запуске.
  }
}

/** Голова, которая сейчас решает: обучена и не выключена. */
export function getActiveHead(): Head | null {
  return isHeadEnabled() ? loadStoredHead() : null;
}

import {
  SOUND_CLASS_LABELS,
  SOURCE_LABELS,
  type SoundClass,
  type SoundEvent,
} from "@/lib/types";

/**
 * Юридическая квалификация инцидентов по Уголовному кодексу Республики Казахстан (УК РК)
 * для оперативного акта фиксации егерской службы РГКП «ПО «Охотзоопром».
 */
export interface LegalArticleInfo {
  code: string;
  article: string;
  title: string;
  sanction: string;
}

export const LEGAL_QUALIFICATIONS: Record<SoundClass, LegalArticleInfo> = {
  gunshot: {
    code: "ст. 337 УК РК",
    article: "Статья 337 Уголовного кодекса РК",
    title: "Незаконная охота",
    sanction:
      "Охота с применением огнестрельного оружия на особо охраняемых природных территориях (ООПТ) либо в отношении редких и находящихся под угрозой исчезновения видов. Наказывается штрафом до 3000 МРП либо лишением свободы на срок до 3 лет с конфискацией орудий охоты и транспортных средств.",
  },
  chainsaw: {
    code: "ст. 340 УК РК",
    article: "Статья 340 Уголовного кодекса РК",
    title: "Незаконная порубка, уничтожение или повреждение деревьев и кустарников",
    sanction:
      "Незаконная порубка деревьев, входящих в лесной фонд особо охраняемых природных территорий национального парка. Наказывается штрафом до 1000 МРП, исправительными работами либо арестом до 50 суток.",
  },
  vehicle: {
    code: "ст. 337 ч. 4 УК РК / ст. 380 КоАП РК",
    article: "Статья 337 ч. 4 УК РК / Статья 380 КоАП РК",
    title: "Незаконная охота с применением механических транспортных средств / Нарушение режима ООПТ",
    sanction:
      "Применение механических транспортных средств при незаконной охоте либо въезд автотранспорта в заповедное ядро нацпарка. Влечет конфискацию транспорта и уголовную ответственность до 5 лет лишения свободы.",
  },
  voice: {
    code: "ст. 337 / ст. 339 УК РК",
    article: "Статья 337 / Статья 339 Уголовного кодекса РК",
    title: "Попытка незаконной охоты / Незаконное обращение с редкими видами (снежный барс, архар)",
    sanction:
      "Нахождение в зоне покоя нацпарка вне туристических троп, создание угрозы популяциям снежного барса (Uncia uncia) и тяньшанского бурого медведя. Наказывается лишением свободы на срок от 3 до 7 лет.",
  },
  dog: {
    code: "ст. 337 УК РК / ст. 382 КоАП РК",
    article: "Статья 337 УК РК / Статья 382 КоАП РК",
    title: "Незаконная охота с охотничьими собаками без путевки и разрешения",
    sanction:
      "Нахождение в охотничьих угодьях нацпарка с собаками охотничьих пород приравнивается к производству охоты. Штраф с конфискацией добычи и лишением права охоты.",
  },
  animal: {
    code: "ст. 339 УК РК",
    article: "Статья 339 Уголовного кодекса РК",
    title: "Мониторинг краснокнижной фауны (дикие звери, редкие птицы)",
    sanction: "Особая охрана среды обитания краснокнижных животных Иле-Алатау.",
  },
  nature: {
    code: "Фоновый мониторинг",
    article: "Экологический мониторинг",
    title: "Естественные природные шумы",
    sanction: "Штатный акустический фон лесного массива.",
  },
  other: {
    code: "Фоновый мониторинг",
    article: "Экологический мониторинг",
    title: "Фоновая тишина",
    sanction: "Штатный акустический фон лесного массива.",
  },
};

/**
 * Экранирование значений для формата CSV.
 */
function escapeCsv(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return '""';
  const str = String(value).replace(/"/g, '""');
  return `"${str}"`;
}

/**
 * Экспортирует массив инцидентов в CSV файл и инициирует скачивание в браузере.
 */
export function exportIncidentsToCsv(events: SoundEvent[]): void {
  if (typeof window === "undefined" || events.length === 0) return;

  const headers = [
    "№ п/п",
    "ID инцидента",
    "Дата и время (ISO)",
    "Дата и время (Местное)",
    "ID устройства",
    "Название датчика / поста",
    "Широта (Lat)",
    "Долгота (Lng)",
    "Класс опасности",
    "Достоверность (%)",
    "Источник фиксации",
    "Акустические/визуальные признаки",
    "Правовая статья УК РК",
    "Санкция законодательства РК",
  ];

  const rows = events.map((ev, idx) => {
    const d = new Date(ev.at);
    const dateLocal = d.toLocaleString("ru-RU");
    const label = SOUND_CLASS_LABELS[ev.sound] ?? ev.sound;
    const src = SOURCE_LABELS[ev.source] ?? ev.source;
    const reasons = ev.reasons.join("; ");
    const legal = LEGAL_QUALIFICATIONS[ev.sound];

    return [
      idx + 1,
      ev.id,
      d.toISOString(),
      dateLocal,
      ev.deviceId,
      ev.deviceName || ev.deviceId,
      ev.lat !== undefined ? ev.lat.toFixed(6) : "",
      ev.lng !== undefined ? ev.lng.toFixed(6) : "",
      label,
      `${ev.value}%`,
      src,
      reasons,
      legal?.code || "",
      legal?.sanction || "",
    ]
      .map(escapeCsv)
      .join(",");
  });

  // UTF-8 BOM (\uFEFF) гарантирует корректное открытие кириллицы в Excel на Windows
  const csvContent = "\uFEFF" + [headers.map(escapeCsv).join(","), ...rows].join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  const stamp = new Date().toISOString().slice(0, 10);
  a.download = `qorgau-incidents-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Генерирует официальный номер Акта фиксации: QRG-ACT-YYYY-XXXX
 */
export function generateActNumber(event: SoundEvent): string {
  const year = new Date(event.at).getFullYear();
  const sub = event.id.replace(/[^A-Za-z0-9]/g, "").slice(-4).toUpperCase();
  return `QRG-ACT-${year}-${sub.padStart(4, "0")}`;
}

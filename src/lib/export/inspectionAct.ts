import { localeOf, tr } from "@/lib/i18n";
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
    get code() {
      return tr("ст. 337 УК РК");
    },
    get article() {
      return tr("Статья 337 Уголовного кодекса РК");
    },
    get title() {
      return tr("Незаконная охота");
    },
    get sanction() {
      return tr("Охота с применением огнестрельного оружия на особо охраняемых природных территориях (ООПТ) либо в отношении редких и находящихся под угрозой исчезновения видов. Наказывается штрафом до 3000 МРП либо лишением свободы на срок до 3 лет с конфискацией орудий охоты и транспортных средств.");
    },
  },
  chainsaw: {
    get code() {
      return tr("ст. 340 УК РК");
    },
    get article() {
      return tr("Статья 340 Уголовного кодекса РК");
    },
    get title() {
      return tr("Незаконная порубка, уничтожение или повреждение деревьев и кустарников");
    },
    get sanction() {
      return tr("Незаконная порубка деревьев, входящих в лесной фонд особо охраняемых природных территорий национального парка. Наказывается штрафом до 1000 МРП, исправительными работами либо арестом до 50 суток.");
    },
  },
  vehicle: {
    get code() {
      return tr("ст. 337 ч. 4 УК РК / ст. 380 КоАП РК");
    },
    get article() {
      return tr("Статья 337 ч. 4 УК РК / Статья 380 КоАП РК");
    },
    get title() {
      return tr("Незаконная охота с применением механических транспортных средств / Нарушение режима ООПТ");
    },
    get sanction() {
      return tr("Применение механических транспортных средств при незаконной охоте либо въезд автотранспорта в заповедное ядро нацпарка. Влечет конфискацию транспорта и уголовную ответственность до 5 лет лишения свободы.");
    },
  },
  voice: {
    get code() {
      return tr("ст. 337 / ст. 339 УК РК");
    },
    get article() {
      return tr("Статья 337 / Статья 339 Уголовного кодекса РК");
    },
    get title() {
      return tr("Попытка незаконной охоты / Незаконное обращение с редкими видами (снежный барс, архар)");
    },
    get sanction() {
      return tr("Нахождение в зоне покоя нацпарка вне туристических троп, создание угрозы популяциям снежного барса (Uncia uncia) и тяньшанского бурого медведя. Наказывается лишением свободы на срок от 3 до 7 лет.");
    },
  },
  dog: {
    get code() {
      return tr("ст. 337 УК РК / ст. 382 КоАП РК");
    },
    get article() {
      return tr("Статья 337 УК РК / Статья 382 КоАП РК");
    },
    get title() {
      return tr("Незаконная охота с охотничьими собаками без путевки и разрешения");
    },
    get sanction() {
      return tr("Нахождение в охотничьих угодьях нацпарка с собаками охотничьих пород приравнивается к производству охоты. Штраф с конфискацией добычи и лишением права охоты.");
    },
  },
  animal: {
    get code() {
      return tr("ст. 339 УК РК");
    },
    get article() {
      return tr("Статья 339 Уголовного кодекса РК");
    },
    get title() {
      return tr("Мониторинг краснокнижной фауны (дикие звери, редкие птицы)");
    },
    get sanction() {
      return tr("Особая охрана среды обитания краснокнижных животных Иле-Алатау.");
    },
  },
  nature: {
    get code() {
      return tr("Фоновый мониторинг");
    },
    get article() {
      return tr("Экологический мониторинг");
    },
    get title() {
      return tr("Естественные природные шумы");
    },
    get sanction() {
      return tr("Штатный акустический фон лесного массива.");
    },
  },
  other: {
    get code() {
      return tr("Фоновый мониторинг");
    },
    get article() {
      return tr("Экологический мониторинг");
    },
    get title() {
      return tr("Фоновая тишина");
    },
    get sanction() {
      return tr("Штатный акустический фон лесного массива.");
    },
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
    tr("№ п/п"),
    tr("ID инцидента"),
    tr("Дата и время (ISO)"),
    tr("Дата и время (Местное)"),
    tr("ID устройства"),
    tr("Название датчика / поста"),
    tr("Широта (Lat)"),
    tr("Долгота (Lng)"),
    tr("Класс опасности"),
    tr("Достоверность (%)"),
    tr("Источник фиксации"),
    tr("Акустические/визуальные признаки"),
    tr("Правовая статья УК РК"),
    tr("Санкция законодательства РК"),
  ];

  const rows = events.map((ev, idx) => {
    const d = new Date(ev.at);
    const dateLocal = d.toLocaleString(localeOf());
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

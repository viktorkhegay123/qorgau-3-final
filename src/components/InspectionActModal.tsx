"use client";

import { useEffect, useRef } from "react";
import { useLang } from "@/context/LanguageContext";
import { generateActNumber, LEGAL_QUALIFICATIONS } from "@/lib/export/inspectionAct";
import { SOUND_CLASS_LABELS, SOURCE_LABELS, type SoundEvent } from "@/lib/types";

export interface InspectionActModalProps {
  event: SoundEvent | null;
  onClose: () => void;
}

export function InspectionActModal({ event, onClose }: InspectionActModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const { t, locale } = useLang();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  if (!event) return null;

  const actNum = generateActNumber(event);
  const dateObj = new Date(event.at);
  const dateStr = dateObj.toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const timeStr = dateObj.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const soundLabel = SOUND_CLASS_LABELS[event.sound] ?? event.sound;
  const sourceLabel = SOURCE_LABELS[event.source] ?? event.source;
  const legal = LEGAL_QUALIFICATIONS[event.sound] ?? LEGAL_QUALIFICATIONS.other;

  const printAct = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-sm animate-fade-in overflow-y-auto">
      {/* Container */}
      <div
        ref={modalRef}
        className="relative my-auto flex max-h-[92vh] w-full max-w-3xl flex-col rounded-2xl bg-white text-neutral-900 shadow-2xl overflow-hidden border border-neutral-300 print:max-h-none print:w-full print:border-none print:shadow-none print:p-0"
      >
        {/* Top action bar (hidden during print) */}
        <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-6 py-3.5 print:hidden">
          <div className="flex items-center gap-2">
            <span className="flex h-2.5 w-2.5 rounded-full bg-danger animate-pulse" />
            <span className="text-sm font-semibold text-neutral-800">
              {t("Официальный акт фиксации правонарушения")}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={printAct}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-800 active:scale-95"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="6 9 6 2 18 2 18 9" />
                <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                <rect x="6" y="14" width="12" height="8" />
              </svg>
              {t("Распечатать акт (PDF)")}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-neutral-500 hover:bg-neutral-200 transition"
              aria-label={t("Закрыть")}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Scrollable Printable Document Body */}
        <div className="overflow-y-auto px-8 py-8 print:overflow-visible print:p-0 font-serif text-neutral-900 leading-relaxed">
          {/* Header of the official form */}
          <div className="text-center border-b-2 border-neutral-900 pb-5 mb-6">
            <div className="text-[11px] uppercase tracking-widest text-neutral-600 font-sans font-bold">
              {t("Министерство экологии и природных ресурсов Республики Казахстан")}
            </div>
            <div className="text-[12px] uppercase tracking-wider text-neutral-800 font-sans font-bold mt-0.5">
              {t("Комитет лесного хозяйства и животного мира · РГКП «ПО «Охотзоопром»")}
            </div>
            <div className="text-[10px] text-neutral-500 font-sans mt-0.5">
              {t("Иле-Алатауский государственный национальный природный парк")}
            </div>

            <div className="mt-5 inline-block">
              <h1 className="text-lg font-bold uppercase tracking-tight text-neutral-950 font-sans">
                {t("Акт фиксации признаков экологического правонарушения")}
              </h1>
              <div className="text-sm font-semibold font-mono text-neutral-700 mt-1">
                № {actNum}
              </div>
            </div>

            <div className="flex justify-between items-center text-xs font-sans text-neutral-600 mt-4 px-2">
              <div>{t("Место: г. Алматы / Иле-Алатауский ГНПП")}</div>
              <div>{t("Дата фиксации:")} {dateStr}, {timeStr}</div>
            </div>
          </div>

          {/* Body content */}
          <div className="space-y-5 text-[13px] text-neutral-900">
            <p className="text-justify indent-6">
              {t("Настоящий акт составлен на основании автоматической телеметрической фиксации аппаратно-программным комплексом мониторинга дикой природы")}{" "}
              <b>«QORGAU»</b>{" "}
              {t("(акустическая станция с сенсором высокой чувствительности MEMS INMP441 и визуальный пост оптического слежения).")}
            </p>

            {/* General parameters table */}
            <div className="rounded border border-neutral-300 overflow-hidden font-sans text-xs">
              <table className="w-full text-left border-collapse">
                <tbody>
                  <tr className="border-b border-neutral-200 bg-neutral-50">
                    <td className="w-1/3 py-2 px-3 font-semibold text-neutral-600">{t("Зафиксированное событие:")}</td>
                    <td className="py-2 px-3 font-bold text-red-700 text-sm">{soundLabel} ({event.value}%)</td>
                  </tr>
                  <tr className="border-b border-neutral-200">
                    <td className="py-2 px-3 font-semibold text-neutral-600">{t("Оборудование / Источник:")}</td>
                    <td className="py-2 px-3">{event.deviceName || event.deviceId} ({sourceLabel})</td>
                  </tr>
                  <tr className="border-b border-neutral-200 bg-neutral-50">
                    <td className="py-2 px-3 font-semibold text-neutral-600">{t("Координаты фиксации:")}</td>
                    <td className="py-2 px-3 font-mono font-medium">
                      {event.lat !== undefined && event.lng !== undefined
                        ? `${event.lat.toFixed(6)}° N, ${event.lng.toFixed(6)}° E`
                        : t("43.0561° N, 76.9848° E (Иле-Алатауский ГНПП)")}
                    </td>
                  </tr>
                  <tr className="border-b border-neutral-200">
                    <td className="py-2 px-3 font-semibold text-neutral-600">{t("Точное время инцидента:")}</td>
                    <td className="py-2 px-3">{t("{date} в {time}", { date: dateStr, time: timeStr })} {t("(время г. Астана / Алматы)")}</td>
                  </tr>
                  <tr className="bg-neutral-50">
                    <td className="py-2 px-3 font-semibold text-neutral-600">{t("Акустический / оптический профиль:")}</td>
                    <td className="py-2 px-3 italic">{event.reasons.join("; ") || t("Спектральный отпечаток подтвержден классификатором")}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Photo Attachment if available */}
            {event.photoUrl && (
              <div className="mt-4 border border-neutral-300 rounded p-3 bg-neutral-50">
                <div className="font-sans text-xs font-bold uppercase text-neutral-700 mb-2">
                  {t("Приложение 1. Фотоматериал с автоматической фотоловушки / камеры поста")}
                </div>
                <div className="flex justify-center">
                  <img
                    src={event.photoUrl}
                    alt={t("Фотоснимок нарушения")}
                    className="max-h-60 rounded border border-neutral-400 object-contain shadow-sm"
                  />
                </div>
                <div className="text-[10px] text-neutral-500 font-mono text-center mt-1.5">
                  {t("Кадр синхронизирован с меткой времени детекции нейросетью. Наложен водяной знак CCTV QORGAU.")}
                </div>
              </div>
            )}

            {/* Legal Qualification Section */}
            <div className="mt-5 border-l-4 border-red-700 bg-red-50/70 p-4 rounded-r font-sans text-xs">
              <div className="font-bold text-red-900 text-sm mb-1">
                {t("Правовая квалификация деяния (Законодательство Республики Казахстан):")}
              </div>
              <div className="font-semibold text-red-800 mb-1.5">
                {legal.article} — «{legal.title}»
              </div>
              <p className="text-neutral-700 leading-normal">
                {legal.sanction}
              </p>
              <div className="mt-2 text-[11px] text-neutral-600 border-t border-red-200/80 pt-1.5">
                {t("Дополнительные применимые нормы:")} <b>{t("Статья 339 УК РК")}</b>{" "}
                {t("(ответственность за уничтожение или угрозу редким краснокнижным видам — снежный барс / Uncia uncia, архар, тяньшанский медведь),")}{" "}
                <b>{t("Статья 380 КоАП РК")}</b> {t("(нарушение режима охраны ООПТ).")}
              </div>
            </div>

            {/* Operational Directives */}
            <div className="space-y-1.5">
              <div className="font-sans font-bold text-xs uppercase text-neutral-800">
                {t("Постановление и оперативные указания:")}
              </div>
              <ol className="list-decimal list-inside text-justify space-y-1 text-xs">
                <li>{t("Передать координаты сектора инцидента дежурному экипажу егерского патруля РГКП «ПО «Охотзоопром» для немедленного перехвата.")}</li>
                <li>{t("Приобщить настоящий акт и цифровую телеметрию к материалам протокола задержания и направить в природоохранную полицию.")}</li>
                <li>{t("Произвести осмотр прилегающей территории на предмет обнаружения гильз, капканов, следов шин или незаконно срубленной древесины.")}</li>
              </ol>
            </div>

            {/* Signatures */}
            <div className="mt-10 pt-6 border-t border-neutral-300 font-sans text-xs">
              <div className="grid grid-cols-2 gap-8">
                <div>
                  <div className="text-neutral-600 mb-6">{t("Дежурный оператор системы «QORGAU»:")}</div>
                  <div className="border-b border-neutral-400 pb-1 flex justify-between text-neutral-500">
                    <span>{t("(подпись)")}</span>
                    <span className="font-medium text-neutral-800">{t("/ оператор смены /")}</span>
                  </div>
                </div>
                <div>
                  <div className="text-neutral-600 mb-6">{t("Государственный инспектор «Охотзоопром»:")}</div>
                  <div className="border-b border-neutral-400 pb-1 flex justify-between text-neutral-500">
                    <span>{t("(подпись)")}</span>
                    <span className="font-medium text-neutral-800">/ __________________ /</span>
                  </div>
                </div>
              </div>

              <div className="mt-6 flex justify-between items-center text-[10px] text-neutral-400 font-mono">
                <span>{t("Электронный идентификатор:")} {actNum}</span>
                <span>{t("Сформировано АПК QORGAU · FLL BIOGLOW 2026-2027")}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

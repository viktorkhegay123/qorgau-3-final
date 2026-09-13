"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Header } from "@/components/Header";

const LANG_STORAGE_KEY = "qorgau.lang.v1";

const CONTENT = {
  ru: {
    badge: "Qorgau",
    headline: (
      <>
        Лес издаёт звук
        <br />
        перед тем, как исчезнуть.
      </>
    ),
    lead: "Qorgau — система акустического мониторинга для особо охраняемых природных территорий. Сеть звуковых ловушек непрерывно слушает ландшафт и предупреждает в тот самый миг, когда слышит то, чего в лесу быть не должно.",
    section1Title: "Слушать всё и везде одновременно.",
    section1P1: "Инспектор может обойти только одно ущелье за раз. Охраняемая территория — это тысячи гектаров горных хребтов, хвойных лесов и речных каньонов, большая часть которых скрыта от глаз в любой день. Звук проникает туда, куда не доберётся пеший патруль.",
    section1P2: "Каждая ловушка работает от небольшого аккумулятора, незаметно крепится в кронах деревьев и слушает. Распознав бензопилу, выстрел или транспорт там, где его быть не должно, она передаёт короткую запись и свои координаты. Всё остальное — ветер, птиц, дождь, привычный шум живого леса — система оставляет без внимания.",
    section2Title: "От звука — к решению.",
    section2P1: "Тревога полезна лишь тогда, когда на неё можно вовремя отреагировать. Каждое обнаружение мгновенно поступает на единую интерактивную карту: какая ловушка услышала звук, где она расположена, когда это произошло, и сама аудиозапись. Никаких громоздких дашбордов и долгих отчётов — вы открываете карту, и вся оперативная обстановка перед вами.",
    section2P2: "Система создана для мониторинга национальных парков и заповедных зон, передавая данные об акустических угрозах напрямую службам охраны природы.",
    cta: "Открыть интерактивную карту",
    langLabel: "Язык",
  },
  en: {
    badge: "Qorgau",
    headline: (
      <>
        A forest makes a sound
        <br />
        before it disappears.
      </>
    ),
    lead: "Qorgau is an acoustic monitoring system for protected natural territories. A network of sound traps listens continuously across the landscape, and tells you the moment it hears something that doesn't belong.",
    section1Title: "Listening, everywhere at once.",
    section1P1: "A ranger can walk one valley at a time. A protected area is thousands of hectares of ridgeline, spruce forest, and river gorge — most of it out of sight on any given day. Sound carries where a patrol route cannot.",
    section1P2: "Each trap runs on a small battery, sits quietly in the canopy, and listens. When it recognises a chainsaw, a gunshot, or a vehicle where no vehicle should be, it sends a short recording and its coordinates. Everything else it hears — wind, birds, rain, the ordinary noise of a living forest — it leaves alone.",
    section2Title: "From a sound to a decision.",
    section2P1: "An alert is only useful if someone can act on it. Every detection arrives on a single live map: which trap heard it, where that trap stands, how long ago, and the recording itself. No dashboards to assemble, no reports to wait for. You open the map and the situation is simply there.",
    section2P2: "The system is designed for monitoring national parks and protected nature reserves, delivering rapid acoustic threat detection directly to rangers.",
    cta: "Open the live map",
    langLabel: "Language",
  },
};

export default function AboutPage() {
  const [lang, setLang] = useState<"ru" | "en">("ru");

  useEffect(() => {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY) as "ru" | "en" | null;
      if (saved === "ru" || saved === "en") {
        setLang(saved);
      }
    } catch {}
  }, []);

  useEffect(() => {
    document.title = lang === "ru" ? "О проекте — Qorgau" : "About — Qorgau";
  }, [lang]);

  const changeLang = (next: "ru" | "en") => {
    setLang(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {}
  };

  const t = CONTENT[lang];

  return (
    <div className="min-h-[100dvh] bg-canvas text-ink">
      <Header lang={lang} onLangChange={changeLang} />

      <main className="mx-auto max-w-[720px] px-6 pb-40 pt-16 sm:px-8 sm:pt-24">
        {/* Language switch control in content */}
        <div className="mb-8 flex items-center justify-between">
          <p className="text-[15px] font-medium tracking-wide text-accent">{t.badge}</p>

          <div className="flex items-center gap-2 rounded-full bg-subtle p-1">
            <button
              type="button"
              onClick={() => changeLang("ru")}
              aria-pressed={lang === "ru"}
              className={`rounded-full px-3 py-1 text-[13px] font-medium transition-all duration-300 ease-apple ${
                lang === "ru" ? "bg-raised text-ink shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              Русский
            </button>
            <button
              type="button"
              onClick={() => changeLang("en")}
              aria-pressed={lang === "en"}
              className={`rounded-full px-3 py-1 text-[13px] font-medium transition-all duration-300 ease-apple ${
                lang === "en" ? "bg-raised text-ink shadow-sm" : "text-muted hover:text-ink"
              }`}
            >
              English
            </button>
          </div>
        </div>

        <h1 className="mt-5 text-[44px] font-semibold leading-[1.08] tracking-tightest sm:text-[64px]">
          {t.headline}
        </h1>

        <p className="mt-10 text-[21px] font-light leading-[1.5] text-muted sm:text-[24px]">
          {t.lead}
        </p>

        <div className="my-16 h-px bg-edge sm:my-20" />

        <h2 className="text-[32px] font-semibold leading-tight tracking-tight sm:text-[40px]">
          {t.section1Title}
        </h2>

        <p className="mt-7 text-[19px] font-light leading-[1.6] text-muted">
          {t.section1P1}
        </p>

        <p className="mt-7 text-[19px] font-light leading-[1.6] text-muted">
          {t.section1P2}
        </p>

        <div className="my-16 h-px bg-edge sm:my-20" />

        <h2 className="text-[32px] font-semibold leading-tight tracking-tight sm:text-[40px]">
          {t.section2Title}
        </h2>

        <p className="mt-7 text-[19px] font-light leading-[1.6] text-muted">
          {t.section2P1}
        </p>

        <p className="mt-7 text-[19px] font-light leading-[1.6] text-muted">
          {t.section2P2}
        </p>

        <div className="mt-20">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full bg-accent px-7 py-3.5 text-[17px] font-medium text-white shadow-card transition-all duration-300 ease-apple hover:bg-accent-dim hover:shadow-lifted active:scale-[0.97]"
          >
            {t.cta}
            <svg width="7" height="12" viewBox="0 0 7 12" aria-hidden="true">
              <path
                d="M1 1l5 5-5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </Link>
        </div>
      </main>
    </div>
  );
}


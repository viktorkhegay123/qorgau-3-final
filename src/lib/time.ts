import { getLang, localeOf, tr } from "@/lib/i18n";

/**
 * Short relative time in the style iOS uses for last-seen labels:
 * «только что», «2 мин назад», «3 ч назад», «вчера», «12 мар».
 */
export function formatRelativeTime(date: Date | null, now: number = Date.now()): string {
  if (!date) return tr("сигнала ещё не было");

  const seconds = Math.round((now - date.getTime()) / 1000);

  if (seconds < 45) return tr("только что");

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return tr("{n} назад", { n: `${minutes} ${plural(minutes, "минуту", "минуты", "минут")}` });

  const hours = Math.round(minutes / 60);
  if (hours < 24) return tr("{n} назад", { n: `${hours} ${plural(hours, "час", "часа", "часов")}` });

  const days = Math.round(hours / 24);
  if (days === 1) return tr("вчера");
  if (days < 7) return tr("{n} назад", { n: `${days} ${plural(days, "день", "дня", "дней")}` });

  return date.toLocaleDateString(localeOf(), { day: "numeric", month: "short" });
}

/**
 * Picks the right word for a count. Arguments are the three Russian forms;
 * English shows the translation of `one` for exactly 1 and of `many` otherwise.
 */
export function plural(n: number, one: string, few: string, many: string): string {
  if (getLang() === "en") return tr(n === 1 ? one : many);
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 14) return many;
  const mod10 = n % 10;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

/** «14:02:37» — the exact moment, for tooltips over relative times. */
export function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString(localeOf(), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

import { useLang } from "@/context/LanguageContext";
import type { DeviceStatus } from "@/lib/types";

/** Generic Health-style tile: big numeral over a small uppercase caption. */
export function StatTile({
  value,
  label,
  tone = "ink",
}: {
  value: number | string;
  label: string;
  tone?: "ink" | "accent" | "alarm";
}) {
  const colour =
    tone === "accent" ? "text-accent" : tone === "alarm" ? "text-alarm" : "text-ink";

  return (
    <div className="flex flex-col">
      <span
        className={`text-[26px] font-semibold leading-none tracking-tightest tabular-nums transition-colors duration-300 ease-apple ${colour}`}
      >
        {value}
      </span>
      <span className="stat-label mt-1.5">{label}</span>
    </div>
  );
}

const STATUS: Record<DeviceStatus, { label: string; pill: string; dot: string }> = {
  alert: { label: "Тревога", pill: "bg-alarm-soft text-alarm", dot: "bg-alarm" },
  online: { label: "В сети", pill: "bg-accent-soft text-accent", dot: "bg-accent" },
  offline: { label: "Нет сигнала", pill: "bg-subtle text-muted", dot: "bg-faint" },
};

interface StatusPillProps {
  status: DeviceStatus;
  /** Compact drops the dot's breathing room for tight rows. */
  compact?: boolean;
  className?: string;
}

/** Soft tinted pill — a dot plus a word, no border. */
export function StatusPill({ status, compact = false, className = "" }: StatusPillProps) {
  const { t } = useLang();
  const tone = STATUS[status];

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full font-medium transition-colors duration-300 ease-apple ${
        compact ? "px-2 py-[3px] text-[11px]" : "px-2.5 py-1 text-[12px]"
      } ${tone.pill} ${className}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
      {t(tone.label)}
    </span>
  );
}

export function StatusDot({ status, className = "" }: { status: DeviceStatus; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-2 w-2 shrink-0 rounded-full transition-colors duration-300 ease-apple ${STATUS[status].dot} ${className}`}
    />
  );
}

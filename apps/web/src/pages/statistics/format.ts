import type { StatisticsFormat, StatisticsGranularity } from "../../api";

export function formatStat(format: StatisticsFormat, value: number | null | undefined, compact = false): string {
  if (value == null || !Number.isFinite(value)) return "—";
  if (format === "percent") return `${value.toFixed(1)}%`;
  if (format === "minutes") return value >= 120 ? `${(value / 60).toFixed(1)} h` : `${Math.round(value)} min`;
  if (format === "hours") return value >= 48 ? `${(value / 24).toFixed(1)} d` : `${value.toFixed(1)} h`;
  if (format === "days") return `${value.toFixed(1)} d`;
  if (format === "decimal") return value.toLocaleString("en-GB", { maximumFractionDigits: 2 });
  if (format === "eur") {
    if (compact && Math.abs(value) >= 10_000) return `€${(value / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })}k`;
    return `€${value.toLocaleString("en-GB", { minimumFractionDigits: compact ? 0 : 2, maximumFractionDigits: compact ? 0 : 2 })}`;
  }
  if (compact && Math.abs(value) >= 10_000) return `${(value / 1000).toLocaleString("en-GB", { maximumFractionDigits: 1 })}k`;
  return Math.round(value).toLocaleString("en-GB");
}

/** Percentage change, or null when there is nothing to compare with. */
export function deltaOf(value: number | null, previous: number | null) {
  if (value == null || previous == null) return null;
  if (previous === 0) return value === 0 ? 0 : null;
  return ((value - previous) / Math.abs(previous)) * 100;
}

export function bucketLabel(bucket: string, granularity: StatisticsGranularity, long = false) {
  const date = new Date(`${bucket}T00:00:00`);
  if (Number.isNaN(date.getTime())) return bucket;
  if (granularity === "month") return date.toLocaleDateString("en-GB", { month: long ? "long" : "short", year: "numeric" });
  const day = date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", ...(long ? { year: "numeric" } : {}) });
  return granularity === "week" ? `${long ? "Week of " : "w/c "}${day}` : day;
}

/** A rounded axis maximum and step for the given largest value. */
export function niceScale(max: number, ticks = 4) {
  if (!Number.isFinite(max) || max <= 0) return { max: ticks, step: 1 };
  const rough = max / ticks;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= rough) ?? 10;
  const step = unit * power;
  return { max: Math.ceil(max / step) * step, step };
}

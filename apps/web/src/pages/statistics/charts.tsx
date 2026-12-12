import { useId, useState, type ReactNode } from "react";
import type { StatisticsFormat, StatisticsGranularity, StatisticsSeries } from "../../api";
import { bucketLabel, formatStat, niceScale } from "./format";

export const chartPalette = [
  "var(--blue)",
  "var(--gold)",
  "var(--success)",
  "var(--amaranth)",
  "var(--info)",
  "var(--warning)",
  "var(--muted-soft)",
  "var(--danger)",
  "var(--gold-strong)",
  "var(--shell)",
];

export function colorAt(index: number) {
  return chartPalette[index % chartPalette.length]!;
}

/** Card frame shared by every chart and table on the statistics page. */
export function ChartCard({ title, subtitle, action, children, className = "" }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`stat-card min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5 ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-ink">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-muted">{subtitle}</p> : null}
        </div>
        {action ? <div className="flex shrink-0 items-center gap-2 print:hidden">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}

export function ChartEmpty({ children = "No data for this period." }: { children?: ReactNode }) {
  return <div className="grid min-h-40 place-items-center rounded-xl border border-dashed border-line bg-surface-2/60 px-4 text-center text-sm text-muted">{children}</div>;
}

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-strong">
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-1.5">
          {item.dashed
            ? <span className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: item.color }} aria-hidden="true" />
            : <span className="inline-block size-2.5 rounded-sm" style={{ background: item.color }} aria-hidden="true" />}
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/* ───────────────────────── Trend: lines or stacked bars over time ───────────────────────── */

export function TrendChart({
  buckets,
  previousBuckets,
  granularity,
  series,
  kind,
  format,
  compare,
  height = 260,
}: {
  buckets: string[];
  previousBuckets?: string[];
  granularity: StatisticsGranularity;
  series: StatisticsSeries[];
  kind: "line" | "stacked";
  format: StatisticsFormat;
  compare: boolean;
  height?: number;
}) {
  const gradientId = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const count = buckets.length;
  const showPrevious = compare && kind === "line";
  const totals = buckets.map((_, index) => series.reduce((sum, item) => sum + (item.values[index] ?? 0), 0));
  const peak = kind === "stacked"
    ? Math.max(0, ...totals)
    : Math.max(0, ...series.flatMap((item) => [...item.values, ...(showPrevious ? item.previous ?? [] : [])]));
  const empty = series.every((item) => item.values.every((value) => !value)) && !(showPrevious && series.some((item) => item.previous?.some(Boolean)));
  if (count === 0 || empty) return <ChartEmpty />;

  const w = 760, L = 58, R = 18, T = 14, B = 34;
  const ih = height - T - B, iw = w - L - R;
  const scale = niceScale(peak);
  const slot = iw / count;
  const x = kind === "stacked" || count === 1 ? (i: number) => L + slot * i + slot / 2 : (i: number) => L + (iw * i) / (count - 1);
  const y = (value: number) => T + ih - (ih * value) / scale.max;
  const every = Math.max(1, Math.ceil(count / 8));
  const barWidth = Math.max(2, Math.min(42, slot * 0.62));
  const path = (values: number[]) => values.map((value, i) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(" ");

  const ticks: number[] = [];
  for (let value = 0; value <= scale.max + 1e-9; value += scale.step) ticks.push(value);

  const legend = [
    ...series.map((item, index) => ({ label: item.label, color: colorAt(index) })),
    ...(showPrevious ? series.filter((item) => item.previous).map((item, index) => ({ label: `${item.label} · previous period`, color: colorAt(index), dashed: true })) : []),
  ];
  const hoverX = hover == null ? 0 : x(hover);

  return (
    <div>
      <div className="relative" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${w} ${height}`} className="h-auto w-full select-none" role="img" aria-label={`${series.map((item) => item.label).join(", ")} over time`}>
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" style={{ stopColor: "var(--blue)", stopOpacity: 0.2 }} />
              <stop offset="1" style={{ stopColor: "var(--blue)", stopOpacity: 0.01 }} />
            </linearGradient>
          </defs>
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={L} x2={w - R} y1={y(tick)} y2={y(tick)} style={{ stroke: "var(--line-soft)" }} />
              <text x={L - 8} y={y(tick) + 4} textAnchor="end" fontSize="11" style={{ fill: "var(--muted)" }}>{formatStat(format, tick, true)}</text>
            </g>
          ))}
          {buckets.map((bucket, i) => i % every === 0 ? (
            <text key={bucket} x={x(i)} y={height - 10} textAnchor="middle" fontSize="11" style={{ fill: "var(--muted-strong)" }}>{bucketLabel(bucket, granularity)}</text>
          ) : null)}
          {hover != null ? <line x1={hoverX} x2={hoverX} y1={T} y2={T + ih} style={{ stroke: "var(--line-strong)" }} strokeDasharray="3 3" /> : null}

          {kind === "stacked"
            ? buckets.map((bucket, i) => {
              let base = 0;
              return (
                <g key={bucket} opacity={hover == null || hover === i ? 1 : 0.55}>
                  {series.map((item, index) => {
                    const value = item.values[i] ?? 0;
                    if (!value) return null;
                    const top = y(base + value);
                    const barHeight = y(base) - top;
                    base += value;
                    return <rect key={item.key} x={x(i) - barWidth / 2} y={top} width={barWidth} height={Math.max(0, barHeight)} style={{ fill: colorAt(index) }} rx={1.5} />;
                  })}
                </g>
              );
            })
            : (
              <>
                {series[0] ? <polygon points={`${x(0)},${y(0)} ${path(series[0].values)} ${x(count - 1)},${y(0)}`} fill={`url(#${gradientId})`} /> : null}
                {showPrevious ? series.map((item, index) => item.previous ? (
                  <polyline key={`${item.key}-prev`} points={path(item.previous)} fill="none" strokeWidth="1.75" strokeDasharray="5 4" opacity="0.55" style={{ stroke: colorAt(index) }} />
                ) : null) : null}
                {series.map((item, index) => (
                  <polyline key={item.key} points={path(item.values)} fill="none" strokeWidth={index === 0 ? 2.5 : 2} strokeLinejoin="round" strokeLinecap="round" style={{ stroke: colorAt(index) }} />
                ))}
                {series.map((item, index) => item.values.map((value, i) => (count <= 45 || hover === i) ? (
                  <circle key={`${item.key}-${i}`} cx={x(i)} cy={y(value)} r={hover === i ? 4.5 : count <= 20 ? 3 : 2} stroke="#fff" strokeWidth="1.5" style={{ fill: colorAt(index) }} />
                ) : null))}
              </>
            )}

          {buckets.map((bucket, i) => (
            <rect
              key={`hit-${bucket}`}
              x={kind === "stacked" || count === 1 ? L + slot * i : Math.max(L, x(i) - iw / (2 * Math.max(1, count - 1)))}
              y={T}
              width={kind === "stacked" || count === 1 ? slot : iw / Math.max(1, count - 1)}
              height={ih}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
        {hover != null ? (
          <ChartTooltip leftPercent={(hoverX / w) * 100}>
            <p className="mb-1 font-semibold text-ink">{bucketLabel(buckets[hover]!, granularity, true)}</p>
            {showPrevious && previousBuckets?.[hover] ? <p className="mb-1.5 text-[11px] text-muted">vs {bucketLabel(previousBuckets[hover]!, granularity, true)}</p> : null}
            <ul className="space-y-0.5">
              {series.map((item, index) => (
                <li key={item.key} className="flex items-center justify-between gap-4">
                  <span className="inline-flex items-center gap-1.5 text-muted-strong"><span className="size-2 rounded-sm" style={{ background: colorAt(index) }} />{item.label}</span>
                  <span className="font-semibold tabular-nums text-ink">
                    {formatStat(format, item.values[hover] ?? 0)}
                    {showPrevious && item.previous ? <span className="ml-1.5 font-normal text-muted">({formatStat(format, item.previous[hover] ?? 0)})</span> : null}
                  </span>
                </li>
              ))}
              {kind === "stacked" ? (
                <li className="mt-1 flex justify-between gap-4 border-t border-line-soft pt-1">
                  <span className="text-muted-strong">Total</span>
                  <span className="font-semibold tabular-nums text-ink">{formatStat(format, totals[hover] ?? 0)}</span>
                </li>
              ) : null}
            </ul>
          </ChartTooltip>
        ) : null}
      </div>
      <div className="mt-2"><Legend items={legend} /></div>
    </div>
  );
}

export function ChartTooltip({ leftPercent, children }: { leftPercent: number; children: ReactNode }) {
  const flip = leftPercent > 60;
  return (
    <div
      className="pointer-events-none absolute top-2 z-10 min-w-44 rounded-xl border border-line bg-surface/95 px-3 py-2 text-xs shadow-[var(--menu-shadow)] backdrop-blur-sm"
      style={{ left: `${leftPercent}%`, transform: flip ? "translateX(calc(-100% - 12px))" : "translateX(12px)" }}
      role="status"
    >
      {children}
    </div>
  );
}

/* ───────────────────────── Ranked horizontal bars ───────────────────────── */

export function HBarList({ items, format, color = "var(--blue)", limit = 12 }: { items: { label: string; value: number }[]; format: StatisticsFormat; color?: string; limit?: number }) {
  const shown = items.filter((item) => item.value > 0).slice(0, limit);
  if (shown.length === 0) return <ChartEmpty />;
  const max = Math.max(...shown.map((item) => item.value));
  const total = items.reduce((sum, item) => sum + item.value, 0);
  return (
    <ul className="space-y-2.5">
      {shown.map((item, index) => (
        <li key={`${item.label}-${index}`} className="group">
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink" title={item.label}>{item.label}</span>
            <span className="shrink-0 tabular-nums">
              <b className="font-semibold text-ink">{formatStat(format, item.value)}</b>
              {total > 0 ? <span className="ml-1.5 text-xs text-muted">{((item.value / total) * 100).toFixed(0)}%</span> : null}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-3">
            <div className="h-full rounded-full transition-[width] duration-500 group-hover:opacity-80" style={{ width: `${Math.max(2, (item.value / max) * 100)}%`, background: color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/* ───────────────────────── Donut with legend ───────────────────────── */

export function DonutChart({ items, format, size = 168, thickness = 24 }: { items: { label: string; value: number }[]; format: StatisticsFormat; size?: number; thickness?: number }) {
  const [active, setActive] = useState<number | null>(null);
  const parts = items.filter((item) => item.value > 0);
  const total = parts.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) return <ChartEmpty />;
  const r = (size - thickness) / 2, c = 2 * Math.PI * r, mid = size / 2;
  let offset = 0;
  const focus = active == null ? null : parts[active];
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ width: size, height: size }} onMouseLeave={() => setActive(null)}>
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={parts.map((part) => `${part.label} ${formatStat(format, part.value)}`).join(", ")}>
          <circle cx={mid} cy={mid} r={r} fill="none" strokeWidth={thickness} style={{ stroke: "var(--surface-3)" }} />
          {parts.map((part, index) => {
            const length = (part.value / total) * c;
            const gap = parts.length > 1 ? Math.min(2, length / 3) : 0;
            const element = (
              <circle
                key={`${part.label}-${index}`}
                cx={mid}
                cy={mid}
                r={r}
                fill="none"
                strokeWidth={active === index ? thickness + 4 : thickness}
                strokeDasharray={`${Math.max(0, length - gap)} ${c - Math.max(0, length - gap)}`}
                strokeDashoffset={-offset}
                transform={`rotate(-90 ${mid} ${mid})`}
                style={{ stroke: colorAt(index), transition: "stroke-width 150ms" }}
                opacity={active == null || active === index ? 1 : 0.45}
                onMouseEnter={() => setActive(index)}
              />
            );
            offset += length;
            return element;
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 grid place-content-center px-6 text-center">
          <p className="text-lg font-bold tabular-nums text-ink">{formatStat(format, focus ? focus.value : total, true)}</p>
          <p className="line-clamp-2 text-[11px] text-muted">{focus ? focus.label : "Total"}</p>
        </div>
      </div>
      <ul className="w-full min-w-0 space-y-1.5 text-sm">
        {parts.map((part, index) => (
          <li
            key={`${part.label}-${index}`}
            className={`flex items-center justify-between gap-3 rounded-lg px-2 py-1 ${active === index ? "bg-surface-2" : ""}`}
            onMouseEnter={() => setActive(index)}
            onMouseLeave={() => setActive(null)}
          >
            <span className="inline-flex min-w-0 items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-sm" style={{ background: colorAt(index) }} />
              <span className="truncate text-ink" title={part.label}>{part.label}</span>
            </span>
            <span className="shrink-0 tabular-nums">
              <b className="font-semibold text-ink">{formatStat(format, part.value)}</b>
              <span className="ml-1.5 text-xs text-muted">{((part.value / total) * 100).toFixed(0)}%</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ───────────────────────── Weekday × hour heatmap ───────────────────────── */

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function Heatmap({ values }: { values: number[][] }) {
  const max = Math.max(0, ...values.flat());
  if (max === 0) return <ChartEmpty />;
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        <div className="grid gap-[3px]" style={{ gridTemplateColumns: "40px repeat(24, minmax(0, 1fr))" }}>
          <span />
          {Array.from({ length: 24 }, (_, hour) => (
            <span key={hour} className="text-center text-[10px] text-muted">{hour % 3 === 0 ? String(hour).padStart(2, "0") : ""}</span>
          ))}
          {values.map((row, day) => (
            <HeatRow key={weekdays[day]} day={weekdays[day]!} row={row} max={max} />
          ))}
        </div>
        <div className="mt-3 flex items-center justify-end gap-2 text-[11px] text-muted">
          Fewer
          {[0.08, 0.3, 0.55, 0.8, 1].map((share) => <span key={share} className="size-3 rounded-[3px]" style={{ background: heatColor(share) }} />)}
          More
        </div>
      </div>
    </div>
  );
}

function HeatRow({ day, row, max }: { day: string; row: number[]; max: number }) {
  return (
    <>
      <span className="self-center text-[11px] font-medium text-muted-strong">{day}</span>
      {row.map((value, hour) => (
        <span
          key={hour}
          className="aspect-square rounded-[3px] transition-transform hover:scale-125"
          style={{ background: value ? heatColor(value / max) : "var(--surface-3)" }}
          title={`${day} ${String(hour).padStart(2, "0")}:00 – ${value} visit${value === 1 ? "" : "s"}`}
        />
      ))}
    </>
  );
}

function heatColor(share: number) {
  const percent = Math.round(12 + share * 88);
  return `color-mix(in srgb, var(--blue) ${percent}%, var(--surface))`;
}

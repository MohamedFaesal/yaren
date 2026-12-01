/*
 * Building blocks for the Shareholder Portal mockup pages. Everything uses the system's own tokens
 * (blue, gold, success, warning, danger, panel, line …) so the screens look like the rest of Yaren.
 * Sample data only: nothing here talks to the API.
 */
import type { ReactNode } from "react";
import { Page, th } from "../ui";

/* ---------------------------------- page shell ---------------------------------- */

export function ShareholderPage({ title, description, action, children }: { title: string; description: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Page
      title={title}
      description={description}
      crumbs={[{ label: "Mockups" }, { label: "Shareholder Portal", to: "/mockups/shareholder" }, { label: title }]}
      action={action}
    >
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-strong">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-gold-soft px-2.5 py-1 font-semibold text-warning">
          <Glyph name="info" className="h-3.5 w-3.5" />Mockup · sample data, nothing is saved
        </span>
        <span>Shareholder ID: <b className="text-ink">SH-10045</b></span>
        <span className="inline-flex items-center gap-1.5"><Glyph name="calendar" className="h-3.5 w-3.5 text-gold" />Last updated: <b className="text-ink">15 Jan 2026, 10:24 AM</b></span>
      </div>
      <div className="grid gap-4">{children}</div>
    </Page>
  );
}

/* ---------------------------------- cards ---------------------------------- */

export type Tone = "blue" | "navy" | "green" | "amber" | "rose" | "gold";
const toneClass: Record<Tone, string> = {
  blue: "bg-panel text-blue",
  navy: "bg-panel-strong/60 text-blue-strong",
  green: "bg-success-soft text-success",
  amber: "bg-warning-soft text-warning",
  rose: "bg-danger-soft text-danger",
  gold: "bg-gold-soft text-warning",
};

/** Same look as the dashboards' StatCard, sized for money values. */
export function MoneyStat({ icon, label, value, note, badge, tone = "blue", progress }: { icon: GlyphName; label: string; value: string; note?: string; badge?: ReactNode; tone?: Tone; progress?: number }) {
  return (
    <article className={`flex h-full min-h-[8.5rem] flex-col rounded-2xl p-4 shadow-card ${toneClass[tone]}`}>
      <span className="flex items-center gap-2">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/70" aria-hidden="true"><Glyph name={icon} /></span>
        <span className="text-sm font-bold leading-tight text-ink">{label}</span>
      </span>
      <span className="mt-3 block text-xl font-bold tabular-nums leading-tight xl:text-[22px]">{value}</span>
      {note ? <span className="mt-1 block text-xs font-medium text-muted-strong">{note}</span> : null}
      {badge ? <span className="mt-auto pt-2">{badge}</span> : null}
      {progress !== undefined ? (
        <span className="mt-auto block pt-3"><span className="block h-2 overflow-hidden rounded-full bg-white/80"><span className="block h-full rounded-full bg-current" style={{ width: `${progress}%` }} /></span></span>
      ) : null}
    </article>
  );
}

export function StatRow({ children, cols = 5 }: { children: ReactNode; cols?: 4 | 5 }) {
  return <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${cols === 5 ? "lg:grid-cols-3 xl:grid-cols-5" : "lg:grid-cols-4"}`}>{children}</div>;
}

export function Panel({ title, subtitle, icon, action, children, className = "" }: { title: ReactNode; subtitle?: string; icon?: GlyphName; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5 ${className}`}>
      <header className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-bold text-ink">{icon ? <span className="text-blue"><Glyph name={icon} /></span> : null}{title}</h2>
          {subtitle ? <p className="mt-0.5 text-xs text-muted">{subtitle}</p> : null}
        </div>
        {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
      </header>
      {children}
    </section>
  );
}

export type ChipTone = "success" | "warning" | "danger" | "info" | "neutral" | "gold";
const chipClass: Record<ChipTone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-panel text-blue",
  neutral: "bg-surface-3 text-muted-strong",
  gold: "bg-gold-soft text-warning",
};

export function Chip({ tone, icon, children }: { tone: ChipTone; icon?: GlyphName; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${chipClass[tone]}`}>
      {icon ? <Glyph name={icon} className="h-3.5 w-3.5" /> : null}{children}
    </span>
  );
}

export const Up = ({ children }: { children: ReactNode }) => <Chip tone="success">↑ {children}</Chip>;
export const UpBad = ({ children }: { children: ReactNode }) => <Chip tone="danger">↑ {children}</Chip>;
export const Done = ({ children = "Completed" }: { children?: ReactNode }) => <Chip tone="success" icon="check">{children}</Chip>;

/** Label / value list used by the snapshot and details cards. */
export function Rows({ items }: { items: { icon?: GlyphName; label: ReactNode; value: ReactNode; highlight?: boolean }[] }) {
  return (
    <dl className="divide-y divide-line">
      {items.map((item, index) => (
        <div key={index} className={`flex items-center gap-3 px-1 py-2.5 text-sm ${item.highlight ? "-mx-1 rounded-lg border-0 bg-success-soft px-2" : ""}`}>
          {item.icon ? <span className="text-gold"><Glyph name={item.icon} /></span> : null}
          <dt className="min-w-0 flex-1 text-muted-strong">{item.label}</dt>
          <dd className={`text-right font-semibold tabular-nums ${item.highlight ? "text-success" : "text-ink"}`}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Field grid like the system's Detail list. */
export function Fields({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 2 | 3 }) {
  return (
    <dl className={`grid gap-3 sm:grid-cols-2 ${cols === 3 ? "xl:grid-cols-3" : ""}`}>
      {items.map((item) => (
        <div key={item.label} className="rounded-xl bg-surface-2 px-4 py-3">
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">{item.label}</dt>
          <dd className="mt-1 text-sm font-semibold text-ink">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type Column = { label: ReactNode; align?: "left" | "right" | "center" };
export type Row = { cells: ReactNode[]; tone?: "section" | "total" | "highlight" | "indent"; key?: string; onClick?: () => void; selected?: boolean };

export function Table({ columns, rows, dense = false, empty = "Nothing to show." }: { columns: Column[]; rows: Row[]; dense?: boolean; empty?: string }) {
  const align = (a?: string) => (a === "right" ? "text-right" : a === "center" ? "text-center" : "text-left");
  const pad = dense ? "px-2.5 py-2" : "px-3 py-2.5";
  return (
    <div className="-mx-4 overflow-x-auto sm:-mx-5">
      <table className="ui-table w-full text-sm">
        <thead>
          <tr className="bg-surface-2">
            {columns.map((column, index) => <th key={index} className={`${th} ${align(column.align)} ${dense ? "!px-2.5" : "!px-3"} first:!pl-4 last:!pr-4 sm:first:!pl-5 sm:last:!pr-5`}>{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={columns.length} className="px-4 py-8 text-center text-sm text-muted">{empty}</td></tr> : null}
          {rows.map((row, rowIndex) => {
            const tone =
              row.tone === "section" ? "bg-panel/60 font-semibold text-ink" :
              row.tone === "total" ? "bg-blue font-bold text-white" :
              row.tone === "highlight" || row.selected ? "bg-success-soft/70" : "";
            return (
              <tr
                key={row.key ?? rowIndex}
                className={`border-t border-line ${tone} ${row.onClick ? "cursor-pointer hover:bg-surface-2" : ""}`}
                onClick={row.onClick}
              >
                {row.cells.map((cell, index) => (
                  <td key={index} className={`${pad} ${align(columns[index]?.align)} ${index === 0 ? "min-w-[9rem]" : "whitespace-nowrap"} tabular-nums first:pl-4 last:pr-4 sm:first:pl-5 sm:last:pr-5 ${row.tone === "indent" && index === 0 ? "!pl-8 text-muted-strong sm:!pl-9" : ""}`}>{cell}</td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Underlined tabs, same as the Billing section. */
export function Tabs<T extends string>({ tabs, active, onChange }: { tabs: { id: T; label: string; icon?: GlyphName }[]; active: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((tab) => {
        const on = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={on}
            className={`-mb-px inline-flex shrink-0 items-center gap-2 rounded-t-xl border px-4 py-2 text-sm font-semibold ${on ? "border-line border-b-canvas bg-canvas text-blue" : "border-transparent text-muted-strong hover:text-ink"}`}
            onClick={() => onChange(tab.id)}
          >
            {tab.icon ? <Glyph name={tab.icon} className="h-4 w-4" /> : null}{tab.label}
          </button>
        );
      })}
    </div>
  );
}

/** Small pill switcher (1Y / 3Y / 5Y, Amount / %). */
export function Segmented<T extends string>({ options, value, onChange }: { options: T[]; value: T; onChange: (value: T) => void }) {
  return (
    <span className="inline-flex rounded-lg border border-line-strong bg-surface p-0.5">
      {options.map((option) => (
        <button key={option} type="button" aria-pressed={option === value} className={`rounded-md px-3 py-1 text-xs font-semibold ${option === value ? "bg-blue text-white" : "text-muted-strong hover:text-ink"}`} onClick={() => onChange(option)}>
          {option}
        </button>
      ))}
    </span>
  );
}

export function FakeSelect({ label, value }: { label?: string; value: string }) {
  return (
    <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-strong">
      {label}
      <span className="inline-flex items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm text-ink">
        {value}<Glyph name="down" className="h-3.5 w-3.5 text-muted" />
      </span>
    </label>
  );
}

export function Legend({ items }: { items: { label: string; color: string; hatch?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-strong">
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: item.hatch ? `repeating-linear-gradient(45deg, ${item.color} 0 2px, transparent 2px 4px)` : item.color, border: item.hatch ? `1px solid ${item.color}` : undefined }} />
          {item.label}
        </span>
      ))}
    </div>
  );
}

export function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onChange} className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-blue" : "bg-line-strong"}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? "left-[1.375rem]" : "left-0.5"}`} />
    </button>
  );
}

/* ---------------------------------- charts ---------------------------------- */

export const chartColors = { primary: "var(--blue)", secondary: "var(--gold)", soft: "var(--panel-strong)", warning: "var(--warning)", success: "var(--success)", muted: "var(--line-strong)" };

function axis(L: number, R: number, w: number, y: (v: number) => number, min: number, max: number, step: number, fmt: (v: number) => string = String) {
  const lines = [];
  for (let v = min; v <= max + 1e-9; v += step) {
    lines.push(
      <g key={v}>
        <line x1={L} x2={w - R} y1={y(v)} y2={y(v)} style={{ stroke: "var(--line)" }} />
        <text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="11" style={{ fill: "var(--muted)" }}>{fmt(+v.toFixed(2))}</text>
      </g>,
    );
  }
  return lines;
}

/** Two series over time, e.g. estimated value vs paid-in capital (values in millions). */
export function LineChart({ labels, a, b, max = 25, step = 5, height = 230 }: { labels: string[]; a: number[]; b: number[]; max?: number; step?: number; height?: number }) {
  const w = 620, L = 40, R = 24, T = 20, B = 28, ih = height - T - B, iw = w - L - R;
  const x = (i: number) => L + (iw * i) / (labels.length - 1);
  const y = (v: number) => T + ih - (ih * v) / max;
  const path = (s: number[]) => s.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="h-auto w-full" role="img" aria-label="Investment value compared with paid-in capital">
      <defs>
        <linearGradient id="shA" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style={{ stopColor: "var(--blue)", stopOpacity: 0.22 }} /><stop offset="1" style={{ stopColor: "var(--blue)", stopOpacity: 0.02 }} /></linearGradient>
      </defs>
      {axis(L, R, w, y, 0, max, step)}
      {labels.map((label, i) => <text key={label} x={x(i)} y={height - 8} textAnchor="middle" fontSize="12" style={{ fill: "var(--muted-strong)" }}>{label}</text>)}
      <polygon points={`${x(0)},${y(0)} ${path(a)} ${x(a.length - 1)},${y(0)}`} fill="url(#shA)" />
      <polyline points={path(b)} fill="none" strokeWidth="2" strokeDasharray="5 4" style={{ stroke: chartColors.secondary }} />
      <polyline points={path(a)} fill="none" strokeWidth="2.5" style={{ stroke: chartColors.primary }} />
      {b.map((v, i) => (
        <g key={`b${i}`}><circle cx={x(i)} cy={y(v)} r="4" style={{ fill: chartColors.secondary }} stroke="#fff" strokeWidth="1.5" /><text x={x(i)} y={y(v) + 18} textAnchor="middle" fontSize="11.5" fontWeight="700" style={{ fill: "var(--warning)" }}>{v}M</text></g>
      ))}
      {a.map((v, i) => (
        <g key={`a${i}`}><circle cx={x(i)} cy={y(v)} r="4.5" style={{ fill: chartColors.primary }} stroke="#fff" strokeWidth="1.5" /><text x={x(i)} y={y(v) - 10} textAnchor="middle" fontSize="11.5" fontWeight="700" style={{ fill: "var(--blue-strong)" }}>{v}M</text></g>
      ))}
    </svg>
  );
}

/** Bars (values in millions), optional hatched last bar and an overlaid line. */
export function BarChart({ labels, values, max, step, hatchLast = false, line, inner, height = 220, decimals = 1 }: { labels: string[]; values: number[]; max: number; step: number; hatchLast?: boolean; line?: number[]; inner?: number[]; height?: number; decimals?: number }) {
  const w = 520, L = 40, R = 16, T = 22, B = 26, ih = height - T - B, iw = w - L - R;
  const slot = iw / labels.length, bw = Math.min(76, slot * 0.5);
  const x = (i: number) => L + slot * i + slot / 2;
  const y = (v: number) => T + ih - (ih * v) / max;
  return (
    <svg viewBox={`0 0 ${w} ${height}`} className="h-auto w-full" role="img" aria-label="Bar chart">
      <defs>
        <pattern id="shHatch" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" style={{ fill: "var(--warning-soft)" }} /><line x1="0" y1="0" x2="0" y2="7" strokeWidth="2.5" style={{ stroke: "var(--gold)" }} /></pattern>
      </defs>
      {axis(L, R, w, y, 0, max, step)}
      {values.map((v, i) => {
        const hatched = hatchLast && i === values.length - 1;
        return (
          <g key={i}>
            <rect x={x(i) - bw / 2} y={y(v)} width={bw} height={Math.max(0, y(0) - y(v))} rx="4" style={{ fill: hatched ? "url(#shHatch)" : chartColors.primary, stroke: hatched ? "var(--gold)" : "none" }} strokeWidth="1.5" />
            {inner ? <><rect x={x(i) - bw / 2} y={y(inner[i])} width={bw} height={y(0) - y(inner[i])} style={{ fill: "var(--blue-strong)" }} opacity="0.55" /><text x={x(i)} y={y(0) - 8} textAnchor="middle" fontSize="11" fontWeight="700" fill="#fff">{inner[i]}M</text></> : null}
            <text x={x(i)} y={y(v) - 8} textAnchor="middle" fontSize="12" fontWeight="700" style={{ fill: "var(--ink)" }}>{v.toFixed(decimals)}M</text>
            <text x={x(i)} y={height - 7} textAnchor="middle" fontSize="12" style={{ fill: "var(--muted-strong)" }}>{labels[i]}</text>
          </g>
        );
      })}
      {line ? (
        <>
          <polyline points={line.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" strokeWidth="2" style={{ stroke: chartColors.secondary }} />
          {line.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="4.5" style={{ fill: chartColors.secondary }} stroke="#fff" strokeWidth="1.5" />)}
        </>
      ) : null}
    </svg>
  );
}

export function Donut({ parts, size = 180, thickness = 26, children }: { parts: { value: number; color: string }[]; size?: number; thickness?: number; children?: ReactNode }) {
  const r = (size - thickness) / 2, c = 2 * Math.PI * r, mid = size / 2;
  let offset = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        {parts.map((part, i) => {
          const len = (part.value / 100) * c;
          const el = <circle key={i} cx={mid} cy={mid} r={r} fill="none" strokeWidth={thickness} strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} transform={`rotate(-90 ${mid} ${mid})`} style={{ stroke: part.color }} />;
          offset += len;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 grid place-content-center text-center">{children}</div>
    </div>
  );
}

/** Operating (up), investing and financing (down) per year with a net-change line. Values in millions. */
export function CashFlowChart({ years, operating, investing, financing, net }: { years: string[]; operating: number[]; investing: number[]; financing: number[]; net: number[] }) {
  const w = 520, h = 240, L = 40, R = 16, T = 16, B = 26, max = 60, min = -40, ih = h - T - B, iw = w - L - R;
  const y = (v: number) => T + ((max - v) / (max - min)) * ih;
  const slot = iw / years.length, bw = Math.min(76, slot * 0.5), x = (i: number) => L + slot * i + slot / 2;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-auto w-full" role="img" aria-label="Cash flow trend">
      {axis(L, R, w, y, min, max, 20)}
      {years.map((year, i) => {
        const finTop = y(investing[i]);
        return (
          <g key={year}>
            <rect x={x(i) - bw / 2} y={y(operating[i])} width={bw} height={y(0) - y(operating[i])} rx="3" style={{ fill: chartColors.primary }} />
            <text x={x(i)} y={y(operating[i]) - 6} textAnchor="middle" fontSize="11.5" fontWeight="700" style={{ fill: "var(--ink)" }}>{operating[i]}M</text>
            <rect x={x(i) - bw / 2} y={y(0)} width={bw} height={y(investing[i]) - y(0)} style={{ fill: chartColors.secondary }} />
            <rect x={x(i) - bw / 2} y={finTop} width={bw} height={y(investing[i] + financing[i]) - finTop} style={{ fill: chartColors.soft }} />
            <text x={x(i)} y={y(investing[i] + financing[i]) + 14} textAnchor="middle" fontSize="10.5" style={{ fill: "var(--muted-strong)" }}>({-investing[i]}M / {-financing[i]}M)</text>
            <text x={x(i)} y={h - 6} textAnchor="middle" fontSize="12" style={{ fill: "var(--muted-strong)" }}>{year}</text>
          </g>
        );
      })}
      <polyline points={net.map((v, i) => `${x(i)},${y(v)}`).join(" ")} fill="none" strokeWidth="2" style={{ stroke: chartColors.success }} />
      {net.map((v, i) => (
        <g key={i}><circle cx={x(i)} cy={y(v)} r="4.5" fill="#fff" strokeWidth="2" style={{ stroke: chartColors.success }} /><text x={x(i) + bw / 2 + 4} y={y(v) + 4} fontSize="11" fontWeight="700" style={{ fill: "var(--success)" }}>{v}M</text></g>
      ))}
    </svg>
  );
}

/* ---------------------------------- icons ---------------------------------- */

const paths = {
  grid: <><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>,
  pie: <><path d="M12 3a9 9 0 1 0 9 9h-9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></>,
  wallet: <><path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11" /><path d="M16 13.5h4" /></>,
  cash: <><rect x="2.5" y="6" width="19" height="12" rx="1.5" /><circle cx="12" cy="12" r="2.6" /><path d="M5.5 9v6M18.5 9v6" /></>,
  receipt: <><path d="M6 3h12v18l-2.5-1.5L13 21l-2.5-1.5L8 21l-2-1.2z" /><path d="M9 8h6M9 11.5h6M9 15h4" /></>,
  trend: <><path d="M4 20V14M9 20V10M14 20v-5M19 20V7" /><path d="M4 10l5-4 5 4 6-6" /></>,
  report: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 17v-3M12 17v-6M16 17V8" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6" /></>,
  coins: <><ellipse cx="12" cy="6" rx="7" ry="2.6" /><path d="M5 6v6c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6" /><path d="M5 12v6c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6v-6" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  layers: <><path d="M12 3 3 8l9 5 9-5z" /><path d="M3 12.5l9 5 9-5" /><path d="M3 17l9 5 9-5" /></>,
  refresh: <><path d="M20 11a8 8 0 0 0-14.5-4.5L4 8" /><path d="M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16" /><path d="M20 20v-4h-4" /></>,
  file: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 15.5h6" /></>,
  bank: <><path d="M3 9.5 12 4l9 5.5z" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3.5 20.5h17" /></>,
  percent: <><path d="M18 6 6 18" /><circle cx="7.5" cy="7.5" r="2.5" /><circle cx="16.5" cy="16.5" r="2.5" /></>,
  minus: <><circle cx="12" cy="12" r="8.5" /><path d="M8 12h8" /></>,
  target: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.5" /></>,
  check: <><circle cx="12" cy="12" r="9" /><path d="m8 12.5 2.8 2.8L16.5 9.5" /></>,
  tick: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  hourglass: <path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9" />,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  download: <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />,
  external: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></>,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  shield: <><path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6z" /><path d="m8.5 12 2.5 2.5 4.5-4.5" /></>,
  lock: <><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>,
  key: <><circle cx="8" cy="14" r="4.5" /><path d="M11.5 11 20 3M17 6l2.5 2.5" /></>,
  laptop: <><rect x="4.5" y="5" width="15" height="10.5" rx="1.5" /><path d="M2.5 19h19" /></>,
  trash: <path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5" />,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M12 2.5v2.5M12 19v2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M2.5 12H5M19 12h2.5M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8" /></>,
  mail: <><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="m3.5 7 8.5 6 8.5-6" /></>,
  phone: <path d="M5 4h4l1.5 4.5L8 10a12 12 0 0 0 6 6l1.5-2.5L20 15v4a1.5 1.5 0 0 1-1.6 1.5C10 20 4 14 3.5 5.6A1.5 1.5 0 0 1 5 4z" />,
  pin: <><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z" /></>,
  pencil: <><path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z" /><path d="M14 7l3.5 3.5" /></>,
  upload: <path d="M12 16V5M7 9.5l5-5 5 5M5 20h14" />,
  plus: <path d="M12 5v14M5 12h14" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.5" /></>,
  right: <path d="m9 5 7 7-7 7" />,
  down: <path d="m6 9 6 6 6-6" />,
  transfer: <><path d="M4 8h15M15 4l4 4-4 4" /><path d="M20 16H5M9 12l-4 4 4 4" /></>,
  scale: <><path d="M12 4v16M7 20h10M5 7h14" /><path d="M5 7 2.5 13a3 3 0 0 0 5 0zM19 7l-2.5 6a3 3 0 0 0 5 0z" /></>,
  logout: <><path d="M10 5H5v14h5" /><path d="M14 8l4 4-4 4M18 12H9" /></>,
  bell: <><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
  chat: <path d="M4 20l1.3-3.8A8 8 0 1 1 8 19z" />,
  mega: <><path d="M4 10v4h3l7 4V6L7 10z" /><path d="M17.5 9a4 4 0 0 1 0 6" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>,
  monitor: <><rect x="3" y="4.5" width="18" height="12" rx="1.5" /><path d="M9 20h6M12 16.5V20" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2" /></>,
  moon: <path d="M19 14.5A7.5 7.5 0 0 1 9.5 5 7.5 7.5 0 1 0 19 14.5z" />,
  text: <path d="M3 19 8 6l5 13M4.8 14.5h6.4M14 19l3.5-9 3.5 9M15.2 16h4.6" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
} as const;

export type GlyphName = keyof typeof paths;

export function Glyph({ name, className = "h-5 w-5" }: { name: GlyphName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export const egp = (n: number) => `EGP ${n.toLocaleString("en-US")}`;
export const num = (n: number | null) => (n === null ? "–" : n < 0 ? `(${(-n).toLocaleString("en-US")})` : n.toLocaleString("en-US"));

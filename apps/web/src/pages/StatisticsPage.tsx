import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import {
  api,
  type StatisticsBreakdown,
  type StatisticsGranularity,
  type StatisticsKpi,
  type StatisticsOptions,
  type StatisticsResult,
  type StatisticsSection,
  type StatisticsTable,
  type User,
} from "../api";
import { canAct } from "../access";
import { ChartCard, ChartEmpty, DonutChart, HBarList, Heatmap, TrendChart, colorAt } from "./statistics/charts";
import { bucketLabel, deltaOf, formatStat } from "./statistics/format";
import { Page, SearchSelect, field, label, messageOf, secondary, th } from "./ui";

const sections: { id: StatisticsSection; label: string; description: string }[] = [
  { id: "overview", label: "Overview", description: "Headline numbers across every area." },
  { id: "patients", label: "Patients & Visits", description: "Who comes in, when, and from where." },
  { id: "clinical", label: "Clinical Flow", description: "Waiting times, consultation length and outcomes." },
  { id: "investigations", label: "Investigations", description: "Orders, turnaround and labs." },
  { id: "finance", label: "Finance", description: "Invoicing, collections and outstanding balances." },
  { id: "appointments", label: "Appointments", description: "Bookings, check-ins and no-shows." },
  { id: "staff", label: "Staff", description: "Workload by doctor, nurse and registrar." },
];

const presets = [
  { id: "today", label: "Today" },
  { id: "7d", label: "Last 7 days" },
  { id: "30d", label: "Last 30 days" },
  { id: "month", label: "This month" },
  { id: "last-month", label: "Last month" },
  { id: "quarter", label: "This quarter" },
  { id: "year", label: "This year" },
  { id: "custom", label: "Custom" },
] as const;
type Preset = (typeof presets)[number]["id"];

const defaultPreset = "30d" satisfies Preset;
const maxDays = 731;

function isoDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function presetRange(preset: Exclude<Preset, "custom">, now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysAgo = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  switch (preset) {
    case "today": return { from: isoDate(today), to: isoDate(today) };
    case "7d": return { from: isoDate(daysAgo(6)), to: isoDate(today) };
    case "30d": return { from: isoDate(daysAgo(29)), to: isoDate(today) };
    case "month": return { from: isoDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: isoDate(today) };
    case "last-month": return {
      from: isoDate(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
      to: isoDate(new Date(today.getFullYear(), today.getMonth(), 0)),
    };
    case "quarter": return { from: isoDate(new Date(today.getFullYear(), Math.floor(today.getMonth() / 3) * 3, 1)), to: isoDate(today) };
    case "year": return { from: isoDate(new Date(today.getFullYear(), 0, 1)), to: isoDate(today) };
  }
}

function isPreset(value: string | null): value is Preset {
  return presets.some((preset) => preset.id === value);
}

function validDate(value: string | null) {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00`).getTime()) ? value : null;
}

function daysBetween(from: string, to: string) {
  return Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86_400_000) + 1;
}

function readFilters(params: URLSearchParams) {
  const rawPreset = params.get("range");
  const preset: Preset = isPreset(rawPreset) ? rawPreset : defaultPreset;
  let range: { from: string; to: string };
  if (preset !== "custom") range = presetRange(preset);
  else {
    const from = validDate(params.get("from"));
    const to = validDate(params.get("to"));
    range = from && to && from <= to ? { from, to } : presetRange(defaultPreset);
  }
  const rawGranularity = params.get("granularity");
  const granularity: StatisticsGranularity | "auto" = rawGranularity === "day" || rawGranularity === "week" || rawGranularity === "month" ? rawGranularity : "auto";
  return {
    preset,
    ...range,
    hotel: params.get("hotel") ?? "",
    clinics: params.getAll("clinic").filter(Boolean),
    granularity,
    compare: params.get("compare") !== "0",
  };
}
type Filters = ReturnType<typeof readFilters>;

function parseSection(value: string | null): StatisticsSection {
  return sections.some((section) => section.id === value) ? (value as StatisticsSection) : "overview";
}

export function StatisticsPage({ token, actor }: { token: string; actor: User }) {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const requested = parseSection(params.get("section"));
  const [options, setOptions] = useState<StatisticsOptions | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [result, setResult] = useState<StatisticsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const allowed = canAct(actor, "statistics", "view");

  const visibleSections = sections.filter((section) => !options || options.sections[section.id]);
  const section = visibleSections.some((item) => item.id === requested) ? requested : "overview";
  const meta = sections.find((item) => item.id === section)!;

  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    api<StatisticsOptions>("/api/statistics/options", { signal: controller.signal }, token)
      .then((data) => {
        setOptions(data);
        setOptionsError(null);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setOptionsError(messageOf(reason));
      });
    return () => controller.abort();
  }, [token, allowed]);

  const query = useMemo(() => {
    const search = new URLSearchParams({ from: filters.from, to: filters.to, compare: filters.compare ? "previous" : "none" });
    if (filters.granularity !== "auto") search.set("granularity", filters.granularity);
    if (filters.hotel) search.set("hotel_id", filters.hotel);
    for (const clinic of filters.clinics) search.append("clinic_id", clinic);
    return search.toString();
  }, [filters.from, filters.to, filters.compare, filters.granularity, filters.hotel, filters.clinics.join(",")]);

  useEffect(() => {
    if (!allowed || !options) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api<StatisticsResult>(`/api/statistics/${section}?${query}`, { signal: controller.signal }, token)
      .then((data) => {
        setResult(data);
        setLoading(false);
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setError(messageOf(reason));
        setLoading(false);
      });
    return () => controller.abort();
  }, [token, allowed, options, section, query, reload]);

  function update(changes: Record<string, string | string[] | null>) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        next.delete(key);
        if (Array.isArray(value)) value.forEach((item) => next.append(key, item));
        else if (value) next.set(key, value);
      }
      return next;
    }, { replace: true });
  }

  if (!allowed) {
    return (
      <Page title="Statistics" crumbs={[{ label: "Dashboard", to: "/" }, { label: "Statistics" }]}>
        <ChartEmpty>You do not have permission to view statistics. Ask an administrator to grant the Statistics permission on your role.</ChartEmpty>
      </Page>
    );
  }

  const shown = result;
  const rangeText = `${formatDay(filters.from)} – ${formatDay(filters.to)}`;

  return (
    <Page
      title="Statistics"
      description="System-wide performance across patients, clinical flow, investigations, finance, appointments and staff."
      crumbs={[{ label: "Dashboard", to: "/" }, { label: "Statistics" }]}
      action={(
        <>
          <button type="button" className={`${secondary} print:hidden`} onClick={() => window.print()}>
            <PrintIcon />
            <span className="ml-1.5">Print</span>
          </button>
        </>
      )}
      className="statistics-page"
    >
      <FilterBar filters={filters} options={options} onChange={update} />

      {optionsError ? <ErrorCard message={optionsError} onRetry={() => window.location.reload()} /> : null}

      <nav className="mb-4 flex gap-1 overflow-x-auto rounded-2xl border border-line bg-surface p-1 shadow-card print:hidden" aria-label="Statistics sections">
        {visibleSections.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={item.id === section ? "page" : undefined}
            className={`shrink-0 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${item.id === section ? "bg-blue text-white shadow-sm" : "text-muted-strong hover:bg-surface-2 hover:text-ink"}`}
            onClick={() => update({ section: item.id === "overview" ? null : item.id })}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-ink">{meta.label}</h2>
          <p className="text-sm text-muted-strong">{meta.description}</p>
        </div>
        <p className="text-xs text-muted">
          {rangeText}
          {shown?.range.compare ? <> · compared with {formatDay(shown.range.previous_from)} – {formatDay(shown.range.previous_to)}</> : null}
          {shown ? <> · {shown.range.clinic_count} clinic{shown.range.clinic_count === 1 ? "" : "s"} · {shown.range.time_zone}</> : null}
        </p>
      </div>

      {error ? <ErrorCard message={error} onRetry={() => setReload((value) => value + 1)} /> : null}
      {!shown && (loading || !options) && !error && !optionsError ? <SectionSkeleton /> : null}
      {shown ? (
        <div className={`transition-opacity ${loading ? "pointer-events-none opacity-55" : ""}`} aria-busy={loading}>
          <SectionView result={shown} section={section} onOpen={(id) => update({ section: id })} />
        </div>
      ) : null}
    </Page>
  );
}

/* ───────────────────────── Filter bar ───────────────────────── */

function FilterBar({ filters, options, onChange }: { filters: Filters; options: StatisticsOptions | null; onChange: (changes: Record<string, string | string[] | null>) => void }) {
  const [draft, setDraft] = useState({ from: filters.from, to: filters.to });
  useEffect(() => setDraft({ from: filters.from, to: filters.to }), [filters.from, filters.to]);

  const hotels = options?.hotels ?? [];
  const clinics = (options?.clinics ?? []).filter((clinic) => !filters.hotel || clinic.hotel_id === filters.hotel);
  const selectedClinics = filters.clinics.map((id) => options?.clinics.find((clinic) => clinic.id === id)).filter((clinic) => clinic != null);
  const span = daysBetween(draft.from, draft.to);
  const draftError = !draft.from || !draft.to ? "Choose both dates." : draft.from > draft.to ? "The start date must be before the end date." : span > maxDays ? `Choose at most ${maxDays} days.` : null;
  const dirty = filters.preset !== defaultPreset || filters.hotel || filters.clinics.length > 0 || filters.granularity !== "auto" || !filters.compare;

  function applyCustom(next: { from: string; to: string }) {
    setDraft(next);
    if (next.from && next.to && next.from <= next.to && daysBetween(next.from, next.to) <= maxDays) {
      onChange({ range: "custom", from: next.from, to: next.to });
    }
  }

  return (
    <div className="sticky top-0 z-20 mb-4 rounded-2xl border border-line bg-surface/95 p-3 shadow-card backdrop-blur print:static print:border-0 print:p-0 print:shadow-none sm:p-4">
      <div className="flex flex-wrap items-center gap-1.5 print:hidden" role="group" aria-label="Date range">
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            aria-pressed={filters.preset === preset.id}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${filters.preset === preset.id ? "border-blue bg-blue text-white" : "border-line-strong bg-surface text-muted-strong hover:border-blue hover:text-blue"}`}
            onClick={() => {
              if (preset.id === "custom") onChange({ range: "custom", from: filters.from, to: filters.to });
              else onChange({ range: preset.id === defaultPreset ? null : preset.id, from: null, to: null });
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="mt-3 grid gap-3 print:hidden md:grid-cols-2 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1.25fr)_auto]">
        <div>
          <span className={label}>Dates</span>
          <div className="flex items-center gap-2">
            <input
              type="date"
              className={field}
              value={draft.from}
              max={draft.to || undefined}
              aria-label="From date"
              onChange={(event) => applyCustom({ ...draft, from: event.target.value })}
            />
            <span className="mt-1 text-muted">–</span>
            <input
              type="date"
              className={field}
              value={draft.to}
              min={draft.from || undefined}
              aria-label="To date"
              onChange={(event) => applyCustom({ ...draft, to: event.target.value })}
            />
          </div>
          {draftError ? <p className="mt-1 text-xs font-medium text-danger">{draftError}</p> : null}
        </div>
        <div>
          <span className={label}>Hotel</span>
          <SearchSelect
            value={filters.hotel}
            onChange={(value) => {
              const keep = value ? filters.clinics.filter((id) => options?.clinics.find((clinic) => clinic.id === id)?.hotel_id === value) : filters.clinics;
              onChange({ hotel: value || null, clinic: keep });
            }}
            options={hotels.map((hotel) => ({ value: hotel.id, label: hotel.name }))}
            placeholder={options ? "All hotels" : "Loading…"}
            disabled={!options || hotels.length === 0}
            fixedMenu
            clearable
          />
        </div>
        <div>
          <span className={label}>Clinics</span>
          <SearchSelect
            value=""
            onChange={(value) => value && onChange({ clinic: [...filters.clinics, value] })}
            options={clinics.filter((clinic) => !filters.clinics.includes(clinic.id)).map((clinic) => ({ value: clinic.id, label: clinic.name, hint: clinic.hotel_name, group: filters.hotel ? undefined : clinic.hotel_name }))}
            placeholder={filters.clinics.length ? "Add another clinic" : `All clinics${options ? ` (${clinics.length})` : ""}`}
            disabled={!options || clinics.length === 0}
            fixedMenu
          />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <span className={label}>Group by</span>
            <div className="mt-1 inline-flex rounded-lg border border-line-strong bg-surface-2 p-0.5" role="group" aria-label="Group by">
              {(["auto", "day", "week", "month"] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filters.granularity === value}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-semibold capitalize transition ${filters.granularity === value ? "bg-surface text-blue shadow-sm" : "text-muted-strong hover:text-ink"}`}
                  onClick={() => onChange({ granularity: value === "auto" ? null : value })}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
          <label className="mb-1.5 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-muted-strong">
            <span className="relative inline-flex">
              <input type="checkbox" className="peer sr-only" checked={filters.compare} onChange={(event) => onChange({ compare: event.target.checked ? null : "0" })} />
              <span className="h-5 w-9 rounded-full bg-line-strong transition peer-checked:bg-blue peer-focus-visible:ring-2 peer-focus-visible:ring-blue/30" />
              <span className="absolute left-0.5 top-0.5 size-4 rounded-full bg-white shadow transition peer-checked:translate-x-4" />
            </span>
            Compare to previous period
          </label>
        </div>
      </div>

      {selectedClinics.length > 0 || dirty ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-soft pt-3 print:hidden">
          {selectedClinics.map((clinic) => (
            <span key={clinic.id} className="inline-flex items-center gap-1 rounded-full bg-panel py-1 pl-3 pr-1 text-xs font-semibold text-blue">
              {clinic.name}
              <button
                type="button"
                className="grid size-5 place-items-center rounded-full hover:bg-panel-strong"
                aria-label={`Remove ${clinic.name}`}
                onClick={() => onChange({ clinic: filters.clinics.filter((id) => id !== clinic.id) })}
              >
                <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </span>
          ))}
          {dirty ? (
            <button
              type="button"
              className="ml-auto text-xs font-semibold text-muted-strong underline-offset-2 hover:text-blue hover:underline"
              onClick={() => onChange({ range: null, from: null, to: null, hotel: null, clinic: [], granularity: null, compare: null })}
            >
              Reset filters
            </button>
          ) : null}
        </div>
      ) : null}

      <p className="hidden text-sm text-ink print:block">
        <b>Period:</b> {formatDay(filters.from)} – {formatDay(filters.to)}
        {filters.hotel ? <> · <b>Hotel:</b> {options?.hotels.find((hotel) => hotel.id === filters.hotel)?.name}</> : null}
        {selectedClinics.length ? <> · <b>Clinics:</b> {selectedClinics.map((clinic) => clinic.name).join(", ")}</> : null}
      </p>
    </div>
  );
}

/* ───────────────────────── Section rendering ───────────────────────── */

const overviewLinks: Record<string, StatisticsSection> = {
  visits: "patients",
  patients: "patients",
  new_patients: "patients",
  total: "clinical",
  referral_rate: "clinical",
  orders: "investigations",
  tat: "investigations",
  booked: "appointments",
  no_show_rate: "appointments",
  invoiced: "finance",
  collected: "finance",
  outstanding: "finance",
};

function SectionView({ result, section, onOpen }: { result: StatisticsResult; section: StatisticsSection; onOpen: (section: StatisticsSection) => void }) {
  const { range } = result;
  const trends = result.trends;
  const donuts = result.breakdowns.filter((item) => item.kind === "donut");
  const bars = result.breakdowns.filter((item) => item.kind === "bars");
  const fileBase = `statistics-${section}-${range.from}_${range.to}`;

  return (
    <div className="space-y-4">
      {result.kpis.length ? (
        <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
          {result.kpis.map((kpi) => (
            <KpiCard
              key={kpi.key}
              kpi={kpi}
              compare={range.compare}
              onOpen={section === "overview" && overviewLinks[kpi.key] ? () => onOpen(overviewLinks[kpi.key]!) : undefined}
            />
          ))}
        </div>
      ) : null}

      {trends.length ? (
        <div className="grid gap-4 xl:grid-cols-2">
          {trends.map((trend, index) => (
            <ChartCard
              key={trend.key}
              title={trend.title}
              subtitle={`By ${range.granularity}${range.compare && trend.kind === "line" ? " · dashed line is the previous period" : ""}`}
              className={index === 0 && trends.length % 2 === 1 ? "xl:col-span-2" : ""}
              action={<CsvButton onClick={() => downloadCsv(`${fileBase}-${trend.key}.csv`, trendRows(trend, range))} />}
            >
              <TrendChart
                buckets={range.buckets}
                previousBuckets={range.previous_buckets}
                granularity={range.granularity}
                series={trend.series}
                kind={trend.kind}
                format={trend.format}
                compare={range.compare}
              />
            </ChartCard>
          ))}
        </div>
      ) : null}

      {result.heatmap ? (
        <ChartCard title={result.heatmap.title} subtitle={`Arrival time in ${range.time_zone}`}>
          <Heatmap values={result.heatmap.values} />
        </ChartCard>
      ) : null}

      {donuts.length || bars.length ? (
        <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {[...donuts, ...bars].map((item, index) => (
            <ChartCard
              key={item.key}
              title={item.title}
              action={<CsvButton onClick={() => downloadCsv(`${fileBase}-${item.key}.csv`, breakdownRows(item))} />}
            >
              {item.kind === "donut"
                ? <DonutChart items={item.items} format={item.format} />
                : <HBarList items={item.items} format={item.format} color={colorAt(index % 3 === 0 ? 0 : index % 3 === 1 ? 4 : 2)} />}
            </ChartCard>
          ))}
        </div>
      ) : null}

      {result.tables.map((table) => <TableCard key={table.key} table={table} fileName={`${fileBase}-${table.key}.csv`} />)}

      {result.notes?.length ? (
        <aside className="rounded-2xl border border-line bg-surface-2 px-4 py-3 text-xs leading-5 text-muted-strong">
          <p className="mb-1 font-semibold uppercase tracking-wide text-muted">How these numbers are calculated</p>
          <ul className="list-disc space-y-0.5 pl-4">
            {result.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>
        </aside>
      ) : null}

      {!result.kpis.length && !trends.length && !result.breakdowns.length && !result.tables.length ? <ChartEmpty /> : null}
    </div>
  );
}

function KpiCard({ kpi, compare, onOpen }: { kpi: StatisticsKpi; compare: boolean; onOpen?: () => void }) {
  const delta = compare ? deltaOf(kpi.value, kpi.previous) : null;
  const direction = delta == null || Math.abs(delta) < 0.05 ? "flat" : delta > 0 ? "up" : "down";
  const good = kpi.better === "neutral" || direction === "flat" ? null : kpi.better === direction;
  const tone = good == null ? "bg-surface-3 text-muted-strong" : good ? "bg-success-soft text-success" : "bg-danger-soft text-danger";
  const body = (
    <>
      <span className="block truncate text-[13px] font-semibold text-muted-strong" title={kpi.hint ?? kpi.label}>{kpi.label}</span>
      <span className="mt-1.5 block truncate text-2xl font-bold tabular-nums tracking-tight text-ink sm:text-[26px]">{formatStat(kpi.format, kpi.value)}</span>
      {compare ? (
        <span className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-3 text-xs">
          {delta != null ? (
            <span className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 font-semibold tabular-nums ${tone}`}>
              {direction === "up" ? "▲" : direction === "down" ? "▼" : "■"} {Math.abs(delta).toFixed(Math.abs(delta) < 10 ? 1 : 0)}%
            </span>
          ) : kpi.previous === 0 && kpi.value ? (
            <span className="rounded-full bg-info-soft px-1.5 py-0.5 font-semibold text-info">New</span>
          ) : null}
          <span className="text-muted">vs {formatStat(kpi.format, kpi.previous)}</span>
        </span>
      ) : kpi.hint ? <span className="mt-auto block pt-3 text-xs text-muted">{kpi.hint}</span> : null}
    </>
  );
  const className = "stat-card flex min-h-[7.5rem] flex-col rounded-2xl border border-line bg-surface p-3.5 text-left shadow-card sm:p-4";
  if (!onOpen) return <article className={className}>{body}</article>;
  return (
    <button type="button" className={`${className} transition hover:border-blue/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue/30`} onClick={onOpen} title={`Open ${kpi.label} details`}>
      {body}
    </button>
  );
}

function TableCard({ table, fileName }: { table: StatisticsTable; fileName: string }) {
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const rows = useMemo(() => {
    if (!sort) return table.rows;
    return [...table.rows].sort((a, b) => {
      const left = a[sort.key], right = b[sort.key];
      const result = typeof left === "number" && typeof right === "number" ? left - right : String(left ?? "").localeCompare(String(right ?? ""), "en", { numeric: true });
      return sort.desc ? -result : result;
    });
  }, [table.rows, sort]);
  const limit = 15;
  const visible = expanded ? rows : rows.slice(0, limit);

  return (
    <ChartCard
      title={table.title}
      subtitle={`${table.rows.length} row${table.rows.length === 1 ? "" : "s"}`}
      action={table.rows.length ? <CsvButton onClick={() => downloadCsv(fileName, tableRows(table))} /> : null}
    >
      {table.rows.length === 0 ? <ChartEmpty /> : (
        <div className="-mx-4 overflow-x-auto sm:-mx-5">
          <table className="ui-table w-full text-sm">
            <thead>
              <tr>
                {table.columns.map((column, index) => {
                  const active = sort?.key === column.key;
                  return (
                    <th key={column.key} className={`${th} ${index === 0 ? "pl-4 sm:pl-5" : "text-right"} whitespace-nowrap`} aria-sort={active ? (sort.desc ? "descending" : "ascending") : undefined}>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 uppercase hover:text-blue"
                        onClick={() => setSort(active ? { key: column.key, desc: !sort.desc } : { key: column.key, desc: Boolean(column.format) })}
                      >
                        {column.label}
                        <span className={active ? "text-blue" : "text-line-strong"} aria-hidden="true">{active ? (sort.desc ? "▼" : "▲") : "↕"}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visible.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-line-soft last:border-0 hover:bg-surface-2/70">
                  {table.columns.map((column, index) => {
                    const value = row[column.key];
                    return (
                      <td key={column.key} className={`px-4 py-2.5 ${index === 0 ? "pl-4 font-medium text-ink sm:pl-5" : "text-right tabular-nums text-muted-strong"}`}>
                        {column.format && typeof value === "number" ? formatStat(column.format, value) : value == null || value === "" ? "—" : String(value)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > limit ? (
        <button type="button" className="mt-3 text-xs font-semibold text-blue hover:underline print:hidden" onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Show fewer" : `Show all ${rows.length} rows`}
        </button>
      ) : null}
    </ChartCard>
  );
}

/* ───────────────────────── CSV export ───────────────────────── */

type CsvCell = string | number | null | undefined;

function trendRows(trend: StatisticsResult["trends"][number], range: StatisticsResult["range"]): CsvCell[][] {
  const withPrevious = range.compare && trend.kind === "line";
  const header = ["Period", ...trend.series.flatMap((series) => withPrevious && series.previous ? [series.label, `${series.label} (previous period)`] : [series.label])];
  const body = range.buckets.map((bucket, index) => [
    bucketLabel(bucket, range.granularity, true),
    ...trend.series.flatMap((series) => withPrevious && series.previous ? [series.values[index], series.previous[index]] : [series.values[index]]),
  ]);
  return [header, ...body];
}

function breakdownRows(breakdown: StatisticsBreakdown): CsvCell[][] {
  const total = breakdown.items.reduce((sum, item) => sum + item.value, 0);
  return [["Item", "Value", "Share %"], ...breakdown.items.map((item) => [item.label, item.value, total ? Math.round((item.value / total) * 1000) / 10 : null])];
}

function tableRows(table: StatisticsTable): CsvCell[][] {
  return [table.columns.map((column) => column.label), ...table.rows.map((row) => table.columns.map((column) => row[column.key]))];
}

function downloadCsv(fileName: string, rows: CsvCell[][]) {
  const escape = (value: CsvCell) => {
    const text = value == null ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const blob = new Blob([`\uFEFF${rows.map((row) => row.map(escape).join(",")).join("\r\n")}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function CsvButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-muted-strong transition hover:border-blue hover:text-blue" onClick={onClick} title="Download CSV">
      <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11" /><path d="M7.5 10.5 12 15l4.5-4.5" /><path d="M5 19h14" /></svg>
      CSV
    </button>
  );
}

/* ───────────────────────── States ───────────────────────── */

function SectionSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading statistics">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, index) => <Shimmer key={index} className="h-[7.5rem]" />)}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Shimmer className="h-80 xl:col-span-2" />
        <Shimmer className="h-72" />
        <Shimmer className="h-72" />
      </div>
    </div>
  );
}

function Shimmer({ className }: { className: string }) {
  return <div className={`animate-pulse rounded-2xl border border-line bg-surface-2 ${className}`} />;
}

function ErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">
      <span><b>Could not load statistics.</b> {message}</span>
      <button type="button" className="rounded-lg border border-danger bg-surface px-3 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft" onClick={onRetry}>Try again</button>
    </div>
  );
}

function PrintIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 9V4h10v5" /><rect x="4" y="9" width="16" height="7" rx="1.5" /><path d="M7 14h10v6H7z" />
    </svg>
  );
}

function formatDay(value: string) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

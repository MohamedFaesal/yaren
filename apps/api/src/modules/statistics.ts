import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, parse } from "../http.js";
import { canList, loadAccess, type Access, type ResourceName } from "../permissions.js";

/*
 * System statistics: aggregates across visits, care flow, investigations, billing,
 * appointments and staff. Every figure is limited to the clinics the user holds
 * `statistics.view` for, and finance figures also to the clinics they may see invoices in.
 * Days are counted in the clinics' local time.
 */

const timeZone = "Africa/Cairo";
const maxRangeDays = 731;
const parkedStatuses = `('scheduled', 'cancelled', 'rescheduled', 'no_show')`;
const openStatuses = `('checked_in', 'waiting_for_triage', 'triage_in_progress', 'to_doctor', 'consultation_in_progress', 'waiting_for_investigation', 'under_nursing_care', 'pending_payment')`;

export const statisticsSections = ["overview", "patients", "clinical", "investigations", "finance", "appointments", "staff"] as const;
type Section = (typeof statisticsSections)[number];
type Granularity = "day" | "week" | "month";

type Format = "number" | "percent" | "minutes" | "hours" | "days" | "eur" | "decimal";
type Better = "up" | "down" | "neutral";
type Kpi = { key: string; label: string; value: number | null; previous: number | null; format: Format; better: Better; hint?: string };
type Series = { key: string; label: string; values: number[]; previous?: number[] };
type Trend = { key: string; title: string; kind: "line" | "stacked"; format: Format; series: Series[] };
type Breakdown = { key: string; title: string; kind: "bars" | "donut"; format: Format; items: { label: string; value: number }[] };
type Column = { key: string; label: string; format?: Format };
type Table = { key: string; title: string; columns: Column[]; rows: Record<string, string | number | null>[] };
type Heatmap = { title: string; values: number[][] };
type PeriodRow = Record<string, unknown> & { period: string };
type Payload = { kpis: Kpi[]; trends: Trend[]; breakdowns: Breakdown[]; tables: Table[]; heatmap?: Heatmap; notes?: string[] };

type Ctx = {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  granularity: Granularity;
  compare: boolean;
  buckets: string[];
  prevBuckets: string[];
  clinicIds: string[];
};

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const querySchema = z.object({
  from: dateString,
  to: dateString,
  hotel_id: z.string().uuid().optional(),
  clinic_id: z.preprocess(
    (value) => (value == null || value === "" ? [] : Array.isArray(value) ? value : [value]),
    z.array(z.string().uuid()),
  ),
  granularity: z.enum(["day", "week", "month"]).optional(),
  compare: z.enum(["previous", "none"]).optional(),
});
type Query = z.infer<typeof querySchema>;

/* ───────────────────────── SQL building blocks ───────────────────────── */

// $1 from · $2 to (inclusive) · $3 previous from · $4 clinic ids · $5 granularity · $6 time zone
const paramsCte = `__p AS (SELECT $1::date AS f, $2::date AS t, $3::date AS pf, $4::uuid[] AS clinics, $5::text AS g, $6::text AS tz)`;
const CUR_FROM = `($1::date::timestamp AT TIME ZONE $6::text)`;
const CUR_TO = `(($2::date + 1)::timestamp AT TIME ZONE $6::text)`;
const PREV_FROM = `($3::date::timestamp AT TIME ZONE $6::text)`;
const CLINICS = `$4::uuid[]`;
const local = (column: string) => `(${column} AT TIME ZONE $6::text)`;
const bucketOf = (column: string) => `to_char(date_trunc($5::text, ${local(column)}), 'YYYY-MM-DD')`;
const periodOf = (column: string) => `CASE WHEN ${column} >= ${CUR_FROM} THEN 'cur' ELSE 'prev' END`;
const inWindow = (column: string) => `${column} >= ${PREV_FROM} AND ${column} < ${CUR_TO}`;
const minutesBetween = (later: string, earlier: string) =>
  `CASE WHEN ${later} IS NOT NULL AND ${earlier} IS NOT NULL AND ${later} >= ${earlier} AND ${later} - ${earlier} <= interval '24 hours'
        THEN EXTRACT(EPOCH FROM ${later} - ${earlier}) / 60.0 END`;
const median = (column: string) => `percentile_cont(0.5) WITHIN GROUP (ORDER BY ${column})`;
const p90 = (column: string) => `percentile_cont(0.9) WITHIN GROUP (ORDER BY ${column})`;

/** Real visits (appointments that never arrived are excluded), timed by arrival. */
const visitsCte = `visits AS (
  SELECT v.id, v.patient_id, v.clinic_id, v.status, v.visit_type, v.professional_service_id, v.assigned_doctor_id,
         v.referred_hospital_id, v.created_at, x.vt, ${periodOf("x.vt")} AS period
  FROM patient_visits v
  CROSS JOIN LATERAL (
    SELECT CASE WHEN v.appointment_number IS NOT NULL THEN COALESCE(
      (SELECT min(h.created_at) FROM patient_visit_status_history h WHERE h.visit_id = v.id AND h.to_status IN ('checked_in', 'waiting_for_triage')),
      v.scheduled_at, v.created_at) ELSE v.created_at END AS vt
  ) x
  WHERE v.deleted_at IS NULL AND v.clinic_id = ANY(${CLINICS}) AND v.status NOT IN ${parkedStatuses}
    AND v.created_at < ${CUR_TO} AND ${inWindow("x.vt")}
)`;

/** Care-flow timings per visit, in minutes. */
const timingCte = `timing AS (
  SELECT v.*, t.triage_category, t.completed_by AS triage_nurse,
         ${minutesBetween("t.started_at", "v.vt")} AS wait_triage,
         ${minutesBetween("d.doctor_start", "COALESCE(t.completed_at, t.started_at)")} AS wait_doctor,
         ${minutesBetween("e.finished_at", "d.doctor_start")} AS consult,
         ${minutesBetween("d.ended_at", "v.vt")} AS total
  FROM visits v
  LEFT JOIN patient_visit_triages t ON t.visit_id = v.id
  LEFT JOIN patient_visit_encounters e ON e.visit_id = v.id
  CROSS JOIN LATERAL (
    SELECT
      (SELECT min(h.created_at) FROM patient_visit_status_history h WHERE h.visit_id = v.id AND h.to_status = 'consultation_in_progress') AS doctor_start,
      (SELECT min(h.created_at) FROM patient_visit_status_history h WHERE h.visit_id = v.id AND h.to_status IN ('encounter_complete', 'referred', 'patient_left')) AS ended_at
  ) d
)`;

const outcomeOf = (status: string) => `CASE
  WHEN ${status} IN ('encounter_complete', 'seen') THEN 'completed'
  WHEN ${status} = 'referred' THEN 'referred'
  WHEN ${status} = 'patient_left' THEN 'left'
  WHEN ${status} = 'pending_payment' THEN 'pending_payment'
  ELSE 'in_progress' END`;

const ratesCte = `rates AS (
  SELECT 'EUR'::text AS currency, 1::numeric AS rate
  UNION ALL
  SELECT * FROM (SELECT DISTINCT ON (currency) currency, rate FROM exchange_rates ORDER BY currency, created_at DESC) r
)`;

/* ───────────────────────── routes ───────────────────────── */

export function registerStatistics(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/statistics/options", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "statistics")) throw new ApplicationError(403, "forbidden", "You do not have permission to see statistics");
    const clinics = await scopedClinics(pool, access, ["statistics"], { clinic_id: [] });
    const hotels = [...new Map(clinics.map((clinic) => [clinic.hotel_id, { id: clinic.hotel_id, name: clinic.hotel_name }])).values()]
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      clinics,
      hotels,
      sections: {
        overview: true,
        patients: true,
        clinical: true,
        investigations: true,
        finance: canList(access, "invoice"),
        appointments: true,
        staff: true,
      },
      payments: canList(access, "payment"),
      time_zone: timeZone,
    };
  });

  app.get("/api/statistics/:section", { preHandler: authenticate }, async (request) => {
    const { section } = request.params as { section: string };
    if (!statisticsSections.includes(section as Section)) throw new ApplicationError(404, "not_found", "Unknown statistics section");
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "statistics")) throw new ApplicationError(403, "forbidden", "You do not have permission to see statistics");
    const query = parse(querySchema, request.query);
    const base = await buildContext(pool, access, ["statistics"], query);
    const payload = await runSection(pool, access, request, section as Section, base, query);
    const strip = (data: Payload): Payload => (base.compare ? data : {
      ...data,
      kpis: data.kpis.map((kpi) => ({ ...kpi, previous: null })),
      trends: data.trends.map((trend) => ({ ...trend, series: trend.series.map(({ previous: _previous, ...series }) => series) })),
    });
    return {
      range: {
        from: base.from,
        to: base.to,
        previous_from: base.prevFrom,
        previous_to: base.prevTo,
        granularity: base.granularity,
        compare: base.compare,
        buckets: base.buckets,
        previous_buckets: base.prevBuckets,
        clinic_count: base.clinicIds.length,
        time_zone: timeZone,
      },
      ...strip(payload),
    };
  });
}

async function runSection(pool: pg.Pool, access: Access, _request: FastifyRequest, section: Section, ctx: Ctx, query: Query): Promise<Payload> {
  if (section === "patients") return patientsSection(pool, ctx);
  if (section === "clinical") return clinicalSection(pool, ctx);
  if (section === "investigations") return investigationsSection(pool, ctx);
  if (section === "appointments") return appointmentsSection(pool, ctx);
  if (section === "staff") return staffSection(pool, ctx);
  if (section === "finance") {
    if (!canList(access, "invoice")) throw new ApplicationError(403, "forbidden", "Finance statistics need permission to see invoices");
    const financeCtx = await buildContext(pool, access, ["statistics", "invoice"], query);
    const paymentCtx = canList(access, "payment") ? await buildContext(pool, access, ["statistics", "invoice", "payment"], query) : null;
    return financeSection(pool, financeCtx, paymentCtx);
  }
  return overviewSection(pool, access, ctx, query);
}

/* ───────────────────────── scope and period ───────────────────────── */

type ScopedClinic = { id: string; name: string; hotel_id: string; hotel_name: string };

function granted(access: Access, resource: ResourceName): "all" | string[] {
  if (access.bypass) return "all";
  const entry = access.summary[resource].view;
  if (entry.level === "none") return [];
  return entry.allClinics ? "all" : entry.clinicIds;
}

async function scopedClinics(pool: pg.Pool, access: Access, resources: ResourceName[], query: Pick<Query, "clinic_id" | "hotel_id">) {
  let allowed: "all" | string[] = "all";
  for (const resource of resources) {
    const next = granted(access, resource);
    if (next === "all") continue;
    allowed = allowed === "all" ? next : allowed.filter((id) => next.includes(id));
  }
  const result = await pool.query<ScopedClinic>(
    `SELECT c.id, c.name, h.id AS hotel_id, h.name AS hotel_name
     FROM clinics c JOIN hotels h ON h.id = c.hotel_id
     WHERE c.deleted_at IS NULL
       AND ($1::uuid[] IS NULL OR c.id = ANY($1::uuid[]))
       AND ($2::uuid[] IS NULL OR c.id = ANY($2::uuid[]))
       AND ($3::uuid IS NULL OR c.hotel_id = $3::uuid)
     ORDER BY h.name, c.name`,
    [allowed === "all" ? null : allowed, query.clinic_id.length ? query.clinic_id : null, query.hotel_id ?? null],
  );
  return result.rows;
}

async function buildContext(pool: pg.Pool, access: Access, resources: ResourceName[], query: Query): Promise<Ctx> {
  if (query.from > query.to) throw new ApplicationError(422, "invalid_range", "The start date must be on or before the end date");
  const days = daysBetween(query.from, query.to) + 1;
  if (days > maxRangeDays) throw new ApplicationError(422, "invalid_range", "Choose a range of two years or less");
  const prevTo = addDays(query.from, -1);
  const prevFrom = addDays(query.from, -days);
  const granularity: Granularity = query.granularity ?? (days <= 31 ? "day" : days <= 180 ? "week" : "month");
  const clinics = await scopedClinics(pool, access, resources, query);
  return {
    from: query.from,
    to: query.to,
    prevFrom,
    prevTo,
    granularity,
    compare: query.compare !== "none",
    buckets: bucketsBetween(query.from, query.to, granularity),
    prevBuckets: bucketsBetween(prevFrom, prevTo, granularity),
    clinicIds: clinics.map((clinic) => clinic.id),
  };
}

async function rows<T extends Record<string, unknown>>(pool: pg.Pool, ctx: Ctx, ctes: string[], body: string) {
  const sql = `WITH ${[paramsCte, ...ctes].join(",\n")}\n${body}`;
  const result = await pool.query(sql, [ctx.from, ctx.to, ctx.prevFrom, ctx.clinicIds, ctx.granularity, timeZone]);
  return result.rows as T[];
}

/* ───────────────────────── sections ───────────────────────── */

async function patientsSection(pool: pg.Pool, ctx: Ctx): Promise<Payload> {
  const firstsCte = `firsts AS (
    SELECT v.patient_id, min(v.created_at) AS first_at
    FROM patient_visits v
    WHERE v.deleted_at IS NULL AND v.clinic_id = ANY(${CLINICS}) AND v.status NOT IN ${parkedStatuses}
    GROUP BY v.patient_id
  )`;
  const [totals, newPatients, trend, newTrend, breakdowns, heat] = await Promise.all([
    rows<{ period: string; visits: number; patients: number }>(pool, ctx, [visitsCte],
      `SELECT period, count(*)::int AS visits, count(DISTINCT patient_id)::int AS patients FROM visits GROUP BY period`),
    rows<{ period: string; count: number }>(pool, ctx, [firstsCte],
      `SELECT ${periodOf("first_at")} AS period, count(*)::int AS count FROM firsts WHERE ${inWindow("first_at")} GROUP BY 1`),
    rows<{ period: string; bucket: string; visits: number; patients: number }>(pool, ctx, [visitsCte],
      `SELECT period, ${bucketOf("vt")} AS bucket, count(*)::int AS visits, count(DISTINCT patient_id)::int AS patients FROM visits GROUP BY 1, 2`),
    rows<{ period: string; bucket: string; count: number }>(pool, ctx, [firstsCte],
      `SELECT ${periodOf("first_at")} AS period, ${bucketOf("first_at")} AS bucket, count(*)::int AS count FROM firsts WHERE ${inWindow("first_at")} GROUP BY 1, 2`),
    rows<{ dim: string; label: string | null; value: number }>(pool, ctx, [visitsCte, `cur AS (SELECT * FROM visits WHERE period = 'cur')`],
      `SELECT 'nationality' AS dim, p.nationality AS label, count(*)::int AS value FROM cur v JOIN patients p ON p.id = v.patient_id GROUP BY 2
       UNION ALL
       SELECT 'gender', initcap(p.gender), count(*)::int FROM cur v JOIN patients p ON p.id = v.patient_id GROUP BY 2
       UNION ALL
       SELECT 'age', CASE
           WHEN a.age < 18 THEN '0–17' WHEN a.age < 35 THEN '18–34' WHEN a.age < 50 THEN '35–49'
           WHEN a.age < 65 THEN '50–64' ELSE '65+' END, count(*)::int
         FROM cur v JOIN patients p ON p.id = v.patient_id
         CROSS JOIN LATERAL (SELECT EXTRACT(YEAR FROM age(${local("v.vt")}::date, p.birthdate))::int AS age) a GROUP BY 2
       UNION ALL
       SELECT 'visit_type', COALESCE(ps.name, initcap(replace(v.visit_type, '-', ' '))), count(*)::int
         FROM cur v LEFT JOIN medical_services ps ON ps.id = v.professional_service_id GROUP BY 2
       UNION ALL
       SELECT 'clinic', c.name, count(*)::int FROM cur v JOIN clinics c ON c.id = v.clinic_id GROUP BY 2
       UNION ALL
       SELECT 'hotel', h.name, count(*)::int FROM cur v JOIN clinics c ON c.id = v.clinic_id JOIN hotels h ON h.id = c.hotel_id GROUP BY 2`),
    rows<{ dow: number; hour: number; count: number }>(pool, ctx, [visitsCte],
      `SELECT EXTRACT(ISODOW FROM ${local("vt")})::int AS dow, EXTRACT(HOUR FROM ${local("vt")})::int AS hour, count(*)::int AS count
       FROM visits WHERE period = 'cur' GROUP BY 1, 2`),
  ]);
  const t = byPeriod(totals);
  const np = byPeriod(newPatients);
  const visitsCur = t.cur?.visits ?? 0;
  const visitsPrev = t.prev?.visits ?? 0;
  const patientsCur = t.cur?.patients ?? 0;
  const patientsPrev = t.prev?.patients ?? 0;
  const newCur = np.cur?.count ?? 0;
  const newPrev = np.prev?.count ?? 0;
  const heatmap = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const cell of heat) heatmap[cell.dow - 1]![cell.hour] = cell.count;
  const dims = groupDims(breakdowns);
  return {
    kpis: [
      kpi("visits", "Total visits", visitsCur, visitsPrev, "number", "up"),
      kpi("patients", "Unique patients", patientsCur, patientsPrev, "number", "up"),
      kpi("new_patients", "New patients", newCur, newPrev, "number", "up", "First visit ever in these clinics"),
      kpi("returning_patients", "Returning patients", Math.max(0, patientsCur - newCur), Math.max(0, patientsPrev - newPrev), "number", "up"),
      kpi("visits_per_patient", "Visits per patient", ratio(visitsCur, patientsCur), ratio(visitsPrev, patientsPrev), "decimal", "neutral"),
    ],
    trends: [
      {
        key: "visits",
        title: "Visits over time",
        kind: "line",
        format: "number",
        series: [
          { key: "visits", label: "Visits", ...fill(ctx, trend, (row) => row.visits) },
          { key: "patients", label: "Unique patients", ...fill(ctx, trend, (row) => row.patients) },
        ],
      },
      {
        key: "new_patients",
        title: "New patients over time",
        kind: "line",
        format: "number",
        series: [{ key: "new", label: "New patients", ...fill(ctx, newTrend, (row) => row.count) }],
      },
    ],
    breakdowns: [
      breakdown("nationality", "Visits by nationality", "bars", topN(dims.nationality, 10)),
      breakdown("gender", "Visits by biological gender", "donut", dims.gender),
      breakdown("age", "Visits by age group", "bars", sortLabels(dims.age, ["0–17", "18–34", "35–49", "50–64", "65+"])),
      breakdown("visit_type", "Visits by visit type", "bars", topN(dims.visit_type, 10)),
      breakdown("clinic", "Visits by clinic", "bars", dims.clinic),
      breakdown("hotel", "Visits by hotel", "donut", topN(dims.hotel, 8)),
    ],
    tables: [],
    heatmap: { title: "Arrivals by weekday and hour", values: heatmap },
  };
}

async function clinicalSection(pool: pg.Pool, ctx: Ctx): Promise<Payload> {
  const [summary, trend, dims, open, perClinic] = await Promise.all([
    rows<PeriodRow>(pool, ctx, [visitsCte, timingCte],
      `SELECT period, count(*)::int AS visits,
              ${median("wait_triage")} AS wait_triage, ${p90("wait_triage")} AS wait_triage_p90,
              ${median("wait_doctor")} AS wait_doctor, ${p90("wait_doctor")} AS wait_doctor_p90,
              ${median("consult")} AS consult, ${p90("consult")} AS consult_p90,
              ${median("total")} AS total, ${p90("total")} AS total_p90,
              count(*) FILTER (WHERE ${outcomeOf("status")} = 'completed')::int AS completed,
              count(*) FILTER (WHERE status = 'referred')::int AS referred,
              count(*) FILTER (WHERE status = 'patient_left')::int AS left_count
       FROM timing GROUP BY period`),
    rows<{ period: string; bucket: string; outcome: string; count: number; total: number | null }>(pool, ctx, [visitsCte, timingCte],
      `SELECT period, ${bucketOf("vt")} AS bucket, ${outcomeOf("status")} AS outcome, count(*)::int AS count, ${median("total")} AS total
       FROM timing GROUP BY 1, 2, 3`),
    rows<{ dim: string; label: string | null; value: number }>(pool, ctx, [visitsCte, timingCte, `cur AS (SELECT * FROM timing WHERE period = 'cur')`],
      `SELECT 'outcome' AS dim, ${outcomeOf("status")} AS label, count(*)::int AS value FROM cur GROUP BY 2
       UNION ALL
       SELECT 'hospital', COALESCE(hs.name, 'Hospital not recorded'), count(*)::int
         FROM cur v LEFT JOIN hospitals hs ON hs.id = v.referred_hospital_id
         WHERE v.status = 'referred' OR v.referred_hospital_id IS NOT NULL GROUP BY 2
       UNION ALL
       SELECT 'triage', initcap(COALESCE(triage_category, 'not triaged')), count(*)::int FROM cur GROUP BY 2`),
    rows<{ status: string; count: number }>(pool, ctx, [],
      `SELECT v.status, count(*)::int AS count FROM patient_visits v
       WHERE v.deleted_at IS NULL AND v.clinic_id = ANY(${CLINICS}) AND v.status IN ${openStatuses}
       GROUP BY v.status`),
    rows<Record<string, number | string | null>>(pool, ctx, [visitsCte, timingCte],
      `SELECT c.name AS clinic, count(*)::int AS visits,
              round(${median("wait_triage")}::numeric, 1)::float8 AS wait_triage,
              round(${median("wait_doctor")}::numeric, 1)::float8 AS wait_doctor,
              round(${median("consult")}::numeric, 1)::float8 AS consult,
              round(${median("total")}::numeric, 1)::float8 AS total,
              round(100.0 * count(*) FILTER (WHERE t.status = 'referred') / NULLIF(count(*), 0), 1)::float8 AS referral_rate,
              round(100.0 * count(*) FILTER (WHERE t.status = 'patient_left') / NULLIF(count(*), 0), 1)::float8 AS left_rate
       FROM timing t JOIN clinics c ON c.id = t.clinic_id
       WHERE t.period = 'cur' GROUP BY c.name ORDER BY visits DESC`),
  ]);
  const s = byPeriod(summary);
  const cur: Record<string, unknown> = s.cur ?? {};
  const prev: Record<string, unknown> = s.prev ?? {};
  const rate = (row: Record<string, unknown>, key: string) => ratio(100 * num(row[key]), num(row.visits));
  const outcomeLabels: Record<string, string> = { completed: "Completed", referred: "Referred", left: "Patient left", pending_payment: "Pending payment", in_progress: "In progress" };
  const outcomes = ["completed", "referred", "left", "pending_payment", "in_progress"];
  const d = groupDims(dims);
  return {
    kpis: [
      kpi("wait_triage", "Median wait to triage", n(cur.wait_triage), n(prev.wait_triage), "minutes", "down", `p90 ${fmtMinutes(cur.wait_triage_p90)}`),
      kpi("wait_doctor", "Median triage → doctor", n(cur.wait_doctor), n(prev.wait_doctor), "minutes", "down", `p90 ${fmtMinutes(cur.wait_doctor_p90)}`),
      kpi("consult", "Median consultation", n(cur.consult), n(prev.consult), "minutes", "neutral", `p90 ${fmtMinutes(cur.consult_p90)}`),
      kpi("total", "Median visit duration", n(cur.total), n(prev.total), "minutes", "down", `p90 ${fmtMinutes(cur.total_p90)}`),
      kpi("completion_rate", "Completion rate", rate(cur, "completed"), rate(prev, "completed"), "percent", "up"),
      kpi("referral_rate", "Referral rate", rate(cur, "referred"), rate(prev, "referred"), "percent", "neutral"),
      kpi("left_rate", "Left before completion", rate(cur, "left_count"), rate(prev, "left_count"), "percent", "down"),
    ],
    trends: [
      {
        key: "outcomes",
        title: "Visit outcomes over time",
        kind: "stacked",
        format: "number",
        series: outcomes.map((outcome) => ({
          key: outcome,
          label: outcomeLabels[outcome]!,
          values: fill(ctx, trend.filter((row) => row.outcome === outcome), (row) => row.count).values,
        })),
      },
      {
        key: "duration",
        title: "Median visit duration (minutes)",
        kind: "line",
        format: "minutes",
        series: [{ key: "total", label: "Median duration", ...fillMedian(ctx, trend) }],
      },
    ],
    breakdowns: [
      breakdown("outcome", "Outcomes", "donut", (d.outcome ?? []).map((item) => ({ ...item, label: outcomeLabels[item.label] ?? item.label }))),
      breakdown("hospital", "Referrals by hospital", "bars", topN(d.hospital, 10)),
      breakdown("triage", "Triage category", "donut", d.triage),
      breakdown("open", "Open right now by stage", "bars", open.map((row) => ({ label: statusLabel(row.status), value: row.count })).sort((a, b) => b.value - a.value)),
    ],
    tables: [
      {
        key: "clinics",
        title: "Care flow by clinic",
        columns: [
          { key: "clinic", label: "Clinic" },
          { key: "visits", label: "Visits", format: "number" },
          { key: "wait_triage", label: "Wait to triage", format: "minutes" },
          { key: "wait_doctor", label: "Triage → doctor", format: "minutes" },
          { key: "consult", label: "Consultation", format: "minutes" },
          { key: "total", label: "Visit duration", format: "minutes" },
          { key: "referral_rate", label: "Referred", format: "percent" },
          { key: "left_rate", label: "Left", format: "percent" },
        ],
        rows: perClinic,
      },
    ],
    notes: ["Durations are medians in minutes; gaps over 24 hours are ignored."],
  };
}

async function investigationsSection(pool: pg.Pool, ctx: Ctx): Promise<Payload> {
  const invCte = `inv AS (
    SELECT i.id, i.name, i.code, i.category, i.status, i.lab_id, i.ordered_at, v.clinic_id, ${periodOf("i.ordered_at")} AS period,
           CASE WHEN COALESCE(i.result_uploaded_at, i.completed_at) >= i.ordered_at
                THEN EXTRACT(EPOCH FROM COALESCE(i.result_uploaded_at, i.completed_at) - i.ordered_at) / 3600.0 END AS tat
    FROM patient_visit_investigations i JOIN patient_visits v ON v.id = i.visit_id
    WHERE v.deleted_at IS NULL AND v.clinic_id = ANY(${CLINICS}) AND ${inWindow("i.ordered_at")}
  )`;
  const done = `status IN ('result_uploaded', 'completed')`;
  const pending = `status IN ('ordered', 'collected', 'sent')`;
  const [summary, trend, dims, labs, tests] = await Promise.all([
    rows<PeriodRow>(pool, ctx, [invCte],
      `SELECT period, count(*)::int AS orders,
              count(*) FILTER (WHERE ${done})::int AS completed,
              count(*) FILTER (WHERE ${pending})::int AS pending,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE lab_id IS NOT NULL)::int AS external,
              ${median("tat")} AS tat, ${p90("tat")} AS tat_p90
       FROM inv GROUP BY period`),
    rows<{ period: string; bucket: string; orders: number; completed: number }>(pool, ctx, [invCte],
      `SELECT period, ${bucketOf("ordered_at")} AS bucket, count(*)::int AS orders, count(*) FILTER (WHERE ${done})::int AS completed
       FROM inv GROUP BY 1, 2`),
    rows<{ dim: string; label: string | null; value: number }>(pool, ctx, [invCte, `cur AS (SELECT * FROM inv WHERE period = 'cur')`],
      `SELECT 'test' AS dim, name AS label, count(*)::int AS value FROM cur GROUP BY 2
       UNION ALL SELECT 'category', category, count(*)::int FROM cur GROUP BY 2
       UNION ALL SELECT 'status', status, count(*)::int FROM cur GROUP BY 2
       UNION ALL SELECT 'lab', COALESCE(l.name, 'Not sent to a lab'), count(*)::int FROM cur i LEFT JOIN labs l ON l.id = i.lab_id GROUP BY 2`),
    rows<Record<string, number | string | null>>(pool, ctx, [invCte],
      `SELECT COALESCE(l.name, 'Not sent to a lab') AS lab, count(*)::int AS orders,
              count(*) FILTER (WHERE i.${done})::int AS completed,
              count(*) FILTER (WHERE i.${pending})::int AS pending,
              round(${median("i.tat")}::numeric, 1)::float8 AS tat,
              round(${p90("i.tat")}::numeric, 1)::float8 AS tat_p90
       FROM inv i LEFT JOIN labs l ON l.id = i.lab_id WHERE i.period = 'cur' GROUP BY 1 ORDER BY orders DESC`),
    rows<Record<string, number | string | null>>(pool, ctx, [invCte],
      `SELECT name AS test, max(code) AS code, max(category) AS category, count(*)::int AS orders,
              count(*) FILTER (WHERE ${done})::int AS completed,
              round(${median("tat")}::numeric, 1)::float8 AS tat
       FROM inv WHERE period = 'cur' GROUP BY name ORDER BY orders DESC LIMIT 25`),
  ]);
  const s = byPeriod(summary);
  const cur: Record<string, unknown> = s.cur ?? {};
  const prev: Record<string, unknown> = s.prev ?? {};
  const d = groupDims(dims);
  const statusLabels: Record<string, string> = { ordered: "Ordered", collected: "Collected", sent: "Sent to lab", result_uploaded: "Result uploaded", completed: "Completed", cancelled: "Cancelled" };
  return {
    kpis: [
      kpi("orders", "Investigations ordered", n(cur.orders) ?? 0, n(prev.orders) ?? 0, "number", "neutral"),
      kpi("completed", "Results ready", n(cur.completed) ?? 0, n(prev.completed) ?? 0, "number", "up"),
      kpi("pending", "Still pending", n(cur.pending) ?? 0, n(prev.pending) ?? 0, "number", "down"),
      kpi("external", "Sent to external labs", n(cur.external) ?? 0, n(prev.external) ?? 0, "number", "neutral"),
      kpi("tat", "Median turnaround", n(cur.tat), n(prev.tat), "hours", "down", `p90 ${fmtHours(cur.tat_p90)}`),
    ],
    trends: [
      {
        key: "orders",
        title: "Investigations over time",
        kind: "line",
        format: "number",
        series: [
          { key: "orders", label: "Ordered", ...fill(ctx, trend, (row) => row.orders) },
          { key: "completed", label: "Results ready", ...fill(ctx, trend, (row) => row.completed) },
        ],
      },
    ],
    breakdowns: [
      breakdown("test", "Most ordered tests", "bars", topN(d.test, 10)),
      breakdown("category", "By category", "donut", d.category),
      breakdown("status", "By status", "donut", (d.status ?? []).map((item) => ({ ...item, label: statusLabels[item.label] ?? item.label }))),
      breakdown("lab", "By lab", "bars", d.lab),
    ],
    tables: [
      {
        key: "labs",
        title: "Turnaround by lab",
        columns: [
          { key: "lab", label: "Lab" },
          { key: "orders", label: "Orders", format: "number" },
          { key: "completed", label: "Results ready", format: "number" },
          { key: "pending", label: "Pending", format: "number" },
          { key: "tat", label: "Median turnaround", format: "hours" },
          { key: "tat_p90", label: "p90 turnaround", format: "hours" },
        ],
        rows: labs,
      },
      {
        key: "tests",
        title: "Tests",
        columns: [
          { key: "test", label: "Test" },
          { key: "code", label: "Code" },
          { key: "category", label: "Category" },
          { key: "orders", label: "Orders", format: "number" },
          { key: "completed", label: "Results ready", format: "number" },
          { key: "tat", label: "Median turnaround", format: "hours" },
        ],
        rows: tests,
      },
    ],
    notes: ["Turnaround runs from the order to the result upload."],
  };
}

async function financeSection(pool: pg.Pool, ctx: Ctx, paymentCtx: Ctx | null): Promise<Payload> {
  const invCte = `inv AS (
    SELECT i.id, i.clinic_id, i.currency, i.status, i.created_at, i.issued_at, i.settled_at, i.written_off, r.rate,
           COALESCE((SELECT sum(round(l.quantity * l.unit_price, 2)) FROM invoice_lines l WHERE l.invoice_id = i.id AND NOT l.excluded), 0) AS total,
           COALESCE((SELECT sum(pm.invoice_amount) FROM invoice_payments pm WHERE pm.invoice_id = i.id AND pm.status = 'recorded'), 0) AS paid
    FROM invoices i JOIN rates r ON r.currency = i.currency
    WHERE i.clinic_id = ANY(${CLINICS})
  )`;
  const payCte = `pay AS (
    SELECT pm.id, pm.amount, pm.currency, pm.method, pm.eur_amount, pm.received_at, i.clinic_id, ${periodOf("pm.received_at")} AS period
    FROM invoice_payments pm JOIN invoices i ON i.id = pm.invoice_id
    WHERE pm.status = 'recorded' AND i.clinic_id = ANY(${CLINICS}) AND ${inWindow("pm.received_at")}
  )`;
  const statusExpr = `CASE WHEN status = 'draft' THEN 'Draft' WHEN status = 'void' THEN 'Void' WHEN status = 'settled' THEN 'Settled'
    WHEN paid >= total AND total > 0 THEN 'Paid' WHEN paid > 0 THEN 'Partially paid' ELSE 'Unpaid' END`;
  const outstandingExpr = `GREATEST(total - paid - written_off, 0)`;

  const [invoiced, invoicedTrend, writtenOff, outstanding, statusMix, aging, perClinicInvoiced] = await Promise.all([
    rows<{ period: string; count: number; eur: number }>(pool, ctx, [ratesCte, invCte],
      `SELECT ${periodOf("issued_at")} AS period, count(*)::int AS count, COALESCE(sum(total / rate), 0)::float8 AS eur
       FROM inv WHERE status <> 'void' AND issued_at IS NOT NULL AND ${inWindow("issued_at")} GROUP BY 1`),
    rows<{ period: string; bucket: string; eur: number }>(pool, ctx, [ratesCte, invCte],
      `SELECT ${periodOf("issued_at")} AS period, ${bucketOf("issued_at")} AS bucket, COALESCE(sum(total / rate), 0)::float8 AS eur
       FROM inv WHERE status <> 'void' AND issued_at IS NOT NULL AND ${inWindow("issued_at")} GROUP BY 1, 2`),
    rows<{ period: string; eur: number }>(pool, ctx, [ratesCte, invCte],
      `SELECT ${periodOf("settled_at")} AS period, COALESCE(sum(written_off / rate), 0)::float8 AS eur
       FROM inv WHERE status = 'settled' AND settled_at IS NOT NULL AND ${inWindow("settled_at")} GROUP BY 1`),
    rows<{ count: number; eur: number }>(pool, ctx, [ratesCte, invCte],
      `SELECT count(*)::int AS count, COALESCE(sum(${outstandingExpr} / rate), 0)::float8 AS eur
       FROM inv WHERE status = 'issued' AND ${outstandingExpr} > 0`),
    rows<{ label: string; value: number }>(pool, ctx, [ratesCte, invCte],
      `SELECT ${statusExpr} AS label, count(*)::int AS value FROM inv
       WHERE created_at >= ${CUR_FROM} AND created_at < ${CUR_TO} GROUP BY 1 ORDER BY 2 DESC`),
    rows<Record<string, number | string | null>>(pool, ctx, [ratesCte, invCte],
      `SELECT a.bucket AS age, currency, count(*)::int AS invoices,
              round(sum(${outstandingExpr}), 2)::float8 AS outstanding,
              round(sum(${outstandingExpr} / rate), 2)::float8 AS eur
       FROM inv CROSS JOIN LATERAL (SELECT CASE
           WHEN now() - COALESCE(issued_at, created_at) <= interval '7 days' THEN '0–7 days'
           WHEN now() - COALESCE(issued_at, created_at) <= interval '30 days' THEN '8–30 days'
           WHEN now() - COALESCE(issued_at, created_at) <= interval '60 days' THEN '31–60 days'
           ELSE 'Over 60 days' END AS bucket) a
       WHERE status = 'issued' AND ${outstandingExpr} > 0
       GROUP BY a.bucket, currency
       ORDER BY CASE a.bucket WHEN '0–7 days' THEN 0 WHEN '8–30 days' THEN 1 WHEN '31–60 days' THEN 2 ELSE 3 END, currency`),
    rows<{ clinic: string; invoiced: number; outstanding: number }>(pool, ctx, [ratesCte, invCte],
      `SELECT c.name AS clinic,
              round(COALESCE(sum(i.total / i.rate) FILTER (WHERE i.status <> 'void' AND i.issued_at >= ${CUR_FROM} AND i.issued_at < ${CUR_TO}), 0), 2)::float8 AS invoiced,
              round(COALESCE(sum(GREATEST(i.total - i.paid - i.written_off, 0) / i.rate) FILTER (WHERE i.status = 'issued'), 0), 2)::float8 AS outstanding
       FROM inv i JOIN clinics c ON c.id = i.clinic_id GROUP BY c.name ORDER BY invoiced DESC`),
  ]);

  const payments = paymentCtx && paymentCtx.clinicIds.length
    ? await Promise.all([
      rows<{ period: string; count: number; eur: number }>(pool, paymentCtx, [payCte],
        `SELECT period, count(*)::int AS count, COALESCE(sum(eur_amount), 0)::float8 AS eur FROM pay GROUP BY period`),
      rows<{ period: string; bucket: string; eur: number }>(pool, paymentCtx, [payCte],
        `SELECT period, ${bucketOf("received_at")} AS bucket, COALESCE(sum(eur_amount), 0)::float8 AS eur FROM pay GROUP BY 1, 2`),
      rows<{ dim: string; label: string; value: number }>(pool, paymentCtx, [payCte, `cur AS (SELECT * FROM pay WHERE period = 'cur')`],
        `SELECT 'method' AS dim, method AS label, round(sum(eur_amount), 2)::float8 AS value FROM cur GROUP BY 2
         UNION ALL SELECT 'currency', currency, round(sum(eur_amount), 2)::float8 FROM cur GROUP BY 2
         UNION ALL SELECT 'clinic', c.name, round(sum(eur_amount), 2)::float8 FROM cur p JOIN clinics c ON c.id = p.clinic_id GROUP BY 2`),
      rows<{ currency: string; payments: number; amount: number; eur: number }>(pool, paymentCtx, [payCte],
        `SELECT currency, count(*)::int AS payments, round(sum(amount), 2)::float8 AS amount, round(sum(eur_amount), 2)::float8 AS eur
         FROM pay WHERE period = 'cur' GROUP BY currency ORDER BY eur DESC`),
    ])
    : null;

  const inv = byPeriod(invoiced);
  const wo = byPeriod(writtenOff);
  const methodLabels: Record<string, string> = { cash: "Cash", credit_card: "Credit card", debit_card: "Debit card", bank_transfer: "Bank transfer", online: "Online", other: "Other" };
  const kpis: Kpi[] = [
    kpi("invoiced", "Invoiced", round2(inv.cur?.eur ?? 0), round2(inv.prev?.eur ?? 0), "eur", "up", `${inv.cur?.count ?? 0} invoices issued`),
    kpi("avg_invoice", "Average invoice", round2(ratio(inv.cur?.eur ?? 0, inv.cur?.count ?? 0) ?? 0), round2(ratio(inv.prev?.eur ?? 0, inv.prev?.count ?? 0) ?? 0), "eur", "up"),
  ];
  const trends: Trend[] = [];
  const breakdowns: Breakdown[] = [];
  const tables: Table[] = [];
  const collectedTrend: Series[] = [];
  if (payments) {
    const [collected, collectedRows, payDims, byCurrency] = payments;
    const c = byPeriod(collected);
    kpis.push(kpi("collected", "Collected", round2(c.cur?.eur ?? 0), round2(c.prev?.eur ?? 0), "eur", "up", `${c.cur?.count ?? 0} payments`));
    collectedTrend.push({ key: "collected", label: "Collected", ...fill(ctx, collectedRows, (row) => row.eur) });
    const d = groupDims(payDims);
    breakdowns.push(
      breakdown("method", "Collected by payment method", "donut", (d.method ?? []).map((item) => ({ ...item, label: methodLabels[item.label] ?? item.label })), "eur"),
      breakdown("currency", "Collected by payment currency", "donut", d.currency, "eur"),
      breakdown("clinic", "Collected by clinic", "bars", d.clinic, "eur"),
    );
    tables.push({
      key: "currencies",
      title: "Payments by currency",
      columns: [
        { key: "currency", label: "Currency" },
        { key: "payments", label: "Payments", format: "number" },
        { key: "amount", label: "Amount (paid currency)", format: "decimal" },
        { key: "eur", label: "EUR equivalent", format: "eur" },
      ],
      rows: byCurrency,
    });
  }
  kpis.push(
    kpi("outstanding", "Outstanding now", round2(outstanding[0]?.eur ?? 0), null, "eur", "down", `${outstanding[0]?.count ?? 0} open invoices`),
    kpi("written_off", "Written off", round2(wo.cur?.eur ?? 0), round2(wo.prev?.eur ?? 0), "eur", "down"),
  );
  trends.push({
    key: "revenue",
    title: "Invoiced and collected (EUR)",
    kind: "line",
    format: "eur",
    series: [{ key: "invoiced", label: "Invoiced", ...fill(ctx, invoicedTrend, (row) => row.eur) }, ...collectedTrend],
  });
  breakdowns.unshift(breakdown("status", "Invoices created by status", "donut", statusMix));
  tables.unshift(
    {
      key: "aging",
      title: "Open invoice aging",
      columns: [
        { key: "age", label: "Age" },
        { key: "currency", label: "Currency" },
        { key: "invoices", label: "Invoices", format: "number" },
        { key: "outstanding", label: "Outstanding (invoice currency)", format: "decimal" },
        { key: "eur", label: "EUR equivalent", format: "eur" },
      ],
      rows: aging,
    },
    {
      key: "clinics",
      title: "Finance by clinic",
      columns: [
        { key: "clinic", label: "Clinic" },
        { key: "invoiced", label: "Invoiced", format: "eur" },
        { key: "outstanding", label: "Outstanding now", format: "eur" },
      ],
      rows: perClinicInvoiced,
    },
  );
  return {
    kpis,
    trends,
    breakdowns,
    tables,
    notes: [
      "Collected amounts use the EUR value frozen on each payment.",
      "Invoiced, outstanding and written-off amounts in other currencies are converted at today's exchange rates.",
    ],
  };
}

async function appointmentsSection(pool: pg.Pool, ctx: Ctx): Promise<Payload> {
  const apptCte = `appt AS (
    SELECT v.id, v.status, v.scheduled_at, v.created_at, v.assigned_doctor_id, v.professional_service_id, v.appointment_type, v.clinic_id,
           ${periodOf("v.scheduled_at")} AS period,
           CASE WHEN v.status = 'no_show' THEN 'no_show' WHEN v.status = 'cancelled' THEN 'cancelled'
                WHEN v.status = 'rescheduled' THEN 'rescheduled' WHEN v.status = 'scheduled' THEN 'scheduled'
                ELSE 'checked_in' END AS outcome
    FROM patient_visits v
    WHERE v.deleted_at IS NULL AND v.appointment_number IS NOT NULL AND v.scheduled_at IS NOT NULL
      AND v.clinic_id = ANY(${CLINICS}) AND ${inWindow("v.scheduled_at")}
  )`;
  const lead = `EXTRACT(EPOCH FROM scheduled_at - created_at) / 86400.0`;
  const [summary, trend, dims, doctors] = await Promise.all([
    rows<PeriodRow>(pool, ctx, [apptCte],
      `SELECT period, count(*)::int AS booked,
              count(*) FILTER (WHERE outcome = 'checked_in')::int AS checked_in,
              count(*) FILTER (WHERE outcome = 'no_show')::int AS no_show,
              count(*) FILTER (WHERE outcome = 'cancelled')::int AS cancelled,
              count(*) FILTER (WHERE outcome = 'rescheduled')::int AS rescheduled,
              count(*) FILTER (WHERE outcome = 'scheduled')::int AS scheduled,
              ${median(`GREATEST(${lead}, 0)`)} AS lead_days
       FROM appt GROUP BY period`),
    rows<{ period: string; bucket: string; outcome: string; count: number }>(pool, ctx, [apptCte],
      `SELECT period, ${bucketOf("scheduled_at")} AS bucket, outcome, count(*)::int AS count FROM appt GROUP BY 1, 2, 3`),
    rows<{ dim: string; label: string | null; value: number }>(pool, ctx, [apptCte, `cur AS (SELECT * FROM appt WHERE period = 'cur')`],
      `SELECT 'slot' AS dim, CASE WHEN EXTRACT(HOUR FROM ${local("scheduled_at")}) < 12 THEN 'AM' ELSE 'PM' END AS label, count(*)::int AS value FROM cur GROUP BY 2
       UNION ALL SELECT 'service', COALESCE(ps.name, initcap(replace(a.appointment_type, '_', ' ')), 'Not set'), count(*)::int
         FROM cur a LEFT JOIN medical_services ps ON ps.id = a.professional_service_id GROUP BY 2
       UNION ALL SELECT 'weekday', to_char(${local("scheduled_at")}, 'ID Dy'), count(*)::int FROM cur GROUP BY 2
       UNION ALL SELECT 'outcome', outcome, count(*)::int FROM cur GROUP BY 2`),
    rows<Record<string, number | string | null>>(pool, ctx, [apptCte],
      `SELECT COALESCE(u.name, 'Any doctor') AS doctor, count(*)::int AS booked,
              count(*) FILTER (WHERE a.outcome = 'checked_in')::int AS checked_in,
              count(*) FILTER (WHERE a.outcome = 'no_show')::int AS no_show,
              count(*) FILTER (WHERE a.outcome = 'cancelled')::int AS cancelled,
              round(100.0 * count(*) FILTER (WHERE a.outcome = 'no_show')
                / NULLIF(count(*) FILTER (WHERE a.outcome IN ('checked_in', 'no_show')), 0), 1)::float8 AS no_show_rate
       FROM appt a LEFT JOIN users u ON u.id = a.assigned_doctor_id
       WHERE a.period = 'cur' GROUP BY 1 ORDER BY booked DESC`),
  ]);
  const s = byPeriod(summary);
  const cur: Record<string, unknown> = s.cur ?? {};
  const prev: Record<string, unknown> = s.prev ?? {};
  const noShowRate = (row: Record<string, unknown>) => ratio(100 * num(row.no_show), num(row.checked_in) + num(row.no_show));
  const outcomeLabels: Record<string, string> = { checked_in: "Checked in", no_show: "No-show", cancelled: "Cancelled", rescheduled: "Rescheduled", scheduled: "Still scheduled" };
  const outcomes = ["checked_in", "no_show", "cancelled", "rescheduled", "scheduled"];
  const d = groupDims(dims);
  return {
    kpis: [
      kpi("booked", "Appointments", n(cur.booked) ?? 0, n(prev.booked) ?? 0, "number", "up", "By appointment date"),
      kpi("checked_in", "Checked in", n(cur.checked_in) ?? 0, n(prev.checked_in) ?? 0, "number", "up"),
      kpi("no_show", "No-shows", n(cur.no_show) ?? 0, n(prev.no_show) ?? 0, "number", "down"),
      kpi("no_show_rate", "No-show rate", noShowRate(cur), noShowRate(prev), "percent", "down"),
      kpi("cancelled", "Cancelled", n(cur.cancelled) ?? 0, n(prev.cancelled) ?? 0, "number", "down"),
      kpi("lead_days", "Median booking lead time", n(cur.lead_days), n(prev.lead_days), "days", "neutral"),
    ],
    trends: [
      {
        key: "appointments",
        title: "Appointments by outcome",
        kind: "stacked",
        format: "number",
        series: outcomes.map((outcome) => ({
          key: outcome,
          label: outcomeLabels[outcome]!,
          values: fill(ctx, trend.filter((row) => row.outcome === outcome), (row) => row.count).values,
        })),
      },
    ],
    breakdowns: [
      breakdown("outcome", "Outcomes", "donut", (d.outcome ?? []).map((item) => ({ ...item, label: outcomeLabels[item.label] ?? item.label }))),
      breakdown("slot", "AM / PM slots", "donut", sortLabels(d.slot, ["AM", "PM"])),
      breakdown("service", "By appointment type", "bars", topN(d.service, 10)),
      breakdown("weekday", "By weekday", "bars", (d.weekday ?? []).sort((a, b) => a.label.localeCompare(b.label)).map((item) => ({ ...item, label: item.label.slice(2) }))),
    ],
    tables: [
      {
        key: "doctors",
        title: "Appointments by doctor",
        columns: [
          { key: "doctor", label: "Doctor" },
          { key: "booked", label: "Booked", format: "number" },
          { key: "checked_in", label: "Checked in", format: "number" },
          { key: "no_show", label: "No-shows", format: "number" },
          { key: "cancelled", label: "Cancelled", format: "number" },
          { key: "no_show_rate", label: "No-show rate", format: "percent" },
        ],
        rows: doctors,
      },
    ],
    notes: ["No-show rate = no-shows ÷ (checked in + no-shows)."],
  };
}

async function staffSection(pool: pg.Pool, ctx: Ctx): Promise<Payload> {
  const [doctors, doctorTotals, nurses, nurseTotals, registrars] = await Promise.all([
    rows<Record<string, number | string | null>>(pool, ctx, [visitsCte, timingCte],
      `SELECT u.name AS doctor, count(*)::int AS visits,
              count(*) FILTER (WHERE ${outcomeOf("t.status")} = 'completed')::int AS completed,
              count(*) FILTER (WHERE t.status = 'referred')::int AS referred,
              round(${median("t.consult")}::numeric, 1)::float8 AS consult,
              round(${median("t.total")}::numeric, 1)::float8 AS total
       FROM timing t JOIN users u ON u.id = t.assigned_doctor_id
       WHERE t.period = 'cur' GROUP BY u.name ORDER BY visits DESC`),
    rows<{ period: string; doctors: number; visits: number; consult: number | null }>(pool, ctx, [visitsCte, timingCte],
      `SELECT period, count(DISTINCT assigned_doctor_id)::int AS doctors,
              count(*) FILTER (WHERE assigned_doctor_id IS NOT NULL)::int AS visits, ${median("consult")} AS consult
       FROM timing GROUP BY period`),
    rows<Record<string, number | string | null>>(pool, ctx, [],
      `SELECT u.name AS nurse, count(*)::int AS triages,
              round(${median(minutesBetween("t.completed_at", "t.started_at"))}::numeric, 1)::float8 AS triage_minutes,
              count(*) FILTER (WHERE t.triage_category = 'emergency')::int AS emergency,
              count(*) FILTER (WHERE t.triage_category = 'urgent')::int AS urgent
       FROM patient_visit_triages t
       JOIN patient_visits v ON v.id = t.visit_id
       JOIN users u ON u.id = t.completed_by
       WHERE v.deleted_at IS NULL AND v.clinic_id = ANY(${CLINICS}) AND t.completed_at >= ${CUR_FROM} AND t.completed_at < ${CUR_TO}
       GROUP BY u.name ORDER BY triages DESC`),
    rows<{ period: string; nurses: number; triages: number }>(pool, ctx, [],
      `SELECT ${periodOf("t.completed_at")} AS period, count(DISTINCT t.completed_by)::int AS nurses, count(*)::int AS triages
       FROM patient_visit_triages t JOIN patient_visits v ON v.id = t.visit_id
       WHERE v.deleted_at IS NULL AND v.clinic_id = ANY(${CLINICS}) AND t.completed_by IS NOT NULL AND ${inWindow("t.completed_at")}
       GROUP BY 1`),
    rows<Record<string, number | string | null>>(pool, ctx, [],
      `SELECT u.name AS registrar,
              count(*) FILTER (WHERE h.from_status IS NULL AND h.to_status <> 'scheduled')::int AS registrations,
              count(*) FILTER (WHERE h.from_status IS NULL AND h.to_status = 'scheduled')::int AS bookings,
              count(*) FILTER (WHERE h.to_status = 'checked_in')::int AS check_ins
       FROM patient_visit_status_history h
       JOIN patient_visits v ON v.id = h.visit_id
       JOIN users u ON u.id = h.changed_by
       WHERE v.deleted_at IS NULL AND v.clinic_id = ANY(${CLINICS})
         AND h.created_at >= ${CUR_FROM} AND h.created_at < ${CUR_TO}
         AND (h.from_status IS NULL OR h.to_status = 'checked_in')
       GROUP BY u.name ORDER BY registrations DESC`),
  ]);
  const dt = byPeriod(doctorTotals);
  const nt = byPeriod(nurseTotals);
  const asItems = (list: Record<string, number | string | null>[], labelKey: string, valueKey: string) =>
    list.map((row) => ({ label: String(row[labelKey] ?? "—"), value: num(row[valueKey]) })).filter((item) => item.value > 0).slice(0, 10);
  return {
    kpis: [
      kpi("doctors", "Active doctors", dt.cur?.doctors ?? 0, dt.prev?.doctors ?? 0, "number", "neutral"),
      kpi("visits_per_doctor", "Visits per doctor", ratio(dt.cur?.visits ?? 0, dt.cur?.doctors ?? 0), ratio(dt.prev?.visits ?? 0, dt.prev?.doctors ?? 0), "decimal", "neutral"),
      kpi("consult", "Median consultation", n(dt.cur?.consult), n(dt.prev?.consult), "minutes", "neutral"),
      kpi("nurses", "Active nurses", nt.cur?.nurses ?? 0, nt.prev?.nurses ?? 0, "number", "neutral"),
      kpi("triages", "Triages completed", nt.cur?.triages ?? 0, nt.prev?.triages ?? 0, "number", "up"),
    ],
    trends: [],
    breakdowns: [
      breakdown("doctors", "Visits per doctor", "bars", asItems(doctors, "doctor", "visits")),
      breakdown("nurses", "Triages per nurse", "bars", asItems(nurses, "nurse", "triages")),
      breakdown("registrars", "Registrations per registrar", "bars", asItems(registrars, "registrar", "registrations")),
    ],
    tables: [
      {
        key: "doctors",
        title: "Doctors",
        columns: [
          { key: "doctor", label: "Doctor" },
          { key: "visits", label: "Visits", format: "number" },
          { key: "completed", label: "Completed", format: "number" },
          { key: "referred", label: "Referred", format: "number" },
          { key: "consult", label: "Median consultation", format: "minutes" },
          { key: "total", label: "Median visit duration", format: "minutes" },
        ],
        rows: doctors,
      },
      {
        key: "nurses",
        title: "Nurses",
        columns: [
          { key: "nurse", label: "Nurse" },
          { key: "triages", label: "Triages", format: "number" },
          { key: "triage_minutes", label: "Median triage time", format: "minutes" },
          { key: "emergency", label: "Emergency", format: "number" },
          { key: "urgent", label: "Urgent", format: "number" },
        ],
        rows: nurses,
      },
      {
        key: "registrars",
        title: "Registrars",
        columns: [
          { key: "registrar", label: "Registrar" },
          { key: "registrations", label: "Walk-in registrations", format: "number" },
          { key: "bookings", label: "Appointments booked", format: "number" },
          { key: "check_ins", label: "Check-ins", format: "number" },
        ],
        rows: registrars,
      },
    ],
  };
}

async function overviewSection(pool: pg.Pool, access: Access, ctx: Ctx, query: Query): Promise<Payload> {
  const showFinance = canList(access, "invoice");
  const [patients, clinical, investigations, appointments, finance] = await Promise.all([
    patientsSection(pool, ctx),
    clinicalSection(pool, ctx),
    investigationsSection(pool, ctx),
    appointmentsSection(pool, ctx),
    showFinance
      ? (async () => {
        const financeCtx = await buildContext(pool, access, ["statistics", "invoice"], query);
        const paymentCtx = canList(access, "payment") ? await buildContext(pool, access, ["statistics", "invoice", "payment"], query) : null;
        return financeSection(pool, financeCtx, paymentCtx);
      })()
      : Promise.resolve(null),
  ]);
  const pick = (payload: Payload | null, keys: string[]) => (payload ? keys.map((key) => payload.kpis.find((item) => item.key === key)).filter((item): item is Kpi => Boolean(item)) : []);
  return {
    kpis: [
      ...pick(patients, ["visits", "patients", "new_patients"]),
      ...pick(clinical, ["total", "referral_rate"]),
      ...pick(investigations, ["orders", "tat"]),
      ...pick(appointments, ["booked", "no_show_rate"]),
      ...pick(finance, ["invoiced", "collected", "outstanding"]),
    ],
    trends: [
      patients.trends[0]!,
      ...(finance ? finance.trends : []),
    ],
    breakdowns: [
      patients.breakdowns.find((item) => item.key === "clinic")!,
      clinical.breakdowns.find((item) => item.key === "outcome")!,
      patients.breakdowns.find((item) => item.key === "nationality")!,
      investigations.breakdowns.find((item) => item.key === "test")!,
    ],
    tables: [],
    heatmap: patients.heatmap,
  };
}

/* ───────────────────────── helpers ───────────────────────── */

function kpi(key: string, label: string, value: number | null, previous: number | null, format: Format, better: Better, hint?: string): Kpi {
  return { key, label, value: value == null ? null : round2(value), previous: previous == null ? null : round2(previous), format, better, ...(hint ? { hint } : {}) };
}

function breakdown(key: string, title: string, kind: "bars" | "donut", items: { label: string; value: number }[] | undefined, format: Format = "number"): Breakdown {
  return { key, title, kind, format, items: items ?? [] };
}

function byPeriod<T extends { period: string }>(list: T[]) {
  return { cur: list.find((row) => row.period === "cur"), prev: list.find((row) => row.period === "prev") };
}

function groupDims(list: { dim: string; label: string | null; value: number }[]) {
  const out: Record<string, { label: string; value: number }[]> = {};
  for (const row of list) {
    (out[row.dim] ??= []).push({ label: row.label ?? "Not recorded", value: num(row.value) });
  }
  for (const key of Object.keys(out)) out[key]!.sort((a, b) => b.value - a.value);
  return out;
}

function topN(items: { label: string; value: number }[] | undefined, count: number) {
  if (!items) return [];
  if (items.length <= count) return items;
  const head = items.slice(0, count);
  const rest = items.slice(count).reduce((sum, item) => sum + item.value, 0);
  return rest > 0 ? [...head, { label: "Other", value: round2(rest) }] : head;
}

function sortLabels(items: { label: string; value: number }[] | undefined, order: string[]) {
  return [...(items ?? [])].sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
}

function fill<T extends { period: string; bucket: string }>(ctx: Ctx, list: T[], value: (row: T) => number) {
  const index = (buckets: string[], period: string) => {
    const map = new Map<string, number>();
    for (const row of list) if (row.period === period) map.set(row.bucket, (map.get(row.bucket) ?? 0) + num(value(row)));
    return buckets.map((bucket) => round2(map.get(bucket) ?? 0));
  };
  return { values: index(ctx.buckets, "cur"), previous: alignPrevious(ctx, index(ctx.prevBuckets, "prev")) };
}

function fillMedian(ctx: Ctx, list: { period: string; bucket: string; count: number; total: number | null }[]) {
  const index = (buckets: string[], period: string) => buckets.map((bucket) => {
    const parts = list.filter((row) => row.period === period && row.bucket === bucket && row.total != null);
    const weight = parts.reduce((sum, row) => sum + row.count, 0);
    return weight ? round2(parts.reduce((sum, row) => sum + num(row.total) * row.count, 0) / weight) : 0;
  });
  return { values: index(ctx.buckets, "cur"), previous: alignPrevious(ctx, index(ctx.prevBuckets, "prev")) };
}

function alignPrevious(ctx: Ctx, previous: number[]) {
  const length = ctx.buckets.length;
  if (previous.length >= length) return previous.slice(previous.length - length);
  return [...Array.from({ length: length - previous.length }, () => 0), ...previous];
}

function num(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function n(value: unknown) {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function ratio(a: number, b: number) {
  return b ? a / b : null;
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

function fmtMinutes(value: unknown) {
  const minutes = n(value);
  return minutes == null ? "—" : `${Math.round(minutes)} min`;
}

function fmtHours(value: unknown) {
  const hours = n(value);
  return hours == null ? "—" : `${hours.toFixed(1)} h`;
}

function statusLabel(status: string) {
  return status.split("_").map((part, index) => (index === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part)).join(" ");
}

function parseDate(value: string) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
}

function toKey(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(value: string, days: number) {
  const date = parseDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return toKey(date);
}

function daysBetween(from: string, to: string) {
  return Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86_400_000);
}

function truncate(date: Date, granularity: Granularity) {
  if (granularity === "month") return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  if (granularity === "week") {
    const copy = new Date(date);
    copy.setUTCDate(copy.getUTCDate() - ((copy.getUTCDay() + 6) % 7));
    return copy;
  }
  return new Date(date);
}

function bucketsBetween(from: string, to: string, granularity: Granularity) {
  const end = parseDate(to);
  const out: string[] = [];
  let cursor = truncate(parseDate(from), granularity);
  while (cursor <= end && out.length < 800) {
    out.push(toKey(cursor));
    cursor = granularity === "month"
      ? new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))
      : new Date(cursor.getTime() + (granularity === "week" ? 7 : 1) * 86_400_000);
  }
  return out;
}

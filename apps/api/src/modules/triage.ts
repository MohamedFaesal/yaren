import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, parse } from "../http.js";
import {
  assertCan,
  assertClinicScoped,
  can,
  canList,
  loadAccess,
  viewWhere,
  workspaceClinicOptionsWhere,
} from "../permissions.js";
import { changed, noteActivity } from "./activity.js";
import { investigationPhaseSql } from "../investigation-helpers.js";

const visitStatuses = ["checked_in", "waiting_for_triage", "triage_in_progress", "waiting_for_investigation", "to_doctor"] as const;
/** Statuses where the triage form is still open for the nurse. */
const triageOpenStatuses = ["checked_in", "waiting_for_triage", "triage_in_progress"];
const statusLabel = (status: string) => {
  if (status === "triage_in_progress") return "Triage in Progress";
  if (status === "checked_in") return "Checked In";
  return "Waiting for triage";
};
const triageCategories = ["emergency", "urgent", "normal"] as const;
const historyKeys = [
  "hypertension",
  "copd",
  "diabetes_mellitus",
  "immunosuppression",
  "asthma",
  "hypothyroidism",
  "cardiac_disease",
] as const;

const allergySchema = z.object({
  name: z.string().trim().min(1),
  reaction: z.string().trim().optional().transform((value) => (value ? value : undefined)),
});

const medicationSchema = z.object({
  name: z.string().trim().min(1),
});

const optionalText = z.union([z.string().trim(), z.null()]).optional().transform((value) => (value ? value : null));

const triageDraftSchema = z.object({
  chief_complaint: optionalText,
  temperature_c: z.union([z.number(), z.null()]).optional(),
  pulse: z.union([z.number().int(), z.null()]).optional(),
  respiratory_rate: z.union([z.number().int(), z.null()]).optional(),
  spo2: z.union([z.number().int(), z.null()]).optional(),
  blood_pressure: z.union([z.string().trim().max(7), z.null()]).optional()
    .refine((value) => !value || /^\d{2,3}\/\d{2,3}$/.test(value), "Enter blood pressure as systolic/diastolic, for example 120/80")
    .transform((value) => value || null),
  allergies: z.array(allergySchema).optional(),
  medications: z.array(medicationSchema).optional(),
  relevant_history: z.array(z.enum(historyKeys)).optional(),
  relevant_history_items: z.array(medicationSchema).optional(),
  relevant_history_other: optionalText,
  initial_assessment: optionalText,
  initial_procedure: optionalText,
  triage_category: z.union([z.enum(triageCategories), z.null()]).optional(),
  assigned_doctor_id: z.union([z.string().uuid(), z.null()]).optional(),
});

const triageCompleteSchema = z.object({
  chief_complaint: z.string().trim().min(1, "Enter the chief complaint"),
  temperature_c: z.number({ error: "Enter temperature" }),
  pulse: z.number().int({ error: "Enter pulse" }),
  respiratory_rate: z.number().int({ error: "Enter respiratory rate" }),
  spo2: z.number().int({ error: "Enter SpO2" }),
  blood_pressure: z.string().trim().regex(/^\d{2,3}\/\d{2,3}$/, "Enter blood pressure as systolic/diastolic, for example 120/80"),
  allergies: z.array(allergySchema).optional(),
  medications: z.array(medicationSchema).optional(),
  relevant_history: z.array(z.enum(historyKeys)).optional(),
  relevant_history_items: z.array(medicationSchema).optional(),
  relevant_history_other: optionalText,
  initial_assessment: optionalText,
  initial_procedure: optionalText,
  triage_category: z.enum(triageCategories, { error: "Choose a triage category" }),
  assigned_doctor_id: z.string().uuid({ error: "Assign a doctor" }),
});

const triageRecordSchema = triageCompleteSchema.omit({ assigned_doctor_id: true });

const visitQueueColumns = `v.id, v.visit_number, v.patient_id, v.status, v.visit_type, v.status_changed_at, v.assigned_doctor_id, v.assigned_nurse_id,
  v.hotel_room_no, v.clinic_id, c.name AS clinic_name, h.name AS hotel_name,
  p.name AS patient_name, p.mrn AS patient_mrn, p.added_by AS patient_added_by,
  v.created_at, v.updated_at, ${investigationPhaseSql("v")} AS investigation_phase,
  t.id AS triage_id, t.triage_category, t.completed_at AS triage_completed_at,
  d.name AS assigned_doctor_name, nurse.name AS assigned_nurse_name`;

type Db = pg.Pool | pg.PoolClient;

export function registerTriage(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/triage/queue", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "triage")) throw new ApplicationError(403, "forbidden", "You cannot view triage");
    const query = readQueueQuery(request.query);
    const scope = viewWhere(access, request.user.sub, "triage", { owner: "p.added_by", clinic: "v.clinic_id" });
    const values: unknown[] = [...scope.params];
    const clauses = [`v.deleted_at IS NULL`, `p.deleted_at IS NULL`, `v.status IN ('checked_in', 'waiting_for_triage', 'triage_in_progress', 'waiting_for_investigation', 'to_doctor')`, scope.sql];
    if (query.clinicId) {
      values.push(query.clinicId);
      clauses.push(`v.clinic_id = $${values.length}`);
    }
    if (query.status === "waiting_for_triage") {
      // The triage tab lists checked-in / waiting and those already in progress.
      clauses.push(`v.status IN ('checked_in', 'waiting_for_triage', 'triage_in_progress')`);
    } else if (query.status) {
      values.push(query.status);
      clauses.push(`v.status = $${values.length}`);
    }
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      values.push(pattern, pattern, pattern, pattern);
      const start = values.length - 3;
      clauses.push(`(
        p.name ILIKE $${start} ESCAPE '\\'
        OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
        OR h.name ILIKE $${start + 2} ESCAPE '\\'
        OR COALESCE(v.hotel_room_no, '') ILIKE $${start + 3} ESCAPE '\\'
      )`);
    }
    const where = `WHERE ${clauses.join(" AND ")}`;
    const from = `
      FROM patient_visits v
      JOIN clinics c ON c.id = v.clinic_id
      JOIN hotels h ON h.id = c.hotel_id
      JOIN patients p ON p.id = v.patient_id
      LEFT JOIN patient_visit_triages t ON t.visit_id = v.id
      LEFT JOIN users d ON d.id = v.assigned_doctor_id
      LEFT JOIN users nurse ON nurse.id = v.assigned_nurse_id
      ${where}`;

    const counts = await pool.query<{ status: string; count: number }>(
      `SELECT v.status, count(*)::int AS count
       FROM patient_visits v
       JOIN patients p ON p.id = v.patient_id
       WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL AND ${scope.sql}
         ${query.clinicId ? `AND v.clinic_id = $${scope.params.length + 1}` : ""}
       GROUP BY v.status`,
      query.clinicId ? [...scope.params, query.clinicId] : scope.params,
    );
    const summary = {
      waiting_for_triage: 0,
      triage_in_progress: 0,
      waiting_for_investigation: 0,
      to_doctor: 0,
    };
    for (const row of counts.rows) {
      if (row.status === "checked_in") summary.waiting_for_triage += row.count;
      else if (row.status === "waiting_for_triage" || row.status === "triage_in_progress" || row.status === "waiting_for_investigation" || row.status === "to_doctor") {
        summary[row.status] = row.count;
      }
    }
    // The triage tab badge counts both waiting and in-progress visits.
    summary.waiting_for_triage += summary.triage_in_progress;

    const counted = await pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, values);
    const total = counted.rows[0]?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / query.pageSize));
    const page = Math.min(query.page, pages);
    const result = await pool.query(
      `SELECT ${visitQueueColumns}
       ${from}
       ORDER BY (v.status = 'triage_in_progress') DESC, v.created_at DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, query.pageSize, (page - 1) * query.pageSize],
    );
    return {
      items: result.rows,
      total,
      page,
      page_size: query.pageSize,
      summary,
    };
  });

  app.get("/api/doctor-cases", { preHandler: authenticate }, async (request) => {
    const seesAll = request.user.type === "super-admin" || request.user.type === "admin";
    if (!seesAll && request.user.role !== "Doctor") {
      throw new ApplicationError(403, "forbidden", "You cannot view doctor cases");
    }
    const access = await loadAccess(pool, request.user);
    const query = readQueueQuery(request.query);
    const values: unknown[] = [];
    const clauses = [
      "v.deleted_at IS NULL",
      "p.deleted_at IS NULL",
      "v.status IN ('to_doctor', 'consultation_in_progress', 'waiting_for_investigation', 'under_nursing_care', 'encounter_complete', 'referred')",
      "v.assigned_doctor_id IS NOT NULL",
      "t.completed_at IS NOT NULL",
    ];
    if (!seesAll) {
      values.push(request.user.sub);
      clauses.push(`v.assigned_doctor_id = $${values.length}`);
    }
    const workspace = workspaceClinicOptionsWhere(access);
    if (workspace && !workspace.allClinics) {
      const allowed = (workspace.params[0] as string[] | undefined) ?? [];
      if (query.clinicId && !allowed.includes(query.clinicId)) {
        throw new ApplicationError(403, "forbidden", "You cannot view cases for this clinic");
      }
      if (!query.clinicId) {
        values.push(allowed);
        clauses.push(`v.clinic_id = ANY($${values.length}::uuid[])`);
      }
    }
    if (query.clinicId) {
      values.push(query.clinicId);
      clauses.push(`v.clinic_id = $${values.length}`);
    }
    const monitoringClauses = [...clauses];
    const monitoringValues = [...values];
    const attentionClauses = [
      ...clauses,
      `v.status IN ('to_doctor', 'consultation_in_progress', 'waiting_for_investigation', 'under_nursing_care')`,
    ];
    const attentionValues = [...values];
    const focus = readCaseFocus(request.query);
    const phaseExpr = investigationPhaseSql("v");
    // "Today" starts at the viewer's local midnight (sent by the browser), not the server's UTC midnight.
    const todayFrom = readTodayFrom(request.query);
    const summaryValues = [...values, todayFrom];
    const todayParam = `$${summaryValues.length}::timestamptz`;
    const summaryFrom = `
      FROM patient_visits v
      JOIN clinics c ON c.id = v.clinic_id
      JOIN hotels h ON h.id = c.hotel_id
      JOIN patients p ON p.id = v.patient_id
      JOIN patient_visit_triages t ON t.visit_id = v.id
      LEFT JOIN users d ON d.id = v.assigned_doctor_id
      WHERE ${clauses.join(" AND ")}`;
    const summaryResult = await pool.query<{
      waiting: number;
      today: number;
      to_see_now: number;
      emergency: number;
      urgent: number;
      normal: number;
      consultation_in_progress: number;
      waiting_for_investigation: number;
      awaiting_collection: number;
      collected: number;
      at_lab: number;
      results_ready: number;
      under_nursing_care: number;
      under_observation: number;
      unviewed_nurse_records: number;
      encounter_complete: number;
      referred: number;
      closed: number;
      average_wait_minutes: number;
      needs_attention: number;
    }>(
      `SELECT count(*) FILTER (WHERE v.status = 'to_doctor')::int AS waiting,
              count(*) FILTER (WHERE t.completed_at >= ${todayParam})::int AS today,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category IN ('emergency', 'urgent'))::int AS to_see_now,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category = 'emergency')::int AS emergency,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category = 'urgent')::int AS urgent,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category = 'normal')::int AS normal,
              count(*) FILTER (WHERE v.status = 'consultation_in_progress')::int AS consultation_in_progress,
              count(*) FILTER (WHERE v.status = 'waiting_for_investigation')::int AS waiting_for_investigation,
              count(*) FILTER (WHERE ${phaseExpr} = 'awaiting_collection')::int AS awaiting_collection,
              count(*) FILTER (WHERE ${phaseExpr} = 'collected')::int AS collected,
              count(*) FILTER (WHERE ${phaseExpr} = 'at_lab')::int AS at_lab,
              count(*) FILTER (WHERE ${phaseExpr} = 'results_ready')::int AS results_ready,
              count(*) FILTER (WHERE v.status = 'under_nursing_care')::int AS under_nursing_care,
              count(*) FILTER (
                WHERE v.status NOT IN ('encounter_complete', 'referred')
                  AND (v.monitoring_status = 'in_progress' OR v.nursing_plan_status IN ('ordered', 'in_progress'))
              )::int AS under_observation,
              count(*) FILTER (
                WHERE (v.monitoring_status = 'in_progress' OR v.status NOT IN ('encounter_complete', 'referred', 'patient_left'))
                  AND EXISTS (
                    SELECT 1 FROM patient_visit_nurse_observations o
                    WHERE o.visit_id = v.id AND o.sent_to_doctor_at IS NOT NULL AND o.doctor_viewed_at IS NULL
                  )
              )::int AS unviewed_nurse_records,
              count(*) FILTER (WHERE v.status = 'encounter_complete')::int AS encounter_complete,
              count(*) FILTER (WHERE v.status = 'referred')::int AS referred,
              count(*) FILTER (WHERE v.status IN ('encounter_complete', 'referred', 'under_nursing_care'))::int AS closed,
              count(*) FILTER (WHERE v.status IN ('to_doctor', 'consultation_in_progress', 'waiting_for_investigation', 'under_nursing_care'))::int AS needs_attention,
              COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (now() - t.completed_at)) / 60) FILTER (WHERE v.status = 'to_doctor'))::int, 0) AS average_wait_minutes
       ${summaryFrom}`,
      summaryValues,
    );
    // Filters shared by every queue chip, before the chosen chip narrows the list.
    const baseClauses = [...clauses];
    const baseValues = [...values];
    if (focus === "waiting") clauses.push("v.status = 'to_doctor'");
    if (focus === "consultation_in_progress") clauses.push("v.status = 'consultation_in_progress'");
    if (focus === "under_nursing_care") clauses.push("v.status = 'under_nursing_care'");
    if (focus === "encounter_complete") clauses.push("v.status = 'encounter_complete'");
    if (focus === "referred") clauses.push("v.status = 'referred'");
    if (focus === "waiting_for_investigation") clauses.push("v.status = 'waiting_for_investigation'");
    if (focus === "awaiting_collection" || focus === "collected" || focus === "at_lab" || focus === "results_ready") {
      clauses.push(`${phaseExpr} = '${focus}'`);
    }
    if (focus === "today") {
      values.push(todayFrom);
      clauses.push(`t.completed_at >= $${values.length}::timestamptz`);
    }
    if (focus === "now") clauses.push("v.status = 'to_doctor' AND t.triage_category IN ('emergency', 'urgent')");
    if (focus === "emergency" || focus === "urgent" || focus === "normal") {
      clauses.push("v.status = 'to_doctor'");
      values.push(focus);
      clauses.push(`t.triage_category = $${values.length}`);
    }
    if (query.q) {
      clauses.push(caseSearchClause(query.q, values));
      baseClauses.push(caseSearchClause(query.q, baseValues));
    }
    const where = `WHERE ${clauses.join(" AND ")}`;
    const from = `
      FROM patient_visits v
      JOIN clinics c ON c.id = v.clinic_id
      JOIN hotels h ON h.id = c.hotel_id
      JOIN patients p ON p.id = v.patient_id
      JOIN patient_visit_triages t ON t.visit_id = v.id
      LEFT JOIN users d ON d.id = v.assigned_doctor_id
      LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
      ${where}`;
    const counted = await pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, values);
    const total = counted.rows[0]?.total ?? 0;
    // The queue chips count the visits that match the search; the stat cards above them do not.
    const queueCountsResult = await pool.query<{
      all_cases: number;
      to_see_now: number;
      emergency: number;
      urgent: number;
      normal: number;
      waiting: number;
      consultation_in_progress: number;
      awaiting_collection: number;
      collected: number;
      at_lab: number;
      results_ready: number;
      under_nursing_care: number;
      encounter_complete: number;
      referred: number;
    }>(
      `SELECT count(*)::int AS all_cases,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category IN ('emergency', 'urgent'))::int AS to_see_now,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category = 'emergency')::int AS emergency,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category = 'urgent')::int AS urgent,
              count(*) FILTER (WHERE v.status = 'to_doctor' AND t.triage_category = 'normal')::int AS normal,
              count(*) FILTER (WHERE v.status = 'to_doctor')::int AS waiting,
              count(*) FILTER (WHERE v.status = 'consultation_in_progress')::int AS consultation_in_progress,
              count(*) FILTER (WHERE ${phaseExpr} = 'awaiting_collection')::int AS awaiting_collection,
              count(*) FILTER (WHERE ${phaseExpr} = 'collected')::int AS collected,
              count(*) FILTER (WHERE ${phaseExpr} = 'at_lab')::int AS at_lab,
              count(*) FILTER (WHERE ${phaseExpr} = 'results_ready')::int AS results_ready,
              count(*) FILTER (WHERE v.status = 'under_nursing_care')::int AS under_nursing_care,
              count(*) FILTER (WHERE v.status = 'encounter_complete')::int AS encounter_complete,
              count(*) FILTER (WHERE v.status = 'referred')::int AS referred
       FROM patient_visits v
       JOIN clinics c ON c.id = v.clinic_id
       JOIN hotels h ON h.id = c.hotel_id
       JOIN patients p ON p.id = v.patient_id
       JOIN patient_visit_triages t ON t.visit_id = v.id
       WHERE ${baseClauses.join(" AND ")}`,
      baseValues,
    );
    const queueCounts = queueCountsResult.rows[0];
    const pages = Math.max(1, Math.ceil(total / query.pageSize));
    const page = Math.min(query.page, pages);
    const result = await pool.query(
      `SELECT v.id, v.visit_number, v.patient_id, v.status, v.visit_type, v.status_changed_at, v.assigned_doctor_id,
              v.monitoring_status, ${phaseExpr} AS investigation_phase,
              d.name AS assigned_doctor_name, v.hotel_room_no, v.clinic_id, c.name AS clinic_name,
              h.name AS hotel_name, p.name AS patient_name, p.mrn AS patient_mrn,
              ps.name AS professional_service_name, ps.code AS professional_service_code,
              t.triage_category, t.chief_complaint, t.completed_at AS triage_completed_at
       ${from}
       ORDER BY CASE WHEN v.status IN ('to_doctor', 'consultation_in_progress') THEN 0 ELSE 1 END,
                CASE WHEN v.status IN ('to_doctor', 'consultation_in_progress') THEN t.completed_at ELSE v.status_changed_at END DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, query.pageSize, (page - 1) * query.pageSize],
    );
    const summary = summaryResult.rows[0] ?? {
      waiting: 0,
      today: 0,
      to_see_now: 0,
      emergency: 0,
      urgent: 0,
      normal: 0,
      consultation_in_progress: 0,
      waiting_for_investigation: 0,
      awaiting_collection: 0,
      collected: 0,
      at_lab: 0,
      results_ready: 0,
      under_nursing_care: 0,
      under_observation: 0,
      unviewed_nurse_records: 0,
      encounter_complete: 0,
      referred: 0,
      closed: 0,
      average_wait_minutes: 0,
      needs_attention: 0,
    };
    const monitoring = await pool.query(
      `SELECT o.id, o.visit_id, o.temperature_c, o.pulse, o.respiratory_rate, o.spo2, o.blood_pressure, o.notes,
              o.doctor_assessment, o.clinical_assessment,
              o.case_priority, o.recorded_by, o.recorded_at, o.sent_to_doctor_at, o.doctor_viewed_at, u.name AS recorded_by_name,
              v.patient_id, v.monitoring_status, v.monitoring_started_at, v.status AS visit_status, v.hotel_room_no,
              h.name AS hotel_name, p.name AS patient_name, p.mrn AS patient_mrn,
              t.chief_complaint
       FROM patient_visit_nurse_observations o
       JOIN patient_visits v ON v.id = o.visit_id
       JOIN patients p ON p.id = v.patient_id
       JOIN clinics c ON c.id = v.clinic_id
       JOIN hotels h ON h.id = c.hotel_id
       JOIN patient_visit_triages t ON t.visit_id = v.id
       LEFT JOIN users u ON u.id = o.recorded_by
       WHERE ${monitoringClauses.join(" AND ")}
       ORDER BY o.recorded_at DESC`,
      monitoringValues,
    );
    // Visits whose monitoring has started but where the nurse has not saved a reading yet.
    const monitoringVisits = await pool.query(
      `SELECT v.id AS visit_id, v.patient_id, v.monitoring_status, v.monitoring_started_at, v.status AS visit_status,
              v.hotel_room_no, h.name AS hotel_name, p.name AS patient_name, p.mrn AS patient_mrn,
              t.chief_complaint, e.case_priority
       FROM patient_visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN clinics c ON c.id = v.clinic_id
       JOIN hotels h ON h.id = c.hotel_id
       JOIN patient_visit_triages t ON t.visit_id = v.id
       LEFT JOIN patient_visit_encounters e ON e.visit_id = v.id
       WHERE ${monitoringClauses.join(" AND ")}
         AND v.monitoring_status = 'in_progress'
         AND NOT EXISTS (SELECT 1 FROM patient_visit_nurse_observations o WHERE o.visit_id = v.id)
       ORDER BY v.monitoring_started_at DESC NULLS LAST`,
      monitoringValues,
    );
    const attentionResult = await pool.query(
      `SELECT v.id, v.visit_number, v.patient_id, v.status, v.visit_type, v.status_changed_at,
              v.monitoring_status, ${phaseExpr} AS investigation_phase,
              v.hotel_room_no, v.clinic_id, c.name AS clinic_name,
              h.name AS hotel_name, p.name AS patient_name, p.mrn AS patient_mrn,
              t.triage_category, t.chief_complaint, t.completed_at AS triage_completed_at,
              EXISTS (
                SELECT 1 FROM patient_visit_nurse_observations o
                WHERE o.visit_id = v.id
                  AND o.sent_to_doctor_at IS NOT NULL
                  AND o.doctor_viewed_at IS NULL
              ) AS nurse_note_unviewed
       FROM patient_visits v
       JOIN clinics c ON c.id = v.clinic_id
       JOIN hotels h ON h.id = c.hotel_id
       JOIN patients p ON p.id = v.patient_id
       JOIN patient_visit_triages t ON t.visit_id = v.id
       WHERE ${attentionClauses.join(" AND ")}`,
      attentionValues,
    );
    const attentionVisitIds = attentionResult.rows.map((row) => String((row as { id: string }).id));
    const attentionPlans = await loadAttentionPlans(pool, attentionVisitIds);
    const attention = attentionResult.rows
      .map((row) => presentDoctorAttention(row as Record<string, unknown>, attentionPlans.get(String((row as { id: string }).id)) ?? []))
      .sort(compareDoctorAttention);
    return {
      items: result.rows,
      total,
      page,
      page_size: query.pageSize,
      summary: { ...summary, needs_attention: attention.length },
      queue_counts: queueCounts,
      monitoring: monitoring.rows.map((row) => presentDoctorMonitoring(row as Record<string, unknown>)),
      monitoring_visits: monitoringVisits.rows.map((row) => presentMonitoringVisit(row as Record<string, unknown>)),
      attention,
    };
  });

  app.get("/api/doctor-cases/investigations", { preHandler: authenticate }, async (request) => {
    const seesAll = request.user.type === "super-admin" || request.user.type === "admin";
    if (!seesAll && request.user.role !== "Doctor") {
      throw new ApplicationError(403, "forbidden", "You cannot view doctor cases");
    }
    const access = await loadAccess(pool, request.user);
    const query = readDoctorInvestigationQuery(request.query);
    const values: unknown[] = [];
    const baseClauses = [
      "v.deleted_at IS NULL",
      "p.deleted_at IS NULL",
      "i.status IS DISTINCT FROM 'cancelled'",
    ];
    if (!seesAll) {
      values.push(request.user.sub);
      baseClauses.push(`i.ordered_by = $${values.length}`);
    }
    const workspace = workspaceClinicOptionsWhere(access);
    if (workspace && !workspace.allClinics) {
      const allowed = (workspace.params[0] as string[] | undefined) ?? [];
      if (query.clinicId && !allowed.includes(query.clinicId)) {
        throw new ApplicationError(403, "forbidden", "You cannot view cases for this clinic");
      }
      if (!query.clinicId) {
        values.push(allowed);
        baseClauses.push(`v.clinic_id = ANY($${values.length}::uuid[])`);
      }
    }
    if (query.clinicId) {
      values.push(query.clinicId);
      baseClauses.push(`v.clinic_id = $${values.length}`);
    }
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      values.push(pattern, pattern, pattern, pattern, pattern);
      const start = values.length - 4;
      const orderedBySql = seesAll ? "TRUE" : `ix.ordered_by = $1`;
      baseClauses.push(`(
        p.name ILIKE $${start} ESCAPE '\\'
        OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
        OR h.name ILIKE $${start + 2} ESCAPE '\\'
        OR COALESCE(v.hotel_room_no, '') ILIKE $${start + 3} ESCAPE '\\'
        OR EXISTS (
          SELECT 1
          FROM patient_visit_investigations ix
          WHERE ix.visit_id = v.id
            AND ix.status IS DISTINCT FROM 'cancelled'
            AND ${orderedBySql}
            AND ix.name ILIKE $${start + 4} ESCAPE '\\'
        )
      )`);
    }
    const baseWhere = baseClauses.join(" AND ");
    const phaseExpr = investigationPhaseSql("v");
    const visitStatsCte = `
      WITH visit_stats AS (
        SELECT
          v.id AS visit_id,
          v.visit_number,
          v.patient_id,
          v.clinic_id,
          v.hotel_room_no,
          v.status AS visit_status,
          c.name AS clinic_name,
          h.name AS hotel_name,
          p.name AS patient_name,
          p.mrn AS patient_mrn,
          e.case_priority,
          ${phaseExpr} AS investigation_phase,
          count(i.id)::int AS test_count,
          count(*) FILTER (WHERE i.status = 'completed')::int AS completed_count,
          count(*) FILTER (WHERE i.status IN ('ordered', 'collected', 'sent', 'result_uploaded'))::int AS open_count,
          min(i.ordered_at) AS ordered_at,
          CASE
            WHEN count(*) FILTER (WHERE i.status = 'completed') = count(i.id) THEN 'completed'
            ELSE 'in_progress'
          END AS overall_status
        FROM patient_visits v
        JOIN clinics c ON c.id = v.clinic_id
        JOIN hotels h ON h.id = c.hotel_id
        JOIN patients p ON p.id = v.patient_id
        JOIN patient_visit_investigations i ON i.visit_id = v.id
        LEFT JOIN patient_visit_encounters e ON e.visit_id = v.id
        WHERE ${baseWhere}
        GROUP BY v.id, v.visit_number, v.patient_id, v.clinic_id, v.hotel_room_no, v.status,
                 c.name, h.name, p.name, p.mrn, e.case_priority
        HAVING count(i.id) > 0
      )`;

    const summaryResult = await pool.query<{ overall_status: string; count: number }>(
      `${visitStatsCte}
       SELECT overall_status, count(*)::int AS count
       FROM visit_stats
       GROUP BY overall_status`,
      values,
    );
    const summary = { all: 0, in_progress: 0, completed: 0 };
    for (const row of summaryResult.rows) {
      summary.all += row.count;
      if (row.overall_status === "in_progress") summary.in_progress = row.count;
      if (row.overall_status === "completed") summary.completed = row.count;
    }

    const filterClause = query.overallStatus
      ? `WHERE overall_status = $${values.length + 1}`
      : "";
    const filterValues = query.overallStatus ? [...values, query.overallStatus] : values;

    const counted = await pool.query<{ total: number }>(
      `${visitStatsCte}
       SELECT count(*)::int AS total FROM visit_stats ${filterClause}`,
      filterValues,
    );
    const total = counted.rows[0]?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / query.pageSize));
    const page = Math.min(query.page, pages);
    const result = await pool.query(
      `${visitStatsCte}
       SELECT *
       FROM visit_stats
       ${filterClause}
       ORDER BY
         CASE case_priority WHEN 'emergency' THEN 0 WHEN 'urgent' THEN 1 WHEN 'stable' THEN 2 ELSE 3 END,
         ordered_at DESC NULLS LAST
       LIMIT $${filterValues.length + 1} OFFSET $${filterValues.length + 2}`,
      [...filterValues, query.pageSize, (page - 1) * query.pageSize],
    );

    return {
      items: result.rows.map((row) => presentDoctorOrderedInvestigation(row as Record<string, unknown>)),
      total,
      page,
      page_size: query.pageSize,
      summary,
    };
  });

  app.get("/api/doctor-cases/:id", { preHandler: authenticate }, async (request) => {
    const seesAll = request.user.type === "super-admin" || request.user.type === "admin";
    if (!seesAll && request.user.role !== "Doctor") {
      throw new ApplicationError(403, "forbidden", "You cannot view doctor cases");
    }
    const { id } = request.params as { id: string };
    if (!isUuid(id)) throw new ApplicationError(404, "not_found", "Case was not found");
    const found = await pool.query(
      `SELECT v.id, v.visit_number, v.patient_id, v.status, v.visit_type, v.monitoring_status, ${investigationPhaseSql("v")} AS investigation_phase, v.status_changed_at, v.hotel_room_no, v.clinic_id, v.assigned_doctor_id,
              c.name AS clinic_name, h.name AS hotel_name,
              p.name AS patient_name, p.mrn AS patient_mrn, p.gender AS patient_gender,
              p.nationality AS patient_nationality,
              EXTRACT(YEAR FROM age((v.created_at AT TIME ZONE 'UTC')::date, p.birthdate))::int AS patient_age_at_visit,
              t.chief_complaint, t.temperature_c, t.pulse, t.respiratory_rate, t.spo2, t.blood_pressure,
              t.allergies, t.medications, t.relevant_history, t.relevant_history_items, t.relevant_history_other,
              t.initial_assessment, t.initial_procedure, t.triage_category, t.completed_at AS triage_completed_at,
              d.name AS assigned_doctor_name, n.name AS completed_by_name,
              ps.name AS professional_service_name, ps.code AS professional_service_code,
              v.referral_note, v.referred_at, (SELECT rh.name FROM hospitals rh WHERE rh.id = v.referred_hospital_id) AS referred_hospital_name
       FROM patient_visits v
       JOIN clinics c ON c.id = v.clinic_id
       JOIN hotels h ON h.id = c.hotel_id
       JOIN patients p ON p.id = v.patient_id
       JOIN patient_visit_triages t ON t.visit_id = v.id
       LEFT JOIN users d ON d.id = v.assigned_doctor_id
       LEFT JOIN users n ON n.id = t.completed_by
       LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
       WHERE v.id = $1
         AND v.deleted_at IS NULL
         AND p.deleted_at IS NULL
         AND v.status IN ('to_doctor', 'consultation_in_progress', 'waiting_for_investigation', 'under_nursing_care', 'encounter_complete', 'referred')
         AND v.assigned_doctor_id IS NOT NULL
         AND t.completed_at IS NOT NULL`,
      [id],
    );
    const row = found.rows[0] as { assigned_doctor_id: string; clinic_id: string; patient_id: string; patient_name: string } | undefined;
    if (!row) throw new ApplicationError(404, "not_found", "Case was not found");
    if (!seesAll && row.assigned_doctor_id !== request.user.sub) {
      throw new ApplicationError(403, "forbidden", "This case is assigned to another doctor");
    }
    const access = await loadAccess(pool, request.user);
    const workspace = workspaceClinicOptionsWhere(access);
    if (workspace && !workspace.allClinics) {
      const allowed = (workspace.params[0] as string[] | undefined) ?? [];
      if (!allowed.includes(row.clinic_id)) {
        throw new ApplicationError(403, "forbidden", "You cannot view cases for this clinic");
      }
    }
    noteActivity(request, { entityId: row.patient_id, summary: `Viewed triage sent with ${row.patient_name}` });
    return row;
  });

  app.get("/api/clinics/:clinicId/doctors", { preHandler: authenticate }, async (request) => {
    const { clinicId } = request.params as { clinicId: string };
    const access = await loadAccess(pool, request.user);
    const allowed = can(access, request.user.sub, {
      resource: "triage",
      action: "view",
      ownerId: request.user.sub,
      clinicId,
    }) || can(access, request.user.sub, {
      resource: "triage",
      action: "update",
      ownerId: request.user.sub,
      clinicId,
    });
    if (!allowed) throw new ApplicationError(403, "forbidden", "You cannot view doctors for this clinic");
    const clinic = await pool.query("SELECT id FROM clinics WHERE id = $1 AND deleted_at IS NULL", [clinicId]);
    if (!clinic.rows[0]) throw new ApplicationError(404, "not_found", "Clinic was not found");
    const result = await pool.query<{ id: string; name: string }>(
      `SELECT DISTINCT u.id, u.name
       FROM users u
       WHERE ${staffForClinicSql("Doctor")}
       ORDER BY u.name ASC`,
      [clinicId],
    );
    return { items: result.rows };
  });

  app.get("/api/clinics/:clinicId/nurses", { preHandler: authenticate }, async (request) => {
    const { clinicId } = request.params as { clinicId: string };
    const access = await loadAccess(pool, request.user);
    const allowed = can(access, request.user.sub, {
      resource: "triage",
      action: "view",
      ownerId: request.user.sub,
      clinicId,
    }) || can(access, request.user.sub, {
      resource: "triage",
      action: "update",
      ownerId: request.user.sub,
      clinicId,
    }) || can(access, request.user.sub, {
      resource: "visit",
      action: "view",
      ownerId: request.user.sub,
      clinicId,
    });
    if (!allowed) throw new ApplicationError(403, "forbidden", "You cannot view nurses for this clinic");
    const clinic = await pool.query("SELECT id FROM clinics WHERE id = $1 AND deleted_at IS NULL", [clinicId]);
    if (!clinic.rows[0]) throw new ApplicationError(404, "not_found", "Clinic was not found");
    const result = await pool.query<{ id: string; name: string }>(
      `SELECT DISTINCT u.id, u.name
       FROM users u
       WHERE ${staffForClinicSql("Nurse")}
       ORDER BY u.name ASC`,
      [clinicId],
    );
    return { items: result.rows };
  });

  app.get("/api/patients/:patientId/visits/:id/triage", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const visit = await findVisitCore(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertCan(pool, request, {
      resource: "triage",
      action: "view",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    });
    return {
      visit,
      triage: await findTriage(pool, id),
      history: await listStatusHistory(pool, id),
    };
  });

  app.post("/api/patients/:patientId/visits/:id/triage/start", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const visit = await findVisitCore(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    if (!triageOpenStatuses.includes(visit.status)) {
      throw new ApplicationError(422, "invalid_status", "Triage can only be started while the patient is waiting for triage");
    }
    const access = await loadAccess(pool, request.user);
    await assertClinicScoped(access, request.user.sub, "triage", ["update"], visit.clinic_id, visit.patient_added_by);
    if (visit.status === "waiting_for_triage" || visit.status === "checked_in") {
      const fromStatus = visit.status;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const moved = await client.query(
          `UPDATE patient_visits
           SET status = 'triage_in_progress', status_changed_at = now(), updated_at = now()
           WHERE id = $1 AND deleted_at IS NULL AND status = ANY($2::text[])`,
          [id, ["waiting_for_triage", "checked_in"]],
        );
        if (moved.rowCount) {
          await client.query(
            `INSERT INTO patient_visit_triages (visit_id, started_by, started_at)
             VALUES ($1, $2, now())
             ON CONFLICT (visit_id) DO UPDATE
               SET started_by = COALESCE(patient_visit_triages.started_by, EXCLUDED.started_by),
                   started_at = COALESCE(patient_visit_triages.started_at, EXCLUDED.started_at)`,
            [id, request.user.sub],
          );
          await client.query(
            `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by)
             VALUES ($1, $2, 'triage_in_progress', $3)`,
            [id, fromStatus, request.user.sub],
          );
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      noteActivity(request, {
        summary: `Started triage for ${visit.patient_name}`,
        changes: [changed("Status", statusLabel(fromStatus), "Triage in Progress")].filter((item) => item !== null),
      });
    }
    return {
      visit: await findVisitCore(pool, patientId, id),
      triage: await findTriage(pool, id),
      history: await listStatusHistory(pool, id),
    };
  });

  app.put("/api/patients/:patientId/visits/:id/triage", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const body = parse(triageDraftSchema, request.body);
    const visit = await findVisitCore(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    if (!triageOpenStatuses.includes(visit.status)) {
      throw new ApplicationError(422, "invalid_status", "Triage can only be edited while waiting for triage or in progress");
    }
    const access = await loadAccess(pool, request.user);
    await assertClinicScoped(access, request.user.sub, "triage", ["update"], visit.clinic_id, visit.patient_added_by);
    if (body.assigned_doctor_id) await assertDoctorForClinic(pool, body.assigned_doctor_id, visit.clinic_id);
    const triage = await upsertTriage(pool, id, body, request.user.sub, false);
    noteActivity(request, {
      summary: `Updated triage for ${visit.patient_name}`,
      changes: [changed("Triage", "Draft", "Saved")].filter((item) => item !== null),
    });
    return {
      visit: await findVisitCore(pool, patientId, id),
      triage,
      history: await listStatusHistory(pool, id),
    };
  });

  app.patch("/api/patients/:patientId/visits/:id/triage/doctor", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const body = parse(z.object({ assigned_doctor_id: z.string().uuid({ error: "Assign a doctor" }) }), request.body);
    const visit = await findVisitCore(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    if (visit.status !== "to_doctor") {
      throw new ApplicationError(422, "invalid_status", "The doctor can only be changed while the visit is still waiting to be seen");
    }
    const triage = await findTriage(pool, id);
    if (!triage?.completed_at) throw new ApplicationError(422, "invalid_status", "Triage has not been sent to a doctor");
    const access = await loadAccess(pool, request.user);
    await assertClinicScoped(access, request.user.sub, "triage", ["update"], visit.clinic_id, visit.patient_added_by);
    await assertDoctorForClinic(pool, body.assigned_doctor_id, visit.clinic_id);
    if (visit.assigned_doctor_id === body.assigned_doctor_id) {
      return { visit, triage, history: await listStatusHistory(pool, id) };
    }
    const nextDoctor = await pool.query<{ name: string }>("SELECT name FROM users WHERE id = $1", [body.assigned_doctor_id]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE patient_visits
         SET previous_doctor_id = assigned_doctor_id,
             assigned_doctor_id = $2,
             doctor_changed_at = now(),
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND status = 'to_doctor'`,
        [id, body.assigned_doctor_id],
      );
      await client.query(
        `UPDATE patient_visit_triages
         SET assigned_doctor_id = $2, updated_at = now()
         WHERE visit_id = $1`,
        [id, body.assigned_doctor_id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    noteActivity(request, {
      summary: `Changed the doctor for ${visit.patient_name}`,
      changes: [changed("Doctor", visit.assigned_doctor_name, nextDoctor.rows[0]?.name ?? null)].filter((item) => item !== null),
    });
    return {
      visit: await findVisitCore(pool, patientId, id),
      triage: await findTriage(pool, id),
      history: await listStatusHistory(pool, id),
    };
  });

  app.post("/api/patients/:patientId/visits/:id/triage/complete", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const body = parse(triageCompleteSchema, request.body);
    const visit = await findVisitCore(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    if (!triageOpenStatuses.includes(visit.status)) {
      throw new ApplicationError(422, "invalid_status", "Only visits waiting for triage or in triage can be sent to a doctor");
    }
    const access = await loadAccess(pool, request.user);
    await assertClinicScoped(access, request.user.sub, "triage", ["update"], visit.clinic_id, visit.patient_added_by);
    await assertDoctorForClinic(pool, body.assigned_doctor_id, visit.clinic_id);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const triage = await upsertTriage(client, id, body, request.user.sub, true);
      await client.query(
        `UPDATE patient_visits
         SET status = 'to_doctor',
             status_changed_at = now(),
             assigned_doctor_id = $2,
             doctor_changed_at = NULL,
             previous_doctor_id = NULL,
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND status IN ('checked_in', 'waiting_for_triage', 'triage_in_progress')`,
        [id, body.assigned_doctor_id],
      );
      await client.query(
        `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by)
         VALUES ($1, $3, 'to_doctor', $2)`,
        [id, request.user.sub, visit.status],
      );
      await client.query("COMMIT");
      noteActivity(request, {
        summary: `Sent ${visit.patient_name} to doctor after triage`,
        changes: [
          changed("Status", statusLabel(visit.status), "Waiting for doctor"),
          changed("Triage category", null, body.triage_category),
        ].filter((item) => item !== null),
      });
      return {
        visit: await findVisitCore(pool, patientId, id),
        triage,
        history: await listStatusHistory(pool, id),
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });

  app.post("/api/patients/:patientId/visits/:id/triage/left", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const body = parse(triageRecordSchema, request.body ?? {});
    const visit = await findVisitCore(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    if (!triageOpenStatuses.includes(visit.status)) {
      throw new ApplicationError(422, "invalid_status", "Only a visit waiting for triage or in triage can be marked as patient left");
    }
    const access = await loadAccess(pool, request.user);
    await assertClinicScoped(access, request.user.sub, "triage", ["update"], visit.clinic_id, visit.patient_added_by);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const triage = await upsertTriage(client, id, { ...body, assigned_doctor_id: null }, request.user.sub, false);
      await client.query(
        `UPDATE patient_visits
         SET status = 'patient_left',
             status_changed_at = now(),
             assigned_doctor_id = NULL,
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND status IN ('checked_in', 'waiting_for_triage', 'triage_in_progress')`,
        [id],
      );
      await client.query(
        `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by)
         VALUES ($1, $3, 'patient_left', $2)`,
        [id, request.user.sub, visit.status],
      );
      await client.query("COMMIT");
      noteActivity(request, {
        summary: `Recorded that ${visit.patient_name} left`,
        changes: [changed("Status", statusLabel(visit.status), "Patient Left")].filter((item) => item !== null),
      });
      return {
        visit: await findVisitCore(pool, patientId, id),
        triage,
        history: await listStatusHistory(pool, id),
      };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });

  app.post("/api/doctor-cases/:id/monitoring/viewed", { preHandler: authenticate }, async (request) => {
    const seesAll = request.user.type === "super-admin" || request.user.type === "admin";
    if (!seesAll && request.user.role !== "Doctor") {
      throw new ApplicationError(403, "forbidden", "You cannot view doctor cases");
    }
    const { id } = request.params as { id: string };
    if (!isUuid(id)) throw new ApplicationError(404, "not_found", "Case was not found");
    const visit = await pool.query<{ assigned_doctor_id: string | null }>(
      "SELECT assigned_doctor_id FROM patient_visits WHERE id = $1 AND deleted_at IS NULL",
      [id],
    );
    if (!visit.rows[0]) throw new ApplicationError(404, "not_found", "Case was not found");
    if (!seesAll && visit.rows[0].assigned_doctor_id !== request.user.sub) {
      throw new ApplicationError(403, "forbidden", "You cannot view this case");
    }
    const updated = await pool.query(
      `UPDATE patient_visit_nurse_observations
       SET doctor_viewed_at = now(), updated_at = now()
       WHERE visit_id = $1 AND sent_to_doctor_at IS NOT NULL AND doctor_viewed_at IS NULL`,
      [id],
    );
    return { viewed: updated.rowCount ?? 0 };
  });
}

/** Matches the doctor queue search against patient, MRN, hotel, room and complaint; pushes its values. */
function caseSearchClause(q: string, values: unknown[]) {
  const pattern = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  values.push(pattern, pattern, pattern, pattern, pattern);
  const start = values.length - 4;
  return `(
    p.name ILIKE $${start} ESCAPE '\\'
    OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
    OR h.name ILIKE $${start + 2} ESCAPE '\\'
    OR COALESCE(v.hotel_room_no, '') ILIKE $${start + 3} ESCAPE '\\'
    OR COALESCE(t.chief_complaint, '') ILIKE $${start + 4} ESCAPE '\\'
  )`;
}

const caseFocuses = [
  "today",
  "now",
  "waiting",
  "emergency",
  "urgent",
  "normal",
  "consultation_in_progress",
  "waiting_for_investigation",
  "awaiting_collection",
  "collected",
  "at_lab",
  "results_ready",
  "under_nursing_care",
  "encounter_complete",
  "referred",
] as const;

function presentMonitoringVisit(row: Record<string, unknown>) {
  return {
    visit_id: String(row.visit_id),
    patient_id: String(row.patient_id),
    patient_name: String(row.patient_name),
    patient_mrn: String(row.patient_mrn),
    hotel_room_no: typeof row.hotel_room_no === "string" ? row.hotel_room_no : null,
    hotel_name: typeof row.hotel_name === "string" ? row.hotel_name : null,
    monitoring_status: row.monitoring_status === "in_progress" || row.monitoring_status === "completed" ? row.monitoring_status : "none",
    monitoring_started_at: row.monitoring_started_at ? new Date(String(row.monitoring_started_at)).toISOString() : null,
    visit_status: typeof row.visit_status === "string" ? row.visit_status : "to_doctor",
    chief_complaint: typeof row.chief_complaint === "string" ? row.chief_complaint : null,
    case_priority: row.case_priority === "stable" || row.case_priority === "urgent" || row.case_priority === "emergency" ? row.case_priority : null,
  };
}

function presentDoctorMonitoring(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    visit_id: String(row.visit_id),
    patient_id: String(row.patient_id),
    patient_name: String(row.patient_name),
    patient_mrn: String(row.patient_mrn),
    hotel_room_no: typeof row.hotel_room_no === "string" ? row.hotel_room_no : null,
    hotel_name: typeof row.hotel_name === "string" ? row.hotel_name : null,
    monitoring_status: row.monitoring_status === "in_progress" || row.monitoring_status === "completed" ? row.monitoring_status : "none",
    monitoring_started_at: row.monitoring_started_at ? new Date(String(row.monitoring_started_at)).toISOString() : null,
    visit_status: typeof row.visit_status === "string" ? row.visit_status : "to_doctor",
    chief_complaint: typeof row.chief_complaint === "string" ? row.chief_complaint : null,
    temperature_c: row.temperature_c == null ? null : Number(row.temperature_c),
    pulse: row.pulse == null ? null : Number(row.pulse),
    respiratory_rate: row.respiratory_rate == null ? null : Number(row.respiratory_rate),
    spo2: row.spo2 == null ? null : Number(row.spo2),
    blood_pressure: typeof row.blood_pressure === "string" ? row.blood_pressure : null,
    notes: typeof row.notes === "string" ? row.notes : "",
    doctor_assessment: row.doctor_assessment === "stable" || row.doctor_assessment === "needs_review" || row.doctor_assessment === "deteriorating" ? row.doctor_assessment : null,
    clinical_assessment: typeof row.clinical_assessment === "string" ? row.clinical_assessment : "",
    case_priority: row.case_priority === "stable" || row.case_priority === "urgent" || row.case_priority === "emergency" ? row.case_priority : null,
    recorded_by: typeof row.recorded_by === "string" ? row.recorded_by : null,
    recorded_by_name: typeof row.recorded_by_name === "string" ? row.recorded_by_name : null,
    recorded_at: row.recorded_at ? new Date(String(row.recorded_at)).toISOString() : null,
    sent_to_doctor_at: row.sent_to_doctor_at ? new Date(String(row.sent_to_doctor_at)).toISOString() : null,
    doctor_viewed_at: row.doctor_viewed_at ? new Date(String(row.doctor_viewed_at)).toISOString() : null,
  };
}

type DoctorAttentionReason =
  | "waiting_for_doctor"
  | "consultation_in_progress"
  | "waiting_for_investigation"
  | "under_nursing_care"
  | "results_ready"
  | "nurse_note_unviewed"
  | "ready_to_end";

type DoctorAttentionUrgency = "critical" | "action" | "open";

function attentionCanEndEncounter(status: string, monitoringStatus: string, phase: string | null) {
  if (status !== "under_nursing_care" && status !== "waiting_for_investigation") return false;
  if (monitoringStatus === "in_progress") return false;
  if (monitoringStatus === "completed") return true;
  return (monitoringStatus === "none" || !monitoringStatus) && phase === "results_ready";
}

function attentionReasons(input: {
  status: string;
  monitoringStatus: string;
  phase: string | null;
  triageCategory: string | null;
  nurseNoteUnviewed: boolean;
}): DoctorAttentionReason[] {
  const reasons: DoctorAttentionReason[] = [];
  if (input.status === "to_doctor") reasons.push("waiting_for_doctor");
  if (input.status === "consultation_in_progress") reasons.push("consultation_in_progress");
  if (input.status === "waiting_for_investigation") reasons.push("waiting_for_investigation");
  if (input.status === "under_nursing_care") reasons.push("under_nursing_care");
  if (input.phase === "results_ready") reasons.push("results_ready");
  if (input.nurseNoteUnviewed) reasons.push("nurse_note_unviewed");
  if (attentionCanEndEncounter(input.status, input.monitoringStatus, input.phase)) reasons.push("ready_to_end");
  return reasons;
}

function attentionUrgency(reasons: DoctorAttentionReason[], triageCategory: string | null): DoctorAttentionUrgency {
  if (reasons.includes("nurse_note_unviewed")) return "critical";
  if (reasons.includes("waiting_for_doctor") && triageCategory === "emergency") return "critical";
  if (reasons.includes("ready_to_end") || reasons.includes("results_ready")) return "action";
  if (reasons.includes("waiting_for_doctor") && triageCategory === "urgent") return "action";
  return "open";
}

function attentionHeadline(reasons: DoctorAttentionReason[]): DoctorAttentionReason {
  const order: DoctorAttentionReason[] = [
    "nurse_note_unviewed",
    "ready_to_end",
    "results_ready",
    "waiting_for_doctor",
    "consultation_in_progress",
    "waiting_for_investigation",
    "under_nursing_care",
  ];
  return order.find((reason) => reasons.includes(reason)) ?? reasons[0] ?? "waiting_for_doctor";
}

type AttentionPlanSummary = {
  position: number;
  status: "ordered" | "in_progress" | "completed" | "cancelled";
  medication_count: number;
  procedure_count: number;
  cancellation_reason: string;
};

function jsonCount(value: unknown) {
  return Array.isArray(value) ? value.length : 0;
}

function attentionPlanHasContent(row: Record<string, unknown>) {
  return jsonCount(row.medication_orders) > 0
    || jsonCount(row.procedure_orders) > 0
    || jsonCount(row.patient_advices) > 0
    || (typeof row.management_plan === "string" && row.management_plan.trim().length > 0)
    || (typeof row.clinical_assessment === "string" && row.clinical_assessment.trim().length > 0);
}

async function loadAttentionPlans(pool: pg.Pool, visitIds: string[]) {
  const plansByVisit = new Map<string, AttentionPlanSummary[]>();
  if (visitIds.length === 0) return plansByVisit;
  const [encounters, extras] = await Promise.all([
    pool.query(
      `SELECT visit_id, nursing_status, medication_orders, procedure_orders, patient_advices, management_plan, cancellation_reason
       FROM patient_visit_encounters
       WHERE visit_id = ANY($1::uuid[])`,
      [visitIds],
    ),
    pool.query(
      `SELECT visit_id, position, status, medication_orders, procedure_orders, clinical_assessment, cancellation_reason
       FROM patient_visit_management_plans
       WHERE visit_id = ANY($1::uuid[])
       ORDER BY position`,
      [visitIds],
    ),
  ]);
  function push(visitId: string, position: number, status: unknown, row: Record<string, unknown>) {
    if (status !== "ordered" && status !== "in_progress" && status !== "completed" && status !== "cancelled") return;
    if (!attentionPlanHasContent(row)) return;
    const list = plansByVisit.get(visitId) ?? [];
    list.push({
      position,
      status,
      medication_count: jsonCount(row.medication_orders),
      procedure_count: jsonCount(row.procedure_orders),
      cancellation_reason: typeof row.cancellation_reason === "string" ? row.cancellation_reason.trim() : "",
    });
    list.sort((left, right) => left.position - right.position);
    plansByVisit.set(visitId, list);
  }
  for (const row of encounters.rows) {
    const source = row as Record<string, unknown>;
    push(String(source.visit_id), 1, source.nursing_status, source);
  }
  for (const row of extras.rows) {
    const source = row as Record<string, unknown>;
    push(String(source.visit_id), Number(source.position), source.status, source);
  }
  return plansByVisit;
}

function presentDoctorAttention(row: Record<string, unknown>, plans: AttentionPlanSummary[] = []) {
  const status = typeof row.status === "string" ? row.status : "to_doctor";
  const monitoringStatus = row.monitoring_status === "in_progress" || row.monitoring_status === "completed"
    ? row.monitoring_status
    : "none";
  const phase = row.investigation_phase === "awaiting_collection"
    || row.investigation_phase === "collected"
    || row.investigation_phase === "at_lab"
    || row.investigation_phase === "results_ready"
    ? row.investigation_phase
    : null;
  const triageCategory = row.triage_category === "emergency" || row.triage_category === "urgent" || row.triage_category === "normal"
    ? row.triage_category
    : null;
  const nurseNoteUnviewed = row.nurse_note_unviewed === true || row.nurse_note_unviewed === "t" || row.nurse_note_unviewed === "true";
  const reasons = attentionReasons({
    status,
    monitoringStatus,
    phase,
    triageCategory,
    nurseNoteUnviewed,
  });
  return {
    id: String(row.id),
    visit_number: typeof row.visit_number === "string" ? row.visit_number : "",
    patient_id: String(row.patient_id),
    patient_name: String(row.patient_name),
    patient_mrn: String(row.patient_mrn),
    hotel_room_no: typeof row.hotel_room_no === "string" ? row.hotel_room_no : null,
    hotel_name: typeof row.hotel_name === "string" ? row.hotel_name : null,
    clinic_id: String(row.clinic_id),
    clinic_name: String(row.clinic_name),
    status,
    visit_type: typeof row.visit_type === "string" ? row.visit_type : null,
    monitoring_status: monitoringStatus,
    investigation_phase: phase,
    triage_category: triageCategory,
    chief_complaint: typeof row.chief_complaint === "string" ? row.chief_complaint : null,
    status_changed_at: row.status_changed_at ? new Date(String(row.status_changed_at)).toISOString() : null,
    triage_completed_at: row.triage_completed_at ? new Date(String(row.triage_completed_at)).toISOString() : null,
    reasons,
    headline_reason: attentionHeadline(reasons),
    urgency: attentionUrgency(reasons, triageCategory),
    plans,
  };
}

function compareDoctorAttention(
  left: ReturnType<typeof presentDoctorAttention>,
  right: ReturnType<typeof presentDoctorAttention>,
) {
  const urgencyRank = (value: DoctorAttentionUrgency) => (value === "critical" ? 0 : value === "action" ? 1 : 2);
  const byUrgency = urgencyRank(left.urgency) - urgencyRank(right.urgency);
  if (byUrgency !== 0) return byUrgency;
  const reasonRank = (item: ReturnType<typeof presentDoctorAttention>) => {
    if (item.reasons.includes("nurse_note_unviewed")) return 0;
    if (item.reasons.includes("ready_to_end")) return 1;
    if (item.reasons.includes("waiting_for_doctor") && item.triage_category === "emergency") return 2;
    if (item.reasons.includes("consultation_in_progress")) return 3;
    if (item.reasons.includes("results_ready")) return 4;
    if (item.reasons.includes("waiting_for_doctor")) return 5;
    return 6;
  };
  const byReason = reasonRank(left) - reasonRank(right);
  if (byReason !== 0) return byReason;
  const leftTime = new Date(left.status_changed_at ?? left.triage_completed_at ?? 0).getTime();
  const rightTime = new Date(right.status_changed_at ?? right.triage_completed_at ?? 0).getTime();
  return rightTime - leftTime;
}

/** The start of "today" as an ISO timestamp from the browser; falls back to the server's midnight. */
function readTodayFrom(query: unknown) {
  const raw = (query as { today_from?: unknown } | undefined)?.today_from;
  if (typeof raw === "string") {
    const parsed = new Date(raw);
    const age = Date.now() - parsed.getTime();
    if (!Number.isNaN(parsed.getTime()) && age >= 0 && age <= 36 * 60 * 60 * 1000) return parsed.toISOString();
  }
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  return midnight.toISOString();
}

function readCaseFocus(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const focus = typeof source.focus === "string" ? source.focus.trim() : "";
  if (!focus) return null;
  if (!caseFocuses.includes(focus as (typeof caseFocuses)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown queue filter");
  }
  return focus as (typeof caseFocuses)[number];
}

function readQueueQuery(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key].trim() : "");
  const page = Number(text("page") || "1");
  const pageSize = Number(text("page_size") || "50");
  const q = text("q");
  const clinicId = text("clinic_id");
  const status = text("status");
  if (!Number.isInteger(page) || page < 1) throw new ApplicationError(422, "invalid_query", "Page must be 1 or greater");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new ApplicationError(422, "invalid_query", "Page size must be between 1 and 100");
  }
  if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
  if (clinicId && !isUuid(clinicId)) throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  if (status && !visitStatuses.includes(status as (typeof visitStatuses)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown status");
  }
  return {
    page,
    pageSize,
    q,
    clinicId: clinicId || null,
    status: (status || null) as (typeof visitStatuses)[number] | null,
  };
}

const doctorInvestigationStatuses = ["in_progress", "completed"] as const;

function readDoctorInvestigationQuery(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key].trim() : "");
  const page = Number(text("page") || "1");
  const pageSize = Number(text("page_size") || "50");
  const q = text("q");
  const clinicId = text("clinic_id");
  const overallStatus = text("overall_status");
  if (!Number.isInteger(page) || page < 1) throw new ApplicationError(422, "invalid_query", "Page must be 1 or greater");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new ApplicationError(422, "invalid_query", "Page size must be between 1 and 100");
  }
  if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
  if (clinicId && !isUuid(clinicId)) throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  if (overallStatus && !doctorInvestigationStatuses.includes(overallStatus as (typeof doctorInvestigationStatuses)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown status");
  }
  return {
    page,
    pageSize,
    q,
    clinicId: clinicId || null,
    overallStatus: (overallStatus || null) as (typeof doctorInvestigationStatuses)[number] | null,
  };
}

function presentDoctorOrderedInvestigation(row: Record<string, unknown>) {
  const casePriority = row.case_priority === "stable" || row.case_priority === "urgent" || row.case_priority === "emergency"
    ? row.case_priority
    : null;
  const phase = row.investigation_phase === "awaiting_collection"
    || row.investigation_phase === "collected"
    || row.investigation_phase === "at_lab"
    || row.investigation_phase === "results_ready"
    ? row.investigation_phase
    : null;
  return {
    visit_id: String(row.visit_id),
    visit_number: typeof row.visit_number === "string" ? row.visit_number : "",
    patient_id: String(row.patient_id),
    clinic_id: String(row.clinic_id),
    hotel_room_no: typeof row.hotel_room_no === "string" ? row.hotel_room_no : null,
    visit_status: String(row.visit_status),
    clinic_name: String(row.clinic_name),
    hotel_name: String(row.hotel_name),
    patient_name: String(row.patient_name),
    patient_mrn: String(row.patient_mrn),
    case_priority: casePriority,
    investigation_phase: phase,
    test_count: Number(row.test_count ?? 0),
    completed_count: Number(row.completed_count ?? 0),
    open_count: Number(row.open_count ?? 0),
    overall_status: row.overall_status === "completed" ? "completed" : "in_progress",
    ordered_at: row.ordered_at ? new Date(String(row.ordered_at)).toISOString() : null,
  };
}

async function findVisitCore(pool: pg.Pool, patientId: string, id: string) {
  const result = await pool.query(
    `SELECT v.id, v.visit_number, v.patient_id, v.status, v.visit_type, v.status_changed_at, v.assigned_doctor_id,
            v.passport_number, v.hotel_room_no, v.clinic_id, c.name AS clinic_name, h.name AS hotel_name,
            p.name AS patient_name, p.mrn AS patient_mrn, p.added_by AS patient_added_by,
            p.gender AS patient_gender, p.birthdate::text AS patient_birthdate,
            p.nationality AS patient_nationality,
            EXTRACT(YEAR FROM age((v.created_at AT TIME ZONE 'UTC')::date, p.birthdate))::int AS patient_age_at_visit,
            d.name AS assigned_doctor_name,
            v.created_at, v.updated_at
     FROM patient_visits v
     JOIN clinics c ON c.id = v.clinic_id
     JOIN hotels h ON h.id = c.hotel_id
     JOIN patients p ON p.id = v.patient_id
     LEFT JOIN users d ON d.id = v.assigned_doctor_id
     WHERE v.id = $1 AND v.patient_id = $2 AND v.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [id, patientId],
  );
  return result.rows[0] as {
    id: string;
    patient_id: string;
    status: string;
    clinic_id: string;
    patient_added_by: string;
    patient_name: string;
    assigned_doctor_id: string | null;
    assigned_doctor_name: string | null;
  } | undefined;
}

async function findTriage(pool: Db, visitId: string) {
  const result = await pool.query(
    `SELECT t.*, d.name AS assigned_doctor_name,
            s.name AS started_by_name, c.name AS completed_by_name
     FROM patient_visit_triages t
     LEFT JOIN users d ON d.id = t.assigned_doctor_id
     LEFT JOIN users s ON s.id = t.started_by
     LEFT JOIN users c ON c.id = t.completed_by
     WHERE t.visit_id = $1`,
    [visitId],
  );
  return result.rows[0] ?? null;
}

async function listStatusHistory(pool: Db, visitId: string) {
  const result = await pool.query(
    `SELECT h.id, h.visit_id, h.from_status, h.to_status, h.changed_by, h.note, h.created_at,
            u.name AS changed_by_name
     FROM patient_visit_status_history h
     LEFT JOIN users u ON u.id = h.changed_by
     WHERE h.visit_id = $1
     ORDER BY h.created_at ASC`,
    [visitId],
  );
  return result.rows;
}

async function upsertTriage(
  db: Db,
  visitId: string,
  body: z.infer<typeof triageDraftSchema>,
  actorId: string,
  complete: boolean,
) {
  const existing = await db.query<{ id: string; started_by: string | null; started_at: string | null }>(
    "SELECT id, started_by, started_at FROM patient_visit_triages WHERE visit_id = $1",
    [visitId],
  );
  const allergies = JSON.stringify(body.allergies ?? []);
  const medications = JSON.stringify(body.medications ?? []);
  const relevantHistory = body.relevant_history ?? [];
  const relevantHistoryItems = JSON.stringify(body.relevant_history_items ?? []);
  const startedBy = existing.rows[0]?.started_by ?? actorId;
  const startedAt = existing.rows[0]?.started_at ?? new Date().toISOString();

  if (existing.rows[0]) {
    await db.query(
      `UPDATE patient_visit_triages SET
         chief_complaint = $2,
         temperature_c = $3,
         pulse = $4,
         respiratory_rate = $5,
         spo2 = $6,
         blood_pressure = $7,
         allergies = $8::jsonb,
         medications = $9::jsonb,
         relevant_history = $10::text[],
         relevant_history_items = $11::jsonb,
         relevant_history_other = NULL,
         initial_assessment = $12,
         initial_procedure = $17,
         triage_category = $13,
         assigned_doctor_id = $14::uuid,
         started_by = COALESCE(started_by, $15::uuid),
         started_at = COALESCE(started_at, now()),
         completed_by = CASE WHEN $16::boolean THEN $15::uuid ELSE completed_by END,
         completed_at = CASE WHEN $16::boolean THEN now() ELSE completed_at END,
         updated_at = now()
       WHERE visit_id = $1`,
      [
        visitId,
        body.chief_complaint ?? null,
        body.temperature_c ?? null,
        body.pulse ?? null,
        body.respiratory_rate ?? null,
        body.spo2 ?? null,
        body.blood_pressure ?? null,
        allergies,
        medications,
        relevantHistory,
        relevantHistoryItems,
        body.initial_assessment ?? null,
        body.triage_category ?? null,
        body.assigned_doctor_id ?? null,
        actorId,
        complete,
        body.initial_procedure ?? null,
      ],
    );
  } else {
    await db.query(
      `INSERT INTO patient_visit_triages (
         visit_id, chief_complaint, temperature_c, pulse, respiratory_rate, spo2, blood_pressure,
         allergies, medications, relevant_history, relevant_history_items, initial_assessment, initial_procedure,
         triage_category, assigned_doctor_id, started_by, started_at,
         completed_by, completed_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7,
         $8::jsonb, $9::jsonb, $10::text[], $11::jsonb, $12, $18,
         $13, $14::uuid, $15::uuid, $16::timestamptz,
         CASE WHEN $17::boolean THEN $15::uuid ELSE NULL::uuid END,
         CASE WHEN $17::boolean THEN now() ELSE NULL::timestamptz END
       )`,
      [
        visitId,
        body.chief_complaint ?? null,
        body.temperature_c ?? null,
        body.pulse ?? null,
        body.respiratory_rate ?? null,
        body.spo2 ?? null,
        body.blood_pressure ?? null,
        allergies,
        medications,
        relevantHistory,
        relevantHistoryItems,
        body.initial_assessment ?? null,
        body.triage_category ?? null,
        body.assigned_doctor_id ?? null,
        startedBy,
        startedAt,
        complete,
        body.initial_procedure ?? null,
      ],
    );
  }
  return findTriage(db, visitId);
}

function staffForClinicSql(role: "Doctor" | "Nurse") {
  return `u.deleted_at IS NULL
  AND u.is_active
  AND u.role = '${role}'
  AND (
    u.type = 'super-admin'
    OR EXISTS (
      SELECT 1
      FROM user_access_roles a
      JOIN access_roles r ON r.id = a.role_id AND r.deleted_at IS NULL
      JOIN access_role_permissions rp ON rp.role_id = r.id
      JOIN permissions p ON p.id = rp.permission_id AND p.clinic_scoped
      WHERE a.user_id = u.id
        AND (
          a.all_clinics
          OR EXISTS (
            SELECT 1 FROM user_access_role_clinics c
            WHERE c.assignment_id = a.id AND c.clinic_id = $1
          )
        )
    )
    OR EXISTS (
      SELECT 1
      FROM user_permission_grants g
      JOIN permissions p ON p.id = g.permission_id AND p.clinic_scoped
      WHERE g.user_id = u.id
        AND (
          g.all_clinics
          OR EXISTS (
            SELECT 1 FROM user_permission_grant_clinics c
            WHERE c.grant_id = g.id AND c.clinic_id = $1
          )
        )
    )
  )`;
}

export async function assertDoctorForClinic(pool: pg.Pool, doctorId: string, clinicId: string) {
  const result = await pool.query(
    `SELECT u.id
     FROM users u
     WHERE u.id = $2
       AND ${staffForClinicSql("Doctor")}`,
    [clinicId, doctorId],
  );
  if (!result.rows[0]) throw new ApplicationError(422, "unknown_doctor", "Choose a doctor for this clinic");
}

export async function assertNurseForClinic(pool: pg.Pool | pg.PoolClient, nurseId: string, clinicId: string) {
  const result = await pool.query(
    `SELECT u.id, u.name
     FROM users u
     WHERE u.id = $2
       AND ${staffForClinicSql("Nurse")}`,
    [clinicId, nurseId],
  );
  const row = result.rows[0] as { id: string; name: string } | undefined;
  if (!row) throw new ApplicationError(422, "unknown_nurse", "Choose a nurse for this clinic");
  return row;
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

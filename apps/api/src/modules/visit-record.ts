import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, parse } from "../http.js";
import { listVisitInvestigations } from "../investigation-helpers.js";
import { assertCan } from "../permissions.js";
import { fileUrl } from "../uploads.js";
import { changed, noteActivity } from "./activity.js";
import { loadSavedEncounter } from "./encounters.js";
import { findVisitByNumber } from "./patients.js";

/** Editable text of a visit report. Each save becomes a new version; the encounter is never changed. */
const reportContentSchema = z.object({
  chief_complaint: z.string().trim().max(4000),
  history_of_present_illness: z.string().trim().max(8000),
  past_history: z.string().trim().max(8000),
  examination: z.string().trim().max(8000),
  diagnosis: z.string().trim().max(4000),
  management_plan: z.string().trim().max(8000),
});

const reportSaveSchema = z.object({
  content: reportContentSchema,
  change_note: z.string().trim().min(3, "Say what was changed and why").max(500),
});

type ReportContent = z.infer<typeof reportContentSchema>;
type VisitRow = NonNullable<Awaited<ReturnType<typeof findVisitByNumber>>> & {
  id: string;
  status: string;
  patient_id: string;
  clinic_id: string;
  patient_added_by: string;
  assigned_doctor_id: string | null;
  created_at: string | Date;
  status_history?: Array<{ to_status: string; created_at: string | Date }>;
};

export function registerVisitRecord(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/visits/by-number/:visitNumber/record", { preHandler: authenticate }, async (request) => {
    const visit = await loadVisit(pool, request);
    return buildRecord(pool, request, visit);
  });

  app.post("/api/visits/by-number/:visitNumber/report", { preHandler: authenticate }, async (request) => {
    const visit = await loadVisit(pool, request);
    const doctorId = await treatingDoctorId(pool, visit);
    if (!canEditReport(request, doctorId)) {
      throw new ApplicationError(403, "forbidden", "Only the treating doctor or an admin can edit this report");
    }
    const encounter = await loadSavedEncounter(pool, visit);
    if (!encounter?.finished) throw new ApplicationError(422, "encounter_open", "The report can be edited once the encounter is finished");
    const body = parse(reportSaveSchema, request.body);
    const previous = await latestVersion(pool, visit.id);
    const result = await pool.query<{ version: number }>(
      `INSERT INTO visit_report_versions (visit_id, version, content, change_note, edited_by)
       VALUES ($1, COALESCE((SELECT max(version) FROM visit_report_versions WHERE visit_id = $1), 0) + 1, $2::jsonb, $3, $4)
       RETURNING version`,
      [visit.id, JSON.stringify(body.content), body.change_note, request.user.sub],
    );
    const before = previous?.content ?? baseContent(encounter.encounter as EncounterLike);
    noteActivity(request, {
      entity: "patient",
      entityId: visit.patient_id,
      summary: `Edited the medical report for visit ${(visit as { visit_number?: string }).visit_number ?? ""} (version ${result.rows[0]?.version})`,
      changes: [
        changed("Chief complaint", before.chief_complaint, body.content.chief_complaint),
        changed("History of present illness", before.history_of_present_illness, body.content.history_of_present_illness),
        changed("Past medical & surgical history", before.past_history, body.content.past_history),
        changed("Examination", before.examination, body.content.examination),
        changed("Diagnosis", before.diagnosis, body.content.diagnosis),
        changed("Management plan", before.management_plan, body.content.management_plan),
        changed("Reason", null, body.change_note),
      ].filter((item) => item !== null),
    });
    return buildRecord(pool, request, visit);
  });
}

async function loadVisit(pool: pg.Pool, request: FastifyRequest) {
  const { visitNumber } = request.params as { visitNumber: string };
  const visit = await findVisitByNumber(pool, visitNumber) as VisitRow | undefined;
  if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
  await assertCan(pool, request, { resource: "visit", action: "view", ownerId: visit.patient_added_by, clinicId: visit.clinic_id });
  return visit;
}

async function treatingDoctorId(pool: pg.Pool, visit: VisitRow) {
  const result = await pool.query<{ finished_by: string | null }>("SELECT finished_by FROM patient_visit_encounters WHERE visit_id = $1", [visit.id]);
  return result.rows[0]?.finished_by ?? visit.assigned_doctor_id ?? null;
}

function canEditReport(request: FastifyRequest, doctorId: string | null) {
  if (request.user.type === "super-admin" || request.user.type === "admin") return true;
  return request.user.role === "Doctor" && doctorId === request.user.sub;
}

async function buildRecord(pool: pg.Pool, request: FastifyRequest, visit: VisitRow) {
  const [patient, encounter, investigations, siblings, clinic, triage, versions] = await Promise.all([
    pool.query(
      `SELECT name, mrn, gender, birthdate::text AS birthdate, nationality FROM patients WHERE id = $1`,
      [visit.patient_id],
    ),
    loadSavedEncounter(pool, visit),
    listVisitInvestigations(pool, visit.id),
    pool.query<{ visit_number: string; created_at: Date; status: string }>(
      `SELECT visit_number, created_at, status FROM patient_visits
       WHERE patient_id = $1 AND deleted_at IS NULL
       ORDER BY created_at ASC`,
      [visit.patient_id],
    ),
    pool.query(
      `SELECT c.name, c.phone, c.alt_phone, c.email, c.website, c.address, h.name AS hotel_name,
              h.location->>'city' AS city, h.location->>'area' AS area
       FROM clinics c JOIN hotels h ON h.id = c.hotel_id WHERE c.id = $1`,
      [visit.clinic_id],
    ),
    pool.query(
      `SELECT temperature_c, pulse, respiratory_rate, spo2, blood_pressure, completed_at
       FROM patient_visit_triages WHERE visit_id = $1`,
      [visit.id],
    ),
    pool.query<{ version: number; content: ReportContent; change_note: string; created_at: Date; edited_by_name: string }>(
      `SELECT r.version, r.content, r.change_note, r.created_at, u.name AS edited_by_name
       FROM visit_report_versions r JOIN users u ON u.id = r.edited_by
       WHERE r.visit_id = $1 ORDER BY r.version DESC`,
      [visit.id],
    ),
  ]);

  const doctorId = await treatingDoctorId(pool, visit);
  const doctor = doctorId
    ? (await pool.query<{ id: string; name: string; specialty: string; syndicate_number: string; signature_path: string | null }>(
      "SELECT id, name, specialty, syndicate_number, signature_path FROM users WHERE id = $1",
      [doctorId],
    )).rows[0] ?? null
    : null;
  const finishedRow = (await pool.query<{ finished_at: Date | null }>("SELECT finished_at FROM patient_visit_encounters WHERE visit_id = $1", [visit.id])).rows[0];

  const history = [...(visit.status_history ?? [])].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at));
  const closedAt = history.find((event) => event.to_status === "encounter_complete" || event.to_status === "referred")?.created_at ?? null;
  // Completion = the visit was closed; before that, fall back to when the doctor finished the encounter.
  const completedAt = closedAt ?? finishedRow?.finished_at ?? null;
  const leftAt = [...history].reverse().find((event) => event.to_status === "patient_left")?.created_at ?? null;
  const wasReferred = visit.status === "referred" || history.some((event) => event.to_status === "referred");
  const outcome = visit.status === "patient_left" ? "left" : wasReferred ? "referred" : closedAt ? "in_clinic" : "open";
  const endedAt = leftAt ?? completedAt;

  const index = siblings.rows.findIndex((row) => row.visit_number === (visit as { visit_number?: string }).visit_number);
  const latest = versions.rows[0] ?? null;

  return {
    visit,
    patient: patient.rows[0] ?? null,
    clinic: clinic.rows[0] ?? null,
    doctor: doctor
      ? { id: doctor.id, name: doctor.name, specialty: doctor.specialty, syndicate_number: doctor.syndicate_number, signature_url: fileUrl(doctor.signature_path) }
      : null,
    timeline: {
      registered_at: iso(visit.created_at),
      completed_at: iso(completedAt),
      left_at: iso(leftAt),
      ended_at: iso(endedAt),
      outcome,
    },
    encounter: encounter?.encounter ?? null,
    encounter_finished: Boolean(encounter?.finished),
    triage_vitals: triage.rows[0] ?? null,
    investigations,
    report: {
      // null = no edits yet; the screens build the text from the encounter.
      content: latest?.content ?? null,
      version: latest?.version ?? 0,
      versions: versions.rows.map((row) => ({
        version: row.version,
        change_note: row.change_note,
        edited_by_name: row.edited_by_name,
        created_at: iso(row.created_at),
      })),
      can_edit: Boolean(encounter?.finished) && canEditReport(request, doctorId),
    },
    navigation: {
      index: index < 0 ? 0 : index,
      total: siblings.rows.length,
      visits: siblings.rows.map((row) => ({ visit_number: row.visit_number, created_at: iso(row.created_at), status: row.status })),
    },
  };
}

async function latestVersion(pool: pg.Pool, visitId: string) {
  const result = await pool.query<{ content: ReportContent }>(
    "SELECT content FROM visit_report_versions WHERE visit_id = $1 ORDER BY version DESC LIMIT 1",
    [visitId],
  );
  return result.rows[0] ?? null;
}

type EncounterLike = {
  chief_complaint?: string;
  history_of_present_illness?: string;
  past_history?: string;
  provisional_diagnoses?: Array<{ title?: string; code?: string }>;
  provisional_diagnosis?: string;
  management_plan?: string;
  examination?: { findings?: string };
};

/** Plain-text starting point used for the activity diff when no version exists yet. */
function baseContent(encounter: EncounterLike): ReportContent {
  const diagnoses = (encounter.provisional_diagnoses ?? []).map((item) => [item.title, item.code ? `(${item.code})` : ""].filter(Boolean).join(" ")).filter(Boolean);
  return {
    chief_complaint: encounter.chief_complaint ?? "",
    history_of_present_illness: encounter.history_of_present_illness ?? "",
    past_history: encounter.past_history ?? "",
    examination: encounter.examination?.findings ?? "",
    diagnosis: diagnoses.join("\n") || encounter.provisional_diagnosis || "",
    management_plan: encounter.management_plan ?? "",
  };
}

function iso(value: string | Date | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

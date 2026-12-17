import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, parse } from "../http.js";
import {
  assertCan,
  assertPatientCan,
  assertVisitClinic,
  can,
  canList,
  loadAccess,
  patientViewWhere,
  visitViewWhere,
  workspaceClinicOptionsWhere,
  type Access,
} from "../permissions.js";
import { changed, noteActivity } from "./activity.js";
import { nationalities } from "./nationalities.js";
import { investigationPhaseSql } from "../investigation-helpers.js";
import { fileUrl, removeUpload, saveVisitDocument, uploadsRoot } from "../uploads.js";
import { stat } from "node:fs/promises";
import path from "node:path";

const genders = ["male", "female"] as const;
const visitStatuses = ["scheduled", "checked_in", "cancelled", "rescheduled", "no_show", "waiting_for_triage", "triage_in_progress", "to_doctor", "consultation_in_progress", "seen", "waiting_for_investigation", "under_nursing_care", "encounter_complete", "referred", "pending_payment", "patient_left"] as const;
const appointmentParkedStatuses = new Set(["scheduled", "cancelled", "rescheduled", "no_show"]);
const visitTypes = ["new", "follow-up"] as const;
const visitSorts = ["created_at", "updated_at"] as const;
const contactMethods = ["phone", "email", "whatsapp"] as const;
const relationships = ["spouse", "son", "daughter", "father", "mother", "cousin", "grandfather", "grandmother", "girlfriend", "boyfriend"] as const;
const visitDocumentTypes = [
  "patient_personal_information_form",
  "gdpr_form",
  "patient_satisfaction_form",
  "travel_voucher",
  "flight_ticket",
  "claim_form",
  "refusal_of_treatment_hospital_referral",
] as const;
const requiredVisitDocuments = ["patient_personal_information_form", "gdpr_form"] as const;

const patientSchema = z.object({
  name: z.string().trim().min(1),
  birthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a birth date"),
  nationality: z.enum(nationalities),
  gender: z.enum(genders),
  identity_number: z.string().trim().min(1),
  email: z.union([z.string().trim().email(), z.literal("")]).optional().transform((value) => (value ? value.toLowerCase() : null)),
  phone_number: z.string().trim().optional().transform((value) => (value ? value : null)),
  alternative_phone_number: z.string().trim().optional().transform((value) => (value ? value : null)),
  home_address: z.string().trim().optional().transform((value) => (value ? value : null)),
});

const visitBodySchema = z.object({
  preferred_contact_method: z.union([z.enum(contactMethods), z.literal("")]).optional().transform((value) => value || null),
  emergency_contact_name: z.string().trim().optional().transform((value) => (value ? value : null)),
  emergency_contact_phone: z.string().trim().optional().transform((value) => (value ? value : null)),
  emergency_contact_relationship: z.union([z.enum(relationships), z.literal("")]).optional().transform((value) => value || null),
  hotel_checkin_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a check-in date"), z.literal("")]).optional().transform((value) => (value ? value : null)),
  hotel_checkout_date: z.string().trim().optional().transform((value) => (value ? value : null)),
  hotel_room_no: z.string().trim().min(1, "Enter the hotel room number"),
  clinic_id: z.string().uuid(),
  visit_type: z.enum(visitTypes).optional(),
  professional_service_id: z.string().uuid({ error: "Choose a visit type" }),
}).superRefine((value, context) => {
  if (value.hotel_checkout_date && !/^\d{4}-\d{2}-\d{2}$/.test(value.hotel_checkout_date)) {
    context.addIssue({ code: "custom", message: "Choose a check-out date", path: ["hotel_checkout_date"] });
  }
  if (value.hotel_checkin_date && value.hotel_checkout_date && value.hotel_checkout_date < value.hotel_checkin_date) {
    context.addIssue({ code: "custom", message: "Check-out must be on or after check-in", path: ["hotel_checkout_date"] });
  }
});

const visitSchema = visitBodySchema.extend({
  passport_number: z.string().trim(),
});

const registerSchema = z.object({
  identity_number: z.string().trim().optional().transform((value) => (value ? value : null)),
  patient_id: z.string().uuid().optional(),
  patient: patientSchema.omit({ identity_number: true }).optional(),
  patient_contact: z.object({
    email: z.union([z.string().trim().email(), z.literal("")]).optional().transform((value) => (value ? value.toLowerCase() : null)),
    phone_number: z.string().trim().optional().transform((value) => (value ? value : null)),
  }).optional(),
  visit: visitSchema,
}).superRefine((value, context) => {
  if (!value.patient_id && !value.patient) {
    context.addIssue({ code: "custom", message: "Patient details are required for a new registration", path: ["patient"] });
  }
});

const patientColumns = `p.id, p.name, p.mrn, p.birthdate::text AS birthdate, p.nationality, p.gender,
  p.added_by, u.name AS added_by_name, p.identity_number, p.email, p.phone_number, p.alternative_phone_number, p.home_address,
  p.created_at, p.updated_at, p.deleted_at`;

const visitColumns = `v.id, v.visit_number, v.patient_id, v.passport_number, v.preferred_contact_method,
  v.emergency_contact_name, v.emergency_contact_phone, v.emergency_contact_relationship,
  v.hotel_checkin_date::text AS hotel_checkin_date, v.hotel_checkout_date::text AS hotel_checkout_date,
  v.hotel_room_no, v.visit_type, v.currency, v.professional_service_id, ps.name AS professional_service_name, ps.code AS professional_service_code,
  p.nationality AS patient_nationality,
  v.clinic_id, c.name AS clinic_name, h.name AS hotel_name,
  v.status, v.monitoring_status, ${investigationPhaseSql("v")} AS investigation_phase, v.status_changed_at, v.assigned_doctor_id, d.name AS assigned_doctor_name,
  v.assigned_nurse_id, (SELECT n.name FROM users n WHERE n.id = v.assigned_nurse_id) AS assigned_nurse_name,
  v.scheduled_at, v.appointment_number, v.appointment_notify,
  EXTRACT(YEAR FROM age((v.created_at AT TIME ZONE 'UTC')::date, p.birthdate))::int AS patient_age_at_visit,
  v.referral_note, v.referred_at, v.referred_hospital_id,
  (SELECT rh.name FROM hospitals rh WHERE rh.id = v.referred_hospital_id) AS referred_hospital_name,
  (SELECT rh.phone FROM hospitals rh WHERE rh.id = v.referred_hospital_id) AS referred_hospital_phone,
  v.created_at, v.updated_at, v.deleted_at`;

export function registerPatients(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/nationalities", { preHandler: authenticate }, async () => nationalities);

  app.get("/api/patients/lookup", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    const canLookup = canList(access, "patient") || can(access, request.user.sub, { resource: "visit", action: "create" });
    if (!canLookup) throw new ApplicationError(403, "forbidden", "You cannot look up patients");
    const source = request.query as { q?: string; identity?: string };
    const q = (typeof source.q === "string" ? source.q : typeof source.identity === "string" ? source.identity : "").trim();
    if (q.length < 2) return { matches: [] };
    if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
    return { matches: await searchPatientsForRegister(pool, access, request.user.sub, q) };
  });

  app.get("/api/patients/match", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    const canLookup = canList(access, "patient") || can(access, request.user.sub, { resource: "visit", action: "create" });
    if (!canLookup) throw new ApplicationError(403, "forbidden", "You cannot look up patients");
    const source = request.query as Record<string, unknown>;
    const text = (key: string) => (typeof source[key] === "string" ? source[key] : "");
    return {
      matches: await matchPatientsForRegister(pool, access, request.user.sub, {
        name: text("name"),
        gender: text("gender"),
        phone: text("phone"),
        nationality: text("nationality"),
        birthdate: text("birthdate"),
        passport: text("passport"),
      }),
    };
  });

  app.get("/api/visits/by-number/:visitNumber", { preHandler: authenticate }, async (request) => {
    const { visitNumber } = request.params as { visitNumber: string };
    const visit = await findVisitByNumber(pool, visitNumber);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertCan(pool, request, {
      resource: "visit",
      action: "view",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    });
    return visit;
  });

  app.get("/api/visits", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "visit")) throw new ApplicationError(403, "forbidden", "You cannot view visits");
    const query = readVisitListQuery(request.query);
    const scope = visitViewWhere(access, request.user.sub);
    const values: unknown[] = [...scope.params];
    const clauses = [`v.deleted_at IS NULL`, `p.deleted_at IS NULL`, scope.sql];
    if (query.clinicId) {
      values.push(query.clinicId);
      clauses.push(`v.clinic_id = $${values.length}`);
    }
    if (query.status === "under_nursing_care") {
      clauses.push(`(v.status = 'under_nursing_care' OR (v.status = 'waiting_for_investigation' AND v.monitoring_status = 'in_progress'))`);
    } else if (query.status) {
      values.push(query.status);
      clauses.push(`v.status = $${values.length}`);
    }
    if (query.visitType) {
      values.push(query.visitType);
      clauses.push(`v.visit_type = $${values.length}`);
    }
    if (query.professionalServiceId) {
      values.push(query.professionalServiceId);
      clauses.push(`v.professional_service_id = $${values.length}`);
    }
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      values.push(pattern, pattern, pattern, pattern, pattern, pattern);
      const start = values.length - 5;
      clauses.push(`(
        p.name ILIKE $${start} ESCAPE '\\'
        OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
        OR v.passport_number ILIKE $${start + 2} ESCAPE '\\'
        OR c.name ILIKE $${start + 3} ESCAPE '\\'
        OR h.name ILIKE $${start + 4} ESCAPE '\\'
        OR v.hotel_room_no ILIKE $${start + 5} ESCAPE '\\'
      )`);
    }
    const where = `WHERE ${clauses.join(" AND ")}`;
    const from = `
      FROM patient_visits v
      JOIN clinics c ON c.id = v.clinic_id
      JOIN hotels h ON h.id = c.hotel_id
      JOIN patients p ON p.id = v.patient_id
      JOIN users u ON u.id = p.added_by
      LEFT JOIN users d ON d.id = v.assigned_doctor_id
      LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
      ${where}`;
    const counted = await pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, values);
    const total = counted.rows[0]?.total ?? 0;
    const pages = Math.max(1, Math.ceil(total / query.pageSize));
    const page = Math.min(query.page, pages);
    const result = await pool.query(
      `SELECT ${visitColumns}, p.name AS patient_name, p.mrn AS patient_mrn, p.added_by AS patient_added_by
       ${from}
       ORDER BY v.${query.sort} ${query.dir}
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, query.pageSize, (page - 1) * query.pageSize],
    );
    return { items: result.rows, total, page, page_size: query.pageSize };
  });

  app.get("/api/registrar/dashboard", { preHandler: authenticate }, async (request) => {
    if (!canSeeRegistrarDashboard(request.user)) {
      throw new ApplicationError(403, "forbidden", "You cannot view the registrar dashboard");
    }
    const access = await loadAccess(pool, request.user);
    const query = readRegistrarDashboardQuery(request.query);
    const today = utcCalendarDay();
    const from = query.from ?? today;
    const to = query.to ?? today;
    const workspace = workspaceClinicOptionsWhere(access);
    if (!access.bypass && (!workspace || !workspace.allClinics && workspace.sql === "FALSE")) {
      return emptyRegistrarDashboard(from, to);
    }
    const values: unknown[] = [from, to];
    const clauses = [
      `v.deleted_at IS NULL`,
      `p.deleted_at IS NULL`,
      `(v.created_at AT TIME ZONE 'UTC')::date BETWEEN $1::date AND $2::date`,
    ];
    if (!access.bypass && workspace && !workspace.allClinics) {
      const clinicIds = workspace.params[0];
      const allowed = Array.isArray(clinicIds) ? clinicIds.map(String) : [];
      if (query.clinicId && !allowed.includes(query.clinicId)) {
        throw new ApplicationError(403, "forbidden", "You cannot view that clinic");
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
    const result = await pool.query<RegistrarDashboardRow>(
      `SELECT v.id, v.visit_number, v.patient_id, v.status, v.visit_type, v.created_at, v.status_changed_at,
              v.passport_number, v.hotel_room_no, ho.name AS hotel_name,
              ps.name AS professional_service_name, ps.code AS professional_service_code,
              (SELECT rh.name FROM hospitals rh WHERE rh.id = v.referred_hospital_id) AS referred_hospital_name,
              p.name AS patient_name, p.mrn AS patient_mrn, p.gender AS patient_gender,
              EXTRACT(YEAR FROM age((v.created_at AT TIME ZONE 'UTC')::date, p.birthdate))::int AS patient_age,
              d.name AS assigned_doctor_name,
              ${investigationPhaseSql("v")} AS investigation_phase,
              hist.was_complete, hist.was_referred, hist.completed_at
       FROM patient_visits v
       JOIN patients p ON p.id = v.patient_id
       LEFT JOIN clinics c ON c.id = v.clinic_id
       LEFT JOIN hotels ho ON ho.id = c.hotel_id
       LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
       LEFT JOIN users d ON d.id = v.assigned_doctor_id
       LEFT JOIN LATERAL (
         SELECT bool_or(h.to_status IN ('encounter_complete', 'referred')) AS was_complete,
                bool_or(h.to_status = 'referred') AS was_referred,
                min(h.created_at) FILTER (WHERE h.to_status IN ('encounter_complete', 'referred')) AS completed_at
         FROM patient_visit_status_history h
         WHERE h.visit_id = v.id
       ) hist ON true
       WHERE ${clauses.join(" AND ")}
       ORDER BY v.created_at ASC`,
      values,
    );
    // Same-length period just before the range, for the "vs yesterday" trend on Registered.
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    const previousTo = shiftCalendarDay(from, -1);
    const previousFrom = shiftCalendarDay(from, -days);
    const previous = await pool.query<{ count: string }>(
      `SELECT count(*) FROM patient_visits v JOIN patients p ON p.id = v.patient_id WHERE ${clauses.join(" AND ")}`,
      [previousFrom, previousTo, ...values.slice(2)],
    );
    return {
      ...presentRegistrarDashboard(from, to, result.rows, query),
      previous: { from: previousFrom, to: previousTo, registered: Number(previous.rows[0]?.count ?? 0) },
    };
  });

  app.post("/api/patients/register", { preHandler: authenticate }, async (request, reply) => {
    const body = parse(registerSchema, request.body);
    const identity = body.identity_number ?? (body.visit.passport_number.trim() || null);
    await assertClinicExists(pool, body.visit.clinic_id);
    const access = await loadAccess(pool, request.user);

    if (body.patient_id) {
      const patient = await findPatient(pool, body.patient_id);
      if (!patient) throw new ApplicationError(404, "not_found", "Patient was not found");
      await assertVisitClinic(access, request.user.sub, ["create"], body.visit.clinic_id, patient.added_by);
      if (body.patient_contact) {
        await pool.query(
          `UPDATE patients
           SET email = $2, phone_number = $3, updated_at = now()
           WHERE id = $1 AND deleted_at IS NULL`,
          [patient.id, body.patient_contact.email, body.patient_contact.phone_number],
        );
      }
      const { passport_number, ...visitBody } = body.visit;
      const visitId = await insertVisit(pool, patient.id, passport_number, visitBody, request.user.sub);
      const visit = await findVisit(pool, patient.id, visitId);
      const refreshed = await findPatient(pool, patient.id);
      const visits = canList(access, "visit") ? await listVisits(pool, patient.id, visitViewWhere(access, request.user.sub)) : [];
      return reply.status(201).send({ patient: { ...refreshed, visits }, visit });
    }

    await assertCan(pool, request, { resource: "patient", action: "create" });
    await assertVisitClinic(access, request.user.sub, ["create"], body.visit.clinic_id);
    if (!body.patient) throw new ApplicationError(422, "patient_required", "Patient details are required for a new registration");
    assertBirthdate(body.patient.birthdate);
    if (identity) {
      const existing = await findPatientByIdentity(pool, identity);
      if (existing) throw new ApplicationError(409, "identity_taken", "A patient with this passport or national ID already exists");
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const mrn = await nextMrn(client);
      const created = await client.query(
        `INSERT INTO patients (name, mrn, birthdate, nationality, gender, added_by, identity_number, email, phone_number, alternative_phone_number, home_address)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id`,
        [
          body.patient.name, mrn, body.patient.birthdate, body.patient.nationality, body.patient.gender, request.user.sub, identity,
          body.patient.email, body.patient.phone_number, body.patient.alternative_phone_number, body.patient.home_address,
        ],
      );
      const patientId = created.rows[0]?.id as string;
      const { passport_number, ...visitBody } = body.visit;
      const visitId = await insertVisit(client, patientId, passport_number, visitBody, request.user.sub);
      await client.query("COMMIT");
      const patient = await findPatient(pool, patientId);
      const visit = await findVisit(pool, patientId, visitId);
      const visits = canList(access, "visit") ? await listVisits(pool, patientId, visitViewWhere(access, request.user.sub)) : [];
      return reply.status(201).send({ patient: { ...patient, visits }, visit });
    } catch (error) {
      await client.query("ROLLBACK");
      if (isUnique(error)) throw new ApplicationError(409, "identity_taken", "A patient with this passport or national ID already exists");
      throw error;
    } finally {
      client.release();
    }
  });

  app.get("/api/patients", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "patient")) throw new ApplicationError(403, "forbidden", "You cannot view patients");
    const query = readPatientListQuery(request.query);
    const scope = patientViewWhere(access, request.user.sub);
    const values: unknown[] = [...scope.params];
    const clauses = [`p.deleted_at IS NULL`, scope.sql];
    if (query.clinicId) {
      values.push(query.clinicId);
      clauses.push(`EXISTS (
        SELECT 1 FROM patient_visits v
        WHERE v.patient_id = p.id AND v.deleted_at IS NULL AND v.clinic_id = $${values.length}
      )`);
    }
    if (query.gender) {
      values.push(query.gender);
      clauses.push(`p.gender = $${values.length}`);
    }
    if (query.nationality) {
      values.push(query.nationality);
      clauses.push(`p.nationality = $${values.length}`);
    }
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      values.push(pattern, pattern, pattern, pattern, pattern);
      const start = values.length - 4;
      clauses.push(`(
        p.name ILIKE $${start} ESCAPE '\\'
        OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
        OR COALESCE(p.identity_number, '') ILIKE $${start + 2} ESCAPE '\\'
        OR COALESCE(p.email, '') ILIKE $${start + 3} ESCAPE '\\'
        OR COALESCE(p.phone_number, '') ILIKE $${start + 4} ESCAPE '\\'
      )`);
    }
    const where = `WHERE ${clauses.join(" AND ")}`;
    const from = `FROM patients p JOIN users u ON u.id = p.added_by ${where}`;
    const counted = await pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}`, values);
    const total = counted.rows[0]?.total ?? 0;
    // Same patient filters as the list, counting visit rows (clinic scopes the visits themselves).
    const visitFilterValues: unknown[] = [...scope.params];
    const visitPatientClauses = [`p.deleted_at IS NULL`, scope.sql, `v.deleted_at IS NULL`];
    if (query.gender) {
      visitFilterValues.push(query.gender);
      visitPatientClauses.push(`p.gender = $${visitFilterValues.length}`);
    }
    if (query.nationality) {
      visitFilterValues.push(query.nationality);
      visitPatientClauses.push(`p.nationality = $${visitFilterValues.length}`);
    }
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      visitFilterValues.push(pattern, pattern, pattern, pattern, pattern);
      const start = visitFilterValues.length - 4;
      visitPatientClauses.push(`(
        p.name ILIKE $${start} ESCAPE '\\'
        OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
        OR COALESCE(p.identity_number, '') ILIKE $${start + 2} ESCAPE '\\'
        OR COALESCE(p.email, '') ILIKE $${start + 3} ESCAPE '\\'
        OR COALESCE(p.phone_number, '') ILIKE $${start + 4} ESCAPE '\\'
      )`);
    }
    if (query.clinicId) {
      visitFilterValues.push(query.clinicId);
      visitPatientClauses.push(`v.clinic_id = $${visitFilterValues.length}`);
    }
    const visitsCounted = await pool.query<{ total_visits: number }>(
      `SELECT count(*)::int AS total_visits
       FROM patient_visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN users u ON u.id = p.added_by
       WHERE ${visitPatientClauses.join(" AND ")}`,
      visitFilterValues,
    );
    const totalVisits = visitsCounted.rows[0]?.total_visits ?? 0;
    const pages = Math.max(1, Math.ceil(total / query.pageSize));
    const page = Math.min(query.page, pages);
    const result = await pool.query(
      `SELECT ${patientColumns},
              (
                SELECT count(*)::int FROM patient_visits v
                WHERE v.patient_id = p.id AND v.deleted_at IS NULL
              ) AS visit_count
       ${from}
       ORDER BY p.created_at DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, query.pageSize, (page - 1) * query.pageSize],
    );
    return { items: result.rows, total, total_visits: totalVisits, page, page_size: query.pageSize };
  });

  app.get("/api/patients/by-mrn/:mrn", { preHandler: authenticate }, async (request) => {
    const { mrn } = request.params as { mrn: string };
    const patient = await findPatientByMrn(pool, mrn);
    if (!patient) throw new ApplicationError(404, "not_found", "Patient was not found");
    await assertPatientCan(pool, request, { action: "view", ownerId: patient.added_by, patientId: patient.id });
    const access = await loadAccess(pool, request.user);
    const visits = canList(access, "visit") ? await listVisits(pool, patient.id, visitViewWhere(access, request.user.sub)) : [];
    return { ...patient, visits };
  });

  app.get("/api/patients/:id", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    const patient = await findPatient(pool, id);
    if (!patient) throw new ApplicationError(404, "not_found", "Patient was not found");
    await assertPatientCan(pool, request, { action: "view", ownerId: patient.added_by, patientId: id });
    const access = await loadAccess(pool, request.user);
    const visits = canList(access, "visit") ? await listVisits(pool, id, visitViewWhere(access, request.user.sub)) : [];
    return { ...patient, visits };
  });

  app.post("/api/patients", { preHandler: authenticate }, async (request, reply) => {
    await assertCan(pool, request, { resource: "patient", action: "create" });
    const body = parse(patientSchema, request.body);
    assertBirthdate(body.birthdate);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const mrn = await nextMrn(client);
      const result = await client.query(
        `INSERT INTO patients (name, mrn, birthdate, nationality, gender, added_by, identity_number, email, phone_number, alternative_phone_number, home_address)
         VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, name, mrn, birthdate::text AS birthdate, nationality, gender, added_by, identity_number, email, phone_number, alternative_phone_number, home_address, created_at, updated_at, deleted_at`,
        [body.name, mrn, body.birthdate, body.nationality, body.gender, request.user.sub, body.identity_number, body.email, body.phone_number, body.alternative_phone_number, body.home_address],
      );
      await client.query("COMMIT");
      const row = result.rows[0] as { added_by: string };
      return reply.status(201).send({ ...row, added_by_name: await actorName(pool, request.user.sub), visit_count: 0, visits: [] });
    } catch (error) {
      await client.query("ROLLBACK");
      if (isUnique(error)) throw new ApplicationError(409, "identity_taken", "A patient with this passport or national ID already exists");
      throw error;
    } finally {
      client.release();
    }
  });

  app.patch("/api/patients/:id", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    const body = parse(patientSchema, request.body);
    assertBirthdate(body.birthdate);
    const current = await pool.query<{
      added_by: string;
      name: string;
      birthdate: string;
      nationality: string;
      gender: string;
      identity_number: string | null;
      email: string | null;
      phone_number: string | null;
      alternative_phone_number: string | null;
      home_address: string | null;
    }>(
      `SELECT added_by, name, birthdate::text AS birthdate, nationality, gender, identity_number, email, phone_number, alternative_phone_number, home_address
       FROM patients WHERE id = $1 AND deleted_at IS NULL`,
      [id],
    );
    const previous = current.rows[0];
    if (!previous) throw new ApplicationError(404, "not_found", "Patient was not found");
    await assertPatientCan(pool, request, { action: "update", ownerId: previous.added_by, patientId: id });
    try {
      const result = await pool.query(
        `UPDATE patients
         SET name = $2, birthdate = $3::date, nationality = $4, gender = $5, identity_number = $6,
             email = $7, phone_number = $8, alternative_phone_number = $9, home_address = $10, updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id, name, mrn, birthdate::text AS birthdate, nationality, gender, added_by, identity_number, email, phone_number, alternative_phone_number, home_address, created_at, updated_at, deleted_at`,
        [id, body.name, body.birthdate, body.nationality, body.gender, body.identity_number, body.email, body.phone_number, body.alternative_phone_number, body.home_address],
      );
      noteActivity(request, {
        changes: [
          changed("Name", previous.name, body.name),
          changed("Birth date", previous.birthdate, body.birthdate),
          changed("Nationality", previous.nationality, body.nationality),
          changed("Biological Gender", titleCase(previous.gender), titleCase(body.gender)),
          changed("Passport / National ID", previous.identity_number ?? "", body.identity_number),
          changed("Email", previous.email ?? "", body.email ?? ""),
          changed("Phone", previous.phone_number ?? "", body.phone_number ?? ""),
          changed("Alternative phone", previous.alternative_phone_number ?? "", body.alternative_phone_number ?? ""),
          changed("Home address", previous.home_address ?? "", body.home_address ?? ""),
        ].filter((item) => item !== null),
      });
      const row = result.rows[0] as { added_by: string };
      const access = await loadAccess(pool, request.user);
      const visits = canList(access, "visit") ? await listVisits(pool, id, visitViewWhere(access, request.user.sub)) : [];
      return { ...row, added_by_name: await actorName(pool, row.added_by), visits };
    } catch (error) {
      if (isUnique(error)) throw new ApplicationError(409, "identity_taken", "A patient with this passport or national ID already exists");
      throw error;
    }
  });

  app.delete("/api/patients/:id", { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const current = await pool.query<{ added_by: string }>("SELECT added_by FROM patients WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (!current.rows[0]) throw new ApplicationError(404, "not_found", "Patient was not found");
    await assertPatientCan(pool, request, { action: "delete", ownerId: current.rows[0].added_by, patientId: id });
    const visits = await pool.query("SELECT id FROM patient_visits WHERE patient_id = $1 AND deleted_at IS NULL LIMIT 1", [id]);
    if ((visits.rowCount ?? 0) > 0) throw new ApplicationError(422, "patient_has_visits", "Remove every visit before deleting this patient");
    await pool.query("UPDATE patients SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL", [id]);
    return reply.status(204).send();
  });

  app.get("/api/patients/:id/visits", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    const patient = await findPatient(pool, id);
    if (!patient) throw new ApplicationError(404, "not_found", "Patient was not found");
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "visit")) throw new ApplicationError(403, "forbidden", "You cannot view visits");
    return listVisits(pool, id, visitViewWhere(access, request.user.sub));
  });

  /** Patient Master Index detail tabs: investigations, invoices, payments, documents. */
  app.get("/api/patients/:id/pmi", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    const patient = await findPatient(pool, id);
    if (!patient) throw new ApplicationError(404, "not_found", "Patient was not found");
    await assertPatientCan(pool, request, { action: "view", ownerId: patient.added_by, patientId: id });
    const access = await loadAccess(pool, request.user);
    const visitScope = shiftWhere(visitViewWhere(access, request.user.sub), 1);
    const invoiceScope = clinicResourceWhere(access, "invoice", "i", 2);
    const paymentScope = clinicResourceWhere(access, "payment", "i", 2);
    const canVisits = canList(access, "visit");
    const canInvoices = canList(access, "invoice");
    const canPayments = canList(access, "payment");

    const [investigations, invoices, payments, uploadedDocs, registrationDocs] = await Promise.all([
      canVisits
        ? pool.query(
            `SELECT i.id, i.name, i.code, i.category, i.priority, i.status, i.ordered_at, i.completed_at,
                    v.visit_number, v.id AS visit_id
             FROM patient_visit_investigations i
             JOIN patient_visits v ON v.id = i.visit_id
             JOIN patients p ON p.id = v.patient_id
             WHERE v.patient_id = $1 AND v.deleted_at IS NULL AND ${visitScope.sql}
             ORDER BY i.ordered_at DESC`,
            [id, ...visitScope.params],
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
      canInvoices
        ? pool.query(
            `SELECT i.id, i.invoice_number, i.status, i.currency, i.created_at, i.issued_at, i.written_off::float8 AS written_off,
                    v.visit_number, v.id AS visit_id,
                    (SELECT count(*)::int FROM invoice_visits iv WHERE iv.invoice_id = i.id AND iv.active) AS visits_linked,
                    (SELECT COALESCE(sum(round(l.quantity * l.unit_price, 2)), 0)::float8
                       FROM invoice_lines l WHERE l.invoice_id = i.id AND NOT l.excluded) AS total,
                    (SELECT COALESCE(sum(pmt.invoice_amount), 0)::float8
                       FROM invoice_payments pmt WHERE pmt.invoice_id = i.id AND pmt.status = 'recorded') AS paid
             FROM invoices i
             JOIN patient_visits v ON v.id = i.visit_id
             WHERE i.patient_id = $1 AND ${invoiceScope.sql}
             ORDER BY i.created_at DESC`,
            [id, ...invoiceScope.params],
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
      canPayments
        ? pool.query(
            `SELECT pmt.id, pmt.payment_number, pmt.amount::float8 AS amount, pmt.currency, pmt.method,
                    pmt.status, pmt.received_at, pmt.invoice_amount::float8 AS invoice_amount,
                    i.invoice_number, i.currency AS invoice_currency, v.visit_number, v.id AS visit_id
             FROM invoice_payments pmt
             JOIN invoices i ON i.id = pmt.invoice_id
             JOIN patient_visits v ON v.id = i.visit_id
             WHERE i.patient_id = $1 AND ${paymentScope.sql}
             ORDER BY pmt.received_at DESC`,
            [id, ...paymentScope.params],
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
      canVisits
        ? pool.query(
            `SELECT d.id, d.visit_id, v.visit_number, d.document_type, d.title, d.original_name, d.file_path, d.mime_type,
                    d.size_bytes, d.source, d.created_at, u.name AS uploaded_by_name, false AS registration
             FROM patient_documents d
             LEFT JOIN patient_visits v ON v.id = d.visit_id
             JOIN users u ON u.id = d.uploaded_by
             WHERE d.patient_id = $1 AND d.deleted_at IS NULL
             ORDER BY d.created_at DESC`,
            [id],
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
      canVisits
        ? pool.query(
            `SELECT d.id, d.visit_id, v.visit_number, d.document_type, d.original_name, d.file_path, d.mime_type, d.created_at
             FROM patient_visit_documents d
             JOIN patient_visits v ON v.id = d.visit_id
             JOIN patients p ON p.id = v.patient_id
             WHERE v.patient_id = $1 AND v.deleted_at IS NULL AND ${visitScope.sql}
             ORDER BY d.created_at DESC`,
            [id, ...visitScope.params],
          )
        : Promise.resolve({ rows: [] as Record<string, unknown>[] }),
    ]);

    const registrationLabels: Record<string, string> = {
      patient_personal_information_form: "Patient Personal Information Form",
      gdpr_form: "GDPR Form",
      patient_satisfaction_form: "Patient Satisfaction Form",
      travel_voucher: "Travel Voucher",
      flight_ticket: "Flight Ticket",
      claim_form: "Claim Form",
      refusal_of_treatment_hospital_referral: "Refusal of Treatment & Hospital Referral",
    };
    const registrationTypes: Record<string, string> = {
      patient_personal_information_form: "consent",
      gdpr_form: "consent",
      patient_satisfaction_form: "other",
      travel_voucher: "other",
      flight_ticket: "identification",
      claim_form: "insurance",
      refusal_of_treatment_hospital_referral: "referral",
    };

    const registrationItems = await Promise.all(
      registrationDocs.rows.map(async (row) => {
        const filePath = String(row.file_path);
        const size = await stat(path.join(uploadsRoot(), filePath)).then((info) => info.size).catch(() => 0);
        return {
          id: `registration:${row.id}`,
          visit_id: row.visit_id as string,
          visit_number: row.visit_number as string,
          document_type: registrationTypes[String(row.document_type)] ?? "other",
          title: registrationLabels[String(row.document_type)] ?? String(row.document_type),
          original_name: String(row.original_name),
          mime_type: String(row.mime_type),
          size_bytes: size,
          source: "upload" as const,
          created_at: row.created_at,
          uploaded_by_name: "Registration",
          registration: true,
          file_url: fileUrl(filePath),
        };
      }),
    );

    type PmiDocument = {
      id: unknown;
      visit_id: unknown;
      visit_number: unknown;
      document_type: unknown;
      title: unknown;
      original_name: unknown;
      mime_type: unknown;
      size_bytes: unknown;
      source: unknown;
      created_at: Date | string;
      uploaded_by_name: unknown;
      registration: boolean;
      file_url: string | null;
    };
    const documents: PmiDocument[] = [
      ...uploadedDocs.rows.map((row): PmiDocument => {
        const record = row as Record<string, unknown> & { file_path: string; created_at: Date | string };
        const { file_path, ...rest } = record;
        return {
          id: rest.id,
          visit_id: rest.visit_id,
          visit_number: rest.visit_number,
          document_type: rest.document_type,
          title: rest.title,
          original_name: rest.original_name,
          mime_type: rest.mime_type,
          size_bytes: rest.size_bytes,
          source: rest.source,
          created_at: rest.created_at,
          uploaded_by_name: rest.uploaded_by_name,
          registration: false,
          file_url: fileUrl(file_path),
        };
      }),
      ...registrationItems,
    ].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));

    const invoiceRows = invoices.rows.map((row) => {
      const status = String(row.status);
      const total = Number(row.total ?? 0);
      const paid = Number(row.paid ?? 0);
      const writtenOff = Number(row.written_off ?? 0);
      const outstanding = status === "void" ? 0 : Math.max(0, Math.round((total - paid - writtenOff) * 100) / 100);
      const paymentStatus = status === "draft" ? "draft"
        : status === "void" ? "void"
          : status === "settled" ? "settled"
            : paid >= total && total > 0 ? "paid"
              : paid > 0 ? "partially_paid"
                : "unpaid";
      return {
        id: row.id,
        invoice_number: row.invoice_number,
        visit_id: row.visit_id,
        visit_number: row.visit_number,
        visits_linked: Number(row.visits_linked ?? 1),
        currency: row.currency,
        status,
        payment_status: paymentStatus,
        total,
        paid,
        outstanding,
        created_at: row.created_at,
        issued_at: row.issued_at,
      };
    });

    const outstandingByCurrency = new Map<string, number>();
    for (const invoice of invoiceRows) {
      if (invoice.status === "void" || invoice.outstanding <= 0) continue;
      outstandingByCurrency.set(invoice.currency, Math.round(((outstandingByCurrency.get(invoice.currency) ?? 0) + invoice.outstanding) * 100) / 100);
    }

    return {
      can: { visits: canVisits, invoices: canInvoices, payments: canPayments, documents: canVisits },
      summary: {
        total_invoices: invoiceRows.filter((row) => row.status !== "void").length,
        outstanding: [...outstandingByCurrency.entries()].map(([currency, amount]) => ({ currency, amount })),
        investigation_count: investigations.rows.length,
        payment_count: payments.rows.length,
        document_count: documents.length,
      },
      investigations: investigations.rows,
      invoices: invoiceRows,
      payments: payments.rows,
      documents,
    };
  });

  app.get("/api/patients/:patientId/visits/:id", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const visit = await findVisit(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertCan(pool, request, {
      resource: "visit",
      action: "view",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    });
    return visit;
  });

  app.post("/api/patients/:patientId/visits/:id/documents/:documentType", { preHandler: authenticate }, async (request) => {
    const { patientId, id, documentType } = request.params as { patientId: string; id: string; documentType: string };
    if (!visitDocumentTypes.includes(documentType as (typeof visitDocumentTypes)[number])) {
      throw new ApplicationError(422, "unknown_document_type", "Unknown document type");
    }
    const visit = await findVisit(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    const access = await loadAccess(pool, request.user);
    const canManage = can(access, request.user.sub, {
      resource: "visit",
      action: "update",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    }) || can(access, request.user.sub, {
      resource: "visit",
      action: "create",
      clinicId: visit.clinic_id,
    });
    if (!canManage) throw new ApplicationError(403, "forbidden", "You do not have permission to do that");
    await assertVisitClinic(access, request.user.sub, ["create", "update"], visit.clinic_id, visit.patient_added_by);
    const file = await request.file();
    if (!file) throw new ApplicationError(422, "document_required", "Choose a file to upload");
    const previous = await pool.query<{ file_path: string }>(
      "SELECT file_path FROM patient_visit_documents WHERE visit_id = $1 AND document_type = $2",
      [id, documentType],
    );
    const saved = await saveVisitDocument(id, documentType, file, previous.rows[0]?.file_path);
    await pool.query(
      `INSERT INTO patient_visit_documents (visit_id, document_type, file_path, original_name, mime_type)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (visit_id, document_type) DO UPDATE
       SET file_path = EXCLUDED.file_path,
           original_name = EXCLUDED.original_name,
           mime_type = EXCLUDED.mime_type,
           updated_at = now()`,
      [id, documentType, saved.path, saved.originalName, saved.mimeType],
    );
    noteActivity(request, {
      summary: `Uploaded ${documentType.replaceAll("_", " ")} for a visit`,
      changes: [changed("Document", previous.rows[0] ? "Updated" : "Empty", saved.originalName)].filter((item) => item !== null),
    });
    return findVisit(pool, patientId, id);
  });

  app.delete("/api/patients/:patientId/visits/:id/documents/:documentType", { preHandler: authenticate }, async (request) => {
    const { patientId, id, documentType } = request.params as { patientId: string; id: string; documentType: string };
    if (!visitDocumentTypes.includes(documentType as (typeof visitDocumentTypes)[number])) {
      throw new ApplicationError(422, "unknown_document_type", "Unknown document type");
    }
    if (requiredVisitDocuments.includes(documentType as (typeof requiredVisitDocuments)[number])) {
      throw new ApplicationError(422, "document_required", "This document is required and cannot be removed");
    }
    const visit = await findVisit(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertCan(pool, request, {
      resource: "visit",
      action: "update",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    });
    const previous = await pool.query<{ file_path: string; original_name: string }>(
      "SELECT file_path, original_name FROM patient_visit_documents WHERE visit_id = $1 AND document_type = $2",
      [id, documentType],
    );
    if (!previous.rows[0]) throw new ApplicationError(404, "not_found", "Document was not found");
    await pool.query("DELETE FROM patient_visit_documents WHERE visit_id = $1 AND document_type = $2", [id, documentType]);
    await removeUpload(previous.rows[0].file_path);
    noteActivity(request, {
      summary: `Removed ${documentType.replaceAll("_", " ")} from a visit`,
      changes: [changed("Document", previous.rows[0].original_name, "Empty")].filter((item) => item !== null),
    });
    return findVisit(pool, patientId, id);
  });

  app.post("/api/patients/:id/visits", { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const patient = await findPatient(pool, id);
    if (!patient) throw new ApplicationError(404, "not_found", "Patient was not found");
    const body = parse(visitSchema, request.body);
    await assertClinicExists(pool, body.clinic_id);
    await assertProfessionalService(pool, body.professional_service_id);
    const access = await loadAccess(pool, request.user);
    await assertVisitClinic(access, request.user.sub, ["create"], body.clinic_id, patient.added_by);
    const { passport_number, ...visitBody } = body;
    const createdId = await insertVisit(pool, id, passport_number, visitBody, request.user.sub);
    return reply.status(201).send(await findVisit(pool, id, createdId));
  });

  app.patch("/api/patients/:patientId/visits/:id", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const body = parse(visitSchema, request.body);
    const previous = await findVisit(pool, patientId, id);
    if (!previous) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertClinicExists(pool, body.clinic_id);
    await assertProfessionalService(pool, body.professional_service_id);
    await assertCan(pool, request, {
      resource: "visit",
      action: "update",
      ownerId: previous.patient_added_by,
      clinicId: previous.clinic_id,
    });
    if (body.clinic_id !== previous.clinic_id) {
      await assertCan(pool, request, {
        resource: "visit",
        action: "update",
        ownerId: previous.patient_added_by,
        clinicId: body.clinic_id,
      });
    }
    await pool.query(
      `UPDATE patient_visits
       SET passport_number = $3, preferred_contact_method = $4, emergency_contact_name = $5, emergency_contact_phone = $6,
           emergency_contact_relationship = $7, hotel_checkin_date = $8::date, hotel_checkout_date = $9::date,
           hotel_room_no = $10, clinic_id = $11, visit_type = $12, professional_service_id = $13, updated_at = now()
       WHERE id = $1 AND patient_id = $2 AND deleted_at IS NULL`,
      [
        id, patientId, body.passport_number, body.preferred_contact_method, body.emergency_contact_name, body.emergency_contact_phone,
        body.emergency_contact_relationship, body.hotel_checkin_date, body.hotel_checkout_date, body.hotel_room_no, body.clinic_id, body.visit_type ?? previous.visit_type, body.professional_service_id,
      ],
    );
    const next = await findVisit(pool, patientId, id);
    if (!next) throw new ApplicationError(404, "not_found", "Visit was not found");
    noteActivity(request, {
      changes: [
        changed("Passport number", previous.passport_number, body.passport_number),
        changed("Preferred contact", previous.preferred_contact_method ? titleCase(previous.preferred_contact_method) : null, body.preferred_contact_method ? titleCase(body.preferred_contact_method) : null),
        changed("Emergency contact", previous.emergency_contact_name, body.emergency_contact_name),
        changed("Emergency phone", previous.emergency_contact_phone, body.emergency_contact_phone),
        changed("Emergency relationship", previous.emergency_contact_relationship ? titleCase(previous.emergency_contact_relationship) : null, body.emergency_contact_relationship ? titleCase(body.emergency_contact_relationship) : null),
        changed("Hotel check-in", previous.hotel_checkin_date, body.hotel_checkin_date),
        changed("Hotel check-out", previous.hotel_checkout_date, body.hotel_checkout_date),
        changed("Hotel room", previous.hotel_room_no, body.hotel_room_no),
        changed("Visit type", visitTypeLabel(previous.visit_type), visitTypeLabel(body.visit_type ?? previous.visit_type)),
        changed("Professional medical service", previous.professional_service_name, next.professional_service_name),
        changed("Clinic", previous.clinic_name, next.clinic_name),
      ].filter((item) => item !== null),
    });
    return next;
  });

  app.post("/api/patients/:patientId/visits/:id/pending-payment", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const visit = await findVisit(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertCan(pool, request, {
      resource: "visit",
      action: "update",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    });
    if (visit.status !== "encounter_complete") {
      throw new ApplicationError(422, "invalid_status", "Only an encounter-complete visit can move to pending payment");
    }
    await pool.query(
      `UPDATE patient_visits
       SET status = 'pending_payment', status_changed_at = now(), updated_at = now()
       WHERE id = $1 AND patient_id = $2 AND deleted_at IS NULL AND status = 'encounter_complete'`,
      [id, patientId],
    );
    await pool.query(
      `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by)
       VALUES ($1, 'encounter_complete', 'pending_payment', $2)`,
      [id, request.user.sub],
    );
    noteActivity(request, {
      entity: "patient",
      entityId: patientId,
      summary: `Marked the visit for ${visit.patient_name} as pending payment`,
      changes: [changed("Status", "Encounter Complete", "Pending payment")].filter((item) => item !== null),
    });
    const next = await findVisit(pool, patientId, id);
    if (!next) throw new ApplicationError(404, "not_found", "Visit was not found");
    return next;
  });

  /** The registrar records that the patient has left the clinic, at any point of the visit. */
  app.post("/api/patients/:patientId/visits/:id/left", { preHandler: authenticate }, async (request) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const visit = await findVisit(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertCan(pool, request, {
      resource: "visit",
      action: "update",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    });
    if (visit.status === "patient_left") {
      throw new ApplicationError(422, "invalid_status", "This patient is already marked as left");
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const moved = await client.query(
        `UPDATE patient_visits
         SET status = 'patient_left', status_changed_at = now(), updated_at = now()
         WHERE id = $1 AND patient_id = $2 AND deleted_at IS NULL AND status = $3`,
        [id, patientId, visit.status],
      );
      if (!moved.rowCount) throw new ApplicationError(409, "conflict", "The visit changed meanwhile. Refresh and try again.");
      await client.query(
        `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by, note)
         VALUES ($1, $2, 'patient_left', $3, 'Marked as left from the Registrar Dashboard')`,
        [id, visit.status, request.user.sub],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    noteActivity(request, {
      entity: "patient",
      entityId: patientId,
      summary: `Recorded that ${visit.patient_name} left the clinic`,
      changes: [changed("Status", visit.status.replaceAll("_", " "), "Patient Left")].filter((item) => item !== null),
    });
    const next = await findVisit(pool, patientId, id);
    if (!next) throw new ApplicationError(404, "not_found", "Visit was not found");
    return next;
  });

  app.delete("/api/patients/:patientId/visits/:id", { preHandler: authenticate }, async (request, reply) => {
    const { patientId, id } = request.params as { patientId: string; id: string };
    const visit = await findVisit(pool, patientId, id);
    if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
    await assertCan(pool, request, {
      resource: "visit",
      action: "delete",
      ownerId: visit.patient_added_by,
      clinicId: visit.clinic_id,
    });
    await pool.query("UPDATE patient_visits SET deleted_at = now(), updated_at = now() WHERE id = $1 AND patient_id = $2 AND deleted_at IS NULL", [id, patientId]);
    return reply.status(204).send();
  });
}

type Db = Pick<pg.Pool, "query">;

function shiftWhere(where: { sql: string; params: unknown[] }, by: number) {
  return {
    sql: where.sql.replace(/\$(\d+)/g, (_, index) => `$${Number(index) + by}`),
    params: where.params,
  };
}

export function clinicResourceWhere(access: Access, resource: "invoice" | "payment", alias: string, paramIndex: number) {
  if (access.bypass) return { sql: "TRUE", params: [] as unknown[] };
  const grants = access.grants.filter((grant) => grant.resource === resource && grant.action === "view");
  if (grants.length === 0) return { sql: "FALSE", params: [] as unknown[] };
  if (grants.some((grant) => grant.allClinics)) return { sql: "TRUE", params: [] as unknown[] };
  const clinicIds = [...new Set(grants.flatMap((grant) => grant.clinicIds))];
  if (clinicIds.length === 0) return { sql: "FALSE", params: [] as unknown[] };
  return { sql: `${alias}.clinic_id = ANY($${paramIndex}::uuid[])`, params: [clinicIds] as unknown[] };
}

async function findPatient(pool: Db, id: string) {
  const result = await pool.query(
    `SELECT ${patientColumns} FROM patients p JOIN users u ON u.id = p.added_by WHERE p.id = $1 AND p.deleted_at IS NULL`,
    [id],
  );
  return result.rows[0] as { id: string; added_by: string; name: string; identity_number: string | null; mrn: string } | undefined;
}

async function findPatientByMrn(pool: Db, mrn: string) {
  const result = await pool.query(
    `SELECT ${patientColumns} FROM patients p JOIN users u ON u.id = p.added_by
     WHERE p.deleted_at IS NULL AND upper(p.mrn) = upper($1)`,
    [mrn.trim()],
  );
  return result.rows[0] as { id: string; added_by: string; name: string; identity_number: string | null; mrn: string } | undefined;
}

async function findPatientByIdentity(pool: Db, identity: string) {
  const result = await pool.query(
    `SELECT ${patientColumns} FROM patients p JOIN users u ON u.id = p.added_by
     WHERE p.deleted_at IS NULL AND lower(p.identity_number) = lower($1)`,
    [identity.trim()],
  );
  return result.rows[0] as { id: string; added_by: string; name: string; identity_number: string | null } | undefined;
}

function visitCreatePatientWhere(access: Access, _actorId: string) {
  if (access.bypass) return { sql: "TRUE", params: [] as unknown[] };
  const grants = access.grants.filter((grant) => grant.resource === "visit" && grant.action === "create");
  if (grants.length === 0) return { sql: "FALSE", params: [] as unknown[] };
  if (grants.some((grant) => grant.allClinics)) return { sql: "TRUE", params: [] as unknown[] };
  const clinicIds = [...new Set(grants.flatMap((grant) => grant.clinicIds))];
  if (clinicIds.length === 0) return { sql: "FALSE", params: [] as unknown[] };
  return {
    sql: `(
      EXISTS (
        SELECT 1 FROM patient_visits v
        WHERE v.patient_id = p.id AND v.deleted_at IS NULL AND v.clinic_id = ANY($1::uuid[])
      )
      OR NOT EXISTS (
        SELECT 1 FROM patient_visits v
        WHERE v.patient_id = p.id AND v.deleted_at IS NULL
      )
    )`,
    params: [clinicIds] as unknown[],
  };
}

async function searchPatientsForRegister(pool: pg.Pool, access: Access, actorId: string, q: string) {
  const scope = canList(access, "patient") ? patientViewWhere(access, actorId) : visitCreatePatientWhere(access, actorId);
  const values: unknown[] = [...scope.params];
  const pattern = `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  values.push(pattern, pattern, pattern, pattern, pattern, pattern);
  const start = values.length - 5;
  values.push(q.toLowerCase());
  const exactSlot = values.length;
  const result = await pool.query(
    `SELECT ${patientColumns},
            EXTRACT(YEAR FROM age(current_date, p.birthdate))::int AS age,
            latest.passport_number AS last_passport,
            latest.preferred_contact_method AS last_preferred_contact_method,
            latest.emergency_contact_name AS last_emergency_contact_name,
            latest.emergency_contact_phone AS last_emergency_contact_phone,
            latest.emergency_contact_relationship AS last_emergency_contact_relationship
     FROM patients p
     JOIN users u ON u.id = p.added_by
     LEFT JOIN LATERAL (
       SELECT v.passport_number, v.preferred_contact_method, v.emergency_contact_name, v.emergency_contact_phone, v.emergency_contact_relationship
       FROM patient_visits v
       WHERE v.patient_id = p.id AND v.deleted_at IS NULL
       ORDER BY v.created_at DESC
       LIMIT 1
     ) latest ON TRUE
     WHERE p.deleted_at IS NULL
       AND ${scope.sql}
       AND (
         p.name ILIKE $${start} ESCAPE '\\'
         OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
         OR COALESCE(p.identity_number, '') ILIKE $${start + 2} ESCAPE '\\'
         OR COALESCE(p.email, '') ILIKE $${start + 3} ESCAPE '\\'
         OR COALESCE(p.phone_number, '') ILIKE $${start + 4} ESCAPE '\\'
         OR COALESCE(latest.passport_number, '') ILIKE $${start + 5} ESCAPE '\\'
       )
     ORDER BY
       CASE
         WHEN lower(COALESCE(p.identity_number, '')) = $${exactSlot} THEN 0
         WHEN lower(COALESCE(latest.passport_number, '')) = $${exactSlot} THEN 1
         ELSE 2
       END,
       p.name ASC
     LIMIT 12`,
    values,
  );

  return result.rows.map((row) => {
    const {
      last_passport,
      last_preferred_contact_method,
      last_emergency_contact_name,
      last_emergency_contact_phone,
      last_emergency_contact_relationship,
      age,
      ...patient
    } = row as Record<string, unknown>;
    return {
      ...patient,
      age: typeof age === "number" ? age : null,
      last_passport: (last_passport as string | null) ?? (patient.identity_number as string | null) ?? null,
      last_visit: last_passport || last_preferred_contact_method || last_emergency_contact_name
        ? {
          passport_number: last_passport as string | null,
          preferred_contact_method: last_preferred_contact_method as string | null,
          emergency_contact_name: last_emergency_contact_name as string | null,
          emergency_contact_phone: last_emergency_contact_phone as string | null,
          emergency_contact_relationship: last_emergency_contact_relationship as string | null,
        }
        : null,
    };
  });
}

async function matchPatientsForRegister(
  pool: pg.Pool,
  access: Access,
  actorId: string,
  input: { name: string; gender: string; phone: string; nationality: string; birthdate: string; passport: string },
) {
  const name = input.name.trim().replace(/\s+/g, " ");
  const passport = input.passport.trim();
  const phoneDigits = input.phone.replace(/\D/g, "");
  const birthdate = /^\d{4}-\d{2}-\d{2}$/.test(input.birthdate) ? input.birthdate : null;
  const gender = input.gender === "male" || input.gender === "female" ? input.gender : "";
  const nationality = input.nationality.trim();
  const provided = [name.length >= 2, Boolean(birthdate), passport.length >= 2].filter(Boolean).length;
  if (provided < 2) return [];

  const scope = canList(access, "patient") ? patientViewWhere(access, actorId) : visitCreatePatientWhere(access, actorId);
  const values: unknown[] = [...scope.params, name, passport, phoneDigits, birthdate, gender, nationality];
  const base = scope.params.length;
  const nameSlot = base + 1;
  const passportSlot = base + 2;
  const phoneSlot = base + 3;
  const birthSlot = base + 4;
  const genderSlot = base + 5;
  const nationalitySlot = base + 6;
  const likeToken = (expr: string) => `replace(replace(replace(${expr}, '\\', '\\\\'), '%', '\\%'), '_', '\\_')`;
  const matchedName = `(
    length($${nameSlot}) >= 2 AND (
      EXISTS (
        SELECT 1
        FROM regexp_split_to_table(lower($${nameSlot}), '\\s+') AS entered(token)
        WHERE length(token) >= 3
          AND lower(p.name) LIKE '%' || ${likeToken("token")} || '%' ESCAPE '\\'
      )
      OR EXISTS (
        SELECT 1
        FROM regexp_split_to_table(lower(p.name), '\\s+') AS stored(token)
        WHERE length(token) >= 3
          AND lower($${nameSlot}) LIKE '%' || ${likeToken("token")} || '%' ESCAPE '\\'
      )
    )
  )`;
  const matchedBirthdate = `($${birthSlot}::date IS NOT NULL AND p.birthdate = $${birthSlot}::date)`;
  const matchedPassport = `(
    length($${passportSlot}) >= 2 AND (
      lower(COALESCE(p.identity_number, '')) = lower($${passportSlot})
      OR (
        length($${passportSlot}) >= 4
        AND length(COALESCE(p.identity_number, '')) >= 4
        AND (
          lower(p.identity_number) LIKE '%' || ${likeToken(`lower($${passportSlot})`)} || '%' ESCAPE '\\'
          OR lower($${passportSlot}) LIKE '%' || ${likeToken("lower(p.identity_number)")} || '%' ESCAPE '\\'
        )
      )
      OR EXISTS (
        SELECT 1 FROM patient_visits vp
        WHERE vp.patient_id = p.id AND vp.deleted_at IS NULL AND length(vp.passport_number) >= 2 AND (
          lower(vp.passport_number) = lower($${passportSlot})
          OR (
            length($${passportSlot}) >= 4
            AND length(vp.passport_number) >= 4
            AND (
              lower(vp.passport_number) LIKE '%' || ${likeToken(`lower($${passportSlot})`)} || '%' ESCAPE '\\'
              OR lower($${passportSlot}) LIKE '%' || ${likeToken("lower(vp.passport_number)")} || '%' ESCAPE '\\'
            )
          )
        )
      )
    )
  )`;
  const matchedPhone = `(
    length($${phoneSlot}) >= 6 AND (
      (
        length(regexp_replace(COALESCE(p.phone_number, ''), '\\D', '', 'g')) >= 6
        AND right(regexp_replace(COALESCE(p.phone_number, ''), '\\D', '', 'g'), 9) = right($${phoneSlot}, 9)
      ) OR (
        length(regexp_replace(COALESCE(p.alternative_phone_number, ''), '\\D', '', 'g')) >= 6
        AND right(regexp_replace(COALESCE(p.alternative_phone_number, ''), '\\D', '', 'g'), 9) = right($${phoneSlot}, 9)
      )
    )
  )`;
  const matchedProfile = `(
    ${matchedName} AND ${matchedBirthdate}
    AND $${genderSlot} <> '' AND $${nationalitySlot} <> ''
    AND p.gender = $${genderSlot} AND p.nationality = $${nationalitySlot}
  )`;
  const matchScore = `(
    (CASE WHEN ${matchedName} THEN 1 ELSE 0 END)
    + (CASE WHEN ${matchedBirthdate} THEN 1 ELSE 0 END)
    + (CASE WHEN ${matchedPassport} THEN 1 ELSE 0 END)
  )`;
  const result = await pool.query(
    `SELECT ${patientColumns},
            EXTRACT(YEAR FROM age(current_date, p.birthdate))::int AS age,
            (
              SELECT count(*)::int FROM patient_visits v
              WHERE v.patient_id = p.id AND v.deleted_at IS NULL
            ) AS visit_count,
            latest.passport_number AS last_passport,
            latest.preferred_contact_method AS last_preferred_contact_method,
            latest.emergency_contact_name AS last_emergency_contact_name,
            latest.emergency_contact_phone AS last_emergency_contact_phone,
            latest.emergency_contact_relationship AS last_emergency_contact_relationship,
            ${matchedPassport} AS matched_passport,
            ${matchedPhone} AS matched_phone,
            ${matchedName} AS matched_name,
            ${matchedBirthdate} AS matched_birthdate,
            ${matchedProfile} AS matched_profile
     FROM patients p
     JOIN users u ON u.id = p.added_by
     LEFT JOIN LATERAL (
       SELECT v.passport_number, v.preferred_contact_method, v.emergency_contact_name, v.emergency_contact_phone, v.emergency_contact_relationship
       FROM patient_visits v
       WHERE v.patient_id = p.id AND v.deleted_at IS NULL
       ORDER BY v.created_at DESC
       LIMIT 1
     ) latest ON TRUE
     WHERE p.deleted_at IS NULL
       AND ${scope.sql}
       AND ${matchScore} >= 2
     ORDER BY ${matchScore} DESC, ${matchedPassport} DESC, p.name ASC
     LIMIT 12`,
    values,
  );
  return result.rows.map((row) => {
    const record = row as Record<string, unknown>;
    const reasons = [
      record.matched_name ? "Part of the name" : null,
      record.matched_birthdate ? "Same birth date" : null,
      record.matched_passport ? "Same passport / ID" : null,
      record.matched_profile ? "Same gender and nationality" : null,
      record.matched_phone ? "Same phone" : null,
    ].filter((item): item is string => Boolean(item));
    const lastPassport = (record.last_passport as string | null) ?? null;
    const preferred = (record.last_preferred_contact_method as string | null) ?? null;
    const emergencyName = (record.last_emergency_contact_name as string | null) ?? null;
    const emergencyPhone = (record.last_emergency_contact_phone as string | null) ?? null;
    const emergencyRelationship = (record.last_emergency_contact_relationship as string | null) ?? null;
    const age = typeof record.age === "number" ? record.age : Number(record.age);
    return {
      id: record.id,
      name: record.name,
      mrn: record.mrn,
      birthdate: record.birthdate,
      nationality: record.nationality,
      gender: record.gender,
      added_by: record.added_by,
      added_by_name: record.added_by_name,
      identity_number: record.identity_number,
      email: record.email,
      phone_number: record.phone_number,
      alternative_phone_number: record.alternative_phone_number,
      home_address: record.home_address,
      created_at: record.created_at,
      updated_at: record.updated_at,
      deleted_at: record.deleted_at,
      age: Number.isFinite(age) ? age : null,
      visit_count: typeof record.visit_count === "number" ? record.visit_count : Number(record.visit_count) || 0,
      reasons,
      last_passport: lastPassport ?? (record.identity_number as string | null) ?? null,
      last_visit: lastPassport || preferred || emergencyName
        ? {
          passport_number: lastPassport,
          preferred_contact_method: preferred,
          emergency_contact_name: emergencyName,
          emergency_contact_phone: emergencyPhone,
          emergency_contact_relationship: emergencyRelationship,
        }
        : null,
    };
  });
}

async function insertVisit(
  db: Db,
  patientId: string,
  passportNumber: string,
  visit: z.infer<typeof visitBodySchema>,
  actorId: string,
) {
  await assertProfessionalService(db, visit.professional_service_id);
  const patient = await db.query<{ nationality: string }>("SELECT nationality FROM patients WHERE id = $1", [patientId]);
  const currency = patient.rows[0]?.nationality === "Egyptian" ? "EGP" : "EUR";
  const visitNumber = await nextVisitNumber(db);
  const result = await db.query(
    `INSERT INTO patient_visits (
       patient_id, visit_number, passport_number, preferred_contact_method, emergency_contact_name, emergency_contact_phone,
       emergency_contact_relationship, hotel_checkin_date, hotel_checkout_date, hotel_room_no, clinic_id,
       visit_type, currency, professional_service_id, status, status_changed_at
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12, $13, $14, 'waiting_for_triage', now())
     RETURNING id`,
    [
      patientId, visitNumber, passportNumber, visit.preferred_contact_method, visit.emergency_contact_name, visit.emergency_contact_phone,
      visit.emergency_contact_relationship, visit.hotel_checkin_date, visit.hotel_checkout_date, visit.hotel_room_no, visit.clinic_id,
      visit.visit_type ?? "new",
      currency,
      visit.professional_service_id,
    ],
  );
  const visitId = result.rows[0]?.id as string;
  await db.query(
    `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by)
     VALUES ($1, NULL, 'waiting_for_triage', $2)`,
    [visitId, actorId],
  );
  return visitId;
}

function isUnique(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

async function listVisits(pool: Db, patientId: string, where?: { sql: string; params: unknown[] }) {
  const filter = where ?? { sql: "TRUE", params: [] as unknown[] };
  const shifted = filter.sql.replace(/\$(\d+)/g, (_, index) => `$${Number(index) + 1}`);
  const result = await pool.query(
    `SELECT ${visitColumns}
     FROM patient_visits v
     JOIN clinics c ON c.id = v.clinic_id
     JOIN hotels h ON h.id = c.hotel_id
     JOIN patients p ON p.id = v.patient_id
     LEFT JOIN users d ON d.id = v.assigned_doctor_id
     LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
     WHERE v.patient_id = $1 AND v.deleted_at IS NULL AND ${shifted}
     ORDER BY v.hotel_checkin_date DESC, v.created_at DESC`,
    [patientId, ...filter.params],
  );
  return result.rows;
}

export async function findVisitByNumber(pool: pg.Pool, visitNumber: string) {
  const found = await pool.query<{ id: string; patient_id: string }>(
    `SELECT v.id, v.patient_id
     FROM patient_visits v
     JOIN patients p ON p.id = v.patient_id
     WHERE upper(v.visit_number) = upper($1) AND v.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [visitNumber.trim()],
  );
  const row = found.rows[0];
  if (!row) return undefined;
  return findVisit(pool, row.patient_id, row.id);
}

async function findVisit(pool: pg.Pool, patientId: string, id: string) {
  const result = await pool.query(
    `SELECT ${visitColumns}, p.added_by AS patient_added_by, p.name AS patient_name, p.mrn AS patient_mrn
     FROM patient_visits v
     JOIN clinics c ON c.id = v.clinic_id
     JOIN hotels h ON h.id = c.hotel_id
     JOIN patients p ON p.id = v.patient_id
     LEFT JOIN users d ON d.id = v.assigned_doctor_id
     LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
     WHERE v.id = $1 AND v.patient_id = $2 AND v.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [id, patientId],
  );
  const visit = result.rows[0] as {
    id: string;
    clinic_id: string;
    clinic_name: string;
    passport_number: string;
    preferred_contact_method: string | null;
    emergency_contact_name: string | null;
    emergency_contact_phone: string | null;
    emergency_contact_relationship: string | null;
    hotel_checkin_date: string | null;
    hotel_checkout_date: string | null;
    hotel_room_no: string | null;
    visit_type: string;
    currency: "EGP" | "EUR";
    patient_nationality: string;
    professional_service_name: string | null;
    status: string;
    patient_name: string;
    patient_added_by: string;
  } | undefined;
  if (!visit) return undefined;
  const history = await pool.query<{
    from_status: string | null;
    to_status: string;
    changed_by_name: string | null;
    created_at: string;
  }>(
    `SELECT h.from_status, h.to_status, h.created_at, u.name AS changed_by_name
     FROM patient_visit_status_history h
     LEFT JOIN users u ON u.id = h.changed_by
     WHERE h.visit_id = $1
     ORDER BY h.created_at ASC`,
    [id],
  );
  return { ...visit, documents: await listVisitDocuments(pool, id), status_history: history.rows };
}

async function listVisitDocuments(pool: Db, visitId: string) {
  const result = await pool.query<{
    id: string;
    document_type: string;
    file_path: string;
    original_name: string;
    mime_type: string;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT id, document_type, file_path, original_name, mime_type, created_at, updated_at
     FROM patient_visit_documents
     WHERE visit_id = $1
     ORDER BY document_type ASC`,
    [visitId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    document_type: row.document_type,
    original_name: row.original_name,
    mime_type: row.mime_type,
    file_url: fileUrl(row.file_path),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));
}

async function nextVisitNumber(db: Db) {
  const year = new Date().getUTCFullYear();
  const result = await db.query<{ last_number: number }>(
    `INSERT INTO visit_number_years (year, last_number) VALUES ($1, 1)
     ON CONFLICT (year) DO UPDATE SET last_number = visit_number_years.last_number + 1
     RETURNING last_number`,
    [year],
  );
  const number = result.rows[0]?.last_number;
  if (!number) throw new ApplicationError(500, "visit_number_failed", "The visit number could not be created");
  return `YV-${year}-${String(number).padStart(6, "0")}`;
}

async function nextMrn(client: pg.PoolClient) {
  const year = new Date().getUTCFullYear();
  const result = await client.query<{ last_number: number }>(
    `INSERT INTO patient_mrn_years (year, last_number) VALUES ($1, 1)
     ON CONFLICT (year) DO UPDATE SET last_number = patient_mrn_years.last_number + 1
     RETURNING last_number`,
    [year],
  );
  const number = result.rows[0]?.last_number;
  if (!number) throw new ApplicationError(500, "mrn_failed", "The medical record number could not be created");
  return `YR-${year}-${String(number).padStart(6, "0")}`;
}

function assertBirthdate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ApplicationError(422, "invalid_birthdate", "Choose a valid birth date");
  }
  if (date > new Date()) throw new ApplicationError(422, "invalid_birthdate", "Birth date cannot be in the future");
}

function readPatientListQuery(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key].trim() : "");
  const page = Number(text("page") || "1");
  const pageSize = Number(text("page_size") || "20");
  const q = text("q");
  const gender = text("gender");
  const nationality = text("nationality");
  const clinicId = text("clinic_id");
  if (!Number.isInteger(page) || page < 1) throw new ApplicationError(422, "invalid_query", "Page must be 1 or greater");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new ApplicationError(422, "invalid_query", "Page size must be between 1 and 100");
  if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
  if (gender && !genders.includes(gender as (typeof genders)[number])) throw new ApplicationError(422, "invalid_query", "Unknown gender");
  if (nationality && !nationalities.includes(nationality as (typeof nationalities)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown nationality");
  }
  if (clinicId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clinicId)) {
    throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  }
  return { page, pageSize, q, gender, nationality, clinicId: clinicId || null };
}

function canSeeRegistrarDashboard(user: { type: string; role: string }) {
  return user.type === "super-admin" || user.type === "admin" || user.role === "Receptionist";
}

const registrarQueueStages = ["waiting", "with_doctor", "investigations", "monitoring"] as const;
const registrarFlowStages = [
  "waiting_for_triage",
  "to_doctor",
  "with_the_doctor",
  "waiting_for_investigations",
  "waiting_for_doctor_review",
  "under_monitoring",
  "pending_payment",
  "encounter_complete",
  "referred",
] as const;

type RegistrarDashboardRow = {
  id: string;
  visit_number: string;
  patient_id: string;
  status: string;
  visit_type: string;
  created_at: Date | string;
  status_changed_at: Date | string | null;
  passport_number: string | null;
  hotel_room_no: string | null;
  hotel_name: string | null;
  professional_service_name: string | null;
  professional_service_code: string | null;
  referred_hospital_name: string | null;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string;
  patient_age: number | null;
  assigned_doctor_name: string | null;
  investigation_phase: string | null;
  was_complete: boolean | null;
  was_referred: boolean | null;
  completed_at: Date | string | null;
};

function readRegistrarDashboardQuery(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key].trim() : "");
  const q = text("q");
  const clinicId = text("clinic_id");
  const single = text("date");
  const from = text("from") || single;
  const to = text("to") || single;
  const stage = text("stage");
  if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
  if (from && !isCalendarDay(from)) throw new ApplicationError(422, "invalid_query", "Choose a valid start date");
  if (to && !isCalendarDay(to)) throw new ApplicationError(422, "invalid_query", "Choose a valid end date");
  if (from && to && from > to) throw new ApplicationError(422, "invalid_query", "The start date must be on or before the end date");
  if (stage && !registrarQueueStages.includes(stage as (typeof registrarQueueStages)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown queue stage");
  }
  if (clinicId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clinicId)) {
    throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  }
  return {
    q,
    from: from || null,
    to: to || null,
    stage: (stage || null) as (typeof registrarQueueStages)[number] | null,
    clinicId: clinicId || null,
  };
}

function isCalendarDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function shiftCalendarDay(day: string, delta: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

function utcCalendarDay() {
  return new Date().toISOString().slice(0, 10);
}

function emptyRegistrarDashboard(from: string, to: string) {
  return {
    from,
    to,
    kpis: {
      registered_today: 0,
      active_in_clinic: 0,
      encounter_complete: 0,
      referred: 0,
      left_encounter_complete: 0,
      left_encounter_incomplete: 0,
      /** Visits still waiting for a nurse to start triage (drives the sidebar badge). */
      waiting_for_triage: 0,
    },
    flow: registrarFlowStages.map((stage) => ({ stage, count: 0 })),
    queue: [],
    completed: [],
    left: [],
  };
}

function registrarFlowStage(status: string, phase: string | null) {
  if (status === "checked_in" || status === "waiting_for_triage" || status === "triage_in_progress") return "waiting_for_triage";
  if (status === "to_doctor") return "to_doctor";
  if (status === "consultation_in_progress" || status === "seen") return "with_the_doctor";
  if (status === "waiting_for_investigation") {
    return phase === "results_ready" ? "waiting_for_doctor_review" : "waiting_for_investigations";
  }
  if (status === "under_nursing_care") return "under_monitoring";
  if (status === "pending_payment") return "pending_payment";
  if (status === "encounter_complete") return "encounter_complete";
  if (status === "referred") return "referred";
  return status;
}

function registrarQueueMatch(stage: (typeof registrarQueueStages)[number] | null, flow: string) {
  if (!stage) return true;
  if (stage === "waiting") return flow === "waiting_for_triage";
  if (stage === "with_doctor") return flow === "to_doctor" || flow === "with_the_doctor";
  if (stage === "investigations") return flow === "waiting_for_investigations" || flow === "waiting_for_doctor_review";
  return flow === "under_monitoring";
}

function registrarOutcome(status: string): "in_clinic" | "left" | "referred" {
  if (status === "referred") return "referred";
  if (status === "patient_left") return "left";
  return "in_clinic";
}

function isoTimestamp(value: Date | string | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function presentRegistrarDashboard(from: string, to: string, rows: RegistrarDashboardRow[], query: ReturnType<typeof readRegistrarDashboardQuery>) {
  const needle = query.q.toLowerCase();
  const counts = new Map<string, number>();
  // The same stages, counting only the visits that match the search: the queue chips show these.
  const matchingCounts = new Map<string, number>();
  const kpis = emptyRegistrarDashboard(from, to).kpis;
  const queue: {
    id: string;
    visit_number: string;
    patient_id: string;
    patient_name: string;
    patient_mrn: string;
    patient_gender: string;
    patient_age: number | null;
    visit_type: string;
    service_name: string | null;
    service_code: string | null;
    stage: string;
    status: string;
    created_at: string;
    stage_since: string | null;
    hotel_room_no: string | null;
    hotel_name: string | null;
    assigned_doctor_name: string | null;
  }[] = [];
  const completed: {
    id: string;
    visit_number: string;
    patient_id: string;
    patient_name: string;
    patient_mrn: string;
    patient_gender: string;
    patient_age: number | null;
    visit_type: string;
    service_name: string | null;
    service_code: string | null;
    registered_at: string;
    completed_at: string | null;
    outcome: "in_clinic" | "left" | "referred";
    referred_hospital_name: string | null;
  }[] = [];
  const leftVisits: {
    id: string;
    visit_number: string;
    patient_id: string;
    patient_name: string;
    patient_mrn: string;
    patient_gender: string;
    patient_age: number | null;
    visit_type: string;
    registered_at: string;
    left_at: string | null;
    after_encounter: boolean;
  }[] = [];

  for (const row of rows) {
    if (appointmentParkedStatuses.has(row.status)) continue;
    const clinicallyComplete = row.status === "encounter_complete" || row.status === "referred" || row.was_complete === true;
    const referred = row.status === "referred" || row.was_referred === true;
    const left = row.status === "patient_left";
    kpis.registered_today += 1;
    if (left && clinicallyComplete) kpis.left_encounter_complete += 1;
    else if (left) kpis.left_encounter_incomplete += 1;
    else kpis.active_in_clinic += 1;
    if (row.status === "waiting_for_triage" || row.status === "checked_in") kpis.waiting_for_triage += 1;
    if (clinicallyComplete) kpis.encounter_complete += 1;
    if (referred) kpis.referred += 1;

    const flow = registrarFlowStage(row.status, row.investigation_phase);
    if (!left) counts.set(flow, (counts.get(flow) ?? 0) + 1);

    const createdAt = isoTimestamp(row.created_at) ?? new Date(0).toISOString();
    const searchable = `${row.patient_name} ${row.patient_mrn} ${row.passport_number ?? ""} ${row.hotel_room_no ?? ""}`.toLowerCase();
    const matches = !needle || searchable.includes(needle);
    if (left && matches) {
      leftVisits.push({
        id: row.id,
        visit_number: row.visit_number,
        patient_id: row.patient_id,
        patient_name: row.patient_name,
        patient_mrn: row.patient_mrn,
        patient_gender: row.patient_gender,
        patient_age: row.patient_age,
        visit_type: row.visit_type,
        registered_at: createdAt,
        left_at: isoTimestamp(row.status_changed_at),
        after_encounter: clinicallyComplete,
      });
    }
    if (!left && matches) matchingCounts.set(flow, (matchingCounts.get(flow) ?? 0) + 1);
    if (!left && registrarQueueMatch(query.stage, flow) && matches) {
      queue.push({
        id: row.id,
        visit_number: row.visit_number,
        patient_id: row.patient_id,
        patient_name: row.patient_name,
        patient_mrn: row.patient_mrn,
        patient_gender: row.patient_gender,
        patient_age: row.patient_age,
        visit_type: row.visit_type,
        service_name: row.professional_service_name,
        service_code: row.professional_service_code,
        stage: flow,
        status: row.status,
        created_at: createdAt,
        stage_since: isoTimestamp(row.status_changed_at),
        hotel_room_no: row.hotel_room_no,
        hotel_name: row.hotel_name,
        assigned_doctor_name: row.assigned_doctor_name,
      });
    }

    if (clinicallyComplete && matches) {
      const completedAt = isoTimestamp(row.completed_at)
        ?? ((row.status === "encounter_complete" || row.status === "referred") ? isoTimestamp(row.status_changed_at) : null);
      completed.push({
        id: row.id,
        visit_number: row.visit_number,
        patient_id: row.patient_id,
        patient_name: row.patient_name,
        patient_mrn: row.patient_mrn,
        patient_gender: row.patient_gender,
        patient_age: row.patient_age,
        visit_type: row.visit_type,
        service_name: row.professional_service_name,
        service_code: row.professional_service_code,
        registered_at: createdAt,
        completed_at: completedAt,
        outcome: registrarOutcome(row.status),
        referred_hospital_name: row.referred_hospital_name,
      });
    }
  }

  completed.sort((a, b) => (b.completed_at ?? b.registered_at).localeCompare(a.completed_at ?? a.registered_at));
  const known = new Set<string>(registrarFlowStages);
  const flow: { stage: string; count: number }[] = registrarFlowStages.map((stage) => ({ stage, count: counts.get(stage) ?? 0 }));
  for (const [stage, count] of counts) {
    if (!known.has(stage) && count > 0) flow.push({ stage, count });
  }
  const queueFlow = [...matchingCounts].map(([stage, count]) => ({ stage, count }));
  leftVisits.sort((a, b) => (b.left_at ?? b.registered_at).localeCompare(a.left_at ?? a.registered_at));
  return { from, to, kpis, flow, queue_flow: queueFlow, queue, completed, left: leftVisits };
}

function readVisitListQuery(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key].trim() : "");
  const page = Number(text("page") || "1");
  const pageSize = Number(text("page_size") || "20");
  const q = text("q");
  const clinicId = text("clinic_id");
  const status = text("status");
  const visitType = text("visit_type");
  const professionalServiceId = text("professional_service_id");
  const sort = text("sort") || "updated_at";
  const dir = (text("dir") || "desc").toLowerCase();
  if (!Number.isInteger(page) || page < 1) throw new ApplicationError(422, "invalid_query", "Page must be 1 or greater");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) throw new ApplicationError(422, "invalid_query", "Page size must be between 1 and 100");
  if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
  if (clinicId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clinicId)) {
    throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  }
  if (status && !visitStatuses.includes(status as (typeof visitStatuses)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown status");
  }
  if (visitType && !visitTypes.includes(visitType as (typeof visitTypes)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown visit type");
  }
  if (professionalServiceId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(professionalServiceId)) {
    throw new ApplicationError(422, "invalid_query", "Unknown clinic service");
  }
  if (!visitSorts.includes(sort as (typeof visitSorts)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown sort");
  }
  if (dir !== "asc" && dir !== "desc") throw new ApplicationError(422, "invalid_query", "Unknown sort direction");
  return {
    page,
    pageSize,
    q,
    clinicId: clinicId || null,
    status: (status || null) as (typeof visitStatuses)[number] | null,
    visitType: (visitType || null) as (typeof visitTypes)[number] | null,
    professionalServiceId: professionalServiceId || null,
    sort: sort as (typeof visitSorts)[number],
    dir: dir === "asc" ? "ASC" : "DESC",
  };
}

async function assertProfessionalService(db: Db, id: string) {
  const result = await db.query(
    `SELECT id FROM medical_services
     WHERE id = $1 AND deleted_at IS NULL AND service_type = 'Professional Services'`,
    [id],
  );
  if (!result.rows[0]) throw new ApplicationError(422, "invalid_service", "Choose a professional medical service");
}

async function assertClinicExists(pool: pg.Pool, id: string) {
  const result = await pool.query("SELECT id FROM clinics WHERE id = $1 AND deleted_at IS NULL", [id]);
  if (!result.rows[0]) throw new ApplicationError(422, "unknown_clinic", "Choose a clinic that exists");
}

async function actorName(pool: pg.Pool, id: string) {
  const result = await pool.query("SELECT name FROM users WHERE id = $1", [id]);
  return result.rows[0]?.name ?? "";
}

function visitTypeLabel(value: string | null | undefined) {
  if (value === "follow-up") return "Follow-up";
  if (value === "new") return "New";
  return null;
}

function titleCase(value: string) {
  return value.slice(0, 1).toUpperCase() + value.slice(1);
}

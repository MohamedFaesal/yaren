import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, parse } from "../http.js";
import {
  assertVisitClinic,
  can,
  loadAccess,
  workspaceClinicOptionsWhere,
} from "../permissions.js";
import { changed, noteActivity } from "./activity.js";
import { nationalities } from "./nationalities.js";
import { assertDoctorForClinic } from "./triage.js";

const genders = ["male", "female"] as const;
const bookableStatuses = ["scheduled", "rescheduled"] as const;
const appointmentStatuses = ["scheduled", "checked_in", "cancelled", "rescheduled", "no_show"] as const;

/** Statuses that keep a doctor half-hour slot reserved. */
const slotHoldingStatuses = [
  "scheduled",
  "rescheduled",
  "checked_in",
  "waiting_for_triage",
  "triage_in_progress",
  "to_doctor",
  "consultation_in_progress",
  "seen",
  "waiting_for_investigation",
  "under_nursing_care",
  "pending_payment",
] as const;

const patientCreateSchema = z.object({
  name: z.string().trim().min(1),
  birthdate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a birth date"),
  nationality: z.enum(nationalities),
  gender: z.enum(genders),
  identity_number: z.string().trim().optional().transform((value) => (value ? value : null)),
  phone_number: z.string().trim().optional().transform((value) => (value ? value : null)),
  email: z.union([z.string().trim().email(), z.literal("")]).optional().transform((value) => (value ? value.toLowerCase() : null)),
});

const createAppointmentSchema = z.object({
  patient_id: z.string().uuid().optional(),
  patient: patientCreateSchema.optional(),
  clinic_id: z.string().uuid(),
  assigned_doctor_id: z.string().uuid(),
  professional_service_id: z.string().uuid({ error: "Choose a visit type" }),
  scheduled_at: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)?$/)),
  appointment_notify: z.boolean().optional().default(false),
}).superRefine((value, context) => {
  if (!value.patient_id && !value.patient) {
    context.addIssue({ code: "custom", message: "Choose an existing patient or enter new patient details", path: ["patient"] });
  }
});

const rescheduleSchema = z.object({
  scheduled_at: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)?$/)),
  assigned_doctor_id: z.string().uuid().optional(),
});

const contactMethods = ["phone", "email", "whatsapp"] as const;
const relationships = [
  "spouse", "son", "daughter", "father", "mother", "cousin",
  "grandfather", "grandmother", "girlfriend", "boyfriend",
] as const;
const requiredCheckInDocuments = ["patient_personal_information_form", "gdpr_form"] as const;

const checkInSchema = z.object({
  passport_number: z.string().trim(),
  preferred_contact_method: z.union([z.enum(contactMethods), z.literal("")]).optional().transform((value) => value || null),
  emergency_contact_name: z.string().trim().optional().transform((value) => (value ? value : null)),
  emergency_contact_phone: z.string().trim().optional().transform((value) => (value ? value : null)),
  emergency_contact_relationship: z.union([z.enum(relationships), z.literal("")]).optional().transform((value) => value || null),
  hotel_checkin_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a check-in date"), z.literal("")]).optional().transform((value) => (value ? value : null)),
  hotel_checkout_date: z.string().trim().optional().transform((value) => (value ? value : null)),
  hotel_room_no: z.string().trim().min(1, "Enter the hotel room number"),
  patient: z.object({
    phone_number: z.string().trim().optional().transform((value) => (value ? value : null)),
    alternative_phone_number: z.string().trim().optional().transform((value) => (value ? value : null)),
    email: z.union([z.string().trim().email(), z.literal("")]).optional().transform((value) => (value ? value.toLowerCase() : null)),
    home_address: z.string().trim().optional().transform((value) => (value ? value : null)),
  }).optional(),
}).superRefine((value, context) => {
  if (value.hotel_checkout_date && !/^\d{4}-\d{2}-\d{2}$/.test(value.hotel_checkout_date)) {
    context.addIssue({ code: "custom", message: "Choose a check-out date", path: ["hotel_checkout_date"] });
  }
  if (value.hotel_checkin_date && value.hotel_checkout_date && value.hotel_checkout_date < value.hotel_checkin_date) {
    context.addIssue({ code: "custom", message: "Check-out must be on or after check-in", path: ["hotel_checkout_date"] });
  }
});

type Db = pg.Pool | pg.PoolClient;

export function registerAppointments(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/appointments/dashboard", { preHandler: authenticate }, async (request) => {
    assertAppointmentsAccess(request.user);
    const access = await loadAccess(pool, request.user);
    const query = readDashboardQuery(request.query);
    await assertClinicReadable(access, request.user.sub, query.clinicId);

    const dayStart = `${query.date}T00:00:00.000Z`;
    const dayEnd = `${query.date}T23:59:59.999Z`;
    const monthStart = `${query.date.slice(0, 7)}-01`;
    const monthEndDate = new Date(Date.UTC(Number(query.date.slice(0, 4)), Number(query.date.slice(5, 7)), 0));
    const monthEnd = monthEndDate.toISOString().slice(0, 10);

    const values: unknown[] = [dayStart, dayEnd];
    const clauses = [
      `v.deleted_at IS NULL`,
      `p.deleted_at IS NULL`,
      `v.scheduled_at IS NOT NULL`,
      `v.scheduled_at >= $1::timestamptz`,
      `v.scheduled_at <= $2::timestamptz`,
      `v.status = ANY($3::text[])`,
    ];
    values.push([...appointmentStatuses]);

    if (query.clinicId) {
      values.push(query.clinicId);
      clauses.push(`v.clinic_id = $${values.length}`);
    } else {
      const workspace = workspaceClinicOptionsWhere(access);
      if (!access.bypass && workspace && !workspace.allClinics) {
        const clinicIds = workspace.params[0];
        const allowed = Array.isArray(clinicIds) ? clinicIds.map(String) : [];
        values.push(allowed);
        clauses.push(`v.clinic_id = ANY($${values.length}::uuid[])`);
      }
    }
    if (query.doctorId) {
      values.push(query.doctorId);
      clauses.push(`v.assigned_doctor_id = $${values.length}`);
    }
    if (query.status) {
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
        OR COALESCE(v.appointment_number, '') ILIKE $${start + 2} ESCAPE '\\'
        OR COALESCE(p.phone_number, '') ILIKE $${start + 3} ESCAPE '\\'
      )`);
    }

    const rows = await pool.query<AppointmentRow>(
      `SELECT ${appointmentSelect}
       FROM patient_visits v
       JOIN patients p ON p.id = v.patient_id
       JOIN clinics c ON c.id = v.clinic_id
       LEFT JOIN users d ON d.id = v.assigned_doctor_id
       LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY v.scheduled_at ASC, v.created_at ASC`,
      values,
    );

    const monthValues: unknown[] = [`${monthStart}T00:00:00.000Z`, `${monthEnd}T23:59:59.999Z`];
    const monthClauses = [
      `v.deleted_at IS NULL`,
      `v.scheduled_at IS NOT NULL`,
      `v.scheduled_at >= $1::timestamptz`,
      `v.scheduled_at <= $2::timestamptz`,
      `v.status = ANY($3::text[])`,
    ];
    monthValues.push([...appointmentStatuses]);
    if (query.clinicId) {
      monthValues.push(query.clinicId);
      monthClauses.push(`v.clinic_id = $${monthValues.length}`);
    } else {
      const workspace = workspaceClinicOptionsWhere(access);
      if (!access.bypass && workspace && !workspace.allClinics) {
        const clinicIds = workspace.params[0];
        const allowed = Array.isArray(clinicIds) ? clinicIds.map(String) : [];
        monthValues.push(allowed);
        monthClauses.push(`v.clinic_id = ANY($${monthValues.length}::uuid[])`);
      }
    }
    if (query.doctorId) {
      monthValues.push(query.doctorId);
      monthClauses.push(`v.assigned_doctor_id = $${monthValues.length}`);
    }
    const monthCounts = await pool.query<{ day: string; count: number }>(
      `SELECT (v.scheduled_at AT TIME ZONE 'UTC')::date::text AS day, count(*)::int AS count
       FROM patient_visits v
       WHERE ${monthClauses.join(" AND ")}
       GROUP BY 1`,
      monthValues,
    );

    const kpis = {
      scheduled: 0,
      checked_in: 0,
      cancelled: 0,
      rescheduled: 0,
      no_show: 0,
    };
    const items = rows.rows.map(presentAppointment);
    for (const item of items) {
      if (item.status in kpis) kpis[item.status as keyof typeof kpis] += 1;
    }

    return {
      date: query.date,
      clinic_id: query.clinicId,
      doctor_id: query.doctorId,
      kpis,
      day_schedule: items.filter((item) => item.status === "scheduled" || item.status === "rescheduled" || item.status === "checked_in" || item.status === "no_show"),
      appointments: items,
      calendar: Object.fromEntries(monthCounts.rows.map((row) => [row.day, row.count])),
    };
  });

  app.get("/api/appointments/slots", { preHandler: authenticate }, async (request) => {
    assertAppointmentsAccess(request.user);
    const access = await loadAccess(pool, request.user);
    const query = readSlotsQuery(request.query);
    await assertClinicReadable(access, request.user.sub, query.clinicId);
    await assertDoctorForClinic(pool, query.doctorId, query.clinicId);

    const dayStart = `${query.date}T00:00:00.000Z`;
    const dayEnd = `${query.date}T23:59:59.999Z`;
    const reserved = await pool.query<{ scheduled_at: Date; id: string }>(
      `SELECT id, scheduled_at
       FROM patient_visits
       WHERE deleted_at IS NULL
         AND assigned_doctor_id = $1
         AND scheduled_at >= $2::timestamptz
         AND scheduled_at <= $3::timestamptz
         AND status = ANY($4::text[])
         AND ($5::uuid IS NULL OR id <> $5::uuid)`,
      [query.doctorId, dayStart, dayEnd, [...slotHoldingStatuses], query.excludeVisitId],
    );
    const taken = new Set(
      reserved.rows.map((row) => {
        const date = row.scheduled_at instanceof Date ? row.scheduled_at : new Date(row.scheduled_at);
        return date.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
      }),
    );

    const nowMs = Date.now();
    const slots = halfHourSlotsForDay(query.date).map((iso) => {
      const key = iso.slice(0, 16);
      const past = new Date(iso).getTime() < nowMs;
      return {
        scheduled_at: iso,
        time: key.slice(11, 16),
        available: !past && !taken.has(key),
      };
    });
    return { date: query.date, doctor_id: query.doctorId, clinic_id: query.clinicId, slots };
  });

  app.get("/api/appointments/:visitId", { preHandler: authenticate }, async (request) => {
    assertAppointmentsAccess(request.user);
    const { visitId } = request.params as { visitId: string };
    const access = await loadAccess(pool, request.user);
    const visit = await findAppointment(pool, visitId);
    if (!visit) throw new ApplicationError(404, "not_found", "Appointment was not found");
    await assertVisitClinic(access, request.user.sub, ["view"], visit.clinic_id, visit.patient_added_by);
    return presentAppointment(visit);
  });

  app.post("/api/appointments", { preHandler: authenticate }, async (request, reply) => {
    assertAppointmentsAccess(request.user);
    const body = parse(createAppointmentSchema, request.body);
    const access = await loadAccess(pool, request.user);
    await assertVisitClinic(access, request.user.sub, ["create"], body.clinic_id);
    await assertClinicExists(pool, body.clinic_id);
    await assertDoctorForClinic(pool, body.assigned_doctor_id, body.clinic_id);
    const scheduledAt = normalizeHalfHour(body.scheduled_at);
    assertNotPastSlot(scheduledAt);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      let patientId = body.patient_id ?? null;
      let passport = "";
      if (patientId) {
        const patient = await client.query<{ id: string; identity_number: string | null; added_by: string }>(
          `SELECT id, identity_number, added_by FROM patients WHERE id = $1 AND deleted_at IS NULL`,
          [patientId],
        );
        if (!patient.rows[0]) throw new ApplicationError(404, "not_found", "Patient was not found");
        await assertVisitClinic(access, request.user.sub, ["create"], body.clinic_id, patient.rows[0].added_by);
        passport = patient.rows[0].identity_number?.trim() || "";
      } else {
        if (!can(access, request.user.sub, { resource: "patient", action: "create" }) && !access.bypass) {
          throw new ApplicationError(403, "forbidden", "You cannot register a new patient");
        }
        const patient = body.patient!;
        assertBirthdate(patient.birthdate);
        if (patient.identity_number) {
          const existing = await client.query(`SELECT id FROM patients WHERE identity_number = $1 AND deleted_at IS NULL`, [patient.identity_number]);
          if (existing.rows[0]) throw new ApplicationError(409, "identity_taken", "A patient with this passport or national ID already exists");
        }
        const mrn = await nextMrn(client);
        const created = await client.query<{ id: string }>(
          `INSERT INTO patients (name, mrn, birthdate, nationality, gender, added_by, identity_number, email, phone_number)
           VALUES ($1, $2, $3::date, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [
            patient.name, mrn, patient.birthdate, patient.nationality, patient.gender, request.user.sub,
            patient.identity_number, patient.email, patient.phone_number,
          ],
        );
        patientId = created.rows[0]!.id;
        passport = patient.identity_number?.trim() || "";
      }

      await assertProfessionalService(client, body.professional_service_id);
      await assertSlotFree(client, body.assigned_doctor_id, scheduledAt);
      const visitNumber = await nextVisitNumber(client);
      const appointmentNumber = await nextAppointmentNumber(client);
      const nationality = await client.query<{ nationality: string }>(`SELECT nationality FROM patients WHERE id = $1`, [patientId]);
      const currency = nationality.rows[0]?.nationality === "Egyptian" ? "EGP" : "EUR";

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO patient_visits (
           patient_id, visit_number, passport_number, clinic_id, visit_type, currency, professional_service_id,
           status, status_changed_at, assigned_doctor_id, scheduled_at,
           appointment_number, appointment_notify
         ) VALUES ($1, $2, $3, $4, 'new', $5, $6, 'scheduled', now(), $7, $8::timestamptz, $9, $10)
         RETURNING id`,
        [
          patientId, visitNumber, passport, body.clinic_id, currency, body.professional_service_id,
          body.assigned_doctor_id, scheduledAt, appointmentNumber, body.appointment_notify ?? false,
        ],
      );
      const visitId = inserted.rows[0]!.id;
      await client.query(
        `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by, note)
         VALUES ($1, NULL, 'scheduled', $2, 'Appointment booked')`,
        [visitId, request.user.sub],
      );
      await client.query("COMMIT");

      noteActivity(request, {
        summary: `Booked appointment ${appointmentNumber}`,
        changes: [changed("Status", null, "Scheduled")].filter((item): item is NonNullable<typeof item> => item !== null),
      });
      const createdVisit = await findAppointment(pool, visitId);
      return reply.status(201).send(presentAppointment(createdVisit!));
    } catch (error) {
      await client.query("ROLLBACK");
      if (isUnique(error)) {
        throw new ApplicationError(409, "slot_taken", "That doctor already has an appointment in this time slot");
      }
      throw error;
    } finally {
      client.release();
    }
  });

  app.post("/api/appointments/:visitId/check-in", { preHandler: authenticate }, async (request) => {
    assertAppointmentsAccess(request.user);
    const { visitId } = request.params as { visitId: string };
    const body = parse(checkInSchema, request.body ?? {});
    const access = await loadAccess(pool, request.user);
    const visit = await findAppointment(pool, visitId);
    if (!visit) throw new ApplicationError(404, "not_found", "Appointment was not found");
    if (!bookableStatuses.includes(visit.status as (typeof bookableStatuses)[number])) {
      throw new ApplicationError(422, "invalid_status", "Appointment cannot be checked in from its current status");
    }
    await assertVisitClinic(access, request.user.sub, ["update"], visit.clinic_id, visit.patient_added_by);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const docs = await client.query<{ document_type: string }>(
        `SELECT document_type FROM patient_visit_documents WHERE visit_id = $1`,
        [visitId],
      );
      const attached = new Set(docs.rows.map((row) => row.document_type));
      for (const documentType of requiredCheckInDocuments) {
        if (!attached.has(documentType)) {
          throw new ApplicationError(422, "documents_required", "Attach the required consent forms before checking in");
        }
      }

      if (body.patient) {
        await client.query(
          `UPDATE patients
           SET phone_number = $2, alternative_phone_number = $3, email = $4, home_address = $5, updated_at = now()
           WHERE id = $1 AND deleted_at IS NULL`,
          [
            visit.patient_id,
            body.patient.phone_number ?? null,
            body.patient.alternative_phone_number ?? null,
            body.patient.email ?? null,
            body.patient.home_address ?? null,
          ],
        );
      }

      const updated = await client.query(
        `UPDATE patient_visits
         SET passport_number = $2,
             preferred_contact_method = $3,
             emergency_contact_name = $4,
             emergency_contact_phone = $5,
             emergency_contact_relationship = $6,
             hotel_checkin_date = $7::date,
             hotel_checkout_date = $8::date,
             hotel_room_no = $9,
             status = 'checked_in',
             status_changed_at = now(),
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND status = ANY($10::text[])`,
        [
          visitId,
          body.passport_number,
          body.preferred_contact_method,
          body.emergency_contact_name,
          body.emergency_contact_phone,
          body.emergency_contact_relationship,
          body.hotel_checkin_date,
          body.hotel_checkout_date,
          body.hotel_room_no,
          [...bookableStatuses],
        ],
      );
      if (!updated.rowCount) throw new ApplicationError(422, "invalid_status", "Appointment status could not be updated");
      await client.query(
        `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by, note)
         VALUES ($1, $2, 'checked_in', $3, 'Checked in with visit details')`,
        [visitId, visit.status, request.user.sub],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    noteActivity(request, {
      summary: `Checked In appointment ${visit.appointment_number ?? visit.visit_number}`,
      changes: [
        changed("Status", visitStatusLabel(visit.status), "Checked In"),
        changed("Hotel room", null, body.hotel_room_no),
      ].filter((item): item is NonNullable<typeof item> => item !== null),
    });
    return presentAppointment((await findAppointment(pool, visitId))!);
  });

  app.post("/api/appointments/:visitId/cancel", { preHandler: authenticate }, async (request) => {
    return transitionAppointment(pool, request, "cancelled", [...bookableStatuses], "Cancelled");
  });

  app.post("/api/appointments/:visitId/no-show", { preHandler: authenticate }, async (request) => {
    return transitionAppointment(pool, request, "no_show", [...bookableStatuses], "No Show");
  });

  app.post("/api/appointments/:visitId/reschedule", { preHandler: authenticate }, async (request) => {
    assertAppointmentsAccess(request.user);
    const { visitId } = request.params as { visitId: string };
    const body = parse(rescheduleSchema, request.body);
    const access = await loadAccess(pool, request.user);
    const visit = await findAppointment(pool, visitId);
    if (!visit) throw new ApplicationError(404, "not_found", "Appointment was not found");
    if (!bookableStatuses.includes(visit.status as (typeof bookableStatuses)[number])) {
      throw new ApplicationError(422, "invalid_status", "Only scheduled or rescheduled appointments can be moved");
    }
    await assertVisitClinic(access, request.user.sub, ["update"], visit.clinic_id, visit.patient_added_by);
    const doctorId = body.assigned_doctor_id ?? visit.assigned_doctor_id;
    if (!doctorId) throw new ApplicationError(422, "doctor_required", "Choose a doctor for this appointment");
    await assertDoctorForClinic(pool, doctorId, visit.clinic_id);
    const scheduledAt = normalizeHalfHour(body.scheduled_at);
    assertNotPastSlot(scheduledAt);

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await assertSlotFree(client, doctorId, scheduledAt, visitId);
      const updated = await client.query(
        `UPDATE patient_visits
         SET scheduled_at = $2::timestamptz,
             assigned_doctor_id = $3,
             status = 'rescheduled',
             status_changed_at = now(),
             updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL AND status = ANY($4::text[])`,
        [visitId, scheduledAt, doctorId, [...bookableStatuses]],
      );
      if (!updated.rowCount) throw new ApplicationError(422, "invalid_status", "Appointment could not be rescheduled");
      await client.query(
        `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by, note)
         VALUES ($1, $2, 'rescheduled', $3, $4)`,
        [visitId, visit.status, request.user.sub, `Rescheduled to ${scheduledAt}`],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if (isUnique(error)) {
        throw new ApplicationError(409, "slot_taken", "That doctor already has an appointment in this time slot");
      }
      throw error;
    } finally {
      client.release();
    }

    noteActivity(request, {
      summary: `Rescheduled appointment ${visit.appointment_number ?? visit.visit_number}`,
      changes: [changed("Status", visitStatusLabel(visit.status), "Rescheduled")].filter((item): item is NonNullable<typeof item> => item !== null),
    });
    return presentAppointment((await findAppointment(pool, visitId))!);
  });
}

async function transitionAppointment(
  pool: pg.Pool,
  request: FastifyRequest,
  toStatus: "checked_in" | "cancelled" | "no_show",
  fromStatuses: readonly string[],
  label: string,
) {
  assertAppointmentsAccess(request.user);
  const { visitId } = request.params as { visitId: string };
  const access = await loadAccess(pool, request.user);
  const visit = await findAppointment(pool, visitId);
  if (!visit) throw new ApplicationError(404, "not_found", "Appointment was not found");
  if (!fromStatuses.includes(visit.status)) {
    throw new ApplicationError(422, "invalid_status", `Appointment cannot be marked ${label.toLowerCase()} from its current status`);
  }
  await assertVisitClinic(access, request.user.sub, ["update"], visit.clinic_id, visit.patient_added_by);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      `UPDATE patient_visits
       SET status = $2, status_changed_at = now(), updated_at = now()
       WHERE id = $1 AND deleted_at IS NULL AND status = ANY($3::text[])`,
      [visitId, toStatus, [...fromStatuses]],
    );
    if (!updated.rowCount) throw new ApplicationError(422, "invalid_status", "Appointment status could not be updated");
    await client.query(
      `INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by)
       VALUES ($1, $2, $3, $4)`,
      [visitId, visit.status, toStatus, request.user.sub],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  noteActivity(request, {
    summary: `${label} appointment ${visit.appointment_number ?? visit.visit_number}`,
    changes: [changed("Status", visitStatusLabel(visit.status), label)].filter((item): item is NonNullable<typeof item> => item !== null),
  });
  return presentAppointment((await findAppointment(pool, visitId))!);
}

const appointmentSelect = `v.id, v.visit_number, v.appointment_number, v.patient_id, v.clinic_id, c.name AS clinic_name,
  v.status, v.appointment_type, v.scheduled_at, v.appointment_notify, v.assigned_doctor_id,
  d.name AS assigned_doctor_name, v.visit_type, v.professional_service_id,
  ps.name AS professional_service_name, ps.code AS professional_service_code,
  v.created_at, v.status_changed_at,
  p.name AS patient_name, p.mrn AS patient_mrn, p.gender AS patient_gender, p.phone_number AS patient_phone,
  p.added_by AS patient_added_by,
  EXTRACT(YEAR FROM age(COALESCE((v.scheduled_at AT TIME ZONE 'UTC')::date, current_date), p.birthdate))::int AS patient_age`;

type AppointmentRow = {
  id: string;
  visit_number: string;
  appointment_number: string | null;
  patient_id: string;
  clinic_id: string;
  clinic_name: string;
  status: string;
  appointment_type: string | null;
  scheduled_at: Date | string | null;
  appointment_notify: boolean;
  assigned_doctor_id: string | null;
  assigned_doctor_name: string | null;
  visit_type: string;
  professional_service_id: string | null;
  professional_service_name: string | null;
  professional_service_code: string | null;
  created_at: Date | string;
  status_changed_at: Date | string | null;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string;
  patient_phone: string | null;
  patient_added_by: string;
  patient_age: number | null;
};

async function findAppointment(pool: pg.Pool, visitId: string) {
  const result = await pool.query<AppointmentRow>(
    `SELECT ${appointmentSelect}
     FROM patient_visits v
     JOIN patients p ON p.id = v.patient_id
     JOIN clinics c ON c.id = v.clinic_id
     LEFT JOIN users d ON d.id = v.assigned_doctor_id
     LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
     WHERE v.id = $1 AND v.deleted_at IS NULL AND p.deleted_at IS NULL
       AND v.scheduled_at IS NOT NULL`,
    [visitId],
  );
  return result.rows[0];
}

function presentAppointment(row: AppointmentRow) {
  const scheduledAt = row.scheduled_at
    ? (row.scheduled_at instanceof Date ? row.scheduled_at : new Date(row.scheduled_at)).toISOString()
    : null;
  return {
    id: row.id,
    visit_id: row.id,
    visit_number: row.visit_number,
    appointment_number: row.appointment_number,
    patient_id: row.patient_id,
    patient_name: row.patient_name,
    patient_mrn: row.patient_mrn,
    patient_gender: row.patient_gender,
    patient_phone: row.patient_phone,
    patient_age: row.patient_age,
    clinic_id: row.clinic_id,
    clinic_name: row.clinic_name,
    assigned_doctor_id: row.assigned_doctor_id,
    assigned_doctor_name: row.assigned_doctor_name,
    appointment_type: row.appointment_type,
    professional_service_id: row.professional_service_id,
    professional_service_name: row.professional_service_name,
    professional_service_code: row.professional_service_code,
    status: row.status,
    scheduled_at: scheduledAt,
    appointment_notify: row.appointment_notify,
    visit_type: row.visit_type,
    created_at: (row.created_at instanceof Date ? row.created_at : new Date(row.created_at)).toISOString(),
    status_changed_at: row.status_changed_at
      ? (row.status_changed_at instanceof Date ? row.status_changed_at : new Date(row.status_changed_at)).toISOString()
      : null,
  };
}

function assertAppointmentsAccess(user: { type: string; role: string }) {
  if (user.type === "super-admin" || user.type === "admin" || user.role === "Receptionist") return;
  throw new ApplicationError(403, "forbidden", "You cannot manage appointments");
}

async function assertClinicReadable(access: Awaited<ReturnType<typeof loadAccess>>, actorId: string, clinicId: string | null) {
  if (!clinicId) {
    if (access.bypass) return;
    const workspace = workspaceClinicOptionsWhere(access);
    if (!workspace || (!workspace.allClinics && workspace.sql === "FALSE")) {
      throw new ApplicationError(403, "forbidden", "You cannot view appointments");
    }
    return;
  }
  await assertVisitClinic(access, actorId, ["view", "create"], clinicId);
}

async function assertClinicExists(pool: pg.Pool, clinicId: string) {
  const result = await pool.query(`SELECT id FROM clinics WHERE id = $1 AND deleted_at IS NULL`, [clinicId]);
  if (!result.rows[0]) throw new ApplicationError(422, "unknown_clinic", "Choose a clinic");
}

async function assertProfessionalService(db: Db, id: string) {
  const result = await db.query(
    `SELECT id FROM medical_services
     WHERE id = $1 AND deleted_at IS NULL AND service_type = 'Professional Services'`,
    [id],
  );
  if (!result.rows[0]) throw new ApplicationError(422, "invalid_service", "Choose a professional medical service");
}

async function assertSlotFree(db: Db, doctorId: string, scheduledAt: string, excludeVisitId?: string) {
  const result = await db.query(
    `SELECT id FROM patient_visits
     WHERE deleted_at IS NULL
       AND assigned_doctor_id = $1
       AND scheduled_at = $2::timestamptz
       AND status = ANY($3::text[])
       AND ($4::uuid IS NULL OR id <> $4::uuid)
     LIMIT 1`,
    [doctorId, scheduledAt, [...slotHoldingStatuses], excludeVisitId ?? null],
  );
  if (result.rows[0]) {
    throw new ApplicationError(409, "slot_taken", "That doctor already has an appointment in this time slot");
  }
}

function normalizeHalfHour(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApplicationError(422, "invalid_slot", "Choose a valid appointment time");
  if (date.getUTCSeconds() !== 0 || date.getUTCMilliseconds() !== 0) {
    date.setUTCSeconds(0, 0);
  }
  const minutes = date.getUTCMinutes();
  if (minutes !== 0 && minutes !== 30) {
    throw new ApplicationError(422, "invalid_slot", "Appointments must start on the hour or half hour");
  }
  return date.toISOString();
}

function assertNotPastSlot(iso: string) {
  if (new Date(iso).getTime() < Date.now()) {
    throw new ApplicationError(422, "past_slot", "Appointments can only be booked for today or a future time");
  }
}

function halfHourSlotsForDay(date: string) {
  const slots: string[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    for (const minute of [0, 30]) {
      const iso = `${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
      slots.push(iso);
    }
  }
  return slots;
}

function readDashboardQuery(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key].trim() : "");
  const date = text("date") || new Date().toISOString().slice(0, 10);
  const clinicId = text("clinic_id") || null;
  const doctorId = text("doctor_id") || null;
  const status = text("status") || null;
  const q = text("q");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApplicationError(422, "invalid_query", "Choose a valid date");
  if (status && !appointmentStatuses.includes(status as (typeof appointmentStatuses)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown appointment status");
  }
  if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
  if (clinicId && !isUuid(clinicId)) throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  if (doctorId && !isUuid(doctorId)) throw new ApplicationError(422, "invalid_query", "Unknown doctor");
  return { date, clinicId, doctorId, status, q };
}

function readSlotsQuery(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? source[key].trim() : "");
  const date = text("date");
  const clinicId = text("clinic_id");
  const doctorId = text("doctor_id");
  const excludeVisitId = text("exclude_visit_id") || null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApplicationError(422, "invalid_query", "Choose a valid date");
  if (!isUuid(clinicId)) throw new ApplicationError(422, "invalid_query", "Choose a clinic");
  if (!isUuid(doctorId)) throw new ApplicationError(422, "invalid_query", "Choose a doctor");
  if (excludeVisitId && !isUuid(excludeVisitId)) throw new ApplicationError(422, "invalid_query", "Unknown appointment");
  return { date, clinicId, doctorId, excludeVisitId };
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function assertBirthdate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ApplicationError(422, "invalid_birthdate", "Choose a valid birth date");
  }
  if (date > new Date()) throw new ApplicationError(422, "invalid_birthdate", "Birth date cannot be in the future");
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

async function nextAppointmentNumber(db: Db) {
  const year = new Date().getUTCFullYear();
  const result = await db.query<{ last_number: number }>(
    `INSERT INTO appointment_number_years (year, last_number) VALUES ($1, 1)
     ON CONFLICT (year) DO UPDATE SET last_number = appointment_number_years.last_number + 1
     RETURNING last_number`,
    [year],
  );
  const number = result.rows[0]?.last_number;
  if (!number) throw new ApplicationError(500, "appointment_number_failed", "The appointment number could not be created");
  return `APT-${year}-${String(number).padStart(5, "0")}`;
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

function isUnique(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

function visitStatusLabel(status: string) {
  if (status === "scheduled") return "Scheduled";
  if (status === "checked_in") return "Checked In";
  if (status === "cancelled") return "Cancelled";
  if (status === "rescheduled") return "Rescheduled";
  if (status === "no_show") return "No Show";
  return status;
}

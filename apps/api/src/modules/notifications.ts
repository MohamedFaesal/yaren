import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, parse, type Actor } from "../http.js";
import { canList, loadAccess, viewWhere, workspaceClinicOptionsWhere, type Access } from "../permissions.js";
import { intervalLabel } from "./nurse-care.js";
import { clinicLimitsJoin } from "./settings.js";

const kinds = [
  "waiting_for_triage",
  "to_doctor",
  "nurse_record",
  "to_nurse",
  "doctor_note",
  "to_lab",
  "results_ready",
  "pending_payment",
  "readings_due",
] as const;
type Kind = (typeof kinds)[number];

type Notice = {
  visit_id: string;
  patient_id: string;
  kind: Kind;
  title: string;
  body: string;
  clinic_name: string;
  created_at: string;
  read: boolean;
  href: string;
  /** critical = emergency: the bell plays an alarm and shows a red alert card until it is handled. */
  priority: "critical" | "normal";
};

export function registerNotifications(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/notifications", { preHandler: authenticate }, async (request) => {
    const clinicId = readClinic(request.query);
    const { items, filters } = await listNotices(pool, request.user, clinicId);
    return { items, unread: items.filter((item) => !item.read).length, filters };
  });

  app.post("/api/notifications/read", { preHandler: authenticate }, async (request) => {
    const body = parse(z.object({
      all: z.boolean().optional(),
      clinic_id: z.string().uuid().nullable().optional(),
      visit_id: z.string().uuid().optional(),
      kind: z.enum(kinds).optional(),
    }), request.body);
    if (body.all) {
      const { items } = await listNotices(pool, request.user, body.clinic_id ?? null);
      for (const item of items) await markRead(pool, request.user.sub, item.visit_id, item.kind);
    } else {
      if (!body.visit_id || !body.kind) throw new ApplicationError(422, "invalid_body", "Choose a notification");
      await markRead(pool, request.user.sub, body.visit_id, body.kind);
    }
    const clinicId = body.clinic_id ?? null;
    const { items, filters } = await listNotices(pool, request.user, clinicId);
    return { items, unread: items.filter((item) => !item.read).length, filters };
  });
}

async function listNotices(pool: pg.Pool, user: Actor, clinicId: string | null) {
  const seesAll = user.type === "super-admin" || user.type === "admin";
  const access = await loadAccess(pool, user);
  const filters: Kind[] = [];
  const items: Notice[] = [];
  if (seesAll || (user.role === "Nurse" && canList(access, "triage"))) {
    filters.push("waiting_for_triage");
    items.push(...await triageNotices(pool, user, access, clinicId));
  }
  if (seesAll || user.role === "Doctor") {
    filters.push("to_doctor", "nurse_record", "results_ready");
    items.push(...await doctorNotices(pool, user, access, clinicId, seesAll));
    items.push(...await nurseRecordNotices(pool, user, access, clinicId, seesAll));
    items.push(...await resultsReadyNotices(pool, user, access, clinicId, seesAll, "doctor"));
  }
  if (seesAll || user.role === "Nurse") {
    filters.push("to_nurse", "doctor_note");
    items.push(...await toNurseNotices(pool, user, access, clinicId, seesAll));
    items.push(...await doctorNoteNotices(pool, user, access, clinicId, seesAll));
    filters.push("readings_due");
    items.push(...await readingsDueNotices(pool, user, access, clinicId, seesAll));
    // Admins already get every result through the doctor branch above.
    if (!seesAll) {
      filters.push("results_ready");
      items.push(...await resultsReadyNotices(pool, user, access, clinicId, false, "nurse"));
    }
  }
  if (seesAll || user.role === "Lab Staff") {
    filters.push("to_lab");
    items.push(...await toLabNotices(pool, user, clinicId, seesAll));
  }
  const payments = paymentClinics(access, seesAll);
  if (payments) {
    filters.push("pending_payment");
    items.push(...await pendingPaymentNotices(pool, user, payments, clinicId));
  }
  const urgent = (item: Notice) => (item.priority === "critical" && !item.read ? 1 : 0);
  items.sort((left, right) => urgent(right) - urgent(left)
    || new Date(right.created_at).getTime() - new Date(left.created_at).getTime());
  return { items: items.slice(0, 40), filters };
}

/**
 * A patient waiting for triage longer than the clinic's "Average waiting time to triage" (Settings)
 * sounds the alarm, but only if they were registered today (Cairo time), so visits left over from
 * earlier days don't alarm.
 */
const clinicTimeZone = "Africa/Cairo";

async function triageNotices(pool: pg.Pool, user: Actor, access: Awaited<ReturnType<typeof loadAccess>>, clinicId: string | null) {
  const scope = viewWhere(access, user.sub, "triage", { owner: "p.added_by", clinic: "v.clinic_id" });
  const values: unknown[] = [...scope.params, user.sub];
  const reader = values.length;
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.status = 'waiting_for_triage'",
    scope.sql,
  ];
  if (clinicId) {
    values.push(clinicId);
    clauses.push(`v.clinic_id = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT v.id AS visit_id, v.patient_id, p.name AS patient_name, p.mrn AS patient_mrn,
            c.name AS clinic_name, v.hotel_room_no, v.created_at,
            limits.triage_wait_minutes AS limit_minutes,
            (overdue.at <= now()
              AND (v.created_at AT TIME ZONE '${clinicTimeZone}')::date = (now() AT TIME ZONE '${clinicTimeZone}')::date) AS emergency,
            -- Read before it became overdue doesn't count: the alarm must still sound.
            (r.read_at IS NOT NULL AND (overdue.at > now() OR r.read_at >= overdue.at)) AS read
     FROM patient_visits v
     JOIN patients p ON p.id = v.patient_id
     JOIN clinics c ON c.id = v.clinic_id
     ${clinicLimitsJoin}
     CROSS JOIN LATERAL (SELECT v.created_at + make_interval(mins => limits.triage_wait_minutes) AS at) overdue
     LEFT JOIN notification_reads r
       ON r.user_id = $${reader} AND r.visit_id = v.id AND r.kind = 'waiting_for_triage'
     WHERE ${clauses.join(" AND ")}
     ORDER BY v.created_at DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "waiting_for_triage"));
}

async function doctorNotices(
  pool: pg.Pool,
  user: Actor,
  access: Awaited<ReturnType<typeof loadAccess>>,
  clinicId: string | null,
  seesAll: boolean,
) {
  const values: unknown[] = [user.sub];
  const reader = 1;
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.status = 'to_doctor'",
    "v.assigned_doctor_id IS NOT NULL",
    "t.completed_at IS NOT NULL",
  ];
  if (!seesAll) clauses.push("v.assigned_doctor_id = $1");
  const workspace = workspaceClinicOptionsWhere(access);
  if (workspace && !workspace.allClinics) {
    values.push(workspace.params[0]);
    clauses.push(`v.clinic_id = ANY($${values.length}::uuid[])`);
  }
  if (clinicId) {
    values.push(clinicId);
    clauses.push(`v.clinic_id = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT v.id AS visit_id, v.patient_id, p.name AS patient_name, p.mrn AS patient_mrn,
            c.name AS clinic_name, v.hotel_room_no,
            COALESCE(v.doctor_changed_at, t.completed_at) AS created_at,
            t.triage_category = 'emergency' AS emergency,
            v.doctor_changed_at IS NOT NULL AS reassigned,
            v.assigned_doctor_id = $${reader} AS mine,
            previous.name AS actor_name, doctor.name AS assignee_name,
            (r.read_at IS NOT NULL AND r.read_at >= COALESCE(v.doctor_changed_at, t.completed_at)) AS read
     FROM patient_visits v
     JOIN patients p ON p.id = v.patient_id
     JOIN clinics c ON c.id = v.clinic_id
     JOIN patient_visit_triages t ON t.visit_id = v.id
     LEFT JOIN users previous ON previous.id = v.previous_doctor_id
     LEFT JOIN users doctor ON doctor.id = v.assigned_doctor_id
     LEFT JOIN notification_reads r
       ON r.user_id = $${reader} AND r.visit_id = v.id AND r.kind = 'to_doctor'
     WHERE ${clauses.join(" AND ")}
     ORDER BY COALESCE(v.doctor_changed_at, t.completed_at) DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "to_doctor"));
}

async function nurseRecordNotices(
  pool: pg.Pool,
  user: Actor,
  access: Awaited<ReturnType<typeof loadAccess>>,
  clinicId: string | null,
  seesAll: boolean,
) {
  const values: unknown[] = [user.sub];
  const reader = 1;
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.assigned_doctor_id IS NOT NULL",
  ];
  if (!seesAll) clauses.push("v.assigned_doctor_id = $1");
  const workspace = workspaceClinicOptionsWhere(access);
  if (workspace && !workspace.allClinics) {
    values.push(workspace.params[0]);
    clauses.push(`v.clinic_id = ANY($${values.length}::uuid[])`);
  }
  if (clinicId) {
    values.push(clinicId);
    clauses.push(`v.clinic_id = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT v.id AS visit_id, v.patient_id, p.name AS patient_name, p.mrn AS patient_mrn,
            c.name AS clinic_name, v.hotel_room_no, latest.sent_to_doctor_at AS created_at,
            latest.case_priority = 'emergency' AS emergency,
            (r.read_at IS NOT NULL AND r.read_at >= latest.sent_to_doctor_at) AS read
     FROM patient_visits v
     JOIN patients p ON p.id = v.patient_id
     JOIN clinics c ON c.id = v.clinic_id
     JOIN LATERAL (
       SELECT o.sent_to_doctor_at, o.case_priority
       FROM patient_visit_nurse_observations o
       WHERE o.visit_id = v.id AND o.sent_to_doctor_at IS NOT NULL
       ORDER BY o.sent_to_doctor_at DESC
       LIMIT 1
     ) latest ON TRUE
     LEFT JOIN notification_reads r
       ON r.user_id = $${reader} AND r.visit_id = v.id AND r.kind = 'nurse_record'
     WHERE ${clauses.join(" AND ")}
     ORDER BY latest.sent_to_doctor_at DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "nurse_record"));
}

/** Visit scope shared by the hand-off notices: workspace clinics plus the header clinic filter. */
function scopeVisits(values: unknown[], clauses: string[], access: Access, clinicId: string | null) {
  const workspace = workspaceClinicOptionsWhere(access);
  if (workspace && !workspace.allClinics) {
    values.push(workspace.params[0]);
    clauses.push(`v.clinic_id = ANY($${values.length}::uuid[])`);
  }
  if (clinicId) {
    values.push(clinicId);
    clauses.push(`v.clinic_id = $${values.length}`);
  }
}

const visitColumns = `v.id AS visit_id, v.patient_id, v.visit_number, p.name AS patient_name, p.mrn AS patient_mrn,
            c.name AS clinic_name, v.hotel_room_no`;

const visitJoins = `FROM patient_visits v
     JOIN patients p ON p.id = v.patient_id
     JOIN clinics c ON c.id = v.clinic_id`;

/** Doctor finished the encounter with "Send to Nurse": tell the nurse the doctor chose. Emergency cases sound the alarm. */
async function toNurseNotices(pool: pg.Pool, user: Actor, access: Access, clinicId: string | null, seesAll: boolean) {
  const values: unknown[] = [user.sub];
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.status IN ('waiting_for_investigation', 'under_nursing_care')",
    "v.assigned_nurse_id IS NOT NULL",
    "e.finished_at IS NOT NULL",
  ];
  if (!seesAll) clauses.push("v.assigned_nurse_id = $1");
  scopeVisits(values, clauses, access, clinicId);
  const result = await pool.query(
    `SELECT ${visitColumns}, COALESCE(v.nurse_changed_at, e.finished_at) AS created_at,
            CASE WHEN v.nurse_changed_at IS NOT NULL THEN previous.name ELSE doctor.name END AS actor_name,
            e.case_priority = 'emergency' AS emergency,
            v.nurse_changed_at IS NOT NULL AS reassigned,
            v.assigned_nurse_id = $1 AS mine,
            nurse.name AS assignee_name,
            (r.read_at IS NOT NULL AND r.read_at >= COALESCE(v.nurse_changed_at, e.finished_at)) AS read
     ${visitJoins}
     JOIN patient_visit_encounters e ON e.visit_id = v.id
     LEFT JOIN users doctor ON doctor.id = v.assigned_doctor_id
     LEFT JOIN users previous ON previous.id = v.previous_nurse_id
     LEFT JOIN users nurse ON nurse.id = v.assigned_nurse_id
     LEFT JOIN notification_reads r
       ON r.user_id = $1 AND r.visit_id = v.id AND r.kind = 'to_nurse'
     WHERE ${clauses.join(" AND ")}
     ORDER BY COALESCE(v.nurse_changed_at, e.finished_at) DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "to_nurse"));
}

/**
 * Doctor sent a monitoring note or new orders back to the nurse. Read once the nurse opens it.
 * A "deteriorating" assessment sounds the alarm.
 */
async function doctorNoteNotices(pool: pg.Pool, user: Actor, access: Access, clinicId: string | null, seesAll: boolean) {
  const values: unknown[] = [user.sub];
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.status IN ('waiting_for_investigation', 'under_nursing_care')",
    "v.assigned_nurse_id IS NOT NULL",
  ];
  if (!seesAll) clauses.push("v.assigned_nurse_id = $1");
  scopeVisits(values, clauses, access, clinicId);
  const result = await pool.query(
    `SELECT ${visitColumns}, latest.doctor_noted_at AS created_at, doctor.name AS actor_name,
            latest.doctor_assessment = 'deteriorating' AS emergency,
            (latest.nurse_viewed_at IS NOT NULL
              OR (r.read_at IS NOT NULL AND r.read_at >= latest.doctor_noted_at)) AS read
     ${visitJoins}
     JOIN LATERAL (
       SELECT o.doctor_noted_at, o.nurse_viewed_at, o.doctor_assessment
       FROM patient_visit_nurse_observations o
       WHERE o.visit_id = v.id AND o.doctor_noted_at IS NOT NULL
       ORDER BY o.doctor_noted_at DESC
       LIMIT 1
     ) latest ON TRUE
     LEFT JOIN users doctor ON doctor.id = v.assigned_doctor_id
     LEFT JOIN notification_reads r
       ON r.user_id = $1 AND r.visit_id = v.id AND r.kind = 'doctor_note'
     WHERE ${clauses.join(" AND ")}
     ORDER BY latest.doctor_noted_at DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "doctor_note"));
}

/**
 * Monitoring readings are due: tell the assigned nurse. Due = the latest reading (or the start of
 * monitoring) plus the frequency; recording readings moves it on and clears the notice.
 * Readings late by the clinic's "Readings late alarm after" (Settings) sound the alarm, even if
 * the due notice was already read.
 */
async function readingsDueNotices(pool: pg.Pool, user: Actor, access: Access, clinicId: string | null, seesAll: boolean) {
  const values: unknown[] = [user.sub];
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.monitoring_status = 'in_progress'",
    "v.monitoring_interval_minutes IS NOT NULL",
    "v.assigned_nurse_id IS NOT NULL",
    "due.at <= now()",
  ];
  if (!seesAll) clauses.push("v.assigned_nurse_id = $1");
  scopeVisits(values, clauses, access, clinicId);
  const result = await pool.query(
    `SELECT ${visitColumns}, due.at AS created_at, v.monitoring_interval_minutes AS interval_minutes,
            due.late_at <= now() AS emergency,
            (r.read_at IS NOT NULL
              AND r.read_at >= CASE WHEN due.late_at <= now() THEN due.late_at ELSE due.at END) AS read
     ${visitJoins}
     ${clinicLimitsJoin}
     CROSS JOIN LATERAL (
       SELECT base.at + make_interval(mins => v.monitoring_interval_minutes) AS at,
              base.at + make_interval(mins => v.monitoring_interval_minutes + limits.readings_late_minutes) AS late_at
       FROM (
         SELECT GREATEST(
           v.monitoring_started_at,
           (SELECT max(o.recorded_at) FROM patient_visit_nurse_observations o WHERE o.visit_id = v.id)
         ) AS at
       ) base
     ) due
     LEFT JOIN notification_reads r
       ON r.user_id = $1 AND r.visit_id = v.id AND r.kind = 'readings_due'
     WHERE ${clauses.join(" AND ")}
     ORDER BY due.at DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "readings_due"));
}

/** Investigations sent to a lab and still waiting for a result: tell that lab's staff. */
async function toLabNotices(pool: pg.Pool, user: Actor, clinicId: string | null, seesAll: boolean) {
  const values: unknown[] = [user.sub];
  const labFilter = seesAll
    ? ""
    : "AND EXISTS (SELECT 1 FROM lab_users lu WHERE lu.lab_id = i.lab_id AND lu.user_id = $1)";
  const clauses = ["v.deleted_at IS NULL", "p.deleted_at IS NULL"];
  if (clinicId) {
    values.push(clinicId);
    clauses.push(`v.clinic_id = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT ${visitColumns}, sent.sent_at AS created_at, sent.lab_names, sent.waiting,
            (r.read_at IS NOT NULL AND r.read_at >= sent.sent_at) AS read
     ${visitJoins}
     JOIN LATERAL (
       SELECT max(i.sent_at) AS sent_at,
              string_agg(DISTINCT l.name, ', ') AS lab_names,
              count(*)::int AS waiting
       FROM patient_visit_investigations i
       JOIN labs l ON l.id = i.lab_id
       WHERE i.visit_id = v.id AND i.status = 'sent' ${labFilter}
     ) sent ON sent.sent_at IS NOT NULL
     LEFT JOIN notification_reads r
       ON r.user_id = $1 AND r.visit_id = v.id AND r.kind = 'to_lab'
     WHERE ${clauses.join(" AND ")}
     ORDER BY sent.sent_at DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "to_lab"));
}

/** A lab uploaded a result: tell the visit's doctor or nurse. Each new upload makes it unread again. */
async function resultsReadyNotices(
  pool: pg.Pool,
  user: Actor,
  access: Access,
  clinicId: string | null,
  seesAll: boolean,
  audience: "doctor" | "nurse",
) {
  const assigned = audience === "doctor" ? "v.assigned_doctor_id" : "v.assigned_nurse_id";
  const values: unknown[] = [user.sub];
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.status IN ('waiting_for_investigation', 'under_nursing_care')",
    `${assigned} IS NOT NULL`,
  ];
  if (!seesAll) clauses.push(`${assigned} = $1`);
  scopeVisits(values, clauses, access, clinicId);
  const result = await pool.query(
    `SELECT ${visitColumns}, res.uploaded_at AS created_at, res.ready, res.total,
            (r.read_at IS NOT NULL AND r.read_at >= res.uploaded_at) AS read
     ${visitJoins}
     JOIN LATERAL (
       SELECT max(i.result_uploaded_at) AS uploaded_at,
              count(*) FILTER (WHERE i.result_uploaded_at IS NOT NULL)::int AS ready,
              count(*)::int AS total
       FROM patient_visit_investigations i
       WHERE i.visit_id = v.id AND i.status <> 'cancelled'
     ) res ON res.uploaded_at IS NOT NULL
     LEFT JOIN notification_reads r
       ON r.user_id = $1 AND r.visit_id = v.id AND r.kind = 'results_ready'
     WHERE ${clauses.join(" AND ")}
     ORDER BY res.uploaded_at DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => {
    const notice = present(row, "results_ready");
    // Nurses follow results on the Investigations page; doctors on their dashboard tab.
    return audience === "nurse" ? { ...notice, href: "/patients/investigations" } : notice;
  });
}

/** Clinics where this user may take payments, or null when they can't take any. */
function paymentClinics(access: Access, seesAll: boolean): { all: true } | { all: false; ids: string[] } | null {
  if (seesAll || access.bypass) return { all: true };
  const grant = access.summary.payment.create;
  if (grant.level === "none") return null;
  if (grant.allClinics) return { all: true };
  return grant.clinicIds.length ? { all: false, ids: grant.clinicIds } : null;
}

/** Visit marked "Pending payment": tell the people who take payments, except whoever marked it. */
async function pendingPaymentNotices(
  pool: pg.Pool,
  user: Actor,
  clinics: { all: true } | { all: false; ids: string[] },
  clinicId: string | null,
) {
  const values: unknown[] = [user.sub];
  const clauses = [
    "v.deleted_at IS NULL",
    "p.deleted_at IS NULL",
    "v.status = 'pending_payment'",
    "marked.changed_by IS DISTINCT FROM $1",
  ];
  if (!clinics.all) {
    values.push(clinics.ids);
    clauses.push(`v.clinic_id = ANY($${values.length}::uuid[])`);
  }
  if (clinicId) {
    values.push(clinicId);
    clauses.push(`v.clinic_id = $${values.length}`);
  }
  const result = await pool.query(
    `SELECT ${visitColumns}, v.status_changed_at AS created_at, marker.name AS actor_name,
            (r.read_at IS NOT NULL AND r.read_at >= v.status_changed_at) AS read
     ${visitJoins}
     LEFT JOIN LATERAL (
       SELECT h.changed_by
       FROM patient_visit_status_history h
       WHERE h.visit_id = v.id AND h.to_status = 'pending_payment'
       ORDER BY h.created_at DESC
       LIMIT 1
     ) marked ON TRUE
     LEFT JOIN users marker ON marker.id = marked.changed_by
     LEFT JOIN notification_reads r
       ON r.user_id = $1 AND r.visit_id = v.id AND r.kind = 'pending_payment'
     WHERE ${clauses.join(" AND ")}
     ORDER BY v.status_changed_at DESC
     LIMIT 40`,
    values,
  );
  return result.rows.map((row) => present(row, "pending_payment"));
}

type NoticeRow = {
  visit_id: string;
  patient_id: string;
  visit_number?: string | null;
  patient_name: string;
  patient_mrn: string;
  clinic_name: string;
  hotel_room_no: string | null;
  created_at: string;
  read: boolean;
  emergency?: boolean | null;
  /** waiting_for_triage only: the clinic's triage waiting time, in minutes. */
  limit_minutes?: number | null;
  /** readings_due only: how often readings are due, in minutes. */
  interval_minutes?: number | null;
  /** to_doctor / to_nurse: the doctor or nurse was changed after the hand-off. */
  reassigned?: boolean | null;
  /** to_doctor / to_nurse: the reader is the one assigned (admins see everyone's). */
  mine?: boolean | null;
  /** to_doctor / to_nurse: who the patient is assigned to now. */
  assignee_name?: string | null;
  actor_name?: string | null;
  lab_names?: string | null;
  waiting?: number;
  ready?: number;
  total?: number;
};

function present(row: NoticeRow, kind: Kind): Notice {
  const place = [row.patient_mrn, row.clinic_name, row.hotel_room_no ? `Room ${row.hotel_room_no}` : null].filter(Boolean).join(" · ");
  const extra = detail(row, kind);
  return {
    visit_id: row.visit_id,
    patient_id: row.patient_id,
    kind,
    title: row.emergency ? emergencyTitle(row, kind) : title(row, kind),
    body: extra ? `${extra} · ${place}` : place,
    clinic_name: row.clinic_name,
    created_at: row.created_at,
    read: Boolean(row.read),
    href: href(row, kind),
    priority: row.emergency ? "critical" : "normal",
  };
}

function title(row: NoticeRow, kind: Kind) {
  const name = row.patient_name;
  switch (kind) {
    case "waiting_for_triage": return `${name} is waiting for triage`;
    case "nurse_record": return `${name} has a new nursing record`;
    case "to_doctor":
      if (row.reassigned) return `${name} was ${assignedTo(row)}`;
      return `${name} is waiting to be seen`;
    case "to_nurse":
      if (row.reassigned) return `${name} was ${assignedTo(row)}`;
      return `${name} was sent for nursing care`;
    case "doctor_note": return `New doctor's note for ${name}`;
    case "to_lab": return `${row.waiting === 1 ? "A sample" : `${row.waiting ?? 0} samples`} sent to the lab for ${name}`;
    case "results_ready": return `New result for ${name}`;
    case "pending_payment": return `${name} is ready to pay`;
    case "readings_due": return `Readings due for ${name}`;
  }
}

/** "assigned to you" for the new doctor or nurse; admins see to whom. */
function assignedTo(row: NoticeRow) {
  return row.mine || !row.assignee_name ? "assigned to you" : `moved to ${row.assignee_name}`;
}

function emergencyTitle(row: NoticeRow, kind: Kind) {
  if ((kind === "to_doctor" || kind === "to_nurse") && row.reassigned) return `Emergency: ${row.patient_name} was ${assignedTo(row)}`;
  if (kind === "nurse_record") return `Emergency readings for ${row.patient_name}`;
  if (kind === "to_nurse") return `Emergency: ${row.patient_name} was sent for nursing care`;
  if (kind === "readings_due") return `Readings overdue for ${row.patient_name}`;
  if (kind === "waiting_for_triage") return `${row.patient_name} has waited over ${row.limit_minutes ?? 20} min for triage`;
  if (kind === "doctor_note") return `${row.patient_name} is deteriorating: new doctor's note`;
  return `Emergency: ${row.patient_name} is waiting to be seen`;
}

function detail(row: NoticeRow, kind: Kind) {
  if ((kind === "to_nurse" || kind === "doctor_note") && row.actor_name) return `From ${row.actor_name}`;
  if (kind === "to_doctor" && row.reassigned && row.actor_name) return `From ${row.actor_name}`;
  if (kind === "to_lab" && row.lab_names) return row.lab_names;
  if (kind === "results_ready" && row.total) return `${row.ready ?? 0} of ${row.total} results ready`;
  if (kind === "pending_payment" && row.actor_name) return `Marked by ${row.actor_name}`;
  if (kind === "readings_due" && row.interval_minutes) return `Every ${intervalLabel(Number(row.interval_minutes))}`;
  return null;
}

function href(row: NoticeRow, kind: Kind) {
  switch (kind) {
    case "waiting_for_triage": return `/patients/triage?patient=${row.patient_id}&visit=${row.visit_id}`;
    case "nurse_record": return "/patients/to-doctor";
    case "to_doctor": return `/patients/to-doctor/${row.visit_id}/encounter`;
    case "to_nurse":
    case "doctor_note": return "/patients/triage";
    case "to_lab": return "/patients/lab-work";
    case "results_ready": return "/patients/to-doctor?tab=investigations";
    case "readings_due": return "/patients/triage";
    case "pending_payment": return row.visit_number ? `/visits/${row.visit_number}` : `/patients/${row.patient_id}/visits/${row.visit_id}`;
  }
}

async function markRead(pool: pg.Pool, userId: string, visitId: string, kind: Kind) {
  await pool.query(
    `INSERT INTO notification_reads (user_id, visit_id, kind)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, visit_id, kind) DO UPDATE SET read_at = now()`,
    [userId, visitId, kind],
  );
}

function readClinic(query: unknown) {
  const source = query !== null && typeof query === "object" ? query as Record<string, unknown> : {};
  const clinicId = typeof source.clinic_id === "string" ? source.clinic_id.trim() : "";
  if (!clinicId) return null;
  if (!z.string().uuid().safeParse(clinicId).success) throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  return clinicId;
}

import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, isUniqueViolation, parse } from "../http.js";
import { presentInvestigationRow } from "../investigation-helpers.js";
import { assertCan, can, canList, loadAccess, viewWhere } from "../permissions.js";
import { changed, noteActivity } from "./activity.js";

const labSchema = z.object({
  name: z.string().trim().min(1, "Enter the laboratory name").max(200),
  phone: z.string().trim().max(40).optional().transform((value) => value ?? ""),
  email: z.union([z.string().trim().email("Enter a valid email"), z.literal("")]).optional().transform((value) => value ?? ""),
  address: z.string().trim().max(500).optional().transform((value) => value ?? ""),
  notes: z.string().trim().max(1000).optional().transform((value) => value ?? ""),
  is_active: z.boolean().optional().transform((value) => value ?? true),
  clinic_ids: z.array(z.string().uuid()).optional(),
});

type LabBody = z.infer<typeof labSchema>;

const clinicsSchema = z.object({
  clinic_ids: z.array(z.string().uuid()),
});

const usersSchema = z.object({
  user_ids: z.array(z.string().uuid()),
});

const columns = `l.id, l.name, l.phone, l.email, l.address, l.notes, l.is_active,
  l.added_by, u.name AS added_by_name, l.created_at, l.updated_at, l.deleted_at,
  coalesce((
    SELECT json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY lower(c.name))
    FROM lab_clinics lc
    JOIN clinics c ON c.id = lc.clinic_id AND c.deleted_at IS NULL
    WHERE lc.lab_id = l.id
  ), '[]'::json) AS clinics,
  coalesce((
    SELECT json_agg(json_build_object('id', su.id, 'name', su.name, 'email', su.email, 'role', su.role) ORDER BY lower(su.name))
    FROM lab_users lu
    JOIN users su ON su.id = lu.user_id AND su.deleted_at IS NULL
    WHERE lu.lab_id = l.id
  ), '[]'::json) AS staff,
  (SELECT count(*)::int FROM lab_clinics lc WHERE lc.lab_id = l.id) AS clinic_count,
  (SELECT count(*)::int FROM lab_users lu WHERE lu.lab_id = l.id) AS staff_count,
  (SELECT count(*)::int FROM patient_visit_investigations i WHERE i.lab_id = l.id) AS work_count`;

export function registerLabs(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/labs", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "lab")) throw new ApplicationError(403, "forbidden", "You cannot view laboratories");
    const where = viewWhere(access, request.user.sub, "lab", { owner: "l.added_by" });
    const query = request.query as { q?: string; active?: string };
    const values = [...where.params];
    const clauses = [`l.deleted_at IS NULL`, where.sql];
    if (query.q?.trim()) {
      values.push(`%${escapeLike(query.q.trim())}%`);
      clauses.push(`(l.name ILIKE $${values.length} ESCAPE '\\' OR l.phone ILIKE $${values.length} ESCAPE '\\' OR l.email ILIKE $${values.length} ESCAPE '\\')`);
    }
    if (query.active === "true") clauses.push("l.is_active");
    if (query.active === "false") clauses.push("NOT l.is_active");
    const result = await pool.query(
      `SELECT ${columns}
       FROM labs l JOIN users u ON u.id = l.added_by
       WHERE ${clauses.join(" AND ")}
       ORDER BY l.is_active DESC, lower(l.name)`,
      values,
    );
    return result.rows.map(presentLab);
  });

  app.get("/api/labs/options", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    const canPick =
      request.user.type === "super-admin"
      || request.user.type === "admin"
      || request.user.role === "Nurse"
      || canList(access, "triage")
      || canList(access, "visit")
      || can(access, request.user.sub, { resource: "triage", action: "update" })
      || can(access, request.user.sub, { resource: "visit", action: "update" });
    if (!canPick) throw new ApplicationError(403, "forbidden", "You cannot choose a laboratory");
    const clinicId = typeof (request.query as { clinic_id?: string }).clinic_id === "string"
      ? (request.query as { clinic_id: string }).clinic_id
      : "";
    if (!isUuid(clinicId)) throw new ApplicationError(422, "invalid_body", "clinic_id: Choose a clinic");
    const result = await pool.query(
      `SELECT l.id, l.name, l.phone, l.email
       FROM labs l
       JOIN lab_clinics lc ON lc.lab_id = l.id AND lc.clinic_id = $1
       WHERE l.deleted_at IS NULL AND l.is_active
       ORDER BY lower(l.name)`,
      [clinicId],
    );
    return { items: result.rows };
  });

  app.get("/api/labs/work", { preHandler: authenticate }, async (request) => {
    assertLabWorkActor(request.user);
    const isAdmin = request.user.type === "super-admin" || request.user.type === "admin";
    const query = readWorkQuery(request.query);
    const values: unknown[] = [];
    const baseClauses = [
      `v.deleted_at IS NULL`,
      `p.deleted_at IS NULL`,
      `i.status IN ('sent', 'result_uploaded', 'completed')`,
      `i.lab_id IS NOT NULL`,
    ];
    if (!isAdmin) {
      values.push(request.user.sub);
      baseClauses.push(`EXISTS (SELECT 1 FROM lab_users lu WHERE lu.lab_id = i.lab_id AND lu.user_id = $${values.length})`);
    }
    if (query.labId) {
      values.push(query.labId);
      baseClauses.push(`i.lab_id = $${values.length}`);
    }
    if (query.q) {
      const pattern = `%${escapeLike(query.q)}%`;
      values.push(pattern, pattern, pattern);
      const start = values.length - 2;
      baseClauses.push(`(
        p.name ILIKE $${start} ESCAPE '\\'
        OR p.mrn ILIKE $${start + 1} ESCAPE '\\'
        OR EXISTS (
          SELECT 1 FROM patient_visit_investigations qi
          WHERE qi.visit_id = v.id
            AND qi.lab_id IS NOT NULL
            AND qi.status IN ('sent', 'result_uploaded', 'completed')
            AND qi.name ILIKE $${start + 2} ESCAPE '\\'
        )
      )`);
    }
    const baseWhere = baseClauses.join(" AND ");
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
          p.gender AS patient_gender,
          p.nationality AS patient_nationality,
          EXTRACT(YEAR FROM age((v.created_at AT TIME ZONE 'UTC')::date, p.birthdate))::int AS patient_age_at_visit,
          count(i.id)::int AS test_count,
          count(*) FILTER (WHERE i.status = 'completed')::int AS completed_count,
          max(i.sent_at) AS sent_at,
          CASE
            WHEN count(i.id) > 0 AND count(*) FILTER (WHERE i.status = 'completed') = count(i.id) THEN 'completed'
            WHEN count(*) FILTER (WHERE i.status = 'completed') > 0
              AND count(*) FILTER (WHERE i.status <> 'completed') > 0 THEN 'partially_completed'
            WHEN count(*) FILTER (WHERE i.status = 'completed') = 0
              AND count(*) FILTER (WHERE i.status IN ('sent', 'result_uploaded')) > 0 THEN 'sent'
            ELSE 'other'
          END AS overall_status
        FROM patient_visits v
        JOIN clinics c ON c.id = v.clinic_id
        JOIN hotels h ON h.id = c.hotel_id
        JOIN patients p ON p.id = v.patient_id
        JOIN patient_visit_investigations i ON i.visit_id = v.id
        WHERE ${baseWhere}
        GROUP BY v.id, v.visit_number, v.patient_id, v.clinic_id, v.hotel_room_no, v.status,
                 c.name, h.name, p.name, p.mrn, p.gender, p.nationality, p.birthdate, v.created_at
      )`;
    const filterClause = query.overallStatus
      ? `WHERE overall_status = $${values.length + 1}`
      : "";
    const filterValues = query.overallStatus ? [...values, query.overallStatus] : values;

    const summaryResult = await pool.query<{ overall_status: string; count: number }>(
      `${visitStatsCte}
       SELECT overall_status, count(*)::int AS count
       FROM visit_stats
       GROUP BY overall_status`,
      values,
    );
    const summary = { all: 0, sent: 0, partially_completed: 0, completed: 0 };
    for (const row of summaryResult.rows) {
      summary.all += row.count;
      if (row.overall_status === "sent") summary.sent = row.count;
      if (row.overall_status === "partially_completed") summary.partially_completed = row.count;
      if (row.overall_status === "completed") summary.completed = row.count;
    }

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
         CASE overall_status WHEN 'sent' THEN 0 WHEN 'partially_completed' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
         sent_at DESC NULLS LAST
       LIMIT $${filterValues.length + 1} OFFSET $${filterValues.length + 2}`,
      [...filterValues, query.pageSize, (page - 1) * query.pageSize],
    );
    return {
      items: result.rows.map((row) => ({
        visit_id: String(row.visit_id),
        visit_number: typeof row.visit_number === "string" ? row.visit_number : null,
        patient_id: String(row.patient_id),
        clinic_id: String(row.clinic_id),
        clinic_name: String(row.clinic_name),
        hotel_name: String(row.hotel_name),
        hotel_room_no: typeof row.hotel_room_no === "string" ? row.hotel_room_no : null,
        visit_status: String(row.visit_status),
        patient_name: String(row.patient_name),
        patient_mrn: String(row.patient_mrn),
        patient_gender: typeof row.patient_gender === "string" ? row.patient_gender : null,
        patient_nationality: typeof row.patient_nationality === "string" ? row.patient_nationality : null,
        patient_age_at_visit: typeof row.patient_age_at_visit === "number" ? row.patient_age_at_visit : null,
        test_count: Number(row.test_count ?? 0),
        completed_count: Number(row.completed_count ?? 0),
        overall_status: String(row.overall_status),
        sent_at: row.sent_at ? new Date(String(row.sent_at)).toISOString() : null,
      })),
      total,
      page,
      page_size: query.pageSize,
      summary,
    };
  });

  app.get("/api/labs/work/:visitId", { preHandler: authenticate }, async (request) => {
    assertLabWorkActor(request.user);
    const { visitId } = request.params as { visitId: string };
    assertUuid(visitId, "Visit was not found");
    const isAdmin = request.user.type === "super-admin" || request.user.type === "admin";
    const values: unknown[] = [visitId];
    const clauses = [
      `i.visit_id = $1`,
      `v.deleted_at IS NULL`,
      `p.deleted_at IS NULL`,
      `i.status IN ('sent', 'result_uploaded', 'completed')`,
      `i.lab_id IS NOT NULL`,
    ];
    if (!isAdmin) {
      values.push(request.user.sub);
      clauses.push(`EXISTS (SELECT 1 FROM lab_users lu WHERE lu.lab_id = i.lab_id AND lu.user_id = $${values.length})`);
    }
    const result = await pool.query(
      `SELECT i.*,
              l.name AS lab_name,
              o.name AS ordered_by_name,
              col.name AS collected_by_name,
              s.name AS sent_by_name,
              r.name AS result_uploaded_by_name
       FROM patient_visit_investigations i
       JOIN patient_visits v ON v.id = i.visit_id
       JOIN patients p ON p.id = v.patient_id
       JOIN labs l ON l.id = i.lab_id
       LEFT JOIN users o ON o.id = i.ordered_by
       LEFT JOIN users col ON col.id = i.collected_by
       LEFT JOIN users s ON s.id = i.sent_by
       LEFT JOIN users r ON r.id = i.result_uploaded_by
       WHERE ${clauses.join(" AND ")}
       ORDER BY
         CASE i.status WHEN 'sent' THEN 0 WHEN 'result_uploaded' THEN 1 ELSE 2 END,
         i.sent_at DESC NULLS LAST, i.ordered_at ASC`,
      values,
    );
    return {
      items: result.rows.map((row) => ({
        ...presentInvestigationRow(row as Record<string, unknown>),
        lab_id: typeof row.lab_id === "string" ? row.lab_id : null,
        lab_name: typeof row.lab_name === "string" ? row.lab_name : null,
      })),
    };
  });

  app.get("/api/labs/:id", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const row = await findLab(pool, id);
    if (!row || row.deleted_at) throw new ApplicationError(404, "not_found", "Laboratory was not found");
    await assertCan(pool, request, { resource: "lab", action: "view", ownerId: String(row.added_by) });
    return presentLab(row);
  });

  app.post("/api/labs", { preHandler: authenticate }, async (request, reply) => {
    await assertCan(pool, request, { resource: "lab", action: "create" });
    const body = parse(labSchema, request.body);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<{ id: string }>(
        `INSERT INTO labs (name, phone, email, address, notes, is_active, added_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [body.name, body.phone, body.email, body.address, body.notes, body.is_active, request.user.sub],
      );
      const createdId = result.rows[0]?.id;
      if (!createdId) throw new ApplicationError(500, "internal_error", "Laboratory could not be saved");
      if (body.clinic_ids) await replaceLabClinics(client, createdId, body.clinic_ids);
      await client.query("COMMIT");
      const created = await findLab(pool, createdId);
      noteActivity(request, { entity: "lab", entityId: createdId, summary: `Added laboratory ${body.name}` });
      return reply.status(201).send(presentLab(created));
    } catch (error) {
      await client.query("ROLLBACK");
      if (isUniqueViolation(error)) throw new ApplicationError(409, "lab_exists", "name: A laboratory with this name already exists");
      throw error;
    } finally {
      client.release();
    }
  });

  app.patch("/api/labs/:id", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const body = parse(labSchema, request.body);
    const current = await pool.query<LabBody & { added_by: string }>(
      "SELECT added_by, name, phone, email, address, notes, is_active FROM labs WHERE id = $1 AND deleted_at IS NULL",
      [id],
    );
    const previous = current.rows[0];
    if (!previous) throw new ApplicationError(404, "not_found", "Laboratory was not found");
    await assertCan(pool, request, { resource: "lab", action: "update", ownerId: previous.added_by });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE labs
         SET name = $2, phone = $3, email = $4, address = $5, notes = $6, is_active = $7, updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL`,
        [id, body.name, body.phone, body.email, body.address, body.notes, body.is_active],
      );
      if (body.clinic_ids) await replaceLabClinics(client, id, body.clinic_ids);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if (isUniqueViolation(error)) throw new ApplicationError(409, "lab_exists", "name: A laboratory with this name already exists");
      throw error;
    } finally {
      client.release();
    }
    noteActivity(request, {
      entity: "lab",
      entityId: id,
      summary: `Updated laboratory ${body.name}`,
      changes: [
        changed("Name", previous.name, body.name),
        changed("Phone", previous.phone || null, body.phone || null),
        changed("Email", previous.email || null, body.email || null),
        changed("Address", previous.address || null, body.address || null),
        changed("Notes", previous.notes || null, body.notes || null),
        changed("Status", previous.is_active ? "Active" : "Inactive", body.is_active ? "Active" : "Inactive"),
      ].filter((item) => item !== null),
    });
    return presentLab(await findLab(pool, id));
  });

  app.put("/api/labs/:id/clinics", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const body = parse(clinicsSchema, request.body);
    const current = await pool.query<{ added_by: string; name: string }>(
      "SELECT added_by, name FROM labs WHERE id = $1 AND deleted_at IS NULL",
      [id],
    );
    if (!current.rows[0]) throw new ApplicationError(404, "not_found", "Laboratory was not found");
    await assertCan(pool, request, { resource: "lab", action: "update", ownerId: current.rows[0].added_by });
    await replaceLabClinics(pool, id, body.clinic_ids);
    noteActivity(request, {
      entity: "lab",
      entityId: id,
      summary: `Updated clinics for laboratory ${current.rows[0].name}`,
    });
    return presentLab(await findLab(pool, id));
  });

  app.put("/api/labs/:id/users", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const body = parse(usersSchema, request.body);
    const current = await pool.query<{ added_by: string; name: string }>(
      "SELECT added_by, name FROM labs WHERE id = $1 AND deleted_at IS NULL",
      [id],
    );
    if (!current.rows[0]) throw new ApplicationError(404, "not_found", "Laboratory was not found");
    await assertCan(pool, request, { resource: "lab", action: "update", ownerId: current.rows[0].added_by });
    await replaceLabUsers(pool, id, body.user_ids);
    noteActivity(request, {
      entity: "lab",
      entityId: id,
      summary: `Updated staff for laboratory ${current.rows[0].name}`,
    });
    return presentLab(await findLab(pool, id));
  });

  app.delete("/api/labs/:id", { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const current = await pool.query<{ added_by: string; name: string }>(
      "SELECT added_by, name FROM labs WHERE id = $1 AND deleted_at IS NULL",
      [id],
    );
    if (!current.rows[0]) throw new ApplicationError(404, "not_found", "Laboratory was not found");
    await assertCan(pool, request, { resource: "lab", action: "delete", ownerId: current.rows[0].added_by });
    await pool.query("UPDATE labs SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL", [id]);
    noteActivity(request, { entity: "lab", entityId: id, summary: `Removed laboratory ${current.rows[0].name}` });
    return reply.status(204).send();
  });
}

/** Active lab linked to the visit clinic — used when sending investigations. */
export async function assertSendLab(db: pg.Pool | pg.PoolClient, labId: string, clinicId: string) {
  assertUuid(labId, "Choose a laboratory");
  const result = await db.query<{ id: string; name: string }>(
    `SELECT l.id, l.name
     FROM labs l
     JOIN lab_clinics lc ON lc.lab_id = l.id AND lc.clinic_id = $2
     WHERE l.id = $1 AND l.deleted_at IS NULL AND l.is_active`,
    [labId, clinicId],
  );
  const row = result.rows[0];
  if (!row) throw new ApplicationError(422, "unknown_lab", "Choose an active laboratory linked to this clinic");
  return row;
}

export async function userBelongsToLab(db: pg.Pool | pg.PoolClient, userId: string, labId: string | null | undefined) {
  if (!labId) return false;
  const result = await db.query(
    "SELECT 1 FROM lab_users WHERE lab_id = $1 AND user_id = $2 LIMIT 1",
    [labId, userId],
  );
  return (result.rowCount ?? 0) > 0;
}

async function replaceLabClinics(db: pg.Pool | pg.PoolClient, labId: string, clinicIds: string[]) {
  const unique = [...new Set(clinicIds)];
  if (unique.length > 0) {
    const found = await db.query<{ id: string }>(
      "SELECT id FROM clinics WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
      [unique],
    );
    if (found.rowCount !== unique.length) {
      throw new ApplicationError(422, "unknown_clinic", "One or more clinics were not found");
    }
  }
  await db.query("DELETE FROM lab_clinics WHERE lab_id = $1", [labId]);
  for (const clinicId of unique) {
    await db.query("INSERT INTO lab_clinics (lab_id, clinic_id) VALUES ($1, $2)", [labId, clinicId]);
  }
}

async function replaceLabUsers(db: pg.Pool | pg.PoolClient, labId: string, userIds: string[]) {
  const unique = [...new Set(userIds)];
  if (unique.length > 0) {
    const found = await db.query<{ id: string; role: string }>(
      "SELECT id, role FROM users WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL",
      [unique],
    );
    if (found.rowCount !== unique.length) {
      throw new ApplicationError(422, "unknown_user", "One or more users were not found");
    }
    const invalid = found.rows.find((row) => row.role !== "Lab Staff");
    if (invalid) {
      throw new ApplicationError(422, "invalid_role", "Only users with the Lab Staff position can be assigned to a laboratory");
    }
  }
  await db.query("DELETE FROM lab_users WHERE lab_id = $1", [labId]);
  for (const userId of unique) {
    await db.query("INSERT INTO lab_users (lab_id, user_id) VALUES ($1, $2)", [labId, userId]);
  }
}

async function findLab(pool: pg.Pool, id: string) {
  const result = await pool.query(`SELECT ${columns} FROM labs l JOIN users u ON u.id = l.added_by WHERE l.id = $1`, [id]);
  return result.rows[0] as Record<string, unknown> | undefined;
}

function presentLab(row: Record<string, unknown> | undefined) {
  if (!row) throw new ApplicationError(404, "not_found", "Laboratory was not found");
  return {
    id: String(row.id),
    name: String(row.name),
    phone: String(row.phone ?? ""),
    email: String(row.email ?? ""),
    address: String(row.address ?? ""),
    notes: String(row.notes ?? ""),
    is_active: Boolean(row.is_active),
    added_by: String(row.added_by),
    added_by_name: String(row.added_by_name ?? ""),
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at ?? null,
    clinics: Array.isArray(row.clinics) ? row.clinics : parseJsonArray(row.clinics),
    staff: Array.isArray(row.staff) ? row.staff : parseJsonArray(row.staff),
    clinic_count: Number(row.clinic_count ?? 0),
    staff_count: Number(row.staff_count ?? 0),
    work_count: Number(row.work_count ?? 0),
  };
}

function parseJsonArray(value: unknown) {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function assertLabWorkActor(user: { type: string; role: string }) {
  const isAdmin = user.type === "super-admin" || user.type === "admin";
  if (!isAdmin && user.role !== "Lab Staff") {
    throw new ApplicationError(403, "forbidden", "Only lab staff can view lab work");
  }
}

function readWorkQuery(raw: unknown) {
  const query = (raw ?? {}) as Record<string, unknown>;
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 25));
  const overallStatus = typeof query.overall_status === "string"
    && ["sent", "partially_completed", "completed"].includes(query.overall_status)
    ? query.overall_status
    : "";
  const labId = typeof query.lab_id === "string" && isUuid(query.lab_id) ? query.lab_id : "";
  const q = typeof query.q === "string" ? query.q.trim() : "";
  return { page, pageSize, overallStatus, labId, q };
}

function escapeLike(value: string) {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function isUuid(id: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

function assertUuid(id: string, message = "Laboratory was not found") {
  if (!isUuid(id)) {
    throw new ApplicationError(
      message === "Laboratory was not found" ? 404 : 422,
      message === "Laboratory was not found" ? "not_found" : "invalid_body",
      message,
    );
  }
}

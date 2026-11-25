import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, isUniqueViolation, parse } from "../http.js";
import { findTourismArea, findTourismCity } from "./tourism.js";
import { assertCan, canList, loadAccess, viewWhere } from "../permissions.js";
import { changed, noteActivity } from "./activity.js";

const locationSchema = z.object({
  city: z.string().trim().min(1, "Choose a city"),
  area: z.string().trim().min(1, "Choose an area"),
  lat: z.number().nullable().optional(),
  lng: z.number().nullable().optional(),
});

const hospitalSchema = z.object({
  name: z.string().trim().min(1, "Enter the hospital name").max(200),
  location: locationSchema,
  phone: z.string().trim().min(3, "Enter a phone number").max(40),
  emergency_phone: z.string().trim().max(40).optional().transform((value) => value ?? ""),
  email: z.union([z.string().trim().email("Enter a valid email"), z.literal("")]).optional().transform((value) => value ?? ""),
  notes: z.string().trim().max(1000).optional().transform((value) => value ?? ""),
  is_active: z.boolean().optional().transform((value) => value ?? true),
});

type HospitalBody = z.infer<typeof hospitalSchema>;
type StoredLocation = { city?: string; area?: string; lat?: number | null; lng?: number | null };

const columns = `h.id, h.name, h.location, h.phone, h.emergency_phone, h.email, h.notes, h.is_active,
  h.added_by, u.name AS added_by_name, h.created_at, h.updated_at, h.deleted_at,
  (SELECT count(*)::int FROM patient_visits v WHERE v.referred_hospital_id = h.id AND v.deleted_at IS NULL) AS referral_count`;

export function registerHospitals(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/hospitals", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "hospital")) throw new ApplicationError(403, "forbidden", "You cannot view hospitals");
    const where = viewWhere(access, request.user.sub, "hospital", { owner: "h.added_by" });
    const result = await pool.query(
      `SELECT ${columns}
       FROM hospitals h JOIN users u ON u.id = h.added_by
       WHERE h.deleted_at IS NULL AND ${where.sql}
       ORDER BY h.is_active DESC, lower(h.name)`,
      where.params,
    );
    return result.rows;
  });

  // Short list for the referral picker. Any signed-in user who can refer needs it,
  // so it does not require the Hospitals permission and only returns active hospitals.
  app.get("/api/hospitals/options", { preHandler: authenticate }, async () => {
    const result = await pool.query(
      `SELECT h.id, h.name, h.location->>'city' AS city, h.location->>'area' AS area, h.phone, h.emergency_phone
       FROM hospitals h
       WHERE h.deleted_at IS NULL AND h.is_active
       ORDER BY lower(h.name)`,
    );
    return { items: result.rows };
  });

  app.get("/api/hospitals/:id", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const result = await pool.query(
      `SELECT ${columns} FROM hospitals h JOIN users u ON u.id = h.added_by WHERE h.id = $1 AND h.deleted_at IS NULL`,
      [id],
    );
    const row = result.rows[0] as { added_by: string } | undefined;
    if (!row) throw new ApplicationError(404, "not_found", "Hospital was not found");
    await assertCan(pool, request, { resource: "hospital", action: "view", ownerId: row.added_by });
    return row;
  });

  app.post("/api/hospitals", { preHandler: authenticate }, async (request, reply) => {
    await assertCan(pool, request, { resource: "hospital", action: "create" });
    const body = parse(hospitalSchema, request.body);
    const location = cleanLocation(body.location);
    try {
      const result = await pool.query<{ id: string }>(
        `INSERT INTO hospitals (name, location, phone, emergency_phone, email, notes, is_active, added_by)
         VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [body.name, JSON.stringify(location), body.phone, body.emergency_phone, body.email, body.notes, body.is_active, request.user.sub],
      );
      const createdId = result.rows[0]?.id;
      if (!createdId) throw new ApplicationError(500, "internal_error", "Hospital could not be saved");
      const created = await findHospital(pool, createdId);
      noteActivity(request, { entity: "hospital", entityId: createdId, summary: `Added hospital ${body.name}` });
      return reply.status(201).send(created);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApplicationError(409, "hospital_exists", "name: A hospital with this name already exists");
      throw error;
    }
  });

  app.patch("/api/hospitals/:id", { preHandler: authenticate }, async (request) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const body = parse(hospitalSchema, request.body);
    const location = cleanLocation(body.location);
    const current = await pool.query<HospitalBody & { added_by: string; location: StoredLocation | string }>(
      "SELECT added_by, name, location, phone, emergency_phone, email, notes, is_active FROM hospitals WHERE id = $1 AND deleted_at IS NULL",
      [id],
    );
    const previous = current.rows[0];
    if (!previous) throw new ApplicationError(404, "not_found", "Hospital was not found");
    await assertCan(pool, request, { resource: "hospital", action: "update", ownerId: previous.added_by });
    try {
      await pool.query(
        `UPDATE hospitals
         SET name = $2, location = $3::jsonb, phone = $4, emergency_phone = $5, email = $6, notes = $7, is_active = $8, updated_at = now()
         WHERE id = $1 AND deleted_at IS NULL`,
        [id, body.name, JSON.stringify(location), body.phone, body.emergency_phone, body.email, body.notes, body.is_active],
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApplicationError(409, "hospital_exists", "name: A hospital with this name already exists");
      throw error;
    }
    const place = locationOf(previous.location);
    noteActivity(request, {
      entity: "hospital",
      entityId: id,
      summary: `Updated hospital ${body.name}`,
      changes: [
        changed("Name", previous.name, body.name),
        changed("City", place.city, location.city),
        changed("Area", place.area, location.area),
        changed("Map pin", pin(place.lat, place.lng), pin(location.lat, location.lng)),
        changed("Phone", previous.phone, body.phone),
        changed("Emergency phone", previous.emergency_phone || null, body.emergency_phone || null),
        changed("Email", previous.email || null, body.email || null),
        changed("Notes", previous.notes || null, body.notes || null),
        changed("Status", previous.is_active ? "Active" : "Inactive", body.is_active ? "Active" : "Inactive"),
      ].filter((item) => item !== null),
    });
    return findHospital(pool, id);
  });

  app.delete("/api/hospitals/:id", { preHandler: authenticate }, async (request, reply) => {
    const { id } = request.params as { id: string };
    assertUuid(id);
    const current = await pool.query<{ added_by: string; name: string }>("SELECT added_by, name FROM hospitals WHERE id = $1 AND deleted_at IS NULL", [id]);
    if (!current.rows[0]) throw new ApplicationError(404, "not_found", "Hospital was not found");
    await assertCan(pool, request, { resource: "hospital", action: "delete", ownerId: current.rows[0].added_by });
    // Soft delete: visits referred here keep pointing at the row, so their hospital name stays readable.
    await pool.query("UPDATE hospitals SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL", [id]);
    noteActivity(request, { entity: "hospital", entityId: id, summary: `Removed hospital ${current.rows[0].name}` });
    return reply.status(204).send();
  });
}

/** Active, not-deleted hospital for a new referral. */
export async function assertReferralHospital(db: pg.Pool | pg.PoolClient, id: string) {
  assertUuid(id, "Choose the hospital the patient is referred to");
  const result = await db.query<{ id: string; name: string }>(
    "SELECT id, name FROM hospitals WHERE id = $1 AND deleted_at IS NULL AND is_active",
    [id],
  );
  const row = result.rows[0];
  if (!row) throw new ApplicationError(422, "unknown_hospital", "Choose an active hospital from the list");
  return row;
}

async function findHospital(pool: pg.Pool, id: string) {
  const result = await pool.query(`SELECT ${columns} FROM hospitals h JOIN users u ON u.id = h.added_by WHERE h.id = $1`, [id]);
  return result.rows[0];
}

function cleanLocation(location: HospitalBody["location"]) {
  if (!findTourismCity(location.city)) throw new ApplicationError(422, "unknown_city", "city: Choose a city from the list");
  if (!findTourismArea(location.city, location.area)) throw new ApplicationError(422, "unknown_area", "area: Choose an area that belongs to this city");
  const lat = typeof location.lat === "number" && Number.isFinite(location.lat) ? location.lat : null;
  const lng = typeof location.lng === "number" && Number.isFinite(location.lng) ? location.lng : null;
  return { city: location.city, area: location.area, lat: lat != null && lng != null ? lat : null, lng: lat != null && lng != null ? lng : null };
}

function locationOf(value: StoredLocation | string) {
  const location = typeof value === "string" ? JSON.parse(value) as StoredLocation : value;
  return { city: location.city ?? "", area: location.area ?? "", lat: location.lat ?? null, lng: location.lng ?? null };
}

function pin(lat: number | null, lng: number | null) {
  if (lat == null || lng == null) return "Empty";
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

function assertUuid(id: string, message = "Hospital was not found") {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw new ApplicationError(message === "Hospital was not found" ? 404 : 422, message === "Hospital was not found" ? "not_found" : "invalid_body", message);
  }
}

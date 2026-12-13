import type pg from "pg";
import { hashPassword } from "../password.js";

/** Fixed ids so restarts stay idempotent. */
const fixedDoctorRoleId = "33333333-3333-4333-8333-333333333333";
const fixedNurseRoleId = "44444444-4444-4444-8444-444444444444";

/** Insert the role unless one with the same id or active name exists; return the id in use. */
async function ensureAccessRole(pool: pg.Pool, id: string, name: string, description: string) {
  await pool.query(
    `INSERT INTO access_roles (id, name, description) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [id, name, description],
  );
  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM access_roles
     WHERE id = $1 OR (lower(name) = lower($2) AND deleted_at IS NULL)
     ORDER BY (id = $1) DESC LIMIT 1`,
    [id, name],
  );
  return existing.rows[0]?.id ?? id;
}
const hotelHurghadaId = "a1111111-1111-4111-8111-111111111101";
const hotelSharmId = "a1111111-1111-4111-8111-111111111102";
const clinicMamshaId = "b1111111-1111-4111-8111-111111111101";
const clinicGounaId = "b1111111-1111-4111-8111-111111111102";
const clinicNaamaId = "b1111111-1111-4111-8111-111111111103";
const doctorSaraId = "c1111111-1111-4111-8111-111111111101";
const doctorOmarId = "c1111111-1111-4111-8111-111111111102";
const doctorNourId = "c1111111-1111-4111-8111-111111111103";
const doctorKarimId = "c1111111-1111-4111-8111-111111111104";
const doctorMayaId = "c1111111-1111-4111-8111-111111111105";
const nurseLaylaId = "d1111111-1111-4111-8111-111111111101";
const nurseHassanId = "d1111111-1111-4111-8111-111111111102";
const nurseMonaId = "d1111111-1111-4111-8111-111111111103";
const nurseYoussefId = "d1111111-1111-4111-8111-111111111104";
const nurseRaniaId = "d1111111-1111-4111-8111-111111111105";

const dummyPassword = "ChangeMe!2026";

const doctorPermissions = [
  "clinic.view.all",
  "patient.view.all",
  "visit.view.all",
  "triage.view.all",
] as const;

const nursePermissions = [
  "clinic.view.all",
  "patient.manage.all",
  "visit.manage.all",
  "triage.manage.all",
] as const;

/**
 * Dev fixtures: hotels, clinics, Doctor/Nurse access roles, and sample users.
 * Safe to run on every boot — skips rows that already exist. Never creates patients or visits,
 * so deleted ones stay deleted.
 */
export async function seedDummyOrg(pool: pg.Pool) {
  const admin = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE type = 'super-admin' AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1`,
  );
  const addedBy = admin.rows[0]?.id;
  if (!addedBy) return;

  const doctorRoleId = await ensureAccessRole(
    pool,
    fixedDoctorRoleId,
    "Doctor Role",
    "See patients, visits, and triage in assigned clinics. Pair with the Doctor job position.",
  );
  const nurseRoleId = await ensureAccessRole(
    pool,
    fixedNurseRoleId,
    "Nurse Role",
    "Register patients, manage visits, and run triage in assigned clinics. Pair with the Nurse job position.",
  );

  for (const permissionId of doctorPermissions) {
    await pool.query(
      `INSERT INTO access_role_permissions (role_id, permission_id)
       SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM permissions WHERE id = $2)
       ON CONFLICT DO NOTHING`,
      [doctorRoleId, permissionId],
    );
  }
  for (const permissionId of nursePermissions) {
    await pool.query(
      `INSERT INTO access_role_permissions (role_id, permission_id)
       SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM permissions WHERE id = $2)
       ON CONFLICT DO NOTHING`,
      [nurseRoleId, permissionId],
    );
  }

  await pool.query(
    `INSERT INTO hotels (id, name, location, added_by)
     VALUES
       ($1, 'Yaren Demo Hotel Hurghada', $2::jsonb, $5),
       ($3, 'Yaren Demo Resort Sharm', $4::jsonb, $5)
     ON CONFLICT (id) DO NOTHING`,
    [
      hotelHurghadaId,
      JSON.stringify({ city: "Hurghada", area: "El Mamsha", lat: 27.2374, lng: 33.8448 }),
      hotelSharmId,
      JSON.stringify({ city: "Sharm El Sheikh", area: "Naama Bay", lat: 27.9134, lng: 34.3278 }),
      addedBy,
    ],
  );

  await pool.query(
    `INSERT INTO clinics (id, name, hotel_id, added_by)
     VALUES
       ($1, 'Mamsha Clinic', $4, $6),
       ($2, 'El Gouna Clinic', $4, $6),
       ($3, 'Naama Bay Clinic', $5, $6)
     ON CONFLICT (id) DO NOTHING`,
    [clinicMamshaId, clinicGounaId, clinicNaamaId, hotelHurghadaId, hotelSharmId, addedBy],
  );

  await pool.query(
    `INSERT INTO clinic_wait_settings (clinic_id, triage_wait_minutes, doctor_wait_minutes, updated_by)
     SELECT id, 15, 30, $1 FROM clinics
     WHERE id = ANY($2::uuid[])
       AND NOT EXISTS (SELECT 1 FROM clinic_wait_settings s WHERE s.clinic_id = clinics.id)`,
    [addedBy, [clinicMamshaId, clinicGounaId, clinicNaamaId]],
  );

  const passwordHash = await hashPassword(dummyPassword);
  const users = [
    { id: doctorSaraId, name: "Dr. Sara Hassan", email: "doctor.sara@yaren.health", phone: "01000000011", role: "Doctor", accessRole: doctorRoleId },
    { id: doctorOmarId, name: "Dr. Omar Farid", email: "doctor.omar@yaren.health", phone: "01000000012", role: "Doctor", accessRole: doctorRoleId },
    { id: doctorNourId, name: "Dr. Nour El Din", email: "doctor.nour@yaren.health", phone: "01000000013", role: "Doctor", accessRole: doctorRoleId },
    { id: doctorKarimId, name: "Dr. Karim Saleh", email: "doctor.karim@yaren.health", phone: "01000000014", role: "Doctor", accessRole: doctorRoleId },
    { id: doctorMayaId, name: "Dr. Maya Ibrahim", email: "doctor.maya@yaren.health", phone: "01000000015", role: "Doctor", accessRole: doctorRoleId },
    { id: nurseLaylaId, name: "Nurse Layla Nabil", email: "nurse.layla@yaren.health", phone: "01000000021", role: "Nurse", accessRole: nurseRoleId },
    { id: nurseHassanId, name: "Nurse Hassan Ali", email: "nurse.hassan@yaren.health", phone: "01000000022", role: "Nurse", accessRole: nurseRoleId },
    { id: nurseMonaId, name: "Nurse Mona Adel", email: "nurse.mona@yaren.health", phone: "01000000023", role: "Nurse", accessRole: nurseRoleId },
    { id: nurseYoussefId, name: "Nurse Youssef Kamal", email: "nurse.youssef@yaren.health", phone: "01000000024", role: "Nurse", accessRole: nurseRoleId },
    { id: nurseRaniaId, name: "Nurse Rania Mostafa", email: "nurse.rania@yaren.health", phone: "01000000025", role: "Nurse", accessRole: nurseRoleId },
  ] as const;

  for (const user of users) {
    const existing = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE lower(email) = lower($1) AND deleted_at IS NULL`,
      [user.email],
    );
    let userId = existing.rows[0]?.id;
    if (!userId) {
      await pool.query(
        `INSERT INTO users (id, name, email, phone, type, role, password_hash, is_active, created_by)
         VALUES ($1, $2, $3, $4, 'staff', $5, $6, true, $7)
         ON CONFLICT (id) DO NOTHING`,
        [user.id, user.name, user.email, user.phone, user.role, passwordHash, addedBy],
      );
      userId = user.id;
    }

    await pool.query(
      `INSERT INTO user_access_roles (user_id, role_id, all_clinics)
       VALUES ($1, $2, true)
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [userId, user.accessRole],
    );
  }

  console.log("Dummy org ready: 2 hotels, 3 clinics, Doctor Role, Nurse Role, 5 doctors, 5 nurses (password ChangeMe!2026)");
}

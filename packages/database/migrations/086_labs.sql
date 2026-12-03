-- Laboratories that clinics send investigations to.
CREATE TABLE labs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  added_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE UNIQUE INDEX labs_name_active_unique ON labs (lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE lab_clinics (
  lab_id uuid NOT NULL REFERENCES labs (id) ON DELETE CASCADE,
  clinic_id uuid NOT NULL REFERENCES clinics (id) ON DELETE CASCADE,
  PRIMARY KEY (lab_id, clinic_id)
);

CREATE INDEX lab_clinics_clinic_id_idx ON lab_clinics (clinic_id);

CREATE TABLE lab_users (
  lab_id uuid NOT NULL REFERENCES labs (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (lab_id, user_id)
);

CREATE INDEX lab_users_user_id_idx ON lab_users (user_id);

ALTER TABLE patient_visit_investigations
  ADD COLUMN lab_id uuid REFERENCES labs (id);

CREATE INDEX patient_visit_investigations_lab_id_idx
  ON patient_visit_investigations (lab_id)
  WHERE lab_id IS NOT NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users
  ADD CONSTRAINT users_role_check
  CHECK (role IN ('Doctor', 'Nurse', 'Receptionist', 'Accountant', 'CEO', 'CTO', 'Lab Staff'));

INSERT INTO permissions (id, resource, action, ownership, clinic_scoped, description) VALUES
  ('lab.view.all', 'lab', 'view', 'all', false, 'See every laboratory.'),
  ('lab.view.own', 'lab', 'view', 'own', false, 'See only the laboratories you added.'),
  ('lab.create.all', 'lab', 'create', 'all', false, 'Add laboratories.'),
  ('lab.update.all', 'lab', 'update', 'all', false, 'Change any laboratory.'),
  ('lab.update.own', 'lab', 'update', 'own', false, 'Change only the laboratories you added.'),
  ('lab.delete.all', 'lab', 'delete', 'all', false, 'Remove any laboratory.'),
  ('lab.delete.own', 'lab', 'delete', 'own', false, 'Remove only the laboratories you added.'),
  ('lab.manage.all', 'lab', 'manage', 'all', false, 'Manage all laboratories: see, add, change, and remove every laboratory.');

-- Whoever can manage hotels gets the same on labs (shared network directory).
INSERT INTO access_role_permissions (role_id, permission_id)
SELECT rp.role_id, replace(rp.permission_id, 'hotel.', 'lab.')
FROM access_role_permissions rp
WHERE rp.permission_id LIKE 'hotel.%'
ON CONFLICT DO NOTHING;

INSERT INTO user_permission_grants (user_id, permission_id, all_clinics)
SELECT g.user_id, replace(g.permission_id, 'hotel.', 'lab.'), g.all_clinics
FROM user_permission_grants g
WHERE g.permission_id LIKE 'hotel.%'
ON CONFLICT (user_id, permission_id) DO NOTHING;

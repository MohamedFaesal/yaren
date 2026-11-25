-- Hospitals that Yaren clinics refer patients to.
CREATE TABLE hospitals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  -- { city, area, lat?, lng? }; the map pin is optional for hospitals.
  location jsonb NOT NULL,
  phone text NOT NULL,
  emergency_phone text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  added_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE UNIQUE INDEX hospitals_name_active_unique ON hospitals (lower(name)) WHERE deleted_at IS NULL;

INSERT INTO permissions (id, resource, action, ownership, clinic_scoped, description) VALUES
  ('hospital.view.all', 'hospital', 'view', 'all', false, 'See every hospital.'),
  ('hospital.view.own', 'hospital', 'view', 'own', false, 'See only the hospitals you added.'),
  ('hospital.create.all', 'hospital', 'create', 'all', false, 'Add hospitals, including from the referral form.'),
  ('hospital.update.all', 'hospital', 'update', 'all', false, 'Change any hospital.'),
  ('hospital.update.own', 'hospital', 'update', 'own', false, 'Change only the hospitals you added.'),
  ('hospital.delete.all', 'hospital', 'delete', 'all', false, 'Remove any hospital. Past referrals keep the hospital name.'),
  ('hospital.delete.own', 'hospital', 'delete', 'own', false, 'Remove only the hospitals you added. Past referrals keep the hospital name.'),
  ('hospital.manage.all', 'hospital', 'manage', 'all', false, 'Manage all hospitals: see, add, change, and remove every hospital.');

-- Whoever can do something with hotels gets the same on hospitals (both are shared directories).
INSERT INTO access_role_permissions (role_id, permission_id)
SELECT rp.role_id, replace(rp.permission_id, 'hotel.', 'hospital.')
FROM access_role_permissions rp
WHERE rp.permission_id LIKE 'hotel.%'
ON CONFLICT DO NOTHING;

INSERT INTO user_permission_grants (user_id, permission_id, all_clinics)
SELECT g.user_id, replace(g.permission_id, 'hotel.', 'hospital.'), g.all_clinics
FROM user_permission_grants g
WHERE g.permission_id LIKE 'hotel.%'
ON CONFLICT (user_id, permission_id) DO NOTHING;

-- Where a referred patient was sent.
ALTER TABLE patient_visits
  ADD COLUMN referred_hospital_id uuid REFERENCES hospitals (id),
  ADD COLUMN referred_at timestamptz;

CREATE INDEX patient_visits_referred_hospital_idx ON patient_visits (referred_hospital_id) WHERE referred_hospital_id IS NOT NULL;

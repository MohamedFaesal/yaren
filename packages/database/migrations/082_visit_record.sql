-- Doctor details printed in the Medical Report footer.
ALTER TABLE users
  ADD COLUMN specialty text NOT NULL DEFAULT '',
  ADD COLUMN syndicate_number text NOT NULL DEFAULT '',
  ADD COLUMN signature_path text;

-- Clinic contact details printed in the Medical Report footer.
ALTER TABLE clinics
  ADD COLUMN phone text NOT NULL DEFAULT '',
  ADD COLUMN alt_phone text NOT NULL DEFAULT '',
  ADD COLUMN email text NOT NULL DEFAULT '',
  ADD COLUMN website text NOT NULL DEFAULT '',
  ADD COLUMN address text NOT NULL DEFAULT '';

-- Edited versions of a visit's report. The clinical encounter itself is never changed;
-- the latest version (if any) is what the Visit Summary and Medical Report show.
CREATE TABLE visit_report_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id uuid NOT NULL REFERENCES patient_visits (id) ON DELETE CASCADE,
  version integer NOT NULL,
  content jsonb NOT NULL,
  change_note text NOT NULL DEFAULT '',
  edited_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (visit_id, version)
);

CREATE INDEX visit_report_versions_visit_idx ON visit_report_versions (visit_id, version DESC);

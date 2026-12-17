-- When the doctor is changed on a visit waiting to be seen, remember when and from whom,
-- so the new doctor's notification says "assigned to you" at the time of the change.
ALTER TABLE patient_visits
  ADD COLUMN doctor_changed_at timestamptz,
  ADD COLUMN previous_doctor_id uuid REFERENCES users (id) ON DELETE SET NULL;

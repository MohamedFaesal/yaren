-- When the nurse is changed on a visit under nursing care, remember when and from whom,
-- so the new nurse's notification says "assigned to you" at the time of the change.
ALTER TABLE patient_visits
  ADD COLUMN nurse_changed_at timestamptz,
  ADD COLUMN previous_nurse_id uuid REFERENCES users (id) ON DELETE SET NULL;

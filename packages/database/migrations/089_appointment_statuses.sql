-- Appointment booking statuses + slot metadata on patient_visits.

ALTER TABLE patient_visits DROP CONSTRAINT IF EXISTS patient_visits_status_check;

ALTER TABLE patient_visits
  ADD CONSTRAINT patient_visits_status_check
  CHECK (status IN (
    'scheduled',
    'checked_in',
    'cancelled',
    'rescheduled',
    'no_show',
    'waiting_for_triage',
    'triage_in_progress',
    'to_doctor',
    'consultation_in_progress',
    'seen',
    'waiting_for_investigation',
    'under_nursing_care',
    'encounter_complete',
    'referred',
    'pending_payment',
    'patient_left'
  ));

ALTER TABLE patient_visits
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS appointment_type text,
  ADD COLUMN IF NOT EXISTS appointment_number text,
  ADD COLUMN IF NOT EXISTS appointment_notify boolean NOT NULL DEFAULT false;

ALTER TABLE patient_visits DROP CONSTRAINT IF EXISTS patient_visits_appointment_type_check;
ALTER TABLE patient_visits
  ADD CONSTRAINT patient_visits_appointment_type_check
  CHECK (appointment_type IS NULL OR appointment_type IN ('consultation', 'follow_up', 'procedure'));

CREATE TABLE IF NOT EXISTS appointment_number_years (
  year integer PRIMARY KEY,
  last_number integer NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX IF NOT EXISTS patient_visits_appointment_number_unique
  ON patient_visits (appointment_number)
  WHERE appointment_number IS NOT NULL;

-- One active booking per doctor + half-hour slot.
CREATE UNIQUE INDEX IF NOT EXISTS patient_visits_doctor_slot_unique
  ON patient_visits (assigned_doctor_id, scheduled_at)
  WHERE deleted_at IS NULL
    AND assigned_doctor_id IS NOT NULL
    AND scheduled_at IS NOT NULL
    AND status IN (
      'scheduled',
      'rescheduled',
      'checked_in',
      'waiting_for_triage',
      'triage_in_progress',
      'to_doctor',
      'consultation_in_progress',
      'seen',
      'waiting_for_investigation',
      'under_nursing_care',
      'pending_payment'
    );

CREATE INDEX IF NOT EXISTS patient_visits_scheduled_at_idx
  ON patient_visits (scheduled_at)
  WHERE scheduled_at IS NOT NULL AND deleted_at IS NULL;

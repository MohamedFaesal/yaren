-- How often the nurse must record readings for a patient under monitoring, in minutes.
-- Set by the doctor on Send to Nurse (default 1 hour) and changeable from the monitoring card.
-- Monitoring already running is left empty, so it raises no reminders until someone sets it.
ALTER TABLE patient_visits
  ADD COLUMN monitoring_interval_minutes integer
    CHECK (monitoring_interval_minutes IS NULL OR monitoring_interval_minutes IN (15, 30, 60, 120, 240));

-- "Readings due" notifications for the assigned nurse.
ALTER TABLE notification_reads DROP CONSTRAINT IF EXISTS notification_reads_kind_check;

ALTER TABLE notification_reads
  ADD CONSTRAINT notification_reads_kind_check
  CHECK (kind IN (
    'waiting_for_triage',
    'to_doctor',
    'nurse_record',
    'to_nurse',
    'doctor_note',
    'to_lab',
    'results_ready',
    'pending_payment',
    'readings_due'
  ));

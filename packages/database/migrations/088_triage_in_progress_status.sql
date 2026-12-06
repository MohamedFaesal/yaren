-- "Triage in Progress": the nurse pressed Start triage but has not sent the patient on yet.
ALTER TABLE patient_visits DROP CONSTRAINT IF EXISTS patient_visits_status_check;

ALTER TABLE patient_visits
  ADD CONSTRAINT patient_visits_status_check
  CHECK (status IN (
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

-- Visits whose triage was already started move to the new status.
INSERT INTO patient_visit_status_history (visit_id, from_status, to_status, changed_by, note)
SELECT v.id, 'waiting_for_triage', 'triage_in_progress', t.started_by, 'Triage already started'
FROM patient_visits v
JOIN patient_visit_triages t ON t.visit_id = v.id
WHERE v.status = 'waiting_for_triage' AND t.started_at IS NOT NULL AND t.completed_at IS NULL;

UPDATE patient_visits v
SET status = 'triage_in_progress',
    status_changed_at = now(),
    updated_at = now()
FROM patient_visit_triages t
WHERE t.visit_id = v.id
  AND v.status = 'waiting_for_triage'
  AND t.started_at IS NOT NULL
  AND t.completed_at IS NULL;

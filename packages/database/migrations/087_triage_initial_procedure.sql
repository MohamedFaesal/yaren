-- Optional nurse note on any procedure done during triage.
ALTER TABLE patient_visit_triages ADD COLUMN initial_procedure text;

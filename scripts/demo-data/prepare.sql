-- Runs ONLY in the temporary copy (yaren_seed): clears patients and installs the simulated clock.
\if :{?seed_copy}
\else
  \echo 'prepare.sql must run in the temporary copy'
  \quit
\endif
SET search_path = public;
TRUNCATE patients, patient_visits, patient_visit_triages, patient_visit_encounters, patient_visit_encounter_files, patient_visit_investigations, patient_visit_management_plans, patient_visit_monitoring_assessments, patient_visit_nurse_observations, patient_visit_status_history, patient_visit_documents, patient_documents, visit_report_versions, notification_reads, invoices, invoice_visits, invoice_lines, invoice_payments, invoice_attachments, visit_number_years, patient_mrn_years, appointment_number_years;
DELETE FROM activity_logs WHERE entity IN ('patient','appointments','invoices','documents','visit','visits') OR path LIKE '/api/doctor-cases%';
ALTER SEQUENCE invoice_number_seq RESTART;
ALTER SEQUENCE payment_number_seq RESTART;
INSERT INTO lab_clinics (lab_id, clinic_id) SELECT l.id, c.id FROM labs l, clinics c WHERE l.deleted_at IS NULL AND c.deleted_at IS NULL ON CONFLICT DO NOTHING;
CREATE SCHEMA seedclock;
CREATE TABLE seedclock.clock (t timestamptz);
INSERT INTO seedclock.clock VALUES (pg_catalog.now());
CREATE FUNCTION seedclock.now() RETURNS timestamptz LANGUAGE sql STABLE AS 'SELECT t FROM seedclock.clock';
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_default = 'now()' LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER %I SET DEFAULT seedclock.now()', r.table_name, r.column_name);
  END LOOP;
END $$;
ALTER DATABASE yaren_seed SET search_path = seedclock, pg_catalog, public;

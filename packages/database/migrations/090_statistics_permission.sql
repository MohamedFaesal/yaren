-- System statistics: aggregate reporting across patients, care flow, investigations, finance,
-- appointments and staff, limited to the clinics chosen when the permission is assigned.
INSERT INTO permissions (id, resource, action, ownership, clinic_scoped, description) VALUES
  ('statistics.view.all', 'statistics', 'view', 'all', true, 'See system statistics and charts for the clinics you choose. Finance figures also need invoice view.')
ON CONFLICT DO NOTHING;

INSERT INTO access_role_permissions (role_id, permission_id) VALUES
  ('55555555-5555-4555-8555-555555555552', 'statistics.view.all')
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS patient_visits_clinic_created_idx
  ON patient_visits (clinic_id, created_at)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS invoice_payments_received_idx
  ON invoice_payments (received_at);

CREATE INDEX IF NOT EXISTS invoices_clinic_created_status_idx
  ON invoices (clinic_id, created_at, status);

CREATE INDEX IF NOT EXISTS patient_visit_investigations_ordered_idx
  ON patient_visit_investigations (ordered_at);

-- One invoice can cover several visits of the same patient. invoices.visit_id stays as
-- the visit the invoice was generated from; invoice_visits lists every visit it covers.
CREATE TABLE invoice_visits (
  invoice_id uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  visit_id uuid NOT NULL REFERENCES patient_visits (id),
  -- false once the invoice is voided or the visit is taken off a draft
  active boolean NOT NULL DEFAULT true,
  added_by uuid REFERENCES users (id),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (invoice_id, visit_id)
);

-- A visit can be on only one live invoice.
CREATE UNIQUE INDEX invoice_visits_one_live_per_visit ON invoice_visits (visit_id) WHERE active;

INSERT INTO invoice_visits (invoice_id, visit_id, active, added_by, added_at)
SELECT id, visit_id, status <> 'void', created_by, created_at FROM invoices;

DROP INDEX IF EXISTS invoices_one_live_per_visit;

-- Which visit a line belongs to (NULL only for lines added by staff with no visit),
-- and the invoice category it is shown under.
ALTER TABLE invoice_lines
  ADD COLUMN visit_id uuid REFERENCES patient_visits (id),
  ADD COLUMN category text NOT NULL DEFAULT 'procedures'
    CHECK (category IN ('professional', 'procedures', 'investigations', 'medications'));

UPDATE invoice_lines l SET visit_id = i.visit_id FROM invoices i WHERE i.id = l.invoice_id;

UPDATE invoice_lines l SET category = CASE
  WHEN l.source = 'visit_type' THEN 'professional'
  WHEN l.source IN ('medication', 'diluent') THEN 'medications'
  WHEN l.source = 'investigation' THEN 'investigations'
  WHEN l.source = 'catalog' AND s.service_type = 'Professional Services' THEN 'professional'
  WHEN l.source = 'catalog' AND s.service_type LIKE 'Investigations%' THEN 'investigations'
  ELSE 'procedures'
END
FROM invoice_lines l2 LEFT JOIN medical_services s ON s.id = l2.service_id
WHERE l2.id = l.id;

CREATE INDEX invoice_lines_visit_idx ON invoice_lines (visit_id);

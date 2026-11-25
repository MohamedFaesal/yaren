-- Charges & Billing: invoices built by the registrar per visit, partial payments in any
-- currency, settlement without full payment, voids with reasons, and invoice attachments.

-- "1 EUR = rate <currency>". The latest row per currency is the current clinic rate.
-- Each payment keeps the rate it used, so changing a rate never changes old payments.
CREATE TABLE exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  currency text NOT NULL CHECK (currency IN ('USD', 'EGP', 'GBP')),
  rate numeric(14, 6) NOT NULL CHECK (rate > 0),
  source text NOT NULL DEFAULT '',
  set_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX exchange_rates_currency_idx ON exchange_rates (currency, created_at DESC);

-- Illustrative starting rates; finance should replace them under Settings → Exchange rates.
INSERT INTO exchange_rates (currency, rate, source) VALUES
  ('USD', 1.083, 'Initial value – please update'),
  ('EGP', 58.25, 'Initial value – please update'),
  ('GBP', 0.869, 'Initial value – please update');

CREATE SEQUENCE invoice_number_seq;
CREATE SEQUENCE payment_number_seq;

CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number text NOT NULL UNIQUE,
  visit_id uuid NOT NULL REFERENCES patient_visits (id),
  patient_id uuid NOT NULL REFERENCES patients (id),
  clinic_id uuid NOT NULL REFERENCES clinics (id),
  currency text NOT NULL CHECK (currency IN ('EUR', 'EGP')),
  -- draft: lines being prepared · issued: open for payment · settled: closed without full payment · void: cancelled
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'settled', 'void')),
  notes text NOT NULL DEFAULT '',
  issued_at timestamptz,
  issued_by uuid REFERENCES users (id),
  settled_at timestamptz,
  settled_by uuid REFERENCES users (id),
  settlement_reason text NOT NULL DEFAULT '',
  written_off numeric(12, 2) NOT NULL DEFAULT 0,
  voided_at timestamptz,
  voided_by uuid REFERENCES users (id),
  void_reason text NOT NULL DEFAULT '',
  created_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One live invoice per visit; a voided invoice can be replaced.
CREATE UNIQUE INDEX invoices_one_live_per_visit ON invoices (visit_id) WHERE status <> 'void';
CREATE INDEX invoices_patient_idx ON invoices (patient_id, created_at DESC);
CREATE INDEX invoices_clinic_idx ON invoices (clinic_id, created_at DESC);

CREATE TABLE invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  position integer NOT NULL,
  -- where the line came from; 'custom' lines are typed by the registrar
  source text NOT NULL CHECK (source IN ('visit_type', 'procedure', 'associated', 'medication', 'diluent', 'investigation', 'catalog', 'custom')),
  source_ref text,
  service_id uuid REFERENCES medical_services (id),
  medication_id uuid REFERENCES medications (id),
  code text NOT NULL DEFAULT '',
  description text NOT NULL,
  group_label text NOT NULL DEFAULT '',
  quantity numeric(12, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_price numeric(12, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  -- snapshot of what the system suggested, to show what the registrar customized
  original_description text,
  original_quantity numeric(12, 2),
  original_unit_price numeric(12, 2),
  excluded boolean NOT NULL DEFAULT false,
  exclusion_note text NOT NULL DEFAULT '',
  created_by uuid REFERENCES users (id),
  updated_by uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX invoice_lines_invoice_idx ON invoice_lines (invoice_id, position);

CREATE TABLE invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_number text NOT NULL UNIQUE,
  invoice_id uuid NOT NULL REFERENCES invoices (id),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  currency text NOT NULL CHECK (currency IN ('EUR', 'USD', 'EGP', 'GBP')),
  -- 1 EUR = rate_paid <currency>, and 1 EUR = rate_invoice <invoice currency>, both frozen at payment time
  rate_paid numeric(14, 6) NOT NULL CHECK (rate_paid > 0),
  rate_invoice numeric(14, 6) NOT NULL CHECK (rate_invoice > 0),
  invoice_amount numeric(14, 2) NOT NULL CHECK (invoice_amount > 0),
  eur_amount numeric(14, 2) NOT NULL CHECK (eur_amount > 0),
  rate_overridden boolean NOT NULL DEFAULT false,
  rate_override_reason text NOT NULL DEFAULT '',
  method text NOT NULL CHECK (method IN ('cash', 'credit_card', 'debit_card', 'bank_transfer', 'online', 'other')),
  reference text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'recorded' CHECK (status IN ('recorded', 'voided')),
  received_by uuid NOT NULL REFERENCES users (id),
  received_at timestamptz NOT NULL DEFAULT now(),
  voided_at timestamptz,
  voided_by uuid REFERENCES users (id),
  void_reason text NOT NULL DEFAULT ''
);

CREATE INDEX invoice_payments_invoice_idx ON invoice_payments (invoice_id, received_at);

CREATE TABLE invoice_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices (id),
  file_path text NOT NULL,
  original_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL,
  note text NOT NULL DEFAULT '',
  uploaded_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES users (id),
  delete_reason text NOT NULL DEFAULT ''
);

CREATE INDEX invoice_attachments_invoice_idx ON invoice_attachments (invoice_id) WHERE deleted_at IS NULL;

-- Permissions. Invoices and payments follow the visit's clinic.
INSERT INTO permissions (id, resource, action, ownership, clinic_scoped, description) VALUES
  ('invoice.view.all', 'invoice', 'view', 'all', true, 'See invoices for visits in the clinics you choose.'),
  ('invoice.create.all', 'invoice', 'create', 'all', true, 'Generate invoices for visits in the clinics you choose.'),
  ('invoice.update.all', 'invoice', 'update', 'all', true, 'Edit invoice lines, issue invoices, and attach files.'),
  ('invoice.delete.all', 'invoice', 'delete', 'all', true, 'Void an invoice that has no recorded payments.'),
  ('invoice.manage.all', 'invoice', 'manage', 'all', true, 'Manage invoices: see, generate, edit, issue, and void.'),
  ('payment.view.all', 'payment', 'view', 'all', true, 'See payments recorded on invoices.'),
  ('payment.create.all', 'payment', 'create', 'all', true, 'Record payments against invoices.'),
  ('payment.manage.all', 'payment', 'manage', 'all', true, 'Manage payments: see and record payments.'),
  ('finance.update.all', 'finance', 'update', 'all', true, 'Finance approvals: settle invoices without full payment, reopen them, void payments, and override exchange rates.'),
  ('finance.manage.all', 'finance', 'manage', 'all', true, 'All finance approvals, including updating the clinic exchange rates.');

INSERT INTO access_roles (id, name, description) VALUES
  ('55555555-5555-4555-8555-555555555551', 'Cashier', 'See invoices and record payments.'),
  ('55555555-5555-4555-8555-555555555552', 'Finance Manager', 'Everything in billing: invoices, payments, settlements, voids, and exchange rates.'),
  ('55555555-5555-4555-8555-555555555553', 'Registrar Billing', 'Generate and edit invoices, attach files, and record payments.')
ON CONFLICT DO NOTHING;

INSERT INTO access_role_permissions (role_id, permission_id) VALUES
  ('55555555-5555-4555-8555-555555555551', 'invoice.view.all'),
  ('55555555-5555-4555-8555-555555555551', 'payment.view.all'),
  ('55555555-5555-4555-8555-555555555551', 'payment.create.all'),
  ('55555555-5555-4555-8555-555555555552', 'invoice.manage.all'),
  ('55555555-5555-4555-8555-555555555552', 'payment.manage.all'),
  ('55555555-5555-4555-8555-555555555552', 'finance.manage.all'),
  ('55555555-5555-4555-8555-555555555553', 'invoice.view.all'),
  ('55555555-5555-4555-8555-555555555553', 'invoice.create.all'),
  ('55555555-5555-4555-8555-555555555553', 'invoice.update.all'),
  ('55555555-5555-4555-8555-555555555553', 'payment.view.all'),
  ('55555555-5555-4555-8555-555555555553', 'payment.create.all')
ON CONFLICT DO NOTHING;

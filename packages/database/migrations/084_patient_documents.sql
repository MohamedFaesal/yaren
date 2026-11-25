-- Documents & Attachments: files users add to a patient's record, either tied to one
-- visit (lab report, referral letter) or to the patient (passport, insurance card).
-- Registration forms stay in patient_visit_documents and are listed alongside these.
CREATE TABLE patient_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES patients (id),
  -- NULL = patient-level document
  visit_id uuid REFERENCES patient_visits (id),
  -- clinic whose storage the file counts against (the visit it was added from)
  clinic_id uuid NOT NULL REFERENCES clinics (id),
  document_type text NOT NULL CHECK (document_type IN (
    'lab_result', 'imaging', 'clinical_photo', 'referral', 'consent',
    'medical_records', 'insurance', 'identification', 'other'
  )),
  title text NOT NULL,
  original_name text NOT NULL,
  file_path text NOT NULL,
  mime_type text NOT NULL,
  size_bytes integer NOT NULL CHECK (size_bytes >= 0),
  -- when the source issued it (e.g. lab report date), separate from when it was added here
  document_date date,
  note text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'scan', 'camera')),
  uploaded_by uuid NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  deleted_by uuid REFERENCES users (id),
  delete_reason text NOT NULL DEFAULT ''
);

CREATE INDEX patient_documents_patient_idx ON patient_documents (patient_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX patient_documents_clinic_idx ON patient_documents (clinic_id) WHERE deleted_at IS NULL;

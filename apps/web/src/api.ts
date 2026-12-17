import type { ProcedureDetails } from "@yaren/shared-kernel";

export type UserType = "super-admin" | "admin" | "staff";
export type Role = "Doctor" | "Nurse" | "Receptionist" | "Accountant" | "CEO" | "CTO" | "Lab Staff";

export type User = {
  id: string;
  name: string;
  email: string;
  phone: string;
  type: UserType;
  role: Role;
  is_active: boolean;
  photo_url?: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  access?: Access;
  assignments?: UserAssignment[];
  grants?: UserGrant[];
  clinics?: { all: boolean; items: { id: string; name: string }[] };
};

export type ActionGrant = { level: "all" | "own" | "none"; allClinics: boolean; clinicIds: string[] };
export type ResourceGrants = Record<"view" | "create" | "update" | "delete", ActionGrant>;
export type Access = { bypass: boolean } & Record<"user" | "hotel" | "hospital" | "lab" | "invoice" | "payment" | "finance" | "statistics" | "clinic" | "patient" | "visit" | "triage" | "activity" | "role", ResourceGrants>;

export type Permission = { id: string; resource: string; action: string; ownership: string; clinic_scoped: boolean; description: string };
export type AccessRole = {
  id: string;
  name: string;
  description: string;
  permission_ids: string[];
  assigned_count: number;
  scopes_clinics: boolean;
  created_at: string;
  updated_at: string;
};
export type UserAssignment = { id?: string; role_id: string; role_name?: string; all_clinics: boolean; clinic_ids: string[] };
export type UserGrant = { id?: string; permission_id: string; all_clinics: boolean; clinic_ids: string[] };

export type Location = { city: string; area: string; lat: number; lng: number };

export type Hospital = {
  id: string;
  name: string;
  location: { city: string; area: string; lat: number | null; lng: number | null };
  phone: string;
  emergency_phone: string;
  email: string;
  notes: string;
  is_active: boolean;
  referral_count: number;
  added_by: string;
  added_by_name: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

/** Active hospital as offered in the referral picker. */
export type HospitalOption = { id: string; name: string; city: string; area: string; phone: string; emergency_phone: string };

export type LabClinicRef = { id: string; name: string };
export type LabStaffRef = { id: string; name: string; email: string; role: string };

export type Lab = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  is_active: boolean;
  clinics: LabClinicRef[];
  staff: LabStaffRef[];
  clinic_count: number;
  staff_count: number;
  work_count: number;
  added_by: string;
  added_by_name: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type LabOption = { id: string; name: string; phone: string; email: string };

export type TourismArea = { name: string; lat: number; lng: number };
export type TourismCity = { name: string; lat: number; lng: number; areas: TourismArea[] };

export type Hotel = {
  id: string;
  name: string;
  location: Location;
  added_by: string;
  added_by_name: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type Clinic = {
  id: string;
  name: string;
  hotel_id: string;
  hotel_name: string;
  city: string;
  area: string;
  lat: number;
  lng: number;
  phone?: string;
  alt_phone?: string;
  email?: string;
  website?: string;
  address?: string;
  added_by: string;
  added_by_name: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

/** Doctor details printed on medical reports. */
export type ReportCredentials = { specialty: string; syndicate_number: string; signature_url: string | null };

/** Editable report text; each save is a new version. */
export type VisitReportContent = {
  chief_complaint: string;
  history_of_present_illness: string;
  past_history: string;
  examination: string;
  diagnosis: string;
  management_plan: string;
};

export type VisitRecordOutcome = "open" | "in_clinic" | "left" | "referred";

export type PaymentCurrency = "EUR" | "USD" | "EGP" | "GBP";
export type PaymentMethod = "cash" | "credit_card" | "debit_card" | "bank_transfer" | "online" | "other";
export type InvoicePaymentStatus = "draft" | "unpaid" | "partially_paid" | "paid" | "settled" | "void";

export type ExchangeRate = { currency: "USD" | "EGP" | "GBP"; rate: number; source: string; created_at: string; set_by_name: string | null };

export type InvoiceCategory = "professional" | "procedures" | "investigations" | "medications";

export type InvoiceVisit = {
  id: string;
  visit_number: string;
  visit_date: string;
  clinic_name: string;
  doctor_name: string | null;
  visit_type_name: string | null;
  is_primary: boolean;
  subtotal: number;
};

export type EligibleVisit = {
  id: string;
  visit_number: string;
  visit_date: string;
  status: string;
  clinic_name: string;
  doctor_name: string | null;
  visit_type_name: string | null;
  invoice_id: string | null;
  invoice_number: string | null;
  can_invoice: boolean;
  estimated_total: number;
};

export type InvoiceLine = {
  id: string;
  position: number;
  visit_id: string | null;
  category: InvoiceCategory;
  source: "visit_type" | "procedure" | "associated" | "medication" | "diluent" | "investigation" | "catalog" | "custom";
  service_id: string | null;
  code: string;
  description: string;
  group_label: string;
  quantity: number;
  unit_price: number;
  amount: number;
  original_description: string | null;
  original_quantity: number | null;
  original_unit_price: number | null;
  excluded: boolean;
  exclusion_note: string;
  updated_at: string;
  updated_by_name: string | null;
};

export type InvoicePayment = {
  id: string;
  payment_number: string;
  amount: number;
  currency: PaymentCurrency;
  rate_paid: number;
  rate_invoice: number;
  invoice_amount: number;
  eur_amount: number;
  rate_overridden: boolean;
  rate_override_reason: string;
  method: PaymentMethod;
  reference: string;
  note: string;
  status: "recorded" | "voided";
  received_at: string;
  received_by_name: string;
  voided_at: string | null;
  void_reason: string;
  voided_by_name: string | null;
};

export type InvoiceAttachment = { id: string; original_name: string; mime_type: string; size_bytes: number; note: string; created_at: string; uploaded_by_name: string; file_url: string };

export type Invoice = {
  id: string;
  invoice_number: string;
  visit_id: string;
  visit_number: string;
  visit_date: string;
  patient_id: string;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string | null;
  patient_birthdate: string | null;
  patient_nationality: string | null;
  clinic_name: string;
  clinic_address: string | null;
  currency: "EUR" | "EGP";
  status: "draft" | "issued" | "settled" | "void";
  payment_status: InvoicePaymentStatus;
  notes: string;
  total: number;
  paid: number;
  outstanding: number;
  written_off: number;
  settlement_reason: string;
  void_reason: string;
  created_at: string;
  updated_at: string;
  created_by_name: string | null;
  issued_at: string | null;
  issued_by_name: string | null;
  settled_at: string | null;
  settled_by_name: string | null;
  voided_at: string | null;
  voided_by_name: string | null;
  visits: InvoiceVisit[];
  lines: InvoiceLine[];
  payments: InvoicePayment[];
  attachments: InvoiceAttachment[];
};

export type VisitBilling = {
  invoice: Invoice | null;
  voided_invoices: { invoice_number: string; void_reason: string; voided_at: string }[];
  eligible_visits: EligibleVisit[];
  permissions: { create_invoice: boolean; edit_invoice: boolean; void_invoice: boolean; view_payments: boolean; record_payment: boolean; finance: boolean };
  rates: ExchangeRate[];
  currency: "EUR" | "EGP";
};

export type PatientDocumentType = "lab_result" | "imaging" | "clinical_photo" | "referral" | "consent" | "medical_records" | "insurance" | "identification" | "other";

export type PatientDocument = {
  id: string;
  visit_id: string | null;
  visit_number: string | null;
  document_type: PatientDocumentType;
  title: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  document_date: string | null;
  note: string;
  source: "upload" | "scan" | "camera";
  created_at: string;
  updated_at: string;
  uploaded_by_name: string;
  updated_by_name: string | null;
  /** Registration forms are listed here but managed from the visit page. */
  registration: boolean;
  file_url: string;
};

export type PatientDocuments = { items: PatientDocument[]; storage: { used_bytes: number; limit_bytes: number }; can_write: boolean; visit_id: string };

/** Everything the Completed Visit window shows. */
export type VisitRecord = {
  visit: PatientVisit;
  patient: { name: string; mrn: string; gender: string | null; birthdate: string | null; nationality: string | null } | null;
  clinic: { name: string; phone: string; alt_phone: string; email: string; website: string; address: string; hotel_name: string; city: string | null; area: string | null } | null;
  doctor: { id: string; name: string; specialty: string; syndicate_number: string; signature_url: string | null } | null;
  timeline: { registered_at: string | null; completed_at: string | null; left_at: string | null; ended_at: string | null; outcome: VisitRecordOutcome };
  encounter: ClinicalEncounter | null;
  encounter_finished: boolean;
  triage_vitals: { temperature_c: number | string | null; pulse: number | null; respiratory_rate: number | null; spo2: number | null; blood_pressure: string | null; completed_at: string | null } | null;
  investigations: EncounterInvestigation[];
  report: {
    content: VisitReportContent | null;
    version: number;
    versions: { version: number; change_note: string; edited_by_name: string; created_at: string }[];
    can_edit: boolean;
  };
  navigation: { index: number; total: number; visits: { visit_number: string; created_at: string; status: VisitCareStatus }[] };
};

export type Patient = {
  id: string;
  name: string;
  mrn: string;
  birthdate: string;
  nationality: string;
  gender: "male" | "female";
  added_by: string;
  added_by_name: string;
  identity_number: string | null;
  email: string | null;
  phone_number: string | null;
  alternative_phone_number: string | null;
  home_address: string | null;
  visit_count?: number;
  visits?: PatientVisit[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export type PatientMatch = Patient & {
  age: number | null;
  visit_count: number;
  reasons: string[];
  last_passport: string | null;
  last_visit: {
    passport_number: string | null;
    preferred_contact_method: "phone" | "email" | "whatsapp" | null;
    emergency_contact_name: string | null;
    emergency_contact_phone: string | null;
    emergency_contact_relationship: PatientVisit["emergency_contact_relationship"];
  } | null;
};

export type VisitDocument = {
  id: string;
  document_type: string;
  original_name: string;
  mime_type: string;
  file_url: string | null;
  created_at: string;
  updated_at: string;
};

export type PatientVisit = {
  id: string;
  patient_id: string;
  passport_number: string;
  preferred_contact_method: "phone" | "email" | "whatsapp" | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  emergency_contact_relationship: "spouse" | "son" | "daughter" | "father" | "mother" | "cousin" | "grandfather" | "grandmother" | "girlfriend" | "boyfriend" | null;
  hotel_checkin_date: string | null;
  hotel_checkout_date: string | null;
  hotel_room_no: string | null;
  visit_type?: VisitType;
  currency?: "EGP" | "EUR";
  professional_service_id?: string | null;
  professional_service_name?: string | null;
  professional_service_code?: string | null;
  referral_note?: string;
  referred_at?: string | null;
  referred_hospital_id?: string | null;
  referred_hospital_name?: string | null;
  referred_hospital_phone?: string | null;
  clinic_id: string;
  clinic_name: string;
  hotel_name: string;
  patient_nationality?: string;
  status?: VisitCareStatus;
  monitoring_status?: MonitoringStatus | null;
  investigation_phase?: InvestigationPhase | null;
  status_changed_at?: string;
  assigned_doctor_id?: string | null;
  assigned_doctor_name?: string | null;
  assigned_nurse_id?: string | null;
  assigned_nurse_name?: string | null;
  patient_age_at_visit?: number | null;
  patient_added_by?: string;
  patient_name?: string;
  patient_mrn?: string;
  visit_number?: string;
  appointment_number?: string | null;
  scheduled_at?: string | null;
  appointment_notify?: boolean;
  documents?: VisitDocument[];
  status_history?: VisitStatusEvent[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

export function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export type VisitCareStatus = "scheduled" | "checked_in" | "cancelled" | "rescheduled" | "no_show" | "waiting_for_triage" | "triage_in_progress" | "to_doctor" | "consultation_in_progress" | "seen" | "waiting_for_investigation" | "under_nursing_care" | "encounter_complete" | "referred" | "pending_payment" | "patient_left";
export type AppointmentType = "consultation" | "follow_up" | "procedure";
export type AppointmentStatus = "scheduled" | "checked_in" | "cancelled" | "rescheduled" | "no_show";
export type InvestigationPhase = "awaiting_collection" | "collected" | "at_lab" | "results_ready";

export function investigationPhaseLabel(phase?: InvestigationPhase | null) {
  if (phase === "awaiting_collection") return "Waiting for Sample Collection";
  if (phase === "collected") return "Sample Collected";
  if (phase === "at_lab") return "Sent to Lab";
  if (phase === "results_ready") return "Results Ready";
  return null;
}

export function visitStatusLabel(status?: VisitCareStatus | string | null) {
  if (status === "scheduled") return "Scheduled";
  if (status === "checked_in") return "Checked In";
  if (status === "cancelled") return "Cancelled";
  if (status === "rescheduled") return "Rescheduled";
  if (status === "no_show") return "No Show";
  if (status === "waiting_for_triage") return "Waiting for triage";
  if (status === "triage_in_progress") return "Triage in Progress";
  if (status === "to_doctor") return "Waiting for doctor";
  if (status === "consultation_in_progress") return "Consultation In Progress";
  if (status === "seen") return "Seen by the doctor";
  if (status === "waiting_for_investigation") return "Waiting for Investigation";
  if (status === "under_nursing_care") return "Under Nursing Care";
  if (status === "encounter_complete") return "Encounter Complete";
  if (status === "referred") return "Referred";
  if (status === "diagnosed") return "Diagnosed";
  if (status === "pending_payment") return "Pending payment";
  if (status === "patient_left") return "Patient Left";
  return "—";
}

export function appointmentTypeLabel(type?: AppointmentType | string | null) {
  if (type === "consultation") return "Consultation";
  if (type === "follow_up") return "Follow-up";
  if (type === "procedure") return "Procedure";
  return "—";
}

export function appointmentStatusClass(status?: AppointmentStatus | string | null) {
  if (status === "scheduled") return "bg-sky-100 text-sky-800";
  if (status === "checked_in") return "bg-emerald-100 text-emerald-800";
  if (status === "cancelled") return "bg-rose-100 text-rose-800";
  if (status === "rescheduled") return "bg-blue-100 text-blue-800";
  if (status === "no_show") return "bg-violet-100 text-violet-800";
  return "bg-surface-3 text-muted";
}

export type AppointmentItem = {
  id: string;
  visit_id: string;
  visit_number: string;
  appointment_number: string | null;
  patient_id: string;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string;
  patient_phone: string | null;
  patient_age: number | null;
  clinic_id: string;
  clinic_name: string;
  assigned_doctor_id: string | null;
  assigned_doctor_name: string | null;
  appointment_type: AppointmentType | string | null;
  professional_service_id: string | null;
  professional_service_name: string | null;
  professional_service_code: string | null;
  status: AppointmentStatus | string;
  scheduled_at: string | null;
  appointment_notify: boolean;
  visit_type: string;
  created_at: string;
  status_changed_at: string | null;
};

export type AppointmentsDashboard = {
  date: string;
  clinic_id: string | null;
  doctor_id: string | null;
  kpis: {
    scheduled: number;
    checked_in: number;
    cancelled: number;
    rescheduled: number;
    no_show: number;
  };
  day_schedule: AppointmentItem[];
  appointments: AppointmentItem[];
  calendar: Record<string, number>;
};

export type AppointmentSlot = {
  scheduled_at: string;
  time: string;
  available: boolean;
};

export function visitStatusText(visit: {
  status?: VisitCareStatus | string | null;
  investigation_phase?: InvestigationPhase | null;
}) {
  if (visit.status === "waiting_for_investigation") {
    return investigationPhaseLabel(visit.investigation_phase) ?? visitStatusLabel(visit.status);
  }
  return visitStatusLabel(visit.status);
}

export function visitStatusChips(visit: { status?: VisitCareStatus; monitoring_status?: MonitoringStatus | null }): VisitCareStatus[] {
  if (!visit.status) return [];
  if (visit.status === "waiting_for_investigation" && visit.monitoring_status === "in_progress") {
    return ["waiting_for_investigation", "under_nursing_care"];
  }
  return [visit.status];
}
export type VisitType = "new" | "follow-up";

export function visitTypeLabel(value: VisitType | null | undefined) {
  if (value === "follow-up") return "Follow-up";
  if (value === "new") return "New";
  return "—";
}

export type VisitStatusEvent = {
  from_status: string | null;
  to_status: string;
  changed_by_name: string | null;
  created_at: string;
};

export type TriageCategory = "emergency" | "urgent" | "normal";

export type TriageAllergy = { name: string; reaction?: string };
export type TriageMedication = { name: string };

export type VisitTriage = {
  id: string;
  visit_id: string;
  chief_complaint: string | null;
  temperature_c: number | string | null;
  pulse: number | null;
  respiratory_rate: number | null;
  spo2: number | null;
  blood_pressure: string | null;
  allergies: TriageAllergy[];
  medications: TriageMedication[];
  relevant_history: string[];
  relevant_history_items?: TriageMedication[];
  relevant_history_other: string | null;
  initial_assessment: string | null;
  initial_procedure: string | null;
  triage_category: TriageCategory | null;
  assigned_doctor_id: string | null;
  assigned_doctor_name?: string | null;
  started_by: string | null;
  started_by_name?: string | null;
  started_at: string | null;
  completed_by: string | null;
  completed_by_name?: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type VisitStatusHistory = {
  id: string;
  visit_id: string;
  from_status: VisitCareStatus | null;
  to_status: VisitCareStatus;
  changed_by: string | null;
  changed_by_name?: string | null;
  note: string | null;
  created_at: string;
};

export type TriageQueueItem = {
  id: string;
  visit_number?: string;
  patient_id: string;
  status: VisitCareStatus;
  investigation_phase?: InvestigationPhase | null;
  status_changed_at: string;
  assigned_doctor_id: string | null;
  assigned_doctor_name: string | null;
  assigned_nurse_id?: string | null;
  assigned_nurse_name?: string | null;
  hotel_room_no: string | null;
  clinic_id: string;
  clinic_name: string;
  hotel_name: string;
  patient_name: string;
  patient_mrn: string;
  patient_added_by: string;
  visit_type?: VisitType;
  triage_id: string | null;
  triage_category: TriageCategory | null;
  triage_completed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DoctorCase = {
  id: string;
  visit_number: string;
  /** Clinic service picked as "Visit Type" on the visit form. */
  professional_service_name?: string | null;
  professional_service_code?: string | null;
  patient_id: string;
  status: VisitCareStatus;
  investigation_phase?: InvestigationPhase | null;
  status_changed_at: string;
  assigned_doctor_id: string | null;
  assigned_doctor_name: string | null;
  assigned_nurse_id?: string | null;
  assigned_nurse_name?: string | null;
  hotel_room_no: string | null;
  clinic_id: string;
  clinic_name: string;
  hotel_name: string;
  patient_name: string;
  patient_mrn: string;
  visit_type?: VisitType;
  currency?: "EGP" | "EUR";
  triage_category: TriageCategory | null;
  chief_complaint: string | null;
  triage_completed_at: string | null;
  monitoring_status?: MonitoringStatus | null;
};

export type EncounterSystem = "general" | "heent" | "respiratory" | "cardiovascular" | "abdomen" | "cns" | "musculoskeletal" | "skin" | "other";

export type ClinicalEncounter = {
  chief_complaint: string;
  history_of_present_illness: string;
  past_history: string;
  medication_allergy_history: string;
  temperature_c: number | null;
  pulse: number | null;
  respiratory_rate: number | null;
  blood_pressure: string;
  spo2: number | null;
  pain_score: number | null;
  vitals_recorded_at: string | null;
  examination: {
    general_appearance: string;
    consciousness: string;
    nutrition: string;
    hydration: string;
    findings: string;
    notes: Partial<Record<EncounterSystem, string>>;
  };
  provisional_diagnoses: EncounterDiagnosis[];
  provisional_diagnosis: string;
  case_priority: CasePriority | "";
  investigations: EncounterInvestigation[];
  management_plan: string;
  allergies: TriageAllergy[];
  medications: TriageMedication[];
  medication_orders: MedicationOrder[];
  procedure_orders: ProcedureOrder[];
  patient_advices: PatientAdvice[];
};

export type Icd11Code = { code: string; title: string };

export type CasePriority = "stable" | "urgent" | "emergency";

export type EncounterDiagnosis = {
  id: string;
  code: string;
  title: string;
  source: "icd11" | "free_text";
};

export function casePriorityLabel(priority?: CasePriority | "" | null) {
  if (priority === "stable") return "Stable";
  if (priority === "urgent") return "Urgent";
  if (priority === "emergency") return "Emergency";
  return "—";
}

export function casePriorityClass(priority?: CasePriority | "" | null) {
  if (priority === "emergency") return "border-danger bg-danger-soft text-danger";
  if (priority === "urgent") return "border-warning bg-warning-soft text-warning";
  if (priority === "stable") return "border-success bg-success-soft text-success";
  return "border-line bg-surface text-muted-strong";
}

export type InvestigationStatus = "ordered" | "collected" | "sent" | "result_uploaded" | "completed" | "cancelled";
export type InvestigationPriority = "emergency" | "urgent" | "normal";

export type EncounterInvestigation = {
  id: string;
  service_id: string | null;
  name: string;
  code: string;
  unit: string;
  price: number | null;
  priority: InvestigationPriority;
  category?: string;
  status?: InvestigationStatus;
  requires_collection?: boolean;
  lab_id?: string | null;
  lab_name?: string | null;
  ordered_at?: string | null;
  ordered_by_name?: string | null;
  collected_at?: string | null;
  collected_by_name?: string | null;
  sent_at?: string | null;
  sent_by_name?: string | null;
  result_uploaded_at?: string | null;
  result_uploaded_by_name?: string | null;
  completed_at?: string | null;
  cancellation_reason?: string;
  result_file_url?: string | null;
  result_original_name?: string | null;
};

export type LabWorkItem = EncounterInvestigation & {
  lab_id: string | null;
  lab_name: string | null;
};

export type LabWorkVisit = {
  visit_id: string;
  visit_number?: string | null;
  patient_id: string;
  clinic_id: string;
  clinic_name: string;
  hotel_name: string;
  hotel_room_no: string | null;
  visit_status: string;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string | null;
  patient_nationality: string | null;
  patient_age_at_visit: number | null;
  test_count: number;
  completed_count: number;
  overall_status: InvestigationVisitOverallStatus;
  sent_at: string | null;
};

export type LabWorkPage = {
  items: LabWorkVisit[];
  total: number;
  page: number;
  page_size: number;
  summary: { all: number; sent: number; partially_completed: number; completed: number };
};

export type VisitInvestigation = EncounterInvestigation & {
  visit_id?: string;
  patient_id?: string;
  clinic_id?: string;
  clinic_name?: string;
  hotel_name?: string;
  hotel_room_no?: string | null;
  visit_status?: VisitCareStatus;
  patient_name?: string;
  patient_mrn?: string;
  patient_gender?: string | null;
  patient_nationality?: string | null;
  patient_age_at_visit?: number | null;
};

export type SampleCollectionItem = {
  visit_id: string;
  patient_id: string;
  clinic_id: string;
  hotel_room_no: string | null;
  passport_number: string | null;
  status: VisitCareStatus;
  assigned_nurse_id: string | null;
  assigned_nurse_name: string | null;
  status_changed_at: string;
  clinic_name: string;
  hotel_name: string;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string | null;
  patient_nationality: string | null;
  patient_age_at_visit: number | null;
  case_priority: CasePriority | null;
  highest_priority: InvestigationPriority;
  open_count: number;
  collectable_count: number;
  sendable_count: number;
  ordered_at: string | null;
};

export type InvestigationVisitOverallStatus = "sent" | "partially_completed" | "completed" | "other";

export type InvestigationVisitItem = {
  visit_id: string;
  visit_number?: string;
  patient_id: string;
  clinic_id: string;
  hotel_room_no: string | null;
  visit_status: VisitCareStatus;
  clinic_name: string;
  hotel_name: string;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string | null;
  patient_nationality: string | null;
  patient_age_at_visit: number | null;
  case_priority: CasePriority | null;
  test_count: number;
  overall_status: InvestigationVisitOverallStatus;
  ordered_at: string | null;
};

export type InvestigationVisitSummary = {
  all: number;
  sent: number;
  partially_completed: number;
  completed: number;
};

export type InvestigationPage = {
  items: InvestigationVisitItem[];
  total: number;
  page: number;
  page_size: number;
  summary: InvestigationVisitSummary;
};

export function investigationVisitStatusLabel(status?: InvestigationVisitOverallStatus | null) {
  if (status === "sent") return "Sent";
  if (status === "partially_completed") return "Partially Completed";
  if (status === "completed") return "Completed";
  return "In progress";
}

export function investigationVisitStatusClass(status?: InvestigationVisitOverallStatus | null) {
  if (status === "sent") return "bg-panel-strong text-blue-strong";
  if (status === "partially_completed") return "bg-warning-soft text-warning";
  if (status === "completed") return "bg-success-soft text-success";
  return "bg-surface-2 text-muted-strong";
}

export function investigationStatusLabel(status?: InvestigationStatus | null) {
  if (status === "ordered") return "Ordered";
  if (status === "collected") return "Collected";
  if (status === "sent") return "Sent";
  if (status === "result_uploaded") return "Result uploaded";
  if (status === "completed") return "Completed";
  if (status === "cancelled") return "Cancelled";
  return "—";
}

export function investigationStatusClass(status?: InvestigationStatus | null) {
  if (status === "ordered") return "bg-panel text-blue";
  if (status === "collected") return "bg-warning-soft text-warning";
  if (status === "sent") return "bg-panel-strong text-blue-strong";
  if (status === "result_uploaded") return "bg-success-soft text-success";
  if (status === "completed") return "bg-success-soft text-success";
  if (status === "cancelled") return "bg-danger-soft text-danger";
  return "bg-surface-2 text-muted-strong";
}

export function investigationPriorityLabel(priority?: InvestigationPriority | null) {
  if (priority === "emergency") return "Emergency";
  if (priority === "urgent") return "Urgent";
  if (priority === "normal") return "Normal";
  return "—";
}

export function investigationPriorityClass(priority?: InvestigationPriority | null) {
  if (priority === "emergency") return "bg-danger-soft text-danger";
  if (priority === "urgent") return "bg-warning-soft text-warning";
  if (priority === "normal") return "bg-success-soft text-success";
  return "bg-surface-2 text-muted-strong";
}

export type NurseDashboardSummary = {
  waiting_for_triage: number;
  triage_in_progress: number;
  to_doctor: number;
  under_nursing_care: number;
  samples_to_collect: number;
};

export type NursingPlanStatus = "none" | "ordered" | "in_progress" | "completed" | "cancelled";
export type MonitoringStatus = "none" | "in_progress" | "completed" | "cancelled";

export type NursingCareItem = {
  visit_id: string;
  patient_id: string;
  clinic_id: string;
  hotel_room_no: string | null;
  status: VisitCareStatus;
  nursing_plan_status: NursingPlanStatus;
  monitoring_status: MonitoringStatus;
  status_changed_at: string | null;
  assigned_nurse_id: string | null;
  assigned_nurse_name: string | null;
  clinic_name: string;
  hotel_name: string;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string | null;
  patient_nationality: string | null;
  patient_age_at_visit: number | null;
  order_time: string | null;
  plan_id: string | null;
  plan_position: number;
  triage_category: TriageCategory | null;
  medication_count: number;
  procedure_count: number;
};

export type MonitoringOrderedService = {
  id: string;
  name: string;
  code: string;
  kind: "procedure" | "associated" | "medication_monitoring";
  detail: string | null;
  quantity: number | null;
  unit: string | null;
};

export type MonitoringItem = {
  visit_id: string;
  visit_number?: string;
  patient_id: string;
  clinic_id: string;
  hotel_room_no: string | null;
  status: VisitCareStatus;
  investigation_phase?: InvestigationPhase | null;
  monitoring_status: MonitoringStatus;
  monitoring_started_at: string | null;
  monitoring_completed_at?: string | null;
  nursing_plan_status: NursingPlanStatus;
  assigned_doctor_id?: string | null;
  assigned_doctor_name?: string | null;
  assigned_nurse_id?: string | null;
  assigned_nurse_name?: string | null;
  clinic_name: string;
  hotel_name: string;
  patient_name: string;
  patient_mrn: string;
  patient_gender: string | null;
  patient_nationality: string | null;
  patient_age_at_visit: number | null;
  case_priority: CasePriority | null;
  ordered_services: MonitoringOrderedService[];
  /** How often readings are due, in minutes; null when no frequency is set. */
  monitoring_interval_minutes?: number | null;
  /** When the next readings are due; null when no frequency is set. */
  readings_due_at?: string | null;
  /** When late readings sound the alarm (the clinic's "Readings late alarm after"). */
  readings_late_at?: string | null;
  observations?: MonitoringObservation[];
  plans?: ManagementPlanRecord[];
};

export type MonitoringHistoryPage = {
  items: MonitoringItem[];
  total: number;
  page: number;
  page_size: number;
};

export type DoctorAssessmentStatus = "stable" | "needs_review" | "deteriorating";

export type MonitoringObservation = {
  id: string;
  temperature_c: number | null;
  pulse: number | null;
  respiratory_rate: number | null;
  spo2: number | null;
  blood_pressure: string | null;
  notes: string;
  case_priority?: CasePriority | null;
  doctor_assessment?: DoctorAssessmentStatus | null;
  clinical_assessment?: string | null;
  recorded_by: string | null;
  recorded_by_name: string | null;
  recorded_at: string | null;
  sent_to_doctor_at: string | null;
  doctor_viewed_at: string | null;
  doctor_noted_at?: string | null;
  nurse_viewed_at?: string | null;
};

export function nursingPlanStatusLabel(status?: NursingPlanStatus | null) {
  if (status === "ordered") return "Ordered";
  if (status === "in_progress") return "In Progress";
  if (status === "completed") return "Completed";
  if (status === "cancelled") return "Cancelled";
  return "—";
}

export function nursingPlanStatusClass(status?: NursingPlanStatus | null) {
  if (status === "ordered") return "bg-warning-soft text-warning";
  if (status === "in_progress") return "bg-panel text-blue";
  if (status === "completed") return "bg-success-soft text-success";
  if (status === "cancelled") return "bg-surface-3 text-muted-strong";
  return "bg-surface-2 text-muted-strong";
}

export function monitoringStatusLabel(status?: MonitoringStatus | null) {
  if (status === "in_progress") return "In Progress";
  if (status === "completed") return "Completed";
  if (status === "cancelled") return "Cancelled";
  return "—";
}

export function monitoringStatusClass(status?: MonitoringStatus | null) {
  if (status === "in_progress") return "bg-panel text-blue";
  if (status === "completed") return "bg-success-soft text-success";
  if (status === "cancelled") return "bg-danger-soft text-danger";
  return "bg-surface-2 text-muted-strong";
}

export type CloseResolutionAction = "complete" | "cancel";

export type CloseEncounterPreview = {
  visit: {
    id: string;
    status: VisitCareStatus | string;
    monitoring_status: MonitoringStatus;
    investigation_phase: InvestigationPhase | null;
  };
  plans: Array<{
    position: number;
    status: NursingPlanStatus | string;
    medication_count: number;
    procedure_count: number;
    cancellation_reason?: string;
    allowed_actions: CloseResolutionAction[];
  }>;
  monitoring: {
    status: MonitoringStatus | string;
    needs_resolution: boolean;
    allowed_actions: CloseResolutionAction[];
  };
  investigations: Array<{
    id: string;
    name: string;
    status: InvestigationStatus | string;
    allowed_actions: CloseResolutionAction[];
  }>;
};

export type CloseEncounterRequest = {
  outcome: "complete" | "refer";
  referral_note?: string;
  referred_hospital_id?: string | null;
  plan_resolutions: Array<{ position: number; action: CloseResolutionAction; reason?: string }>;
  monitoring_resolution?: { action: CloseResolutionAction; reason?: string } | null;
  investigation_resolutions: Array<{ id: string; action: CloseResolutionAction }>;
  investigation_cancellation_reason?: string;
};

export type CloseEncounterResult = {
  ok: true;
  status: "encounter_complete" | "referred";
};

export type CatalogMedication = {
  id: string;
  name: string;
  strength: string;
  dosage_form: string;
  route: string;
  unit_price_egp: number | null;
  unit_price_eur: number | null;
  is_diluent: boolean;
  routes?: {
    route: string;
    services: { id: string; name: string; code: string; unit: string; price: number | null; unit_price_egp?: number | null; unit_price_eur?: number | null; charge_once_per_plan?: boolean }[];
  }[];
  used_count?: number;
};

export type MedicationOrder = {
  id: string;
  medication_id: string | null;
  route: string;
  medication: string;
  strength: string;
  dosage_form: string;
  dose: string;
  dose_value: number | null;
  dose_unit: "" | "mg" | "g" | "mcg" | "mL" | "Ampule" | "Vial" | "Nebule" | "Syringe";
  frequency: string;
  duration: string;
  duration_value: number | null;
  duration_unit: "" | "minutes" | "hours" | "days";
  flow_rate: string;
  flow_rate_value: number | null;
  flow_rate_unit: "" | "mL/hr" | "drops/min" | "mL/min" | "mg/hr" | "mcg/min";
  diluent_medication_id: string | null;
  diluent_volume_value: number | null;
  /** Always in hours. */
  infusion_duration_value: number | null;
  /** The unit the duration was entered in; the value itself stays in hours. */
  infusion_duration_unit?: "hours" | "minutes";
  infusion_input: "rate" | "duration";
  monitoring_duration_value: number | null;
  monitoring_duration_unit: "" | "minutes" | "hours";
  instructions: string;
};

export type ProcedureOrder = {
  id: string;
  procedure_id: string | null;
  name: string;
  code: string;
  unit: string;
  price: number | null;
  quantity: number;
  notes: string;
  linked_medication_order_id?: string | null;
  billing_scope?: "order" | "plan";
  details?: ProcedureDetails;
};

export type PatientAdvice = {
  id: string;
  text: string;
};

export type ManagementPlanRecord = {
  id: string | null;
  position: number;
  status: NursingPlanStatus;
  medication_orders: MedicationOrder[];
  procedure_orders: ProcedureOrder[];
  patient_advices: PatientAdvice[];
  management_plan: string;
  clinical_assessment: string;
  assessment_status: "stable" | "needs_review" | "deteriorating" | null;
  cancellation_reason?: string;
  created_at: string | null;
};

export type NursingPlanDetail = {
  can_end_encounter: boolean;
  visit: {
    id: string;
    patient_id: string;
    patient_name: string;
    patient_mrn: string;
    patient_gender: string | null;
    patient_nationality: string | null;
    patient_age_at_visit: number | null;
    hotel_room_no: string | null;
    hotel_name: string;
    clinic_id: string;
    clinic_name: string;
    visit_type: VisitType;
    status?: VisitCareStatus;
    nursing_plan_status: NursingPlanStatus;
    monitoring_status: MonitoringStatus;
    investigation_phase?: InvestigationPhase | null;
    case_priority: CasePriority | null;
  };
  plan: {
    provisional_diagnoses: EncounterDiagnosis[];
    medication_orders: MedicationOrder[];
    procedure_orders: ProcedureOrder[];
    patient_advices: PatientAdvice[];
    management_plan: string;
    finished_at: string | null;
  };
  plans: ManagementPlanRecord[];
};

export type EncounterFile = {
  id: string;
  original_name: string;
  mime_type: string;
  file_url: string | null;
  created_at: string;
};

export type EncounterRecord = {
  visit: DoctorCaseDetail;
  encounter: ClinicalEncounter;
  files: EncounterFile[];
  saved: boolean;
  finished: boolean;
};

export type VisitCareEncounter = {
  saved: boolean;
  finished: boolean;
  encounter: ClinicalEncounter;
  files: EncounterFile[];
};

export type VisitCareMonitoring = {
  monitoring_status: MonitoringStatus;
  monitoring_started_at: string | null;
  monitoring_completed_at: string | null;
  observations: MonitoringObservation[];
  plans: ManagementPlanRecord[];
};

export type VisitCareProfile = {
  triage: VisitTriage | null;
  encounter: VisitCareEncounter | null;
  monitoring: VisitCareMonitoring | null;
  investigations: EncounterInvestigation[];
};

export type DoctorCaseDetail = DoctorCase & {
  referral_note?: string;
  referred_at?: string | null;
  referred_hospital_name?: string | null;
  patient_gender: "male" | "female" | null;
  patient_nationality: string | null;
  patient_age_at_visit: number | null;
  temperature_c: number | string | null;
  pulse: number | null;
  respiratory_rate: number | null;
  spo2: number | null;
  blood_pressure: string | null;
  allergies: TriageAllergy[];
  medications: TriageMedication[];
  relevant_history: string[];
  relevant_history_items?: TriageMedication[];
  relevant_history_other: string | null;
  initial_assessment: string | null;
  initial_procedure: string | null;
  completed_by_name: string | null;
};

export type ClinicWaitSetting = {
  clinic_id: string;
  triage_wait_minutes: number;
  doctor_wait_minutes: number;
  readings_late_minutes: number;
};

export type MedicalService = {
  id: string;
  name: string;
  description: string | null;
  service_type: string;
  category: string;
  unit: string;
  code: string;
  shared_price: number;
  clinic_price: number | null;
  price: number;
  unit_price_egp: number | null;
  unit_price_eur: number | null;
  charge_once_per_plan: boolean;
  procedure_form: string | null;
  used_count?: number;
};

export function formatPrice(value: number) {
  return value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export type GeneralSettings = {
  triage_wait_minutes: number;
  doctor_wait_minutes: number;
  /** Minutes after monitoring readings are due before the alarm sounds. */
  readings_late_minutes: number;
  clinics: ClinicWaitSetting[];
};

export function waitMinutes(settings: GeneralSettings, clinicId: string, kind: "triage" | "doctor") {
  const clinic = settings.clinics.find((item) => item.clinic_id === clinicId);
  if (kind === "triage") return clinic?.triage_wait_minutes ?? settings.triage_wait_minutes;
  return clinic?.doctor_wait_minutes ?? settings.doctor_wait_minutes;
}

export type DoctorCaseSummary = {
  waiting: number;
  today: number;
  to_see_now: number;
  emergency: number;
  urgent: number;
  normal: number;
  consultation_in_progress: number;
  waiting_for_investigation: number;
  awaiting_collection: number;
  collected: number;
  at_lab: number;
  results_ready: number;
  under_nursing_care: number;
  encounter_complete: number;
  referred: number;
  closed: number;
  average_wait_minutes: number;
  /** Patients with nurse monitoring running or a nursing plan in hand. */
  under_observation?: number;
  /** Patients with a nurse record sent to the doctor and not opened yet. */
  unviewed_nurse_records?: number;
  needs_attention: number;
};

export type DoctorAttentionReason =
  | "waiting_for_doctor"
  | "consultation_in_progress"
  | "waiting_for_investigation"
  | "under_nursing_care"
  | "results_ready"
  | "nurse_note_unviewed"
  | "ready_to_end";

export type DoctorAttentionUrgency = "critical" | "action" | "open";

export type DoctorAttentionItem = {
  id: string;
  visit_number: string;
  patient_id: string;
  patient_name: string;
  patient_mrn: string;
  hotel_room_no: string | null;
  hotel_name: string | null;
  clinic_id: string;
  clinic_name: string;
  status: VisitCareStatus;
  visit_type: string | null;
  monitoring_status: MonitoringStatus;
  investigation_phase: InvestigationPhase | null;
  triage_category: TriageCategory | null;
  chief_complaint: string | null;
  status_changed_at: string | null;
  triage_completed_at: string | null;
  reasons: DoctorAttentionReason[];
  headline_reason: DoctorAttentionReason;
  urgency: DoctorAttentionUrgency;
  plans?: Array<{
    position: number;
    status: NursingPlanStatus | string;
    medication_count: number;
    procedure_count: number;
    cancellation_reason?: string;
  }>;
};

export type DoctorMonitoringRecord = MonitoringObservation & {
  visit_id: string;
  patient_id: string;
  patient_name: string;
  patient_mrn: string;
  hotel_room_no: string | null;
  hotel_name?: string | null;
  monitoring_status: MonitoringStatus;
  monitoring_started_at?: string | null;
  chief_complaint?: string | null;
  visit_status: VisitCareStatus;
};

/** A visit under active monitoring whose nurse has not saved a reading yet. */
export type DoctorMonitoringVisit = {
  visit_id: string;
  patient_id: string;
  patient_name: string;
  patient_mrn: string;
  hotel_room_no: string | null;
  hotel_name: string | null;
  monitoring_status: MonitoringStatus;
  monitoring_started_at: string | null;
  visit_status: VisitCareStatus;
  chief_complaint: string | null;
  case_priority: CasePriority | null;
};

/** Queue chip counts: the visits that match the search, whichever chip is chosen. */
export type DoctorQueueCounts = Pick<
  DoctorCaseSummary,
  | "to_see_now"
  | "emergency"
  | "urgent"
  | "normal"
  | "waiting"
  | "consultation_in_progress"
  | "awaiting_collection"
  | "collected"
  | "at_lab"
  | "results_ready"
  | "under_nursing_care"
  | "encounter_complete"
  | "referred"
> & { all_cases: number };

export type DoctorCasePage = {
  items: DoctorCase[];
  total: number;
  page: number;
  page_size: number;
  summary?: DoctorCaseSummary;
  queue_counts?: DoctorQueueCounts;
  monitoring?: DoctorMonitoringRecord[];
  monitoring_visits?: DoctorMonitoringVisit[];
  attention?: DoctorAttentionItem[];
};

export type DoctorOrderedInvestigationStatus = "in_progress" | "completed";

export type DoctorOrderedInvestigationVisit = {
  visit_id: string;
  visit_number: string;
  patient_id: string;
  clinic_id: string;
  hotel_room_no: string | null;
  visit_status: VisitCareStatus;
  clinic_name: string;
  hotel_name: string;
  patient_name: string;
  patient_mrn: string;
  case_priority: CasePriority | null;
  investigation_phase: InvestigationPhase | null;
  test_count: number;
  completed_count: number;
  open_count: number;
  overall_status: DoctorOrderedInvestigationStatus;
  ordered_at: string | null;
};

export type DoctorOrderedInvestigationSummary = {
  all: number;
  in_progress: number;
  completed: number;
};

export type DoctorOrderedInvestigationPage = {
  items: DoctorOrderedInvestigationVisit[];
  total: number;
  page: number;
  page_size: number;
  summary: DoctorOrderedInvestigationSummary;
};

export type TriageQueueResult = {
  items: TriageQueueItem[];
  total: number;
  page: number;
  page_size: number;
  summary: { waiting_for_triage: number; triage_in_progress?: number; waiting_for_investigation: number; to_doctor: number };
};

export type TriageDetail = {
  visit: TriageQueueItem & {
    patient_gender?: string;
    patient_birthdate?: string;
    patient_nationality?: string;
    patient_age_at_visit?: number | null;
    passport_number?: string | null;
  };
  triage: VisitTriage | null;
  history: VisitStatusHistory[];
};

export type DashboardStats = {
  users: {
    total: number;
    active: number;
    inactive: number;
    by_type: { key: string; count: number }[];
    by_role: { key: string; count: number }[];
  };
  hotels: { total: number; with_clinics: number; by_city: { city: string; count: number }[] };
  clinics: { total: number; by_city: { city: string; count: number }[] };
  recent: { kind: "user" | "hotel" | "clinic"; id: string; name: string; created_at: string }[];
};

export type ActivityLog = {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  entity: string | null;
  entity_id: string | null;
  summary: string;
  changes: { attribute: string; from: string; to: string }[] | null;
  method: string;
  path: string;
  status_code: number;
  created_at: string;
};

export type ActivityPageResult = {
  items: ActivityLog[];
  total: number;
  page: number;
  page_size: number;
};

export type PatientPageResult = {
  items: Patient[];
  total: number;
  total_visits?: number;
  page: number;
  page_size: number;
};

export type StatisticsSection = "overview" | "patients" | "clinical" | "investigations" | "finance" | "appointments" | "staff";
export type StatisticsFormat = "number" | "percent" | "minutes" | "hours" | "days" | "eur" | "decimal";
export type StatisticsGranularity = "day" | "week" | "month";

export type StatisticsOptions = {
  clinics: { id: string; name: string; hotel_id: string; hotel_name: string }[];
  hotels: { id: string; name: string }[];
  sections: Record<StatisticsSection, boolean>;
  payments: boolean;
  time_zone: string;
};

export type StatisticsKpi = {
  key: string;
  label: string;
  value: number | null;
  previous: number | null;
  format: StatisticsFormat;
  better: "up" | "down" | "neutral";
  hint?: string;
};

export type StatisticsSeries = { key: string; label: string; values: number[]; previous?: number[] };
export type StatisticsTrend = { key: string; title: string; kind: "line" | "stacked"; format: StatisticsFormat; series: StatisticsSeries[] };
export type StatisticsBreakdown = { key: string; title: string; kind: "bars" | "donut"; format: StatisticsFormat; items: { label: string; value: number }[] };
export type StatisticsTable = {
  key: string;
  title: string;
  columns: { key: string; label: string; format?: StatisticsFormat }[];
  rows: Record<string, string | number | null>[];
};

export type StatisticsResult = {
  range: {
    from: string;
    to: string;
    previous_from: string;
    previous_to: string;
    granularity: StatisticsGranularity;
    compare: boolean;
    buckets: string[];
    previous_buckets: string[];
    clinic_count: number;
    time_zone: string;
  };
  kpis: StatisticsKpi[];
  trends: StatisticsTrend[];
  breakdowns: StatisticsBreakdown[];
  tables: StatisticsTable[];
  heatmap?: { title: string; values: number[][] };
  notes?: string[];
};

export type PatientPmiInvestigation = {
  id: string;
  name: string;
  code: string;
  category: string;
  priority: InvestigationPriority;
  status: InvestigationStatus;
  ordered_at: string;
  completed_at: string | null;
  visit_number: string;
  visit_id: string;
};

export type PatientPmiInvoice = {
  id: string;
  invoice_number: string;
  visit_id: string;
  visit_number: string;
  visits_linked: number;
  currency: string;
  status: string;
  payment_status: "draft" | "unpaid" | "partially_paid" | "paid" | "settled" | "void";
  total: number;
  paid: number;
  outstanding: number;
  created_at: string;
  issued_at: string | null;
};

export type PatientPmiPayment = {
  id: string;
  payment_number: string;
  amount: number;
  currency: string;
  method: PaymentMethod;
  status: "recorded" | "voided";
  received_at: string;
  invoice_amount: number;
  invoice_number: string;
  invoice_currency: string;
  visit_number: string;
  visit_id: string;
};

/** A row on the Invoices page. */
export type InvoiceListItem = {
  id: string;
  invoice_number: string;
  status: "draft" | "issued" | "settled" | "void";
  payment_status: InvoicePaymentStatus;
  currency: string;
  total: number;
  paid: number;
  outstanding: number;
  written_off: number;
  visits_linked: number;
  visit_number: string;
  patient_id: string;
  patient_name: string;
  patient_mrn: string;
  clinic_id: string;
  clinic_name: string;
  created_at: string;
  issued_at: string | null;
};

export type InvoiceListPage = {
  items: InvoiceListItem[];
  total: number;
  page: number;
  page_size: number;
  /** Counts per status for the search and dates, whichever status is chosen. */
  summary: Record<"all" | InvoicePaymentStatus, number>;
  outstanding: { currency: string; amount: number }[];
};

/** A row on the Payments page. */
export type PaymentListItem = {
  id: string;
  payment_number: string;
  amount: number;
  currency: string;
  eur_amount: number;
  method: PaymentMethod;
  reference: string;
  status: "recorded" | "voided";
  received_at: string;
  voided_at: string | null;
  void_reason: string;
  received_by_name: string;
  invoice_id: string;
  invoice_number: string;
  invoice_currency: string;
  visit_number: string;
  patient_id: string;
  patient_name: string;
  patient_mrn: string;
  clinic_id: string;
  clinic_name: string;
};

export type PaymentListPage = {
  items: PaymentListItem[];
  total: number;
  page: number;
  page_size: number;
  /** Counts per status for the search, dates and method, whichever status is chosen. */
  summary: { all: number; recorded: number; voided: number };
  /** Recorded payments per currency, with their value in euros. */
  received: { currency: string; amount: number; eur_amount: number }[];
  received_eur: number;
};

export type PatientPmiDocument = {
  id: string;
  visit_id: string | null;
  visit_number: string | null;
  document_type: string;
  title: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  source: string;
  created_at: string;
  uploaded_by_name: string;
  registration: boolean;
  file_url: string;
};

export type PatientPmi = {
  can: { visits: boolean; invoices: boolean; payments: boolean; documents: boolean };
  summary: {
    total_invoices: number;
    outstanding: { currency: string; amount: number }[];
    investigation_count: number;
    payment_count: number;
    document_count: number;
  };
  investigations: PatientPmiInvestigation[];
  invoices: PatientPmiInvoice[];
  payments: PatientPmiPayment[];
  documents: PatientPmiDocument[];
};

export type VisitPageResult = {
  items: PatientVisit[];
  total: number;
  page: number;
  page_size: number;
};

export type RegistrarFlowStage =
  | "waiting_for_triage"
  | "to_doctor"
  | "with_the_doctor"
  | "waiting_for_investigations"
  | "waiting_for_doctor_review"
  | "under_monitoring"
  | "pending_payment"
  | "encounter_complete"
  | "referred";

export type RegistrarQueueStage = "waiting" | "with_doctor" | "investigations" | "monitoring";

export type RegistrarOutcome = "in_clinic" | "left" | "referred";

export type RegistrarDashboard = {
  from: string;
  to: string;
  kpis: {
    registered_today: number;
    active_in_clinic: number;
    encounter_complete: number;
    referred: number;
    left_encounter_complete: number;
    left_encounter_incomplete: number;
    waiting_for_triage?: number;
  };
  flow: { stage: RegistrarFlowStage | string; count: number }[];
  /** Patients in clinic per stage that match the search; the queue chips show these. */
  queue_flow?: { stage: RegistrarFlowStage | string; count: number }[];
  queue: {
    id: string;
    visit_number: string;
    patient_id: string;
    patient_name: string;
    patient_mrn: string;
    patient_gender: string;
    patient_age: number | null;
    visit_type: VisitType;
    service_name?: string | null;
    service_code?: string | null;
    stage: RegistrarFlowStage | string;
    /** The visit's own status, shown when it is more precise than the stage. */
    status?: string;
    created_at: string;
    /** When the visit entered its current stage. */
    stage_since?: string | null;
    hotel_room_no?: string | null;
    hotel_name?: string | null;
    assigned_doctor_name: string | null;
  }[];
  completed: {
    id: string;
    visit_number: string;
    patient_id: string;
    patient_name: string;
    patient_mrn: string;
    patient_gender?: string;
    patient_age?: number | null;
    visit_type: VisitType;
    service_name?: string | null;
    service_code?: string | null;
    registered_at: string;
    completed_at: string | null;
    outcome: RegistrarOutcome;
    referred_hospital_name?: string | null;
  }[];
  /** Registrations in the same-length period just before the range. */
  previous?: { from: string; to: string; registered: number };
  /** Visits in the range whose status is Patient Left. */
  left?: {
    id: string;
    visit_number: string;
    patient_id: string;
    patient_name: string;
    patient_mrn: string;
    patient_gender?: string;
    patient_age?: number | null;
    visit_type: VisitType;
    registered_at: string;
    left_at: string | null;
    after_encounter: boolean;
  }[];
};

export type AppNotification = {
  visit_id: string;
  patient_id: string;
  kind:
    | "waiting_for_triage"
    | "to_doctor"
    | "nurse_record"
    | "to_nurse"
    | "doctor_note"
    | "to_lab"
    | "results_ready"
    | "pending_payment"
    | "readings_due";
  title: string;
  body: string;
  clinic_name: string;
  created_at: string;
  read: boolean;
  href: string;
  priority: "critical" | "normal";
};

export type NotificationList = {
  items: AppNotification[];
  unread: number;
  filters: AppNotification["kind"][];
};

export type Session = { token: string; user: User };

const storageKey = "yaren.session";

export function loadSession(): Session | null {
  const raw = localStorage.getItem(storageKey) ?? sessionStorage.getItem(storageKey);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as Session;
    // Migrate older tab-only sessions into shared storage.
    if (!localStorage.getItem(storageKey)) localStorage.setItem(storageKey, raw);
    sessionStorage.removeItem(storageKey);
    return session;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null) {
  sessionStorage.removeItem(storageKey);
  if (!session) localStorage.removeItem(storageKey);
  else localStorage.setItem(storageKey, JSON.stringify(session));
}

export async function api<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(path, { ...options, headers });
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) throw new Error(body.message ?? "Request failed");
  return body as T;
}

/** "45 min" or "1.5 h" for an infusion duration stored in hours. */
export function infusionDurationText(order: { infusion_duration_value: number | null; infusion_duration_unit?: "hours" | "minutes" }) {
  const hours = order.infusion_duration_value;
  if (hours == null) return null;
  if (order.infusion_duration_unit === "minutes") return `${Math.round(hours * 60)} min`;
  return `${hours} h`;
}

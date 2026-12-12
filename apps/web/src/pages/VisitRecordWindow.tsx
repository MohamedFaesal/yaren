import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  api,
  investigationStatusClass,
  investigationStatusLabel,
  visitTypeLabel,
  type ClinicalEncounter,
  type EncounterInvestigation,
  type VisitRecord,
  type VisitRecordOutcome,
  type VisitReportContent,
} from "../api";
import { useToast } from "../toast";
import { field, fieldInvalid, label, messageOf, primary, secondary } from "./ui";
import { BillingSection, type BillingTab } from "./BillingSection";
import { DocumentsSection } from "./DocumentsSection";

export type VisitRecordSection = "summary" | "report" | "investigations" | "billing" | "documents";

/**
 * Completed Visit – View Encounter. Read-only clinical record of one visit with
 * Visit Summary, Medical Report, and Investigations. Report edits are saved as
 * versions by the treating doctor or an admin; the encounter itself never changes.
 */
export function VisitRecordWindow({
  token,
  visitNumber,
  onClose,
  initialSection = "summary",
  initialBillingTab = "invoice",
}: {
  token: string;
  visitNumber: string;
  onClose: () => void;
  initialSection?: VisitRecordSection;
  initialBillingTab?: BillingTab;
}) {
  const [current, setCurrent] = useState(visitNumber);
  const [section, setSection] = useState<VisitRecordSection>(initialSection);
  const [record, setRecord] = useState<VisitRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [previewing, setPreviewing] = useState<"summary" | "report" | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [viewing, setViewing] = useState<EncounterInvestigation | null>(null);
  const [billingTab, setBillingTab] = useState<BillingTab>(initialBillingTab);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api<VisitRecord>(`/api/visits/by-number/${encodeURIComponent(current)}/record`, {}, token)
      .then((data) => {
        if (!cancelled) setRecord(data);
      })
      .catch((caught) => {
        if (!cancelled) setError(messageOf(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [current, token]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !editing && !previewing && !viewing) onClose();
    }
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose, editing, previewing, viewing]);

  const nav = record?.navigation;
  const text = record ? reportText(record) : null;

  function go(delta: number) {
    if (!nav) return;
    const next = nav.visits[nav.index + delta];
    if (next) setCurrent(next.visit_number);
  }

  return createPortal(
    <div className="triage-dialog-backdrop fixed inset-0 z-[70] grid place-items-stretch bg-shell/55 p-0 backdrop-blur-[2px] sm:place-items-center sm:p-4" role="presentation" onMouseDown={onClose}>
      <section
        className="triage-dialog-panel flex h-[100dvh] w-full flex-col overflow-hidden bg-surface shadow-dialog sm:h-[min(56rem,calc(100dvh-2rem))] sm:max-w-7xl sm:rounded-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="visit-record-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line-soft bg-surface-2/60 px-4 py-3 sm:px-5">
          <h2 id="visit-record-title" className="text-base font-bold text-ink sm:text-lg">
            {record?.timeline.outcome === "open" ? "Visit Record" : "Completed Visit"} – View Encounter
          </h2>
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-xl leading-none text-muted hover:bg-surface-3 hover:text-ink" aria-label="Close" onClick={onClose}>×</button>
        </div>

        {record ? <RecordHeader record={record} /> : null}

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav className="shrink-0 border-b border-line-soft bg-surface-2/40 md:w-64 md:border-b-0 md:border-r" aria-label="Encounter summary">
            <p className="hidden px-4 pb-2 pt-4 text-sm font-bold text-ink md:block">Encounter Summary</p>
            <ul className="flex gap-1 overflow-x-auto px-2 py-2 md:block md:space-y-0.5 md:py-0">
              <NavItem icon={<ListGlyph />} label="Visit Summary" active={section === "summary"} onClick={() => setSection("summary")} />
              <NavItem icon={<ReportGlyph />} label="Medical Report" active={section === "report"} onClick={() => setSection("report")} />
              <NavItem icon={<FlaskGlyph />} label="Investigations" count={record?.investigations.length} active={section === "investigations"} onClick={() => setSection("investigations")} />
              <NavItem icon={<BillingGlyph />} label="Charges & Billing" active={section === "billing" && billingTab === "attachments"} onClick={() => { setSection("billing"); setBillingTab("invoice"); }} />
              <NavItem icon={<InvoiceGlyph />} label="Invoices" sub active={section === "billing" && billingTab === "invoice"} onClick={() => { setSection("billing"); setBillingTab("invoice"); }} />
              <NavItem icon={<CardGlyph />} label="Payments" sub active={section === "billing" && billingTab === "payments"} onClick={() => { setSection("billing"); setBillingTab("payments"); }} />
              <NavItem icon={<ClipGlyph />} label="Documents & Attachments" active={section === "documents"} onClick={() => setSection("documents")} />
            </ul>
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto bg-canvas/40 p-3 sm:p-5">
            {loading && !record ? <p className="py-16 text-center text-sm text-muted">Loading the visit…</p> : null}
            {error ? <p className="rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger">{error}</p> : null}
            {record && text ? (
              <div className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}>
                {record.report.version > 0 && (section === "summary" || section === "report") ? (
                  <EditedBanner record={record} onHistory={() => setHistoryOpen(true)} />
                ) : null}
                {!record.encounter && (section === "summary" || section === "report") ? (
                  <p className="mb-3 rounded-xl border border-warning-line bg-warning-soft px-4 py-3 text-sm text-warning">
                    No clinical encounter was recorded for this visit{record.visit.status === "patient_left" ? " — the patient left before seeing the doctor" : ""}.
                  </p>
                ) : null}
                {section === "summary" ? <VisitSummary record={record} text={text} /> : null}
                {section === "report" ? <MedicalReportView record={record} text={text} /> : null}
                {section === "investigations" ? <InvestigationsView record={record} onView={setViewing} /> : null}
                {section === "billing" ? <BillingSection token={token} record={record} tab={billingTab} onTab={setBillingTab} /> : null}
                {section === "documents" ? <DocumentsSection token={token} record={record} /> : null}
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft bg-surface px-3 py-3 sm:px-5">
          <div className="flex items-center gap-2">
            <button type="button" className={`${secondary} h-10 px-3`} disabled={!nav || nav.index <= 0 || loading} onClick={() => go(-1)}>‹ <span className="hidden sm:inline">Previous Visit</span><span className="sm:hidden">Prev</span></button>
            <span className="min-w-14 text-center text-sm font-semibold tabular-nums text-ink">{nav ? `${nav.index + 1} of ${nav.total}` : "—"}</span>
            <button type="button" className={`${secondary} h-10 px-3`} disabled={!nav || nav.index >= nav.total - 1 || loading} onClick={() => go(1)}><span className="hidden sm:inline">Next Visit</span><span className="sm:hidden">Next</span> ›</button>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {record && text && (section === "summary" || section === "report") ? (
              <>
                <BarButton icon={<EyeGlyph />} label={section === "report" ? "Preview (Patient View)" : "Preview Summary"} onClick={() => setPreviewing(section)} />
                {record.report.can_edit ? (
                  <BarButton icon={<PencilGlyph />} label={section === "report" ? "Edit Medical Report" : "Edit Summary"} onClick={() => setEditing(true)} />
                ) : null}
                <BarButton icon={<PrintGlyph />} label={section === "report" ? "Print" : "Print Encounter"} onClick={() => printVisitDocument(section, record, text)} />
                <BarButton
                  icon={<DownloadGlyph />}
                  label={section === "report" ? "Download PDF" : "Download Summary (PDF)"}
                  hint="Opens the print dialog — choose “Save as PDF”"
                  onClick={() => printVisitDocument(section, record, text)}
                />
              </>
            ) : null}
            <button type="button" className={`${primary} h-10 px-5`} onClick={onClose}>Close</button>
          </div>
        </div>
      </section>

      {editing && record && text ? (
        <ReportEditor
          token={token}
          record={record}
          text={text}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            setRecord(next);
            setEditing(false);
          }}
        />
      ) : null}
      {previewing && record && text ? (
        <DocumentPreview
          title={previewing === "report" ? "Medical Report – Patient View" : "Visit Summary – Preview"}
          html={visitDocumentHtml(previewing, record, text)}
          onPrint={() => printVisitDocument(previewing, record, text)}
          onClose={() => setPreviewing(null)}
        />
      ) : null}
      {historyOpen && record ? <VersionHistory record={record} onClose={() => setHistoryOpen(false)} /> : null}
      {viewing ? <ResultViewer investigation={viewing} onClose={() => setViewing(null)} /> : null}
    </div>,
    document.body,
  );
}

/* ───────────────────────── header ───────────────────────── */

function RecordHeader({ record }: { record: VisitRecord }) {
  const patient = record.patient;
  const age = ageAt(patient?.birthdate ?? null, record.timeline.registered_at);
  const sex = patient?.gender === "female" ? "F" : patient?.gender === "male" ? "M" : "";
  const singleDay = sameDay(record.timeline.registered_at, record.timeline.ended_at);
  const duration = record.timeline.ended_at && record.timeline.registered_at
    ? clockBetween(record.timeline.registered_at, record.timeline.ended_at)
    : null;
  const visitType = record.visit.professional_service_name || visitTypeLabel(record.visit.visit_type);
  return (
    <div className="flex flex-col gap-3 border-b border-line-soft px-4 py-3 sm:px-5 xl:flex-row xl:items-center">
      <div className="flex min-w-0 items-center gap-3 xl:w-64 xl:shrink-0">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-panel text-base font-bold text-blue">{initials(patient?.name ?? "")}</span>
        <div className="min-w-0">
          <p className="truncate text-lg font-bold text-ink">{patient?.name ?? "Patient"}</p>
          <p className="truncate text-xs text-muted-strong">
            {[sex && age != null ? `${sex}, ${age} y` : null, patient?.mrn ? `MRN: ${patient.mrn}` : null].filter(Boolean).join("  |  ")}
          </p>
        </div>
      </div>
      <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <HeaderTile icon={<CalendarGlyph />} label="Visit Type" value={visitType} />
        <HeaderTile icon={<CalendarGlyph />} label="Registration" value={timeOrDate(record.timeline.registered_at, singleDay)} hint={dateOnly(record.timeline.registered_at)} />
        <HeaderTile icon={<CheckGlyph />} label="Completion" value={record.timeline.completed_at ? timeOrDate(record.timeline.completed_at, singleDay) : "—"} hint={dateOnly(record.timeline.completed_at)} />
        <HeaderTile icon={<TimerGlyph />} label="Total Visit Duration" value={duration ?? "In progress"} tone={duration ? "bg-success-soft text-success" : undefined} mono={Boolean(duration)} />
        <HeaderTile icon={<DoorGlyph />} label="Outcome" value={outcomeLabel(record.timeline.outcome)} tone={record.timeline.outcome === "referred" ? "bg-amaranth-soft text-amaranth" : undefined} />
        <HeaderTile
          icon={<HospitalGlyph />}
          label="Referred to Hospital"
          value={record.visit.referred_hospital_name ?? (record.timeline.outcome === "referred" ? "Not recorded" : "No")}
          tone="bg-amaranth-soft text-amaranth"
        />
      </div>
    </div>
  );
}

function HeaderTile({ icon, label: title, value, hint, tone, mono }: { icon: ReactNode; label: string; value: string; hint?: string; tone?: string; mono?: boolean }) {
  return (
    <div className={`flex min-w-0 items-center gap-2 rounded-xl border border-line-soft px-2.5 py-2 ${tone ?? "bg-surface-2/70 text-ink"}`} title={hint ? `${value} · ${hint}` : value}>
      <span className="shrink-0 opacity-80">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[11px] font-medium leading-tight opacity-80">{title}</span>
        <span className={`block truncate text-sm font-bold leading-tight ${mono ? "font-mono tabular-nums" : ""}`}>{value}</span>
      </span>
    </div>
  );
}

function BarButton({ icon, label: text, hint, onClick }: { icon: ReactNode; label: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" className={`${secondary} h-10 px-2.5 sm:px-3`} aria-label={text} title={hint ?? text} onClick={onClick}>
      {icon}<span className="hidden sm:inline">{text}</span>
    </button>
  );
}

function NavItem({ icon, label: text, active, count, soon, sub, onClick }: { icon: ReactNode; label: string; active?: boolean; count?: number; soon?: boolean; sub?: boolean; onClick?: () => void }) {
  return (
    <li className={`shrink-0 md:px-2 ${sub ? "md:pl-8 md:text-[13px]" : ""}`}>
      <button
        type="button"
        disabled={soon}
        aria-current={active ? "page" : undefined}
        title={soon ? "Coming in the next phase" : undefined}
        className={`flex w-full items-center gap-2.5 whitespace-nowrap rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition ${
          active
            ? "bg-panel text-blue shadow-[inset_3px_0_0_var(--color-blue)]"
            : soon
              ? "cursor-not-allowed text-muted"
              : "text-ink hover:bg-surface-3"
        }`}
        onClick={onClick}
      >
        <span className="shrink-0">{icon}</span>
        <span className="min-w-0 flex-1 md:whitespace-normal md:leading-tight">{text}</span>
        {count != null ? <span className="rounded-full bg-surface-3 px-1.5 text-[11px] font-bold tabular-nums text-muted-strong">{count}</span> : null}
        {soon ? <span className="rounded-full bg-surface-3 px-1.5 py-0.5 text-[10px] font-semibold text-muted">Soon</span> : null}
      </button>
    </li>
  );
}

function EditedBanner({ record, onHistory }: { record: VisitRecord; onHistory: () => void }) {
  const latest = record.report.versions[0];
  if (!latest) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold/40 bg-gold-soft px-4 py-2.5 text-sm">
      <p className="text-ink">
        <span className="font-semibold">Edited report · version {latest.version}</span>
        <span className="text-muted-strong"> · {latest.edited_by_name}, {formatWhen(latest.created_at)} · “{latest.change_note}”</span>
      </p>
      <button type="button" className="text-xs font-semibold text-blue hover:underline" onClick={onHistory}>View history</button>
    </div>
  );
}

/* ───────────────────────── report text ───────────────────────── */

const systemLabels: Record<string, string> = {
  general: "General",
  heent: "HEENT",
  respiratory: "Respiratory",
  cardiovascular: "Cardiovascular",
  abdomen: "Abdomen",
  cns: "Nervous system",
  musculoskeletal: "Musculoskeletal",
  skin: "Skin",
  other: "Other systems",
};

/** Text shown in the summary and report: the latest edited version, or built from the encounter. */
export function reportText(record: VisitRecord): VisitReportContent {
  if (record.report.content) return record.report.content;
  const encounter = record.encounter;
  if (!encounter) {
    return { chief_complaint: "", history_of_present_illness: "", past_history: "", examination: "", diagnosis: "", management_plan: "" };
  }
  return {
    chief_complaint: encounter.chief_complaint.trim(),
    history_of_present_illness: encounter.history_of_present_illness.trim(),
    past_history: pastHistoryText(encounter),
    examination: examinationText(encounter),
    diagnosis: diagnosisText(encounter),
    management_plan: managementText(encounter),
  };
}

function pastHistoryText(encounter: ClinicalEncounter) {
  const lines = [
    ...splitLines(encounter.past_history),
    encounter.medication_allergy_history.trim() ? `Allergy to medications: ${encounter.medication_allergy_history.trim()}` : "",
    encounter.allergies.length > 0 ? `Allergies: ${encounter.allergies.map((item) => item.name).filter(Boolean).join(", ")}` : "",
    encounter.medications.length > 0 ? `Regular medications: ${encounter.medications.map((item) => item.name).filter(Boolean).join(", ")}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

function examinationText(encounter: ClinicalEncounter) {
  const exam = encounter.examination;
  const general = [exam.general_appearance, exam.consciousness, exam.nutrition, exam.hydration].map((value) => value?.trim()).filter(Boolean).join(", ");
  const lines = [
    general ? `General: ${general}` : "",
    ...splitLines(exam.findings),
    ...Object.entries(exam.notes ?? {})
      .filter(([, value]) => value?.trim())
      .map(([key, value]) => `${systemLabels[key] ?? key}: ${value!.trim()}`),
  ].filter(Boolean);
  return lines.join("\n");
}

function diagnosisText(encounter: ClinicalEncounter) {
  const items = encounter.provisional_diagnoses.map((item) => (item.code ? `${item.title} (${item.code})` : item.title)).filter(Boolean);
  return (items.length > 0 ? items : splitLines(encounter.provisional_diagnosis)).join("\n");
}

function managementText(encounter: ClinicalEncounter) {
  const medications = encounter.medication_orders.map((order) => {
    const identity = [order.medication, order.strength].filter((part) => part?.trim()).join(" ");
    const dose = order.dose?.trim() || (order.dose_value != null && order.dose_unit ? `${order.dose_value} ${order.dose_unit}` : "");
    const duration = order.duration?.trim() || (order.duration_value != null && order.duration_unit ? `${order.duration_value} ${order.duration_unit}` : "");
    return [identity, [dose, order.route, order.frequency, duration ? `for ${duration}` : ""].filter((part) => part?.trim()).join(" ")].filter(Boolean).join(" — ");
  });
  const procedures = encounter.procedure_orders
    .filter((order) => !order.linked_medication_order_id && order.billing_scope !== "plan")
    .map((order) => `Procedure: ${order.name}`);
  const advices = encounter.patient_advices.map((advice) => advice.text.trim()).filter(Boolean);
  return [...medications, ...procedures, ...splitLines(encounter.management_plan), ...advices].filter(Boolean).join("\n");
}

function splitLines(value: string | null | undefined) {
  return (value ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/* ───────────────────────── sections ───────────────────────── */

function VisitSummary({ record, text }: { record: VisitRecord; text: VisitReportContent }) {
  const vitals = vitalsOf(record);
  const investigations = record.investigations.length > 0 ? record.investigations : record.encounter?.investigations ?? [];
  return (
    <div className="space-y-3">
      <SectionTitle icon={<ListGlyph />} title="Visit Summary" />
      <Accordion icon={<ChatGlyph />} title="Chief Complaint"><TextBlock value={text.chief_complaint} /></Accordion>
      <Accordion icon={<ReportGlyph />} title="History of Present Illness"><TextBlock value={text.history_of_present_illness} /></Accordion>
      <Accordion icon={<KitGlyph />} title="Past Medical & Surgical History"><TextBlock value={text.past_history} /></Accordion>
      <Accordion icon={<PulseGlyph />} title="Vital Signs" subtitle={vitals.source === "triage" ? "(at Triage)" : vitals.source === "encounter" ? "(Doctor)" : undefined}>
        <VitalsRow vitals={vitals} />
      </Accordion>
      <Accordion icon={<StethGlyph />} title="Examination"><TextBlock value={text.examination} /></Accordion>
      <Accordion icon={<FlaskGlyph />} title="Investigations">
        {investigations.length === 0 ? <Empty /> : (
          <ul className="divide-y divide-line-soft overflow-hidden rounded-lg border border-line-soft">
            <li className="bg-surface-2 px-3 py-1.5 text-xs font-semibold text-muted-strong">Test</li>
            {investigations.map((item) => <li key={item.id} className="px-3 py-1.5 text-sm font-semibold text-ink">{item.name}</li>)}
          </ul>
        )}
      </Accordion>
      <Accordion icon={<TargetGlyph />} title="Diagnosis"><TextBlock value={text.diagnosis} /></Accordion>
      <Accordion icon={<ClipboardGlyph />} title="Management Plan"><TextBlock value={text.management_plan} /></Accordion>
    </div>
  );
}

function MedicalReportView({ record, text }: { record: VisitRecord; text: VisitReportContent }) {
  const patient = record.patient;
  const investigations = record.investigations.length > 0 ? record.investigations : record.encounter?.investigations ?? [];
  return (
    <div className="space-y-3">
      <SectionTitle icon={<ReportGlyph />} title="Medical Report" />
      <article className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-6">
        <header className="border-b-2 border-blue/60 pb-3">
          <h3 className="text-2xl font-bold text-ink">Medical Report</h3>
          <p className="text-sm text-muted-strong">Outpatient Visit Report</p>
        </header>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <InfoCard icon={<PersonGlyph />} title="Patient Information" rows={[
            ["Name", patient?.name ?? "—"],
            ["MRN", patient?.mrn ?? "—"],
            ["Date of Birth", patient?.birthdate ? `${formatDate(patient.birthdate)}${ageAt(patient.birthdate, record.timeline.registered_at) != null ? ` (${ageAt(patient.birthdate, record.timeline.registered_at)} years)` : ""}` : "—"],
            ["Gender", patient?.gender === "female" ? "Female" : patient?.gender === "male" ? "Male" : "—"],
            ["Nationality", patient?.nationality ?? "—"],
          ]} />
          <InfoCard icon={<CalendarGlyph />} title="Visit Information" rows={[
            ["Visit Date", record.timeline.registered_at ? formatLongDate(record.timeline.registered_at) : "—"],
            ["Visit Type", record.visit.professional_service_name || visitTypeLabel(record.visit.visit_type)],
            ["Registration Time", timeOrDate(record.timeline.registered_at, true)],
            ["Completion Time", record.timeline.completed_at ? timeOrDate(record.timeline.completed_at, sameDay(record.timeline.registered_at, record.timeline.completed_at)) : "—"],
            ["Total Visit Duration", record.timeline.ended_at && record.timeline.registered_at ? clockBetween(record.timeline.registered_at, record.timeline.ended_at) : "—"],
          ]} />
        </div>
        <div className="mt-4 space-y-2">
          <ReportSection icon={<ChatGlyph />} title="Chief Complaint" value={text.chief_complaint} />
          <ReportSection icon={<ReportGlyph />} title="History of Present Illness" value={text.history_of_present_illness} />
          <ReportSection icon={<KitGlyph />} title="Past Medical & Surgical History" value={text.past_history} />
          <ReportSection icon={<StethGlyph />} title="Examination" value={text.examination} />
          <ReportSection icon={<FlaskGlyph />} title="Investigations" value={investigations.map((item) => item.name).join("\n")} />
          <ReportSection icon={<TargetGlyph />} title="Final Diagnosis" value={text.diagnosis} />
          <ReportSection icon={<ClipboardGlyph />} title="Management Plan" value={text.management_plan} />
          {record.visit.referred_hospital_name || record.visit.referral_note ? (
            <ReportSection icon={<HospitalGlyph />} title="Referral" value={[record.visit.referred_hospital_name ? `Referred to ${record.visit.referred_hospital_name}` : "", record.visit.referral_note ? `Reason: ${record.visit.referral_note}` : ""].filter(Boolean).join("\n")} />
          ) : null}
        </div>
        <footer className="mt-5 flex flex-wrap items-end justify-between gap-4 border-t border-line-soft pt-4">
          <div>
            {record.doctor?.signature_url ? <img src={record.doctor.signature_url} alt="" className="mb-1 h-14 w-auto object-contain" /> : <p className="mb-1 text-xs text-muted">No signature on file</p>}
            <p className="font-bold text-ink">{record.doctor?.name ?? "Doctor not recorded"}</p>
            {record.doctor?.specialty ? <p className="text-sm text-muted-strong">{record.doctor.specialty}</p> : null}
            {record.doctor?.syndicate_number ? <p className="text-sm text-muted-strong">Egyptian Medical Syndicate No.: {record.doctor.syndicate_number}</p> : null}
            {record.doctor && (!record.doctor.specialty || !record.doctor.syndicate_number || !record.doctor.signature_url) ? (
              <p className="mt-1 text-xs text-warning">Add the doctor’s specialty, syndicate number, and signature under Users → Report details.</p>
            ) : null}
          </div>
          <img src="/yaren-mark.svg" alt="Yaren seal" className="h-20 w-20 rounded-full border-2 border-gold/50 bg-white object-contain p-1.5" />
        </footer>
      </article>
    </div>
  );
}

function InvestigationsView({ record, onView }: { record: VisitRecord; onView: (item: EncounterInvestigation) => void }) {
  const items = record.investigations;
  return (
    <div className="space-y-3">
      <SectionTitle icon={<FlaskGlyph />} title="Investigations" />
      <p className="inline-flex rounded-xl bg-panel px-4 py-2 text-sm font-bold text-blue">Orders ({items.length})</p>
      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">
          {record.encounter?.investigations.length ? "Tests were planned in the encounter but never ordered." : "No investigations were ordered for this visit."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="bg-surface-2 text-left text-xs font-semibold text-muted-strong">
              <tr>
                <th className="px-4 py-3">Investigation</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Ordered At</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Result</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const imaging = /imag|radio|x-?ray|ultra|ct|mri/i.test(item.category ?? "");
                return (
                  <tr key={item.id} className="border-t border-line-soft">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-ink">{item.name}</p>
                      {item.code ? <p className="font-mono text-[11px] text-muted">{item.code}</p> : null}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1.5 text-ink">{imaging ? <ScanGlyph /> : <FlaskGlyph />}{imaging ? "Radiology" : "Laboratory"}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink">{item.ordered_at ? formatWhen(item.ordered_at) : "—"}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${investigationStatusClass(item.status)}`}>{investigationStatusLabel(item.status)}</span>
                    </td>
                    <td className="px-4 py-3">
                      {item.result_file_url ? (
                        <button type="button" className="inline-flex items-center gap-1.5 rounded-lg border border-blue/30 bg-panel px-3 py-1.5 text-xs font-semibold text-blue hover:bg-panel-strong" onClick={() => onView(item)}>
                          <ReportGlyph />{imaging ? "View Report" : "View Result"}
                        </button>
                      ) : <span className="text-xs text-muted">No result yet</span>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {item.result_file_url ? <ResultActions item={item} onPreview={() => onView(item)} /> : <span className="text-xs text-muted">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ResultActions({ item, onPreview }: { item: EncounterInvestigation; onPreview: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const url = item.result_file_url ?? "";
  return (
    <div className="relative inline-block text-left" ref={root}>
      <button type="button" className={`${secondary} h-8 px-3 py-0 text-xs`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>Actions ▾</button>
      {open ? (
        <div className="ui-pop absolute right-0 z-20 mt-1 w-40 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-[var(--menu-shadow)]" role="menu">
          <MenuItem icon={<EyeGlyph />} label="Preview" onClick={() => { setOpen(false); onPreview(); }} />
          <MenuItem icon={<PrintGlyph />} label="Print" onClick={() => { setOpen(false); printFile(url, item.result_original_name ?? item.name); }} />
          <a className="flex w-full items-center gap-2 px-3 py-2 text-sm text-ink hover:bg-panel" href={url} download={item.result_original_name ?? item.name} role="menuitem" onClick={() => setOpen(false)}>
            <DownloadGlyph />Download
          </a>
        </div>
      ) : null}
    </div>
  );
}

function MenuItem({ icon, label: text, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink hover:bg-panel" onClick={onClick}>
      {icon}{text}
    </button>
  );
}

/* ───────────────────────── small building blocks ───────────────────────── */

function SectionTitle({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <h3 className="flex items-center gap-2 text-lg font-bold text-ink">
      <span className="text-blue">{icon}</span>{title}
    </h3>
  );
}

function Accordion({ icon, title, subtitle, children }: { icon: ReactNode; title: string; subtitle?: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      <button type="button" className="flex w-full items-center gap-3 bg-panel/60 px-4 py-2.5 text-left hover:bg-panel" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="text-blue">{icon}</span>
        <span className="flex-1 text-base font-bold text-ink">{title}{subtitle ? <span className="ml-1.5 text-sm font-normal text-muted-strong">{subtitle}</span> : null}</span>
        <span className={`text-muted transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
      </button>
      {open ? <div className="px-4 py-3 pl-12">{children}</div> : null}
    </section>
  );
}

function TextBlock({ value }: { value: string }) {
  const lines = splitLines(value);
  if (lines.length === 0) return <Empty />;
  if (lines.length === 1) return <p className="whitespace-pre-wrap text-sm leading-6 text-ink"><LabelledLine line={lines[0]!} /></p>;
  return (
    <ul className="list-disc space-y-0.5 pl-5 text-sm leading-6 text-ink">
      {lines.map((line, index) => <li key={`${index}-${line}`}><LabelledLine line={line} /></li>)}
    </ul>
  );
}

/** "Abdomen: soft" → bold label, plain text. */
function LabelledLine({ line }: { line: string }) {
  const match = /^([A-Za-z][A-Za-z &/]{1,30}):\s(.+)$/.exec(line);
  if (!match) return <>{line}</>;
  return <><b className="font-semibold">{match[1]}:</b> {match[2]}</>;
}

function Empty() {
  return <p className="text-sm text-muted">Not recorded.</p>;
}

function ReportSection({ icon, title, value }: { icon: ReactNode; title: string; value: string }) {
  return (
    <section className="rounded-xl border border-line-soft">
      <h4 className="flex items-center gap-2 rounded-t-xl bg-panel/60 px-3 py-1.5 text-sm font-bold text-ink"><span className="text-blue">{icon}</span>{title}</h4>
      <div className="px-3 py-2 pl-9"><TextBlock value={value} /></div>
    </section>
  );
}

function InfoCard({ icon, title, rows }: { icon: ReactNode; title: string; rows: [string, string][] }) {
  return (
    <section className="rounded-xl border border-line-soft bg-surface-2/50 px-4 py-3">
      <h4 className="mb-2 flex items-center gap-2 text-sm font-bold text-ink"><span className="text-blue">{icon}</span>{title}</h4>
      <dl className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        {rows.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-muted-strong">{key}:</dt>
            <dd className="font-semibold text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

type Vitals = { source: "encounter" | "triage" | null; bp: string | null; hr: number | null; rr: number | null; temp: number | null; spo2: number | null };

function vitalsOf(record: VisitRecord): Vitals {
  const encounter = record.encounter;
  if (encounter && (encounter.temperature_c != null || encounter.pulse != null || encounter.blood_pressure?.trim())) {
    return { source: "encounter", bp: encounter.blood_pressure?.trim() || null, hr: encounter.pulse, rr: encounter.respiratory_rate, temp: encounter.temperature_c, spo2: encounter.spo2 };
  }
  const triage = record.triage_vitals;
  if (triage) {
    return {
      source: "triage",
      bp: triage.blood_pressure?.trim() || null,
      hr: triage.pulse,
      rr: triage.respiratory_rate,
      temp: triage.temperature_c == null ? null : Number(triage.temperature_c),
      spo2: triage.spo2,
    };
  }
  return { source: null, bp: null, hr: null, rr: null, temp: null, spo2: null };
}

function VitalsRow({ vitals }: { vitals: Vitals }) {
  if (!vitals.source) return <Empty />;
  const items: [string, string][] = [
    ["BP", vitals.bp ? `${vitals.bp} mmHg` : "—"],
    ["HR", vitals.hr != null ? `${vitals.hr} bpm` : "—"],
    ["RR", vitals.rr != null ? `${vitals.rr} /min` : "—"],
    ["Temp", vitals.temp != null ? `${vitals.temp} °C` : "—"],
    ["SpO₂", vitals.spo2 != null ? `${vitals.spo2} %` : "—"],
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:divide-x sm:divide-line-soft sm:gap-0">
      {items.map(([key, value]) => (
        <div key={key} className="sm:px-4 sm:first:pl-0">
          <dt className="text-xs text-muted-strong">{key}</dt>
          <dd className="text-sm font-bold tabular-nums text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ───────────────────────── dialogs ───────────────────────── */

const editorFields: { key: keyof VisitReportContent; label: string; rows: number }[] = [
  { key: "chief_complaint", label: "Chief Complaint", rows: 2 },
  { key: "history_of_present_illness", label: "History of Present Illness", rows: 4 },
  { key: "past_history", label: "Past Medical & Surgical History", rows: 4 },
  { key: "examination", label: "Examination", rows: 4 },
  { key: "diagnosis", label: "Diagnosis", rows: 3 },
  { key: "management_plan", label: "Management Plan", rows: 6 },
];

function ReportEditor({
  token,
  record,
  text,
  onClose,
  onSaved,
}: {
  token: string;
  record: VisitRecord;
  text: VisitReportContent;
  onClose: () => void;
  onSaved: (record: VisitRecord) => void;
}) {
  const toast = useToast();
  const [draft, setDraft] = useState<VisitReportContent>(text);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const changed = editorFields.some((item) => draft[item.key].trim() !== text[item.key].trim());

  async function save() {
    if (!changed) {
      setError("Nothing was changed.");
      return;
    }
    if (note.trim().length < 3) {
      setNoteError("Say what was changed and why.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const next = await api<VisitRecord>(
        `/api/visits/by-number/${encodeURIComponent(record.visit.visit_number ?? "")}/report`,
        { method: "POST", body: JSON.stringify({ content: draft, change_note: note.trim() }) },
        token,
      );
      toast.success("Report saved", `Version ${next.report.version} is now the official report.`);
      onSaved(next);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-[80] grid place-items-center bg-shell/50 p-3 backdrop-blur-[2px]" role="presentation" onMouseDown={() => { if (!pending) onClose(); }}>
      <section className="triage-dialog-panel flex max-h-[calc(100dvh-1.5rem)] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-surface shadow-dialog" role="dialog" aria-modal="true" aria-labelledby="report-editor-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="border-b border-line-soft px-5 py-4">
          <h2 id="report-editor-title" className="text-lg font-bold text-ink">Edit report</h2>
          <p className="mt-0.5 text-sm text-muted-strong">
            Saved as version {record.report.version + 1}. The clinical encounter stays unchanged, and every version is kept with who edited it and why.
          </p>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {editorFields.map((item) => (
            <label key={item.key} className="block">
              <span className={label}>{item.label}</span>
              <textarea
                className={`${field} mt-1.5 resize-y`}
                rows={item.rows}
                value={draft[item.key]}
                disabled={pending}
                onChange={(event) => setDraft((current) => ({ ...current, [item.key]: event.target.value }))}
              />
            </label>
          ))}
          <p className="text-xs text-muted">One item per line prints as a bullet list. “Label: text” prints the label in bold.</p>
          <label className="block">
            <span className={label}>Reason for the change <span className="text-danger">*</span></span>
            <input
              className={`${field} mt-1.5 ${noteError ? fieldInvalid : ""}`}
              value={note}
              maxLength={500}
              disabled={pending}
              placeholder="e.g. Corrected the diagnosis after lab results"
              onChange={(event) => { setNote(event.target.value); setNoteError(null); }}
            />
            {noteError ? <span className="mt-1 block text-sm font-medium text-danger">{noteError}</span> : null}
          </label>
          {error ? <p className="text-sm text-danger">{error}</p> : null}
        </div>
        <div className="flex flex-col-reverse gap-2 border-t border-line-soft px-5 py-3 sm:flex-row sm:justify-end">
          <button type="button" className={`${secondary} w-full sm:w-auto`} disabled={pending} onClick={onClose}>Cancel</button>
          <button type="button" className={`${primary} w-full sm:w-auto`} disabled={pending} onClick={() => void save()}>{pending ? "Saving…" : "Save new version"}</button>
        </div>
      </section>
    </div>
  );
}

function VersionHistory({ record, onClose }: { record: VisitRecord; onClose: () => void }) {
  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-[80] grid place-items-center bg-shell/50 p-4 backdrop-blur-[2px]" role="presentation" onMouseDown={onClose}>
      <section className="triage-dialog-panel w-full max-w-lg rounded-2xl bg-surface p-5 shadow-dialog" role="dialog" aria-modal="true" aria-labelledby="report-history-title" onMouseDown={(event) => event.stopPropagation()}>
        <h2 id="report-history-title" className="text-lg font-bold text-ink">Report history</h2>
        <ol className="mt-3 max-h-[60vh] space-y-2 overflow-y-auto">
          {record.report.versions.map((version) => (
            <li key={version.version} className="rounded-xl border border-line-soft px-3 py-2.5">
              <p className="text-sm font-semibold text-ink">Version {version.version} · {version.edited_by_name}</p>
              <p className="text-xs text-muted">{formatWhen(version.created_at)}</p>
              <p className="mt-1 text-sm text-ink">“{version.change_note}”</p>
            </li>
          ))}
          <li className="rounded-xl border border-dashed border-line px-3 py-2.5 text-sm text-muted-strong">Original · written in the clinical encounter</li>
        </ol>
        <div className="mt-4 flex justify-end"><button type="button" className={secondary} onClick={onClose}>Close</button></div>
      </section>
    </div>
  );
}

function DocumentPreview({ title, html, onPrint, onClose }: { title: string; html: string; onPrint: () => void; onClose: () => void }) {
  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-[80] grid place-items-center bg-shell/60 p-3 backdrop-blur-[2px]" role="presentation" onMouseDown={onClose}>
      <section className="triage-dialog-panel flex h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-surface shadow-dialog" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <h2 className="text-base font-bold text-ink">{title}</h2>
          <div className="flex gap-2">
            <button type="button" className={`${secondary} h-9 px-3`} onClick={onPrint}><PrintGlyph />Print / Save PDF</button>
            <button type="button" className={`${primary} h-9 px-4`} onClick={onClose}>Close</button>
          </div>
        </div>
        <iframe title={title} srcDoc={html} className="min-h-0 w-full flex-1 bg-surface-3" />
      </section>
    </div>
  );
}

function ResultViewer({ investigation, onClose }: { investigation: EncounterInvestigation; onClose: () => void }) {
  const url = investigation.result_file_url ?? "";
  const isImage = /\.(png|jpe?g|webp)(\?|$)/i.test(url);
  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-[80] grid place-items-center bg-shell/60 p-3 backdrop-blur-[2px]" role="presentation" onMouseDown={onClose}>
      <section className="triage-dialog-panel flex h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-surface shadow-dialog" role="dialog" aria-modal="true" aria-label={investigation.name} onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold text-ink">{investigation.name}</h2>
            <p className="truncate text-xs text-muted">{investigation.result_original_name ?? "Result"}{investigation.result_uploaded_at ? ` · uploaded ${formatWhen(investigation.result_uploaded_at)}` : ""}{investigation.result_uploaded_by_name ? ` by ${investigation.result_uploaded_by_name}` : ""}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={`${secondary} h-9 px-3`} onClick={() => printFile(url, investigation.result_original_name ?? investigation.name)}><PrintGlyph />Print</button>
            <a className={`${secondary} h-9 px-3`} href={url} download={investigation.result_original_name ?? investigation.name}><DownloadGlyph />Download</a>
            <button type="button" className={`${primary} h-9 px-4`} onClick={onClose}>Close</button>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-surface-3">
          {isImage ? <img src={url} alt={investigation.name} className="mx-auto h-full max-w-full object-contain" /> : <iframe title={investigation.name} src={url} className="h-full w-full" />}
        </div>
      </section>
    </div>
  );
}

/* ───────────────────────── printable A4 document ───────────────────────── */

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!);
}

function htmlLines(value: string) {
  const lines = splitLines(value);
  if (lines.length === 0) return `<p class="muted">Not recorded.</p>`;
  const render = (line: string) => {
    const match = /^([A-Za-z][A-Za-z &/]{1,30}):\s(.+)$/.exec(line);
    return match ? `<b>${escapeHtml(match[1]!)}:</b> ${escapeHtml(match[2]!)}` : escapeHtml(line);
  };
  if (lines.length === 1) return `<p>${render(lines[0]!)}</p>`;
  return `<ul>${lines.map((line) => `<li>${render(line)}</li>`).join("")}</ul>`;
}

/** The official A4 page used by Preview, Print, and Download PDF. */
export function visitDocumentHtml(kind: "summary" | "report", record: VisitRecord, text: VisitReportContent) {
  const origin = window.location.origin;
  const patient = record.patient;
  const age = ageAt(patient?.birthdate ?? null, record.timeline.registered_at);
  const vitals = vitalsOf(record);
  const investigations = (record.investigations.length > 0 ? record.investigations : record.encounter?.investigations ?? []).map((item) => item.name).join("\n");
  const visitType = record.visit.professional_service_name || visitTypeLabel(record.visit.visit_type);
  const statusLabel = outcomeLabel(record.timeline.outcome);
  const sections: [string, string][] = [
    ["Chief Complaint", text.chief_complaint],
    ["History of Present Illness", text.history_of_present_illness],
    ["Past Medical &amp; Surgical History", text.past_history],
  ];
  const after: [string, string][] = [
    ["Examination", text.examination],
    ["Investigations", investigations],
    [kind === "report" ? "Final Diagnosis" : "Diagnosis", text.diagnosis],
    ["Management Plan", text.management_plan],
  ];
  if (record.visit.referred_hospital_name || record.visit.referral_note) {
    after.push(["Referral", [record.visit.referred_hospital_name ? `Referred to ${record.visit.referred_hospital_name}` : "", record.visit.referral_note ? `Reason: ${record.visit.referral_note}` : ""].filter(Boolean).join("\n")]);
  }
  const vitalsHtml = vitals.source ? `
    <section class="block"><h2>Vital Signs <span class="sub">(${vitals.source === "triage" ? "at Triage" : "Doctor"})</span></h2>
      <div class="vitals">
        <div><span>BP</span><b>${escapeHtml(vitals.bp ? `${vitals.bp} mmHg` : "—")}</b></div>
        <div><span>HR</span><b>${vitals.hr != null ? `${vitals.hr} bpm` : "—"}</b></div>
        <div><span>RR</span><b>${vitals.rr != null ? `${vitals.rr} /min` : "—"}</b></div>
        <div><span>Temp</span><b>${vitals.temp != null ? `${vitals.temp} °C` : "—"}</b></div>
        <div><span>SpO₂</span><b>${vitals.spo2 != null ? `${vitals.spo2} %` : "—"}</b></div>
      </div>
    </section>` : "";
  const section = ([title, value]: [string, string]) => `<section class="block"><h2>${title}</h2>${htmlLines(value)}</section>`;
  const doctor = record.doctor;
  const clinic = record.clinic;
  const contact = [
    clinic?.phone || clinic?.alt_phone ? `<div class="c"><b>☎</b><span>${[clinic?.phone, clinic?.alt_phone].filter(Boolean).map((v) => escapeHtml(v!)).join("<br>")}</span></div>` : "",
    clinic?.website || clinic?.email ? `<div class="c"><b>⊕</b><span>${[clinic?.website, clinic?.email].filter(Boolean).map((v) => escapeHtml(v!)).join("<br>")}</span></div>` : "",
    `<div class="c"><b>⌖</b><span>${escapeHtml(clinic?.name ?? "Yaren Clinic")}${clinic?.address ? `<br>${escapeHtml(clinic.address)}` : clinic?.city ? `<br>${escapeHtml([clinic.city, clinic.area].filter(Boolean).join(", "))}` : ""}</span></div>`,
  ].join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${kind === "report" ? "Medical Report" : "Visit Summary"} – ${escapeHtml(patient?.name ?? "")}</title>
<style>
  @page { size: A4; margin: 14mm 14mm 16mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #232628; font: 12.5px/1.5 "Segoe UI", Inter, system-ui, sans-serif; background: #F8F4F0; }
  .page { width: 210mm; min-height: 297mm; margin: 12px auto; background: #fff; padding: 14mm; position: relative; box-shadow: 0 2px 12px rgba(0,0,0,.08); }
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; width: auto; min-height: auto; padding: 0; } }
  .logo { height: 58px; }
  h1 { margin: 10px 0 0; font-size: 30px; color: #0C3B36; border-left: 4px solid #87AA97; padding-left: 10px; line-height: 1.1; }
  .subtitle { margin: 2px 0 0 14px; font-size: 16px; color: #195A5E; }
  .info { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin: 16px 0 6px; }
  .info > div + div { border-left: 1px solid #D4C3B1; padding-left: 18px; }
  .info h3, .block h2 { margin: 0 0 4px; font-size: 16px; color: #0C3B36; border-left: 4px solid #C8A96A; padding-left: 8px; }
  .info table { border-collapse: collapse; } .info td { padding: 1px 0; vertical-align: top; } .info td:first-child { font-weight: 700; padding-right: 14px; white-space: nowrap; }
  .badge { display: inline-block; background: #E9F6EE; color: #1F6B40; border-radius: 6px; padding: 0 8px; font-weight: 700; }
  .block { border-top: 1px solid #D8CDBF; padding: 8px 0 6px; break-inside: avoid; }
  .block p, .block ul { margin: 2px 0 0 12px; } .block ul { padding-left: 16px; } .muted { color: #787F85; }
  .sub { font-weight: 400; font-size: 13px; color: #464C50; }
  .vitals { display: grid; grid-template-columns: repeat(5, 1fr); background: #F5F2EC; border-radius: 10px; margin: 4px 0 0 12px; }
  .vitals div { padding: 6px 10px; } .vitals div + div { border-left: 1px solid #D8CDBF; } .vitals span { display: block; font-size: 11px; color: #464C50; } .vitals b { font-size: 13px; }
  .sign { display: flex; justify-content: space-between; align-items: center; margin-top: 18px; padding-top: 10px; break-inside: avoid; }
  .sign .who { border-right: 1px solid #D4C3B1; padding-right: 30px; min-width: 55%; }
  .sign img.sig { height: 54px; display: block; margin-bottom: 2px; } .sign .name { font-size: 17px; font-weight: 700; color: #0C3B36; }
  .seal { width: 112px; height: 112px; border-radius: 50%; border: 2px solid #C8A96A; padding: 10px; background: #fff; object-fit: contain; }
  .footer { display: flex; justify-content: space-between; gap: 14px; margin-top: 16px; padding-top: 10px; border-top: 2px solid #C8A96A; font-size: 12px; break-inside: avoid; }
  .footer .c { display: flex; gap: 8px; } .footer .c b { color: #8A6A32; font-size: 15px; }
</style></head><body><div class="page">
  <img class="logo" src="${origin}/yaren-logo.svg" alt="YAREN Healthcare">
  <h1>${kind === "report" ? "Medical Report" : "Visit Summary"}</h1>
  <p class="subtitle">${kind === "report" ? "Outpatient Visit Report" : "Clinic Consultation Report"}</p>
  <div class="info">
    <div><h3>Patient Information</h3><table>
      <tr><td>Name:</td><td>${escapeHtml(patient?.name ?? "—")}</td></tr>
      <tr><td>MRN:</td><td>${escapeHtml(patient?.mrn ?? "—")}</td></tr>
      <tr><td>Date of Birth:</td><td>${patient?.birthdate ? `${formatDate(patient.birthdate)}${age != null ? ` (${age} years)` : ""}` : "—"}</td></tr>
      <tr><td>Gender:</td><td>${patient?.gender === "female" ? "Female" : patient?.gender === "male" ? "Male" : "—"}</td></tr>
      ${kind === "report" ? `<tr><td>Nationality:</td><td>${escapeHtml(patient?.nationality ?? "—")}</td></tr>` : ""}
    </table></div>
    <div><h3>Visit Information</h3><table>
      <tr><td>Visit Date:</td><td>${record.timeline.registered_at ? formatLongDate(record.timeline.registered_at) : "—"}</td></tr>
      <tr><td>Visit Type:</td><td>${escapeHtml(visitType)}</td></tr>
      <tr><td>Registration Time:</td><td>${timeOrDate(record.timeline.registered_at, true)}</td></tr>
      <tr><td>Completion Time:</td><td>${record.timeline.completed_at ? timeOrDate(record.timeline.completed_at, sameDay(record.timeline.registered_at, record.timeline.completed_at)) : "—"}</td></tr>
      ${kind === "summary" ? `<tr><td>Encounter Status:</td><td><span class="badge">✓ ${escapeHtml(statusLabel)}</span></td></tr>` : ""}
    </table></div>
  </div>
  ${sections.map(section).join("")}
  ${kind === "summary" ? vitalsHtml : ""}
  ${after.map(section).join("")}
  <div class="sign">
    <div class="who">
      ${doctor?.signature_url ? `<img class="sig" src="${origin}${doctor.signature_url}" alt="">` : ""}
      <div class="name">${escapeHtml(doctor?.name ?? "")}</div>
      ${doctor?.specialty ? `<div>${escapeHtml(doctor.specialty)}</div>` : ""}
      ${doctor?.syndicate_number ? `<div>Egyptian Medical Syndicate No.: ${escapeHtml(doctor.syndicate_number)}</div>` : ""}
    </div>
    <img class="seal" src="${origin}/yaren-mark.svg" alt="YAREN seal">
  </div>
  <div class="footer">${contact}</div>
</div></body></html>`;
}

export function printVisitDocument(kind: "summary" | "report", record: VisitRecord, text: VisitReportContent) {
  const popup = window.open("", "_blank", "width=900,height=1000");
  if (!popup) return;
  popup.document.open();
  popup.document.write(visitDocumentHtml(kind, record, text).replace(
    "</body>",
    `<script>window.addEventListener("load", function () { setTimeout(function () { window.focus(); window.print(); }, 250); });</script></body>`,
  ));
  popup.document.close();
}

function printFile(url: string, name: string) {
  const popup = window.open("", "_blank", "width=900,height=1000");
  if (!popup) return;
  const isImage = /\.(png|jpe?g|webp)(\?|$)/i.test(url);
  if (!isImage) {
    popup.location.href = url;
    return;
  }
  popup.document.open();
  popup.document.write(`<!DOCTYPE html><html><head><title>${escapeHtml(name)}</title><style>@page{margin:10mm}body{margin:0;text-align:center}img{max-width:100%;max-height:100vh}</style></head><body><img src="${url}" alt=""><script>document.querySelector("img").addEventListener("load",function(){window.focus();window.print();});</script></body></html>`);
  popup.document.close();
}

/* ───────────────────────── formatting ───────────────────────── */

function outcomeLabel(outcome: VisitRecordOutcome) {
  if (outcome === "left") return "Left";
  if (outcome === "referred") return "Referred";
  if (outcome === "in_clinic") return "In Clinic";
  return "Open";
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "—";
}

function ageAt(birthdate: string | null, when: string | null) {
  if (!birthdate) return null;
  const birth = new Date(`${birthdate.slice(0, 10)}T00:00:00`);
  const at = when ? new Date(when) : new Date();
  if (Number.isNaN(birth.getTime())) return null;
  let age = at.getFullYear() - birth.getFullYear();
  const beforeBirthday = at.getMonth() < birth.getMonth() || (at.getMonth() === birth.getMonth() && at.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  return age;
}

function sameDay(a: string | null, b: string | null) {
  if (!a || !b) return true;
  return new Date(a).toDateString() === new Date(b).toDateString();
}

function timeOrDate(value: string | null, timeOnly: boolean) {
  if (!value) return "—";
  const date = new Date(value);
  return timeOnly
    ? date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function dateOnly(value: string | null) {
  return value ? new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "";
}

function formatDate(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function formatLongDate(value: string) {
  return new Date(value).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}

function formatWhen(value: string) {
  return new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** hh:mm:ss as in the mockup; a day or more reads "2d 03h". */
function clockBetween(start: string, end: string) {
  const total = Math.max(0, Math.floor((new Date(end).getTime() - new Date(start).getTime()) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (days > 0) return `${days}d ${pad(hours)}h`;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

/* ───────────────────────── icons ───────────────────────── */

function Glyph({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}
const ListGlyph = () => <Glyph><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></Glyph>;
const ReportGlyph = () => <Glyph><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h6" /></Glyph>;
const FlaskGlyph = () => <Glyph><path d="M9.5 3.5h5" /><path d="M10.5 3.5v6l-5 8.5A2 2 0 0 0 7.2 21h9.6a2 2 0 0 0 1.7-3l-5-8.5v-6" /><path d="M8 15h8" /></Glyph>;
const BillingGlyph = () => <Glyph><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M3.5 9.5h17M7.5 14h3" /></Glyph>;
const InvoiceGlyph = () => <Glyph><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></Glyph>;
const CardGlyph = () => <Glyph><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h3" /></Glyph>;
const ClipGlyph = () => <Glyph><path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7" /></Glyph>;
const CalendarGlyph = () => <Glyph><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></Glyph>;
const CheckGlyph = () => <Glyph><circle cx="12" cy="12" r="8.5" /><path d="M8.3 12.3l2.5 2.5 5-5.4" /></Glyph>;
const TimerGlyph = () => <Glyph><circle cx="12" cy="13" r="7.5" /><path d="M12 9.5V13l2.5 1.5M10 2.5h4" /></Glyph>;
const DoorGlyph = () => <Glyph><path d="M13 4H6.5v16H13" /><path d="M10 12h10" /><path d="M16.5 8.5L20 12l-3.5 3.5" /></Glyph>;
const HospitalGlyph = () => <Glyph><path d="M4 20V7l8-3 8 3v13" /><path d="M12 8.5v5M9.5 11h5" /><path d="M9 20v-3.5h6V20" /></Glyph>;
const ChatGlyph = () => <Glyph><path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17H10l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z" /><path d="M8 10.5h.01M12 10.5h.01M16 10.5h.01" /></Glyph>;
const KitGlyph = () => <Glyph><rect x="3.5" y="7" width="17" height="13" rx="2" /><path d="M9 7V5h6v2M12 10.5v6M9 13.5h6" /></Glyph>;
const PulseGlyph = () => <Glyph><path d="M3 12h4l2.5-6 4 12 2.5-6H21" /></Glyph>;
const StethGlyph = () => <Glyph><path d="M6 4v5a4 4 0 0 0 8 0V4" /><path d="M10 13v2a4 4 0 0 0 8 0v-1.5" /><circle cx="18" cy="11.5" r="2" /></Glyph>;
const TargetGlyph = () => <Glyph><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1" /></Glyph>;
const ClipboardGlyph = () => <Glyph><rect x="5" y="4.5" width="14" height="16" rx="2" /><path d="M9 4.5V3.5h6v1M8.5 10h7M8.5 14h7M8.5 18h4" /></Glyph>;
const PersonGlyph = () => <Glyph><circle cx="12" cy="8" r="3.5" /><path d="M5 20a7 7 0 0 1 14 0" /></Glyph>;
const ScanGlyph = () => <Glyph><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16" /><circle cx="12" cy="12" r="3" /></Glyph>;
const EyeGlyph = () => <Glyph><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></Glyph>;
const PencilGlyph = () => <Glyph><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></Glyph>;
const PrintGlyph = () => <Glyph><path d="M7 9V4h10v5" /><rect x="4" y="9" width="16" height="7" rx="1.5" /><path d="M7 14h10v6H7z" /></Glyph>;
const DownloadGlyph = () => <Glyph><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14" /></Glyph>;

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ReadingIntervalPicker, defaultReadingInterval } from "./ReadingsFrequency";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { decimalInput, wholeInput } from "./NurseDashboardPanels";
import { procedureDetailErrors, procedureFieldActive, procedureFields, procedureFormById, procedureServiceCharges, quantityForAssociatedService, quantityForProcedureForm, readServices, readStaff, readText, serviceMatches, type ProcedureDetails, type ProcedureField, type ProcedureFormDefinition, type ProcedureServiceValue } from "@yaren/shared-kernel";
import {
  api,
  isUuid,
  casePriorityClass,
  casePriorityLabel,
  formatPrice,
  investigationStatusClass,
  investigationStatusLabel,
  type CasePriority,
  type CatalogMedication,
  type ClinicalEncounter,
  type EncounterDiagnosis,
  type EncounterRecord,
  type Icd11Code,
  type MedicalService,
  type MedicationOrder,
  type PatientVisit,
  type ProcedureOrder,
  type User,
  infusionDurationText,
} from "../api";
import { canAct } from "../access";
import { ReferralFields } from "./ReferralFields";
import { useToast } from "../toast";
import { Page, RemoveButton, SearchSelect, field, fieldInvalid, label, messageOf, primary, secondary } from "./ui";

type EncounterTab = "history" | "vitals" | "examination" | "investigations" | "diagnosis" | "plan";
type PlanTab = "medications" | "procedures" | "advice";
type FinishOutcome = "complete" | "refer" | "send";

const tabs: { id: EncounterTab; label: string }[] = [
  { id: "history", label: "History" },
  { id: "vitals", label: "Vital Signs" },
  { id: "examination", label: "Examination" },
  { id: "investigations", label: "Investigations" },
  { id: "diagnosis", label: "Diagnosis" },
  { id: "plan", label: "Management Plan" },
];

const frequencies = ["Once", "Once daily", "Every 6 hours", "Every 8 hours", "Every 12 hours", "Three times daily", "As prescribed"];
const doseUnits = ["mg", "g", "mcg", "mL", "Ampule", "Vial", "Nebule", "Syringe"] as const;
const flowRateUnits = ["mL/hr", "drops/min", "mL/min", "mg/hr", "mcg/min"] as const;
const clearedFlowRate: Pick<MedicationOrder, "flow_rate" | "flow_rate_value" | "flow_rate_unit"> = { flow_rate: "", flow_rate_value: null, flow_rate_unit: "" };
const clearedAdministration: Pick<MedicationOrder, "flow_rate" | "flow_rate_value" | "flow_rate_unit" | "diluent_medication_id" | "diluent_volume_value" | "infusion_duration_value" | "infusion_duration_unit" | "infusion_input" | "monitoring_duration_value" | "monitoring_duration_unit"> = {
  ...clearedFlowRate,
  diluent_medication_id: null,
  diluent_volume_value: null,
  infusion_duration_value: null,
  infusion_duration_unit: "hours",
  infusion_input: "duration",
  monitoring_duration_value: null,
  monitoring_duration_unit: "",
};
const incompleteOrdersMessage = "Complete the highlighted medication orders, or remove them.";

const investigationPriorities = [
  { value: "emergency", label: "Emergency" },
  { value: "urgent", label: "Urgent" },
  { value: "normal", label: "Normal" },
] as const;

const encounterTabs = new Set<EncounterTab>(["history", "vitals", "examination", "investigations", "diagnosis", "plan"]);
const planTabs = new Set<PlanTab>(["medications", "procedures", "advice"]);

function readEncounterTab(value: string | null): EncounterTab {
  return value && encounterTabs.has(value as EncounterTab) ? value as EncounterTab : "history";
}

function readPlanTab(value: string | null): PlanTab {
  return value && planTabs.has(value as PlanTab) ? value as PlanTab : "medications";
}

export function EncounterPage({ token, actor }: { token: string; actor: User }) {
  const { id: routeKey } = useParams();
  const navigate = useNavigate();
  const [caseId, setCaseId] = useState<string | null>(routeKey && isUuid(routeKey) ? routeKey : null);
  const id = caseId ?? undefined;
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const [record, setRecord] = useState<EncounterRecord | null>(null);
  const [form, setForm] = useState<ClinicalEncounter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [finishChoice, setFinishChoice] = useState<FinishOutcome | null>(null);
  const [finishNurseId, setFinishNurseId] = useState("");
  const [finishInterval, setFinishInterval] = useState<number>(defaultReadingInterval);
  const [finishNurseError, setFinishNurseError] = useState<string | null>(null);
  const [referHospitalId, setReferHospitalId] = useState("");
  const [referHospitalName, setReferHospitalName] = useState("");
  const [referErrors, setReferErrors] = useState<{ hospital?: string }>({});
  const [nurses, setNurses] = useState<{ id: string; name: string }[]>([]);
  const [nursesLoading, setNursesLoading] = useState(false);
  const tab = readEncounterTab(params.get("section"));
  const planTab = readPlanTab(params.get("plan"));
  const [allergyName, setAllergyName] = useState("");
  const [medicationName, setMedicationName] = useState("");
  const [savedSteps, setSavedSteps] = useState<EncounterTab[]>([]);
  const [snapshots, setSnapshots] = useState<Partial<Record<EncounterTab, string>>>({});
  const [services, setServices] = useState<MedicalService[]>([]);
  const [procedureServices, setProcedureServices] = useState<MedicalService[]>([]);
  const [catalog, setCatalog] = useState<CatalogMedication[]>([]);
  const [serviceId, setServiceId] = useState("");
  const [showOrderErrors, setShowOrderErrors] = useState(false);
  const [orderDialog, setOrderDialog] = useState<MedicationOrder | null>(null);
  const [procedureDialog, setProcedureDialog] = useState<ProcedureOrder | null>(null);

  function setTab(next: EncounterTab, replace = false) {
    setParams((current) => {
      const nextParams = new URLSearchParams(current);
      nextParams.set("section", next);
      if (next === "plan") {
        if (!planTabs.has((nextParams.get("plan") || "") as PlanTab)) nextParams.set("plan", "medications");
      } else {
        nextParams.delete("plan");
      }
      return nextParams;
    }, { replace });
  }

  function setPlanTab(next: PlanTab, replace = false) {
    setParams((current) => {
      const nextParams = new URLSearchParams(current);
      nextParams.set("section", "plan");
      nextParams.set("plan", next);
      return nextParams;
    }, { replace });
  }

  useEffect(() => {
    if (!routeKey) return;
    if (isUuid(routeKey)) {
      setCaseId(routeKey);
      return;
    }
    let cancelled = false;
    api<PatientVisit>(`/api/visits/by-number/${encodeURIComponent(routeKey)}`, {}, token)
      .then((visit) => {
        if (!cancelled) setCaseId(visit.id);
      })
      .catch((caught) => {
        if (!cancelled) setError(messageOf(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [routeKey, token]);

  useEffect(() => {
    const section = params.get("section");
    const plan = params.get("plan");
    const sectionValid = Boolean(section && encounterTabs.has(section as EncounterTab));
    const planValid = tab !== "plan" || Boolean(plan && planTabs.has(plan as PlanTab));
    if (sectionValid && planValid) return;
    setTab(tab, true);
  }, [params, tab]);

  useEffect(() => {
    if (!id) return;
    api<EncounterRecord>(`/api/doctor-cases/${id}/encounter`, {}, token)
      .then((data) => {
        const normalized = normalize(data.encounter);
        setRecord(data);
        setForm(normalized);
        if (!id) return;
        const stored = readSavedState(id);
        const nextSnapshots = { ...stored.snapshots };
        for (const step of stored.steps) {
          if (!nextSnapshots[step]) nextSnapshots[step] = stepSignature(normalized, step);
        }
        setSavedSteps(stored.steps);
        setSnapshots(nextSnapshots);
        writeSavedState(id, stored.steps, nextSnapshots);
      })
      .catch((caught) => setError(messageOf(caught)));
  }, [id, token]);

  useEffect(() => {
    const number = record?.visit.visit_number;
    if (!number || !routeKey || routeKey === number) return;
    const search = params.toString();
    navigate(`/patients/to-doctor/${number}/encounter${search ? `?${search}` : ""}`, { replace: true });
  }, [record, routeKey, navigate, params]);

  const visit = record?.visit;
  const locked = Boolean(record?.finished);

  useEffect(() => {
    let cancelled = false;
    api<{ items: CatalogMedication[] }>("/api/medications", {}, token)
      .then((data) => {
        if (!cancelled) setCatalog(data.items);
      })
      .catch(() => {
        if (!cancelled) setCatalog([]);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!visit?.clinic_id) return;
    let cancelled = false;
    const clinic = encodeURIComponent(visit.clinic_id);
    api<{ items: MedicalService[] }>(`/api/services?clinic_id=${clinic}&service_type=${encodeURIComponent("Investigations [Laboratory & Imaging] Services")}`, {}, token)
      .then((data) => {
        if (!cancelled) setServices(data.items);
      })
      .catch(() => {
        if (!cancelled) setServices([]);
      });
    api<{ items: MedicalService[] }>(`/api/services?clinic_id=${clinic}&service_type=${encodeURIComponent("Procedures & Interventions Services")}`, {}, token)
      .then((data) => {
        if (!cancelled) setProcedureServices(data.items);
      })
      .catch(() => {
        if (!cancelled) setProcedureServices([]);
      });
    return () => {
      cancelled = true;
    };
  }, [visit?.clinic_id, token]);

  function update(patch: Partial<ClinicalEncounter>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }

  const draftReady = Boolean(form) && !locked;
  useEffect(() => {
    if (!draftReady || catalog.length === 0) return;
    const nationality = record?.visit.patient_nationality;
    setForm((current) => {
      if (!current) return current;
      const procedure_orders = reconcileProcedures(current.medication_orders, current.procedure_orders, catalog, nationality);
      if (JSON.stringify(procedure_orders) === JSON.stringify(current.procedure_orders)) return current;
      return { ...current, procedure_orders };
    });
  }, [draftReady, catalog, record?.visit.patient_nationality]);

  const ordersInvalid = Boolean(form?.medication_orders.some((row) => hasOrderProblems(row, catalog)));
  useEffect(() => {
    if (!showOrderErrors || ordersInvalid) return;
    setShowOrderErrors(false);
    setError((current) => (current === incompleteOrdersMessage ? null : current));
  }, [showOrderErrors, ordersInvalid]);

  function readyToSave() {
    if (!form) return false;
    if (ordersInvalid) {
      setShowOrderErrors(true);
      setPlanTab("medications");
      setError(incompleteOrdersMessage);
      return false;
    }
    return true;
  }

  function missingRequired(): { tab: EncounterTab; message: string } | null {
    if (!form) return null;
    for (const item of tabs) {
      const message = missingForStep(form, item.id);
      if (message) return { tab: item.id, message };
    }
    return null;
  }

  function stepChanged(step: EncounterTab) {
    if (!form || !savedSteps.includes(step)) return false;
    const saved = snapshots[step];
    if (!saved) return false;
    return stepSignature(form, step) !== saved;
  }

  function requestFinish() {
    if (!readyToSave()) return;
    const missing = missingRequired();
    if (missing) {
      setTab(missing.tab);
      setError(missing.message);
      return;
    }
    setError(null);
    setFinishNurseError(null);
    setFinishNurseId("");
    setFinishChoice(null);
    setConfirmFinish(true);
  }

  useEffect(() => {
    if (finishChoice !== "send" || !visit?.clinic_id) return;
    let cancelled = false;
    setNursesLoading(true);
    api<{ items: { id: string; name: string }[] }>(`/api/clinics/${visit.clinic_id}/nurses`, {}, token)
      .then((data) => {
        if (!cancelled) setNurses(data.items);
      })
      .catch((caught) => {
        if (!cancelled) {
          setNurses([]);
          setFinishNurseError(messageOf(caught));
        }
      })
      .finally(() => {
        if (!cancelled) setNursesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [finishChoice, visit?.clinic_id, token]);

  async function saveStep() {
    if (!form || locked || !id) return;
    const step = tab;
    const missing = missingForStep(form, step);
    if (missing) {
      setError(missing);
      return;
    }
    if (step === "plan" && !readyToSave()) return;
    setSaving(true);
    setError(null);
    const keptOrders = form.medication_orders.filter((row) => !row.medication.trim());
    try {
      const data = await api<EncounterRecord>(`/api/doctor-cases/${id}/encounter`, {
        method: "PUT",
        body: JSON.stringify(withoutIncompleteRows(form)),
      }, token);
      const merged = normalize({
        ...data.encounter,
        medication_orders: [...data.encounter.medication_orders, ...keptOrders],
      });
      setRecord(data);
      setForm(merged);
      const nextSteps = savedSteps.includes(step) ? savedSteps : [...savedSteps, step];
      const nextSnapshots = { ...snapshots, [step]: stepSignature(merged, step) };
      setSavedSteps(nextSteps);
      setSnapshots(nextSnapshots);
      writeSavedState(id, nextSteps, nextSnapshots);
      const name = tabs.find((item) => item.id === step)?.label ?? "Step";
      const following = tabs[tabs.findIndex((item) => item.id === step) + 1];
      if (following) setTab(following.id);
      toast.success(`${name} saved`, following ? `Next: ${following.label}.` : "This was the last step.");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  }

  async function finish(outcome: FinishOutcome) {
    if (!form || locked || !readyToSave()) {
      setConfirmFinish(false);
      return;
    }
    const missing = missingRequired();
    if (missing) {
      setTab(missing.tab);
      setError(missing.message);
      setConfirmFinish(false);
      return;
    }
    if (outcome === "send" && !finishNurseId) {
      setFinishNurseError("Choose the nurse who will handle this patient.");
      return;
    }
    if (outcome === "refer" && !referHospitalId) {
      setReferErrors({ hospital: "Choose the hospital the patient is referred to." });
      return;
    }
    setSaving(true);
    setError(null);
    setFinishNurseError(null);
    const nurseName = nurses.find((item) => item.id === finishNurseId)?.name;
    const patientName = visit?.patient_name ?? "The patient";
    try {
      await api<EncounterRecord>(`/api/doctor-cases/${id}/encounter/finish`, {
        method: "POST",
        body: JSON.stringify({
          ...withoutIncompleteRows(form),
          outcome,
          ...(outcome === "send" ? { assigned_nurse_id: finishNurseId } : {}),
          ...(outcome === "send" && form.procedure_orders.some(orderIncludesMonitoring) ? { monitoring_interval_minutes: finishInterval } : {}),
          ...(outcome === "refer" ? { referred_hospital_id: referHospitalId } : {}),
        }),
      }, token);
      if (id) localStorage.removeItem(savedStepsKey(id));
      if (outcome === "complete") toast.success("Encounter Complete", `${patientName}'s encounter is complete.`);
      else if (outcome === "refer") toast.success("Referred", `${patientName} was referred to ${referHospitalName || "the hospital"}.`);
      else toast.success("Sent to nurse", `${patientName} was sent to ${nurseName ?? "the nurse"}.`);
      navigate("/patients/to-doctor");
    } catch (caught) {
      setFinishNurseError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  }

  const when = visit?.triage_completed_at ? formatDay(visit.triage_completed_at) : null;

  return (
    <Page
      title="Clinical Encounter"
      description={locked ? "This encounter is finished." : "Record the assessment, then finish the encounter."}
      crumbs={[{ label: "Care" }, { label: "Doctor Dashboard", to: "/patients/to-doctor" }, { label: "Clinical Encounter" }]}
      action={form ? (
        <>
          {visit?.patient_mrn ? <Link className={secondary} to={`/patients/${visit.patient_mrn}`}>View Full Profile</Link> : null}
          {locked ? null : (
            <button type="button" className={primary} disabled={saving} onClick={requestFinish}>Finish encounter</button>
          )}
        </>
      ) : null}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      {!form || !visit || !record ? <p className="text-sm text-muted">{error ? "" : "Loading encounter…"}</p> : (
        <div className="space-y-4">
          <section className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
            <div className="flex flex-wrap items-center gap-4">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-panel text-lg font-bold text-blue">{initials(visit.patient_name)}</span>
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-bold text-ink">{visit.patient_name}</h2>
                <p className="mt-0.5 text-sm text-muted">
                  <span className="font-mono">{visit.patient_mrn}</span>
                  {visit.patient_age_at_visit != null ? ` · ${visit.patient_age_at_visit} years` : ""}
                  {visit.patient_gender ? ` · ${visit.patient_gender === "male" ? "Male" : "Female"}` : ""}
                  {visit.patient_nationality ? ` · ${visit.patient_nationality}` : ""}
                </p>
              </div>
              {when ? (
                <div className="text-sm">
                  <p className="font-semibold text-ink">{when.day}</p>
                  <p className="text-muted">{when.time}</p>
                </div>
              ) : null}
              <div className="text-sm">
                <p className="font-semibold text-ink">{visit.clinic_name}</p>
                <p className="text-muted">{visit.hotel_room_no ? `Room ${visit.hotel_room_no}` : "No room"}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${locked ? "bg-success-soft text-success" : "bg-panel text-blue"}`}>
                {locked ? "Finished" : "Active Visit"}
              </span>
            </div>
          </section>

          <div className="flex gap-1 overflow-x-auto rounded-2xl border border-line bg-surface p-2 shadow-card" role="tablist">
            {tabs.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                onClick={() => setTab(item.id)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ${tab === item.id ? "bg-panel text-blue" : "text-muted-strong hover:bg-surface-2"}`}
              >
                <span className="text-xs">{index + 1}.</span>
                {item.label}
                {item.id === "investigations" ? (
                  <span className={`inline-flex min-w-6 justify-center rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums ${tab === item.id ? "bg-surface text-blue" : "bg-surface-2 text-ink"}`}>{form.investigations.length}</span>
                ) : null}
                {!locked && stepChanged(item.id) ? <ChangedMark /> : !locked && savedSteps.includes(item.id) ? <SavedMark /> : null}
              </button>
            ))}
          </div>

          {tab === "history" ? (
            <div className="space-y-4">
              <Panel title="This visit">
                <div className="grid gap-4">
                  <label className={label}>Chief complaint<span className="text-danger"> *</span>
                    <textarea className={`${field} min-h-24`} disabled={locked} value={form.chief_complaint} onChange={(event) => update({ chief_complaint: event.target.value })} />
                  </label>
                  <label className={label}>History of present illness <span className="font-medium text-muted">Optional</span>
                    <textarea className={`${field} min-h-32`} disabled={locked} value={form.history_of_present_illness} onChange={(event) => update({ history_of_present_illness: event.target.value })} />
                  </label>
                </div>
              </Panel>
              <Panel title="Past medical and surgical history" optional>
                <textarea className={`${field} min-h-32`} disabled={locked} value={form.past_history} onChange={(event) => update({ past_history: event.target.value })} />
              </Panel>
              <Panel title="History of allergy to medications" optional>
                {form.allergies.length === 0 ? <p className="text-sm text-muted">No allergies recorded.</p> : (
                  <ul className="grid gap-2">
                    {form.allergies.map((item, index) => (
                      <li key={`${item.name}-${index}`} className="flex items-center justify-between gap-2 rounded-lg border border-line-soft bg-canvas px-3 py-2 text-sm">
                        <span className="min-w-0 font-semibold text-danger">{item.name}</span>
                        {locked ? null : <RemoveButton onClick={() => update({ allergies: form.allergies.filter((_, itemIndex) => itemIndex !== index) })} />}
                      </li>
                    ))}
                  </ul>
                )}
                {locked ? null : (
                  <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                    <label className={label}>Allergy
                      <input className={field} value={allergyName} placeholder="Penicillin" onChange={(event) => setAllergyName(event.target.value)} />
                    </label>
                    <button type="button" className={secondary} onClick={() => {
                      const name = allergyName.trim();
                      if (!name) return;
                      update({ allergies: [...form.allergies, { name }] });
                      setAllergyName("");
                    }}>Add</button>
                  </div>
                )}
              </Panel>
              <Panel title="Regular Medication List" optional>
                {form.medications.length === 0 ? <p className="text-sm text-muted">No medications recorded.</p> : (
                  <ul className="grid gap-2">
                    {form.medications.map((item, index) => (
                      <li key={`${item.name}-${index}`} className="flex items-center justify-between gap-2 rounded-lg border border-line-soft bg-canvas px-3 py-2 text-sm">
                        <span className="min-w-0 font-medium">{item.name}</span>
                        {locked ? null : <RemoveButton onClick={() => update({ medications: form.medications.filter((_, itemIndex) => itemIndex !== index) })} />}
                      </li>
                    ))}
                  </ul>
                )}
                {locked ? null : (
                  <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
                    <label className={label}>Medication
                      <input className={field} value={medicationName} placeholder="Name and dose" onChange={(event) => setMedicationName(event.target.value)} />
                    </label>
                    <button type="button" className={secondary} onClick={() => {
                      const name = medicationName.trim();
                      if (!name) return;
                      update({ medications: [...form.medications, { name }] });
                      setMedicationName("");
                    }}>Add</button>
                  </div>
                )}
              </Panel>
            </div>
          ) : null}

          {tab === "vitals" ? (
            <Panel title="Vital Signs" required>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <VitalField label="Temperature" unit="°C" value={form.temperature_c} alert={abnormal("temp", form.temperature_c)} disabled={locked} onChange={(temperature_c) => update({ temperature_c })} />
                <VitalField label="Pulse" unit="/min" whole value={form.pulse} alert={abnormal("pulse", form.pulse)} disabled={locked} onChange={(pulse) => update({ pulse })} />
                <VitalField label="Respiratory rate" unit="/min" whole value={form.respiratory_rate} alert={abnormal("rr", form.respiratory_rate)} disabled={locked} onChange={(respiratory_rate) => update({ respiratory_rate })} />
                <label className="text-sm font-medium text-muted-strong">Blood pressure<span className="text-danger"> *</span>
                  <span className="mt-1 flex items-center gap-2">
                    <input
                      className={field}
                      value={form.blood_pressure}
                      disabled={locked}
                      inputMode="numeric"
                      placeholder="120/80"
                      onChange={(event) => {
                        const input = event.currentTarget;
                        const raw = input.value;
                        const next = formatBloodPressure(raw, form.blood_pressure);
                        const atEnd = (input.selectionStart ?? raw.length) >= raw.length;
                        update({ blood_pressure: next });
                        if (next !== raw && atEnd) requestAnimationFrame(() => input.setSelectionRange(next.length, next.length));
                      }}
                    />
                    <span className="shrink-0 text-xs text-muted">mmHg</span>
                  </span>
                </label>
                <VitalField label="SpO2" unit="%" whole value={form.spo2} alert={abnormal("spo2", form.spo2)} disabled={locked} onChange={(spo2) => update({ spo2 })} />
              </div>
            </Panel>
          ) : null}

          {tab === "examination" ? (
            <div className="space-y-4">
              <Panel title="Examination Findings" required>
                <textarea className={`${field} min-h-40`} disabled={locked} placeholder="Enter the examination findings" value={form.examination.findings} onChange={(event) => update({ examination: { ...form.examination, findings: event.target.value } })} />
              </Panel>
            </div>
          ) : null}

          {tab === "investigations" ? (
            <Panel
              title="Investigations"
              optional
              action={locked ? null : (
                <div className="flex min-w-[16rem] flex-1 items-end gap-2 sm:max-w-xl">
                  <label className="min-w-0 flex-1 text-sm font-medium text-muted-strong">Service
                    <SearchSelect
                      value={serviceId}
                      placeholder="Search investigation services"
                      options={services.map((service) => ({
                        value: service.id,
                        label: service.name,
                        hint: `${service.code} · ${service.unit} · ${servicePriceLabel(service, visit.patient_nationality)}`,
                        group: service.category,
                      }))}
                      onChange={setServiceId}
                    />
                  </label>
                  <button type="button" className={primary} onClick={() => {
                    const service = services.find((item) => item.id === serviceId);
                    if (!service || form.investigations.some((item) => item.service_id === service.id)) return;
                    update({
                      investigations: [...form.investigations, {
                        id: crypto.randomUUID(),
                        service_id: service.id,
                        name: service.name,
                        code: service.code,
                        unit: service.unit,
                        price: servicePriceAmount(service, visit.patient_nationality),
                        priority: "normal",
                      }],
                    });
                    setServiceId("");
                  }}>Add service</button>
                </div>
              )}
            >
              <p className="mb-3 text-sm text-muted">{locked ? "Ordered investigations and their results for this visit." : "Investigation services for this clinic."}</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-muted">
                    <tr>
                      <th className="px-2 py-2">#</th>
                      <th className="px-2 py-2">Code</th>
                      <th className="px-2 py-2">Service</th>
                      <th className="px-2 py-2">Priority</th>
                      {locked ? <th className="px-2 py-2">Status</th> : null}
                      <th className="px-2 py-2">Unit</th>
                      <th className="px-2 py-2">Price</th>
                      <th className="px-2 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.investigations.length === 0 ? (
                      <tr><td className="px-2 py-6 text-muted" colSpan={locked ? 8 : 7}>No services added yet.</td></tr>
                    ) : form.investigations.map((item, index) => (
                      <tr key={item.id} className="border-t border-line-soft">
                        <td className="px-2 py-2 text-muted">{index + 1}</td>
                        <td className="px-2 py-2 font-mono text-xs">{item.code || "—"}</td>
                        <td className="px-2 py-2 font-medium">{item.name}</td>
                        <td className="px-2 py-2">
                          <select
                            className={`rounded-lg border px-2 py-1.5 text-sm font-semibold disabled:opacity-80 ${priorityClass(item.priority)}`}
                            value={item.priority}
                            disabled={locked}
                            onChange={(event) => update({
                              investigations: form.investigations.map((row) => row.id === item.id ? { ...row, priority: event.target.value as typeof item.priority } : row),
                            })}
                          >
                            {investigationPriorities.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                          </select>
                        </td>
                        {locked ? (
                          <td className="px-2 py-2">
                            <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${investigationStatusClass(item.status)}`}>
                              {investigationStatusLabel(item.status)}
                            </span>
                          </td>
                        ) : null}
                        <td className="px-2 py-2 text-muted">{item.unit || "—"}</td>
                        <td className="px-2 py-2">{listedServicePrice(services, item.service_id, item.price, visit.patient_nationality)}</td>
                        <td className="px-2 py-2">
                          {locked ? (
                            item.result_file_url ? (
                              <a className={`${secondary} inline-flex h-8 items-center px-3 text-xs`} href={item.result_file_url} target="_blank" rel="noreferrer">
                                Open report
                              </a>
                            ) : <span className="text-xs text-muted">—</span>
                          ) : (
                            <RemoveButton onClick={() => update({ investigations: form.investigations.filter((row) => row.id !== item.id) })} />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          ) : null}

          {tab === "diagnosis" ? (
            <div className="space-y-4">
              <Panel title="Patient Priority" required>
                <p className="mb-4 text-sm text-muted">Select how critical this case is for nursing and follow-up.</p>
                <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Patient priority">
                  {([
                    {
                      value: "stable" as const,
                      label: "Stable",
                      hint: "Condition is controlled; routine nursing care",
                      idle: "border-success/30 text-success hover:border-success hover:bg-success-soft/40",
                      active: "border-success bg-success text-white shadow-[0_8px_20px_-12px_rgba(31,107,64,0.8)]",
                      iconIdle: "bg-success-soft text-success",
                      icon: <PriorityStableIcon />,
                    },
                    {
                      value: "urgent" as const,
                      label: "Urgent",
                      hint: "Needs prompt attention; monitor closely",
                      idle: "border-warning/40 text-warning hover:border-warning hover:bg-warning-soft/50",
                      active: "border-warning bg-warning text-white shadow-[0_8px_20px_-12px_rgba(146,95,20,0.85)]",
                      iconIdle: "bg-warning-soft text-warning",
                      icon: <PriorityUrgentIcon />,
                    },
                    {
                      value: "emergency" as const,
                      label: "Emergency",
                      hint: "Immediate action required",
                      idle: "border-danger/30 text-danger hover:border-danger hover:bg-danger-soft/50",
                      active: "border-danger bg-danger text-white shadow-[0_8px_20px_-12px_rgba(167,55,55,0.85)]",
                      iconIdle: "bg-danger-soft text-danger",
                      icon: <PriorityEmergencyIcon />,
                    },
                  ]).map((option) => {
                    const active = form.case_priority === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={locked}
                        className={`group flex min-h-[7.5rem] flex-col items-start gap-3 rounded-2xl border-2 px-4 py-4 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${active ? option.active : `bg-surface ${option.idle}`}`}
                        onClick={() => update({ case_priority: option.value })}
                      >
                        <span className={`grid h-10 w-10 place-items-center rounded-xl ${active ? "bg-white/20 text-white" : option.iconIdle}`}>
                          {option.icon}
                        </span>
                        <span>
                          <span className="block text-base font-bold">{option.label}</span>
                          <span className={`mt-1 block text-xs leading-5 ${active ? "text-white/90" : "text-muted-strong"}`}>{option.hint}</span>
                        </span>
                        <span className={`mt-auto inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide ${active ? "text-white" : "text-muted"}`}>
                          <span className={`h-2 w-2 rounded-full ${active ? "bg-white" : "bg-current opacity-40"}`} />
                          {active ? "Selected" : "Select"}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Panel>
              <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
                <Panel title="Diagnoses" required>
                  <p className="mb-3 text-sm text-muted">Add the patient's diagnoses. You can search the ICD-11 catalog or enter a Free Diagnose.</p>
                  <DiagnosisPicker
                    token={token}
                    locked={locked}
                    items={form.provisional_diagnoses}
                    legacy={form.provisional_diagnosis}
                    onChange={(items) => update({ provisional_diagnoses: items, provisional_diagnosis: items.length > 0 ? "" : form.provisional_diagnosis })}
                  />
                </Panel>
                <InsuranceDiagnosis visit={visit} items={form.provisional_diagnoses} priority={form.case_priority} />
              </div>
            </div>
          ) : null}

          {tab === "plan" ? (
            <section className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-2xl font-bold text-ink">Management Plan</h3>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${locked ? "bg-panel text-blue" : "bg-surface-2 text-muted-strong"}`}>{locked ? "Finished" : "Draft"}</span>
              </div>
              <p className="mt-1 text-sm text-muted">Document medications, procedures and interventions, and advice for this encounter.</p>
              <div className="mt-4 flex gap-2 overflow-x-auto border-b border-line-soft">
                <PlanTabButton selected={planTab === "medications"} count={form.medication_orders.length} onClick={() => setPlanTab("medications")}>Medication Orders</PlanTabButton>
                <PlanTabButton selected={planTab === "procedures"} count={standaloneProcedures(form.procedure_orders).length} onClick={() => setPlanTab("procedures")}>Procedures & Interventions</PlanTabButton>
                <PlanTabButton selected={planTab === "advice"} count={form.patient_advices.some((row) => row.text.trim()) ? 1 : 0} onClick={() => setPlanTab("advice")}>Patient Advices</PlanTabButton>
              </div>

              {planTab === "medications" ? (
                <div className="mt-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h4 className="text-base font-bold text-ink">Medication Orders <span className="text-xs font-medium text-muted">Optional</span></h4>
                      <p className="text-sm text-muted">Each order records the drug, dose, frequency, and duration. The route adds the administration charge.</p>
                    </div>
                    {locked ? null : (
                      <button type="button" className={primary} onClick={() => setOrderDialog(emptyOrder())}>+ Add Medication Order</button>
                    )}
                  </div>
                  {form.medication_orders.length === 0 ? (
                    <div className="mt-4 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center">
                      <p className="text-sm font-medium text-ink">No medication orders yet</p>
                      <p className="mt-1 text-sm text-muted">{locked ? "Nothing was prescribed in this encounter." : "Add an order to prescribe a medication for this visit."}</p>
                      {locked ? null : (
                        <button type="button" className={`${secondary} mt-4`} onClick={() => setOrderDialog(emptyOrder())}>Add the first order</button>
                      )}
                    </div>
                  ) : (
                    <ol className="mt-4 space-y-2">
                      {form.medication_orders.map((row, index) => (
                        <MedicationOrderRow
                          key={row.id}
                          row={row}
                          index={index}
                          locked={locked}
                          nationality={visit.patient_nationality}
                          charges={chargesForMedicationOrder(row, form.medication_orders, form.procedure_orders, catalog, visit.patient_nationality)}
                          planNotes={servicesForOrder(catalog, row).filter((service) => service.charge_once_per_plan && firstOrderForPlanService(form.medication_orders, catalog, service.id) !== row.id).map((service) => service.name)}
                          invalid={showOrderErrors && hasOrderProblems(row, catalog)}
                          diluent={catalog.find((item) => item.id === row.diluent_medication_id)?.name ?? ""}
                          onEdit={() => setOrderDialog(row)}
                          onRemove={() => {
                            const medication_orders = form.medication_orders.filter((item) => item.id !== row.id);
                            update({ medication_orders, procedure_orders: reconcileProcedures(medication_orders, form.procedure_orders, catalog, visit.patient_nationality) });
                          }}
                        />
                      ))}
                    </ol>
                  )}
                  {form.medication_orders.length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-surface-2 px-4 py-3">
                      <p className="text-sm text-muted-strong">Administration charges for {form.medication_orders.length} {form.medication_orders.length === 1 ? "order" : "orders"}</p>
                      <p className="text-base font-bold tabular-nums text-ink">
                        {chargesTotal(administrationCharges(form.medication_orders, form.procedure_orders, catalog, visit.patient_nationality), visit.patient_nationality)}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {planTab === "procedures" ? (
                <div className="mt-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h4 className="text-base font-bold text-ink">Procedures & Interventions <span className="text-xs font-medium text-muted">Optional</span></h4>
                      <p className="text-sm text-muted">Add a procedure for this visit. Procedures that belong to a medication order are listed on that order.</p>
                    </div>
                    {locked ? null : (
                      <button type="button" className={primary} onClick={() => setProcedureDialog(emptyProcedure())}>+ Add Procedure</button>
                    )}
                  </div>
                  {standaloneProcedures(form.procedure_orders).length === 0 ? (
                    <div className="mt-4 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center">
                      <p className="text-sm font-medium text-ink">No procedures yet</p>
                      <p className="mt-1 text-sm text-muted">{locked ? "Nothing was added on its own for this encounter." : "Add a procedure that is not part of a medication order."}</p>
                      {locked ? null : (
                        <button type="button" className={`${secondary} mt-4`} onClick={() => setProcedureDialog(emptyProcedure())}>Add the first procedure</button>
                      )}
                    </div>
                  ) : (
                    <ol className="mt-4 space-y-2">
                      {standaloneProcedures(form.procedure_orders).map((item, index) => (
                        <ProcedureOrderRow
                          key={item.id}
                          item={item}
                          index={index}
                          locked={locked}
                          nationality={visit.patient_nationality}
                          services={procedureServices}
                          source={form.medication_orders.find((order) => order.id === item.linked_medication_order_id)?.medication ?? ""}
                          onEdit={() => setProcedureDialog(item)}
                          onRemove={() => update({ procedure_orders: reconcileProcedures(form.medication_orders, form.procedure_orders.filter((row) => row.id !== item.id), catalog, visit.patient_nationality) })}
                        />
                      ))}
                    </ol>
                  )}
                  {standaloneProcedures(form.procedure_orders).length > 0 ? (
                    <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2 rounded-xl bg-surface-2 px-4 py-3">
                      <p className="text-sm text-muted-strong">{standaloneProcedures(form.procedure_orders).length} {standaloneProcedures(form.procedure_orders).length === 1 ? "procedure" : "procedures"}</p>
                      <p className="text-base font-bold tabular-nums text-ink">{chargesTotal(standaloneProcedures(form.procedure_orders).map((item) => procedureForBilling(item, procedureServices)), visit.patient_nationality)}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {planTab === "advice" ? (
                <div className="mt-4">
                  <h4 className="text-base font-bold text-ink">Patient Advices <span className="text-xs font-medium text-muted">Optional</span></h4>
                  <textarea
                    className={`${field} mt-3 min-h-40`}
                    disabled={locked}
                    value={form.patient_advices.map((item) => item.text).join("\n")}
                    placeholder="Write the advice for this patient"
                    onChange={(event) => {
                      const text = event.target.value;
                      update({
                        patient_advices: text.trim()
                          ? [{ id: form.patient_advices[0]?.id ?? crypto.randomUUID(), text }]
                          : [],
                      });
                    }}
                  />
                </div>
              ) : null}
            </section>
          ) : null}

          {locked ? null : (
            <StepSaveBar
              label={tabs.find((item) => item.id === tab)?.label ?? "step"}
              saving={saving}
              onSave={() => void saveStep()}
            />
          )}
        </div>
      )}
      {confirmFinish && form ? (
        <FinishEncounterDialog
          patientName={visit?.patient_name ?? "this patient"}
          handoff={form.investigations.length > 0 || form.procedure_orders.some(orderIncludesMonitoring)}
          choice={finishChoice}
          nurses={nurses}
          nursesLoading={nursesLoading}
          nurseId={finishNurseId}
          monitoring={form.procedure_orders.some(orderIncludesMonitoring)}
          interval={finishInterval}
          onIntervalChange={setFinishInterval}
          error={finishNurseError}
          pending={saving}
          onChoose={(outcome) => {
            setFinishChoice(outcome);
            setFinishNurseError(null);
          }}
          onNurseError={setFinishNurseError}
          onNurseChange={(value) => {
            setFinishNurseId(value);
            setFinishNurseError(null);
          }}
          token={token}
          canCreateHospital={canAct(actor, "hospital", "create")}
          referHospitalId={referHospitalId}
          referHospitalName={referHospitalName}
          referErrors={referErrors}
          onReferHospitalChange={(value, name) => {
            setReferHospitalId(value);
            setReferHospitalName(name);
            setReferErrors((current) => ({ ...current, hospital: undefined }));
          }}
          onReferErrors={setReferErrors}
          onCancel={() => {
            if (saving) return;
            setConfirmFinish(false);
            setFinishChoice(null);
            setFinishNurseId("");
            setFinishNurseError(null);
          }}
          onConfirm={() => {
            if (finishChoice) void finish(finishChoice);
          }}
        />
      ) : null}
      {orderDialog && form && visit ? (
        <MedicationOrderDialog
          order={orderDialog}
          existing={form.medication_orders.some((row) => row.id === orderDialog.id)}
          locked={locked}
          catalog={catalog}
          nationality={visit.patient_nationality}
          planOrders={form.medication_orders}
          onClose={() => setOrderDialog(null)}
          onSave={(order) => {
            const exists = form.medication_orders.some((row) => row.id === order.id);
            const medication_orders = exists
              ? form.medication_orders.map((row) => row.id === order.id ? order : row)
              : [...form.medication_orders, order];
            update({ medication_orders, procedure_orders: reconcileProcedures(medication_orders, form.procedure_orders, catalog, visit.patient_nationality) });
            setOrderDialog(null);
            toast.success(exists ? "Order updated" : "Order added", `${order.medication} · ${prescriptionSummary(order)}`);
          }}
        />
      ) : null}
      {procedureDialog && form && visit ? (
        <ProcedureOrderDialog
          order={procedureDialog}
          existing={form.procedure_orders.some((row) => row.id === procedureDialog.id)}
          locked={locked}
          services={procedureServices}
          takenIds={form.procedure_orders.filter((row) => !row.linked_medication_order_id && row.id !== procedureDialog.id).map((row) => row.procedure_id).filter((id): id is string => Boolean(id))}
          source={form.medication_orders.find((order) => order.id === procedureDialog.linked_medication_order_id)?.medication ?? ""}
          nationality={visit.patient_nationality}
          token={token}
          onClose={() => setProcedureDialog(null)}
          onSave={(order) => {
            const exists = form.procedure_orders.some((row) => row.id === order.id);
            update({ procedure_orders: exists ? form.procedure_orders.map((row) => row.id === order.id ? order : row) : [...form.procedure_orders, order] });
            setProcedureDialog(null);
            toast.success(exists ? "Procedure updated" : "Procedure added", order.name);
          }}
        />
      ) : null}
    </Page>
  );
}

function normalize(encounter: ClinicalEncounter): ClinicalEncounter {
  return {
    ...encounter,
    past_history: encounter.past_history ?? "",
    medication_allergy_history: encounter.medication_allergy_history ?? "",
    examination: {
      ...encounter.examination,
      findings: encounter.examination?.findings ?? "",
    },
    investigations: (encounter.investigations ?? []).map((item) => ({
      id: item.id,
      service_id: item.service_id ?? null,
      name: item.name,
      code: item.code ?? "",
      unit: item.unit ?? "",
      price: item.price ?? null,
      priority: item.priority ?? "normal",
      category: item.category,
      status: item.status,
      requires_collection: item.requires_collection,
      ordered_at: item.ordered_at,
      ordered_by_name: item.ordered_by_name,
      collected_at: item.collected_at,
      collected_by_name: item.collected_by_name,
      sent_at: item.sent_at,
      sent_by_name: item.sent_by_name,
      result_uploaded_at: item.result_uploaded_at,
      result_uploaded_by_name: item.result_uploaded_by_name,
      completed_at: item.completed_at,
      result_file_url: item.result_file_url,
      result_original_name: item.result_original_name,
    })),
    provisional_diagnoses: (encounter.provisional_diagnoses ?? []).map((item) => normalizeDiagnosis(item)),
    case_priority: encounter.case_priority === "stable" || encounter.case_priority === "urgent" || encounter.case_priority === "emergency"
      ? encounter.case_priority
      : "",
    medication_orders: (encounter.medication_orders ?? []).map((item) => {
      const parsedDuration = item.duration_value == null ? parseDuration(item.duration ?? "") : null;
      const duration_unit: MedicationOrder["duration_unit"] = parsedDuration?.unit ?? item.duration_unit;
      const duration_value = parsedDuration?.value ?? item.duration_value;
      const parsedDose = item.dose_value == null ? parseDose(item.dose ?? "") : null;
      const dose_unit: MedicationOrder["dose_unit"] = parsedDose?.unit ?? item.dose_unit ?? "";
      const dose_value = parsedDose?.value ?? item.dose_value;
      const parsedFlow = item.flow_rate_value == null ? parseFlowRate(item.flow_rate ?? "") : null;
      const flow_rate_unit: MedicationOrder["flow_rate_unit"] = parsedFlow?.unit ?? item.flow_rate_unit ?? "";
      const flow_rate_value = parsedFlow?.value ?? item.flow_rate_value ?? null;
      return {
        ...item,
        medication_id: item.medication_id ?? null,
        flow_rate_value,
        flow_rate_unit,
        flow_rate: flow_rate_value != null && flow_rate_unit ? flowRateText(flow_rate_value, flow_rate_unit) : item.flow_rate ?? "",
        diluent_medication_id: item.diluent_medication_id ?? null,
        diluent_volume_value: item.diluent_volume_value ?? null,
        infusion_duration_value: item.infusion_duration_value ?? null,
        infusion_duration_unit: item.infusion_duration_unit === "minutes" ? "minutes" : "hours",
        infusion_input: item.infusion_input === "rate" ? "rate" : "duration",
        monitoring_duration_value: item.monitoring_duration_value ?? null,
        monitoring_duration_unit: item.monitoring_duration_unit || "",
        duration_value,
        duration_unit,
        duration: duration_value != null && duration_unit ? durationText(duration_value, duration_unit) : item.duration ?? "",
        dose_value,
        dose_unit,
        dose: dose_value != null && dose_unit ? doseText(dose_value, dose_unit) : item.dose ?? "",
      };
    }),
    procedure_orders: (encounter.procedure_orders ?? []).map((item) => ({
      ...item,
      procedure_id: item.procedure_id ?? null,
      code: item.code ?? "",
      unit: item.unit ?? "",
      price: item.price ?? null,
      quantity: item.quantity ?? 1,
      notes: item.notes ?? "",
      linked_medication_order_id: item.linked_medication_order_id ?? null,
      billing_scope: item.billing_scope === "plan" ? "plan" : "order",
      details: item.details ?? {},
    })),
    patient_advices: encounter.patient_advices ?? [],
  };
}

export function emptyOrder(): MedicationOrder {
  return {
    id: crypto.randomUUID(),
    medication_id: null,
    route: "",
    medication: "",
    strength: "",
    dosage_form: "",
    dose: "",
    dose_value: null,
    dose_unit: "",
    frequency: "",
    duration: "",
    duration_value: null,
    duration_unit: "days",
    flow_rate: "",
    flow_rate_value: null,
    flow_rate_unit: "",
    diluent_medication_id: null,
    diluent_volume_value: null,
    infusion_duration_value: null,
    infusion_duration_unit: "hours",
    infusion_input: "duration",
    monitoring_duration_value: null,
    monitoring_duration_unit: "hours",
    instructions: "",
  };
}

export function emptyProcedure(): ProcedureOrder {
  return {
    id: crypto.randomUUID(),
    procedure_id: null,
    name: "",
    code: "",
    unit: "",
    price: null,
    quantity: 1,
    notes: "",
    linked_medication_order_id: null,
    billing_scope: "order",
    details: {},
  };
}

function medicationOptions(catalog: CatalogMedication[], row: MedicationOrder) {
  const options = catalog.map((item) => ({
    value: item.id,
    label: item.name,
    hint: [item.strength, item.dosage_form, (item.routes?.map((entry) => entry.route) ?? [item.route]).join(", ")].filter((part) => part.trim()).join(" · "),
    group: item.dosage_form,
  }));
  if (row.medication && !options.some((item) => item.value === row.medication_id)) {
    options.unshift({ value: row.medication_id ?? row.id, label: row.medication, hint: "Saved on this order", group: "" });
  }
  return options;
}

function routeOptions(catalog: CatalogMedication[], row: MedicationOrder) {
  const item = catalog.find((entry) => entry.id === row.medication_id);
  const assigned = item?.routes?.map((entry) => entry.route) ?? (item?.route ? [item.route] : []);
  if (row.route && !assigned.includes(row.route)) return [row.route, ...assigned];
  return assigned;
}

function servicePriceAmount(service: { unit_price_egp?: number | null; unit_price_eur?: number | null }, nationality: string | null | undefined) {
  return nationality === "Egyptian" ? service.unit_price_egp ?? null : service.unit_price_eur ?? null;
}

function servicePriceLabel(service: { unit_price_egp?: number | null; unit_price_eur?: number | null }, nationality: string | null | undefined) {
  const amount = servicePriceAmount(service, nationality);
  if (amount == null) return "—";
  return `${nationality === "Egyptian" ? "EGP" : "EUR"} ${formatPrice(amount)}`;
}

function listedServicePrice(catalog: MedicalService[], serviceId: string | null, stored: number | null, nationality: string | null | undefined) {
  const service = catalog.find((item) => item.id === serviceId);
  if (service) return servicePriceLabel(service, nationality);
  return stored == null ? "—" : formatPrice(stored);
}

export function reconcileProcedures(orders: MedicationOrder[], procedures: ProcedureOrder[], catalog: CatalogMedication[], nationality: string | null | undefined) {
  const manual = procedures.filter((item) => !item.linked_medication_order_id && item.billing_scope !== "plan");
  const linked: ProcedureOrder[] = [];
  const planServices = new Map<string, NonNullable<CatalogMedication["routes"]>[number]["services"][number]>();
  for (const order of orders) {
    if (!order.medication_id || !order.route) continue;
    const item = catalog.find((entry) => entry.id === order.medication_id);
    const services = item?.routes?.find((entry) => entry.route === order.route)?.services ?? [];
    for (const service of services) {
      // 0 = no monitoring needed: no monitoring charge and no hand-off to nursing.
      if (order.monitoring_duration_value === 0 && isMonitoringService(service)) continue;
      if (service.charge_once_per_plan) {
        planServices.set(service.id, service);
        continue;
      }
      const quantity = quantityForLinkedService(order, service);
      const previous = procedures.find((entry) => entry.linked_medication_order_id === order.id && entry.procedure_id === service.id);
      linked.push({
        id: previous?.id ?? crypto.randomUUID(),
        procedure_id: service.id,
        name: service.name,
        code: service.code,
        unit: service.unit,
        price: servicePriceAmount(service, nationality),
        quantity,
        notes: previous?.notes ?? "",
        linked_medication_order_id: order.id,
        billing_scope: "order",
        details: {},
      });
    }
  }
  const plan: ProcedureOrder[] = [];
  for (const service of planServices.values()) {
    if (manual.some((item) => item.procedure_id === service.id)) continue;
    const previous = procedures.find((entry) => entry.billing_scope === "plan" && entry.procedure_id === service.id);
    plan.push({
      id: previous?.id ?? crypto.randomUUID(),
      procedure_id: service.id,
      name: service.name,
      code: service.code,
      unit: service.unit,
      price: servicePriceAmount(service, nationality),
      quantity: 1,
      notes: previous?.notes ?? "",
      linked_medication_order_id: null,
      billing_scope: "plan",
      details: {},
    });
  }
  return [...manual, ...plan, ...linked];
}

function quantityForLinkedService(order: MedicationOrder, service: { code: string; name: string; unit: string }) {
  if (isMonitoringService(service)) {
    const hours = monitoringHours(order.monitoring_duration_value, order.monitoring_duration_unit);
    return hours == null ? 1 : hours;
  }
  if (isHourlyService(service)) return administrationQuantity(order);
  if (isPerProcedure(service)) return 1;
  return administrationQuantity(order);
}

function isMonitoringService(service: { code: string; name: string }) {
  return service.code === "YRN-MP-006" || /monitor/i.test(service.name);
}

function orderIncludesMonitoring(order: { code: string; name: string; details?: ProcedureDetails }) {
  return isMonitoringService(order) || procedureServiceCharges(order.details).some((service) => isMonitoringService(service));
}

function isPerProcedure(service: { unit: string }) {
  return /per procedure/i.test(service.unit);
}

function isHourlyService(service: { name: string; unit: string }) {
  return /per hour/i.test(`${service.name} ${service.unit}`);
}

function monitoringHours(value: number | null, unit: string) {
  if (value == null || value <= 0) return null;
  const hours = unit === "minutes" ? value / 60 : value;
  return Math.round(hours * 10000) / 10000;
}

function administrationQuantity(order: Pick<MedicationOrder, "route" | "duration_value" | "duration_unit" | "dose_value" | "dose_unit" | "flow_rate_value" | "flow_rate_unit">) {
  if (order.route === "IV Infusion / Drip") {
    const fromRate = infusionHours(order);
    if (fromRate != null) return Math.max(1, Math.ceil(fromRate));
  }
  const hourly = order.route === "IV Infusion / Drip" || order.route === "Inhalation / Nebulization";
  if (!hourly || (order.duration_unit !== "minutes" && order.duration_unit !== "hours") || order.duration_value == null || order.duration_value <= 0) return 1;
  const hours = order.duration_unit === "minutes" ? order.duration_value / 60 : order.duration_value;
  return Math.max(1, Math.ceil(hours));
}

/** Hours needed to give the dose at the stated rate. Drops assume a 20-drop/mL giving set. */
function infusionHours(order: Pick<MedicationOrder, "dose_value" | "dose_unit" | "flow_rate_value" | "flow_rate_unit">) {
  const { dose_value: doseValue, dose_unit: doseUnit, flow_rate_value: flowValue, flow_rate_unit: flowUnit } = order;
  if (doseValue == null || doseValue <= 0 || flowValue == null || flowValue <= 0) return null;
  const perHour = flowUnit === "mL/hr" || flowUnit === "mg/hr" ? flowValue
    : flowUnit === "mL/min" || flowUnit === "mcg/min" ? flowValue * 60
    : flowUnit === "drops/min" ? (flowValue / 20) * 60
    : null;
  if (perHour == null || perHour <= 0) return null;
  const amount = doseUnit === "mL" && (flowUnit === "mL/hr" || flowUnit === "mL/min" || flowUnit === "drops/min") ? doseValue
    : doseUnit === "mg" && flowUnit === "mg/hr" ? doseValue
    : doseUnit === "g" && flowUnit === "mg/hr" ? doseValue * 1000
    : doseUnit === "mcg" && flowUnit === "mcg/min" ? doseValue
    : doseUnit === "mg" && flowUnit === "mcg/min" ? doseValue * 1000
    : null;
  return amount == null ? null : amount / perHour;
}

function infusionVolume(order: Pick<MedicationOrder, "diluent_volume_value" | "dose_value" | "dose_unit">) {
  if (order.diluent_volume_value != null && order.diluent_volume_value > 0) return order.diluent_volume_value;
  if (order.dose_unit === "mL" && order.dose_value != null && order.dose_value > 0) return order.dose_value;
  return null;
}

function volumeRatePerHour(value: number | null, unit: string) {
  if (value == null || value <= 0) return null;
  if (unit === "mL/hr") return value;
  if (unit === "mL/min") return value * 60;
  if (unit === "drops/min") return (value / 20) * 60;
  return null;
}

function syncInfusion(order: MedicationOrder, input: MedicationOrder["infusion_input"] = order.infusion_input): Partial<MedicationOrder> {
  const volume = infusionVolume(order);
  if (volume == null) return { infusion_input: input };
  if (input === "duration") {
    if (order.infusion_duration_value == null || order.infusion_duration_value <= 0) return { infusion_input: "duration" };
    const mlPerHour = Math.round((volume / order.infusion_duration_value) * 100) / 100;
    return {
      infusion_input: "duration",
      flow_rate_value: mlPerHour,
      flow_rate_unit: "mL/hr",
      flow_rate: flowRateText(mlPerHour, "mL/hr"),
    };
  }
  const perHour = volumeRatePerHour(order.flow_rate_value, order.flow_rate_unit || "mL/hr");
  if (perHour == null) return { infusion_input: "rate", infusion_duration_value: null };
  return { infusion_input: "rate", infusion_duration_value: Math.round((volume / perHour) * 100) / 100 };
}

function flowRateHint(order: MedicationOrder) {
  const hours = infusionHours(order);
  if (hours == null) {
    if (order.flow_rate_value != null && order.dose_value != null) return "This rate does not match the dose type.";
    return "Set a rate that matches the dose, such as mL with mL/hr.";
  }
  const drops = order.flow_rate_unit === "drops/min" ? " Drops are counted on a 20-drop/mL giving set." : "";
  return `Giving ${order.dose} at this rate takes ${Math.round(hours * 100) / 100} hours.${drops}`;
}

function doseText(value: number | null, unit: MedicationOrder["dose_unit"]) {
  if (value == null || !unit) return "";
  const counted = unit === "Ampule" || unit === "Vial" || unit === "Nebule" || unit === "Syringe";
  return counted && value !== 1 ? `${value} ${unit}s` : `${value} ${unit}`;
}

function parseDose(text: string): { value: number | null; unit: MedicationOrder["dose_unit"] } {
  const match = text.trim().match(/^(\d+(?:\.\d+)?)\s*(mcg|mg|g|ml|mls|milliliters?|millilitres?|ampules?|ampoules?|vials?|nebules?|syringes?)$/i);
  if (!match) return { value: null, unit: "" };
  const value = Math.round(Number(match[1]) * 100) / 100;
  const word = match[2].toLowerCase();
  const unit: MedicationOrder["dose_unit"] = word === "mcg" ? "mcg"
    : word === "mg" ? "mg"
    : word === "g" ? "g"
    : word.startsWith("amp") ? "Ampule"
    : word.startsWith("vial") ? "Vial"
    : word.startsWith("neb") ? "Nebule"
    : word.startsWith("syr") ? "Syringe"
    : "mL";
  return { value, unit };
}

function defaultDose(strength: string, dosageForm: string): { value: number | null; unit: MedicationOrder["dose_unit"] } {
  const formUnit = dosageForm === "Ampule" ? "Ampule"
    : dosageForm === "Vial" ? "Vial"
    : dosageForm === "Nebule" ? "Nebule"
    : dosageForm === "Prefilled Syringe" ? "Syringe"
    : dosageForm === "Infusion Solution" ? "mL"
    : "";
  const text = strength.trim().toLowerCase().replace(/\s+/g, "");
  if (!text || text.includes("%")) return { value: formUnit === "mL" ? null : formUnit ? 1 : null, unit: formUnit || "mg" };
  const [firstText, secondText] = text.split("/");
  const first = firstText?.match(/^(\d+(?:\.\d+)?)(mcg|mg|g|ml)$/);
  const second = secondText?.match(/^(\d+(?:\.\d+)?)?(mcg|mg|g|ml)$/);
  if (!first) return { value: formUnit ? 1 : null, unit: formUnit || "mg" };
  const firstUnit = massUnit(first[2]);
  if (second && second[2] !== "ml" && first[2] !== "ml") return { value: 1, unit: formUnit || firstUnit };
  return { value: Number(first[1]), unit: firstUnit };
}

function massUnit(unit: string): MedicationOrder["dose_unit"] {
  if (unit === "mcg") return "mcg";
  if (unit === "g") return "g";
  if (unit === "ml") return "mL";
  return "mg";
}

function flowRateText(value: number | null, unit: MedicationOrder["flow_rate_unit"]) {
  if (value == null || !unit) return "";
  return `${value} ${unit}`;
}

function parseFlowRate(text: string): { value: number | null; unit: MedicationOrder["flow_rate_unit"] } {
  const match = text.trim().match(/^(\d+(?:\.\d+)?)\s*(ml\s*\/\s*h(?:ou)?r|ml\s*\/\s*min|drops?\s*\/\s*min|gtt\s*\/\s*min|mg\s*\/\s*h(?:ou)?r|mcg\s*\/\s*min)$/i);
  if (!match) return { value: null, unit: "" };
  const word = match[2].toLowerCase().replace(/\s+/g, "");
  const unit: MedicationOrder["flow_rate_unit"] = word.startsWith("ml/h") ? "mL/hr"
    : word === "ml/min" ? "mL/min"
    : word.startsWith("drop") || word.startsWith("gtt") ? "drops/min"
    : word.startsWith("mg/h") ? "mg/hr"
    : "mcg/min";
  return { value: Math.round(Number(match[1]) * 100) / 100, unit };
}

function durationText(value: number | null, unit: MedicationOrder["duration_unit"]) {
  if (value == null || !unit) return "";
  const singular = unit.slice(0, -1);
  return value === 1 ? `1 ${singular}` : `${value} ${unit}`;
}

function parseDuration(text: string): { value: number | null; unit: MedicationOrder["duration_unit"] } {
  const match = text.trim().match(/^(\d+)\s*(minutes?|mins?|hours?|hrs?|days?)$/i);
  if (!match) return { value: null, unit: "" };
  const value = Number(match[1]);
  const word = match[2].toLowerCase();
  const unit: MedicationOrder["duration_unit"] = word.startsWith("min") ? "minutes" : word.startsWith("h") ? "hours" : "days";
  return { value, unit };
}

function chargeSummary(charge: { price: number | null; quantity: number }, nationality: string | null | undefined) {
  const quantity = charge.quantity || 1;
  if (charge.price == null) return `— × ${formatQuantity(quantity)}`;
  const currency = nationality === "Egyptian" ? "EGP" : "EUR";
  const total = Math.round(charge.price * quantity * 100) / 100;
  return `${currency} ${formatPrice(charge.price)} × ${formatQuantity(quantity)} · ${currency} ${formatPrice(total)}`;
}

function ChargeItemList({
  items,
  nationality,
  compact = false,
}: {
  items: { id: string; name: string; price: number | null; quantity: number }[];
  nationality: string | null | undefined;
  compact?: boolean;
}) {
  return (
    <ul className="mt-2 space-y-1">
      {items.map((item) => (
        <li key={item.id} className={`flex justify-between text-muted-strong ${compact ? "items-baseline gap-3 text-xs" : "gap-2 text-sm"}`}>
          <span className={compact ? "min-w-0 truncate" : ""}>{item.name}</span>
          <span className="shrink-0 tabular-nums">{compact && item.price == null ? "—" : chargeSummary(item, nationality)}</span>
        </li>
      ))}
    </ul>
  );
}

function formatQuantity(quantity: number) {
  return String(Math.round(quantity * 10000) / 10000);
}

function associatedChargeLabel(service: ProcedureServiceValue, quantity: number, currency: string) {
  if (service.price == null) return "Price not set";
  if (quantity === 1) return `${currency} ${formatPrice(service.price)}`;
  const total = Math.round(service.price * quantity * 100) / 100;
  return `${currency} ${formatPrice(service.price)} × ${formatQuantity(quantity)} · ${currency} ${formatPrice(total)}`;
}
function FinishEncounterDialog({
  patientName,
  handoff,
  choice,
  nurses,
  nursesLoading,
  nurseId,
  monitoring,
  interval,
  onIntervalChange,
  error,
  pending,
  onChoose,
  onNurseChange,
  onNurseError,
  onCancel,
  onConfirm,
  token,
  canCreateHospital,
  referHospitalId,
  referHospitalName,
  referErrors,
  onReferHospitalChange,
  onReferErrors,
}: {
  patientName: string;
  handoff: boolean;
  choice: FinishOutcome | null;
  nurses: { id: string; name: string }[];
  nursesLoading: boolean;
  nurseId: string;
  /** A monitoring service is ordered: ask how often readings are due. */
  monitoring: boolean;
  interval: number;
  onIntervalChange: (minutes: number) => void;
  error: string | null;
  pending?: boolean;
  onChoose: (outcome: FinishOutcome) => void;
  onNurseChange: (value: string) => void;
  onNurseError: (message: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  token: string;
  canCreateHospital: boolean;
  referHospitalId: string;
  referHospitalName: string;
  referErrors: { hospital?: string };
  onReferHospitalChange: (id: string, name: string) => void;
  onReferErrors: (errors: { hospital?: string }) => void;
}) {
  const [reviewing, setReviewing] = useState(false);
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel, pending]);

  const nurseInvalid = Boolean(error) && !nurseId;
  const outcomes: { id: FinishOutcome; title: string; detail: string; disabled: boolean }[] = [
    {
      id: "complete",
      title: "Complete Encounter",
      detail: handoff ? "An investigation or monitoring service is ordered." : "No investigations or monitoring. Status becomes Encounter Complete.",
      disabled: handoff,
    },
    {
      id: "refer",
      title: "Refer",
      detail: handoff ? "An investigation or monitoring service is ordered." : "Send the patient to a hospital. Status becomes Referred.",
      disabled: handoff,
    },
    {
      id: "send",
      title: "Send to Nurse",
      detail: handoff ? "Hand investigations or monitoring to a nurse." : "Order an investigation or a monitoring service first.",
      disabled: !handoff,
    },
  ];
  const nurseName = nurses.find((nurse) => nurse.id === nurseId)?.name ?? "the nurse";
  const confirmLabel = choice === "refer" ? "Refer" : choice === "send" ? "Send to Nurse" : "Complete Encounter";
  const confirmPendingLabel = choice === "refer" ? "Referring…" : choice === "send" ? "Sending…" : "Completing…";
  const confirmDetail = choice === "refer"
    ? `${patientName} will be referred to ${referHospitalName || "the chosen hospital"}. The note can no longer be edited.`
    : choice === "send"
      ? `${patientName} will be sent to ${nurseName}. The note can no longer be edited.`
      : `${patientName}'s visit will be marked Encounter Complete. The note can no longer be edited.`;

  return (
    <div
      className="triage-dialog-backdrop fixed inset-0 z-50 grid place-items-center bg-shell/50 px-4 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={() => {
        if (!pending) onCancel();
      }}
    >
      <div
        className="triage-dialog-panel max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl bg-surface p-6 shadow-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="finish-encounter-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="finish-encounter-title" className="text-xl font-bold text-ink">{reviewing ? "Finish this encounter?" : "Choose the outcome"}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-strong">
          {reviewing ? confirmDetail : "Choose how this visit continues. The note can no longer be edited."}
        </p>
        {reviewing ? (
          <>
            {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={`${secondary} w-full sm:w-auto`} onClick={() => setReviewing(false)} disabled={pending}>Back</button>
              <button type="button" className={`${primary} w-full sm:w-auto`} onClick={onConfirm} disabled={pending}>
                {pending ? confirmPendingLabel : confirmLabel}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="mt-4 space-y-2">
              {outcomes.map((item) => {
                const selected = choice === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={pending || item.disabled}
                    className={`w-full rounded-xl border px-4 py-3 text-left ${item.disabled ? "cursor-not-allowed border-line-soft bg-surface-2 text-muted" : selected ? "border-blue bg-panel" : "border-line bg-surface hover:border-blue"}`}
                    onClick={() => {
                      onChoose(item.id);
                      if (item.id === "complete") setReviewing(true);
                    }}
                  >
                    <span className="block text-sm font-semibold text-ink">{item.title}</span>
                    <span className="mt-0.5 block text-xs leading-5 text-muted">{item.detail}</span>
                  </button>
                );
              })}
            </div>
            {choice === "send" ? (
              <div className="mt-4">
                <label className={label} htmlFor="finish-nurse">
                  Nurse <span className="text-danger">*</span>
                </label>
                <select
                  id="finish-nurse"
                  className={`${field} mt-1.5 ${nurseInvalid || (error && !nursesLoading) ? fieldInvalid : ""}`}
                  value={nurseId}
                  disabled={pending || nursesLoading || nurses.length === 0}
                  required
                  onChange={(event) => onNurseChange(event.target.value)}
                >
                  <option value="">{nursesLoading ? "Loading nurses…" : nurses.length === 0 ? "No nurses available" : "Select a nurse"}</option>
                  {nurses.map((nurse) => (
                    <option key={nurse.id} value={nurse.id}>{nurse.name}</option>
                  ))}
                </select>
                {nurses.length === 0 && !nursesLoading ? (
                  <p className="mt-2 text-xs text-muted">No nurses found for this clinic. Assign clinic access to a Nurse user.</p>
                ) : (
                  <p className="mt-2 text-xs text-muted">Required. This nurse receives the patient after the encounter.</p>
                )}
                {monitoring ? (
                  <div className="mt-4">
                    <span className={label}>Readings every <span className="text-danger">*</span></span>
                    <ReadingIntervalPicker value={interval} onChange={onIntervalChange} disabled={pending} />
                    <p className="mt-2 text-xs text-muted">The nurse is reminded when readings are due, and the alarm sounds if they are late by the time set in Settings.</p>
                  </div>
                ) : null}
              </div>
            ) : null}
            {choice === "refer" ? (
              <div className="mt-4 rounded-xl border border-line-soft bg-surface-2/60 p-3">
                <ReferralFields
                  token={token}
                  canCreateHospital={canCreateHospital}
                  hospitalId={referHospitalId}
                  hospitalError={referErrors.hospital}
                  disabled={pending}
                  onHospitalChange={(value, hospital) => onReferHospitalChange(value, hospital?.name ?? "")}
                />
              </div>
            ) : null}
            {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={`${secondary} w-full sm:w-auto`} onClick={onCancel} disabled={pending}>Cancel</button>
              {choice === "refer" ? (
                <button
                  type="button"
                  className={`${primary} w-full sm:w-auto`}
                  disabled={pending}
                  onClick={() => {
                    const next = {
                      hospital: referHospitalId ? undefined : "Choose the hospital the patient is referred to.",
                    };
                    onReferErrors(next);
                    if (next.hospital) return;
                    setReviewing(true);
                  }}
                >
                  Continue
                </button>
              ) : null}
              {choice === "send" ? (
                <button
                  type="button"
                  className={`${primary} w-full sm:w-auto`}
                  disabled={pending || nursesLoading || nurses.length === 0}
                  onClick={() => {
                    if (!nurseId) {
                      onNurseError("Choose the nurse who will handle this patient.");
                      return;
                    }
                    setReviewing(true);
                  }}
                >
                  Continue
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function normalizeDiagnosis(item: { id?: string; code?: string; title?: string; source?: string }): EncounterDiagnosis {
  const title = typeof item.title === "string" ? item.title.trim() : "";
  const code = typeof item.code === "string" ? item.code.trim() : "";
  const source = item.source === "free_text" || (!code && title) ? "free_text" : "icd11";
  return {
    id: typeof item.id === "string" && item.id ? item.id : crypto.randomUUID(),
    code: source === "icd11" ? code.toUpperCase() : "",
    title,
    source,
  };
}

function DiagnosisPicker({
  token,
  locked,
  items,
  legacy,
  onChange,
}: {
  token: string;
  locked: boolean;
  items: EncounterDiagnosis[];
  legacy: string;
  onChange: (items: EncounterDiagnosis[]) => void;
}) {
  const [mode, setMode] = useState<"icd11" | "free_text">("icd11");
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [results, setResults] = useState<Icd11Code[]>([]);
  const [searching, setSearching] = useState(false);
  const chosenCodes = new Set(items.filter((item) => item.source === "icd11").map((item) => item.code));
  const legacyNote = items.length === 0 && legacy.trim();

  useEffect(() => {
    if (mode !== "icd11") {
      setResults([]);
      setSearching(false);
      return;
    }
    const needle = query.trim();
    if (needle.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      api<{ items: Icd11Code[] }>(`/api/icd11?q=${encodeURIComponent(needle)}`, {}, token)
        .then((data) => {
          if (!cancelled) setResults(data.items);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, token, mode]);

  function addIcd(item: Icd11Code) {
    if (chosenCodes.has(item.code.toUpperCase())) return;
    const next = normalizeDiagnosis({ code: item.code, title: item.title, source: "icd11" });
    if (editingId) {
      onChange(items.map((row) => row.id === editingId ? next : row));
      setEditingId(null);
    } else {
      onChange([...items, next]);
    }
    setQuery("");
    setResults([]);
  }

  function addFreeText() {
    const title = query.trim();
    if (!title) return;
    const duplicate = items.some((item) => item.source === "free_text" && item.title.toLowerCase() === title.toLowerCase() && item.id !== editingId);
    if (duplicate) return;
    const next = normalizeDiagnosis({ id: editingId ?? crypto.randomUUID(), title, source: "free_text" });
    if (editingId) {
      onChange(items.map((row) => row.id === editingId ? next : row));
      setEditingId(null);
    } else {
      onChange([...items, next]);
    }
    setQuery("");
  }

  function startEdit(item: EncounterDiagnosis) {
    setEditingId(item.id);
    setMode(item.source);
    setQuery(item.source === "icd11" ? `${item.code} ${item.title}` : item.title);
    setResults([]);
  }

  return (
    <div className="space-y-3">
      {items.length === 0 ? <p className="text-sm text-muted">{locked ? "No diagnoses were recorded." : "No diagnoses added yet."}</p> : (
        <ul className="space-y-2">
          {items.map((item, index) => (
            <li key={item.id} className={`rounded-xl border px-4 py-3 ${index === 0 ? "border-blue bg-panel" : "border-line bg-surface"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${item.source === "icd11" ? "bg-blue text-white" : "bg-surface-2 text-muted-strong"}`}>
                      {item.source === "icd11" ? "ICD-11" : "Free Diagnose"}
                    </span>
                    {index === 0 ? <span className="inline-flex rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success">Primary</span> : null}
                  </div>
                  {item.source === "icd11" && item.code ? (
                    <p className="mt-2 font-mono text-xs font-bold text-blue">{item.code}</p>
                  ) : null}
                  <p className="mt-1 text-sm font-semibold leading-5 text-ink">{item.title}</p>
                </div>
                {locked ? null : (
                  <div className="flex shrink-0 items-center gap-1">
                    <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink" aria-label="Edit diagnosis" onClick={() => startEdit(item)}>
                      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 20h4l10-10-4-4L4 16v4z" /><path d="M13 7l4 4" /></svg>
                    </button>
                    <RemoveButton onClick={() => onChange(items.filter((row) => row.id !== item.id))} />
                  </div>
                )}
              </div>
              {locked || index === 0 ? null : (
                <div className="mt-3 flex justify-end">
                  <button type="button" className={`${secondary} h-7 px-2.5 py-0 text-xs`} onClick={() => onChange([item, ...items.filter((row) => row.id !== item.id)])}>Set as Primary</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {legacyNote ? (
        <p className="rounded-xl border border-warning-line bg-warning-soft px-4 py-3 text-sm text-warning">
          The saved note is not coded: “{legacyNote}”. Add diagnoses below to replace it.
        </p>
      ) : null}
      {locked ? null : (
        <div className="rounded-xl border border-line bg-surface-2 p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-strong">{editingId ? "Edit diagnosis" : "Add a diagnosis"}</p>
            <div className="inline-flex rounded-lg border border-line-strong bg-surface p-0.5" role="radiogroup" aria-label="Diagnosis type">
              {([["icd11", "ICD-11"], ["free_text", "Free Diagnose"]] as const).map(([value, text]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={mode === value}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${mode === value ? "bg-blue text-white shadow-sm" : "text-muted-strong hover:text-ink"}`}
                  onClick={() => {
                    setMode(value);
                    setResults([]);
                  }}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <svg viewBox="0 0 20 20" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                {mode === "icd11" ? <><circle cx="9" cy="9" r="5.5" /><path d="M13.5 13.5L17 17" /></> : <path d="M4 15.5V16h.5L14 6.5 13.5 6zM12 4.5l3.5 3.5" />}
              </svg>
              <input
                className={`${field.replace("mt-1 ", "")} h-11 pl-9`}
                value={query}
                aria-label={mode === "icd11" ? "Search ICD-11" : "Free diagnosis"}
                placeholder={mode === "icd11" ? "Search ICD-11 by code or name, e.g. A01.0 Typhoid fever" : "Type a Free Diagnose"}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  if (mode === "free_text") addFreeText();
                  else if (results[0]) addIcd(results[0]);
                }}
              />
              {mode === "icd11" && query.trim().length >= 2 ? (
                <ul className="ui-pop absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-xl border border-line bg-surface py-1 shadow-[var(--menu-shadow)]">
                  {searching && results.length === 0 ? <li className="px-3 py-2 text-sm text-muted">Searching ICD-11…</li> : null}
                  {!searching && results.length === 0 ? <li className="px-3 py-2 text-sm text-muted">No ICD-11 codes match.</li> : null}
                  {results.map((item) => (
                    <li key={item.code}>
                      <button
                        type="button"
                        className="flex w-full items-start gap-3 px-3 py-2 text-left hover:bg-panel disabled:opacity-50"
                        disabled={chosenCodes.has(item.code.toUpperCase())}
                        onClick={() => addIcd(item)}
                      >
                        <span className="mt-0.5 shrink-0 font-mono text-xs font-bold text-blue">{item.code}</span>
                        <span className="text-sm text-ink">{item.title}{chosenCodes.has(item.code.toUpperCase()) ? " · Added" : ""}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            {editingId ? (
              <button type="button" className={`${secondary} h-11 shrink-0 px-4`} onClick={() => { setEditingId(null); setQuery(""); }}>
                Cancel
              </button>
            ) : null}
          </div>
          <p className="mt-2 text-xs text-muted">
            {mode === "icd11"
              ? "Pick a code from the list, or press Enter to use the top match."
              : editingId ? "Press Enter to save the change." : "Press Enter to add it."}
          </p>
        </div>
      )}
    </div>
  );
}

function InsuranceDiagnosis({
  visit,
  items,
  priority,
}: {
  visit: EncounterRecord["visit"];
  items: EncounterDiagnosis[];
  priority: CasePriority | "";
}) {
  const when = visit.triage_completed_at ? formatDay(visit.triage_completed_at) : null;
  const patientLine = [
    visit.patient_age_at_visit != null ? `${visit.patient_age_at_visit} years` : null,
    visit.patient_gender === "male" ? "Male" : visit.patient_gender === "female" ? "Female" : null,
    visit.patient_nationality,
  ].filter(Boolean).join(" · ");
  function printDiagnosis() {
    const popup = window.open("", "_blank", "width=720,height=900");
    if (!popup) return;
    const problems = items.map((item, index) => `
      <tr>
        <td class="code">${escapeHtml(item.source === "icd11" ? item.code : "Free Diagnose")}</td>
        <td>${index === 0 ? "Principal" : "Additional"}</td>
        <td>${escapeHtml(item.title)}</td>
      </tr>
    `).join("");
    popup.document.open();
    popup.document.write(`<!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>Diagnosis ${escapeHtml(visit.patient_name)}</title>
          <style>
            body { margin: 24px; color: #232628; font: 14px/1.45 Inter, ui-sans-serif, system-ui, sans-serif; }
            h1 { margin: 4px 0 0; font-size: 22px; }
            .eyebrow { margin: 0; color: #195A5E; font-size: 11px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
            table { width: 100%; border-collapse: collapse; margin-top: 20px; }
            th, td { border: 1px solid #D8CDBF; padding: 8px 10px; text-align: left; vertical-align: top; }
            th { background: #F5F2EC; font-size: 11px; letter-spacing: 0.04em; text-transform: uppercase; }
            .facts { margin-top: 16px; }
            .facts td { width: 50%; }
            .label { display: block; color: #61686D; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
            .code { font-family: ui-monospace, monospace; font-weight: 700; white-space: nowrap; }
          </style>
        </head>
        <body>
          <p class="eyebrow">Yaren Healthcare</p>
          <h1>Full diagnosis</h1>
          <table class="facts">
            <tr>
              <td><span class="label">Patient</span>${escapeHtml(visit.patient_name)}<br />${escapeHtml(visit.patient_mrn)}${patientLine ? ` / ${escapeHtml(patientLine)}` : ""}</td>
              <td><span class="label">Clinic</span>${escapeHtml(visit.clinic_name)}<br />${escapeHtml(visit.hotel_name)}${visit.assigned_doctor_name ? ` / ${escapeHtml(visit.assigned_doctor_name)}` : ""}</td>
            </tr>
            <tr>
              <td><span class="label">Date of service</span>${when ? escapeHtml(`${when.day}, ${when.time}`) : "-"}</td>
              <td><span class="label">Case priority</span>${escapeHtml(casePriorityLabel(priority))}</td>
            </tr>
          </table>
          <table>
            <thead><tr><th>Code</th><th>Type</th><th>Diagnosis</th></tr></thead>
            <tbody>${problems}</tbody>
          </table>
          <script>window.addEventListener("load", function () { window.focus(); window.print(); });</script>
        </body>
      </html>`);
    popup.document.close();
  }

  return (
    <aside className="rounded-2xl border border-line bg-surface p-4 shadow-card lg:sticky lg:top-24 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue">For insurance</p>
          <h3 className="mt-1 text-base font-bold text-ink">Full diagnosis</h3>
        </div>
        <button type="button" className={`${secondary} h-9 shrink-0 gap-1.5 px-3 py-0 text-sm`} disabled={items.length === 0} onClick={printDiagnosis}>
          <PrintIcon />
          Print
        </button>
      </div>
      <p className="mt-1 text-xs leading-5 text-muted">This statement is what the doctor sends to the insurer.</p>
      <dl className="mt-4 space-y-2 border-t border-line-soft pt-4 text-sm">
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Patient</dt>
          <dd className="font-semibold text-ink">{visit.patient_name}</dd>
          <dd className="font-mono text-xs text-muted">{visit.patient_mrn}{patientLine ? ` · ${patientLine}` : ""}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Clinic</dt>
          <dd className="font-semibold text-ink">{visit.clinic_name}</dd>
          <dd className="text-xs text-muted">{visit.hotel_name}{visit.assigned_doctor_name ? ` · ${visit.assigned_doctor_name}` : ""}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Date of service</dt>
          <dd className="font-semibold text-ink">{when ? `${when.day}, ${when.time}` : "—"}</dd>
        </div>
        <div>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted">Case priority</dt>
          <dd>
            <span className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${casePriorityClass(priority)}`}>
              {casePriorityLabel(priority)}
            </span>
          </dd>
        </div>
      </dl>
      {items.length === 0 ? (
        <p className="mt-4 rounded-xl bg-surface-2 px-3 py-4 text-sm text-muted">Add a diagnosis to prepare the insurance statement.</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {items.map((item, index) => (
            <li key={item.id} className="rounded-xl border border-line bg-surface-2 px-3 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className={`text-sm font-bold ${item.source === "icd11" ? "font-mono text-blue" : "text-muted-strong"}`}>
                  {item.source === "icd11" ? item.code : "Free Diagnose"}
                </span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${index === 0 ? "bg-blue text-white" : "bg-surface text-muted-strong"}`}>
                  {index === 0 ? "Principal" : "Additional"}
                </span>
              </div>
              <p className="mt-2 text-sm font-semibold leading-5 text-ink">{item.title}</p>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}

function Panel({ title, action, required, optional, children }: { title: string; action?: ReactNode; required?: boolean; optional?: boolean; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-base font-bold text-ink">
          {title}
          {required ? <span className="text-danger"> *</span> : null}
          {optional ? <span className="ml-2 text-xs font-medium text-muted">Optional</span> : null}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function PlanTabButton({ selected, count, onClick, children }: { selected: boolean; count: number; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-sm font-semibold ${selected ? "border-blue text-blue" : "border-transparent text-muted-strong"}`}>
      <span>{children}</span>
      <span className={`inline-flex min-w-6 justify-center rounded-full px-2 py-0.5 text-center text-xs font-bold tabular-nums ${selected ? "bg-panel text-blue" : "bg-surface-2 text-ink"}`}>{count}</span>
    </button>
  );
}

type OrderProblems = Partial<Record<"medication" | "route" | "dose" | "infusion" | "monitoring", string>>;

function isHourlyRoute(route: string) {
  return route === "IV Infusion / Drip" || route === "Inhalation / Nebulization";
}

function servicesForOrder(catalog: CatalogMedication[], row: MedicationOrder) {
  const item = catalog.find((entry) => entry.id === row.medication_id);
  return item?.routes?.find((entry) => entry.route === row.route)?.services ?? [];
}

function administrationCharges(orders: MedicationOrder[], procedures: ProcedureOrder[], catalog: CatalogMedication[], nationality: string | null | undefined) {
  const sharedIds = new Set<string>();
  for (const order of orders) {
    for (const service of servicesForOrder(catalog, order)) {
      if (service.charge_once_per_plan) sharedIds.add(service.id);
    }
  }
  return procedures.filter((item) => Boolean(item.linked_medication_order_id) || item.billing_scope === "plan" || (item.procedure_id != null && sharedIds.has(item.procedure_id)))
    .concat(orders.flatMap((order) => productCharges(order, catalog, nationality)));
}

export function standaloneProcedures(procedures: ProcedureOrder[]) {
  return procedures.filter((item) => !item.linked_medication_order_id && item.billing_scope !== "plan");
}

function chargesForMedicationOrder(order: MedicationOrder, orders: MedicationOrder[], procedures: ProcedureOrder[], catalog: CatalogMedication[], nationality: string | null | undefined) {
  const own = procedures.filter((item) => item.linked_medication_order_id === order.id);
  const shared = procedures.filter((item) => item.billing_scope === "plan" && firstOrderForPlanService(orders, catalog, item.procedure_id) === order.id);
  const drug = medicationCharge(order, catalog, nationality);
  const fluid = diluentCharge(order, catalog, nationality);
  return [...(drug ? [drug] : []), ...own, ...shared, ...(fluid ? [fluid] : [])];
}

function productCharges(order: MedicationOrder, catalog: CatalogMedication[], nationality: string | null | undefined) {
  return [medicationCharge(order, catalog, nationality), diluentCharge(order, catalog, nationality)].filter((item): item is ProcedureOrder => item != null);
}

function medicationCharge(order: MedicationOrder, catalog: CatalogMedication[], nationality: string | null | undefined): ProcedureOrder | null {
  if (!order.medication_id) return null;
  const item = catalog.find((entry) => entry.id === order.medication_id);
  if (!item) return null;
  return {
    id: `medication:${order.id}`,
    procedure_id: null,
    name: [item.name, item.strength].filter((part) => part.trim()).join(" "),
    code: "",
    unit: item.dosage_form,
    price: servicePriceAmount(item, nationality),
    quantity: 1,
    notes: "",
    linked_medication_order_id: order.id,
    billing_scope: "order",
  };
}

function diluentCharge(order: MedicationOrder, catalog: CatalogMedication[], nationality: string | null | undefined): ProcedureOrder | null {
  if (order.route !== "IV Infusion / Drip" || !order.diluent_medication_id) return null;
  const item = catalog.find((entry) => entry.id === order.diluent_medication_id);
  if (!item) return null;
  return {
    id: `diluent:${order.id}`,
    procedure_id: null,
    name: [item.name, item.strength].filter((part) => part.trim()).join(" "),
    code: "",
    unit: item.dosage_form,
    price: servicePriceAmount(item, nationality),
    quantity: 1,
    notes: "",
    linked_medication_order_id: order.id,
    billing_scope: "order",
  };
}

function firstOrderForPlanService(orders: MedicationOrder[], catalog: CatalogMedication[], procedureId: string | null) {
  for (const order of orders) {
    if (servicesForOrder(catalog, order).some((service) => service.charge_once_per_plan && service.id === procedureId)) return order.id;
  }
  return null;
}

/** Strict checks are used in the dialog. The list check accepts an older order whose dose or duration is only free text. */
function orderProblems(row: MedicationOrder, strict = false, services: { code: string; name: string }[] = []): OrderProblems {
  const problems: OrderProblems = {};
  if (!row.medication.trim() || !row.medication_id) problems.medication = "Choose a medication.";
  if (!row.route) problems.route = "Choose a route.";
  const legacyDose = !strict && row.dose.trim().length > 0;
  if (!legacyDose) {
    if (row.dose_value == null && !row.dose_unit) problems.dose = "Enter the amount and choose the type.";
    else if (row.dose_value == null) problems.dose = "Enter the amount.";
    else if (!row.dose_unit) problems.dose = "Choose the type.";
  }
  if (row.route === "IV Infusion / Drip" && infusionVolume(row) != null && (row.infusion_duration_value == null || row.infusion_duration_value <= 0)) {
    problems.infusion = row.infusion_input === "duration" ? "Enter how long the infusion runs." : "Enter the infusion rate so the duration can be calculated.";
  }
  if (strict && services.some(isMonitoringService) && row.monitoring_duration_value == null) {
    problems.monitoring = "Enter how long the patient is monitored.";
  }
  return problems;
}

function hasOrderProblems(row: MedicationOrder, catalog: CatalogMedication[]) {
  return Object.keys(orderProblems(row, false, servicesForOrder(catalog, row))).length > 0;
}

function prescriptionSummary(row: MedicationOrder) {
  return [row.dose, row.route, row.frequency, row.duration ? `for ${row.duration}` : ""].filter((part) => part.trim()).join(" · ");
}

function chargesTotal(charges: ProcedureOrder[], nationality: string | null | undefined) {
  if (charges.length === 0) return "—";
  const currency = nationality === "Egyptian" ? "EGP" : "EUR";
  const amounts = charges.map((charge) => {
    const extras = procedureServiceCharges(charge.details);
    if (charge.price == null || extras.some((item) => item.price == null)) return null;
    return charge.price * (charge.quantity || 1) + extras.reduce((sum, item) => sum + (item.price ?? 0) * item.quantity, 0);
  });
  if (amounts.some((amount) => amount == null)) return "—";
  const total = amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  return `${currency} ${formatPrice(Math.round(total * 100) / 100)}`;
}

/** A number box with the unit attached on the right, drawn as one control. */
function AmountWithUnit({
  amount,
  unit,
  units,
  unitPlaceholder,
  amountLabel,
  unitLabel,
  placeholder,
  step,
  disabled,
  invalid,
  onAmount,
  onUnit,
}: {
  amount: number | null;
  unit: string;
  units: { value: string; label: string }[];
  unitPlaceholder?: string;
  amountLabel: string;
  unitLabel: string;
  placeholder: string;
  step: number | "any";
  disabled: boolean;
  invalid: boolean;
  onAmount: (raw: string) => void;
  onUnit: (value: string) => void;
}) {
  return (
    <span
      className={`mt-1 flex overflow-hidden rounded-lg border bg-surface transition focus-within:ring-2 ${
        invalid ? "border-danger focus-within:ring-danger/15" : "border-line-strong focus-within:border-blue focus-within:ring-blue/15"
      } ${disabled ? "bg-surface-3" : ""}`}
    >
      <input
        className="min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm text-ink outline-none placeholder:text-muted"
        aria-label={amountLabel}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        inputMode={step === "any" ? "decimal" : "numeric"}
        min={step === "any" ? 0 : 1}
        placeholder={placeholder}
        step={step}
        type="number"
        value={amount ?? ""}
        onChange={(event) => onAmount(event.target.value.trim())}
      />
      <select
        className={`w-[7.5rem] shrink-0 border-l bg-surface-2 px-2 py-2.5 text-sm font-medium outline-none ${invalid ? "border-danger" : "border-line-strong"} ${unit ? "text-ink" : "text-muted"}`}
        aria-label={unitLabel}
        disabled={disabled}
        value={unit}
        onChange={(event) => onUnit(event.target.value)}
      >
        {unitPlaceholder ? <option value="">{unitPlaceholder}</option> : null}
        {units.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </span>
  );
}

function FieldError({ message }: { message?: string }) {
  return message ? <span className="mt-1 block text-xs font-medium text-danger" role="alert">{message}</span> : null;
}

function MedicationOrderRow({
  row,
  index,
  locked,
  nationality,
  charges,
  planNotes,
  diluent,
  invalid,
  onEdit,
  onRemove,
}: {
  row: MedicationOrder;
  index: number;
  locked: boolean;
  nationality: string | null | undefined;
  charges: ProcedureOrder[];
  planNotes: string[];
  diluent: string;
  invalid: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const identity = [row.strength, row.dosage_form].filter((part) => part.trim()).join(" · ");
  const summary = prescriptionSummary(row);
  const administration = [
    row.infusion_duration_value != null ? `Infusion ${infusionDurationText(row)}` : "",
    row.flow_rate ? `at ${row.flow_rate}` : "",
    diluent ? `in ${diluent}${row.diluent_volume_value != null ? ` ${row.diluent_volume_value} mL` : ""}` : "",
    row.monitoring_duration_value === 0 ? "No monitoring" : row.monitoring_duration_value != null ? `Monitor ${row.monitoring_duration_value} ${row.monitoring_duration_unit || "hours"}` : "",
  ].filter(Boolean).join(" · ");
  return (
    <li className={`rounded-xl border bg-surface transition ${invalid ? "border-danger" : "border-line hover:border-line-strong"}`}>
      <div className="flex items-start gap-3 p-3 sm:p-4">
        <span className={`mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${invalid ? "bg-danger-soft text-danger" : "bg-panel text-blue"}`}>{index + 1}</span>
        <div className="min-w-0 flex-1">
          <button type="button" className="w-full text-left" onClick={onEdit} aria-label={`${locked ? "View" : "Edit"} order ${index + 1}: ${row.medication}`}>
            <p className="truncate text-base font-semibold text-ink">
              {row.medication}
              {identity ? <span className="ml-2 text-sm font-normal text-muted-strong">{identity}</span> : null}
            </p>
            <p className="mt-0.5 text-sm text-muted-strong">{summary || "No dose recorded yet"}</p>
            {administration ? <p className="mt-0.5 text-xs text-muted">{administration}</p> : null}
            {row.instructions ? <p className="mt-0.5 line-clamp-2 text-xs text-muted">{row.instructions}</p> : null}
            {invalid ? <p className="mt-1 text-xs font-medium text-danger">Open this order to complete it.</p> : null}
          </button>
          {charges.length > 0 ? <ChargeItemList compact items={charges.map((charge) => ({ id: charge.id, name: charge.name, price: charge.price, quantity: charge.quantity || 1 }))} nationality={nationality} /> : null}
          {planNotes.map((name) => <p key={name} className="mt-1 text-xs font-medium text-blue">{name} is charged once for this plan.</p>)}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <p className="text-right text-sm font-bold tabular-nums text-ink" title={charges.map((charge) => `${charge.name} ${chargeSummary(charge, nationality)}`).join("\n")}>
            {charges.length === 0 ? <span className="font-medium text-muted">No charge</span>
              : charges.some((charge) => charge.price == null) ? <span className="font-medium text-muted">Price not set</span>
              : chargesTotal(charges, nationality)}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" className={`${secondary} h-9 px-3 py-0`} onClick={onEdit}>{locked ? "View" : "Edit"}</button>
            {locked ? null : <RemoveButton label="Remove order" onClick={onRemove} />}
          </div>
        </div>
      </div>
    </li>
  );
}

export function MedicationOrderDialog({
  order,
  existing,
  locked,
  catalog,
  nationality,
  planOrders,
  onClose,
  onSave,
}: {
  order: MedicationOrder;
  existing: boolean;
  locked: boolean;
  catalog: CatalogMedication[];
  nationality: string | null | undefined;
  planOrders: MedicationOrder[];
  onClose: () => void;
  onSave: (order: MedicationOrder) => void;
}) {
  const [draft, setDraft] = useState<MedicationOrder>(order);
  const [attempted, setAttempted] = useState(false);
  const titleId = useId();
  const dosageFormRef = useRef<HTMLSelectElement>(null);
  const lastStrengthKey = useRef<string>("");
  const services = servicesForOrder(catalog, draft);
  const problems = attempted ? orderProblems(draft, true, services) : {};
  const infusion = draft.route === "IV Infusion / Drip";
  const monitors = services.some(isMonitoringService);
  const previewOrders = existing
    ? planOrders.map((item) => item.id === draft.id ? draft : item)
    : [...planOrders, draft];
  const reconciled = reconcileProcedures(previewOrders, [], catalog, nationality);
  const charges = [
    ...(() => {
      const drug = medicationCharge(draft, catalog, nationality);
      return drug ? [drug] : [];
    })(),
    ...reconciled.filter((item) => item.linked_medication_order_id === draft.id || (item.billing_scope === "plan" && firstOrderForPlanService(previewOrders, catalog, item.procedure_id) === draft.id)),
    ...(() => {
      const fluid = diluentCharge(draft, catalog, nationality);
      return fluid ? [fluid] : [];
    })(),
  ];
  const alreadyCharged = reconciled.filter((item) => item.billing_scope === "plan" && services.some((service) => service.charge_once_per_plan && service.id === item.procedure_id) && firstOrderForPlanService(previewOrders, catalog, item.procedure_id) !== draft.id);
  const control = (problem?: string) => `${field} ${problem ? fieldInvalid : ""}`;
  const names = [...new Set(catalog.map((item) => item.name))].sort((left, right) => left.localeCompare(right));
  if (draft.medication && !names.includes(draft.medication)) names.unshift(draft.medication);
  const named = catalog.filter((item) => item.name === draft.medication);
  const strengths = [...new Set(named.map((item) => item.strength))];
  const forms = named.filter((item) => item.strength === draft.strength).map((item) => item.dosage_form);
  const uniqueForms = [...new Set(forms)];
  const product = catalog.find((item) => item.id === draft.medication_id);
  const diluents = catalog.filter((item) => item.is_diluent);
  const currency = nationality === "Egyptian" ? "EGP" : "EUR";
  const rateLocked = locked || draft.infusion_input === "duration";
  const durationLocked = locked || draft.infusion_input !== "duration";
  const durationInMinutes = draft.infusion_duration_unit === "minutes";

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function chooseProduct(item: CatalogMedication) {
    setDraft((current) => {
      const same = current.medication_id === item.id;
      const dose = same ? { value: current.dose_value, unit: current.dose_unit } : defaultDose(item.strength, item.dosage_form);
      const route = same ? current.route : item.routes?.[0]?.route ?? item.route;
      const next: MedicationOrder = {
        ...current,
        medication_id: item.id,
        medication: item.name,
        strength: item.strength,
        dosage_form: item.dosage_form,
        route,
        dose_value: dose.value,
        dose_unit: dose.unit,
        dose: doseText(dose.value, dose.unit),
        ...(route === "IV Infusion / Drip" ? {} : clearedAdministration),
      };
      return route === "IV Infusion / Drip" ? { ...next, ...syncInfusion(next) } : next;
    });
  }

  function applyStrength(medicationName: string, strength: string) {
    const matches = catalog.filter((item) => item.name === medicationName && item.strength === strength);
    if (matches.length === 0) {
      setDraft((current) => ({
        ...current,
        medication: medicationName,
        strength,
        dosage_form: "",
        medication_id: null,
        route: "",
        ...clearedAdministration,
      }));
      return;
    }
    const formsForStrength = [...new Set(matches.map((item) => item.dosage_form))];
    if (formsForStrength.length === 1 && matches[0]) {
      chooseProduct(matches[0]);
      return;
    }
    setDraft((current) => {
      const keepForm = formsForStrength.includes(current.dosage_form);
      const match = keepForm
        ? matches.find((item) => item.dosage_form === current.dosage_form)
        : undefined;
      if (match) {
        const same = current.medication_id === match.id;
        const dose = same ? { value: current.dose_value, unit: current.dose_unit } : defaultDose(match.strength, match.dosage_form);
        const route = same ? current.route : match.routes?.[0]?.route ?? match.route;
        const next: MedicationOrder = {
          ...current,
          medication_id: match.id,
          medication: match.name,
          strength: match.strength,
          dosage_form: match.dosage_form,
          route,
          dose_value: dose.value,
          dose_unit: dose.unit,
          dose: doseText(dose.value, dose.unit),
          ...(route === "IV Infusion / Drip" ? {} : clearedAdministration),
        };
        return route === "IV Infusion / Drip" ? { ...next, ...syncInfusion(next) } : next;
      }
      return {
        ...current,
        medication: medicationName,
        strength,
        dosage_form: "",
        medication_id: null,
        route: "",
        ...clearedAdministration,
      };
    });
  }

  // When Strength is auto-loaded (single option) or changed, sync Dosage Form.
  useEffect(() => {
    if (locked || !draft.medication) return;
    const availableStrengths = [...new Set(catalog.filter((item) => item.name === draft.medication).map((item) => item.strength))];
    const strength = availableStrengths.length === 1 ? availableStrengths[0] : draft.strength;
    if (availableStrengths.length === 1 && draft.strength !== strength) {
      applyStrength(draft.medication, strength);
      return;
    }
    if (availableStrengths.length > 1 && strength === "" && !availableStrengths.includes("")) return;
    const key = `${draft.medication}::${strength}`;
    const matches = catalog.filter((item) => item.name === draft.medication && item.strength === strength);
    const formsForStrength = [...new Set(matches.map((item) => item.dosage_form))];
    if (formsForStrength.length === 1 && matches[0] && draft.dosage_form !== formsForStrength[0]) {
      chooseProduct(matches[0]);
      lastStrengthKey.current = key;
      return;
    }
    if (draft.dosage_form && !formsForStrength.includes(draft.dosage_form)) {
      setDraft((current) => ({
        ...current,
        dosage_form: "",
        medication_id: null,
        route: "",
        ...clearedAdministration,
      }));
      lastStrengthKey.current = key;
      return;
    }
    if (key !== lastStrengthKey.current) {
      lastStrengthKey.current = key;
      if (formsForStrength.length > 1 && !draft.dosage_form) {
        window.requestAnimationFrame(() => dosageFormRef.current?.focus());
      }
    }
  }, [locked, draft.medication, draft.strength, draft.dosage_form, catalog]);

  function submit(event: FormEvent) {
    if (locked) return;
    event.preventDefault();
    setAttempted(true);
    if (Object.keys(orderProblems(draft, true, services)).length > 0) return;
    onSave(draft);
  }

  const monitoringBilled = monitoringHours(draft.monitoring_duration_value, draft.monitoring_duration_unit);

  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-50 grid place-items-center bg-shell/45 p-4" role="presentation" onMouseDown={onClose}>
      <form
        className="ui-fade flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-surface shadow-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        noValidate
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line-soft px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-ink">{locked ? "Medication Order" : existing ? "Edit Medication Order" : "New Medication Order"}</h2>
            <p className="mt-0.5 text-sm text-muted">{locked ? "This encounter is finished, so the order is read-only." : existing ? "Update this medication order for the patient" : "Add a new medication order for the patient"}</p>
          </div>
          <button type="button" className="inline-grid size-9 shrink-0 place-items-center rounded-lg text-muted-strong transition hover:bg-surface-2 hover:text-ink" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-3">
            <section className="min-w-0 rounded-xl border border-line-soft p-4">
              <SectionHeading step="1" title="Medication Details" hint="Medication name, strength and form" />
              <label className={label}>Medication <span className="text-danger">*</span>
                <SearchSelect
                  fixedMenu
                  disabled={locked}
                  invalid={Boolean(problems.medication)}
                  value={draft.medication}
                  placeholder={catalog.length ? "Search by name" : "No medications yet"}
                  options={names.map((name) => ({ value: name, label: name }))}
                  onChange={(name) => {
                    const matches = catalog.filter((item) => item.name === name);
                    const onlyStrength = [...new Set(matches.map((item) => item.strength))];
                    if (matches.length === 1 || (onlyStrength.length === 1 && new Set(matches.map((item) => item.dosage_form)).size === 1)) {
                      const match = matches[0];
                      if (match) chooseProduct(match);
                      return;
                    }
                    if (onlyStrength.length === 1) {
                      applyStrength(name, onlyStrength[0]);
                      return;
                    }
                    lastStrengthKey.current = "";
                    setDraft((current) => ({
                      ...current,
                      medication: name,
                      strength: "",
                      dosage_form: "",
                      medication_id: null,
                      route: "",
                      ...clearedAdministration,
                    }));
                  }}
                />
                <FieldError message={problems.medication} />
              </label>
              <label className={`${label} mt-4`}>Strength <span className="text-danger">*</span>
                <select
                  className={field}
                  disabled={locked || strengths.length <= 1}
                  value={draft.strength}
                  onChange={(event) => applyStrength(draft.medication, event.target.value)}
                >
                  {strengths.length === 0 ? <option value="">Choose a medication</option> : null}
                  {strengths.length > 1 ? <option value="">Choose a strength</option> : null}
                  {strengths.map((strength) => <option key={strength || "none"} value={strength}>{strength || "No strength"}</option>)}
                </select>
              </label>
              <label className={`${label} mt-4`}>Dosage Form <span className="text-danger">*</span>
                <select
                  ref={dosageFormRef}
                  className={field}
                  disabled={locked || uniqueForms.length <= 1 || (strengths.length > 1 && draft.strength === "" && !strengths.includes(""))}
                  value={draft.dosage_form}
                  onChange={(event) => {
                    const dosageForm = event.target.value;
                    const match = named.find((item) => item.strength === draft.strength && item.dosage_form === dosageForm);
                    if (match) chooseProduct(match);
                  }}
                >
                  {uniqueForms.length === 0 ? <option value="">{strengths.length > 1 && draft.strength === "" ? "Choose a strength" : "No dosage form"}</option> : null}
                  {uniqueForms.length > 1 ? <option value="">Choose a dosage form</option> : null}
                  {uniqueForms.map((form) => <option key={form} value={form}>{form}</option>)}
                </select>
              </label>
              {product ? (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {[product.strength, product.dosage_form].filter((part) => part.trim()).map((part) => (
                    <span key={part} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted-strong">{part}</span>
                  ))}
                  <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted-strong">
                    Drug price {servicePriceAmount(product, nationality) == null ? "—" : `${currency} ${formatPrice(servicePriceAmount(product, nationality) ?? 0)}`}
                  </span>
                </div>
              ) : null}
            </section>

            <section className="min-w-0 rounded-xl border border-line-soft p-4">
              <SectionHeading step="2" title="Prescription Details" hint="Dose, frequency and duration" />
              <div>
                <span className={label}>Prescribed Dose / Volume <span className="text-danger">*</span></span>
                <AmountWithUnit
                  amountLabel="Dose amount"
                  unitLabel="Dose type"
                  amount={draft.dose_value}
                  unit={draft.dose_unit}
                  units={doseUnits.map((unit) => ({ value: unit, label: unit }))}
                  unitPlaceholder="Type"
                  placeholder="Amount"
                  step="any"
                  disabled={locked}
                  invalid={Boolean(problems.dose)}
                  onAmount={(raw) => {
                    const amount = raw ? Number(raw) : null;
                    const dose_value = amount != null && Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null;
                    setDraft((current) => {
                      const dose_unit = current.dose_unit || "mg";
                      const next = { ...current, dose_value, dose_unit, dose: doseText(dose_value, dose_unit) };
                      return next.route === "IV Infusion / Drip" ? { ...next, ...syncInfusion(next) } : next;
                    });
                  }}
                  onUnit={(value) => {
                    const dose_unit = value as MedicationOrder["dose_unit"];
                    setDraft((current) => {
                      const next = { ...current, dose_unit, dose: doseText(current.dose_value, dose_unit) };
                      return next.route === "IV Infusion / Drip" ? { ...next, ...syncInfusion(next) } : next;
                    });
                  }}
                />
                <FieldError message={problems.dose} />
              </div>
              <label className={`${label} mt-4`}>Frequency <span className="font-medium text-muted">(Optional)</span>
                <select className={field} disabled={locked} value={draft.frequency} onChange={(event) => setDraft((current) => ({ ...current, frequency: event.target.value }))}>
                  <option value="">Not specified</option>
                  {frequencies.map((frequency) => <option key={frequency} value={frequency}>{frequency}</option>)}
                </select>
              </label>
              <div className="mt-4">
                <span className={label}>Duration <span className="font-medium text-muted">(Optional)</span></span>
                <AmountWithUnit
                  amountLabel="Duration amount"
                  unitLabel="Duration unit"
                  amount={draft.duration_value}
                  unit={draft.duration_unit || "days"}
                  units={[{ value: "minutes", label: "Minute(s)" }, { value: "hours", label: "Hour(s)" }, { value: "days", label: "Day(s)" }]}
                  placeholder="Amount"
                  step={1}
                  disabled={locked}
                  invalid={false}
                  onAmount={(raw) => {
                    const amount = raw ? Number(raw) : null;
                    const duration_value = amount != null && Number.isInteger(amount) && amount > 0 ? amount : null;
                    setDraft((current) => {
                      const duration_unit = current.duration_unit || "days";
                      return { ...current, duration_value, duration_unit, duration: durationText(duration_value, duration_unit) };
                    });
                  }}
                  onUnit={(value) => {
                    const duration_unit = value as MedicationOrder["duration_unit"];
                    setDraft((current) => ({ ...current, duration_unit, duration: durationText(current.duration_value, duration_unit) }));
                  }}
                />
                {draft.route === "Inhalation / Nebulization" ? <span className="mt-1 block text-xs text-muted">{draft.duration_unit === "days" ? "A duration in days is charged as one session." : "Charged per started hour."}</span> : null}
                {infusion ? <span className="mt-1 block text-xs text-muted">This is the course of treatment. Infusion time is set on the right.</span> : null}
              </div>
              <label className={`${label} mt-4`}>Additional Instructions <span className="font-medium text-muted">(Optional)</span>
                <textarea className={`${field} min-h-24`} disabled={locked} maxLength={500} value={draft.instructions} placeholder="e.g. Give after meals, or as clinically indicated..." onChange={(event) => setDraft((current) => ({ ...current, instructions: event.target.value }))} />
              </label>
            </section>

            <section className="min-w-0 rounded-xl border border-line-soft p-4">
              <SectionHeading step="3" title="Administration Details" hint="Route, diluent, infusion and monitoring" />
              <label className={label}>Route of Administration <span className="text-danger">*</span>
                <select
                  className={control(problems.route)}
                  disabled={locked || !draft.medication_id}
                  value={draft.route}
                  onChange={(event) => {
                    const route = event.target.value;
                    setDraft((current) => {
                      const next = { ...current, route, ...(route === "IV Infusion / Drip" ? {} : clearedAdministration) };
                      return route === "IV Infusion / Drip" ? { ...next, ...syncInfusion(next) } : next;
                    });
                  }}
                >
                  <option value="">Choose a route</option>
                  {routeOptions(catalog, draft).map((route) => <option key={route} value={route}>{route}</option>)}
                </select>
                <FieldError message={problems.route} />
              </label>

              {infusion ? (
                <>
                  <label className={`${label} mt-4`}>Diluent Fluid <span className="font-medium text-muted">(Optional)</span>
                    <select
                      className={field}
                      disabled={locked}
                      value={draft.diluent_medication_id ?? ""}
                      onChange={(event) => setDraft((current) => ({ ...current, diluent_medication_id: event.target.value || null }))}
                    >
                      <option value="">Select diluent fluid</option>
                      {diluents.map((item) => (
                        <option key={item.id} value={item.id}>{[item.name, item.strength, item.dosage_form].filter((part) => part.trim()).join(" · ")}</option>
                      ))}
                    </select>
                    {draft.diluent_medication_id ? <span className="mt-1 block text-xs text-muted">This fluid is added to the order price.</span> : null}
                  </label>
                  <div className="mt-4">
                    <span className={label}>Diluent Volume <span className="font-medium text-muted">(Optional)</span></span>
                    <AmountWithUnit
                      amountLabel="Diluent volume"
                      unitLabel="Diluent volume unit"
                      amount={draft.diluent_volume_value}
                      unit="mL"
                      units={[{ value: "mL", label: "mL" }]}
                      placeholder="Volume"
                      step="any"
                      disabled={locked}
                      invalid={false}
                      onAmount={(raw) => {
                        const amount = raw ? Number(raw) : null;
                        const diluent_volume_value = amount != null && Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null;
                        setDraft((current) => {
                          const next = { ...current, diluent_volume_value };
                          return { ...next, ...syncInfusion(next) };
                        });
                      }}
                      onUnit={() => undefined}
                    />
                  </div>
                  <div className="mt-4 rounded-lg bg-panel px-3 py-2 text-xs text-ink">
                    <p className="font-semibold">Automatic Calculation Rule</p>
                    <p className="mt-0.5">The system will use the Diluent Volume if entered; otherwise it will use the Prescribed Volume to calculate the infusion duration and rate.</p>
                  </div>
                  <div className="mt-4">
                    <span className={label}>Infusion Duration {durationLocked ? null : <span className="text-danger">*</span>}</span>
                    <AmountWithUnit
                      amountLabel="Infusion duration"
                      unitLabel="Infusion duration unit"
                      amount={durationInMinutes
                        ? (draft.infusion_duration_value == null ? null : Math.round(draft.infusion_duration_value * 60))
                        : draft.infusion_duration_value}
                      unit={durationInMinutes ? "minutes" : "hours"}
                      units={[{ value: "hours", label: "Hour(s)" }, { value: "minutes", label: "Minute(s)" }]}
                      placeholder={durationInMinutes ? "Minutes" : "Hours"}
                      step="any"
                      disabled={durationLocked}
                      invalid={Boolean(problems.infusion) && !durationLocked}
                      onAmount={(raw) => {
                        const amount = raw ? Number(raw) : null;
                        const valid = amount != null && Number.isFinite(amount) && amount > 0;
                        // Stored in hours either way, so pricing and the rate calculation stay unchanged.
                        const infusion_duration_value = !valid ? null : durationInMinutes ? Math.round((amount / 60) * 10000) / 10000 : Math.round(amount * 100) / 100;
                        setDraft((current) => {
                          const next = { ...current, infusion_duration_value, infusion_input: "duration" as const };
                          return { ...next, ...syncInfusion(next, "duration") };
                        });
                      }}
                      onUnit={(value) => setDraft((current) => ({ ...current, infusion_duration_unit: value === "minutes" ? "minutes" : "hours" }))}
                    />
                    {durationLocked ? <p className="mt-1 text-xs text-muted">Calculated automatically from selected volume and infusion rate.</p> : null}
                  </div>
                  <div className="my-2 flex justify-center">
                    <button
                      type="button"
                      className="inline-grid size-9 place-items-center rounded-lg border border-line-strong text-blue hover:bg-panel"
                      aria-label="Swap which value is calculated"
                      disabled={locked}
                      onClick={() => setDraft((current) => {
                        const infusion_input = current.infusion_input === "rate" ? "duration" as const : "rate" as const;
                        return { ...current, infusion_input, ...syncInfusion({ ...current, infusion_input }, infusion_input) };
                      })}
                    >
                      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M8 7V19M8 19l-3-3M8 19l3-3M16 17V5M16 5l-3 3M16 5l3 3" /></svg>
                    </button>
                  </div>
                  <div>
                    <span className={label}>Infusion Rate {rateLocked ? null : <span className="text-danger">*</span>}</span>
                    <AmountWithUnit
                      amountLabel="Infusion rate"
                      unitLabel="Infusion rate unit"
                      amount={draft.flow_rate_value}
                      unit={draft.flow_rate_unit}
                      units={flowRateUnits.map((unit) => ({ value: unit, label: unit }))}
                      unitPlaceholder="Unit"
                      placeholder="Rate"
                      step="any"
                      disabled={rateLocked}
                      invalid={Boolean(problems.infusion) && !rateLocked}
                      onAmount={(raw) => {
                        const amount = raw ? Number(raw) : null;
                        const flow_rate_value = amount != null && Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null;
                        setDraft((current) => {
                          const flow_rate_unit = current.flow_rate_unit || "mL/hr";
                          const next = { ...current, flow_rate_value, flow_rate_unit, flow_rate: flowRateText(flow_rate_value, flow_rate_unit), infusion_input: "rate" as const };
                          return { ...next, ...syncInfusion(next, "rate") };
                        });
                      }}
                      onUnit={(value) => {
                        const flow_rate_unit = value as MedicationOrder["flow_rate_unit"];
                        setDraft((current) => {
                          const next = { ...current, flow_rate_unit, flow_rate: flowRateText(current.flow_rate_value, flow_rate_unit), infusion_input: "rate" as const };
                          return { ...next, ...syncInfusion(next, "rate") };
                        });
                      }}
                    />
                    {rateLocked ? <p className="mt-1 text-xs text-muted">Calculated automatically from selected volume and infusion duration.</p> : null}
                  </div>
                  <FieldError message={problems.infusion} />
                  <p className="mt-1 text-xs text-muted">I.V. infusion is charged once for this order.</p>
                  {monitors ? (
                    <div className="mt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className={label}>Monitoring Duration <span className="text-danger">*</span></span>
                        <label className={`inline-flex items-center gap-2 text-sm font-medium text-ink ${locked ? "opacity-60" : "cursor-pointer"}`}>
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-[var(--color-blue)]"
                            disabled={locked}
                            checked={draft.monitoring_duration_value === 0}
                            onChange={(event) => setDraft((current) => ({
                              ...current,
                              monitoring_duration_value: event.target.checked ? 0 : null,
                              monitoring_duration_unit: current.monitoring_duration_unit || "hours",
                            }))}
                          />
                          No monitoring needed
                        </label>
                      </div>
                      {draft.monitoring_duration_value === 0 ? (
                        <p className="mt-1 rounded-lg border border-line-soft bg-surface-2 px-3 py-2 text-sm text-muted-strong">
                          No monitoring after this medication. It isn't charged and nursing won't be asked to monitor the patient for it.
                        </p>
                      ) : (
                      <AmountWithUnit
                        amountLabel="Monitoring duration"
                        unitLabel="Monitoring duration unit"
                        amount={draft.monitoring_duration_value}
                        unit={draft.monitoring_duration_unit || "hours"}
                        units={[{ value: "minutes", label: "Minute(s)" }, { value: "hours", label: "Hour(s)" }]}
                        placeholder="Time"
                        step="any"
                        disabled={locked}
                        invalid={Boolean(problems.monitoring)}
                        onAmount={(raw) => {
                          const amount = raw ? Number(raw) : null;
                          const monitoring_duration_value = amount != null && Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) / 100 : null;
                          setDraft((current) => ({ ...current, monitoring_duration_value, monitoring_duration_unit: current.monitoring_duration_unit || "hours" }));
                        }}
                        onUnit={(value) => setDraft((current) => ({ ...current, monitoring_duration_unit: value as MedicationOrder["monitoring_duration_unit"] }))}
                      />
                      )}
                      <FieldError message={problems.monitoring} />
                      {draft.monitoring_duration_value !== 0 ? <p className="mt-1 text-xs text-muted">Not needed? Tick “No monitoring needed” or enter 0.</p> : null}
                      {monitoringBilled != null ? <p className="mt-1 text-xs text-muted">{formatQuantity(monitoringBilled)} {monitoringBilled === 1 ? "hour is" : "hours are"} charged at the hourly rate.</p> : null}
                    </div>
                  ) : null}
                </>
              ) : null}

              <div className="mt-4 rounded-xl border border-line-soft bg-surface-2 p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">Administration charge</p>
                  {charges.length > 0 ? <p className="text-sm font-bold tabular-nums text-ink">{charges.some((charge) => charge.price == null) ? "Price not set" : chargesTotal(charges, nationality)}</p> : null}
                </div>
                {charges.length === 0 && alreadyCharged.length === 0 ? (
                  <p className="mt-1 text-sm text-muted">{draft.route ? "No administration charge for this route." : "Choose a route to see the charge."}</p>
                ) : (
                  <>
                    <ChargeItemList items={charges.map((charge) => ({ id: charge.id, name: charge.name, price: charge.price, quantity: charge.quantity || 1 }))} nationality={nationality} />
                    {alreadyCharged.length > 0 ? (
                      <ul className="mt-2 space-y-1">
                        {alreadyCharged.map((charge) => (
                          <li key={charge.id} className="flex justify-between gap-2 text-sm text-muted-strong">
                            <span>{charge.name}</span>
                            <span>Already charged once for this plan</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </>
                )}
              </div>
            </section>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line-soft px-5 py-4">
          <p className="min-w-0 flex-1 truncate text-sm text-muted-strong">
            {draft.medication ? <><span className="font-semibold text-ink">{draft.medication}</span> {prescriptionSummary(draft) ? ` · ${prescriptionSummary(draft)}` : ""}</> : "Nothing chosen yet"}
          </p>
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={onClose}>{locked ? "Close" : "Cancel"}</button>
            {locked ? null : <button type="submit" className={primary}>{existing ? "Save changes" : "Add Order"}</button>}
          </div>
        </div>
      </form>
    </div>
  );
}

function SectionHeading({ step, title, hint }: { step: string; title: string; hint: string }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-panel text-sm font-bold text-blue">{step}</span>
      <div>
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        <p className="text-xs text-muted">{hint}</p>
      </div>
    </div>
  );
}

function hourlyProcedure(item: { name: string; unit: string }) {
  return /per hour/i.test(`${item.name} ${item.unit}`);
}

function procedureDetailSummary(form: ProcedureFormDefinition | null, details: ProcedureDetails) {
  if (!form) return "";
  return procedureFields(form).flatMap((field) => {
    if (!field.summary || !procedureFieldActive(field, details)) return [];
    if (field.kind === "staff") {
      const person = readStaff(details, field.id);
      return person ? [`${field.label}: ${person.name}`] : [];
    }
    if (field.kind === "number") {
      const amount = details[field.id];
      return typeof amount === "number" ? [`${field.label}: ${amount}`] : [];
    }
    const text = readText(details, field.id);
    return text ? [`${field.label}: ${text}`] : [];
  }).join(" · ");
}

function procedureForBilling(item: ProcedureOrder, catalog: MedicalService[]) {
  const linked = Boolean(item.linked_medication_order_id);
  const shared = item.billing_scope === "plan";
  const form = !linked && !shared ? procedureFormById(catalog.find((service) => service.id === item.procedure_id)?.procedure_form) : null;
  if (!form) return item;
  const quantity = quantityForProcedureForm(form, item.details ?? {}, item.quantity);
  return quantity === item.quantity ? item : { ...item, quantity };
}

function procedureChargeItems(item: ProcedureOrder) {
  return [
    { id: item.id, name: item.name, price: item.price, quantity: item.quantity || 1 },
    ...procedureServiceCharges(item.details).map((service) => ({
      id: `${item.id}:${service.service_id}`,
      name: service.name,
      price: service.price,
      quantity: service.quantity,
    })),
  ];
}

function ProcedureChargePanel({ order, nationality }: { order: ProcedureOrder; nationality: string | null | undefined }) {
  const items = order.procedure_id || order.name ? procedureChargeItems(order) : [];
  const missingPrice = items.some((item) => item.price == null);
  return (
    <div className="mt-4 rounded-xl border border-line-soft bg-surface-2 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Charge</p>
        {items.length > 0 ? <p className="text-sm font-bold tabular-nums text-ink">{missingPrice ? "Price not set" : chargesTotal([order], nationality)}</p> : null}
      </div>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-muted">Choose a procedure to see the charge.</p>
      ) : (
        <ChargeItemList items={items} nationality={nationality} />
      )}
    </div>
  );
}

function ProcedureOrderRow({
  item,
  index,
  locked,
  nationality,
  services,
  source,
  onEdit,
  onRemove,
}: {
  item: ProcedureOrder;
  index: number;
  locked: boolean;
  nationality: string | null | undefined;
  services: MedicalService[];
  source: string;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const linked = Boolean(item.linked_medication_order_id);
  const shared = item.billing_scope === "plan";
  const hours = hourlyProcedure(item);
  const form = !linked && !shared ? procedureFormById(services.find((service) => service.id === item.procedure_id)?.procedure_form) : null;
  const details = item.details ?? {};
  const detailSummary = procedureDetailSummary(form, details);
  const quantitySummary = form?.quantity === "hidden"
    ? item.unit
    : [hours ? `${formatQuantity(item.quantity)} ${item.quantity === 1 ? "hour" : "hours"}` : `Quantity ${formatQuantity(item.quantity)}`, item.unit].filter((part) => part.trim()).join(" · ");
  const summary = detailSummary || quantitySummary;
  const billed = procedureForBilling(item, services);
  const chargeItems = procedureChargeItems(billed);
  const missingPrice = chargeItems.some((entry) => entry.price == null);
  return (
    <li className="rounded-xl border border-line bg-surface transition hover:border-line-strong">
      <div className="flex items-start gap-3 p-3 sm:p-4">
        <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-panel text-xs font-bold text-blue">{index + 1}</span>
        <div className="min-w-0 flex-1">
          <button type="button" className="w-full text-left" onClick={onEdit} aria-label={`${locked ? "View" : "Edit"} procedure ${index + 1}: ${item.name}`}>
            <p className="truncate text-base font-semibold text-ink">
              {item.name}
              {item.code ? <span className="ml-2 text-sm font-normal text-muted-strong">{item.code}</span> : null}
            </p>
            <p className="mt-0.5 text-sm text-muted-strong">{summary || "No details recorded yet"}</p>
            {item.notes ? <p className="mt-0.5 line-clamp-2 text-xs text-muted">{item.notes}</p> : null}
            {shared ? <p className="mt-1 text-xs font-medium text-blue">Charged once for this plan</p> : null}
            {linked ? <p className="mt-1 text-xs font-medium text-blue">Added with {source || "a medication order"}</p> : null}
          </button>
          {chargeItems.length > 0 ? <ChargeItemList compact items={chargeItems} nationality={nationality} /> : null}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <p className="text-right text-sm font-bold tabular-nums text-ink" title={chargeItems.map((entry) => `${entry.name} ${chargeSummary(entry, nationality)}`).join("\n")}>
            {missingPrice ? <span className="font-medium text-muted">Price not set</span> : chargesTotal([billed], nationality)}
          </p>
          <div className="flex items-center gap-2">
            <button type="button" className={`${secondary} h-9 px-3 py-0`} onClick={onEdit}>{locked ? "View" : "Edit"}</button>
            {locked || linked || shared ? null : <RemoveButton label="Remove procedure" onClick={onRemove} />}
          </div>
        </div>
      </div>
    </li>
  );
}

export function ProcedureOrderDialog({
  order,
  existing,
  locked,
  services,
  takenIds,
  source,
  nationality,
  token,
  onClose,
  onSave,
}: {
  order: ProcedureOrder;
  existing: boolean;
  locked: boolean;
  services: MedicalService[];
  takenIds: string[];
  source: string;
  nationality: string | null | undefined;
  token: string;
  onClose: () => void;
  onSave: (order: ProcedureOrder) => void;
}) {
  const [draft, setDraft] = useState(order);
  const [attempted, setAttempted] = useState(false);
  const [staff, setStaff] = useState<{ id: string; name: string; role: string }[]>([]);
  const [staffNote, setStaffNote] = useState("");
  const titleId = useId();
  const linked = Boolean(draft.linked_medication_order_id);
  const shared = draft.billing_scope === "plan";
  const selected = services.find((service) => service.id === draft.procedure_id);
  const activeForm = !linked && !shared ? procedureFormById(selected?.procedure_form) : null;
  const fields = activeForm ? procedureFields(activeForm) : [];
  const duplicate = Boolean(draft.procedure_id && !activeForm?.allowDuplicate && takenIds.includes(draft.procedure_id));
  const serviceError = attempted && !draft.procedure_id ? "Choose a procedure." : attempted && duplicate ? "This procedure is already on the visit. Edit that line instead." : "";
  const detailErrors = attempted && activeForm ? procedureDetailErrors(activeForm, draft.details ?? {}).errors : {};
  const detailSummary = procedureDetailSummary(activeForm, draft.details ?? {});
  const billedDraft = activeForm ? { ...draft, quantity: quantityForProcedureForm(activeForm, draft.details ?? {}, draft.quantity) } : draft;
  const needsStaff = fields.some((item) => item.kind === "staff");

  useEffect(() => {
    if (!needsStaff) return;
    api<{ id: string; name: string; role: string }[]>("/api/clinical-staff", {}, token)
      .then((rows) => {
        setStaff(rows);
        setStaffNote("");
      })
      .catch((caught) => setStaffNote(messageOf(caught)));
  }, [needsStaff, token]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  function chooseProcedure(procedureId: string) {
    const service = services.find((item) => item.id === procedureId);
    if (!service) return;
    setDraft((current) => {
      const previous = services.find((item) => item.id === current.procedure_id);
      const nextForm = procedureFormById(service.procedure_form);
      const previousForm = procedureFormById(previous?.procedure_form);
      return {
        ...current,
        procedure_id: service.id,
        name: service.name,
        code: service.code,
        unit: service.unit,
        price: servicePriceAmount(service, nationality),
        quantity: nextForm ? (nextForm.quantity === "hidden" ? 1 : current.quantity) : 1,
        details: nextForm && previousForm && nextForm.id === previousForm.id ? current.details ?? {} : {},
      };
    });
  }

  function writeDetail(field: ProcedureField, value: ProcedureDetails[string] | null) {
    setDraft((current) => {
      const details: ProcedureDetails = { ...(current.details ?? {}) };
      if (value == null || value === "") delete details[field.id];
      else details[field.id] = value;
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const other of fields) {
          if (other.kind !== "staff" || other.id === field.id) continue;
          const conflicts = (other.distinctFrom === field.id || field.distinctFrom === other.id) && readStaff(details, other.id)?.id === value.id;
          if (conflicts) delete details[other.id];
        }
      }
      for (const other of fields) {
        if (other.whenAssociated && !procedureFieldActive(other, details)) delete details[other.id];
      }
      return {
        ...current,
        details,
        quantity: activeForm ? quantityForProcedureForm(activeForm, details, field.setsQuantity ? 1 : current.quantity) : current.quantity,
      };
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    setAttempted(true);
    if (!draft.procedure_id || duplicate) return;
    if (draft.procedure_id && !selected && services.length === 0) return;
    if (activeForm) {
      const checked = procedureDetailErrors(activeForm, draft.details ?? {});
      if (Object.keys(checked.errors).length > 0) return;
      const note = checked.details.notes;
      onSave({
        ...draft,
        details: checked.details,
        notes: typeof note === "string" ? note : "",
        quantity: quantityForProcedureForm(activeForm, checked.details, draft.quantity),
      });
      return;
    }
    if (!linked && !shared) {
      onSave({ ...draft, details: {}, notes: "", quantity: 1 });
      return;
    }
    onSave({ ...draft, details: {} });
  }

  const procedurePicker = (
    <label className={label}>Procedure <span className="text-danger">*</span>
      <SearchSelect
        fixedMenu
        clearable={Boolean(activeForm?.selectionCard) && !locked && !linked && !shared}
        disabled={locked || linked || shared}
        invalid={Boolean(serviceError)}
        value={draft.procedure_id ?? ""}
        placeholder={services.length ? "Search and select procedure" : "No procedures yet"}
        options={services.map((service) => ({
          value: service.id,
          label: service.name,
          hint: `${service.code} · ${service.unit} · ${servicePriceLabel(service, nationality)}`,
          group: service.category,
        }))}
        onChange={(procedureId) => {
          if (!procedureId) {
            setDraft((current) => ({ ...current, procedure_id: null, name: "", code: "", unit: "", price: null, quantity: 1, details: {} }));
            return;
          }
          chooseProcedure(procedureId);
        }}
      />
      <FieldError message={serviceError} />
      {activeForm?.selectionCard && selected ? (
        <div className="mt-3 flex items-center gap-3 rounded-lg border border-line bg-panel/50 px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-ink">{selected.name}</p>
            <p className="truncate text-xs text-muted">{selected.code} · {selected.category}</p>
          </div>
          <p className="shrink-0 text-sm font-semibold tabular-nums text-ink">{servicePriceLabel(selected, nationality)}</p>
        </div>
      ) : null}
    </label>
  );

  const heading = locked
    ? (activeForm ? "Procedure / Intervention" : "Procedure")
    : existing
      ? (activeForm ? "Edit Procedure / Intervention" : "Edit procedure")
      : (activeForm ? "Add Procedure / Intervention" : "New procedure");
  const subtitle = shared
    ? "Charged once for this plan. The quantity stays 1."
    : linked
      ? `Added with ${source || "a medication order"}. The quantity follows that order.`
      : activeForm
        ? (activeForm.intro ?? "Choose the procedure, add clinical details and associated services. It will be added to the encounter and can be added to the invoice later.")
        : "Choose the procedure.";

  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-50 grid place-items-center bg-shell/45 p-4" role="presentation" onMouseDown={onClose}>
      <form
        className={`ui-fade flex max-h-[92vh] w-full flex-col overflow-hidden rounded-2xl bg-surface shadow-dialog ${activeForm ? "max-w-6xl" : "max-w-2xl"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        noValidate
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line-soft px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold text-ink">{heading}</h2>
            <p className="mt-0.5 text-sm text-muted">{subtitle}</p>
          </div>
          <button type="button" className="inline-grid size-9 shrink-0 place-items-center rounded-lg text-muted-strong transition hover:bg-surface-2 hover:text-ink" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {activeForm ? (
            <>
              <div className={`grid items-start gap-4 ${activeForm.sections.length > 1 ? "lg:grid-cols-3" : ""}`}>
                {activeForm.sections.map((section, index) => (
                  <section key={section.id} className="min-w-0 rounded-xl border border-line-soft bg-surface-2 p-4">
                    <h3 className="text-sm font-semibold text-blue">{section.title}</h3>
                    {index === 0 ? <div className="mt-4">{procedurePicker}</div> : null}
                    <div className="mt-4 grid gap-4">
                      {section.fields.map((item) => (
                        <ProcedureFormField
                          key={item.id}
                          field={item}
                          fields={fields}
                          details={draft.details ?? {}}
                          error={detailErrors[item.id] ?? ""}
                          locked={locked}
                          staff={staff}
                          staffNote={staffNote}
                          services={services}
                          procedureId={draft.procedure_id}
                          nationality={nationality}
                          onChange={(value) => writeDetail(item, value)}
                          onDiscard={item.whenAssociated ? () => {
                            const listField = fields.find((other) => other.kind === "associated-services");
                            if (!listField) return;
                            const kept = readServices(draft.details ?? {}, listField.id).filter((service) => !serviceMatches(service, item.whenAssociated!));
                            writeDetail(listField, kept.length > 0 ? kept : null);
                          } : undefined}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
              <ProcedureChargePanel order={billedDraft} nationality={nationality} />
            </>
          ) : (
            <>
              {procedurePicker}
              <ProcedureChargePanel order={billedDraft} nationality={nationality} />
            </>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-line-soft px-5 py-4">
          <p className="min-w-0 flex-1 truncate text-sm text-muted-strong">
            {draft.name ? <><span className="font-semibold text-ink">{draft.name}</span>{detailSummary ? ` · ${detailSummary}` : ""}</> : "Nothing chosen yet"}
          </p>
          <div className="flex gap-2">
            <button type="button" className={secondary} onClick={onClose}>{locked ? "Close" : "Cancel"}</button>
            {locked ? null : <button type="submit" className={primary}>{existing ? "Save changes" : "Add procedure"}</button>}
          </div>
        </div>
      </form>
    </div>
  );
}

function ProcedureFormField({
  field: item,
  fields,
  details,
  error,
  locked,
  staff,
  staffNote,
  services,
  procedureId,
  nationality,
  onChange,
  onDiscard,
}: {
  field: ProcedureField;
  fields: readonly ProcedureField[];
  details: ProcedureDetails;
  error: string;
  locked: boolean;
  staff: { id: string; name: string; role: string }[];
  staffNote: string;
  services: MedicalService[];
  procedureId: string | null;
  nationality: string | null | undefined;
  onChange: (value: ProcedureDetails[string] | null) => void;
  /** For a field that only exists because of an associated service: drop that service (e.g. no monitoring needed). */
  onDiscard?: () => void;
}) {
  const currency = nationality === "Egyptian" ? "EGP" : "EUR";
  if (!procedureFieldActive(item, details)) return null;
  const takenIds = fields.flatMap((other) => {
    if (other.kind !== "staff" || other.id === item.id) return [];
    const samePerson = other.distinctFrom === item.id || item.distinctFrom === other.id;
    const id = samePerson ? readStaff(details, other.id)?.id : undefined;
    return id ? [id] : [];
  });

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-2">
        <span className={label}>
          {item.label}{" "}
          {item.required ? <span className="text-danger">*</span> : <span className="font-medium text-muted">(optional)</span>}
        </span>
        {onDiscard && !locked ? (
          <button type="button" className="text-xs font-semibold text-blue hover:underline" onClick={onDiscard}>
            {/monitor/i.test(item.label) ? "No monitoring needed" : "Not needed"}
          </button>
        ) : null}
      </div>
      {item.kind === "staff" ? (
        <SearchSelect
          fixedMenu
          clearable={!item.required}
          disabled={locked}
          invalid={Boolean(error)}
          value={readStaff(details, item.id)?.id ?? ""}
          placeholder="Search and select"
          options={staff.filter((person) => !takenIds.includes(person.id)).map((person) => ({
            value: person.id,
            label: person.name,
            hint: person.role,
          }))}
          onChange={(id) => {
            const person = staff.find((entry) => entry.id === id);
            onChange(person ? { id: person.id, name: person.name } : null);
          }}
        />
      ) : null}
      {item.kind === "select" && (item.options?.length ?? 0) > 6 ? (
        <SearchSelect
          fixedMenu
          clearable={!item.required}
          disabled={locked}
          invalid={Boolean(error)}
          value={readText(details, item.id)}
          placeholder="Search and select"
          options={(item.options ?? []).map((option) => ({ value: option, label: option }))}
          onChange={(value) => onChange(value)}
        />
      ) : null}
      {item.kind === "select" && (item.options?.length ?? 0) <= 6 ? (
        <select
          className={`${field} ${error ? fieldInvalid : ""}`}
          disabled={locked}
          value={readText(details, item.id)}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Select</option>
          {(item.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      ) : null}
      {item.kind === "number" ? (
        <input
          className={`${field} ${error ? fieldInvalid : ""}`}
          disabled={locked}
          inputMode={item.step != null && Number.isInteger(item.step) ? "numeric" : "decimal"}
          max={item.max}
          min={item.min}
          step={item.step ?? "any"}
          type="number"
          value={typeof details[item.id] === "number" ? String(details[item.id]) : ""}
          onChange={(event) => {
            const raw = event.target.value.trim();
            const wholeNumber = item.step != null && Number.isInteger(item.step);
            if (wholeNumber && raw !== "" && !/^\d+$/.test(raw)) return;
            if (!raw) onChange(null);
            else {
              const amount = Number(raw);
              onChange(Number.isFinite(amount) ? amount : null);
            }
          }}
        />
      ) : null}
      {item.kind === "text" ? (
        <input
          className={`${field} ${error ? fieldInvalid : ""}`}
          disabled={locked}
          maxLength={item.maxLength}
          value={readText(details, item.id)}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : null}
      {item.kind === "textarea" ? (
        <>
          <textarea
            className={`${field} min-h-28 ${error ? fieldInvalid : ""}`}
            disabled={locked}
            maxLength={item.maxLength}
            value={readText(details, item.id)}
            onChange={(event) => onChange(event.target.value)}
          />
          {item.maxLength ? <span className="mt-1 block text-right text-xs text-muted">{readText(details, item.id).length}/{item.maxLength}</span> : null}
        </>
      ) : null}
      {item.kind === "associated-services" ? (
        <AssociatedServicesField
          details={details}
          fieldId={item.id}
          locked={locked}
          services={services}
          procedureId={procedureId}
          nationality={nationality}
          currency={currency}
          onChange={onChange}
        />
      ) : null}
      {item.kind === "staff" && staffNote ? <span className="mt-1 block text-xs text-muted">{staffNote}</span> : null}
      <FieldError message={error} />
    </div>
  );
}

function AssociatedServicesField({
  details,
  fieldId,
  locked,
  services,
  procedureId,
  nationality,
  currency,
  onChange,
}: {
  details: ProcedureDetails;
  fieldId: string;
  locked: boolean;
  services: MedicalService[];
  procedureId: string | null;
  nationality: string | null | undefined;
  currency: string;
  onChange: (value: ProcedureServiceValue[] | null) => void;
}) {
  const chosen = readServices(details, fieldId);
  const available = services.filter((service) => service.id !== procedureId && !chosen.some((item) => item.service_id === service.id));
  return (
    <div>
      <SearchSelect
        fixedMenu
        disabled={locked || available.length === 0}
        value=""
        placeholder="Search for associated services (e.g. anesthesia, wound dressing)"
        options={available.map((service) => ({
          value: service.id,
          label: service.name,
          hint: `${service.code} · ${servicePriceLabel(service, nationality)}`,
          group: service.category,
        }))}
        onChange={(id) => {
          const service = services.find((item) => item.id === id);
          if (!service) return;
          onChange([...chosen, {
            service_id: service.id,
            name: service.name,
            code: service.code,
            price: servicePriceAmount(service, nationality),
          }]);
        }}
      />
      {chosen.length === 0 ? (
        <div className="mt-8 px-4 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-panel text-blue">
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M7 3h8l4 4v14H7z" /><path d="M15 3v4h4" /><path d="M12 11v6M9 14h6" /></svg>
          </span>
          <p className="mt-3 text-sm text-muted">No associated services added</p>
        </div>
      ) : (
        <>
          <div className="mt-4 flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-ink">Selected services ({chosen.length})</p>
            {locked ? null : (
              <button type="button" className="text-xs font-semibold text-blue" onClick={() => onChange(null)}>Clear all</button>
            )}
          </div>
          <ul className="mt-2 space-y-2">
          {chosen.map((service) => (
            <li key={service.service_id} className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink">{service.name}</p>
                <p className="text-xs text-muted">{service.code} · {associatedChargeLabel(service, quantityForAssociatedService(details, service), currency)}</p>
              </div>
              {locked ? null : (
                <button
                  type="button"
                  className="text-xs font-semibold text-danger"
                  onClick={() => onChange(chosen.filter((item) => item.service_id !== service.service_id))}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
          </ul>
        </>
      )}
    </div>
  );
}

function StepSaveBar({
  label,
  saving,
  onSave,
}: {
  label: string;
  saving: boolean;
  onSave: () => void;
}) {
  return (
    <div className="flex justify-end">
      <button type="button" className={primary} disabled={saving} onClick={onSave}>
        {saving ? "Saving…" : `Save ${label}`}
      </button>
    </div>
  );
}

function ChangedMark() {
  return (
    <span className="grid h-4 w-4 place-items-center rounded-full bg-warning text-white" title="Unsaved changes">
      <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 8v5" /><path d="M12 16h.01" /></svg>
      <span className="sr-only">Unsaved changes</span>
    </span>
  );
}

function SavedMark() {
  return (
    <span className="grid h-4 w-4 place-items-center rounded-full bg-success text-white" title="Saved">
      <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7" /></svg>
      <span className="sr-only">Saved</span>
    </span>
  );
}

export function encounterStepSaved(visitId: string) {
  return readSavedState(visitId).steps.length > 0;
}

function savedStepsKey(visitId: string) {
  return `encounter-saved-steps:${visitId}`;
}

function isEncounterTab(value: unknown): value is EncounterTab {
  return tabs.some((tab) => tab.id === value);
}

function readSavedState(visitId: string): { steps: EncounterTab[]; snapshots: Partial<Record<EncounterTab, string>> } {
  try {
    const raw = localStorage.getItem(savedStepsKey(visitId));
    if (!raw) return { steps: [], snapshots: {} };
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return { steps: parsed.filter(isEncounterTab), snapshots: {} };
    if (!parsed || typeof parsed !== "object") return { steps: [], snapshots: {} };
    const record = parsed as { steps?: unknown; snapshots?: unknown };
    const steps = Array.isArray(record.steps) ? record.steps.filter(isEncounterTab) : [];
    const snapshots: Partial<Record<EncounterTab, string>> = {};
    if (record.snapshots && typeof record.snapshots === "object") {
      for (const tab of tabs) {
        const value = (record.snapshots as Record<string, unknown>)[tab.id];
        if (typeof value === "string") snapshots[tab.id] = value;
      }
    }
    return { steps, snapshots };
  } catch {
    return { steps: [], snapshots: {} };
  }
}

function writeSavedState(visitId: string, steps: EncounterTab[], snapshots: Partial<Record<EncounterTab, string>>) {
  localStorage.setItem(savedStepsKey(visitId), JSON.stringify({ steps, snapshots }));
}

function formatBloodPressure(next: string, previous: string) {
  const digits = next.replace(/\D/g, "").slice(0, 6);
  if (!digits) return "";
  const systolicLength = digits[0] === "1" || digits[0] === "2" ? 3 : 2;
  if (digits.length < systolicLength) return digits;
  const removedSlash = previous.endsWith("/") && !next.includes("/") && digits.length === systolicLength;
  if (digits.length === systolicLength) return removedSlash ? digits : `${digits}/`;
  return `${digits.slice(0, systolicLength)}/${digits.slice(systolicLength, systolicLength + 3)}`;
}

function missingForStep(form: ClinicalEncounter, step: EncounterTab) {
  if (step === "history" && !form.chief_complaint.trim()) return "Enter the chief complaint.";
  if (step === "vitals") {
    if (form.temperature_c == null || Number.isNaN(form.temperature_c)) return "Enter the temperature.";
    if (form.pulse == null || Number.isNaN(form.pulse)) return "Enter the pulse.";
    if (form.respiratory_rate == null || Number.isNaN(form.respiratory_rate)) return "Enter the respiratory rate.";
    if (!/^\d{2,3}\/\d{2,3}$/.test(form.blood_pressure.trim())) return "Enter blood pressure as systolic/diastolic, for example 120/80.";
    if (form.spo2 == null || Number.isNaN(form.spo2)) return "Enter the oxygen saturation.";
  }
  if (step === "examination" && !form.examination.findings.trim()) return "Enter the examination findings.";
  if (step === "diagnosis") {
    if (!form.case_priority) return "Choose how critical this case is.";
    if (form.provisional_diagnoses.length === 0) return "Add at least one diagnosis.";
  }
  return null;
}

function stepSignature(form: ClinicalEncounter, step: EncounterTab) {
  if (step === "history") {
    return JSON.stringify({
      chief_complaint: form.chief_complaint,
      history_of_present_illness: form.history_of_present_illness,
      past_history: form.past_history,
      allergies: form.allergies,
      medications: form.medications,
    });
  }
  if (step === "vitals") {
    return JSON.stringify({
      temperature_c: form.temperature_c,
      pulse: form.pulse,
      respiratory_rate: form.respiratory_rate,
      blood_pressure: form.blood_pressure,
      spo2: form.spo2,
    });
  }
  if (step === "examination") return JSON.stringify(form.examination);
  if (step === "investigations") return JSON.stringify(form.investigations);
  if (step === "diagnosis") {
    return JSON.stringify({
      case_priority: form.case_priority,
      provisional_diagnoses: form.provisional_diagnoses,
      provisional_diagnosis: form.provisional_diagnosis,
    });
  }
  return JSON.stringify({
    medication_orders: form.medication_orders,
    procedure_orders: form.procedure_orders,
    patient_advices: form.patient_advices,
    management_plan: form.management_plan,
  });
}

function withoutIncompleteRows(form: ClinicalEncounter): ClinicalEncounter {
  return {
    ...form,
    medication_orders: form.medication_orders.filter((row) => row.medication.trim()),
    patient_advices: form.patient_advices.filter((row) => row.text.trim()),
  };
}

/** Temperature takes one decimal place; the other vitals take whole numbers only. */
function VitalField({ label: name, unit, value, alert, disabled, whole = false, onChange }: { label: string; unit: string; value: number | null; alert: boolean; disabled: boolean; whole?: boolean; onChange: (value: number | null) => void }) {
  // Keep the typed text so "37." can be entered on the way to "37.5".
  const [text, setText] = useState(value == null ? "" : String(value));
  useEffect(() => {
    setText((current) => (current !== "" && Number(current) === value ? current : value == null ? "" : String(value)));
  }, [value]);
  return (
    <label className={`text-sm font-medium ${alert ? "text-danger" : "text-muted-strong"}`}>{name}<span className="text-danger"> *</span>
      <span className="mt-1 flex items-center gap-2">
        <input
          className={`${field} ${alert ? "border-danger text-danger" : ""}`}
          inputMode={whole ? "numeric" : "decimal"}
          disabled={disabled}
          value={text}
          onChange={(event) => {
            const next = whole ? wholeInput(event.target.value) : decimalInput(event.target.value);
            setText(next);
            onChange(next === "" || next === "." ? null : Number(next));
          }}
        />
        <span className="shrink-0 text-xs text-muted">{unit}</span>
      </span>
    </label>
  );
}

function priorityClass(priority: "emergency" | "urgent" | "normal") {
  if (priority === "emergency") return "border-danger bg-danger-soft text-danger";
  if (priority === "urgent") return "border-warning bg-warning-soft text-warning";
  return "border-success bg-success-soft text-success";
}

function abnormal(kind: "temp" | "pulse" | "rr" | "spo2", raw: number | null) {
  if (raw == null || Number.isNaN(raw)) return false;
  if (kind === "temp") return raw >= 38;
  if (kind === "pulse") return raw >= 100;
  if (kind === "rr") return raw >= 22;
  return raw < 94;
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character] ?? character));
}

function PriorityStableIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <path d="M8.5 12.5l2.2 2.2 4.8-5.2" />
    </svg>
  );
}

function PriorityUrgentIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3.5l9 16H3l9-16z" />
      <path d="M12 10v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function PriorityEmergencyIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v4" />
      <path d="M12 17v4" />
      <path d="M4.9 6.5l2.8 2.8" />
      <path d="M16.3 14.7l2.8 2.8" />
      <path d="M3 12h4" />
      <path d="M17 12h4" />
      <path d="M4.9 17.5l2.8-2.8" />
      <path d="M16.3 9.3l2.8-2.8" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

function PrintIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9V3h12v6" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="7" rx="1" />
    </svg>
  );
}

function formatDay(value: string) {
  const date = new Date(value);
  return {
    day: date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
    time: date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }),
  };
}

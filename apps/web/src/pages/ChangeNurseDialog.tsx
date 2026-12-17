import { useEffect, useState } from "react";
import { api, type User } from "../api";
import { canAct } from "../access";
import { ConfirmDialog, SearchSelect, messageOf } from "./ui";

/** The visit whose nurse is being changed: what the dialog and the permission check need. */
export type NurseChangeTarget = {
  patient_id: string;
  visit_id: string;
  clinic_id: string;
  patient_name: string;
  status: string;
  assigned_nurse_id?: string | null;
  assigned_nurse_name?: string | null;
  assigned_doctor_id?: string | null;
  patient_added_by?: string | null;
};

const nurseChangeStatuses = ["waiting_for_investigation", "under_nursing_care"];

/**
 * Mirrors the server rule: while the patient waits for investigation or is under nursing care,
 * the assigned nurse, the assigned doctor, staff who may update the visit or triage, or an admin.
 * Another nurse's patient is never offered to a nurse.
 */
export function canChangeNurse(actor: User, target: NurseChangeTarget) {
  return nurseChangeStatuses.includes(target.status) && canUpdateNursing(actor, target);
}

/** Who may update this patient's nursing care (the server's assertNurseUpdate rule), whatever the status. */
export function canUpdateNursing(actor: User, target: NurseChangeTarget) {
  if (actor.type === "super-admin" || actor.type === "admin") return true;
  if (actor.role === "Doctor" && target.assigned_doctor_id === actor.id) return true;
  if (actor.role === "Nurse" && target.assigned_nurse_id && target.assigned_nurse_id !== actor.id) return false;
  const record = { ownerId: target.patient_added_by ?? actor.id, clinicId: target.clinic_id };
  return canAct(actor, "triage", "update", record) || canAct(actor, "visit", "update", record);
}

/** Popup that hands a patient over to another nurse of the clinic. */
export function ChangeNurseDialog({
  token,
  target,
  onClose,
  onChanged,
}: {
  token: string;
  target: NurseChangeTarget | null;
  onClose: () => void;
  /** Called after the change, with the new nurse's name. */
  onChanged: (nurseName: string) => void;
}) {
  const [nurses, setNurses] = useState<{ id: string; name: string }[] | null>(null);
  const [nurseId, setNurseId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    setNurseId("");
    setError(null);
    setNurses(null);
    api<{ items: { id: string; name: string }[] }>(`/api/clinics/${target.clinic_id}/nurses`, {}, token)
      .then((data) => {
        if (!cancelled) setNurses(data.items);
      })
      .catch((caught) => {
        if (cancelled) return;
        setNurses([]);
        setError(messageOf(caught));
      });
    return () => { cancelled = true; };
  }, [target, token]);

  const options = (nurses ?? []).filter((nurse) => nurse.id !== target?.assigned_nurse_id);

  async function save() {
    if (!target || !nurseId) return;
    setSaving(true);
    setError(null);
    try {
      const result = await api<{ assigned_nurse_name: string }>(
        `/api/patients/${target.patient_id}/visits/${target.visit_id}/nurse`,
        { method: "PATCH", body: JSON.stringify({ assigned_nurse_id: nurseId }) },
        token,
      );
      onChanged(result.assigned_nurse_name);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ConfirmDialog
      open={Boolean(target)}
      className="z-[80]"
      tone="primary"
      eyebrow="Change nurse"
      title={`Hand ${target?.patient_name ?? "this patient"} over to another nurse?`}
      body={target?.assigned_nurse_name
        ? `${target.assigned_nurse_name} is the nurse now. The nurse you choose takes over this patient's nursing care and is notified.`
        : "The nurse you choose takes over this patient's nursing care and is notified."}
      confirmLabel="Change nurse"
      cancelLabel="Cancel"
      pendingLabel="Saving…"
      pending={saving}
      error={error}
      confirmDisabled={!nurseId}
      onCancel={onClose}
      onConfirm={() => void save()}
      extra={(
        <label className="mt-4 block">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-strong">New nurse <span className="text-danger">*</span></span>
          <div className="mt-1.5">
            <SearchSelect
              fixedMenu
              value={nurseId}
              onChange={setNurseId}
              disabled={saving || nurses === null}
              placeholder={nurses === null ? "Loading nurses…" : "Choose a nurse"}
              options={options.map((nurse) => ({ value: nurse.id, label: nurse.name }))}
            />
          </div>
          {nurses !== null && options.length === 0 && !error
            ? <span className="mt-1.5 block text-xs text-muted">No other nurse works at this clinic.</span>
            : null}
        </label>
      )}
    />
  );
}

/** Small icon button for patient cards. */
export function ChangeNurseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line-strong bg-surface text-muted-strong transition hover:bg-surface-2 hover:text-ink"
      aria-label="Change nurse"
      title="Change nurse"
      onClick={onClick}
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="7.5" cy="6.5" r="2.75" />
        <path d="M2.5 16c0-2.75 2.25-4.5 5-4.5 1.2 0 2.3.33 3.15.9" />
        <path d="M13 11.5h5m0 0l-1.75-1.75M18 11.5l-1.75 1.75" />
        <path d="M18 16h-5m0 0l1.75-1.75M13 16l1.75 1.75" />
      </svg>
    </button>
  );
}

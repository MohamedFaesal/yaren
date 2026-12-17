import { useEffect, useState } from "react";
import { api } from "../api";
import { ConfirmDialog, messageOf } from "./ui";

/** How often monitoring readings may be due, in minutes. The server accepts only these. */
export const readingIntervals = [15, 30, 60, 120, 240] as const;

export const defaultReadingInterval = 60;

export function readingIntervalLabel(minutes: number) {
  return minutes < 60 ? `${minutes} min` : minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
}

/** Row of choices: 15 min · 30 min · 1 hour · 2 hours · 4 hours. */
export function ReadingIntervalPicker({
  value,
  onChange,
  disabled,
}: {
  value: number | null;
  onChange: (minutes: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Readings every">
      {readingIntervals.map((minutes) => {
        const selected = value === minutes;
        return (
          <button
            key={minutes}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:opacity-60 ${
              selected ? "border-blue bg-blue text-white" : "border-line-strong bg-surface text-ink hover:bg-surface-2"
            }`}
            onClick={() => onChange(minutes)}
          >
            {readingIntervalLabel(minutes)}
          </button>
        );
      })}
    </div>
  );
}

export type ReadingsTarget = {
  patient_id: string;
  visit_id: string;
  patient_name: string;
  monitoring_interval_minutes: number | null;
};

/** Popup that changes how often readings are due for a patient under monitoring. */
export function ReadingsFrequencyDialog({
  token,
  target,
  onClose,
  onChanged,
}: {
  token: string;
  target: ReadingsTarget | null;
  onClose: () => void;
  onChanged: (minutes: number) => void;
}) {
  const [minutes, setMinutes] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!target) return;
    setMinutes(target.monitoring_interval_minutes ?? defaultReadingInterval);
    setError(null);
  }, [target]);

  async function save() {
    if (!target || minutes == null) return;
    setSaving(true);
    setError(null);
    try {
      await api(
        `/api/patients/${target.patient_id}/visits/${target.visit_id}/monitoring/interval`,
        { method: "PATCH", body: JSON.stringify({ minutes }) },
        token,
      );
      onChanged(minutes);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  }

  const unchanged = minutes === target?.monitoring_interval_minutes;
  return (
    <ConfirmDialog
      open={Boolean(target)}
      className="z-[80]"
      tone="primary"
      eyebrow="Readings"
      title={`How often are readings due for ${target?.patient_name ?? "this patient"}?`}
      body="The nurse is reminded when readings are due, and the alarm sounds if they are late by the time set in Settings. The next readings are due this long after the latest ones."
      confirmLabel="Save"
      cancelLabel="Cancel"
      pendingLabel="Saving…"
      pending={saving}
      error={error}
      confirmDisabled={minutes == null || unchanged}
      onCancel={onClose}
      onConfirm={() => void save()}
      extra={(
        <div className="mt-4">
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-strong">Readings every</span>
          <ReadingIntervalPicker value={minutes} onChange={setMinutes} disabled={saving} />
        </div>
      )}
    />
  );
}

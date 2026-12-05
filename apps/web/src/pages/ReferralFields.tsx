import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, type HospitalOption, type TourismCity } from "../api";
import { useToast } from "../toast";
import { SearchSelect, field, fieldInvalid, label, messageOf, primary, secondary } from "./ui";

/** Active hospitals for the referral picker, with a way to add one that was just created. */
export function useHospitalOptions(token: string) {
  const [items, setItems] = useState<HospitalOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<{ items: HospitalOption[] }>("/api/hospitals/options", {}, token)
      .then((data) => {
        if (!cancelled) setItems(data.items);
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
  }, [token]);

  function add(option: HospitalOption) {
    setItems((current) => [...current.filter((item) => item.id !== option.id), option].sort((a, b) => a.name.localeCompare(b.name)));
  }

  return { items, loading, error, add };
}

/**
 * Hospital (+ optional reason) for a referral. Finish Encounter → Refer asks for the
 * hospital only; Close Encounter → Refer to a hospital also asks for the reason.
 */
export function ReferralFields({
  token,
  canCreateHospital,
  hospitalId,
  reason,
  hospitalError,
  reasonError,
  disabled,
  onHospitalChange,
  onReasonChange,
}: {
  token: string;
  canCreateHospital: boolean;
  hospitalId: string;
  /** Leave reason and onReasonChange out to ask for the hospital only. */
  reason?: string;
  hospitalError?: string | null;
  reasonError?: string | null;
  disabled?: boolean;
  onHospitalChange: (id: string, hospital: HospitalOption | null) => void;
  onReasonChange?: (value: string) => void;
}) {
  const hospitals = useHospitalOptions(token);
  const [adding, setAdding] = useState(false);
  const selected = hospitals.items.find((item) => item.id === hospitalId) ?? null;
  const empty = !hospitals.loading && hospitals.items.length === 0;

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <span className={label}>Refer to hospital <span className="text-danger">*</span></span>
          {canCreateHospital ? (
            <button type="button" className="text-xs font-semibold text-blue hover:underline disabled:opacity-50" disabled={disabled} onClick={() => setAdding(true)}>
              + Add new hospital
            </button>
          ) : null}
        </div>
        <div className="mt-1.5">
          <SearchSelect
            value={hospitalId}
            onChange={(value) => onHospitalChange(value, hospitals.items.find((item) => item.id === value) ?? null)}
            options={hospitals.items.map((item) => ({
              value: item.id,
              label: item.name,
              hint: [item.area ? `${item.city} · ${item.area}` : item.city, item.phone].filter(Boolean).join(" · "),
            }))}
            placeholder={hospitals.loading ? "Loading hospitals…" : empty ? "No hospitals yet" : "Search for a hospital"}
            disabled={disabled || hospitals.loading || empty}
            invalid={Boolean(hospitalError)}
            fixedMenu
            required
          />
        </div>
        {hospitalError ? <p className="mt-1 text-sm font-medium text-danger" role="alert">{hospitalError}</p> : null}
        {hospitals.error ? <p className="mt-1 text-sm text-danger">{hospitals.error}</p> : null}
        {empty ? (
          <p className="mt-2 text-xs text-muted">
            {canCreateHospital ? "No hospitals have been added yet. Use “+ Add new hospital”." : "No hospitals have been added yet. Ask an admin to add one under Network → Hospitals."}
          </p>
        ) : null}
        {selected ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-amaranth-line bg-amaranth-soft px-3 py-2 text-xs text-amaranth">
            <span className="font-semibold">{selected.name}</span>
            <span>{[selected.city, selected.area].filter(Boolean).join(", ")}</span>
            <a className="font-mono hover:underline" href={`tel:${selected.phone}`}>{selected.phone}</a>
            {selected.emergency_phone ? <a className="font-mono text-danger hover:underline" href={`tel:${selected.emergency_phone}`}>ER {selected.emergency_phone}</a> : null}
          </div>
        ) : null}
      </div>

      {onReasonChange ? (
      <label className="block">
        <span className={label}>Reason for referral <span className="text-danger">*</span></span>
        <textarea
          className={`${field} mt-1.5 min-h-24 resize-y ${reasonError ? fieldInvalid : ""}`}
          value={reason ?? ""}
          maxLength={1000}
          disabled={disabled}
          placeholder="Why the patient needs the hospital, e.g. suspected appendicitis, needs CT and surgical review"
          onChange={(event) => onReasonChange(event.target.value)}
        />
        <span className="mt-1 flex justify-between gap-2 text-[11px] text-muted">
          <span className={reasonError ? "font-medium text-danger" : ""}>{reasonError ?? "Shown on the visit and to the registrar."}</span>
          <span>{(reason ?? "").length}/1000</span>
        </span>
      </label>
      ) : null}

      {adding ? (
        <QuickAddHospitalDialog
          token={token}
          onClose={() => setAdding(false)}
          onCreated={(option) => {
            hospitals.add(option);
            onHospitalChange(option.id, option);
            setAdding(false);
          }}
        />
      ) : null}
    </div>
  );
}

function QuickAddHospitalDialog({
  token,
  onClose,
  onCreated,
}: {
  token: string;
  onClose: () => void;
  onCreated: (option: HospitalOption) => void;
}) {
  const toast = useToast();
  const [cities, setCities] = useState<TourismCity[]>([]);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  const [phone, setPhone] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const selectedCity = cities.find((item) => item.name === city);

  useEffect(() => {
    api<TourismCity[]>("/api/tourism/cities", {}, token).then(setCities).catch((caught) => setError(messageOf(caught)));
  }, [token]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !pending) {
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose, pending]);

  async function save() {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Enter the hospital name.";
    if (!city) next.city = "Choose a city.";
    if (!area) next.area = "Choose an area.";
    if (phone.trim().length < 3) next.phone = "Enter a phone number.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setPending(true);
    setError(null);
    try {
      const created = await api<{ id: string; name: string; phone: string; emergency_phone: string; location: { city: string; area: string } }>(
        "/api/hospitals",
        { method: "POST", body: JSON.stringify({ name, phone, emergency_phone: emergencyPhone, location: { city, area, lat: null, lng: null } }) },
        token,
      );
      toast.success("Hospital added", `${created.name} was added and selected.`);
      onCreated({
        id: created.id,
        name: created.name,
        city: created.location.city,
        area: created.location.area,
        phone: created.phone,
        emergency_phone: created.emergency_phone,
      });
    } catch (caught) {
      const message = messageOf(caught);
      const match = /^(\w+): (.+)$/.exec(message);
      if (match) setErrors({ [match[1]]: match[2] });
      else setError(message);
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <div className="triage-dialog-backdrop fixed inset-0 z-[100] grid place-items-center bg-shell/50 p-4 backdrop-blur-[2px]" role="presentation" onMouseDown={() => { if (!pending) onClose(); }}>
      <div
        className="triage-dialog-panel w-full max-w-md rounded-2xl bg-surface p-6 shadow-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-hospital-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="quick-hospital-title" className="text-lg font-bold text-ink">Add a hospital</h2>
        <p className="mt-1 text-sm text-muted-strong">It is added to Network → Hospitals and selected for this referral. Email, notes, and the map pin can be added there later.</p>
        <div className="mt-4 grid gap-3">
          <QuickField label="Name" error={errors.name}>
            <input className={`${field} ${errors.name ? fieldInvalid : ""}`} value={name} onChange={(event) => setName(event.target.value)} placeholder="El Gouna Hospital" maxLength={200} autoFocus disabled={pending} />
          </QuickField>
          <div className="grid gap-3 sm:grid-cols-2">
            <QuickField label="City" error={errors.city}>
              <SearchSelect
                value={city}
                onChange={(value) => { setCity(value); setArea(""); }}
                options={cities.map((item) => ({ value: item.name, label: item.name }))}
                placeholder="Search for a city"
                invalid={Boolean(errors.city)}
                disabled={pending}
                fixedMenu
              />
            </QuickField>
            <QuickField label="Area" error={errors.area}>
              <SearchSelect
                value={area}
                onChange={setArea}
                options={(selectedCity?.areas ?? []).map((item) => ({ value: item.name, label: item.name }))}
                placeholder={city ? "Search for an area" : "Choose a city first"}
                invalid={Boolean(errors.area)}
                disabled={pending || !city}
                fixedMenu
              />
            </QuickField>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <QuickField label="Phone" error={errors.phone}>
              <input className={`${field} ${errors.phone ? fieldInvalid : ""}`} type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+20 65 358 0012" maxLength={40} disabled={pending} />
            </QuickField>
            <QuickField label="Emergency phone" optional>
              <input className={field} type="tel" value={emergencyPhone} onChange={(event) => setEmergencyPhone(event.target.value)} placeholder="ER direct line" maxLength={40} disabled={pending} />
            </QuickField>
          </div>
        </div>
        {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={`${secondary} w-full sm:w-auto`} onClick={onClose} disabled={pending}>Cancel</button>
          <button type="button" className={`${primary} w-full sm:w-auto`} onClick={() => void save()} disabled={pending}>{pending ? "Adding…" : "Add and select"}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function QuickField({ label: text, error, optional, children }: { label: string; error?: string; optional?: boolean; children: ReactNode }) {
  return (
    <label className="block">
      <span className={label}>
        {text}
        {optional ? <span className="font-normal text-muted"> Optional</span> : <span className="text-danger"> *</span>}
      </span>
      <span className="mt-1.5 block">{children}</span>
      {error ? <span className="mt-1 block text-xs font-medium text-danger">{error}</span> : null}
    </label>
  );
}

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { api, type AppointmentItem, type Patient, type PatientVisit, type VisitDocument } from "../api";
import { useToast } from "../toast";
import {
  type VisitDocumentMeta,
  type VisitDocumentType,
  visitDocumentAccept,
  visitDocumentIssue,
  visitDocumentMeta,
  visitDocumentSizeLabel,
} from "../visitDocuments";
import { DocumentScanDialog } from "./DocumentScanDialog";
import { Field, RemoveButton, SearchSelect, field, messageOf, primary, secondary } from "./ui";

const contactOptions = [
  { value: "", label: "Not set" },
  { value: "phone", label: "Phone" },
  { value: "email", label: "Email" },
  { value: "whatsapp", label: "WhatsApp" },
];

const relationshipOptions = [
  { value: "", label: "Not set" },
  { value: "spouse", label: "Spouse" },
  { value: "girlfriend", label: "Girlfriend" },
  { value: "boyfriend", label: "Boyfriend" },
  { value: "son", label: "Son" },
  { value: "daughter", label: "Daughter" },
  { value: "father", label: "Father" },
  { value: "mother", label: "Mother" },
  { value: "cousin", label: "Cousin" },
  { value: "grandfather", label: "Grandfather" },
  { value: "grandmother", label: "Grandmother" },
];

export function AppointmentCheckInModal({
  token,
  item,
  onClose,
  onDone,
}: {
  token: string;
  item: AppointmentItem;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existingDocs, setExistingDocs] = useState<VisitDocument[]>([]);

  const [passport, setPassport] = useState("");
  const [phone, setPhone] = useState("");
  const [alternativePhone, setAlternativePhone] = useState("");
  const [email, setEmail] = useState("");
  const [homeAddress, setHomeAddress] = useState("");
  const [contact, setContact] = useState("");
  const [emergencyName, setEmergencyName] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [relationship, setRelationship] = useState("");
  const [room, setRoom] = useState("");
  const [checkin, setCheckin] = useState("");
  const [checkout, setCheckout] = useState("");
  const [documents, setDocuments] = useState<Partial<Record<VisitDocumentType, File | null>>>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const requiredDocuments = visitDocumentMeta.filter((entry) => entry.required);
  const optionalDocuments = visitDocumentMeta.filter((entry) => !entry.required);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api<Patient>(`/api/patients/${item.patient_id}`, {}, token),
      api<PatientVisit>(`/api/patients/${item.patient_id}/visits/${item.id}`, {}, token),
    ])
      .then(([patient, visit]) => {
        if (cancelled) return;
        setPassport(visit.passport_number || patient.identity_number || "");
        setPhone(patient.phone_number ?? "");
        setAlternativePhone(patient.alternative_phone_number ?? "");
        setEmail(patient.email ?? "");
        setHomeAddress(patient.home_address ?? "");
        setContact(visit.preferred_contact_method ?? "");
        setEmergencyName(visit.emergency_contact_name ?? "");
        setEmergencyPhone(visit.emergency_contact_phone ?? "");
        setRelationship(visit.emergency_contact_relationship ?? "");
        setRoom(visit.hotel_room_no ?? "");
        setCheckin(visit.hotel_checkin_date ?? "");
        setCheckout(visit.hotel_checkout_date ?? "");
        setExistingDocs(visit.documents ?? []);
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
  }, [item.id, item.patient_id, token]);

  function clearField(name: string) {
    setFieldErrors((current) => {
      if (!current[name]) return current;
      const next = { ...current };
      delete next[name];
      return next;
    });
  }

  function assignDocument(type: VisitDocumentType, file: File | null) {
    const key = `document_${type}`;
    if (file) {
      const issue = visitDocumentIssue(file);
      if (issue) {
        setFieldErrors((current) => ({ ...current, [key]: issue }));
        return;
      }
    }
    clearField(key);
    setDocuments((current) => ({ ...current, [type]: file }));
  }

  function hasDocument(type: VisitDocumentType) {
    if (documents[type]) return true;
    return existingDocs.some((doc) => doc.document_type === type);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const errors: Record<string, string> = {};
    if (!room.trim()) errors.hotel_room_no = "Enter the hotel room number";
    for (const entry of requiredDocuments) {
      if (!hasDocument(entry.type)) {
        errors[`document_${entry.type}`] = "Attach this required form";
      }
    }
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setPending(false);
      return;
    }

    try {
      for (const entry of visitDocumentMeta) {
        const file = documents[entry.type];
        if (!file) continue;
        const body = new FormData();
        body.append("file", file);
        await api(
          `/api/patients/${item.patient_id}/visits/${item.id}/documents/${entry.type}`,
          { method: "POST", body },
          token,
        );
      }

      await api(`/api/appointments/${item.id}/check-in`, {
        method: "POST",
        body: JSON.stringify({
          passport_number: passport.trim(),
          preferred_contact_method: contact,
          emergency_contact_name: emergencyName,
          emergency_contact_phone: emergencyPhone,
          emergency_contact_relationship: relationship,
          hotel_checkin_date: checkin,
          hotel_checkout_date: checkout,
          hotel_room_no: room.trim(),
          patient: {
            phone_number: phone,
            alternative_phone_number: alternativePhone,
            email,
            home_address: homeAddress,
          },
        }),
      }, token);

      toast.success("Patient checked in");
      onDone();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4">
      <form
        onSubmit={(event) => void onSubmit(event)}
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--menu-shadow)]"
      >
        <div className="border-b border-line px-5 py-4">
          <h2 className="text-lg font-semibold text-ink">Check in patient</h2>
          <p className="mt-1 text-sm text-muted">
            {item.patient_name} · {item.appointment_number ?? item.visit_number} · {item.professional_service_name ?? "Visit"}
          </p>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {error ? <p className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          {loading ? (
            <p className="py-10 text-center text-sm text-muted">Loading visit details…</p>
          ) : (
            <>
              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-ink">Contact information</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Passport / ID">
                    <input className={field} value={passport} onChange={(event) => setPassport(event.target.value)} placeholder="Optional" />
                  </Field>
                  <Field label="Preferred contact">
                    <SearchSelect value={contact} onChange={setContact} options={contactOptions} placeholder="Optional" fixedMenu />
                  </Field>
                  <Field label="Phone number">
                    <input className={field} value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="01012345678" />
                  </Field>
                  <Field label="Alternative phone">
                    <input className={field} value={alternativePhone} onChange={(event) => setAlternativePhone(event.target.value)} placeholder="Optional" />
                  </Field>
                  <Field label="Email">
                    <input className={field} type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Optional" />
                  </Field>
                  <Field label="Home address">
                    <input className={field} value={homeAddress} onChange={(event) => setHomeAddress(event.target.value)} placeholder="Optional" />
                  </Field>
                  <Field label="Emergency contact">
                    <input className={field} value={emergencyName} onChange={(event) => setEmergencyName(event.target.value)} placeholder="Optional" />
                  </Field>
                  <Field label="Emergency phone">
                    <input className={field} value={emergencyPhone} onChange={(event) => setEmergencyPhone(event.target.value)} placeholder="Optional" />
                  </Field>
                  <Field className="sm:col-span-2" label="Relationship">
                    <SearchSelect value={relationship} onChange={setRelationship} options={relationshipOptions} placeholder="Optional" fixedMenu />
                  </Field>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-ink">Hotel information</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Hotel room *" error={fieldErrors.hotel_room_no ?? null}>
                    <input
                      className={field}
                      value={room}
                      onChange={(event) => {
                        setRoom(event.target.value);
                        clearField("hotel_room_no");
                      }}
                      required
                    />
                  </Field>
                  <Field label="Clinic">
                    <input className={field} value={item.clinic_name} disabled />
                  </Field>
                  <Field label="Check-in date">
                    <input className={field} type="date" value={checkin} onChange={(event) => setCheckin(event.target.value)} />
                  </Field>
                  <Field label="Check-out date">
                    <input className={field} type="date" value={checkout} onChange={(event) => setCheckout(event.target.value)} />
                  </Field>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-ink">Consent & Privacy</h3>
                <p className="text-sm text-muted-strong">
                  PDF, JPEG, PNG, or WebP. Each file must be {visitDocumentSizeLabel} or smaller. Browse a file or scan it from the scanner.
                </p>
                <DocumentGroup
                  title="Required"
                  hint="Attach both forms before checking in."
                  items={requiredDocuments}
                  documents={documents}
                  existingDocs={existingDocs}
                  errorOf={(name) => fieldErrors[name] ?? null}
                  onPick={assignDocument}
                />
                <DocumentGroup
                  title="Optional"
                  hint="Add these if the patient brought them."
                  items={optionalDocuments}
                  documents={documents}
                  existingDocs={existingDocs}
                  errorOf={(name) => fieldErrors[name] ?? null}
                  onPick={assignDocument}
                />
              </section>
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-line px-5 py-4">
          <button type="button" className={secondary} onClick={onClose} disabled={pending}>Cancel</button>
          <button type="submit" className={`${primary} bg-success text-white hover:bg-success/90`} disabled={pending || loading}>
            {pending ? "Checking in…" : "Confirm check-in"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function DocumentGroup({
  title,
  hint,
  items,
  documents,
  existingDocs,
  errorOf,
  onPick,
}: {
  title: string;
  hint: string;
  items: VisitDocumentMeta[];
  documents: Partial<Record<VisitDocumentType, File | null>>;
  existingDocs: VisitDocument[];
  errorOf: (name: string) => string | null;
  onPick: (type: VisitDocumentType, file: File | null) => void;
}) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      <p className="mb-2 text-sm text-muted-strong">{hint}</p>
      <div className="space-y-2">
        {items.map((entry) => {
          const existing = existingDocs.find((doc) => doc.document_type === entry.type) ?? null;
          return (
            <DocumentDrop
              key={entry.type}
              item={entry}
              file={documents[entry.type] ?? null}
              existing={existing}
              error={errorOf(`document_${entry.type}`)}
              onPick={(file) => onPick(entry.type, file)}
              onClear={() => onPick(entry.type, null)}
            />
          );
        })}
      </div>
    </div>
  );
}

function DocumentDrop({
  item,
  file,
  existing,
  error,
  onPick,
  onClear,
}: {
  item: VisitDocumentMeta;
  file: File | null;
  existing: VisitDocument | null;
  error: string | null;
  onPick: (file: File) => void;
  onClear: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [scanning, setScanning] = useState(false);
  const attached = Boolean(file || existing);
  const tone = error
    ? "border-danger bg-danger-soft"
    : attached
      ? "border-line-strong bg-surface"
      : over
        ? "border-blue bg-panel"
        : "border-dashed border-line-strong bg-surface-2";

  return (
    <div
      className={`rounded-xl border px-3 py-3 transition-colors ${tone}`}
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const next = event.dataTransfer.files?.[0];
        if (next) onPick(next);
      }}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${attached ? "bg-success-soft text-success" : "bg-panel text-blue"}`}>
          {attached ? <CheckIcon /> : <FileIcon />}
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <p className="truncate text-sm font-semibold text-ink">{item.label}{item.required ? " *" : ""}</p>
          <p className="mt-0.5 truncate text-xs text-muted-strong">
            {file
              ? `${file.name} · ${formatFileSize(file.size)}`
              : existing
                ? `${existing.original_name} (on file)`
                : over
                  ? "Drop to attach"
                  : `Drop a PDF or image, up to ${visitDocumentSizeLabel}`}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {file ? <RemoveButton onClick={onClear} /> : null}
          <button type="button" className="rounded-lg bg-blue px-3 py-1.5 text-sm font-semibold text-white" onClick={() => setScanning(true)}>
            Scan
          </button>
          <button
            type="button"
            className="rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm font-semibold text-ink"
            onClick={() => inputRef.current?.click()}
          >
            {attached ? "Replace" : "Browse"}
          </button>
        </div>
      </div>
      {error ? <p className="mt-2 text-sm font-medium text-danger" role="alert">{error}</p> : null}
      <input
        ref={inputRef}
        className="sr-only"
        type="file"
        accept={visitDocumentAccept}
        onChange={(event) => {
          const next = event.target.files?.[0];
          if (next) onPick(next);
          event.currentTarget.value = "";
        }}
      />
      {scanning ? (
        <DocumentScanDialog
          title={item.label}
          onClose={() => setScanning(false)}
          onUse={(next) => {
            onPick(next);
            setScanning(false);
          }}
        />
      ) : null}
    </div>
  );
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

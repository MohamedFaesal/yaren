import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, type PatientDocument, type PatientDocumentType, type PatientDocuments, type VisitRecord } from "../api";
import { useToast } from "../toast";
import { DocumentScanDialog } from "./DocumentScanDialog";
import { ConfirmDialog, field, fieldInvalid, label, messageOf, primary, secondary } from "./ui";

const typeMeta: Record<PatientDocumentType, { label: string; tone: string; examples: string }> = {
  lab_result: { label: "Lab Result", tone: "bg-panel text-blue", examples: "CBC, CRP, external lab reports" },
  imaging: { label: "Imaging", tone: "bg-amaranth-soft text-amaranth", examples: "X-ray, ultrasound, CT, MRI" },
  clinical_photo: { label: "Clinical Photo", tone: "bg-success-soft text-success", examples: "Wound photos, skin lesions" },
  referral: { label: "Referral", tone: "bg-gold-soft text-ink", examples: "Referral letters" },
  consent: { label: "Consent", tone: "bg-surface-3 text-muted-strong", examples: "Consent forms" },
  medical_records: { label: "Medical Records", tone: "bg-panel-strong text-blue-strong", examples: "Previous medical reports" },
  insurance: { label: "Insurance", tone: "bg-warning-soft text-warning", examples: "Insurance card, approvals" },
  identification: { label: "Identification", tone: "bg-danger-soft text-danger", examples: "Passport, ID" },
  other: { label: "Other", tone: "bg-surface-2 text-ink", examples: "Anything else" },
};
const documentTypeOrder = Object.keys(typeMeta) as PatientDocumentType[];

type PendingFile = { file: File; source: "upload" | "scan" | "camera" };

/** Documents & Attachments inside the visit window: files people add to the patient's record. */
export function DocumentsSection({ token, record }: { token: string; record: VisitRecord }) {
  const toast = useToast();
  const visitNumber = record.visit.visit_number ?? "";
  const fileInput = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<PatientDocuments | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<"" | PatientDocumentType>("");
  const [scope, setScope] = useState<"" | "visit" | "patient">("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingFile | null>(null);
  const [editing, setEditing] = useState<PatientDocument | null>(null);
  const [removing, setRemoving] = useState<PatientDocument | null>(null);
  const [removeReason, setRemoveReason] = useState("");
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [camera, setCamera] = useState(false);

  function load(selectFirst = false) {
    api<PatientDocuments>(`/api/visits/by-number/${encodeURIComponent(visitNumber)}/documents`, {}, token)
      .then((next) => {
        setData(next);
        if (selectFirst || !next.items.some((item) => item.id === selectedId)) setSelectedId(next.items[0]?.id ?? null);
      })
      .catch((caught) => setError(messageOf(caught)));
  }
  useEffect(() => load(true), [token, visitNumber]);

  const items = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => {
      if (type && item.document_type !== type) return false;
      if (scope === "visit" && item.visit_id !== data?.visit_id) return false;
      if (scope === "patient" && item.visit_id) return false;
      const added = item.created_at.slice(0, 10);
      if (from && added < from) return false;
      if (to && added > to) return false;
      if (needle && !`${item.title} ${item.original_name} ${item.note}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [data, type, scope, from, to, query]);
  const selected = items.find((item) => item.id === selectedId) ?? items[0] ?? null;
  const canWrite = Boolean(data?.can_write);

  async function remove() {
    if (!removing) return;
    if (removeReason.trim().length < 3) {
      setRemoveError("Give a reason.");
      return;
    }
    setBusy(true);
    try {
      await api(`/api/documents/${removing.id}/remove`, { method: "POST", body: JSON.stringify({ reason: removeReason.trim() }) }, token);
      toast.success("Document removed", `${removing.title} is hidden and kept in the history.`);
      setRemoving(null);
      setRemoveReason("");
      load();
    } catch (caught) {
      setRemoveError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  if (error) return <p className="rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger">{error}</p>;
  if (!data) return <p className="py-16 text-center text-sm text-muted">Loading documents…</p>;

  const usedPercent = Math.min(100, Math.round((data.storage.used_bytes / data.storage.limit_bytes) * 100));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-bold text-ink"><span className="text-blue"><ClipGlyph /></span>Documents &amp; Attachments</h3>
        <div className="w-full rounded-xl border border-line bg-surface px-3 py-2 shadow-card sm:w-72" title="Document storage for this clinic">
          <p className="flex items-center justify-between text-sm font-semibold text-ink">
            <span>{mb(data.storage.used_bytes)} of {mb(data.storage.limit_bytes)} used</span>
            <span className="text-xs text-muted">{usedPercent}%</span>
          </p>
          <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-surface-3">
            <span className={`block h-full rounded-full ${usedPercent > 90 ? "bg-danger" : usedPercent > 75 ? "bg-warning" : "bg-blue"}`} style={{ width: `${Math.max(usedPercent, 1)}%` }} />
          </span>
        </div>
      </div>

      {canWrite ? (
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) setPending({ file, source: "upload" });
              event.target.value = "";
            }}
          />
          <button type="button" className={primary} onClick={() => fileInput.current?.click()}><PlusGlyph />Upload Document</button>
          <button type="button" className={secondary} onClick={() => setScanning(true)}><ScanGlyph />Scan Document</button>
          <button type="button" className={secondary} onClick={() => setCamera(true)}><CameraGlyph />Capture Photo</button>
        </div>
      ) : null}

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.4fr)]">
        <label className="block"><span className={label}>Document Type</span>
          <select className={`${field} mt-1`} value={type} onChange={(event) => setType(event.target.value as typeof type)}>
            <option value="">All Types</option>
            {documentTypeOrder.map((value) => <option key={value} value={value}>{typeMeta[value].label}</option>)}
          </select>
        </label>
        <label className="block"><span className={label}>Belongs to</span>
          <select className={`${field} mt-1`} value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}>
            <option value="">All of this patient</option>
            <option value="visit">This visit</option>
            <option value="patient">Patient record</option>
          </select>
        </label>
        <label className="block"><span className={label}>Date From</span><input className={`${field} mt-1`} type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label className="block"><span className={label}>Date To</span><input className={`${field} mt-1`} type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        <label className="block sm:col-span-2 xl:col-span-1"><span className={label}>Search</span><input className={`${field} mt-1`} value={query} placeholder="Search by name or note…" onChange={(event) => setQuery(event.target.value)} /></label>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start">
        <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          {items.length === 0 ? (
            <p className="px-4 py-14 text-center text-sm text-muted">{data.items.length === 0 ? "No documents yet. Upload, scan, or photograph one to add it to the patient’s record." : "No documents match these filters."}</p>
          ) : (
            <div>
              <table className="w-full table-fixed text-sm">
                <colgroup><col /><col className="w-32" /><col className="w-40" /><col className="w-16" /></colgroup>
                <thead className="bg-surface-2 text-left text-xs font-semibold text-muted-strong">
                  <tr>
                    <th className="px-3 py-2">Document Name</th>
                    <th className="px-3 py-2">Type</th>
                    <th className="px-3 py-2">Date Added</th>
                    <th className="px-3 py-2 text-right"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const active = selected?.id === item.id;
                    return (
                      <tr key={item.id} className={`cursor-pointer border-t border-line-soft ${active ? "bg-panel/70 shadow-[inset_3px_0_0_var(--color-blue)]" : "hover:bg-surface-2"}`} onClick={() => setSelectedId(item.id)}>
                        <td className="px-3 py-2.5">
                          <span className="flex items-center gap-2">
                            <FileBadge mime={item.mime_type} />
                            <span className="min-w-0">
                              <span className="block truncate font-semibold text-ink">{item.title}</span>
                              <span className="block truncate text-xs text-muted">
                                {item.visit_id ? (item.visit_id === data.visit_id ? "This visit" : `Visit ${item.visit_number}`) : "Patient record"}
                                {item.registration ? " · registration" : ""}
                              </span>
                            </span>
                          </span>
                        </td>
                        <td className="px-3 py-2.5"><span className={`inline-flex max-w-full truncate whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${typeMeta[item.document_type].tone}`}>{typeMeta[item.document_type].label}</span></td>
                        <td className="px-3 py-2.5">
                          <span className="block whitespace-nowrap text-ink">{formatWhen(item.created_at)}</span>
                          <span className="block truncate text-xs text-muted">by {item.uploaded_by_name}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right" onClick={(event) => event.stopPropagation()}>
                          <RowMenu
                            item={item}
                            canWrite={canWrite && !item.registration}
                            onPreview={() => setSelectedId(item.id)}
                            onEdit={() => setEditing(item)}
                            onRemove={() => { setRemoveReason(""); setRemoveError(null); setRemoving(item); }}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {selected ? <PreviewPanel item={selected} visitId={data.visit_id} /> : null}
      </div>

      {pending ? (
        <DetailsDialog
          title="Add document"
          initial={{ document_type: guessType(pending.file, pending.source), title: stripExtension(pending.file.name), document_date: "", note: "", visit_level: true }}
          file={pending.file}
          busy={busy}
          onCancel={() => setPending(null)}
          onSave={async (values) => {
            setBusy(true);
            try {
              const form = new FormData();
              form.append("document_type", values.document_type);
              form.append("title", values.title);
              if (values.document_date) form.append("document_date", values.document_date);
              form.append("note", values.note);
              form.append("visit_level", String(values.visit_level));
              form.append("source", pending.source);
              form.append("file", pending.file);
              const created = await api<{ id: string }>(`/api/visits/by-number/${encodeURIComponent(visitNumber)}/documents`, { method: "POST", body: form }, token);
              toast.success("Document added", values.title);
              setPending(null);
              setSelectedId(created.id);
              load();
            } catch (caught) {
              throw caught;
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}

      {editing ? (
        <DetailsDialog
          title="Edit document details"
          initial={{ document_type: editing.document_type, title: editing.title, document_date: editing.document_date ?? "", note: editing.note, visit_level: Boolean(editing.visit_id) }}
          linkHint={editing.visit_id && editing.visit_id !== data.visit_id ? `Linked to visit ${editing.visit_number}` : undefined}
          busy={busy}
          onCancel={() => setEditing(null)}
          onSave={async (values) => {
            setBusy(true);
            try {
              await api(`/api/documents/${editing.id}`, {
                method: "PATCH",
                body: JSON.stringify({
                  ...values,
                  document_date: values.document_date || null,
                  // Re-linking to a visit links it to the visit being viewed unless it already has one.
                  visit_number: values.visit_level && !editing.visit_id ? visitNumber : null,
                }),
              }, token);
              toast.success("Details saved", values.title);
              setEditing(null);
              load();
            } finally {
              setBusy(false);
            }
          }}
        />
      ) : null}

      {scanning ? (
        <DocumentScanDialog title="Scan a document" onClose={() => setScanning(false)} onUse={(file) => { setScanning(false); setPending({ file, source: "scan" }); }} />
      ) : null}
      {camera ? <CameraDialog onClose={() => setCamera(false)} onUse={(file) => { setCamera(false); setPending({ file, source: "camera" }); }} /> : null}

      <ConfirmDialog
        open={removing != null}
        className="z-[90]"
        eyebrow="Remove document"
        title={`Remove ${removing?.title ?? "this document"}?`}
        body="It will be hidden from the patient’s documents. The file and the reason are kept in the history."
        confirmLabel="Remove"
        cancelLabel="Cancel"
        pendingLabel="Removing…"
        pending={busy}
        error={removeError}
        reason={{ label: "Reason", value: removeReason, onChange: (value) => { setRemoveReason(value); setRemoveError(null); }, required: true, maxLength: 500 }}
        onCancel={() => setRemoving(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}

/* ───────────────────────── preview ───────────────────────── */

function PreviewPanel({ item, visitId }: { item: PatientDocument; visitId: string }) {
  const [zoom, setZoom] = useState(1);
  const isImage = item.mime_type.startsWith("image/");
  useEffect(() => setZoom(1), [item.id]);
  return (
    <aside className="space-y-3">
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
        <div className="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-2">
          <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-ink"><FileBadge mime={item.mime_type} /><span className="truncate">{item.original_name}</span></p>
          <div className="flex shrink-0 items-center gap-1">
            {isImage ? (
              <>
                <IconButton label="Zoom out" onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))}>−</IconButton>
                <span className="w-10 text-center text-xs tabular-nums text-muted-strong">{Math.round(zoom * 100)}%</span>
                <IconButton label="Zoom in" onClick={() => setZoom((value) => Math.min(3, value + 0.25))}>+</IconButton>
              </>
            ) : null}
            <a className="inline-grid h-8 w-8 place-items-center rounded-md border border-line text-muted-strong hover:text-blue" href={item.file_url} download={item.original_name} aria-label="Download" title="Download"><DownloadGlyph /></a>
            <a className="inline-grid h-8 w-8 place-items-center rounded-md border border-line text-muted-strong hover:text-blue" href={item.file_url} target="_blank" rel="noreferrer" aria-label="Open full screen" title="Open full screen"><ExpandGlyph /></a>
          </div>
        </div>
        <div className="h-80 overflow-auto bg-surface-3">
          {isImage
            ? <img src={item.file_url} alt={item.title} className="mx-auto origin-top transition-transform" style={{ transform: `scale(${zoom})`, maxWidth: "100%" }} />
            : <iframe key={item.id} title={item.title} src={item.file_url} className="h-full w-full" />}
        </div>
      </section>
      <section className="rounded-2xl border border-line bg-surface p-4 shadow-card">
        <h4 className="flex items-center gap-2 text-sm font-bold text-ink"><InfoGlyph />Document Details</h4>
        <dl className="mt-2 grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-muted-strong">Type</dt><dd><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${typeMeta[item.document_type].tone}`}>{typeMeta[item.document_type].label}</span></dd>
          <dt className="text-muted-strong">Belongs to</dt><dd className="text-ink">{item.visit_id ? (item.visit_id === visitId ? "This visit" : `Visit ${item.visit_number}`) : "Patient record"}</dd>
          <dt className="text-muted-strong">Size</dt><dd className="text-ink">{kb(item.size_bytes)}</dd>
          <dt className="text-muted-strong">Added By</dt><dd className="text-ink">{item.uploaded_by_name}{item.source !== "upload" ? <span className="text-muted"> · {item.source === "scan" ? "scanned" : "photographed"}</span> : null}</dd>
          <dt className="text-muted-strong">Date Added</dt><dd className="text-ink">{formatWhen(item.created_at)}</dd>
          <dt className="text-muted-strong">Document Date</dt><dd className="text-ink">{item.document_date ? formatDate(item.document_date) : "—"}</dd>
          {item.updated_by_name && item.updated_at !== item.created_at ? (<><dt className="text-muted-strong">Last Edited</dt><dd className="text-ink">{item.updated_by_name}, {formatWhen(item.updated_at)}</dd></>) : null}
          <dt className="text-muted-strong">Note</dt><dd className={item.note ? "text-ink" : "text-muted"}>{item.note || "—"}</dd>
        </dl>
      </section>
    </aside>
  );
}

function RowMenu({ item, canWrite, onPreview, onEdit, onRemove }: { item: PatientDocument; canWrite: boolean; onPreview: () => void; onEdit: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="relative inline-block text-left" ref={root}>
      <button type="button" className="inline-grid h-8 w-9 place-items-center rounded-lg border border-line text-lg leading-none text-muted-strong hover:border-blue hover:text-blue" aria-label={`Actions for ${item.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>…</button>
      {open ? (
        <div className="ui-pop absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-[var(--menu-shadow)]" role="menu">
          <MenuItem onClick={() => { setOpen(false); onPreview(); }}>Preview</MenuItem>
          <a role="menuitem" className="block px-3 py-2 text-sm text-ink hover:bg-panel" href={item.file_url} download={item.original_name} onClick={() => setOpen(false)}>Download</a>
          {canWrite ? <MenuItem onClick={() => { setOpen(false); onEdit(); }}>Edit details</MenuItem> : null}
          {canWrite ? <MenuItem danger onClick={() => { setOpen(false); onRemove(); }}>Remove</MenuItem> : null}
          {item.registration ? <p className="border-t border-line-soft px-3 py-2 text-[11px] leading-4 text-muted">Registration forms are replaced from the visit page.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/* ───────────────────────── dialogs ───────────────────────── */

type DetailsValues = { document_type: PatientDocumentType | ""; title: string; document_date: string; note: string; visit_level: boolean };

function DetailsDialog({
  title,
  initial,
  file,
  linkHint,
  busy,
  onCancel,
  onSave,
}: {
  title: string;
  initial: DetailsValues;
  file?: File;
  linkHint?: string;
  busy: boolean;
  onCancel: () => void;
  onSave: (values: DetailsValues & { document_type: PatientDocumentType }) => Promise<void>;
}) {
  const [values, setValues] = useState<DetailsValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const tooLarge = file ? file.size > 10 * 1024 * 1024 : false;

  async function submit() {
    const next: Record<string, string> = {};
    if (!values.document_type) next.document_type = "Choose the document type.";
    if (!values.title.trim()) next.title = "Enter a document name.";
    setErrors(next);
    if (Object.keys(next).length || tooLarge) return;
    setError(null);
    try {
      await onSave({ ...values, title: values.title.trim(), note: values.note.trim(), document_type: values.document_type as PatientDocumentType });
    } catch (caught) {
      const message = messageOf(caught);
      const match = /^(\w+): (.+)$/.exec(message);
      if (match) setErrors({ [match[1]!]: match[2]! });
      else setError(message);
    }
  }

  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-[90] grid place-items-center bg-shell/50 p-3 backdrop-blur-[2px]" role="presentation" onMouseDown={() => { if (!busy) onCancel(); }}>
      <section className="triage-dialog-panel max-h-[calc(100dvh-1.5rem)] w-full max-w-lg overflow-y-auto rounded-2xl bg-surface p-5 shadow-dialog" role="dialog" aria-modal="true" aria-labelledby="doc-details-title" onMouseDown={(event) => event.stopPropagation()}>
        <h2 id="doc-details-title" className="text-lg font-bold text-ink">{title}</h2>
        {file ? (
          <div className="mt-3 flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 p-2.5">
            {preview ? <img src={preview} alt="" className="h-14 w-14 rounded-lg object-cover" /> : <FileBadge mime={file.type} large />}
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{file.name}</p>
              <p className={`text-xs ${tooLarge ? "font-semibold text-danger" : "text-muted"}`}>{kb(file.size)}{tooLarge ? " — larger than the 10 MB limit" : ""}</p>
            </div>
          </div>
        ) : null}
        <div className="mt-4 grid gap-3">
          <label className="block">
            <span className={label}>Document type <span className="text-danger">*</span></span>
            <select className={`${field} mt-1 ${errors.document_type ? fieldInvalid : ""}`} value={values.document_type} onChange={(event) => { setValues((current) => ({ ...current, document_type: event.target.value as PatientDocumentType })); setErrors({}); }}>
              <option value="">Choose a type</option>
              {documentTypeOrder.map((value) => <option key={value} value={value}>{typeMeta[value].label} — {typeMeta[value].examples}</option>)}
            </select>
            {errors.document_type ? <span className="mt-1 block text-xs font-medium text-danger">{errors.document_type}</span> : null}
          </label>
          <label className="block">
            <span className={label}>Document name <span className="text-danger">*</span></span>
            <input className={`${field} mt-1 ${errors.title ? fieldInvalid : ""}`} value={values.title} maxLength={200} onChange={(event) => { setValues((current) => ({ ...current, title: event.target.value })); setErrors({}); }} />
            {errors.title ? <span className="mt-1 block text-xs font-medium text-danger">{errors.title}</span> : null}
          </label>
          <label className="block">
            <span className={label}>Document date <span className="font-normal text-muted">Optional — when it was issued</span></span>
            <input className={`${field} mt-1`} type="date" value={values.document_date} onChange={(event) => setValues((current) => ({ ...current, document_date: event.target.value }))} />
          </label>
          <fieldset>
            <legend className={label}>Belongs to</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {[{ value: true, text: "This visit", hint: "Lab report, referral letter" }, { value: false, text: "Patient record", hint: "Passport, insurance card" }].map((option) => (
                <label key={String(option.value)} className={`cursor-pointer rounded-xl border px-3 py-2 ${values.visit_level === option.value ? "border-blue bg-panel" : "border-line hover:bg-surface-2"}`}>
                  <input type="radio" className="sr-only" checked={values.visit_level === option.value} onChange={() => setValues((current) => ({ ...current, visit_level: option.value }))} />
                  <span className="block text-sm font-semibold text-ink">{option.text}</span>
                  <span className="block text-xs text-muted">{option.hint}</span>
                </label>
              ))}
            </div>
            {linkHint && values.visit_level ? <p className="mt-1 text-xs text-muted">{linkHint}</p> : null}
          </fieldset>
          <label className="block">
            <span className={label}>Note <span className="font-normal text-muted">Optional</span></span>
            <textarea className={`${field} mt-1 min-h-20 resize-y`} value={values.note} maxLength={500} placeholder="e.g. CBC result – within normal limits" onChange={(event) => setValues((current) => ({ ...current, note: event.target.value }))} />
          </label>
        </div>
        {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={`${secondary} w-full sm:w-auto`} disabled={busy} onClick={onCancel}>Cancel</button>
          <button type="button" className={`${primary} w-full sm:w-auto`} disabled={busy || tooLarge} onClick={() => void submit()}>{busy ? "Saving…" : file ? "Add document" : "Save details"}</button>
        </div>
      </section>
    </div>
  );
}

/** Takes a photo with the device camera (wound photo, paper form) and hands it back as a JPEG. */
function CameraDialog({ onClose, onUse }: { onClose: () => void; onUse: (file: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shot, setShot] = useState<{ url: string; blob: Blob } | null>(null);
  const [facing, setFacing] = useState<"environment" | "user">("environment");

  useEffect(() => {
    let cancelled = false;
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("This browser cannot use the camera. Use Upload Document instead.");
      return;
    }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 } }, audio: false })
      .then((media) => {
        if (cancelled) { media.getTracks().forEach((track) => track.stop()); return; }
        stream.current = media;
        if (video.current) { video.current.srcObject = media; void video.current.play(); }
      })
      .catch(() => setError("Camera access was blocked or no camera was found. Allow camera access in the browser and try again."));
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((track) => track.stop());
      stream.current = null;
    };
  }, [facing]);

  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  function capture() {
    const el = video.current;
    if (!el || !el.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    canvas.getContext("2d")?.drawImage(el, 0, 0);
    canvas.toBlob((blob) => { if (blob) setShot({ url: URL.createObjectURL(blob), blob }); }, "image/jpeg", 0.9);
  }

  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-[90] grid place-items-center bg-shell/70 p-3" role="presentation" onMouseDown={onClose}>
      <section className="triage-dialog-panel w-full max-w-2xl overflow-hidden rounded-2xl bg-surface shadow-dialog" role="dialog" aria-modal="true" aria-label="Capture photo" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
          <h2 className="text-base font-bold text-ink">Capture photo</h2>
          <button type="button" className={`${secondary} h-8 px-3 py-0 text-xs`} onClick={() => setFacing((value) => (value === "environment" ? "user" : "environment"))} disabled={Boolean(shot)}>Switch camera</button>
        </div>
        <div className="grid aspect-video place-items-center bg-shell">
          {error ? <p className="px-6 text-center text-sm text-white">{error}</p>
            : shot ? <img src={shot.url} alt="Captured" className="max-h-full max-w-full object-contain" />
              : <video ref={video} className="max-h-full max-w-full" playsInline muted />}
        </div>
        <div className="flex justify-end gap-2 px-4 py-3">
          <button type="button" className={secondary} onClick={onClose}>Cancel</button>
          {shot ? (
            <>
              <button type="button" className={secondary} onClick={() => setShot(null)}>Retake</button>
              <button type="button" className={primary} onClick={() => onUse(new File([shot.blob], `Photo_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}.jpg`, { type: "image/jpeg" }))}>Use photo</button>
            </>
          ) : <button type="button" className={primary} disabled={Boolean(error)} onClick={capture}><CameraGlyph />Take photo</button>}
        </div>
      </section>
    </div>
  );
}

/* ───────────────────────── helpers ───────────────────────── */

function guessType(file: File, source: PendingFile["source"]): PatientDocumentType | "" {
  const name = file.name.toLowerCase();
  if (source === "camera") return "clinical_photo";
  if (/lab|cbc|crp|blood|urine/.test(name)) return "lab_result";
  if (/x-?ray|ultra|ct|mri|imag|scan/.test(name) && source !== "scan") return "imaging";
  if (/referr/.test(name)) return "referral";
  if (/consent|gdpr/.test(name)) return "consent";
  if (/passport|id[_ -]?card/.test(name)) return "identification";
  if (/insur/.test(name)) return "insurance";
  return "";
}

function stripExtension(name: string) {
  return name.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " ").trim() || "Document";
}

function mb(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function kb(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatWhen(value: string) {
  return new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function formatDate(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function FileBadge({ mime, large }: { mime: string; large?: boolean }) {
  const pdf = mime === "application/pdf";
  return (
    <span className={`grid shrink-0 place-items-center rounded-md font-bold ${large ? "h-14 w-14 text-xs" : "h-8 w-8 text-[9px]"} ${pdf ? "bg-danger-soft text-danger" : "bg-success-soft text-success"}`} aria-hidden="true">
      {pdf ? "PDF" : "IMG"}
    </span>
  );
}

function IconButton({ label: text, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="inline-grid h-8 w-8 place-items-center rounded-md border border-line text-base font-bold text-muted-strong hover:text-blue" aria-label={text} title={text} onClick={onClick}>{children}</button>;
}

function MenuItem({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: ReactNode }) {
  return <button type="button" role="menuitem" className={`block w-full px-3 py-2 text-left text-sm hover:bg-panel ${danger ? "text-danger" : "text-ink"}`} onClick={onClick}>{children}</button>;
}

function Glyph({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}
const ClipGlyph = () => <Glyph><path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7" /></Glyph>;
const PlusGlyph = () => <Glyph><path d="M12 5v14M5 12h14" /></Glyph>;
const ScanGlyph = () => <Glyph><path d="M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16M4 12h16" /></Glyph>;
const CameraGlyph = () => <Glyph><path d="M4 8h3l2-2.5h6L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></Glyph>;
const DownloadGlyph = () => <Glyph><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14" /></Glyph>;
const ExpandGlyph = () => <Glyph><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></Glyph>;
const InfoGlyph = () => <Glyph><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5M12 8h.01" /></Glyph>;

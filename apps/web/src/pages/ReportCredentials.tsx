import { useEffect, useRef, useState } from "react";
import { api, type ReportCredentials } from "../api";
import { useToast } from "../toast";
import { field, label, messageOf, primary, secondary } from "./ui";

/**
 * Specialty, syndicate number, and signature printed in the Medical Report footer.
 * Editable by the doctor themselves or anyone allowed to update the user.
 */
export function ReportCredentialsPanel({ token, userId, canEdit }: { token: string; userId: string; canEdit: boolean }) {
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const [saved, setSaved] = useState<ReportCredentials | null>(null);
  const [specialty, setSpecialty] = useState("");
  const [syndicate, setSyndicate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<"details" | "signature" | null>(null);

  useEffect(() => {
    api<ReportCredentials>(`/api/users/${userId}/credentials`, {}, token)
      .then((data) => {
        setSaved(data);
        setSpecialty(data.specialty);
        setSyndicate(data.syndicate_number);
      })
      .catch((caught) => setError(messageOf(caught)));
  }, [token, userId]);

  const dirty = saved != null && (specialty.trim() !== saved.specialty || syndicate.trim() !== saved.syndicate_number);

  async function saveDetails() {
    setPending("details");
    setError(null);
    try {
      const next = await api<ReportCredentials>(`/api/users/${userId}/credentials`, {
        method: "PATCH",
        body: JSON.stringify({ specialty, syndicate_number: syndicate }),
      }, token);
      setSaved(next);
      toast.success("Report details saved", "They appear on the next printed medical report.");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(null);
    }
  }

  async function uploadSignature(file: File) {
    setPending("signature");
    setError(null);
    const form = new FormData();
    form.append("file", file);
    try {
      const next = await api<ReportCredentials>(`/api/users/${userId}/signature`, { method: "POST", body: form }, token);
      setSaved(next);
      toast.success("Signature uploaded", "It is printed above the doctor’s name.");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(null);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function removeSignature() {
    setPending("signature");
    setError(null);
    try {
      const next = await api<ReportCredentials>(`/api/users/${userId}/signature`, { method: "DELETE" }, token);
      setSaved(next);
      toast.success("Signature removed", "Reports will print without a signature.");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(null);
    }
  }

  if (!saved && !error) return <p className="text-sm text-muted">Loading report details…</p>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-strong">Printed in the footer of every medical report this doctor signs.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className={label}>Specialty</span>
          <input className={`${field} mt-1`} value={specialty} maxLength={120} disabled={!canEdit || pending != null} placeholder="General Practitioner" onChange={(event) => setSpecialty(event.target.value)} />
        </label>
        <label className="block">
          <span className={label}>Medical syndicate number</span>
          <input className={`${field} mt-1`} value={syndicate} maxLength={60} disabled={!canEdit || pending != null} placeholder="278654" onChange={(event) => setSyndicate(event.target.value)} />
        </label>
      </div>
      {canEdit ? (
        <div className="flex justify-end">
          <button type="button" className={primary} disabled={!dirty || pending != null} onClick={() => void saveDetails()}>{pending === "details" ? "Saving…" : "Save report details"}</button>
        </div>
      ) : null}
      <div>
        <p className={label}>Signature</p>
        <div className="mt-1 flex flex-wrap items-center gap-3 rounded-xl border border-line-soft bg-surface-2/50 p-3">
          <div className="grid h-20 w-56 place-items-center rounded-lg border border-dashed border-line bg-white">
            {saved?.signature_url ? <img src={saved.signature_url} alt="Signature" className="max-h-16 max-w-52 object-contain" /> : <span className="text-xs text-muted">No signature yet</span>}
          </div>
          {canEdit ? (
            <div className="flex flex-wrap gap-2">
              <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadSignature(file); }} />
              <button type="button" className={secondary} disabled={pending != null} onClick={() => fileInput.current?.click()}>{pending === "signature" ? "Uploading…" : saved?.signature_url ? "Replace signature" : "Upload signature"}</button>
              {saved?.signature_url ? <button type="button" className={secondary} disabled={pending != null} onClick={() => void removeSignature()}>Remove</button> : null}
            </div>
          ) : null}
          <p className="w-full text-xs text-muted">PNG with a transparent or white background works best. Up to 1 MB. Stored privately.</p>
        </div>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

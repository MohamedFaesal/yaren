import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type Clinic, type Lab, type User } from "../api";
import { canAct } from "../access";
import { useToast } from "../toast";
import { Card, Field, Page, PlusIcon, Section, Summary, field, messageOf, primary, secondary, useFieldErrors } from "./ui";

export function LabFormPage({ token, actor }: { token: string; actor: User }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const fields = useFieldErrors();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [clinicIds, setClinicIds] = useState<string[]>([]);
  const [clinics, setClinics] = useState<Clinic[]>([]);
  const [addedBy, setAddedBy] = useState("");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const canWrite = id ? canAct(actor, "lab", "update", { ownerId }) : canAct(actor, "lab", "create");

  useEffect(() => {
    api<Clinic[]>("/api/clinics", {}, token).then(setClinics).catch((caught) => setError(messageOf(caught)));
  }, [token]);

  useEffect(() => {
    if (!id) return;
    api<Lab>(`/api/labs/${id}`, {}, token).then((lab) => {
      setName(lab.name);
      setPhone(lab.phone);
      setEmail(lab.email);
      setAddress(lab.address);
      setNotes(lab.notes);
      setIsActive(lab.is_active);
      setClinicIds(lab.clinics.map((clinic) => clinic.id));
      setAddedBy(lab.added_by_name);
      setOwnerId(lab.added_by);
    }).catch((caught) => setError(messageOf(caught)));
  }, [id, token]);

  function toggleClinic(clinicId: string) {
    setClinicIds((current) => current.includes(clinicId)
      ? current.filter((item) => item !== clinicId)
      : [...current, clinicId]);
  }

  return (
    <Page
      title={id ? "Edit laboratory" : "New laboratory"}
      description={id ? "Update laboratory details and linked clinics." : "Add a laboratory that clinics can send investigations to."}
      crumbs={id
        ? [{ label: "Laboratories", to: "/labs" }, { label: name || "Laboratory", to: `/labs/${id}` }, { label: "Edit" }]
        : [{ label: "Laboratories", to: "/labs" }, { label: "New laboratory" }]}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <form
            noValidate
            onSubmit={async (event) => {
              event.preventDefault();
              if (!canWrite) return;
              if (!fields.validateForm(event.currentTarget)) return;
              setError(null);
              setPending(true);
              const body = JSON.stringify({
                name,
                phone,
                email,
                address,
                notes,
                is_active: isActive,
                clinic_ids: clinicIds,
              });
              try {
                if (id) {
                  await api(`/api/labs/${id}`, { method: "PATCH", body }, token);
                  toast.success("Laboratory updated", `${name} was saved.`);
                  navigate(`/labs/${id}`);
                } else {
                  const created = await api<{ id: string }>("/api/labs", { method: "POST", body }, token);
                  toast.success("Laboratory added", `${name} can now receive investigations from linked clinics.`);
                  navigate(`/labs/${created.id}`);
                }
              } catch (caught) {
                const message = messageOf(caught);
                setError(message);
                fields.applyServerMessage(message);
              } finally {
                setPending(false);
              }
            }}
          >
            <Section index="1" title="Laboratory details" />
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Name" error={fields.errorOf("name")} className="sm:col-span-2">
                <input name="name" className={field} value={name} onChange={(event) => { setName(event.target.value); fields.clearField("name"); }} required maxLength={200} />
              </Field>
              <Field label="Phone" error={fields.errorOf("phone")}>
                <input name="phone" className={field} value={phone} onChange={(event) => { setPhone(event.target.value); fields.clearField("phone"); }} maxLength={40} />
              </Field>
              <Field label="Email" error={fields.errorOf("email")}>
                <input name="email" type="email" className={field} value={email} onChange={(event) => { setEmail(event.target.value); fields.clearField("email"); }} />
              </Field>
              <Field label="Address" error={fields.errorOf("address")} className="sm:col-span-2">
                <input name="address" className={field} value={address} onChange={(event) => { setAddress(event.target.value); fields.clearField("address"); }} maxLength={500} />
              </Field>
              <Field label="Notes" error={fields.errorOf("notes")} className="sm:col-span-2">
                <textarea name="notes" className={`${field} min-h-24`} value={notes} onChange={(event) => { setNotes(event.target.value); fields.clearField("notes"); }} maxLength={1000} />
              </Field>
              <label className="flex items-center gap-3 text-sm font-medium text-ink sm:col-span-2">
                <input type="checkbox" className="h-4 w-4 rounded border-line text-blue" checked={isActive} onChange={(event) => setIsActive(event.target.checked)} />
                Active — clinics can send investigations to this laboratory
              </label>
            </div>

            <div className="mt-8"><Section index="2" title="Linked clinics" /></div>
            <p className="mt-2 text-sm text-muted">Only linked clinics can send investigations to this laboratory.</p>
            <div className="mt-4 grid max-h-72 gap-2 overflow-y-auto rounded-xl border border-line-soft p-3">
              {clinics.length === 0 ? (
                <p className="px-2 py-6 text-center text-sm text-muted">No clinics available.</p>
              ) : clinics.map((clinic) => (
                <label key={clinic.id} className="flex cursor-pointer items-start gap-3 rounded-lg px-2 py-2 hover:bg-surface-2">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 rounded border-line text-blue"
                    checked={clinicIds.includes(clinic.id)}
                    onChange={() => toggleClinic(clinic.id)}
                  />
                  <span>
                    <span className="block text-sm font-semibold text-ink">{clinic.name}</span>
                    <span className="block text-xs text-muted">{clinic.hotel_name} · {clinic.city}</span>
                  </span>
                </label>
              ))}
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <Link to={id ? `/labs/${id}` : "/labs"} className={secondary}>Cancel</Link>
              <button type="submit" className={primary} disabled={!canWrite || pending}>
                <PlusIcon />
                {pending ? "Saving…" : id ? "Save laboratory" : "Add laboratory"}
              </button>
            </div>
          </form>
        </Card>
        <Summary
          title={name || "New laboratory"}
          lines={[
            phone || "Phone not set",
            email || "Email not set",
            `${clinicIds.length} clinic${clinicIds.length === 1 ? "" : "s"} linked`,
            isActive ? "Active" : "Inactive",
            id && addedBy ? `Added by ${addedBy}` : "Not saved yet",
          ]}
        />
      </div>
    </Page>
  );
}

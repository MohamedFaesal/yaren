import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, type Hospital, type TourismCity, type User } from "../api";
import { canAct } from "../access";
import { useToast } from "../toast";
import { MapPicker } from "./MapPicker";
import { Card, Field, Page, PlusIcon, SearchSelect, Section, Summary, field, messageOf, primary, secondary, useFieldErrors } from "./ui";

const egypt = { lat: 26.8, lng: 30.8 };

export function HospitalFormPage({ token, actor }: { token: string; actor: User }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const fields = useFieldErrors();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  const [lat, setLat] = useState<number | null>(null);
  const [lng, setLng] = useState<number | null>(null);
  const [cities, setCities] = useState<TourismCity[]>([]);
  const [addedBy, setAddedBy] = useState("");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const canWrite = id ? canAct(actor, "hospital", "update", { ownerId }) : canAct(actor, "hospital", "create");
  const selectedCity = cities.find((item) => item.name === city);
  const selectedArea = selectedCity?.areas.find((item) => item.name === area);
  const center = selectedArea ?? selectedCity ?? egypt;

  useEffect(() => {
    api<TourismCity[]>("/api/tourism/cities", {}, token).then(setCities).catch((caught) => setError(messageOf(caught)));
  }, [token]);

  useEffect(() => {
    if (!id) return;
    api<Hospital>(`/api/hospitals/${id}`, {}, token).then((hospital) => {
      setName(hospital.name);
      setPhone(hospital.phone);
      setEmergencyPhone(hospital.emergency_phone);
      setEmail(hospital.email);
      setNotes(hospital.notes);
      setIsActive(hospital.is_active);
      setCity(hospital.location.city);
      setArea(hospital.location.area);
      setLat(hospital.location.lat);
      setLng(hospital.location.lng);
      setAddedBy(hospital.added_by_name);
      setOwnerId(hospital.added_by);
    }).catch((caught) => setError(messageOf(caught)));
  }, [id, token]);

  return (
    <Page
      title={id ? "Edit hospital" : "New hospital"}
      description={id ? "Update the hospital details used when referring patients." : "Add a hospital that clinics can refer patients to."}
      crumbs={id
        ? [{ label: "Hospitals", to: "/hospitals" }, { label: name || "Hospital", to: `/hospitals/${id}` }, { label: "Edit" }]
        : [{ label: "Hospitals", to: "/hospitals" }, { label: "New hospital" }]}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <form
            noValidate
            onSubmit={async (event) => {
              event.preventDefault();
              if (!canWrite) return;
              const valid = fields.validateForm(event.currentTarget);
              const extras: Record<string, string> = {};
              if (!city) extras.city = "This field is required.";
              if (!area) extras.area = "This field is required.";
              if (Object.keys(extras).length) fields.setErrors((current) => ({ ...current, ...extras }));
              if (!valid || Object.keys(extras).length) return;
              setError(null);
              setPending(true);
              const body = JSON.stringify({
                name,
                phone,
                emergency_phone: emergencyPhone,
                email,
                notes,
                is_active: isActive,
                location: { city, area, lat, lng },
              });
              try {
                if (id) {
                  await api(`/api/hospitals/${id}`, { method: "PATCH", body }, token);
                  toast.success("Hospital updated", `${name} was saved.`);
                  navigate(`/hospitals/${id}`);
                } else {
                  const created = await api<{ id: string }>("/api/hospitals", { method: "POST", body }, token);
                  toast.success("Hospital added", `${name} can now be picked when referring a patient.`);
                  navigate(`/hospitals/${created.id}`);
                }
              } catch (caught) {
                const message = messageOf(caught);
                const mapped = fields.applyServerMessage(message);
                setError(Object.keys(mapped).length ? null : message);
                toast.error("Couldn't save hospital", message);
              } finally {
                setPending(false);
              }
            }}
          >
            <Section index="1" title="Hospital information" />
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Name" error={fields.errorOf("name")} className="md:col-span-2">
                <input className={field} name="name" value={name} onChange={(event) => { setName(event.target.value); fields.clearField("name"); }} placeholder="El Gouna Hospital" required maxLength={200} disabled={!canWrite} />
              </Field>
              <Field label="Phone" error={fields.errorOf("phone")}>
                <input className={field} name="phone" type="tel" value={phone} onChange={(event) => { setPhone(event.target.value); fields.clearField("phone"); }} placeholder="+20 65 358 0012" required maxLength={40} disabled={!canWrite} />
              </Field>
              <Field label={<>Emergency phone <span className="font-normal text-muted">Optional</span></>} error={fields.errorOf("emergency_phone")}>
                <input className={field} name="emergency_phone" type="tel" value={emergencyPhone} onChange={(event) => { setEmergencyPhone(event.target.value); fields.clearField("emergency_phone"); }} placeholder="ER direct line" maxLength={40} disabled={!canWrite} />
              </Field>
              <Field label={<>Email <span className="font-normal text-muted">Optional</span></>} error={fields.errorOf("email")} className="md:col-span-2">
                <input className={field} name="email" type="email" value={email} onChange={(event) => { setEmail(event.target.value); fields.clearField("email"); }} placeholder="referrals@hospital.com" disabled={!canWrite} />
              </Field>
              <Field label={<>Notes <span className="font-normal text-muted">Optional</span></>} error={fields.errorOf("notes")} className="md:col-span-2">
                <textarea className={`${field} min-h-24 resize-y`} name="notes" value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Departments, who to ask for, opening hours…" maxLength={1000} disabled={!canWrite} />
              </Field>
              <div className="md:col-span-2">
                <p className="block text-[13px] font-medium text-muted-strong">Status</p>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isActive}
                  disabled={!canWrite}
                  onClick={() => setIsActive((current) => !current)}
                  className="mt-1 inline-flex items-center gap-3 rounded-xl border border-line-soft px-3 py-2.5 text-left disabled:opacity-60"
                >
                  <span className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${isActive ? "bg-success" : "bg-line-strong"}`}>
                    <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-surface shadow transition-transform ${isActive ? "translate-x-5" : "translate-x-0.5"}`} />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold text-ink">{isActive ? "Active" : "Inactive"}</span>
                    <span className="block text-xs text-muted-strong">{isActive ? "Doctors can refer patients here" : "Hidden from new referrals; past referrals keep it"}</span>
                  </span>
                </button>
              </div>
            </div>

            <div className="mt-6"><Section index="2" title="Location" /></div>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="City" error={fields.errorOf("city")}>
                <SearchSelect
                  name="city"
                  value={city}
                  onChange={(value) => {
                    setCity(value);
                    setArea("");
                    fields.clearField("city");
                    fields.clearField("area");
                  }}
                  options={cities.map((item) => ({ value: item.name, label: item.name }))}
                  placeholder="Search for a city"
                  disabled={!canWrite}
                  required
                />
              </Field>
              <Field label="Area" error={fields.errorOf("area")}>
                <SearchSelect
                  name="area"
                  value={area}
                  onChange={(value) => { setArea(value); fields.clearField("area"); }}
                  options={(selectedCity?.areas ?? []).map((item) => ({ value: item.name, label: item.name }))}
                  placeholder={city ? "Search for an area" : "Choose a city first"}
                  disabled={!canWrite || !city}
                  required
                />
              </Field>
            </div>
            <div className="mt-4">
              <div className="flex items-baseline justify-between gap-2">
                <p className="block text-[13px] font-medium text-muted-strong">Map pin <span className="font-normal text-muted">Optional</span></p>
                {lat != null && lng != null && canWrite ? (
                  <button type="button" className="text-xs font-semibold text-blue hover:underline" onClick={() => { setLat(null); setLng(null); }}>Clear pin</button>
                ) : null}
              </div>
              <div className="mt-1">
                <MapPicker
                  lat={lat}
                  lng={lng}
                  center={center}
                  disabled={!canWrite}
                  onChange={(point) => {
                    setLat(point.lat);
                    setLng(point.lng);
                  }}
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <Link className={secondary} to={id ? `/hospitals/${id}` : "/hospitals"}>{id ? "Cancel" : "Back"}</Link>
              <button className={primary} disabled={!canWrite || pending}>{pending ? "Saving" : id ? "Save hospital" : <><PlusIcon />Add hospital</>}</button>
            </div>
          </form>
        </Card>
        <Summary
          title={name || "New hospital"}
          lines={[
            city && area ? `${city}, ${area}` : "Location not set",
            phone ? `Phone ${phone}` : "No phone yet",
            isActive ? "Available for referrals" : "Inactive: hidden from new referrals",
            addedBy || "You will be recorded as the person who added it",
          ]}
        />
      </div>
    </Page>
  );
}

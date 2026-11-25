import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, type Hospital, type TourismCity, type User } from "../api";
import { canAct } from "../access";
import { DataTable, Filters, IconAction, Page, PlusIcon, SearchSelect, field, label, messageOf, primary, th } from "./ui";

export function HospitalsPage({ token, actor }: { token: string; actor: User }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Hospital[]>([]);
  const [directory, setDirectory] = useState<TourismCity[]>([]);
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canCreate = canAct(actor, "hospital", "create");
  const cityOptions = directory.length > 0
    ? directory.map((item) => ({ value: item.name, label: item.name }))
    : [...new Set(rows.map((row) => row.location.city))].sort().map((item) => ({ value: item, label: item }));
  const needle = query.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    const haystack = `${row.name} ${row.location.city} ${row.location.area} ${row.phone} ${row.emergency_phone}`.toLowerCase();
    if (needle && !haystack.includes(needle)) return false;
    if (city && row.location.city !== city) return false;
    if (status === "active" && !row.is_active) return false;
    if (status === "inactive" && row.is_active) return false;
    return true;
  });

  useEffect(() => {
    Promise.all([
      api<Hospital[]>("/api/hospitals", {}, token).then(setRows),
      api<TourismCity[]>("/api/tourism/cities", {}, token).then(setDirectory),
    ])
      .catch((caught) => setError(messageOf(caught)))
      .finally(() => setLoading(false));
  }, [token]);

  return (
    <Page
      title="Hospitals"
      description="Hospitals that Yaren clinics refer patients to."
      crumbs={[{ label: "Directory" }, { label: "Hospitals" }]}
      action={canCreate ? <Link to="/hospitals/new" className={primary}><PlusIcon />Add hospital</Link> : null}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      <Filters>
        <label className={label}>Search<input className={field} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by hospital, city, area, or phone" /></label>
        <label className={label}>City<SearchSelect value={city} onChange={setCity} options={[{ value: "", label: "All cities" }, ...cityOptions]} placeholder="All cities" /></label>
        <label className={label}>Status
          <SearchSelect
            value={status}
            onChange={setStatus}
            options={[{ value: "", label: "All" }, { value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]}
            placeholder="All"
          />
        </label>
      </Filters>
      <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">{filtered.length} shown</p>
      <DataTable>
        <thead className="bg-surface-2">
          <tr>
            <th className={th}>Hospital</th>
            <th className={th}>Location</th>
            <th className={th}>Phone</th>
            <th className={th}>Referrals</th>
            <th className={th}>Status</th>
            <th className={th}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <tr>
              <td className="px-4 py-10 text-center text-sm text-muted" colSpan={6}>
                {loading ? "Loading hospitals…" : rows.length === 0 ? "No hospitals yet. Add the hospitals your clinics refer patients to." : "No hospitals match these filters."}
              </td>
            </tr>
          ) : filtered.map((row) => (
            <tr key={row.id} className={`cursor-pointer border-t border-line-soft hover:bg-surface-2 ${row.is_active ? "" : "opacity-70"}`} onClick={() => navigate(`/hospitals/${row.id}`)}>
              <td className="px-4 py-3">
                <span className="block font-semibold">{row.name}</span>
                {row.notes ? <span className="block max-w-72 truncate text-xs text-muted">{row.notes}</span> : null}
              </td>
              <td className="px-4 py-3">
                <span className="block">{row.location.city}</span>
                <span className="block text-xs text-muted">{row.location.area}</span>
              </td>
              <td className="px-4 py-3">
                <a className="block font-mono text-sm text-ink hover:text-blue" href={`tel:${row.phone}`} onClick={(event) => event.stopPropagation()}>{row.phone}</a>
                {row.emergency_phone ? <span className="block font-mono text-xs text-danger">ER {row.emergency_phone}</span> : null}
              </td>
              <td className="px-4 py-3 font-semibold tabular-nums">{row.referral_count}</td>
              <td className="px-4 py-3"><HospitalStatus active={row.is_active} /></td>
              <td className="px-4 py-3">
                <div className="flex gap-2" onClick={(event) => event.stopPropagation()}>
                  <IconAction kind="view" to={`/hospitals/${row.id}`} />
                  {canAct(actor, "hospital", "update", { ownerId: row.added_by }) ? <IconAction kind="edit" to={`/hospitals/${row.id}/edit`} /> : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </Page>
  );
}

export function HospitalStatus({ active }: { active: boolean }) {
  return active
    ? <span className="inline-flex rounded-full bg-success-soft px-2.5 py-1 text-xs font-semibold text-success">Active</span>
    : <span className="inline-flex rounded-full bg-surface-3 px-2.5 py-1 text-xs font-semibold text-muted-strong">Inactive</span>;
}

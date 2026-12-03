import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, type Lab, type User } from "../api";
import { canAct } from "../access";
import { DataTable, Filters, IconAction, Page, PlusIcon, SearchSelect, field, label, messageOf, primary, th } from "./ui";

export function LabsPage({ token, actor }: { token: string; actor: User }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<Lab[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const canCreate = canAct(actor, "lab", "create");
  const needle = query.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    const haystack = `${row.name} ${row.phone} ${row.email} ${row.address} ${row.clinics.map((c) => c.name).join(" ")}`.toLowerCase();
    if (needle && !haystack.includes(needle)) return false;
    if (status === "active" && !row.is_active) return false;
    if (status === "inactive" && row.is_active) return false;
    return true;
  });

  useEffect(() => {
    api<Lab[]>("/api/labs", {}, token)
      .then(setRows)
      .catch((caught) => setError(messageOf(caught)))
      .finally(() => setLoading(false));
  }, [token]);

  return (
    <Page
      title="Laboratories"
      description="Laboratories that clinics send investigations to."
      crumbs={[{ label: "Directory" }, { label: "Laboratories" }]}
      action={canCreate ? <Link to="/labs/new" className={primary}><PlusIcon />Add laboratory</Link> : null}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      <Filters>
        <label className={label}>Search<input className={field} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name, clinic, phone, or email" /></label>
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
            <th className={th}>Laboratory</th>
            <th className={th}>Clinics</th>
            <th className={th}>Staff</th>
            <th className={th}>Work</th>
            <th className={th}>Status</th>
            <th className={th}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {filtered.length === 0 ? (
            <tr>
              <td className="px-4 py-10 text-center text-sm text-muted" colSpan={6}>
                {loading ? "Loading laboratories…" : rows.length === 0 ? "No laboratories yet. Add labs that clinics can send investigations to." : "No laboratories match these filters."}
              </td>
            </tr>
          ) : filtered.map((row) => (
            <tr key={row.id} className={`cursor-pointer border-t border-line-soft hover:bg-surface-2 ${row.is_active ? "" : "opacity-70"}`} onClick={() => navigate(`/labs/${row.id}`)}>
              <td className="px-4 py-3">
                <span className="block font-semibold">{row.name}</span>
                {row.phone ? <span className="block font-mono text-xs text-muted">{row.phone}</span> : null}
              </td>
              <td className="px-4 py-3">
                <span className="block font-semibold tabular-nums">{row.clinic_count}</span>
                <span className="block max-w-56 truncate text-xs text-muted">{row.clinics.map((c) => c.name).join(", ") || "None"}</span>
              </td>
              <td className="px-4 py-3 font-semibold tabular-nums">{row.staff_count}</td>
              <td className="px-4 py-3 font-semibold tabular-nums">{row.work_count}</td>
              <td className="px-4 py-3"><LabStatus active={row.is_active} /></td>
              <td className="px-4 py-3">
                <div className="flex gap-2" onClick={(event) => event.stopPropagation()}>
                  <IconAction kind="view" to={`/labs/${row.id}`} />
                  {canAct(actor, "lab", "update", { ownerId: row.added_by }) ? <IconAction kind="edit" to={`/labs/${row.id}/edit`} /> : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </Page>
  );
}

export function LabStatus({ active }: { active: boolean }) {
  return active
    ? <span className="inline-flex rounded-full bg-success-soft px-2.5 py-1 text-xs font-semibold text-success">Active</span>
    : <span className="inline-flex rounded-full bg-surface-3 px-2.5 py-1 text-xs font-semibold text-muted-strong">Inactive</span>;
}

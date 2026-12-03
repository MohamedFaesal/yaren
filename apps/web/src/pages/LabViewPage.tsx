import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, type Lab, type User } from "../api";
import { canAct } from "../access";
import { useToast } from "../toast";
import { EntityActivityPanel } from "./EntityActivityPanel";
import { LabStatus } from "./LabsPage";
import { Card, ConfirmDialog, Detail, IconAction, Page, SearchSelect, Section, Summary, formatWhen, messageOf, primary, secondary } from "./ui";

export function LabViewPage({ token, actor }: { token: string; actor: User }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [lab, setLab] = useState<Lab | null>(null);
  const [staffCandidates, setStaffCandidates] = useState<User[]>([]);
  const [pickUserId, setPickUserId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [staffPending, setStaffPending] = useState(false);
  const [activityTotal, setActivityTotal] = useState<number | null>(null);
  const canWrite = canAct(actor, "lab", "update", { ownerId: lab?.added_by });
  const canDelete = canAct(actor, "lab", "delete", { ownerId: lab?.added_by });
  const canViewActivity = canAct(actor, "activity", "view");
  const tab = params.get("tab") === "activity" && canViewActivity ? "activity" : "details";

  const assignedIds = useMemo(() => new Set(lab?.staff.map((item) => item.id) ?? []), [lab]);
  const staffOptions = staffCandidates
    .filter((user) => user.role === "Lab Staff" && user.is_active && !assignedIds.has(user.id))
    .map((user) => ({ value: user.id, label: `${user.name} · ${user.email}` }));

  useEffect(() => {
    if (!id) return;
    api<Lab>(`/api/labs/${id}`, {}, token).then(setLab).catch((caught) => setError(messageOf(caught)));
  }, [id, token]);

  useEffect(() => {
    if (!canWrite) return;
    api<User[]>("/api/users", {}, token)
      .then(setStaffCandidates)
      .catch(() => setStaffCandidates([]));
  }, [token, canWrite]);

  async function saveStaff(userIds: string[]) {
    if (!id || !lab) return;
    setStaffPending(true);
    setError(null);
    try {
      const updated = await api<Lab>(`/api/labs/${id}/users`, {
        method: "PUT",
        body: JSON.stringify({ user_ids: userIds }),
      }, token);
      setLab(updated);
      setPickUserId("");
      toast.success("Staff updated", `${updated.name} staff list was saved.`);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setStaffPending(false);
    }
  }

  return (
    <Page
      title={lab?.name ?? "Laboratory"}
      description={lab ? (lab.address || "Laboratory details") : "Laboratory details"}
      crumbs={[{ label: "Laboratories", to: "/labs" }, { label: lab?.name ?? "Laboratory" }]}
      action={
        <>
          <Link className={secondary} to="/labs">Back to list</Link>
          {canWrite && tab === "details" ? <IconAction kind="edit" to={`/labs/${id}/edit`} /> : null}
          {canDelete ? <IconAction kind="delete" onClick={() => { setDeleteError(null); setConfirmOpen(true); }} /> : null}
        </>
      }
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      {lab ? (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
          <Card>
            {canViewActivity ? (
              <div className="mb-5 flex gap-2 border-b border-line-soft" role="tablist" aria-label="Laboratory sections">
                <TabButton selected={tab === "details"} onClick={() => setParams({}, { replace: true })}>Details</TabButton>
                <TabButton selected={tab === "activity"} onClick={() => setParams({ tab: "activity" }, { replace: true })}>
                  Activity
                  {activityTotal != null ? (
                    <span className={`rounded-full px-2 py-0.5 text-xs ${tab === "activity" ? "bg-panel text-blue" : "bg-surface-3 text-muted"}`}>{activityTotal}</span>
                  ) : null}
                </TabButton>
              </div>
            ) : null}
            {tab === "details" ? (
              <>
                <Section index="1" title="Laboratory information" />
                <Detail items={[
                  { label: "Name", value: lab.name },
                  { label: "Status", value: <LabStatus active={lab.is_active} /> },
                  { label: "Phone", value: lab.phone ? <a className="font-mono hover:text-blue" href={`tel:${lab.phone}`}>{lab.phone}</a> : "—" },
                  { label: "Email", value: lab.email ? <a className="hover:text-blue" href={`mailto:${lab.email}`}>{lab.email}</a> : "—" },
                  { label: "Address", value: lab.address || "—" },
                  { label: "Investigations sent", value: `${lab.work_count}` },
                  { label: "Added by", value: lab.added_by_name },
                  { label: "Updated", value: formatWhen(lab.updated_at) },
                ]} />
                {lab.notes ? (
                  <div className="mt-3 rounded-xl bg-surface-2 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">Notes</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{lab.notes}</p>
                  </div>
                ) : null}

                <div className="mt-6"><Section index="2" title="Linked clinics" /></div>
                {lab.clinics.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">No clinics linked yet. Edit the laboratory to choose clinics.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line-soft rounded-xl border border-line-soft">
                    {lab.clinics.map((clinic) => (
                      <li key={clinic.id} className="px-4 py-3 text-sm font-semibold text-ink">{clinic.name}</li>
                    ))}
                  </ul>
                )}

                <div className="mt-6"><Section index="3" title="Lab staff" /></div>
                <p className="mt-2 text-sm text-muted">Staff assigned here can upload results for investigations sent to this laboratory.</p>
                {lab.staff.length === 0 ? (
                  <p className="mt-3 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">No Lab Staff assigned yet.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line-soft rounded-xl border border-line-soft">
                    {lab.staff.map((member) => (
                      <li key={member.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div>
                          <p className="text-sm font-semibold text-ink">{member.name}</p>
                          <p className="text-xs text-muted">{member.email}</p>
                        </div>
                        {canWrite ? (
                          <button
                            type="button"
                            className={secondary}
                            disabled={staffPending}
                            onClick={() => void saveStaff(lab.staff.filter((item) => item.id !== member.id).map((item) => item.id))}
                          >
                            Remove
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
                {canWrite ? (
                  <div className="mt-4 flex flex-wrap items-end gap-3">
                    <label className="min-w-64 flex-1 text-sm font-medium text-ink">
                      Add Lab Staff
                      <div className="mt-1">
                        <SearchSelect
                          value={pickUserId}
                          onChange={setPickUserId}
                          options={[{ value: "", label: staffOptions.length ? "Choose a Lab Staff user" : "No Lab Staff users available" }, ...staffOptions]}
                          placeholder="Choose a Lab Staff user"
                        />
                      </div>
                    </label>
                    <button
                      type="button"
                      className={primary}
                      disabled={!pickUserId || staffPending}
                      onClick={() => void saveStaff([...lab.staff.map((item) => item.id), pickUserId])}
                    >
                      {staffPending ? "Saving…" : "Assign"}
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}
            {canViewActivity && id ? (
              <EntityActivityPanel token={token} entity="lab" entityId={id} active={tab === "activity"} onTotal={setActivityTotal} />
            ) : null}
          </Card>
          <Summary
            title={lab.name}
            lines={[
              lab.phone || "No phone",
              `${lab.clinic_count} clinic${lab.clinic_count === 1 ? "" : "s"} linked`,
              `${lab.staff_count} staff assigned`,
              lab.is_active ? "Available for send-to-lab" : "Inactive: hidden from send options",
              `Added by ${lab.added_by_name}`,
            ]}
          />
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        title={`Delete ${lab?.name ?? "this laboratory"}?`}
        body="The laboratory will be removed from the list and can no longer be picked when sending investigations. Past investigations keep the lab reference."
        confirmLabel="Delete laboratory"
        pending={pending}
        error={deleteError}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setPending(true);
          setDeleteError(null);
          api(`/api/labs/${id}`, { method: "DELETE" }, token)
            .then(() => {
              toast.success("Laboratory deleted", `${lab?.name ?? "Laboratory"} was removed.`);
              navigate("/labs");
            })
            .catch((caught) => {
              setDeleteError(messageOf(caught));
              setPending(false);
            });
        }}
      />
    </Page>
  );
}

function TabButton({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={`-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-semibold ${selected ? "border-blue text-blue" : "border-transparent text-muted hover:text-ink"}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

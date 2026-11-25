import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { api, type Hospital, type User } from "../api";
import { canAct } from "../access";
import { useToast } from "../toast";
import { EntityActivityPanel } from "./EntityActivityPanel";
import { HospitalStatus } from "./HospitalsPage";
import { StaticMap } from "./MapPicker";
import { Card, ConfirmDialog, Detail, IconAction, Page, Section, Summary, formatWhen, messageOf, secondary } from "./ui";

export function HospitalViewPage({ token, actor }: { token: string; actor: User }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [hospital, setHospital] = useState<Hospital | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [activityTotal, setActivityTotal] = useState<number | null>(null);
  const canWrite = canAct(actor, "hospital", "update", { ownerId: hospital?.added_by });
  const canDelete = canAct(actor, "hospital", "delete", { ownerId: hospital?.added_by });
  const canViewActivity = canAct(actor, "activity", "view");
  const tab = params.get("tab") === "activity" && canViewActivity ? "activity" : "details";
  const hasPin = hospital?.location.lat != null && hospital?.location.lng != null;

  useEffect(() => {
    api<Hospital>(`/api/hospitals/${id}`, {}, token).then(setHospital).catch((caught) => setError(messageOf(caught)));
  }, [id, token]);

  return (
    <Page
      title={hospital?.name ?? "Hospital"}
      description={hospital ? `${hospital.location.city}, ${hospital.location.area}` : "Hospital details"}
      crumbs={[{ label: "Hospitals", to: "/hospitals" }, { label: hospital?.name ?? "Hospital" }]}
      action={
        <>
          <Link className={secondary} to="/hospitals">Back to list</Link>
          {canWrite && tab === "details" ? <IconAction kind="edit" to={`/hospitals/${id}/edit`} /> : null}
          {canDelete ? <IconAction kind="delete" onClick={() => { setDeleteError(null); setConfirmOpen(true); }} /> : null}
        </>
      }
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      {hospital ? (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
          <Card>
            {canViewActivity ? (
              <div className="mb-5 flex gap-2 border-b border-line-soft" role="tablist" aria-label="Hospital sections">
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
                <Section index="1" title="Hospital information" />
                <Detail items={[
                  { label: "Name", value: hospital.name },
                  { label: "Status", value: <HospitalStatus active={hospital.is_active} /> },
                  { label: "Phone", value: <a className="font-mono hover:text-blue" href={`tel:${hospital.phone}`}>{hospital.phone}</a> },
                  { label: "Emergency phone", value: hospital.emergency_phone ? <a className="font-mono text-danger hover:underline" href={`tel:${hospital.emergency_phone}`}>{hospital.emergency_phone}</a> : "—" },
                  { label: "Email", value: hospital.email ? <a className="hover:text-blue" href={`mailto:${hospital.email}`}>{hospital.email}</a> : "—" },
                  { label: "Referrals", value: `${hospital.referral_count} patient${hospital.referral_count === 1 ? "" : "s"} referred here` },
                  { label: "Added by", value: hospital.added_by_name },
                  { label: "Updated", value: formatWhen(hospital.updated_at) },
                ]} />
                {hospital.notes ? (
                  <div className="mt-3 rounded-xl bg-surface-2 px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted">Notes</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{hospital.notes}</p>
                  </div>
                ) : null}
                <div className="mt-6"><Section index="2" title="Location" /></div>
                <Detail items={[
                  { label: "City", value: hospital.location.city },
                  { label: "Area", value: hospital.location.area },
                ]} />
                <div className="mt-4">
                  {hasPin ? (
                    <StaticMap lat={hospital.location.lat as number} lng={hospital.location.lng as number} />
                  ) : (
                    <p className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">No map pin saved for this hospital.</p>
                  )}
                </div>
              </>
            ) : null}
            {canViewActivity && id ? (
              <EntityActivityPanel token={token} entity="hospital" entityId={id} active={tab === "activity"} onTotal={setActivityTotal} />
            ) : null}
          </Card>
          <Summary
            title={hospital.name}
            lines={[
              `${hospital.location.city}, ${hospital.location.area}`,
              hospital.phone,
              hospital.is_active ? "Available for referrals" : "Inactive: hidden from new referrals",
              `Added by ${hospital.added_by_name}`,
            ]}
          />
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        title={`Delete ${hospital?.name ?? "this hospital"}?`}
        body="The hospital will be removed from the list and can no longer be picked for referrals. Patients already referred here keep the hospital name on their visit."
        confirmLabel="Delete hospital"
        pending={pending}
        error={deleteError}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setPending(true);
          setDeleteError(null);
          api(`/api/hospitals/${id}`, { method: "DELETE" }, token)
            .then(() => {
              toast.success("Hospital deleted", `${hospital?.name ?? "The hospital"} was removed.`);
              navigate("/hospitals");
            })
            .catch((caught) => {
              const message = messageOf(caught);
              setDeleteError(message);
              toast.error("Couldn't delete hospital", message);
            })
            .finally(() => setPending(false));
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
      onClick={onClick}
      className={`inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-semibold ${selected ? "border-blue text-blue" : "border-transparent text-muted-strong"}`}
    >
      {children}
    </button>
  );
}

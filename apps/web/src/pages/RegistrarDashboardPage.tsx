import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import {
  api,
  visitTypeLabel,
  type RegistrarDashboard,
  type RegistrarOutcome,
  type User,
  type VisitType,
} from "../api";
import { canAct } from "../access";
import { useActiveClinic } from "../ClinicWorkspace";
import { ConfirmDialog, Page, StatCard, StatGrid, field, label, messageOf, primary, secondary, th } from "./ui";
import { useToast } from "../toast";
import { VisitRecordWindow } from "./VisitRecordWindow";

const flowStages = [
  "waiting_for_triage",
  "to_doctor",
  "with_the_doctor",
  "waiting_for_investigations",
  "waiting_for_doctor_review",
  "under_monitoring",
  "pending_payment",
  "encounter_complete",
  "referred",
] as const;

/** Steps always shown in Patient Flow, in the order patients move through the clinic. */
const coreFlowSteps = [
  "waiting_for_triage",
  "to_doctor",
  "with_the_doctor",
  "waiting_for_investigations",
  "waiting_for_doctor_review",
  "under_monitoring",
] as const;

type StageLook = { tile: string; chip: string; icon: ReactNode };

const stageLook: Record<string, StageLook> = {
  waiting_for_triage: { tile: "bg-warning-soft text-warning", chip: "bg-warning-soft text-warning", icon: <ClockGlyph /> },
  to_doctor: { tile: "bg-panel text-blue", chip: "bg-panel text-blue", icon: <WaitingGlyph /> },
  with_the_doctor: { tile: "bg-success-soft text-success", chip: "bg-success-soft text-success", icon: <StethoscopeGlyph /> },
  waiting_for_investigations: { tile: "bg-amaranth-soft text-amaranth", chip: "bg-amaranth-soft text-amaranth", icon: <FlaskGlyph /> },
  waiting_for_doctor_review: { tile: "bg-panel-strong text-blue-strong", chip: "bg-panel-strong text-blue-strong", icon: <ReviewGlyph /> },
  under_monitoring: { tile: "bg-danger-soft text-danger", chip: "bg-danger-soft text-danger", icon: <BedGlyph /> },
  pending_payment: { tile: "bg-surface-3 text-muted-strong", chip: "bg-surface-3 text-muted-strong", icon: <WalletGlyph /> },
  encounter_complete: { tile: "bg-success-soft text-success", chip: "bg-success-soft text-success", icon: <CheckGlyph /> },
  referred: { tile: "bg-amaranth-soft text-amaranth", chip: "bg-amaranth-soft text-amaranth", icon: <HospitalGlyph /> },
};
const fallbackLook: StageLook = { tile: "bg-surface-2 text-ink", chip: "bg-surface-2 text-ink", icon: <ClockGlyph /> };

/** Queue filter chips from the mockup, each covering one or more stages. */
const queueGroups: { id: string; label: string; stages: string[] }[] = [
  { id: "waiting", label: "Waiting", stages: ["waiting_for_triage"] },
  { id: "with_doctor", label: "With Doctor", stages: ["to_doctor", "with_the_doctor"] },
  { id: "investigations", label: "Investigations", stages: ["waiting_for_investigations", "waiting_for_doctor_review"] },
  { id: "monitoring", label: "Monitoring", stages: ["under_monitoring"] },
];

const emptyDashboard: RegistrarDashboard = {
  from: localCalendarDay(),
  to: localCalendarDay(),
  kpis: {
    registered_today: 0,
    active_in_clinic: 0,
    encounter_complete: 0,
    referred: 0,
    left_encounter_complete: 0,
    left_encounter_incomplete: 0,
  },
  flow: flowStages.map((stage) => ({ stage, count: 0 })),
  queue: [],
  completed: [],
  left: [],
};

/** Table header cell: the shared style, with tighter padding so both tables fit side by side. */
const tableHead = `${th.replace(/\bpx-\S+/g, "")} px-3 whitespace-nowrap`;
/** Tighter header cells for the live queue, which carries two row actions. */
const tableHeadTight = `${th.replace(/\bpx-\S+/g, "")} px-2.5 whitespace-nowrap`;

/** "" = all, "group:<id>" = a queue chip, "stage:<stage>" = a Patient Flow step. */
type QueueFilter = string;

export function RegistrarDashboardPage({ token, actor }: { token: string; actor: User }) {
  const navigate = useNavigate();
  const { clinicId } = useActiveClinic();
  const [board, setBoard] = useState<RegistrarDashboard>(emptyDashboard);
  const [from, setFrom] = useState(localCalendarDay);
  const [to, setTo] = useState(localCalendarDay);
  const [filter, setFilter] = useState<QueueFilter>("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [leftView, setLeftView] = useState<"after" | "before" | null>(null);
  const [recordVisit, setRecordVisit] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const requestId = useRef(0);
  const canOpenVisit = canAct(actor, "visit", "view");
  const canRegister = canAct(actor, "visit", "create");
  const canMarkLeft = canAct(actor, "visit", "update");
  const toast = useToast();
  const [leftTarget, setLeftTarget] = useState<{ patientId: string; visitId: string; name: string } | null>(null);
  const [leftPending, setLeftPending] = useState(false);
  const [leftError, setLeftError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  async function confirmLeft() {
    if (!leftTarget) return;
    setLeftPending(true);
    setLeftError(null);
    try {
      await api(`/api/patients/${leftTarget.patientId}/visits/${leftTarget.visitId}/left`, { method: "POST" }, token);
      toast.success(`${leftTarget.name} is marked as left`);
      setLeftTarget(null);
      setReloadKey((value) => value + 1);
    } catch (caught) {
      setLeftError(messageOf(caught));
    } finally {
      setLeftPending(false);
    }
  }

  function askLeft(row: { patient_id: string; id: string; patient_name: string }) {
    setLeftError(null);
    setLeftTarget({ patientId: row.patient_id, visitId: row.id, name: row.patient_name });
  }

  useEffect(() => {
    if (query === search) return;
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query, search]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const id = ++requestId.current;
    const params = new URLSearchParams({ from, to });
    if (search) params.set("q", search);
    if (clinicId) params.set("clinic_id", clinicId);
    setLoading(true);
    setError(null);
    api<RegistrarDashboard>(`/api/registrar/dashboard?${params}`, {}, token)
      .then((data) => {
        if (id === requestId.current) setBoard(data);
      })
      .catch((caught) => {
        if (id === requestId.current) setError(messageOf(caught));
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }, [token, from, to, search, clinicId, reloadKey]);

  const kpis = board.kpis;
  const today = localCalendarDay();
  const isToday = from === to && from === today;
  const singleDay = from === to;
  const periodWord = isToday ? "Today" : singleDay ? formatCalendarDay(from) : "In range";
  const flowCount = (stage: string) => board.flow.find((item) => item.stage === stage)?.count ?? 0;
  const extraSteps = flowStages.filter((stage) => !coreFlowSteps.includes(stage as (typeof coreFlowSteps)[number]) && flowCount(stage) > 0);
  const flowSteps = [...coreFlowSteps, ...extraSteps];
  // The queue chips follow the search; the flow strip and the overview count everyone in clinic.
  const queueFlow = board.queue_flow ?? board.flow;
  const matchCount = (stage: string) => queueFlow.find((item) => item.stage === stage)?.count ?? 0;
  const groupCount = (id: string) => queueGroups.find((group) => group.id === id)?.stages.reduce((sum, stage) => sum + matchCount(stage), 0) ?? 0;
  const queueAll = board.queue_flow ? board.queue_flow.reduce((sum, item) => sum + item.count, 0) : kpis.active_in_clinic;
  const filterStages = filter.startsWith("group:")
    ? queueGroups.find((group) => `group:${group.id}` === filter)?.stages ?? []
    : filter.startsWith("stage:") ? [filter.slice(6)] : [];
  const queue = filterStages.length > 0 ? board.queue.filter((row) => filterStages.includes(row.stage)) : board.queue;
  const open = (visitNumber: string) => (canOpenVisit ? () => navigate(`/visits/${visitNumber}`) : undefined);
  const trend = registrationTrend(kpis.registered_today, board.previous?.registered, singleDay, from, to);

  return (
    <Page
      title="Registrar Dashboard"
      description="Manage patient registration and clinic flow."
      crumbs={[{ label: "Care Operations" }, { label: "Registrar Dashboard" }]}
      action={
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-end">
          <DateRangeField from={from} to={to} onChange={(nextFrom, nextTo) => { setFrom(nextFrom); setTo(nextTo); setFilter(""); }} />
          {canRegister ? (
            <Link className={primary} to="/patients/register">
              <PlusGlyph />
              Register New Patient
            </Link>
          ) : null}
        </div>
      }
    >
      {error ? <p className="mb-4 rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">{error}</p> : null}

      <div className="grid gap-4">
          <StatGrid>
            <StatCard
              value={kpis.registered_today}
              title={isToday ? "Registered Today" : "Registered"}
              icon="people"
              tone="blue"
              loading={loading}
              footer={trend ? <span className={`inline-flex items-center gap-1 font-semibold ${trend.tone}`}>{trend.text}</span> : null}
            />
            <StatCard
              value={kpis.active_in_clinic}
              title="Active in Clinic"
              subtitle="(Not yet left)"
              icon="badge"
              tone="navy"
              loading={loading}
            />
            <StatCard
              value={kpis.encounter_complete}
              title="Encounter Complete"
              subtitle="(Medical visit complete)"
              icon="check"
              tone="green"
              loading={loading}
            />
            <StatCard
              value={kpis.left_encounter_complete}
              title="Patient Left"
              subtitle="(Encounter Complete)"
              icon="door"
              tone="violet"
              loading={loading}
              footer={
                <span className="inline-flex items-center gap-1.5 text-amaranth">
                  <HospitalGlyph />
                  <span><b className="tabular-nums">{kpis.referred}</b> Referred to Hospital</span>
                </span>
              }
              actionTitle="Show these patients"
              onClick={() => setLeftView("after")}
            />
            <StatCard
              value={kpis.left_encounter_incomplete}
              title="Patient Left"
              subtitle="(Encounter Incomplete)"
              footer="Left before completion"
              actionTitle="Show these patients"
              icon="door"
              tone="amber"
              loading={loading}
              onClick={() => setLeftView("before")}
            />
          </StatGrid>

        {/* Overview runs down the right side; flow and the patient lists stack on the left so no gap opens under the flow. */}
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_19rem] xl:grid-rows-[auto_1fr] xl:items-start">
          <section className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card xl:col-start-1 xl:row-start-1">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-sm font-bold text-ink">
                Patient Flow – Active in Clinic
                <span className="ml-2 text-xs font-medium text-muted">({kpis.active_in_clinic} Patient{kpis.active_in_clinic === 1 ? "" : "s"})</span>
              </h2>
              {filter.startsWith("stage:") ? (
                <button type="button" className="text-xs font-semibold text-blue hover:underline" onClick={() => setFilter("")}>Clear filter</button>
              ) : null}
            </div>
            <ol className="mt-3 grid grid-cols-3 gap-2 sm:flex sm:items-stretch sm:gap-1">
              {flowSteps.map((stage, index) => {
                const look = stageLook[stage] ?? fallbackLook;
                const count = flowCount(stage);
                const selected = filter === `stage:${stage}`;
                return (
                  <li key={stage} className="flex min-w-0 items-center gap-1 sm:flex-1">
                    {index > 0 ? <span className="hidden sm:block"><ChevronGlyph /></span> : null}
                    <button
                      type="button"
                      aria-pressed={selected}
                      title={`Show ${flowLabel(stage).toLowerCase()} in the queue`}
                      className={`flex h-full w-full min-w-0 flex-col items-center justify-center rounded-xl px-2 py-2.5 text-center transition ${look.tile} ${count === 0 ? "opacity-55" : ""} ${selected ? "ring-2 ring-current ring-offset-1" : "hover:brightness-95"}`}
                      onClick={() => setFilter(selected ? "" : `stage:${stage}`)}
                    >
                      <span className="flex items-center gap-1.5">
                        {look.icon}
                        <span className="text-xl font-bold tabular-nums">{loading ? "—" : count}</span>
                      </span>
                      <span className="mt-1 text-[11px] font-semibold leading-tight">{flowLabel(stage)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>

        <div className="min-w-0 xl:col-start-2 xl:row-span-2 xl:row-start-1 xl:self-start">
          <VisitOverview
            title={isToday ? "Today's Visit Overview" : "Visit Overview"}
            kpis={kpis}
            loading={loading}
            onLeft={(kind) => setLeftView(kind)}
          />
        </div>

      <div className="grid min-w-0 gap-4 xl:col-start-1 xl:row-start-2 min-[2100px]:grid-cols-2 min-[2100px]:items-start">
        <section className="min-w-0 rounded-2xl border border-line bg-surface shadow-card">
          <div className="flex flex-col gap-3 border-b border-line-soft px-4 pb-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="flex items-center gap-2 text-sm font-bold text-ink">
              <span className="text-blue"><PeopleGlyph /></span>
              Live Patient Queue
              <span className="text-xs font-medium text-muted">({kpis.active_in_clinic} Patient{kpis.active_in_clinic === 1 ? "" : "s"} in Clinic)</span>
            </h2>
            <label className="relative block w-full sm:w-64">
              <span className="sr-only">Search patients</span>
              <SearchGlyph />
              <input className={`${field} py-2 pl-9`} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, MRN, passport, or room" />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5 px-4 py-3">
            <QueueChip label="All" count={queueAll} selected={filter === ""} onClick={() => setFilter("")} />
            {queueGroups.map((group) => (
              <QueueChip
                key={group.id}
                label={group.label}
                count={groupCount(group.id)}
                selected={filter === `group:${group.id}`}
                onClick={() => setFilter(filter === `group:${group.id}` ? "" : `group:${group.id}`)}
              />
            ))}
            {filter.startsWith("stage:") ? (
              <QueueChip label={flowLabel(filter.slice(6))} count={queue.length} selected onClick={() => setFilter("")} />
            ) : null}
          </div>
          {queue.length === 0 ? (
            <EmptyState text={loading ? "Loading patients…" : search || filter ? "No patients match." : `No patients in clinic ${isToday ? "today" : "for these dates"}.`} />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead className="bg-surface-2">
                    <tr>
                      <th className={tableHeadTight}>Patient</th>
                      <th className={tableHeadTight}>Visit Type</th>
                      <th className={tableHeadTight}>Current Stage</th>
                      <th className={tableHeadTight}>Elapsed Time</th>
                      <th className={tableHeadTight}>Assigned To</th>
                      {canOpenVisit || canMarkLeft ? <th className={`${tableHeadTight} text-right`}>Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {queue.map((row) => (
                      <tr key={row.id} className={`border-t border-line-soft ${canOpenVisit ? "cursor-pointer hover:bg-surface-2" : ""}`} onClick={open(row.visit_number)}>
                        <td className="px-2.5 py-2.5">
                          <PatientCell name={row.patient_name} gender={row.patient_gender} age={row.patient_age} extra={row.hotel_room_no ? `Room ${row.hotel_room_no}` : null} />
                        </td>
                        <td className="px-2.5 py-2.5"><VisitTypeBadge type={row.visit_type} service={row.service_name} code={row.service_code} /></td>
                        <td className="px-2.5 py-2.5"><StageChip stage={row.stage} status={row.status} /></td>
                        <td className="px-2.5 py-2.5"><ElapsedTimer from={row.created_at} now={now} /></td>
                        <td className="max-w-28 truncate whitespace-nowrap px-2.5 py-2.5 text-sm text-ink" title={row.assigned_doctor_name ?? undefined}>{row.assigned_doctor_name ?? <span className="text-muted">—</span>}</td>
                        {canOpenVisit || canMarkLeft ? (
                          <td className="w-px whitespace-nowrap py-2.5 pl-2 pr-3 text-right">
                            <span className="inline-flex items-center gap-1">
                              {canMarkLeft ? <LeftButton compact onClick={() => askLeft(row)} /> : null}
                              {canOpenVisit ? <ViewButton label={`View ${row.patient_name}`} /> : null}
                            </span>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="divide-y divide-line-soft md:hidden">
                {queue.map((row) => (
                  <li key={row.id}>
                    <RowButton onClick={open(row.visit_number)}>
                      <div className="flex items-start justify-between gap-3">
                        <PatientCell name={row.patient_name} gender={row.patient_gender} age={row.patient_age} extra={row.hotel_room_no ? `Room ${row.hotel_room_no}` : null} />
                        <ElapsedTimer from={row.created_at} now={now} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 pl-11 text-xs text-muted-strong">
                        <StageChip stage={row.stage} status={row.status} />
                        <VisitTypeBadge type={row.visit_type} service={row.service_name} code={row.service_code} />
                        {row.assigned_doctor_name ? <span>{row.assigned_doctor_name}</span> : null}
                      </div>
                    </RowButton>
                    {canMarkLeft ? <div className="px-4 pb-3 pl-15"><LeftButton onClick={() => askLeft(row)} /></div> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="min-w-0 rounded-2xl border border-line bg-surface shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line-soft px-4 pb-3 pt-4">
            <h2 className="flex flex-wrap items-center gap-x-2 text-sm font-bold text-ink">
              <span className="text-success"><CheckGlyph /></span>
              Recently Completed Visits
              <span className="text-xs font-medium text-muted">({board.completed.length} Encounter{board.completed.length === 1 ? "" : "s"})</span>
            </h2>
            <span className="shrink-0 rounded-lg border border-line bg-surface-2 px-2.5 py-1 text-xs font-semibold text-muted-strong">{isToday ? `Today, ${formatCalendarDay(from)}` : formatCalendarRange(from, to)}</span>
          </div>
          {board.completed.length === 0 ? (
            <EmptyState text={loading ? "Loading…" : search ? "No completed visits match." : `No completed encounters ${isToday ? "today" : "for these dates"}.`} />
          ) : (
            <>
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-sm">
                  <thead className="bg-surface-2">
                    <tr>
                      <th className={tableHead}>#</th>
                      <th className={tableHead}>Patient</th>
                      <th className={tableHead}>Visit Type</th>
                      <th className={tableHead}>Registration</th>
                      <th className={tableHead}>Completion</th>
                      <th className={tableHead}>Total Duration</th>
                      <th className={tableHead}>Outcome</th>
                      {canOpenVisit || canMarkLeft ? <th className={`${tableHead} text-right`}>Actions</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {board.completed.map((row, index) => (
                      <tr key={row.id} className={`border-t border-line-soft ${canOpenVisit ? "cursor-pointer hover:bg-surface-2" : ""}`} onClick={canOpenVisit ? () => setRecordVisit(row.visit_number) : undefined}>
                        <td className="px-3 py-2.5 text-xs font-semibold text-muted">{index + 1}</td>
                        <td className="px-3 py-2.5"><PatientCell name={row.patient_name} gender={row.patient_gender} age={row.patient_age} extra={row.patient_mrn} compact /></td>
                        <td className="px-3 py-2.5"><VisitTypeBadge type={row.visit_type} service={row.service_name} code={row.service_code} /></td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm text-ink">{timeOrDate(row.registered_at, singleDay)}</td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-sm text-ink">{row.completed_at ? timeOrDate(row.completed_at, singleDay) : "—"}</td>
                        <td className="px-3 py-2.5"><DurationChip start={row.registered_at} end={row.completed_at} /></td>
                        <td className="px-3 py-2.5"><OutcomeBadge outcome={row.outcome} hospital={row.referred_hospital_name} /></td>
                        {canOpenVisit || canMarkLeft ? (
                          <td className="w-px whitespace-nowrap py-2.5 pl-2 pr-3 text-right">
                            <span className="inline-flex items-center gap-1.5">
                              {canMarkLeft ? <LeftButton compact onClick={() => askLeft(row)} /> : null}
                              {canOpenVisit ? <ViewButton label={`View ${row.patient_name}`} /> : null}
                            </span>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="divide-y divide-line-soft md:hidden">
                {board.completed.map((row) => (
                  <li key={row.id}>
                    <RowButton onClick={canOpenVisit ? () => setRecordVisit(row.visit_number) : undefined}>
                      <div className="flex items-start justify-between gap-3">
                        <PatientCell name={row.patient_name} gender={row.patient_gender} age={row.patient_age} extra={row.patient_mrn} />
                        <OutcomeBadge outcome={row.outcome} hospital={row.referred_hospital_name} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 pl-11 text-xs text-muted-strong">
                        <span>{timeOrDate(row.registered_at, singleDay)} → {row.completed_at ? timeOrDate(row.completed_at, singleDay) : "—"}</span>
                        <DurationChip start={row.registered_at} end={row.completed_at} />
                      </div>
                    </RowButton>
                    {canMarkLeft ? <div className="px-4 pb-3 pl-15"><LeftButton onClick={() => askLeft(row)} /></div> : null}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
        </div>
      </div>

      <ConfirmDialog
        open={leftTarget !== null}
        eyebrow="Confirm"
        title={leftTarget ? `Mark ${leftTarget.name} as left?` : ""}
        body="The visit moves to Patient Left and leaves the live queue. This is recorded in the visit history."
        confirmLabel="Patient Left"
        cancelLabel="Cancel"
        pendingLabel="Saving"
        pending={leftPending}
        error={leftError}
        onCancel={() => setLeftTarget(null)}
        onConfirm={() => void confirmLeft()}
      />

      {leftView ? (
        <LeftPatientsDialog
          kind={leftView}
          rows={(board.left ?? []).filter((row) => (leftView === "after" ? row.after_encounter : !row.after_encounter))}
          periodWord={periodWord}
          singleDay={singleDay}
          canOpenVisit={canOpenVisit}
          onOpen={(visitNumber) => { setLeftView(null); setRecordVisit(visitNumber); }}
          onClose={() => setLeftView(null)}
        />
      ) : null}
      {recordVisit ? <VisitRecordWindow token={token} visitNumber={recordVisit} onClose={() => setRecordVisit(null)} /> : null}
    </Page>
  );
}

function VisitOverview({
  title,
  kpis,
  loading,
  onLeft,
}: {
  title: string;
  kpis: RegistrarDashboard["kpis"];
  loading: boolean;
  onLeft: (kind: "after" | "before") => void;
}) {
  const rows: { label: string; value: number; icon: ReactNode; tone: string; nested?: boolean; onClick?: () => void }[] = [
    { label: "Registered Today", value: kpis.registered_today, icon: <PeopleGlyph />, tone: "text-blue" },
    { label: "Active in Clinic (Not yet left)", value: kpis.active_in_clinic, icon: <BadgeGlyph />, tone: "text-blue-strong" },
    { label: "Encounter Complete", value: kpis.encounter_complete, icon: <CheckGlyph />, tone: "text-success" },
    { label: "Left (Encounter Complete)", value: kpis.left_encounter_complete, icon: <DoorGlyph />, tone: "text-amaranth", onClick: () => onLeft("after") },
    { label: "Referred to Hospital", value: kpis.referred, icon: <HospitalGlyph />, tone: "text-amaranth", nested: true },
    { label: "Left (Encounter Incomplete)", value: kpis.left_encounter_incomplete, icon: <DoorGlyph />, tone: "text-warning", onClick: () => onLeft("before") },
  ];
  return (
    <aside className="rounded-2xl border border-line bg-surface p-4 shadow-card">
      <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
        {title === "Today's Visit Overview" ? title : title}
        <span className="text-muted" title="Registered = Active in Clinic + Left (Encounter Complete) + Left (Encounter Incomplete). Referred to Hospital is part of the completed encounters, not an extra group.">
          <InfoGlyph />
        </span>
      </h2>
      <ul className="mt-3 divide-y divide-line-soft">
        {rows.map((row) => {
          const content = (
            <>
              <span className={`flex min-w-0 items-center gap-2 ${row.nested ? "pl-5" : ""}`}>
                {row.nested ? <span className="-ml-3 h-3 w-3 shrink-0 rounded-bl border-b border-l border-line-strong" aria-hidden="true" /> : null}
                <span className={`shrink-0 ${row.tone}`}>{row.icon}</span>
                <span className="truncate text-sm text-ink">{row.label}</span>
              </span>
              <span className="text-sm font-bold tabular-nums text-ink">{loading ? "—" : row.value}</span>
            </>
          );
          return (
            <li key={row.label}>
              {row.onClick ? (
                <button type="button" className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 py-2 text-left hover:bg-surface-2" onClick={row.onClick}>{content}</button>
              ) : (
                <div className={`flex items-center justify-between gap-3 py-2 ${row.nested ? "rounded-lg bg-amaranth-soft/60 px-2 -mx-2" : ""}`}>{content}</div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-[11px] leading-4 text-muted-strong">
        Registered = Active + Left (complete) + Left (incomplete)
      </p>
    </aside>
  );
}

function LeftPatientsDialog({
  kind,
  rows,
  periodWord,
  singleDay,
  canOpenVisit,
  onOpen,
  onClose,
}: {
  kind: "after" | "before";
  rows: NonNullable<RegistrarDashboard["left"]>;
  periodWord: string;
  singleDay: boolean;
  canOpenVisit: boolean;
  onOpen: (visitNumber: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="triage-dialog-backdrop fixed inset-0 z-50 grid place-items-center bg-shell/50 p-4 backdrop-blur-[2px]" role="presentation" onMouseDown={onClose}>
      <section
        className="triage-dialog-panel flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-surface shadow-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="left-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line-soft px-5 py-4">
          <div>
            <p className={`text-xs font-semibold uppercase tracking-wide ${kind === "after" ? "text-amaranth" : "text-warning"}`}>{periodWord}</p>
            <h2 id="left-dialog-title" className="text-lg font-bold text-ink">
              Patient Left {kind === "after" ? "(Encounter Complete)" : "(Encounter Incomplete)"}
            </h2>
            <p className="text-xs text-muted">{kind === "after" ? "Finished their encounter, then left the clinic." : "Left before the encounter was completed."}</p>
          </div>
          <button type="button" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {rows.length === 0 ? (
            <EmptyState text="No patients in this group." />
          ) : (
            <ul className="divide-y divide-line-soft">
              {rows.map((row) => (
                <li key={row.id}>
                  <RowButton onClick={canOpenVisit ? () => onOpen(row.visit_number) : undefined}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <PatientCell name={row.patient_name} gender={row.patient_gender} age={row.patient_age} extra={row.patient_mrn} />
                      <div className="flex items-center gap-2 pl-11 text-xs text-muted-strong sm:pl-0">
                        <span>{timeOrDate(row.registered_at, singleDay)} → {row.left_at ? timeOrDate(row.left_at, singleDay) : "—"}</span>
                        <DurationChip start={row.registered_at} end={row.left_at} />
                      </div>
                    </div>
                  </RowButton>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}

function QueueChip({ label: text, count, selected, onClick }: { label: string; count: number; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${selected ? "bg-blue text-white" : "bg-surface-2 text-muted-strong hover:bg-surface-3"}`}
      onClick={onClick}
    >
      {text}
      <span className="tabular-nums">({count})</span>
    </button>
  );
}

function PatientCell({ name, gender, age, extra, compact }: { name: string; gender?: string; age?: number | null; extra?: string | null; compact?: boolean }) {
  const sex = gender === "female" ? "F" : gender === "male" ? "M" : "";
  const meta = [sex && age != null ? `${sex}, ${age} y` : sex || (age != null ? `${age} y` : null), extra].filter(Boolean).join(" · ");
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {compact ? null : <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-panel text-[11px] font-bold text-blue">{initialsOf(name)}</span>}
      <div className="min-w-0">
        <p className="truncate font-semibold text-ink">{name}</p>
        {meta ? <p className="truncate text-xs text-muted">{meta}</p> : null}
      </div>
    </div>
  );
}

/** Statuses whose own label is shown in the queue instead of the broader flow stage. */
const preciseStatusLabels: Record<string, string> = {
  consultation_in_progress: "Consultation In Progress",
  triage_in_progress: "Triage in Progress",
};

function StageChip({ stage, status }: { stage: string; status?: string }) {
  const look = stageLook[stage] ?? fallbackLook;
  const label = (status && preciseStatusLabels[status]) || flowLabel(stage);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${look.chip}`}>
      <span className="[&_svg]:h-3.5 [&_svg]:w-3.5">{look.icon}</span>
      {label}
    </span>
  );
}

function ElapsedTimer({ from, now }: { from: string; now: number }) {
  const minutes = (now - new Date(from).getTime()) / 60000;
  const tone = minutes >= 60 ? "bg-danger-soft text-danger" : minutes >= 30 ? "bg-warning-soft text-warning" : "bg-surface-2 text-ink";
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 font-mono text-xs font-semibold tabular-nums ${tone}`}>
      <span className="[&_svg]:h-3.5 [&_svg]:w-3.5"><ClockGlyph /></span>
      {clockSince(from, now)}
    </span>
  );
}

function DurationChip({ start, end }: { start: string; end: string | null }) {
  if (!end) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-success-soft px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-success">
      <span className="[&_svg]:h-3.5 [&_svg]:w-3.5"><ClockGlyph /></span>
      {clockBetween(start, end)}
    </span>
  );
}

/** Marks the visit as Patient Left; stops the click from opening the visit row. Icon-only in tables. */
function LeftButton({ onClick, compact = false }: { onClick: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      className={`inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-danger-line bg-surface text-xs font-semibold text-danger transition hover:bg-danger-soft ${compact ? "w-8" : "px-2.5"}`}
      title="Patient Left"
      aria-label="Patient Left"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M11 3.5H5.5v13H11" />
        <path d="M8.5 10h8" />
        <path d="M13.5 7l3 3-3 3" />
      </svg>
      {compact ? null : "Patient Left"}
    </button>
  );
}

function ViewButton({ label: text }: { label: string }) {
  return (
    <span className="inline-grid h-8 w-8 place-items-center rounded-lg border border-line text-muted-strong" aria-label={text} title="View visit">
      <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" />
        <circle cx="10" cy="10" r="2.3" />
      </svg>
    </span>
  );
}

function RowButton({ onClick, children }: { onClick?: () => void; children: ReactNode }) {
  if (!onClick) return <div className="px-4 py-3">{children}</div>;
  return (
    <button type="button" className="block w-full px-4 py-3 text-left hover:bg-surface-2" onClick={onClick}>
      {children}
    </button>
  );
}

function EmptyState({ text }: { text: string }) {
  return <p className="px-4 py-12 text-center text-sm text-muted">{text}</p>;
}

function registrationTrend(current: number, previous: number | undefined, singleDay: boolean, from: string, to: string) {
  if (previous == null) return null;
  const versus = singleDay ? (from === localCalendarDay() ? "vs yesterday" : "vs day before") : `vs previous ${Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1} days`;
  if (previous === 0) {
    return current === 0
      ? { text: `No change ${versus}`, tone: "text-muted-strong" }
      : { text: `↑ ${current} new ${versus}`, tone: "text-success" };
  }
  const change = Math.round(((current - previous) / previous) * 100);
  if (change === 0) return { text: `No change ${versus}`, tone: "text-muted-strong" };
  return change > 0
    ? { text: `↑ +${change}% ${versus}`, tone: "text-success" }
    : { text: `↓ ${change}% ${versus}`, tone: "text-danger" };
}

function clockSince(from: string, now: number) {
  return clockFromSeconds(Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000)));
}

function clockBetween(start: string, end: string) {
  return clockFromSeconds(Math.max(0, Math.floor((new Date(end).getTime() - new Date(start).getTime()) / 1000)));
}

/** hh:mm:ss as in the mockup; a day or more reads "2d 03h". */
function clockFromSeconds(total: number) {
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days > 0) return `${days}d ${pad(hours)}h`;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

function timeOrDate(value: string, singleDay: boolean) {
  const date = new Date(value);
  return singleDay
    ? date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}

function Glyph({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}
function PeopleGlyph() {
  return <Glyph><circle cx="9" cy="8" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9" r="2.3" /><path d="M16 14.2a4.5 4.5 0 0 1 4.5 4.8" /></Glyph>;
}
function BadgeGlyph() {
  return <Glyph><rect x="4" y="5" width="16" height="15" rx="2.5" /><circle cx="12" cy="11" r="2.5" /><path d="M8 17a4 4 0 0 1 8 0" /><path d="M10 3.5h4" /></Glyph>;
}
function CheckGlyph() {
  return <Glyph><circle cx="12" cy="12" r="8.5" /><path d="M8.3 12.3l2.5 2.5 5-5.4" /></Glyph>;
}
function DoorGlyph() {
  return <Glyph><path d="M13 4H6.5v16H13" /><path d="M10 12h10" /><path d="M16.5 8.5L20 12l-3.5 3.5" /></Glyph>;
}
function HospitalGlyph() {
  return <Glyph><path d="M4 20V7l8-3 8 3v13" /><path d="M12 8.5v5M9.5 11h5" /><path d="M9 20v-3.5h6V20" /></Glyph>;
}
function ClockGlyph() {
  return <Glyph><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Glyph>;
}
function WaitingGlyph() {
  return <Glyph><circle cx="8" cy="7" r="2.3" /><circle cx="16" cy="7" r="2.3" /><path d="M4 18v-3a4 4 0 0 1 8 0v3M12 18v-3a4 4 0 0 1 8 0v3" /></Glyph>;
}
function StethoscopeGlyph() {
  return <Glyph><path d="M6 4v5a4 4 0 0 0 8 0V4" /><path d="M10 13v2a4 4 0 0 0 8 0v-1.5" /><circle cx="18" cy="11.5" r="2" /></Glyph>;
}
function FlaskGlyph() {
  return <Glyph><path d="M9.5 3.5h5" /><path d="M10.5 3.5v6l-5 8.5A2 2 0 0 0 7.2 21h9.6a2 2 0 0 0 1.7-3l-5-8.5v-6" /><path d="M8 15h8" /></Glyph>;
}
function ReviewGlyph() {
  return <Glyph><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1" /><path d="M8.5 11l2 2 4-4.5" /><path d="M8.5 17h7" /></Glyph>;
}
function BedGlyph() {
  return <Glyph><path d="M3 18V7" /><path d="M3 14h18v4" /><path d="M21 14v-2.5a3 3 0 0 0-3-3h-7v5.5" /><circle cx="7" cy="11" r="2" /></Glyph>;
}
function WalletGlyph() {
  return <Glyph><rect x="3.5" y="6" width="17" height="13" rx="2" /><path d="M16 12.5h4.5" /><path d="M6 6l9-2.5 1 2.5" /></Glyph>;
}
function ChevronGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-line-strong" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 5l5 5-5 5" />
    </svg>
  );
}
function InfoGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9v4.5M10 6.5h.01" strokeLinecap="round" />
    </svg>
  );
}
function PlusGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <path d="M10 4.5v11M4.5 10h11" />
    </svg>
  );
}
function SearchGlyph() {
  return (
    <svg viewBox="0 0 20 20" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="M13.5 13.5L17 17" strokeLinecap="round" />
    </svg>
  );
}

function flowLabel(stage: string) {
  if (stage === "waiting_for_triage") return "Waiting for triage";
  if (stage === "to_doctor") return "Waiting for the doctor";
  if (stage === "with_the_doctor") return "With the doctor";
  if (stage === "waiting_for_investigations") return "Waiting for investigations";
  if (stage === "waiting_for_doctor_review") return "Waiting for doctor review";
  if (stage === "under_monitoring") return "Under monitoring";
  if (stage === "pending_payment") return "Pending payment";
  if (stage === "encounter_complete") return "Encounter complete";
  if (stage === "referred") return "Referred to hospital";
  return stage.replaceAll("_", " ");
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function localCalendarDay(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

type RangePreset = { id: string; label: string; range: () => [string, string] };

/** Quick picks shown beside the calendar. Weeks start on Monday. */
const rangePresets: RangePreset[] = [
  { id: "today", label: "Today", range: () => [localCalendarDay(), localCalendarDay()] },
  { id: "yesterday", label: "Yesterday", range: () => [dayOffset(-1), dayOffset(-1)] },
  { id: "since_yesterday", label: "Since yesterday", range: () => [dayOffset(-1), localCalendarDay()] },
  { id: "last_7", label: "Last 7 days", range: () => [dayOffset(-6), localCalendarDay()] },
  { id: "this_week", label: "This week", range: () => [startOfWeek(0), localCalendarDay()] },
  { id: "last_week", label: "Last week", range: () => [startOfWeek(-1), shiftDay(startOfWeek(0), -1)] },
  { id: "last_30", label: "Last 30 days", range: () => [dayOffset(-29), localCalendarDay()] },
  { id: "this_month", label: "This month", range: () => [startOfMonth(0), localCalendarDay()] },
  { id: "last_month", label: "Last month", range: () => [startOfMonth(-1), shiftDay(startOfMonth(0), -1)] },
];

function matchingPreset(from: string, to: string) {
  return rangePresets.find((preset) => {
    const [start, end] = preset.range();
    return start === from && end === to;
  }) ?? null;
}

function DateRangeField({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [cursor, setCursor] = useState(() => monthOf(from));
  const today = localCalendarDay();
  const activePreset = matchingPreset(from, to);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") finish(true);
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKey);
    };
  }, [open, draft]);

  function finish(keepSingleDay: boolean) {
    if (keepSingleDay && draft) onChange(draft, draft);
    setDraft(null);
    setHover(null);
    setOpen(false);
  }

  function pick(day: string) {
    if (!draft) {
      setDraft(day);
      return;
    }
    onChange(draft < day ? draft : day, draft < day ? day : draft);
    setDraft(null);
    setHover(null);
    setOpen(false);
  }

  function choosePreset(preset: RangePreset) {
    const [start, end] = preset.range();
    onChange(start, end);
    setDraft(null);
    setHover(null);
    setOpen(false);
  }

  const other = draft ? hover ?? draft : to;
  const rangeStart = draft ? (draft < other ? draft : other) : from;
  const rangeEnd = draft ? (draft < other ? other : draft) : to;
  const cells = monthCells(cursor.year, cursor.month);
  const shown = draft ? `${formatCalendarDay(draft)} –` : formatCalendarRange(from, to);

  return (
    <div>
      <label className={label}>Dates
        <button
          type="button"
          className={`${field} flex min-w-[16rem] items-center gap-2 text-left`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            if (open) finish(true);
            else {
              setCursor(monthOf(from));
              setDraft(null);
              setOpen(true);
            }
          }}
        >
          <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
            <path d="M3 8.5h14M7 3v3M13 3v3" strokeLinecap="round" />
          </svg>
          {activePreset ? (
            <span className="min-w-0 truncate">
              <span className="font-semibold text-ink">{activePreset.label}</span>
              {activePreset.id !== "today" && activePreset.id !== "yesterday" ? <span className="text-muted"> · {formatCalendarRange(from, to)}</span> : <span className="text-muted"> · {formatCalendarDay(from)}</span>}
            </span>
          ) : (
            <span className="truncate">{shown}</span>
          )}
          <svg viewBox="0 0 20 20" className="ml-auto h-4 w-4 shrink-0 text-muted" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M6 8l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </label>
      {open ? createPortal(
        <div className="fixed inset-0 z-50 grid place-items-center bg-shell/45 p-4 backdrop-blur-[2px]" role="presentation" onMouseDown={() => finish(true)}>
        <div role="dialog" aria-label="Date range" className="flex w-full max-w-[30rem] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-dialog sm:flex-row" onMouseDown={(event) => event.stopPropagation()}>
          <div className="border-b border-line-soft bg-surface-2 p-2 sm:w-40 sm:shrink-0 sm:border-b-0 sm:border-r">
            <p className="px-2 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Quick pick</p>
            <ul className="flex gap-1.5 overflow-x-auto pb-1 sm:block sm:space-y-0.5 sm:overflow-visible sm:pb-0">
              {rangePresets.map((preset) => {
                const selected = !draft && activePreset?.id === preset.id;
                return (
                  <li key={preset.id} className="shrink-0">
                    <button
                      type="button"
                      aria-pressed={selected}
                      className={`w-full whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-sm font-semibold transition max-sm:border max-sm:text-xs ${selected ? "bg-blue text-white max-sm:border-blue" : "text-ink hover:bg-surface-3 max-sm:border-line max-sm:bg-surface"}`}
                      onClick={() => choosePreset(preset)}
                    >
                      {preset.label}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="flex-1 p-3">
            <div className="flex items-center justify-between gap-2">
              <button type="button" className={`${secondary} px-2 py-1 text-xs`} aria-label="Previous month" onClick={() => setCursor((current) => shiftMonth(current, -1))}>‹</button>
              <p className="text-sm font-semibold text-ink">{new Date(cursor.year, cursor.month, 1).toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</p>
              <button type="button" className={`${secondary} px-2 py-1 text-xs`} aria-label="Next month" onClick={() => setCursor((current) => shiftMonth(current, 1))}>›</button>
            </div>
            <p className="mt-2 truncate text-center text-xs text-muted-strong">{draft ? `${shown} pick the end day` : shown}</p>
            <div className="mt-3 grid grid-cols-7 text-center text-[11px] font-semibold uppercase text-muted">
              {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((day) => <span key={day}>{day}</span>)}
            </div>
            <div className="mt-1 grid grid-cols-7">
              {cells.map((day, index) => day ? (
                <button
                  key={day}
                  type="button"
                  className={`h-8 text-sm font-semibold tabular-nums ${rangeDayClass(day, rangeStart, rangeEnd, today)}`}
                  onMouseEnter={() => setHover(day)}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => pick(day)}
                >
                  {Number(day.slice(8))}
                </button>
              ) : <span key={`empty-${index}`} />)}
            </div>
            <p className="mt-2 text-center text-[11px] text-muted">Pick a start day, then an end day.</p>
          </div>
        </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

function shiftDay(day: string, delta: number) {
  const [year, month, date] = day.split("-").map(Number);
  return localCalendarDay(new Date(year, month - 1, date + delta));
}

function dayOffset(delta: number) {
  return shiftDay(localCalendarDay(), delta);
}

/** Monday of this week (0), last week (-1), and so on. */
function startOfWeek(weeksAgo: number) {
  const now = new Date();
  const sinceMonday = (now.getDay() + 6) % 7;
  return localCalendarDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - sinceMonday + weeksAgo * 7));
}

function startOfMonth(monthsAgo: number) {
  const now = new Date();
  return localCalendarDay(new Date(now.getFullYear(), now.getMonth() + monthsAgo, 1));
}

function rangeDayClass(day: string, start: string, end: string, today: string) {
  const inRange = day >= start && day <= end;
  if (!inRange) return `rounded-md text-ink hover:bg-surface-2 ${day === today ? "ring-1 ring-inset ring-blue/40" : ""}`;
  if (day === start && day === end) return "rounded-md bg-blue text-white";
  if (day === start) return "rounded-l-md bg-blue text-white";
  if (day === end) return "rounded-r-md bg-blue text-white";
  return "bg-panel text-blue";
}

function monthOf(value: string) {
  const [year, month] = value.split("-").map(Number);
  return { year, month: month - 1 };
}

function shiftMonth(cursor: { year: number; month: number }, delta: number) {
  const date = new Date(cursor.year, cursor.month + delta, 1);
  return { year: date.getFullYear(), month: date.getMonth() };
}

function monthCells(year: number, month: number) {
  const pad = (new Date(year, month, 1).getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = Array.from({ length: pad }, () => null);
  for (let day = 1; day <= count; day += 1) {
    cells.push(`${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

function formatCalendarDay(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function formatCalendarRange(from: string, to: string) {
  if (from === to) return formatCalendarDay(from);
  return `${formatCalendarDay(from)} – ${formatCalendarDay(to)}`;
}

/** Visit Type = the clinic service picked on the visit form; older visits without one show New / Follow-up. */
function VisitTypeBadge({ type, service, code }: { type?: VisitType; service?: string | null; code?: string | null }) {
  if (service) {
    return (
      <span className="inline-flex max-w-48 rounded-full bg-panel px-2.5 py-1 text-xs font-semibold leading-4 text-blue" title={code ? `${service} · ${code}` : service}>
        {service}
      </span>
    );
  }
  if (type === "follow-up") return <span className="inline-flex whitespace-nowrap rounded-full bg-panel px-2.5 py-1 text-xs font-semibold text-blue">Follow-up</span>;
  if (type === "new") return <span className="inline-flex rounded-full bg-surface-2 px-2.5 py-1 text-xs font-semibold text-ink">New</span>;
  return <span className="text-muted">{visitTypeLabel(type)}</span>;
}

function OutcomeBadge({ outcome, hospital }: { outcome: RegistrarOutcome; hospital?: string | null }) {
  const look = outcome === "referred"
    ? { tone: "bg-amaranth-soft text-amaranth", text: "Referred to Hospital", icon: <HospitalGlyph /> }
    : outcome === "left"
      ? { tone: "bg-surface-3 text-muted-strong", text: "Left", icon: <DoorGlyph /> }
      : { tone: "bg-panel text-blue", text: "In Clinic", icon: <BadgeGlyph /> };
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${look.tone}`}>
      <span className="[&_svg]:h-3.5 [&_svg]:w-3.5">{look.icon}</span>
      {outcome === "referred" && hospital ? <span className="max-w-40 truncate" title={`Referred to ${hospital}`}>{hospital}</span> : look.text}
    </span>
  );
}

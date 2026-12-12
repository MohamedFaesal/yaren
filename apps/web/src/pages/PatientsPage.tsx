import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  api,
  appointmentStatusClass,
  investigationStatusClass,
  investigationStatusLabel,
  visitStatusLabel,
  visitTypeLabel,
  type Patient,
  type PatientPageResult,
  type PatientPmi,
  type PatientPmiDocument,
  type PatientPmiInvestigation,
  type PatientPmiInvoice,
  type PatientPmiPayment,
  type PatientVisit,
  type User,
} from "../api";
import { canAct } from "../access";
import { useActiveClinic } from "../ClinicWorkspace";
import { NationalityLabel, nationalityOption } from "../nationalities";
import {
  AgeBadge,
  Detail,
  Filters,
  Page,
  PlusIcon,
  SearchSelect,
  SecretValue,
  StatCard,
  field,
  formatWhen,
  label,
  messageOf,
  primary,
  secondary,
  th,
} from "./ui";
import { money, type BillingTab } from "./BillingSection";
import { VisitRecordWindow, type VisitRecordSection } from "./VisitRecordWindow";

const pageSizeOptions = [5, 10, 20, 50] as const;
const defaultPageSize = 5;

const genderOptions = [
  { value: "", label: "Any biological gender" },
  { value: "male", label: "Male" },
  { value: "female", label: "Female" },
];

const detailTabs = ["overview", "visits", "investigations", "invoices", "payments", "documents"] as const;
type DetailTab = (typeof detailTabs)[number];

const paymentMethodLabels: Record<string, string> = {
  cash: "Cash",
  credit_card: "Card",
  debit_card: "Debit Card",
  bank_transfer: "Bank Transfer",
  online: "Online",
  other: "Other",
};

const invoiceStatusLook: Record<string, { text: string; tone: string }> = {
  draft: { text: "Draft", tone: "bg-surface-3 text-muted-strong" },
  unpaid: { text: "Unpaid", tone: "bg-danger-soft text-danger" },
  partially_paid: { text: "Partially Paid", tone: "bg-warning-soft text-warning" },
  paid: { text: "Paid", tone: "bg-success-soft text-success" },
  settled: { text: "Settled", tone: "bg-amaranth-soft text-amaranth" },
  void: { text: "Void", tone: "bg-surface-3 text-muted" },
};

const documentTypeLabels: Record<string, string> = {
  lab_result: "Lab Result",
  imaging: "Imaging",
  clinical_photo: "Clinical Photo",
  referral: "Referral",
  consent: "Consent",
  medical_records: "Medical Records",
  insurance: "Insurance",
  identification: "Identification",
  other: "Other",
};

function parseDetailTab(value: string | null): DetailTab {
  return detailTabs.includes(value as DetailTab) ? (value as DetailTab) : "overview";
}

export function PatientsPage({ token, actor }: { token: string; actor: User }) {
  const { clinicId } = useActiveClinic();
  const [params, setParams] = useSearchParams();
  const selectedMrn = params.get("patient")?.trim() || null;
  const tab = parseDetailTab(params.get("tab"));

  const [pageSize, setPageSize] = useState<number>(defaultPageSize);
  const [result, setResult] = useState<PatientPageResult>({ items: [], total: 0, total_visits: 0, page: 1, page_size: defaultPageSize });
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [listQuery, setListQuery] = useState("");
  const [gender, setGender] = useState("");
  const [nationality, setNationality] = useState("");
  const [nationalities, setNationalities] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [pmi, setPmi] = useState<PatientPmi | null>(null);
  const [pmiLoading, setPmiLoading] = useState(false);
  const [recordVisit, setRecordVisit] = useState<{
    visitNumber: string;
    section?: VisitRecordSection;
    billingTab?: BillingTab;
  } | null>(null);
  const requestId = useRef(0);
  const detailRequestId = useRef(0);
  const pmiRequestId = useRef(0);

  const canRegister = canAct(actor, "visit", "create");
  const canCreateVisit = canAct(actor, "visit", "create");
  const canViewVisits = canAct(actor, "visit", "view");
  const canViewInvoices = canAct(actor, "invoice", "view");
  const canViewPayments = canAct(actor, "payment", "view");
  const pages = Math.max(1, Math.ceil(result.total / pageSize));
  const start = result.total === 0 ? 0 : (result.page - 1) * pageSize + 1;
  const end = Math.min(result.page * pageSize, result.total);

  const filteredList = useMemo(() => {
    const q = listQuery.trim().toLowerCase();
    if (!q) return result.items;
    return result.items.filter((item) =>
      item.name.toLowerCase().includes(q)
      || item.mrn.toLowerCase().includes(q)
      || (item.phone_number ?? "").toLowerCase().includes(q),
    );
  }, [listQuery, result.items]);

  useEffect(() => {
    api<string[]>("/api/nationalities", {}, token).then(setNationalities).catch(() => setNationalities([]));
  }, [token]);

  useEffect(() => {
    if (query === search) return;
    const timer = setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, search]);

  useEffect(() => {
    setPage(1);
  }, [clinicId]);

  useEffect(() => {
    const id = ++requestId.current;
    const searchParams = new URLSearchParams({ page: String(page), page_size: String(pageSize) });
    if (search) searchParams.set("q", search);
    if (gender) searchParams.set("gender", gender);
    if (nationality) searchParams.set("nationality", nationality);
    if (clinicId) searchParams.set("clinic_id", clinicId);
    setLoading(true);
    setError(null);
    api<PatientPageResult>(`/api/patients?${searchParams}`, {}, token)
      .then((data) => {
        if (id !== requestId.current) return;
        setResult(data);
        setPage(data.page);
      })
      .catch((caught) => {
        if (id === requestId.current) setError(messageOf(caught));
      })
      .finally(() => {
        if (id === requestId.current) setLoading(false);
      });
  }, [token, page, pageSize, search, gender, nationality, clinicId]);

  useEffect(() => {
    if (!selectedMrn) {
      setPatient(null);
      setPmi(null);
      setDetailError(null);
      return;
    }
    const id = ++detailRequestId.current;
    setDetailLoading(true);
    setDetailError(null);
    setPmi(null);
    api<Patient>(`/api/patients/by-mrn/${encodeURIComponent(selectedMrn)}`, {}, token)
      .then((data) => {
        if (id !== detailRequestId.current) return;
        setPatient(data);
      })
      .catch((caught) => {
        if (id !== detailRequestId.current) return;
        setPatient(null);
        setDetailError(messageOf(caught));
      })
      .finally(() => {
        if (id === detailRequestId.current) setDetailLoading(false);
      });
  }, [selectedMrn, token]);

  useEffect(() => {
    if (!patient?.id) {
      setPmi(null);
      return;
    }
    const id = ++pmiRequestId.current;
    setPmiLoading(true);
    api<PatientPmi>(`/api/patients/${patient.id}/pmi`, {}, token)
      .then((data) => {
        if (id !== pmiRequestId.current) return;
        setPmi(data);
      })
      .catch(() => {
        if (id !== pmiRequestId.current) return;
        setPmi(null);
      })
      .finally(() => {
        if (id === pmiRequestId.current) setPmiLoading(false);
      });
  }, [patient?.id, token]);

  function selectPatient(mrn: string) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set("patient", mrn);
      if (!next.get("tab")) next.set("tab", "overview");
      return next;
    }, { replace: true });
  }

  function closePatient() {
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.delete("patient");
      next.delete("tab");
      return next;
    }, { replace: true });
    setPatient(null);
    setPmi(null);
    setDetailError(null);
  }

  function setTab(nextTab: DetailTab) {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (selectedMrn) next.set("patient", selectedMrn);
      next.set("tab", nextTab);
      return next;
    }, { replace: true });
  }

  function openVisit(visitNumber: string, section?: VisitRecordSection, billingTab?: BillingTab) {
    setRecordVisit({ visitNumber, section, billingTab });
  }

  const age = patient ? ageFromBirthdate(patient.birthdate) : null;
  const canWritePatient = patient ? canAct(actor, "patient", "update", { ownerId: patient.added_by }) : false;
  const sortedVisits = useMemo(() => sortVisits(patient?.visits ?? []), [patient?.visits]);
  const firstVisit = sortedVisits.length ? sortedVisits[sortedVisits.length - 1] : null;
  const lastVisit = sortedVisits.length ? sortedVisits[0] : null;
  const outstandingLabel = formatOutstanding(pmi?.summary.outstanding ?? []);
  const tabAllowed =
    tab === "overview"
    || ((tab === "visits") && (canViewVisits || canCreateVisit))
    || (tab === "investigations" && canViewVisits)
    || (tab === "invoices" && canViewInvoices)
    || (tab === "payments" && canViewPayments)
    || (tab === "documents" && canViewVisits);
  const activeTab: DetailTab = tabAllowed ? tab : "overview";

  return (
    <Page
      title="Patient Master Index"
      description="Centralized patient records."
      crumbs={[{ label: "Directory" }, { label: "Patients" }]}
      action={canRegister ? <Link to="/patients/register" className={primary}><PlusIcon />Register New Patient</Link> : null}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}

      <label className={`${label} mb-3 block`}>
        Search
        <input
          className={field}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by MRN, patient name, passport, email, or phone"
        />
      </label>

      <Filters>
        <label className={label}>
          Biological Gender
          <SearchSelect
            value={gender}
            onChange={(value) => { setGender(value); setPage(1); }}
            options={genderOptions}
            placeholder="Any biological gender"
            fixedMenu
          />
        </label>
        <label className={label}>
          Nationality
          <SearchSelect
            value={nationality}
            onChange={(value) => { setNationality(value); setPage(1); }}
            options={[{ value: "", label: "Any nationality" }, ...nationalities.map(nationalityOption)]}
            placeholder="Any nationality"
            fixedMenu
          />
        </label>
      </Filters>

      <div className="mb-5 grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-2">
        <StatCard value={result.total} title="Total Patients" icon="people" tone="green" loading={loading} />
        <StatCard value={result.total_visits ?? 0} title="Total Visits" icon="badge" tone="amber" loading={loading} />
      </div>

      <div className={`grid items-start gap-4 ${selectedMrn ? "lg:grid-cols-[minmax(260px,32%)_minmax(0,1fr)]" : "grid-cols-1"}`}>
        <section className="min-w-0 rounded-2xl border border-line bg-surface shadow-card">
          <div className="border-b border-line px-3 py-3">
            <input
              className={`${field} mt-0`}
              value={listQuery}
              onChange={(event) => setListQuery(event.target.value)}
              placeholder="Search in list…"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[28rem] text-sm">
              <thead className="bg-surface-2">
                <tr>
                  <th className={th}>MRN</th>
                  <th className={th}>Patient Name</th>
                  {!selectedMrn ? (
                    <>
                      <th className={th}>Gender</th>
                      <th className={th}>Nationality</th>
                    </>
                  ) : null}
                  <th className={`${th} text-right`}>Visits</th>
                </tr>
              </thead>
              <tbody>
                {filteredList.length === 0 ? (
                  <tr>
                    <td colSpan={selectedMrn ? 3 : 5} className="px-4 py-8 text-center text-sm text-muted">
                      {loading ? "Loading…" : "No patients match."}
                    </td>
                  </tr>
                ) : (
                  filteredList.map((row) => {
                    const selected = row.mrn === selectedMrn;
                    return (
                      <tr
                        key={row.id}
                        className={`cursor-pointer border-t border-line-soft ${selected ? "bg-panel" : "hover:bg-surface-2"}`}
                        onClick={() => selectPatient(row.mrn)}
                      >
                        <td className="px-3 py-2.5 font-mono text-xs whitespace-nowrap">{row.mrn}</td>
                        <td className="px-3 py-2.5 font-semibold text-ink">{row.name}</td>
                        {!selectedMrn ? (
                          <>
                            <td className="px-3 py-2.5 whitespace-nowrap">{titleCase(row.gender)}</td>
                            <td className="px-3 py-2.5"><NationalityLabel nationality={row.nationality} /></td>
                          </>
                        ) : null}
                        <td className="px-3 py-2.5 text-right">
                          <span className="inline-flex min-w-7 items-center justify-center rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success">
                            {row.visit_count ?? 0}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-muted-strong">
                {result.total === 0 ? "0 shown" : `${start}–${end} of ${result.total}`}
              </p>
              <label className="inline-flex items-center gap-1.5 text-xs text-muted-strong">
                Rows
                <select
                  className="rounded-lg border border-line-strong bg-surface px-2 py-1 text-xs text-ink outline-none focus:border-blue"
                  value={pageSize}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                >
                  {pageSizeOptions.map((size) => (
                    <option key={size} value={size}>{size}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex gap-1.5">
              <button type="button" className={`${secondary} h-8 px-2.5 text-xs disabled:opacity-50`} disabled={loading || result.page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>Prev</button>
              <button type="button" className={`${secondary} h-8 px-2.5 text-xs disabled:opacity-50`} disabled={loading || result.page >= pages} onClick={() => setPage((current) => current + 1)}>Next</button>
            </div>
          </div>
        </section>

        {selectedMrn ? (
          <section className="min-w-0 space-y-4">
            {detailLoading && !patient ? (
              <div className="rounded-2xl border border-line bg-surface px-5 py-16 text-center text-sm text-muted">Loading patient…</div>
            ) : detailError ? (
              <div className="rounded-2xl border border-danger/30 bg-danger-soft px-5 py-8 text-sm text-danger">{detailError}</div>
            ) : patient ? (
              <>
                <div className="rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-xl font-bold text-ink">{patient.name}</h2>
                        {age != null ? <AgeBadge age={age} /> : null}
                      </div>
                      <p className="mt-1 font-mono text-sm text-muted-strong">{patient.mrn}</p>
                      <div className="mt-3 grid gap-x-4 gap-y-2 text-sm sm:grid-cols-2 xl:grid-cols-3">
                        <Meta label="Gender" value={titleCase(patient.gender)} />
                        <Meta label="Date of birth" value={formatDay(patient.birthdate)} />
                        <Meta label="Phone" value={<SecretValue value={patient.phone_number} mono />} />
                        <Meta label="Nationality" value={<NationalityLabel nationality={patient.nationality} />} />
                        <Meta label="First visit" value={firstVisit ? formatWhen(firstVisit.created_at) : "—"} />
                        <Meta label="Last visit" value={lastVisit ? formatWhen(lastVisit.created_at) : "—"} />
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {canCreateVisit ? (
                        <Link to={`/patients/${patient.mrn}/visits/new`} className={primary}>
                          <PlusIcon />New Visit
                        </Link>
                      ) : null}
                      {canWritePatient ? (
                        <Link to={`/patients/${patient.mrn}/edit`} className={secondary}>Edit Patient</Link>
                      ) : null}
                      <button
                        type="button"
                        className="inline-grid h-9 w-9 place-items-center rounded-lg border border-line text-muted-strong hover:border-blue hover:text-blue"
                        aria-label="Close patient view"
                        onClick={closePatient}
                      >
                        <CloseIcon />
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
                    <MiniStat label="Total Visits" value={String(patient.visits?.length ?? patient.visit_count ?? 0)} />
                    <MiniStat label="Last Visit" value={lastVisit ? formatDay(lastVisit.created_at.slice(0, 10)) : "—"} />
                    <MiniStat label="Total Invoices" value={pmiLoading && !pmi ? "…" : String(pmi?.summary.total_invoices ?? 0)} />
                    <MiniStat label="Outstanding Balance" value={pmiLoading && !pmi ? "…" : outstandingLabel} />
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-surface shadow-card">
                  <div className="flex flex-wrap gap-1 border-b border-line px-3 pt-3" role="tablist" aria-label="Patient sections">
                    <TabButton selected={activeTab === "overview"} onClick={() => setTab("overview")}>Overview</TabButton>
                    {canViewVisits || canCreateVisit ? (
                      <TabButton selected={activeTab === "visits"} onClick={() => setTab("visits")}>
                        Visits History
                        <TabCount selected={activeTab === "visits"} value={patient.visits?.length ?? 0} />
                      </TabButton>
                    ) : null}
                    {canViewVisits ? (
                      <TabButton selected={activeTab === "investigations"} onClick={() => setTab("investigations")}>
                        Investigations
                        <TabCount selected={activeTab === "investigations"} value={pmi?.summary.investigation_count ?? 0} />
                      </TabButton>
                    ) : null}
                    {canViewInvoices ? (
                      <TabButton selected={activeTab === "invoices"} onClick={() => setTab("invoices")}>
                        Invoices
                        <TabCount selected={activeTab === "invoices"} value={pmi?.summary.total_invoices ?? 0} />
                      </TabButton>
                    ) : null}
                    {canViewPayments ? (
                      <TabButton selected={activeTab === "payments"} onClick={() => setTab("payments")}>
                        Payments
                        <TabCount selected={activeTab === "payments"} value={pmi?.summary.payment_count ?? 0} />
                      </TabButton>
                    ) : null}
                    {canViewVisits ? (
                      <TabButton selected={activeTab === "documents"} onClick={() => setTab("documents")}>
                        Documents
                        <TabCount selected={activeTab === "documents"} value={pmi?.summary.document_count ?? 0} />
                      </TabButton>
                    ) : null}
                  </div>

                  <div className="p-4 sm:p-5">
                    {activeTab === "overview" ? (
                      <div className="space-y-6">
                        <div>
                          <h3 className="mb-3 text-sm font-semibold text-ink">Patient information</h3>
                          <Detail items={[
                            { label: "Full name", value: patient.name },
                            { label: "MRN", value: patient.mrn },
                            { label: "Passport / National ID", value: patient.identity_number || "—" },
                            { label: "Birth date", value: formatDay(patient.birthdate) },
                            { label: "Age", value: age != null ? <AgeBadge age={age} /> : "—" },
                            { label: "Biological gender", value: titleCase(patient.gender) },
                            { label: "Nationality", value: <NationalityLabel nationality={patient.nationality} /> },
                          ]} />
                        </div>
                        <div>
                          <h3 className="mb-3 text-sm font-semibold text-ink">Contact</h3>
                          <Detail items={[
                            { label: "Phone", value: <SecretValue value={patient.phone_number} mono /> },
                            { label: "Alternative phone", value: <SecretValue value={patient.alternative_phone_number} mono /> },
                            { label: "Email", value: patient.email || "—" },
                            { label: "Home address", value: patient.home_address || "—" },
                            { label: "Added by", value: patient.added_by_name },
                            { label: "Created", value: formatWhen(patient.created_at) },
                          ]} />
                        </div>
                      </div>
                    ) : null}

                    {activeTab === "visits" ? (
                      <VisitsHistoryPanel
                        visits={sortedVisits}
                        patientMrn={patient.mrn}
                        canCreate={canCreateVisit}
                        onView={(visitNumber) => openVisit(visitNumber)}
                      />
                    ) : null}

                    {activeTab === "investigations" ? (
                      <InvestigationsPanel
                        loading={pmiLoading && !pmi}
                        items={pmi?.investigations ?? []}
                        onView={(visitNumber) => openVisit(visitNumber, "investigations")}
                      />
                    ) : null}

                    {activeTab === "invoices" ? (
                      <InvoicesPanel
                        loading={pmiLoading && !pmi}
                        items={pmi?.invoices ?? []}
                        onView={(visitNumber) => openVisit(visitNumber, "billing", "invoice")}
                      />
                    ) : null}

                    {activeTab === "payments" ? (
                      <PaymentsPanel
                        loading={pmiLoading && !pmi}
                        items={pmi?.payments ?? []}
                        onView={(visitNumber) => openVisit(visitNumber, "billing", "payments")}
                      />
                    ) : null}

                    {activeTab === "documents" ? (
                      <DocumentsPanel
                        loading={pmiLoading && !pmi}
                        items={pmi?.documents ?? []}
                        onViewVisit={(visitNumber) => openVisit(visitNumber, "documents")}
                      />
                    ) : null}
                  </div>
                </div>
              </>
            ) : null}
          </section>
        ) : null}
      </div>

      {recordVisit ? (
        <VisitRecordWindow
          token={token}
          visitNumber={recordVisit.visitNumber}
          initialSection={recordVisit.section}
          initialBillingTab={recordVisit.billingTab}
          onClose={() => setRecordVisit(null)}
        />
      ) : null}
    </Page>
  );
}

function VisitsHistoryPanel({
  visits,
  patientMrn,
  canCreate,
  onView,
}: {
  visits: PatientVisit[];
  patientMrn: string;
  canCreate: boolean;
  onView: (visitNumber: string) => void;
}) {
  if (visits.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-line bg-surface-2 px-5 py-10 text-center">
        <p className="text-sm font-semibold text-ink">No visits yet</p>
        <p className="mt-1 text-sm text-muted-strong">Register a visit to start this patient’s care history.</p>
        {canCreate ? (
          <Link to={`/patients/${patientMrn}/visits/new`} className={`${primary} mt-4`}>
            <PlusIcon />New Visit
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-strong">{visits.length} visit{visits.length === 1 ? "" : "s"} · newest first</p>
        {canCreate ? (
          <Link to={`/patients/${patientMrn}/visits/new`} className={`${secondary} h-8 px-3 text-xs`}>
            <PlusIcon />New Visit
          </Link>
        ) : null}
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="min-w-full text-sm">
          <thead className="bg-surface-2">
            <tr>
              <th className={th}>Visit ID</th>
              <th className={th}>Date & time</th>
              <th className={th}>Visit type</th>
              <th className={th}>Doctor</th>
              <th className={th}>Status</th>
              <th className={`${th} text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visits.map((visit) => (
              <tr key={visit.id} className="border-t border-line-soft">
                <td className="px-3 py-2.5 font-mono text-xs">{visit.visit_number}</td>
                <td className="whitespace-nowrap px-3 py-2.5">{formatWhen(visit.created_at)}</td>
                <td className="px-3 py-2.5">
                  {visit.professional_service_name || visitTypeLabel(visit.visit_type)}
                </td>
                <td className="px-3 py-2.5">{visit.assigned_doctor_name ?? "—"}</td>
                <td className="px-3 py-2.5">
                  <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${appointmentStatusClass(visit.status ?? "")}`}>
                    {visitStatusLabel(visit.status)}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right">
                  {visit.visit_number ? (
                    <button
                      type="button"
                      className={`${secondary} h-8 px-2.5 text-xs`}
                      onClick={() => onView(visit.visit_number!)}
                    >
                      View
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InvestigationsPanel({
  loading,
  items,
  onView,
}: {
  loading: boolean;
  items: PatientPmiInvestigation[];
  onView: (visitNumber: string) => void;
}) {
  if (loading) return <p className="py-10 text-center text-sm text-muted">Loading investigations…</p>;
  if (items.length === 0) {
    return <EmptyTab title="No investigations yet" body="Lab and imaging orders for this patient will appear here." />;
  }
  return (
    <div>
      <p className="mb-3 text-sm text-muted-strong">{items.length} investigation{items.length === 1 ? "" : "s"} · newest first</p>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="min-w-full text-sm">
          <thead className="bg-surface-2">
            <tr>
              <th className={th}>Investigation</th>
              <th className={th}>Visit ID</th>
              <th className={th}>Ordered</th>
              <th className={th}>Status</th>
              <th className={`${th} text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-line-soft">
                <td className="px-3 py-2.5">
                  <p className="font-semibold text-ink">{item.name}</p>
                  {item.code ? <p className="font-mono text-xs text-muted">{item.code}</p> : null}
                </td>
                <td className="px-3 py-2.5 font-mono text-xs">{item.visit_number}</td>
                <td className="whitespace-nowrap px-3 py-2.5">{formatWhen(item.ordered_at)}</td>
                <td className="px-3 py-2.5">
                  <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${investigationStatusClass(item.status)}`}>
                    {investigationStatusLabel(item.status)}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <button type="button" className={`${secondary} h-8 px-2.5 text-xs`} onClick={() => onView(item.visit_number)}>View</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InvoicesPanel({
  loading,
  items,
  onView,
}: {
  loading: boolean;
  items: PatientPmiInvoice[];
  onView: (visitNumber: string) => void;
}) {
  if (loading) return <p className="py-10 text-center text-sm text-muted">Loading invoices…</p>;
  if (items.length === 0) {
    return <EmptyTab title="No invoices yet" body="Invoices created for this patient’s visits will appear here." />;
  }
  return (
    <div>
      <p className="mb-3 text-sm text-muted-strong">{items.length} invoice{items.length === 1 ? "" : "s"} · newest first</p>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="min-w-full text-sm">
          <thead className="bg-surface-2">
            <tr>
              <th className={th}>Invoice No.</th>
              <th className={th}>Date & time</th>
              <th className={th}>Visits linked</th>
              <th className={th}>Total</th>
              <th className={th}>Status</th>
              <th className={`${th} text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const look = invoiceStatusLook[item.payment_status] ?? invoiceStatusLook.unpaid;
              return (
                <tr key={item.id} className="border-t border-line-soft">
                  <td className="px-3 py-2.5 font-mono text-xs font-semibold">{item.invoice_number}</td>
                  <td className="whitespace-nowrap px-3 py-2.5">{formatWhen(item.issued_at ?? item.created_at)}</td>
                  <td className="px-3 py-2.5">
                    <span className="inline-flex rounded-full bg-panel px-2.5 py-1 text-xs font-semibold text-blue">
                      {item.visits_linked} visit{item.visits_linked === 1 ? "" : "s"}
                    </span>
                    <p className="mt-0.5 font-mono text-[11px] text-muted">{item.visit_number}</p>
                  </td>
                  <td className="px-3 py-2.5 font-semibold tabular-nums">{money(item.currency, item.total)}</td>
                  <td className="px-3 py-2.5">
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${look.tone}`}>{look.text}</span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button type="button" className={`${secondary} h-8 px-2.5 text-xs`} onClick={() => onView(item.visit_number)}>View</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PaymentsPanel({
  loading,
  items,
  onView,
}: {
  loading: boolean;
  items: PatientPmiPayment[];
  onView: (visitNumber: string) => void;
}) {
  if (loading) return <p className="py-10 text-center text-sm text-muted">Loading payments…</p>;
  if (items.length === 0) {
    return <EmptyTab title="No payments yet" body="Payments recorded against this patient’s invoices will appear here." />;
  }
  return (
    <div>
      <p className="mb-3 text-sm text-muted-strong">{items.length} payment{items.length === 1 ? "" : "s"} · newest first</p>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="min-w-full text-sm">
          <thead className="bg-surface-2">
            <tr>
              <th className={th}>Payment No.</th>
              <th className={th}>Date & time</th>
              <th className={th}>Invoice No.</th>
              <th className={th}>Amount</th>
              <th className={th}>Method</th>
              <th className={th}>Status</th>
              <th className={`${th} text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-line-soft">
                <td className="px-3 py-2.5 font-mono text-xs font-semibold">{item.payment_number}</td>
                <td className="whitespace-nowrap px-3 py-2.5">{formatWhen(item.received_at)}</td>
                <td className="px-3 py-2.5 font-mono text-xs">{item.invoice_number}</td>
                <td className="px-3 py-2.5 font-semibold tabular-nums">{money(item.currency, item.amount)}</td>
                <td className="px-3 py-2.5">{paymentMethodLabels[item.method] ?? item.method}</td>
                <td className="px-3 py-2.5">
                  <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${item.status === "recorded" ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>
                    {item.status === "recorded" ? "Paid" : "Voided"}
                  </span>
                </td>
                <td className="px-3 py-2.5 text-right">
                  <button type="button" className={`${secondary} h-8 px-2.5 text-xs`} onClick={() => onView(item.visit_number)}>View</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DocumentsPanel({
  loading,
  items,
  onViewVisit,
}: {
  loading: boolean;
  items: PatientPmiDocument[];
  onViewVisit: (visitNumber: string) => void;
}) {
  if (loading) return <p className="py-10 text-center text-sm text-muted">Loading documents…</p>;
  if (items.length === 0) {
    return <EmptyTab title="No documents yet" body="Uploaded files and registration forms for this patient will appear here." />;
  }
  const uploaded = items.filter((item) => !item.registration).length;
  const system = items.filter((item) => item.registration).length;
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-3 text-sm text-muted-strong">
        <span><b className="text-ink">{items.length}</b> total</span>
        <span><b className="text-ink">{uploaded}</b> uploaded</span>
        <span><b className="text-ink">{system}</b> registration</span>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line">
        <table className="min-w-full text-sm">
          <thead className="bg-surface-2">
            <tr>
              <th className={th}>Document</th>
              <th className={th}>Type</th>
              <th className={th}>Source</th>
              <th className={th}>Visit</th>
              <th className={th}>Date & time</th>
              <th className={th}>Size</th>
              <th className={`${th} text-right`}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-line-soft">
                <td className="px-3 py-2.5">
                  <p className="font-semibold text-ink">{item.title}</p>
                  <p className="truncate text-xs text-muted">{item.original_name}</p>
                </td>
                <td className="px-3 py-2.5">{documentTypeLabels[item.document_type] ?? titleCase(item.document_type.replaceAll("_", " "))}</td>
                <td className="px-3 py-2.5">
                  <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${item.registration ? "bg-panel text-blue" : "bg-success-soft text-success"}`}>
                    {item.registration ? "Registration" : titleCase(item.source)}
                  </span>
                </td>
                <td className="px-3 py-2.5 font-mono text-xs">{item.visit_number ?? "—"}</td>
                <td className="whitespace-nowrap px-3 py-2.5">{formatWhen(item.created_at)}</td>
                <td className="px-3 py-2.5 tabular-nums text-muted-strong">{formatBytes(item.size_bytes)}</td>
                <td className="px-3 py-2.5 text-right">
                  <div className="inline-flex gap-1.5">
                    {item.visit_number ? (
                      <button type="button" className={`${secondary} h-8 px-2.5 text-xs`} onClick={() => onViewVisit(item.visit_number!)}>View</button>
                    ) : null}
                    <a className={`${secondary} inline-flex h-8 items-center px-2.5 text-xs`} href={item.file_url} target="_blank" rel="noreferrer">Open</a>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EmptyTab({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-line bg-surface-2 px-5 py-10 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      <p className="mt-1 text-sm text-muted-strong">{body}</p>
    </div>
  );
}

function TabButton({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={`inline-flex items-center gap-2 rounded-t-lg px-3 py-2 text-sm font-semibold ${selected ? "bg-surface text-ink shadow-[inset_0_-2px_0_0_var(--blue)]" : "text-muted hover:text-ink"}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function TabCount({ selected, value }: { selected: boolean; value: number }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs ${selected ? "bg-panel text-blue" : "bg-surface-3 text-muted"}`}>
      {value}
    </span>
  );
}

function Meta({ label: metaLabel, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{metaLabel}</p>
      <div className="mt-0.5 font-medium text-ink">{value}</div>
    </div>
  );
}

function MiniStat({ label: statLabel, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface-2 px-3 py-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{statLabel}</p>
      <p className="mt-1 truncate text-sm font-semibold text-ink">{value}</p>
    </div>
  );
}

function sortVisits(visits: PatientVisit[]) {
  return [...visits].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

function titleCase(value: string) {
  return value.slice(0, 1).toUpperCase() + value.slice(1);
}

function formatDay(value: string) {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function ageFromBirthdate(birthdate: string) {
  const birth = new Date(`${birthdate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const month = now.getMonth() - birth.getMonth();
  if (month < 0 || (month === 0 && now.getDate() < birth.getDate())) age -= 1;
  return age;
}

function formatOutstanding(rows: { currency: string; amount: number }[]) {
  if (rows.length === 0) return money("EUR", 0);
  return rows.map((row) => money(row.currency, row.amount)).join(" · ");
}

function formatBytes(bytes: number) {
  if (!bytes || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

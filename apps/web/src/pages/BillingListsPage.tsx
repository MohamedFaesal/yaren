import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router";
import {
  api,
  type InvoiceListPage,
  type InvoicePaymentStatus,
  type PaymentListPage,
  type PaymentMethod,
  type User,
} from "../api";
import { useActiveClinic } from "../ClinicWorkspace";
import { downloadCsv, type CsvCell } from "../csv";
import { useToast } from "../toast";
import { methodLabels, money, statusLook, type BillingTab } from "./BillingSection";
import { DataTable, Filters, Page, SearchSelect, field, label, messageOf, primary, secondary, th } from "./ui";
import { VisitRecordWindow } from "./VisitRecordWindow";

/*
 * The Invoices and Payments pages: every invoice or payment the user may see, newest first.
 * The status chips count what matches the search and dates, so a click lists exactly that many.
 */

const pageSize = 20;
/** The most rows one CSV export holds; the server refuses more. */
const exportLimit = 5000;

const invoiceChips: { value: "" | InvoicePaymentStatus; label: string }[] = [
  { value: "", label: "All" },
  { value: "unpaid", label: "Unpaid" },
  { value: "partially_paid", label: "Partially Paid" },
  { value: "paid", label: "Paid" },
  { value: "settled", label: "Settled" },
  { value: "draft", label: "Draft" },
  { value: "void", label: "Void" },
];

const paymentChips: { value: "" | "recorded" | "voided"; label: string }[] = [
  { value: "", label: "All" },
  { value: "recorded", label: "Paid" },
  { value: "voided", label: "Voided" },
];

export function InvoicesPage({ token }: { token: string; actor: User }) {
  const list = useBillingList<InvoiceListPage, "" | InvoicePaymentStatus>(token, "/api/invoices", emptyInvoices);
  const { result, loading, error, status, setStatus, filtersActive } = list;
  const [record, setRecord] = useState<{ visitNumber: string; tab: BillingTab } | null>(null);

  return (
    <Page
      title="Invoices"
      description="Every invoice across your clinics, newest first. Open one to see its items, payments and attachments."
      crumbs={[{ label: "Billing" }, { label: "Invoices" }]}
      action={<ExportButton list={list} noun="invoices" toRows={invoiceRows} />}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      <ListFilters list={list} placeholder="Invoice no., patient, MRN, or visit no." />
      <MoneyStrip
        loading={loading}
        title="Outstanding"
        empty="Nothing outstanding"
        amounts={result.outstanding.map((row) => money(row.currency, row.amount))}
      />
      <Chips>
        {invoiceChips.map((chip) => (
          <Chip
            key={chip.value || "all"}
            label={chip.label}
            count={chip.value ? result.summary[chip.value] : result.summary.all}
            selected={status === chip.value}
            onClick={() => setStatus(chip.value)}
          />
        ))}
      </Chips>
      <ShowingLine list={list} />
      <DataTable>
        <thead className="bg-surface-2">
          <tr>
            <th className={th}>Invoice No.</th>
            <th className={th}>Date</th>
            <th className={th}>Patient</th>
            <th className={th}>Clinic</th>
            <th className={th}>Visits</th>
            <th className={`${th} text-right`}>Total</th>
            <th className={`${th} text-right`}>Paid</th>
            <th className={`${th} text-right`}>Outstanding</th>
            <th className={th}>Status</th>
            <th className={th}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {result.items.length === 0 ? (
            <EmptyRow columns={10} loading={loading} text={filtersActive ? "No invoices match these filters." : "No invoices yet."} />
          ) : result.items.map((item) => {
            const look = statusLook[item.payment_status] ?? statusLook.unpaid;
            return (
              <tr
                key={item.id}
                className="cursor-pointer border-t border-line-soft hover:bg-surface-2"
                onClick={() => setRecord({ visitNumber: item.visit_number, tab: "invoice" })}
              >
                <td className="px-4 py-3 font-mono text-xs font-semibold">{item.invoice_number}</td>
                <td className="whitespace-nowrap px-4 py-3 text-sm">{formatWhen(item.issued_at ?? item.created_at)}</td>
                <td className="px-4 py-3"><PatientCell id={item.patient_mrn} name={item.patient_name} /></td>
                <td className="px-4 py-3 text-sm">{item.clinic_name}</td>
                <td className="px-4 py-3">
                  <span className="inline-flex rounded-full bg-panel px-2.5 py-1 text-xs font-semibold text-blue">
                    {item.visits_linked} visit{item.visits_linked === 1 ? "" : "s"}
                  </span>
                  <span className="mt-0.5 block font-mono text-[11px] text-muted">{item.visit_number}</span>
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(item.currency, item.total)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{money(item.currency, item.paid)}</td>
                <td className={`px-4 py-3 text-right tabular-nums ${item.outstanding > 0 ? "font-semibold text-danger" : "text-muted"}`}>
                  {money(item.currency, item.outstanding)}
                </td>
                <td className="px-4 py-3">
                  <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${look.tone}`}>{look.text}</span>
                </td>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    className={`${secondary} h-8 px-2.5 text-xs`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setRecord({ visitNumber: item.visit_number, tab: "invoice" });
                    }}
                  >
                    View
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      <Pager list={list} />
      {record ? (
        <VisitRecordWindow
          token={token}
          visitNumber={record.visitNumber}
          initialSection="billing"
          initialBillingTab={record.tab}
          onClose={() => {
            setRecord(null);
            list.reload();
          }}
        />
      ) : null}
    </Page>
  );
}

export function PaymentsPage({ token }: { token: string; actor: User }) {
  const list = useBillingList<PaymentListPage, "" | "recorded" | "voided">(token, "/api/payments", emptyPayments);
  const { result, loading, error, status, setStatus, filtersActive, method, setMethod } = list;
  const [record, setRecord] = useState<string | null>(null);

  return (
    <Page
      title="Payments"
      description="Every payment received across your clinics, newest first. Open one to see its invoice."
      crumbs={[{ label: "Billing" }, { label: "Payments" }]}
      action={<ExportButton list={list} noun="payments" toRows={paymentRows} />}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}
      <ListFilters list={list} placeholder="Payment no., invoice no., patient, MRN, or reference">
        <label className={label}>Method
          <SearchSelect
            value={method}
            onChange={(value) => setMethod(value as "" | PaymentMethod)}
            options={[
              { value: "", label: "Any method" },
              ...(Object.keys(methodLabels) as PaymentMethod[]).map((value) => ({ value, label: methodLabels[value] })),
            ]}
            placeholder="Any method"
          />
        </label>
      </ListFilters>
      <MoneyStrip
        loading={loading}
        title="Received"
        empty="No payments received"
        amounts={result.received.map((row) => money(row.currency, row.amount))}
        note={result.received.length > 1 ? `≈ ${money("EUR", result.received_eur)} in total` : undefined}
      />
      <Chips>
        {paymentChips.map((chip) => (
          <Chip
            key={chip.value || "all"}
            label={chip.label}
            count={chip.value ? result.summary[chip.value] : result.summary.all}
            selected={status === chip.value}
            onClick={() => setStatus(chip.value)}
          />
        ))}
      </Chips>
      <ShowingLine list={list} />
      <DataTable>
        <thead className="bg-surface-2">
          <tr>
            <th className={th}>Payment No.</th>
            <th className={th}>Date</th>
            <th className={th}>Patient</th>
            <th className={th}>Invoice No.</th>
            <th className={`${th} text-right`}>Amount</th>
            <th className={th}>Method</th>
            <th className={th}>Received by</th>
            <th className={th}>Status</th>
            <th className={th}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {result.items.length === 0 ? (
            <EmptyRow columns={9} loading={loading} text={filtersActive ? "No payments match these filters." : "No payments yet."} />
          ) : result.items.map((item) => (
            <tr
              key={item.id}
              className="cursor-pointer border-t border-line-soft hover:bg-surface-2"
              onClick={() => setRecord(item.visit_number)}
            >
              <td className="px-4 py-3 font-mono text-xs font-semibold">{item.payment_number}</td>
              <td className="whitespace-nowrap px-4 py-3 text-sm">{formatWhen(item.received_at)}</td>
              <td className="px-4 py-3"><PatientCell id={item.patient_mrn} name={item.patient_name} /></td>
              <td className="px-4 py-3">
                <span className="font-mono text-xs">{item.invoice_number}</span>
                <span className="block text-xs text-muted">{item.clinic_name}</span>
              </td>
              <td className={`px-4 py-3 text-right font-semibold tabular-nums ${item.status === "voided" ? "text-muted line-through" : ""}`}>
                {money(item.currency, item.amount)}
                {item.currency !== "EUR" ? <span className="block text-xs font-normal text-muted">≈ {money("EUR", item.eur_amount)}</span> : null}
              </td>
              <td className="px-4 py-3 text-sm">
                {methodLabels[item.method] ?? item.method}
                {item.reference ? <span className="block font-mono text-[11px] text-muted">{item.reference}</span> : null}
              </td>
              <td className="px-4 py-3 text-sm">{item.received_by_name}</td>
              <td className="px-4 py-3">
                <span
                  className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${item.status === "recorded" ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}
                  title={item.status === "voided" && item.void_reason ? `Voided: ${item.void_reason}` : undefined}
                >
                  {item.status === "recorded" ? "Paid" : "Voided"}
                </span>
              </td>
              <td className="px-4 py-3">
                <button
                  type="button"
                  className={`${secondary} h-8 px-2.5 text-xs`}
                  onClick={(event) => {
                    event.stopPropagation();
                    setRecord(item.visit_number);
                  }}
                >
                  View
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      <Pager list={list} />
      {record ? (
        <VisitRecordWindow
          token={token}
          visitNumber={record}
          initialSection="billing"
          initialBillingTab="payments"
          onClose={() => {
            setRecord(null);
            list.reload();
          }}
        />
      ) : null}
    </Page>
  );
}

function invoiceRows(page: InvoiceListPage): CsvCell[][] {
  return [
    ["Invoice No.", "Date", "Status", "Patient", "MRN", "Clinic", "Visit No.", "Visits", "Currency", "Total", "Paid", "Written off", "Outstanding"],
    ...page.items.map((item) => [
      item.invoice_number,
      csvWhen(item.issued_at ?? item.created_at),
      (statusLook[item.payment_status] ?? statusLook.unpaid).text,
      item.patient_name,
      item.patient_mrn,
      item.clinic_name,
      item.visit_number,
      item.visits_linked,
      item.currency,
      item.total,
      item.paid,
      item.written_off,
      item.outstanding,
    ]),
  ];
}

function paymentRows(page: PaymentListPage): CsvCell[][] {
  return [
    ["Payment No.", "Date", "Status", "Patient", "MRN", "Clinic", "Invoice No.", "Visit No.", "Amount", "Currency", "Amount in EUR", "Method", "Reference", "Received by", "Voided on", "Void reason"],
    ...page.items.map((item) => [
      item.payment_number,
      csvWhen(item.received_at),
      item.status === "recorded" ? "Paid" : "Voided",
      item.patient_name,
      item.patient_mrn,
      item.clinic_name,
      item.invoice_number,
      item.visit_number,
      item.amount,
      item.currency,
      item.eur_amount,
      methodLabels[item.method] ?? item.method,
      item.reference,
      item.received_by_name,
      item.voided_at ? csvWhen(item.voided_at) : "",
      item.void_reason,
    ]),
  ];
}

/** "2026-12-18 14:05" in the viewer's time, which spreadsheets read as a date. */
function csvWhen(value: string) {
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const emptyInvoices: InvoiceListPage = {
  items: [],
  total: 0,
  page: 1,
  page_size: pageSize,
  summary: { all: 0, draft: 0, unpaid: 0, partially_paid: 0, paid: 0, settled: 0, void: 0 },
  outstanding: [],
};

const emptyPayments: PaymentListPage = {
  items: [],
  total: 0,
  page: 1,
  page_size: pageSize,
  summary: { all: 0, recorded: 0, voided: 0 },
  received: [],
  received_eur: 0,
};

/** Search, dates, method, status and paging for one list, reloaded whenever any of them changes. */
function useBillingList<T extends { total: number; page: number }, S extends string>(token: string, path: string, empty: T) {
  const { clinicId } = useActiveClinic();
  const [result, setResult] = useState<T>(empty);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [from, setFromState] = useState("");
  const [to, setToState] = useState("");
  const [method, setMethodState] = useState<"" | PaymentMethod>("");
  const [status, setStatusState] = useState<S>("" as S);
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    if (query.trim() === search) return;
    const timer = setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [query, search]);

  useEffect(() => {
    setPage(1);
  }, [clinicId]);

  const filterParams = () => {
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (status) params.set("status", status);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (method) params.set("method", method);
    if (clinicId) params.set("clinic_id", clinicId);
    return params;
  };

  useEffect(() => {
    const id = ++requestId.current;
    const params = filterParams();
    params.set("page", String(page));
    params.set("page_size", String(pageSize));
    setLoading(true);
    setError(null);
    api<T>(`${path}?${params}`, {}, token)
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
  }, [token, path, page, search, status, from, to, method, clinicId, reloadKey]);

  const restart = <V,>(set: (value: V) => void) => (value: V) => {
    set(value);
    setPage(1);
  };

  return {
    result,
    loading,
    error,
    query,
    setQuery,
    search,
    from,
    setFrom: restart(setFromState),
    to,
    setTo: restart(setToState),
    method,
    setMethod: restart(setMethodState),
    status,
    setStatus: restart(setStatusState),
    page,
    setPage,
    reload: () => setReloadKey((key) => key + 1),
    /** Every row that matches the filters, up to exportLimit, for the CSV. */
    fetchAll: () => {
      const params = filterParams();
      params.set("export", "1");
      params.set("page", "1");
      params.set("page_size", String(exportLimit));
      return api<T>(`${path}?${params}`, {}, token);
    },
    filtersActive: Boolean(search || from || to || method || status),
  };
}

/** What the shared filters, counts line and pager need from either list. */
type BillingList = {
  result: { total: number; page: number };
  loading: boolean;
  query: string;
  setQuery: (value: string) => void;
  from: string;
  setFrom: (value: string) => void;
  to: string;
  setTo: (value: string) => void;
  setPage: (page: number) => void;
};

function ListFilters({ list, placeholder, children }: { list: BillingList; placeholder: string; children?: ReactNode }) {
  return (
    <Filters>
      <label className={label}>Search
        <input className={field} value={list.query} onChange={(event) => list.setQuery(event.target.value)} placeholder={placeholder} />
      </label>
      <label className={label}>From
        <input type="date" className={field} value={list.from} max={list.to || undefined} onChange={(event) => list.setFrom(event.target.value)} />
      </label>
      <label className={label}>To
        <input type="date" className={field} value={list.to} min={list.from || undefined} onChange={(event) => list.setTo(event.target.value)} />
      </label>
      {children}
    </Filters>
  );
}

function ExportButton<T extends { total: number }>({
  list,
  noun,
  toRows,
}: {
  list: { result: { total: number }; from: string; to: string; fetchAll: () => Promise<T> };
  noun: "invoices" | "payments";
  toRows: (page: T) => CsvCell[][];
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const empty = list.result.total === 0;

  async function run() {
    setBusy(true);
    try {
      const page = await list.fetchAll();
      const rows = toRows(page);
      const dates = list.from || list.to ? `${list.from || "start"}_to_${list.to || "today"}` : todayStamp();
      downloadCsv(`${noun}-${dates}.csv`, rows);
      const count = rows.length - 1;
      if (page.total > count) {
        toast.error("Only part of the list was saved", `The CSV holds the newest ${count.toLocaleString("en-US")} of ${page.total.toLocaleString("en-US")} ${noun}. Narrow the dates to save the rest.`);
      } else {
        toast.success("CSV downloaded", `${count.toLocaleString("en-US")} ${count === 1 ? noun.slice(0, -1) : noun} saved.`);
      }
    } catch (caught) {
      toast.error("Couldn't download the CSV", messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`${primary} disabled:opacity-50`}
      disabled={busy || empty}
      title={empty ? `No ${noun} to download` : `Download the ${noun} that match the filters`}
      onClick={run}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11" /><path d="M7.5 10.5 12 15l4.5-4.5" /><path d="M5 19h14" /></svg>
      {busy ? "Preparing…" : "Download CSV"}
    </button>
  );
}

function todayStamp() {
  const date = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function MoneyStrip({ loading, title, empty, amounts, note }: { loading: boolean; title: string; empty: string; amounts: string[]; note?: string }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-2xl border border-line bg-surface px-4 py-3 shadow-card">
      <span className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</span>
      {loading && amounts.length === 0 ? (
        <span className="text-sm text-muted">…</span>
      ) : amounts.length === 0 ? (
        <span className="text-sm text-muted-strong">{empty}</span>
      ) : (
        amounts.map((amount) => <span key={amount} className="text-lg font-bold tabular-nums text-ink">{amount}</span>)
      )}
      {note ? <span className="text-sm text-muted-strong">{note}</span> : null}
    </div>
  );
}

function Chips({ children }: { children: ReactNode }) {
  return <div className="mb-3 flex flex-wrap gap-1.5">{children}</div>;
}

function Chip({ label: text, count, selected, onClick }: { label: string; count: number; selected: boolean; onClick: () => void }) {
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

function ShowingLine({ list }: { list: BillingList }) {
  const { result, loading } = list;
  const start = result.total === 0 ? 0 : (result.page - 1) * pageSize + 1;
  const end = Math.min(result.page * pageSize, result.total);
  return (
    <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
      {loading ? "Loading" : result.total === 0 ? "0 shown" : `Showing ${start}–${end} of ${result.total}`}
    </p>
  );
}

function Pager({ list }: { list: BillingList }) {
  const { result, loading, setPage } = list;
  const pages = Math.max(1, Math.ceil(result.total / pageSize));
  return (
    <div className="mt-4 flex items-center justify-between gap-3">
      <p className="text-sm text-muted-strong">Page {result.total === 0 ? 0 : result.page} of {result.total === 0 ? 0 : pages}</p>
      <div className="flex gap-2">
        <button type="button" className={`${secondary} disabled:opacity-50`} disabled={loading || result.page <= 1} onClick={() => setPage(Math.max(1, result.page - 1))}>Previous</button>
        <button type="button" className={`${secondary} disabled:opacity-50`} disabled={loading || result.page >= pages} onClick={() => setPage(result.page + 1)}>Next</button>
      </div>
    </div>
  );
}

function EmptyRow({ columns, loading, text }: { columns: number; loading: boolean; text: string }) {
  return (
    <tr>
      <td className="px-4 py-10 text-center text-sm text-muted" colSpan={columns}>{loading ? "Loading…" : text}</td>
    </tr>
  );
}

function PatientCell({ id, name }: { id: string; name: string }) {
  return (
    <span onClick={(event) => event.stopPropagation()}>
      <Link to={`/patients/${id}`} className="font-semibold text-ink hover:text-blue hover:underline">{name}</Link>
      <span className="block font-mono text-xs text-muted">{id}</span>
    </span>
  );
}

function formatWhen(value: string) {
  return new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

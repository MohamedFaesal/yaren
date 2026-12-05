import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import {
  api,
  investigationPriorityLabel,
  investigationStatusClass,
  investigationStatusLabel,
  investigationVisitStatusClass,
  investigationVisitStatusLabel,
  type LabWorkItem,
  type LabWorkPage as LabWorkPageData,
  type LabWorkVisit,
  type User,
} from "../api";
import { useToast } from "../toast";
import { Page, field, formatWhen, messageOf } from "./ui";

type OverallFilter = "" | "sent" | "partially_completed" | "completed";

const statusTabs: { id: OverallFilter; label: string; active: string }[] = [
  { id: "", label: "All", active: "bg-blue text-white" },
  { id: "sent", label: "Sent", active: "bg-panel-strong text-blue-strong ring-1 ring-blue/25" },
  { id: "partially_completed", label: "Partially Completed", active: "bg-warning-soft text-warning ring-1 ring-warning/30" },
  { id: "completed", label: "Completed", active: "bg-success-soft text-success ring-1 ring-success/30" },
];

const pageSize = 25;

export function LabWorkPage({ token, actor }: { token: string; actor: User }) {
  const toast = useToast();
  const [page, setPage] = useState<LabWorkPageData>({
    items: [],
    total: 0,
    page: 1,
    page_size: pageSize,
    summary: { all: 0, sent: 0, partially_completed: 0, completed: 0 },
  });
  const [status, setStatus] = useState<OverallFilter>("sent");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<LabWorkVisit | null>(null);
  const [detailItems, setDetailItems] = useState<LabWorkItem[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [detailTick, setDetailTick] = useState(0);
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const canUpload = actor.type === "super-admin" || actor.type === "admin" || actor.role === "Lab Staff";
  const pages = Math.max(1, Math.ceil(page.total / pageSize));
  const start = page.total === 0 ? 0 : (page.page - 1) * pageSize + 1;
  const end = Math.min(page.page * pageSize, page.total);

  useEffect(() => {
    if (query === search) return;
    const timer = window.setTimeout(() => {
      setSearch(query.trim());
      setCurrentPage(1);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [query, search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [status]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ page: String(currentPage), page_size: String(pageSize) });
    if (status) params.set("overall_status", status);
    if (search) params.set("q", search);
    api<LabWorkPageData>(`/api/labs/work?${params}`, {}, token)
      .then((data) => {
        if (!cancelled) {
          setPage(data);
          setSelected((current) => {
            if (!current) return null;
            return data.items.find((item) => item.visit_id === current.visit_id) ?? current;
          });
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(messageOf(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, status, search, currentPage, uploadingId, detailTick]);

  useEffect(() => {
    if (!selected) {
      setDetailItems([]);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    api<{ items: LabWorkItem[] }>(`/api/labs/work/${selected.visit_id}`, {}, token)
      .then((data) => {
        if (!cancelled) setDetailItems(data.items);
      })
      .catch((caught) => {
        if (!cancelled) setDetailError(messageOf(caught));
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, selected?.visit_id, uploadingId, detailTick]);

  async function uploadResult(item: LabWorkItem, file: File) {
    setUploadingId(item.id);
    try {
      const body = new FormData();
      body.append("file", file);
      await api(`/api/investigations/${item.id}/result`, { method: "POST", body }, token);
      toast.success("Result uploaded", `${item.name}${selected ? ` for ${selected.patient_name}` : ""} is complete.`);
      setDetailTick((value) => value + 1);
    } catch (caught) {
      toast.error("Upload failed", messageOf(caught));
    } finally {
      setUploadingId(null);
    }
  }

  function printResult(item: LabWorkItem) {
    if (!item.result_file_url) return;
    const popup = window.open("", "_blank", "width=900,height=1000");
    if (!popup) return;
    const fileName = item.result_original_name || "result";
    const isPdf = (item.result_file_url.includes(".pdf") || fileName.toLowerCase().endsWith(".pdf"));
    popup.document.open();
    popup.document.write(`<!DOCTYPE html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>${escapeHtml(fileName)}</title>
          <style>
            body { margin: 0; background: #F5F2EC; color: #232628; font: 14px/1.45 Inter, ui-sans-serif, system-ui, sans-serif; }
            header { padding: 16px 20px; background: #fff; border-bottom: 1px solid #D8CDBF; }
            h1 { margin: 0; font-size: 18px; }
            .frame { width: 100%; height: calc(100vh - 64px); border: 0; }
            img { display: block; max-width: 100%; margin: 16px auto; }
          </style>
        </head>
        <body>
          <header><h1>${escapeHtml(item.name)} — ${escapeHtml(selected?.patient_name ?? "")}</h1></header>
          ${isPdf
            ? `<iframe class="frame" src="${escapeHtml(item.result_file_url)}"></iframe>`
            : `<img src="${escapeHtml(item.result_file_url)}" alt="${escapeHtml(fileName)}" />`}
          <script>window.addEventListener("load", function () { window.focus(); window.print(); });</script>
        </body>
      </html>`);
    popup.document.close();
  }

  return (
    <Page
      title="Lab work"
      description="Investigations sent to your laboratories — upload and print results."
      crumbs={[{ label: "Care" }, { label: "Lab work" }]}
    >
      {error ? <p className="mb-4 text-sm text-danger">{error}</p> : null}

      <section className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap gap-2">
          {statusTabs.map((tab) => {
            const count = tab.id ? page.summary[tab.id] : page.summary.all;
            const active = status === tab.id;
            return (
              <button
                key={tab.id || "all"}
                type="button"
                className={`rounded-full px-3.5 py-1.5 text-sm font-semibold ${active ? tab.active : "bg-surface-2 text-muted-strong hover:bg-panel hover:text-ink"}`}
                onClick={() => setStatus(tab.id)}
              >
                {tab.label} <span className="tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>

        <label className="relative mt-4 block">
          <span className="sr-only">Search lab work</span>
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">
            <SearchIcon />
          </span>
          <input
            className={`${field} pl-10`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by patient name, MRN, or test name…"
          />
        </label>

        <div className="mt-4 overflow-x-auto">
          <table className="min-w-[40rem] w-full text-left text-sm">
            <thead>
              <tr className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Patient</th>
                <th className="px-3 py-2">Tests</th>
                <th className="px-3 py-2">Clinic</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading && page.items.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-10 text-center text-muted">Loading lab work…</td></tr>
              ) : page.items.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-10 text-center text-muted">No visits match this filter.</td></tr>
              ) : page.items.map((item) => {
                const active = selected?.visit_id === item.visit_id;
                return (
                  <tr key={item.visit_id} className={active ? "bg-panel/80" : "hover:bg-surface-2/70"}>
                    <td className="rounded-l-xl px-3 py-3">
                      <div className="flex items-center gap-3">
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-blue text-xs font-bold text-white">{initials(item.patient_name)}</span>
                        <span className="min-w-0">
                          <span className="block truncate font-semibold text-blue">{item.patient_name}</span>
                          <span className="block text-xs text-muted">MRN: {item.patient_mrn}</span>
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-muted-strong">
                      {item.test_count} test{item.test_count === 1 ? "" : "s"}
                      {item.completed_count > 0 ? (
                        <span className="block text-xs text-muted">{item.completed_count} completed</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-3">
                      <span className="block text-sm text-ink">{item.clinic_name}</span>
                      <span className="block text-xs text-muted">{item.hotel_name}{item.hotel_room_no ? ` · Room ${item.hotel_room_no}` : ""}</span>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${investigationVisitStatusClass(item.overall_status)}`}>
                        {investigationVisitStatusLabel(item.overall_status)}
                      </span>
                    </td>
                    <td className="rounded-r-xl px-3 py-3 text-right">
                      <button
                        type="button"
                        className={`inline-flex h-9 min-w-[6.5rem] items-center justify-center gap-1.5 rounded-full px-4 text-xs font-semibold transition ${active ? "bg-blue-strong text-white shadow-sm" : "bg-blue text-white hover:bg-blue-strong"}`}
                        onClick={() => setSelected(item)}
                      >
                        <EyeIcon />
                        {active ? "Viewing" : "View"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
          <p>{page.total === 0 ? "Showing 0 visits" : `Showing ${start} – ${end} of ${page.total} visits`}</p>
          <div className="flex items-center gap-1">
            {Array.from({ length: pages }, (_, index) => index + 1)
              .slice(Math.max(0, currentPage - 3), Math.max(0, currentPage - 3) + 5)
              .map((number) => (
                <button
                  key={number}
                  type="button"
                  className={`grid h-8 w-8 place-items-center rounded-lg text-sm font-semibold ${number === page.page ? "bg-blue text-white" : "text-muted-strong hover:bg-surface-2"}`}
                  disabled={loading}
                  onClick={() => setCurrentPage(number)}
                >
                  {number}
                </button>
              ))}
          </div>
        </div>
      </section>

      {selected ? (
        <LabWorkDetailPanel
          item={selected}
          tests={detailItems}
          loading={detailLoading}
          error={detailError}
          canUpload={canUpload}
          uploadingId={uploadingId}
          fileRefs={fileRefs}
          onClose={() => setSelected(null)}
          onUpload={(test, file) => void uploadResult(test, file)}
          onPrint={printResult}
        />
      ) : null}
    </Page>
  );
}

function LabWorkDetailPanel({
  item,
  tests,
  loading,
  error,
  canUpload,
  uploadingId,
  fileRefs,
  onClose,
  onUpload,
  onPrint,
}: {
  item: LabWorkVisit;
  tests: LabWorkItem[];
  loading: boolean;
  error: string | null;
  canUpload: boolean;
  uploadingId: string | null;
  fileRefs: MutableRefObject<Record<string, HTMLInputElement | null>>;
  onClose: () => void;
  onUpload: (item: LabWorkItem, file: File) => void;
  onPrint: (item: LabWorkItem) => void;
}) {
  const patientLine = [
    item.patient_age_at_visit != null ? `${item.patient_age_at_visit} years` : null,
    item.patient_gender === "male" ? "Male" : item.patient_gender === "female" ? "Female" : item.patient_gender,
  ].filter(Boolean).join(" · ");

  return (
    <div className="triage-dialog-backdrop fixed inset-0 z-50 grid place-items-center bg-shell/45 p-3 sm:p-6" role="presentation" onMouseDown={onClose}>
      <aside
        className="triage-dialog-panel flex max-h-[calc(100dvh-1.5rem)] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-surface p-4 shadow-dialog sm:max-h-[calc(100dvh-3rem)] sm:p-5"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lab-work-detail-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id="lab-work-detail-title" className="text-lg font-bold text-ink">Lab work details</h2>
          <button type="button" className="grid h-8 w-8 place-items-center rounded-lg text-xl leading-none text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-blue text-sm font-bold text-white">{initials(item.patient_name)}</span>
            <div className="min-w-0">
              <p className="truncate text-base font-bold text-blue">{item.patient_name}</p>
              <p className="text-sm text-muted-strong">
                MRN: {item.patient_mrn}
                {patientLine ? <span className="text-muted"> · {patientLine}</span> : null}
              </p>
              <p className="text-sm text-muted">
                Clinic: {item.clinic_name}
                <span className="mx-2 text-line-strong">|</span>
                Room: {item.hotel_room_no || "—"}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <SummaryCard label="Total tests" value={String(item.test_count)} />
            <SummaryCard
              label="Overall status"
              value={(
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${investigationVisitStatusClass(item.overall_status)}`}>
                  {investigationVisitStatusLabel(item.overall_status)}
                </span>
              )}
            />
            <SummaryCard label="Last sent" value={item.sent_at ? formatWhen(item.sent_at) : "—"} />
          </div>

          {error ? <p className="mt-4 text-sm text-danger">{error}</p> : null}

          <h3 className="mt-5 text-sm font-bold text-ink">Investigations ({tests.length || item.test_count})</h3>
          <div className="mt-2 overflow-x-auto">
            <table className="min-w-[40rem] w-full text-left text-sm">
              <thead>
                <tr className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <th className="px-2 py-2">#</th>
                  <th className="px-2 py-2">Test</th>
                  <th className="px-2 py-2">Laboratory</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Sent</th>
                  <th className="px-2 py-2">Result</th>
                  <th className="px-2 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="px-2 py-8 text-center text-muted">Loading tests…</td></tr>
                ) : tests.length === 0 ? (
                  <tr><td colSpan={7} className="px-2 py-8 text-center text-muted">No investigations for this visit.</td></tr>
                ) : tests.map((test, index) => {
                  const canUploadRow = canUpload && (test.status === "sent" || test.status === "result_uploaded" || test.status === "completed" || Boolean(test.result_file_url));
                  return (
                    <tr key={test.id} className="border-t border-line-soft">
                      <td className="px-2 py-3 tabular-nums text-muted">{index + 1}</td>
                      <td className="px-2 py-3">
                        <span className="block font-semibold text-ink">{test.name}</span>
                        <span className="block text-xs text-muted">{investigationPriorityLabel(test.priority)}</span>
                      </td>
                      <td className="px-2 py-3 text-sm">{test.lab_name || "—"}</td>
                      <td className="px-2 py-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${investigationStatusClass(test.status)}`}>
                          {investigationStatusLabel(test.status)}
                        </span>
                      </td>
                      <td className="px-2 py-3 text-xs text-muted-strong">{test.sent_at ? formatWhen(test.sent_at) : "—"}</td>
                      <td className="px-2 py-3">
                        {test.result_file_url ? (
                          <a className="text-xs font-semibold text-danger hover:underline" href={test.result_file_url} target="_blank" rel="noreferrer">
                            {shortName(test.result_original_name)}
                          </a>
                        ) : (
                          <span className="text-xs text-muted">—</span>
                        )}
                      </td>
                      <td className="px-2 py-3">
                        <div className="flex flex-nowrap items-center gap-1">
                          {canUploadRow ? (
                            <>
                              <input
                                ref={(node) => { fileRefs.current[test.id] = node; }}
                                type="file"
                                accept="application/pdf,image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(event) => {
                                  const file = event.target.files?.[0];
                                  if (file) onUpload(test, file);
                                  event.target.value = "";
                                }}
                              />
                              <button
                                type="button"
                                title={test.result_file_url ? "Re-upload result" : "Upload result"}
                                className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-line-strong bg-surface px-2.5 text-xs font-semibold text-blue hover:bg-panel disabled:opacity-60"
                                disabled={uploadingId === test.id}
                                onClick={() => fileRefs.current[test.id]?.click()}
                              >
                                {uploadingId === test.id ? "Uploading…" : test.result_file_url ? "Re-upload" : "Upload"}
                              </button>
                            </>
                          ) : null}
                          {test.result_file_url ? (
                            <>
                              <IconAction label="View result" href={test.result_file_url}>
                                <EyeIcon />
                              </IconAction>
                              <IconAction label="Print result" onClick={() => onPrint(test)}>
                                <PrintIcon />
                              </IconAction>
                            </>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </aside>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl border border-line-soft bg-surface-2 px-3 py-2.5">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div className="mt-1 text-sm font-semibold text-ink">{value}</div>
    </div>
  );
}

function IconAction({
  label,
  href,
  onClick,
  children,
}: {
  label: string;
  href?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  const className = "grid h-8 w-8 place-items-center rounded-lg border border-line-strong bg-surface text-blue hover:bg-panel";
  if (href) {
    return (
      <a className={className} href={href} target="_blank" rel="noreferrer" aria-label={label} title={label}>
        {children}
      </a>
    );
  }
  return (
    <button type="button" className={className} aria-label={label} title={label} onClick={onClick}>
      {children}
    </button>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
}

function shortName(value?: string | null) {
  if (!value) return "Result";
  return value.length > 24 ? `${value.slice(0, 20)}…` : value;
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
      <circle cx="9" cy="9" r="5.5" />
      <path d="m13.5 13.5 3 3" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 10S5.5 5.5 10 5.5 17.5 10 17.5 10 14.5 14.5 10 14.5 2.5 10 2.5 10Z" />
      <circle cx="10" cy="10" r="2" />
    </svg>
  );
}

function PrintIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5.5 7V3.5h9V7" />
      <path d="M5.5 13.5H4A1.5 1.5 0 0 1 2.5 12V8.5A1.5 1.5 0 0 1 4 7h12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1-1.5 1.5h-1.5" />
      <rect x="5.5" y="11.5" width="9" height="5" rx="1" />
    </svg>
  );
}

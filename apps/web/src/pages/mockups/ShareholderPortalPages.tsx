/*
 * Shareholder Portal: mockup pages built from "Shareholder Portal UX design.pdf" (15 screens),
 * rebuilt in the system's own UI. Sample data only; buttons explain what they would do.
 */
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router";
import { useToast } from "../../toast";
import { primary, secondary } from "../ui";
import {
  BarChart, CashFlowChart, Chip, Done, Donut, FakeSelect, Fields, Glyph, Legend, LineChart, MoneyStat, Panel, Rows,
  Segmented, ShareholderPage, StatRow, Table, Tabs, Toggle, Up, UpBad, chartColors, egp, num, type GlyphName, type Row,
} from "./shareholderKit";

export const shareholderScreens = [
  { path: "dashboard", label: "Shareholder Dashboard", icon: "grid" },
  { path: "ownership", label: "My Ownership", icon: "pie" },
  { path: "investment", label: "My Investment", icon: "wallet" },
  { path: "dividends", label: "Dividends & Distributions", icon: "cash" },
  { path: "payments", label: "Payment History", icon: "receipt" },
  { path: "performance", label: "Investment Performance", icon: "trend" },
  { path: "financials", label: "Financial Statements", icon: "report" },
  { path: "profile", label: "Shareholder Profile", icon: "user" },
] as const satisfies readonly { path: string; label: string; icon: GlyphName }[];

const years = ["2023", "2024", "2025", "2026"];
const value = [10, 12, 15, 20];
const paidIn = [5, 5, 10, 10];
const valueLegend = [{ label: "Estimated Investment Value", color: chartColors.primary }, { label: "Paid-in Capital", color: chartColors.secondary }];

/** Buttons in a mockup say what they would do instead of doing nothing. */
function useMockAction() {
  const toast = useToast();
  return (title: string, detail = "This is a mockup, so nothing was changed.") => toast.success(title, detail);
}

const iconLink = "grid h-8 w-8 place-items-center rounded-lg text-muted-strong transition hover:bg-panel hover:text-blue";

/* ================================ Dashboard ================================ */

export function ShareholderDashboardPage() {
  const [range, setRange] = useState<"1Y" | "3Y" | "5Y">("3Y");
  const shown = range === "1Y" ? 2 : 4;
  return (
    <ShareholderPage title="Shareholder Dashboard" description="Your ownership, investment value and dividends at a glance.">
      <StatRow>
        <MoneyStat icon="pie" label="Ownership Percentage" value="20%" note="Of total shares" tone="navy" />
        <MoneyStat icon="coins" label="Total Capital Invested" value={egp(10_000_000)} tone="blue" />
        <MoneyStat icon="trend" label="Current Estimated Investment Value" value={egp(20_000_000)} tone="green" />
        <MoneyStat icon="cash" label="Dividends Received" value={egp(2_000_000)} tone="gold" />
        <MoneyStat icon="clock" label="Outstanding Dividends" value={egp(1_000_000)} note="Approved, not yet paid" tone="amber" />
      </StatRow>
      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Investment Value Over Time" subtitle="Estimated value of your share against the capital you paid in (EGP million)." action={<Segmented options={["1Y", "3Y", "5Y"] as const} value={range} onChange={setRange} />}>
          <Legend items={valueLegend} />
          <LineChart labels={years.slice(-shown)} a={value.slice(-shown)} b={paidIn.slice(-shown)} />
        </Panel>
        <Panel title="Investment Snapshot" action={<Link className={`${secondary} gap-1.5 !px-3 !py-1.5 text-xs`} to="/mockups/shareholder/investment">View Details<Glyph name="arrow" className="h-3.5 w-3.5" /></Link>}>
          <Rows items={[
            { icon: "report", label: "Latest Annual Valuation", value: egp(100_000_000) },
            { icon: "calendar", label: "Valuation Date", value: "01 Oct 2025" },
            { icon: "pie", label: "Ownership Percentage", value: "20%" },
            { icon: "coins", label: "Current Estimated Value", value: egp(20_000_000), highlight: true },
            { icon: "file", label: "Outstanding Capital Commitment", value: "EGP 0" },
          ]} />
        </Panel>
      </div>
      <Panel title="Recent Activity" action={<Link className="text-sm font-semibold text-blue hover:underline" to="/mockups/shareholder/payments">View all →</Link>}>
        <Table
          columns={[{ label: "Date" }, { label: "Activity" }, { label: "Reference" }, { label: "Status" }, { label: "", align: "right" }]}
          rows={[
            ["15 Jan 2026", "trend", "Annual valuation approved", "VAL-2026-001", "/mockups/shareholder/investment"],
            ["10 Jan 2026", "coins", "Capital contribution recorded", "CAP-2026-003", "/mockups/shareholder/ownership"],
            ["01 Dec 2025", "cash", "Dividend payment completed", "DIV-2025-002", "/mockups/shareholder/payments"],
          ].map(([date, icon, text, ref, to]) => ({
            cells: [date, <span className="inline-flex items-center gap-2"><span className="text-gold"><Glyph name={icon as GlyphName} className="h-4 w-4" /></span>{text}</span>, <span className="font-mono text-xs">{ref}</span>, <Done />, <Link className="text-sm font-semibold text-blue hover:underline" to={to}>View details</Link>],
          }))}
        />
      </Panel>
    </ShareholderPage>
  );
}

/* ================================ My Ownership ================================ */

export function OwnershipPage() {
  const [tab, setTab] = useState<"history" | "transactions">("history");
  const act = useMockAction();
  const history = [
    { date: "10 Oct 2025", type: "Capital Increase", before: 7_500_000, change: 2_500_000, after: 10_000_000, pct: "20.00%", ref: "CAP-2025-004" },
    { date: "01 Jan 2024", type: "Additional Contribution", before: 5_000_000, change: 2_500_000, after: 7_500_000, pct: "15.00%", ref: "SUB-2024-001" },
    { date: "15 Mar 2022", type: "Initial Contribution", before: null, change: 5_000_000, after: 5_000_000, pct: "10.00%", ref: "SUB-2022-001" },
  ];
  return (
    <ShareholderPage title="My Ownership" description="Your ownership interest, capital contributions and history.">
      <StatRow>
        <MoneyStat icon="layers" label="Ownership Interest" value="20.00%" tone="navy" />
        <MoneyStat icon="coins" label="Capital Contribution" value={egp(10_000_000)} note="Your investment" tone="blue" />
        <MoneyStat icon="bank" label="Total Company Capital" value={egp(50_000_000)} tone="green" />
        <MoneyStat icon="calendar" label="Shareholder Since" value="15 Mar 2022" tone="gold" />
        <MoneyStat icon="refresh" label="Last Ownership Update" value="10 Oct 2025" note="Capital Increase" tone="amber" />
      </StatRow>
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Ownership Overview">
          <div className="flex flex-col items-center gap-6 py-2 sm:flex-row sm:justify-center">
            <Donut parts={[{ value: 20, color: chartColors.primary }, { value: 80, color: chartColors.muted }]}>
              <b className="text-2xl font-bold text-ink">20.00%</b><span className="text-xs text-muted">Ownership</span>
            </Donut>
            <div className="grid gap-4 text-sm">
              <OwnershipLegend color={chartColors.primary} title="Your Ownership" text="EGP 10,000,000 (20.00%)" />
              <OwnershipLegend color={chartColors.muted} title="Other Shareholders" text="EGP 40,000,000 (80.00%)" />
            </div>
          </div>
        </Panel>
        <Panel title="Ownership Details">
          <Rows items={[
            { icon: "user", label: "Shareholder ID", value: "SH-10045" },
            { icon: "layers", label: "Capital Contribution", value: egp(10_000_000) },
            { icon: "pie", label: "Ownership Percentage", value: "20.00%" },
            { icon: "calendar", label: "Shareholder Since", value: "15 Mar 2022" },
            { icon: "refresh", label: "Last Ownership Change", value: "10 Oct 2025" },
            { icon: "file", label: "Change Type", value: "Capital Increase" },
          ]} />
        </Panel>
      </div>
      <Tabs tabs={[{ id: "history", label: "Ownership History", icon: "trend" }, { id: "transactions", label: "Ownership Transactions", icon: "transfer" }]} active={tab} onChange={setTab} />
      {tab === "history" ? (
        <Panel title="Ownership History" subtitle="A timeline of changes in your ownership interest and capital contribution." action={<FakeSelect value="All Transactions" />}>
          <Table
            columns={[{ label: "Date" }, { label: "Transaction" }, { label: "Capital Before", align: "right" }, { label: "Capital Change", align: "center" }, { label: "Capital After", align: "right" }, { label: "Ownership % (After)", align: "center" }, { label: "Reference" }, { label: "", align: "right" }]}
            rows={history.map((h) => ({
              cells: [h.date, h.type, h.before === null ? "—" : egp(h.before), <Chip tone="success">+{egp(h.change)}</Chip>, egp(h.after), h.pct, <span className="font-mono text-xs">{h.ref}</span>, <button type="button" className="text-sm font-semibold text-blue hover:underline" onClick={() => act(`${h.ref}`, `${h.type} on ${h.date}: capital ${egp(h.after)}, ownership ${h.pct}.`)}>View</button>],
            }))}
          />
        </Panel>
      ) : (
        <Panel title="Ownership Transactions" subtitle="Every approved transaction that changed your capital or ownership, with its documents.">
          <Table
            columns={[{ label: "Reference" }, { label: "Type" }, { label: "Effective Date" }, { label: "Approval Date" }, { label: "Capital Before", align: "right" }, { label: "Contribution", align: "right" }, { label: "Capital After", align: "right" }, { label: "Ownership %", align: "center" }, { label: "Status" }, { label: "Document", align: "center" }]}
            rows={[
              ["CAP-2025-004", "Capital Increase", "10 Oct 2025", "05 Oct 2025", 7_500_000, 2_500_000, 10_000_000, "15.00% → 20.00%"],
              ["SUB-2024-001", "Additional Contribution", "01 Jan 2024", "20 Dec 2023", 5_000_000, 2_500_000, 7_500_000, "10.00% → 15.00%"],
              ["SUB-2022-001", "Initial Contribution", "15 Mar 2022", "10 Mar 2022", null, 5_000_000, 5_000_000, "— → 10.00%"],
            ].map(([ref, type, eff, appr, before, contribution, after, pct]) => ({
              cells: [<span className="font-mono text-xs">{ref}</span>, type, eff, appr, before === null ? "—" : egp(before as number), egp(contribution as number), egp(after as number), pct, <Done>Approved</Done>, <button type="button" className={iconLink} aria-label="Download supporting document" onClick={() => act("Supporting document", `Would download the approval document for ${ref}.`)}><Glyph name="download" className="h-4 w-4" /></button>],
            }))}
          />
        </Panel>
      )}
    </ShareholderPage>
  );
}

function OwnershipLegend({ color, title, text }: { color: string; title: string; text: string }) {
  return <div className="flex gap-3"><span className="mt-1 h-3.5 w-3.5 shrink-0 rounded" style={{ background: color }} /><span><b className="block text-ink">{title}</b><span className="text-muted-strong">{text}</span></span></div>;
}

/* ================================ My Investment ================================ */

export function InvestmentPage() {
  const [tab, setTab] = useState<"overview" | "capital" | "valuation">("overview");
  return (
    <ShareholderPage title="My Investment" description="Your capital, valuation and investment performance." action={<Link className={secondary} to="/mockups/shareholder/performance">Investment Performance →</Link>}>
      <Tabs tabs={[{ id: "overview", label: "Overview", icon: "layers" }, { id: "capital", label: "Capital Account", icon: "coins" }, { id: "valuation", label: "Valuation History", icon: "report" }]} active={tab} onChange={setTab} />
      {tab === "overview" ? (
        <>
          <StatRow>
            <MoneyStat icon="coins" label="Total Capital Invested" value={egp(10_000_000)} note="Paid: EGP 10,000,000 · Outstanding: EGP 0" tone="blue" />
            <MoneyStat icon="trend" label="Current Estimated Investment Value" value={egp(20_000_000)} tone="navy" />
            <MoneyStat icon="trend" label="Unrealized Gain" value={egp(10_000_000)} badge={<Up>+100.0%</Up>} tone="green" />
            <MoneyStat icon="cash" label="Dividends Received" value={egp(2_000_000)} note="Cumulative, net" tone="gold" />
            <MoneyStat icon="target" label="Total Return" value={egp(12_000_000)} note="Realized + unrealized" badge={<Up>+120.0%</Up>} tone="green" />
          </StatRow>
          <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
            <Panel title="Investment Value Trend" subtitle="EGP million" action={<Legend items={valueLegend} />}>
              <LineChart labels={years} a={value} b={paidIn} />
            </Panel>
            <Panel title="Latest Company Valuation">
              <div className="mb-2 flex flex-wrap items-center gap-2"><span className="text-2xl font-bold text-ink">{egp(100_000_000)}</span><Up>+25.0%</Up></div>
              <p className="mb-2 text-xs text-muted">vs. previous valuation (EGP 80,000,000)</p>
              <Rows items={[
                { icon: "calendar", label: "Valuation Date", value: "01 Oct 2025" },
                { icon: "layers", label: "Valuation Method", value: "DCF (Discounted Cash Flow)" },
                { icon: "pie", label: "Your Ownership (at valuation date)", value: "20.00%" },
                { icon: "coins", label: "Your Estimated Investment Value", value: egp(20_000_000), highlight: true },
              ]} />
            </Panel>
          </div>
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Capital Contributions" action={<button type="button" className="text-sm font-semibold text-blue hover:underline" onClick={() => setTab("capital")}>View capital account →</button>}>
              <CapitalTable />
            </Panel>
            <Panel title="Investment Performance">
              <div className="grid grid-cols-1 divide-y divide-line text-center sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                {[["100.0%", "Capital Appreciation", "Unrealized"], ["20.0%", "Dividend Return", "On invested capital"], ["120.0%", "Total Return", "Realized + unrealized"]].map(([v, l, s]) => (
                  <div key={l} className="px-3 py-4"><div className="text-2xl font-bold text-success">{v}</div><div className="mt-1 text-sm font-semibold text-ink">{l}</div><div className="text-xs text-muted">{s}</div></div>
                ))}
              </div>
            </Panel>
          </div>
        </>
      ) : tab === "capital" ? (
        <Panel title="Capital Account" subtitle="Every capital commitment and payment on your account.">
          <CapitalTable detailed />
        </Panel>
      ) : (
        <Panel title="Valuation History" subtitle="Approved company valuations and what your share was worth at each one.">
          <Table
            columns={[{ label: "Valuation Date" }, { label: "Company Valuation", align: "right" }, { label: "Change", align: "center" }, { label: "Method" }, { label: "Your Ownership", align: "center" }, { label: "Your Estimated Value", align: "right" }, { label: "Status" }]}
            rows={[
              { cells: ["01 Oct 2025", egp(100_000_000), <Up>+25.0%</Up>, "DCF (Discounted Cash Flow)", "20.00%", egp(20_000_000), <Done>Approved</Done>], tone: "highlight" },
              { cells: ["01 Oct 2024", egp(80_000_000), <Up>+6.7%</Up>, "DCF (Discounted Cash Flow)", "15.00%", egp(12_000_000), <Done>Approved</Done>] },
              { cells: ["01 Oct 2023", egp(75_000_000), "—", "DCF (Discounted Cash Flow)", "13.33%", egp(10_000_000), <Done>Approved</Done>] },
            ]}
          />
        </Panel>
      )}
    </ShareholderPage>
  );
}

function CapitalTable({ detailed = false }: { detailed?: boolean }) {
  const rows: Row[] = [
    ["15 Mar 2022", "Initial Subscription", "SUB-2022-001", 5_000_000],
    ["01 Jan 2025", "Additional Contribution", "SUB-2025-001", 5_000_000],
  ].map(([date, type, ref, amount]) => ({
    cells: detailed ? [date, type, <span className="font-mono text-xs">{ref}</span>, num(amount as number), num(amount as number), "0", <Done>Paid</Done>] : [date, type, num(amount as number), <Done>Paid</Done>],
  }));
  rows.push({ cells: detailed ? ["", "Total", "", "10,000,000", "10,000,000", "0", ""] : ["", "Total Paid Capital", "10,000,000", ""], tone: "section" });
  return (
    <Table
      columns={detailed
        ? [{ label: "Date" }, { label: "Transaction" }, { label: "Reference" }, { label: "Committed (EGP)", align: "right" }, { label: "Paid (EGP)", align: "right" }, { label: "Outstanding (EGP)", align: "right" }, { label: "Status" }]
        : [{ label: "Date" }, { label: "Contribution" }, { label: "Amount (EGP)", align: "right" }, { label: "Status" }]}
      rows={rows}
    />
  );
}

/* ================================ Dividends ================================ */

export function DividendsPage() {
  const act = useMockAction();
  return (
    <ShareholderPage title="Dividends & Distributions" description="Your annual dividends, entitlements and payment status.">
      <StatRow>
        <MoneyStat icon="coins" label="Total Dividends Allocated" value={egp(3_000_000)} note="Gross" tone="blue" />
        <MoneyStat icon="cash" label="Total Dividends Paid" value={egp(2_000_000)} note="Net" tone="green" />
        <MoneyStat icon="clock" label="Outstanding Dividends" value={egp(1_000_000)} note="Net" tone="amber" />
        <MoneyStat icon="percent" label="Your Ownership" value="20.00%" note="Current" tone="navy" />
        <MoneyStat icon="calendar" label="Dividend Frequency" value="Annual" tone="gold" />
      </StatRow>
      <div className="grid gap-4 xl:grid-cols-[1.75fr_1fr]">
        <div className="grid min-w-0 gap-4">
          <Panel title="Annual Distributions" action={<FakeSelect label="Financial Year" value="All Years" />}>
            <Table
              columns={[{ label: "Financial Year" }, { label: "Company Distribution", align: "right" }, { label: "Your Share (Gross)", align: "right" }, { label: "Deductions", align: "right" }, { label: "Your Share (Net)", align: "right" }, { label: "Status" }]}
              rows={[
                { cells: [<b>2026</b>, egp(5_000_000), egp(1_000_000), "EGP 0", <b>{egp(1_000_000)}</b>, <Chip tone="warning" icon="hourglass">Unpaid</Chip>], tone: "highlight" },
                { cells: [<b>2025</b>, egp(6_000_000), egp(1_200_000), "EGP 0", <b>{egp(1_200_000)}</b>, <Done>Paid</Done>] },
                { cells: [<b>2024</b>, egp(4_000_000), egp(800_000), "EGP 0", <b>{egp(800_000)}</b>, <Done>Paid</Done>] },
              ]}
            />
          </Panel>
          <Panel title="Dividends Received Over Time" subtitle="EGP million" action={<Legend items={[{ label: "Dividends Paid (EGP 2.0M)", color: chartColors.primary }, { label: "Approved – Unpaid (EGP 1.0M)", color: "var(--gold)", hatch: true }]} />}>
            <BarChart labels={["2024", "2025", "2026"]} values={[0.8, 1.2, 1.0]} max={1.4} step={0.2} hatchLast />
          </Panel>
        </div>
        <Panel title="Distribution Details – FY 2026" action={<Chip tone="warning" icon="hourglass">Approved</Chip>}>
          <Rows items={[
            { icon: "coins", label: "Total Company Distribution", value: egp(5_000_000) },
            { icon: "percent", label: "Your Ownership (Record Date)", value: "20.00%" },
            { icon: "coins", label: "Your Gross Entitlement", value: egp(1_000_000) },
            { icon: "minus", label: "Deductions (Taxes / Other)", value: "EGP 0" },
            { icon: "cash", label: "Your Net Entitlement", value: egp(1_000_000), highlight: true },
            { icon: "calendar", label: "Record Date", value: "31 Dec 2026" },
            { icon: "calendar", label: "Approval Date", value: "10 Jan 2027" },
            { icon: "calendar", label: "Expected Payment Date", value: "31 Jan 2027" },
          ]} />
        </Panel>
      </div>
      <Panel title="Payment History" action={<Link className="text-sm font-semibold text-blue hover:underline" to="/mockups/shareholder/payments">View all →</Link>}>
        <Table
          columns={[{ label: "Payment No." }, { label: "Financial Year" }, { label: "Payment Date" }, { label: "Amount (Gross)", align: "right" }, { label: "Deductions", align: "right" }, { label: "Amount (Net)", align: "right" }, { label: "Method" }, { label: "Reference" }, { label: "Status" }, { label: "Receipt", align: "center" }]}
          rows={paymentRows.filter((p) => p.status === "completed").map((p) => ({
            cells: [<span className="font-mono text-xs">{p.no}</span>, p.fy, p.date, egp(p.gross), "EGP 0", egp(p.net), p.method, <span className="font-mono text-xs">{p.ref}</span>, <Done />, <button type="button" className={iconLink} aria-label={`Download receipt ${p.no}`} onClick={() => act("Receipt", `Would download the receipt for ${p.no}.`)}><Glyph name="download" className="h-4 w-4" /></button>],
          }))}
        />
      </Panel>
    </ShareholderPage>
  );
}

/* ================================ Payment History ================================ */

type Payment = { no: string; fy: string; dist: string; date: string; gross: number; net: number; method: string; ref: string; status: "completed" | "approved" | "partial"; notes: string };
const paymentRows: Payment[] = [
  { no: "PAY-2025-0002", fy: "2025", dist: "DIV-2025-001", date: "15 Feb 2026", gross: 1_200_000, net: 1_200_000, method: "Bank Transfer", ref: "TRN-684521", status: "completed", notes: "2025 Annual Dividend Payment" },
  { no: "PAY-2024-0001", fy: "2024", dist: "DIV-2024-001", date: "10 Mar 2025", gross: 800_000, net: 800_000, method: "Bank Transfer", ref: "TRN-552347", status: "completed", notes: "2024 Annual Dividend Payment" },
  { no: "PAY-2026-0001", fy: "2026", dist: "DIV-2026-001", date: "–", gross: 1_000_000, net: 0, method: "–", ref: "–", status: "approved", notes: "Approved, awaiting payment" },
  { no: "PAY-2026-0002", fy: "2026", dist: "DIV-2026-001", date: "–", gross: 500_000, net: 0, method: "–", ref: "–", status: "partial", notes: "Remaining balance pending" },
];
const paymentStatus = (s: Payment["status"]) =>
  s === "completed" ? <Done /> : s === "approved" ? <Chip tone="warning" icon="hourglass">Approved</Chip> : <Chip tone="info" icon="clock">Partially Paid</Chip>;

export function PaymentsPage() {
  const [tab, setTab] = useState<"all" | "distribution" | "year" | "summary">("all");
  const [status, setStatus] = useState<"" | Payment["status"]>("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<Payment | null>(null);
  const shown = paymentRows.filter((p) => (!status || p.status === status) && (!query || `${p.no} ${p.ref} ${p.dist}`.toLowerCase().includes(query.toLowerCase())));
  return (
    <ShareholderPage title="Payment History" description="All dividend payments and related transactions.">
      <StatRow cols={4}>
        <MoneyStat icon="coins" label="Total Payments Received" value={egp(2_000_000)} note="Net" tone="green" />
        <MoneyStat icon="calendar" label="Number of Payments" value="2" tone="blue" />
        <MoneyStat icon="trend" label="Average Payment Amount" value={egp(1_000_000)} tone="navy" />
        <MoneyStat icon="check" label="Payment Completion" value="66.7%" note="Of approved distributions" tone="gold" progress={66.7} />
      </StatRow>
      <Tabs tabs={[{ id: "all", label: "All Payments", icon: "receipt" }, { id: "distribution", label: "By Distribution", icon: "coins" }, { id: "year", label: "By Financial Year", icon: "calendar" }, { id: "summary", label: "Summary", icon: "trend" }]} active={tab} onChange={setTab} />
      {tab === "all" ? (
        <Panel title="Payments" subtitle="Click a payment to see its details.">
          <div className="mb-3 flex flex-wrap items-end gap-3">
            <FakeSelect label="Financial Year" value="All Years" />
            <label className="inline-flex items-center gap-2 text-xs font-medium text-muted-strong">Status
              <select className="rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm text-ink" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="">All Statuses</option><option value="completed">Completed</option><option value="approved">Approved</option><option value="partial">Partially Paid</option>
              </select>
            </label>
            <label className="ml-auto flex min-w-[240px] items-center gap-2 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm">
              <Glyph name="search" className="h-4 w-4 text-muted" />
              <input className="w-full bg-transparent outline-none" placeholder="Search by Payment No. or Reference" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
          </div>
          <Table
            empty="No payments match these filters."
            columns={[{ label: "Payment No." }, { label: "Year" }, { label: "Distribution Ref." }, { label: "Payment Date" }, { label: "Gross", align: "right" }, { label: "Deductions", align: "right" }, { label: "Net", align: "right" }, { label: "Method" }, { label: "Status" }, { label: "", align: "right" }]}
            rows={shown.map((p) => ({
              key: p.no,
              selected: open?.no === p.no,
              onClick: () => setOpen(p),
              cells: [<span className="font-mono text-xs">{p.no}</span>, p.fy, <span className="font-mono text-xs">{p.dist}</span>, p.date, egp(p.gross), "EGP 0", egp(p.net), p.method, paymentStatus(p.status), <span className="text-blue"><Glyph name="eye" className="h-4 w-4" /></span>],
            }))}
          />
        </Panel>
      ) : tab === "distribution" || tab === "year" ? (
        <Panel title={tab === "distribution" ? "By Distribution" : "By Financial Year"}>
          <Table
            columns={[{ label: tab === "distribution" ? "Distribution" : "Financial Year" }, { label: "Entitlement (Net)", align: "right" }, { label: "Paid", align: "right" }, { label: "Remaining", align: "right" }, { label: "Payments", align: "center" }, { label: "Status" }]}
            rows={[
              { cells: [tab === "distribution" ? "DIV-2026-001" : "2026", egp(1_000_000), "EGP 0", egp(1_000_000), "2", <Chip tone="warning" icon="hourglass">Approved – Unpaid</Chip>] },
              { cells: [tab === "distribution" ? "DIV-2025-001" : "2025", egp(1_200_000), egp(1_200_000), "EGP 0", "1", <Done>Paid</Done>] },
              { cells: [tab === "distribution" ? "DIV-2024-001" : "2024", egp(800_000), egp(800_000), "EGP 0", "1", <Done>Paid</Done>] },
            ]}
          />
        </Panel>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Payments Received Over Time (Net)" subtitle="EGP million">
          <BarChart labels={["2024", "2025", "2026"]} values={[0.8, 1.2, 0]} max={1.4} step={0.2} />
        </Panel>
        <Panel title="Payment Summary">
          <Rows items={[
            { label: "Total Gross Received", value: egp(2_000_000) },
            { label: "Total Deductions", value: "EGP 0" },
            { label: "Total Net Received", value: egp(2_000_000), highlight: true },
            { label: "Approved but Unpaid", value: egp(1_000_000) },
            { label: "Partially Paid (Remaining)", value: egp(500_000) },
          ]} />
        </Panel>
      </div>
      {open ? <PaymentDrawer payment={open} onClose={() => setOpen(null)} /> : null}
    </ShareholderPage>
  );
}

function PaymentDrawer({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const act = useMockAction();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[70]">
      <button type="button" aria-label="Close payment details" className="triage-dialog-backdrop absolute inset-0 bg-ink/30" onClick={onClose} />
      <aside role="dialog" aria-label="Payment details" className="triage-drawer absolute inset-y-0 right-0 flex w-full max-w-sm flex-col overflow-y-auto bg-surface p-5 shadow-dialog">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink">Payment Details</h2>
          <button type="button" className={iconLink} aria-label="Close" onClick={onClose}><Glyph name="x" className="h-5 w-5" /></button>
        </div>
        <div className="mt-3">{paymentStatus(payment.status)}</div>
        <div className="mt-4 grid gap-4">
          <Rows items={[{ label: "Payment No.", value: payment.no }, { label: "Distribution Ref.", value: payment.dist }, { label: "Financial Year", value: payment.fy }, { label: "Payment Date", value: payment.date }]} />
          <Rows items={[{ label: "Gross Amount", value: egp(payment.gross) }, { label: "Deductions", value: "EGP 0" }, { label: "Net Amount", value: egp(payment.net), highlight: true }]} />
          <Rows items={[{ label: "Payment Method", value: payment.method }, { label: "Bank Reference", value: payment.ref }, { label: "Notes", value: payment.notes }]} />
        </div>
        <h3 className="mt-5 text-sm font-bold text-ink">Attachments</h3>
        {payment.status === "completed" ? (
          <button type="button" className="mt-2 flex items-center gap-3 rounded-xl border border-line p-3 text-left text-sm hover:bg-surface-2" onClick={() => act("Payment receipt", `Would download the receipt for ${payment.no}.`)}>
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-danger-soft text-[10px] font-bold text-danger">PDF</span>
            <span className="flex-1"><b className="block text-ink">Payment Receipt.pdf</b><span className="text-xs text-muted">412 KB</span></span>
            <Glyph name="download" className="h-4 w-4 text-blue" />
          </button>
        ) : <p className="mt-2 text-sm text-muted">No attachments yet. The receipt appears once the payment is made.</p>}
      </aside>
    </div>,
    document.body,
  );
}

/* ================================ Investment Performance ================================ */

export function PerformancePage() {
  return (
    <ShareholderPage title="Investment Performance" description="The performance of your investment over time.">
      <StatRow>
        <MoneyStat icon="coins" label="Total Capital Invested" value={egp(10_000_000)} tone="blue" />
        <MoneyStat icon="trend" label="Current Investment Value" value={egp(20_000_000)} tone="navy" />
        <MoneyStat icon="layers" label="Unrealized Gain" value={egp(10_000_000)} badge={<Up>+100.0%</Up>} tone="green" />
        <MoneyStat icon="cash" label="Dividends Received" value={egp(2_000_000)} note="Cumulative, net" tone="gold" />
        <MoneyStat icon="target" label="Total Return" value={egp(12_000_000)} note="Realized + unrealized" badge={<Up>+120.0%</Up>} tone="green" />
      </StatRow>
      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Panel title="Investment Value vs. Invested Capital" subtitle="EGP million" action={<Legend items={valueLegend} />}>
          <LineChart labels={years} a={value} b={paidIn} />
        </Panel>
        <Panel title="Key Performance Metrics">
          <Rows items={[
            { icon: "percent", label: "Capital Appreciation (Unrealized)", value: "100.0%" },
            { icon: "coins", label: "Dividend Return (on invested capital)", value: "20.0%" },
            { icon: "target", label: "Total Return (Realized + Unrealized)", value: "120.0%", highlight: true },
            { icon: "trend", label: "IRR (Since Investment)", value: "≈ 26.9%" },
            { icon: "calendar", label: "Investment Period", value: "Mar 2022 – Jan 2026 (3.9 years)" },
          ]} />
        </Panel>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel title="Annual Performance">
          <Table
            columns={[{ label: "Year" }, { label: "Investment Value (EGP)", align: "right" }, { label: "Value Change (EGP)", align: "right" }, { label: "Return", align: "center" }, { label: "Dividends (EGP)", align: "right" }, { label: "Total Return", align: "center" }]}
            rows={[
              [2026, 20_000_000, 5_000_000, "33.3", null, "33.3"],
              [2025, 15_000_000, 3_000_000, "25.0", 1_200_000, "35.0"],
              [2024, 12_000_000, 2_000_000, "20.0", 800_000, "28.0"],
              [2023, 10_000_000, null, null, null, null],
            ].map(([year, val, change, ret, div, total]) => ({
              cells: [<b>{year}</b>, num(val as number), change === null ? "–" : <span className="font-semibold text-success">+{num(change as number)}</span>, ret === null ? "–" : <Up>+{ret}%</Up>, num(div as number | null), total === null ? "–" : <Up>+{total}%</Up>],
            }))}
          />
        </Panel>
        <Panel title="Return Composition">
          <div className="flex flex-col items-center gap-6 py-2 sm:flex-row sm:justify-center">
            <Donut parts={[{ value: 83.3, color: chartColors.primary }, { value: 16.7, color: chartColors.secondary }]}>
              <span className="text-xs text-muted">Total Return</span><b className="text-base font-bold text-ink">EGP 12.0M</b>
            </Donut>
            <div className="grid gap-4 text-sm">
              <OwnershipLegend color={chartColors.primary} title="Unrealized Gain" text="EGP 10,000,000 (83.3%)" />
              <OwnershipLegend color={chartColors.secondary} title="Dividends Received" text="EGP 2,000,000 (16.7%)" />
            </div>
          </div>
        </Panel>
      </div>
    </ShareholderPage>
  );
}

/* ================================ Financial Statements ================================ */

type FsTab = "overview" | "income" | "balance" | "cashflow" | "reports";

export function FinancialStatementsPage() {
  const [tab, setTab] = useState<FsTab>("overview");
  return (
    <ShareholderPage title="Financial Statements" description="Company financial reports, performance and key ratios.">
      <Tabs
        tabs={[{ id: "overview", label: "Financial Overview", icon: "layers" }, { id: "income", label: "Income Statement", icon: "trend" }, { id: "balance", label: "Balance Sheet", icon: "scale" }, { id: "cashflow", label: "Cash Flow Statement", icon: "transfer" }, { id: "reports", label: "Reports & Downloads", icon: "file" }]}
        active={tab}
        onChange={setTab}
      />
      {tab === "overview" ? <FinancialOverview /> : tab === "income" ? <IncomeStatement /> : tab === "balance" ? <BalanceSheet /> : tab === "cashflow" ? <CashFlow /> : <ReportsDownloads />}
    </ShareholderPage>
  );
}

const revenue = { labels: ["2023", "2024", "2025"], values: [80.3, 95.2, 112.9], profit: [22.8, 25.9, 31.8] };
const revenueLegend = <Legend items={[{ label: "Revenue", color: chartColors.primary }, { label: "Net Profit", color: chartColors.secondary }]} />;

function StatementControls({ viewB }: { viewB: string }) {
  const [view, setView] = useState<string>("Amount");
  return (
    <div className="flex flex-wrap items-center gap-3">
      <FakeSelect label="Financial Year" value="2025" />
      <FakeSelect label="Compare With" value="2024" />
      <span className="inline-flex items-center gap-2 text-xs font-medium text-muted-strong">View <Segmented options={["Amount", viewB]} value={view} onChange={setView} /></span>
    </div>
  );
}

function Insights({ items }: { items: string[] }) {
  return (
    <Panel title="Key Insights – FY 2025" icon="target">
      <ul className="grid gap-2.5 text-sm text-ink">
        {items.map((item) => <li key={item} className="flex gap-2"><span className="mt-0.5 text-success"><Glyph name="check" className="h-4 w-4" /></span>{item}</li>)}
      </ul>
    </Panel>
  );
}

function FinancialOverview() {
  return (
    <>
      <div className="grid gap-4 xl:grid-cols-[1.2fr_1.1fr_0.9fr]">
        <Panel title="Key Financials – FY 2025" action={<Chip tone="success" icon="check">Audited</Chip>}>
          <div className="grid gap-3 sm:grid-cols-2">
            {([["coins", "Total Revenue", 112_860_000, "+18.5% YoY"], ["trend", "Gross Profit", 65_065_500, "+21.0% YoY"], ["gear", "Operating Profit (EBIT)", 42_880_000, "+20.9% YoY"], ["cash", "Net Profit", 31_750_000, "+22.4% YoY"]] as const).map(([icon, labelText, amount, change]) => (
              <div key={labelText} className="rounded-xl bg-surface-2 p-3">
                <span className="flex items-center gap-2 text-xs font-semibold text-muted-strong"><span className="text-gold"><Glyph name={icon} className="h-4 w-4" /></span>{labelText}</span>
                <div className="mt-1.5 whitespace-nowrap text-lg font-bold tabular-nums text-ink">{egp(amount)}</div>
                <div className="mt-1"><Up>{change}</Up></div>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Revenue & Net Profit Trend" subtitle="EGP million" action={revenueLegend}>
          <BarChart labels={revenue.labels} values={revenue.values} inner={revenue.profit} line={revenue.profit} max={120} step={20} />
        </Panel>
        <Panel title="Key Ratios – FY 2025">
          <Rows items={[["Gross Margin", "57.6%"], ["Operating Margin", "38.0%"], ["Net Profit Margin", "28.1%"], ["Return on Equity (ROE)", "26.5%"], ["Return on Assets (ROA)", "18.9%"], ["Current Ratio", "2.1x"], ["Debt to Equity", "0.34x"]].map(([l, v]) => ({ label: l, value: v }))} />
        </Panel>
      </div>
      <ReportsDownloads compact />
    </>
  );
}

function ReportsDownloads({ compact = false }: { compact?: boolean }) {
  const act = useMockAction();
  const reports = [
    ["2025", "Financial Statements – FY 2025", "Annual", "15 Jan 2026"],
    ["2025", "Independent Auditor's Report – FY 2025", "Audit Report", "15 Jan 2026"],
    ["2024", "Financial Statements – FY 2024", "Annual", "20 Jan 2025"],
    ["2023", "Financial Statements – FY 2023", "Annual", "18 Jan 2024"],
    ["2022", "Financial Statements – FY 2022", "Annual", "16 Jan 2023"],
  ];
  return (
    <Panel
      title={compact ? "Financial Statements" : "Reports & Downloads"}
      subtitle={compact ? undefined : "Official reports you can view or download. Internal and confidential reports are not shared with shareholders."}
      action={<div className="flex flex-wrap items-center gap-3"><FakeSelect label="Financial Year" value="All Years" /><FakeSelect label="Report Type" value="All Reports" /></div>}
    >
      <Table
        columns={[{ label: "Financial Year" }, { label: "Report" }, { label: "Type" }, { label: "Status" }, { label: "Publication Date" }, { label: "Actions", align: "right" }]}
        rows={reports.map(([fy, name, type, date], index) => ({
          tone: index === 0 ? "highlight" : undefined,
          cells: [
            <b>{fy}</b>,
            <span className="inline-flex items-center gap-2"><span className="text-danger"><Glyph name="file" className="h-4 w-4" /></span>{name}</span>,
            type,
            <Chip tone="success" icon="check">Audited</Chip>,
            date,
            <span className="inline-flex gap-1">
              <button type="button" className={iconLink} aria-label={`View ${name}`} onClick={() => act(name, "Would open the report viewer.")}><Glyph name="eye" className="h-4 w-4" /></button>
              <button type="button" className={iconLink} aria-label={`Download ${name}`} onClick={() => act(name, "Would download the PDF.")}><Glyph name="download" className="h-4 w-4" /></button>
              <button type="button" className={iconLink} aria-label={`Open ${name} in a new tab`} onClick={() => act(name, "Would open the PDF in a new tab.")}><Glyph name="external" className="h-4 w-4" /></button>
            </span>,
          ],
        }))}
      />
    </Panel>
  );
}

type Line = [string, number | null, number | null, string, string, ("section" | "total" | "indent")?];
/** Green when the line moved the right way: up for income, down for costs and outflows (shown in brackets). */
const lineRows = (lines: Line[], changeColumn = true): Row[] =>
  lines.map(([item, a, b, change, pct, tone]) => {
    const outflow = (a ?? b ?? 0) < 0;
    const good = pct.startsWith("-") ? outflow : !outflow;
    const pctCell = <span className={tone === "total" || pct === "—" ? "" : good ? "text-success" : "text-danger"}>{pct}</span>;
    return { tone, cells: changeColumn ? [item, num(a), num(b), change, pctCell] : [item, num(a), num(b), pctCell] };
  });

function StatementHeader({ title, sub, viewB, stats }: { title: string; sub: string; viewB: string; stats: ReactNode }) {
  return (
    <Panel title={title} subtitle={sub} action={<StatementControls viewB={viewB} />}>
      <StatRow cols={4}>{stats}</StatRow>
    </Panel>
  );
}

function IncomeStatement() {
  return (
    <>
      <StatementHeader title="Income Statement – FY 2025" sub="For the year ended 31 Dec 2025 (amounts in EGP)" viewB="% of Revenue" stats={<>
        <MoneyStat icon="coins" label="Total Revenue" value={egp(112_860_000)} badge={<Up>+18.5% YoY</Up>} tone="blue" />
        <MoneyStat icon="trend" label="Gross Profit" value={egp(65_065_500)} badge={<Up>+21.0% YoY</Up>} tone="navy" />
        <MoneyStat icon="gear" label="Operating Profit (EBIT)" value={egp(42_880_000)} badge={<Up>+20.9% YoY</Up>} tone="gold" />
        <MoneyStat icon="cash" label="Net Profit" value={egp(31_750_000)} badge={<Up>+22.4% YoY</Up>} tone="green" />
      </>} />
      <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Panel title="Statement">
          <Table dense
            columns={[{ label: "Item" }, { label: "FY 2025", align: "right" }, { label: "FY 2024", align: "right" }, { label: "Change (EGP)", align: "right" }, { label: "Change (%)", align: "right" }]}
            rows={lineRows([
              ["Revenue", 112_860_000, 95_200_000, "+17,660,000", "+18.5%", "section"],
              ["Cost of Revenue", -47_794_500, -41_500_000, "(6,294,500)", "+15.2%"],
              ["Gross Profit", 65_065_500, 53_700_000, "+11,365,500", "+21.0%", "section"],
              ["Selling & Marketing Expenses", -8_450_000, -7_200_000, "(1,200,000)", "+17.4%", "indent"],
              ["General & Administrative Expenses", -13_735_500, -11_300_000, "(2,435,500)", "+21.6%", "indent"],
              ["Total Operating Expenses", -22_185_500, -18_500_000, "(3,685,500)", "+19.9%"],
              ["Operating Profit (EBIT)", 42_880_000, 35_200_000, "+7,680,000", "+20.9%", "section"],
              ["Finance Costs", -5_230_000, -4_800_000, "(430,000)", "+9.0%"],
              ["Other Income (Net)", 2_100_000, 1_600_000, "+500,000", "+31.3%"],
              ["Profit Before Tax", 39_750_000, 32_000_000, "+7,750,000", "+24.2%", "section"],
              ["Income Tax", -8_000_000, -6_050_000, "(1,950,000)", "+32.2%"],
              ["Net Profit", 31_750_000, 25_950_000, "+5,800,000", "+22.4%", "total"],
            ])}
          />
        </Panel>
        <div className="grid min-w-0 content-start gap-4">
          <Panel title="Profitability Trend" subtitle="EGP million" action={revenueLegend}>
            <BarChart labels={revenue.labels} values={revenue.values} inner={revenue.profit} line={revenue.profit} max={120} step={20} />
          </Panel>
          <Insights items={["Revenue increased by 18.5% to EGP 112.86M.", "Gross profit rose by 21.0%, with a gross margin of 57.6%.", "Operating profit (EBIT) grew by 20.9%, with an operating margin of 38.0%.", "Net profit increased by 22.4% to EGP 31.75M, with a net margin of 28.1%."]} />
        </div>
      </div>
    </>
  );
}

function BalanceSheet() {
  const cols = [{ label: "Item" }, { label: "FY 2025", align: "right" as const }, { label: "FY 2024", align: "right" as const }, { label: "Change", align: "right" as const }];
  return (
    <>
      <StatementHeader title="Balance Sheet – As at 31 Dec 2025" sub="The company's financial position (amounts in EGP)" viewB="% of Total" stats={<>
        <MoneyStat icon="coins" label="Total Assets" value={egp(168_200_000)} badge={<Up>+19.7% YoY</Up>} tone="blue" />
        <MoneyStat icon="layers" label="Total Liabilities" value={egp(43_200_000)} badge={<UpBad>+10.8% YoY</UpBad>} tone="rose" />
        <MoneyStat icon="bank" label="Total Equity" value={egp(125_000_000)} badge={<Up>+23.2% YoY</Up>} tone="green" />
        <MoneyStat icon="pie" label="Debt to Equity" value="0.34x" badge={<Chip tone="success">vs. 0.37x in 2024</Chip>} tone="navy" />
      </>} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Assets">
          <Table dense columns={cols} rows={lineRows([
            ["Current Assets", 59_600_000, 51_800_000, "", "+15.1%", "section"],
            ["Cash and Cash Equivalents", 18_700_000, 16_200_000, "", "+15.4%", "indent"],
            ["Accounts Receivable", 24_500_000, 21_300_000, "", "+15.0%", "indent"],
            ["Inventories", 6_800_000, 5_900_000, "", "+15.3%", "indent"],
            ["Other Current Assets", 9_600_000, 8_400_000, "", "+14.3%", "indent"],
            ["Non-Current Assets", 108_600_000, 88_700_000, "", "+22.4%", "section"],
            ["Property, Plant & Equipment", 82_400_000, 66_700_000, "", "+23.5%", "indent"],
            ["Right-of-Use Assets (Leases)", 12_600_000, 10_800_000, "", "+16.7%", "indent"],
            ["Intangible Assets", 5_200_000, 4_400_000, "", "+18.2%", "indent"],
            ["Other Non-Current Assets", 8_400_000, 6_800_000, "", "+23.5%", "indent"],
            ["Total Assets", 168_200_000, 140_500_000, "", "+19.7%", "total"],
          ], false)} />
        </Panel>
        <Panel title="Liabilities & Equity">
          <Table dense columns={cols} rows={lineRows([
            ["Current Liabilities", 31_800_000, 29_400_000, "", "+8.2%", "section"],
            ["Accounts Payable", 15_400_000, 14_200_000, "", "+8.5%", "indent"],
            ["Short-term Borrowings", 8_900_000, 8_200_000, "", "+8.5%", "indent"],
            ["Lease Liabilities (Current)", 3_100_000, 2_900_000, "", "+6.9%", "indent"],
            ["Other Current Liabilities", 4_400_000, 4_100_000, "", "+7.3%", "indent"],
            ["Non-Current Liabilities", 11_400_000, 9_600_000, "", "+18.8%", "section"],
            ["Long-term Borrowings", 6_800_000, 5_300_000, "", "+28.3%", "indent"],
            ["Lease Liabilities (Non-Current)", 3_200_000, 3_000_000, "", "+6.7%", "indent"],
            ["Other Non-Current Liabilities", 1_400_000, 1_300_000, "", "+7.7%", "indent"],
            ["Total Liabilities", 43_200_000, 39_000_000, "", "+10.8%", "section"],
            ["Total Equity", 125_000_000, 101_500_000, "", "+23.2%", "section"],
            ["Total Liabilities & Equity", 168_200_000, 140_500_000, "", "+19.7%", "total"],
          ], false)} />
        </Panel>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Panel title="Capital Structure – FY 2025">
          <div className="flex flex-col items-center gap-6 py-2 sm:flex-row sm:justify-center">
            <Donut parts={[{ value: 74.3, color: chartColors.primary }, { value: 25.7, color: chartColors.secondary }]}>
              <span className="text-xs text-muted">Total Assets</span><b className="text-base font-bold text-ink">EGP 168.2M</b>
            </Donut>
            <div className="grid gap-4 text-sm">
              <OwnershipLegend color={chartColors.primary} title="Equity" text="EGP 125.0M (74.3%)" />
              <OwnershipLegend color={chartColors.secondary} title="Liabilities" text="EGP 43.2M (25.7%)" />
            </div>
          </div>
        </Panel>
        <Insights items={["Total assets increased by 19.7% to EGP 168.2M.", "Total liabilities increased by 10.8% to EGP 43.2M.", "Total equity grew by 23.2% to EGP 125.0M, 74.3% of total assets.", "Debt to equity improved to 0.34x (vs. 0.37x in 2024).", "A solid capital structure with a high equity base and moderate leverage."]} />
      </div>
    </>
  );
}

function CashFlow() {
  return (
    <>
      <StatementHeader title="Cash Flow Statement – FY 2025" sub="For the year ended 31 Dec 2025 (amounts in EGP)" viewB="% Change" stats={<>
        <MoneyStat icon="coins" label="Net Cash from Operating Activities" value={egp(39_550_000)} badge={<Up>+20.8% YoY</Up>} tone="green" />
        <MoneyStat icon="trend" label="Net Cash used in Investing Activities" value="EGP (18,400,000)" badge={<UpBad>+27.8% YoY</UpBad>} tone="amber" />
        <MoneyStat icon="layers" label="Net Cash used in Financing Activities" value="EGP (10,300,000)" badge={<Chip tone="success">↓ -13.4% YoY</Chip>} tone="navy" />
        <MoneyStat icon="target" label="Net Increase in Cash" value={egp(10_850_000)} badge={<Up>+37.8% YoY</Up>} tone="blue" />
      </>} />
      <div className="grid gap-4 xl:grid-cols-[1.85fr_1fr]">
        <Panel title="Statement">
          <Table dense
            columns={[{ label: "Item" }, { label: "FY 2025", align: "right" }, { label: "FY 2024", align: "right" }, { label: "Change (EGP)", align: "right" }, { label: "Change (%)", align: "right" }]}
            rows={lineRows([
              ["Operating Profit (EBIT)", 42_880_000, 35_200_000, "+7,680,000", "+21.8%", "indent"],
              ["Adjustments for Non-Cash Items", 6_720_000, 5_900_000, "+820,000", "+13.9%", "indent"],
              ["Changes in Working Capital", -10_050_000, -8_350_000, "(1,700,000)", "+20.4%", "indent"],
              ["Net Cash from Operating Activities", 39_550_000, 32_750_000, "+6,800,000", "+20.8%", "section"],
              ["Purchase of Property, Plant & Equipment", -17_600_000, -13_800_000, "(3,800,000)", "+27.5%", "indent"],
              ["Purchase of Intangible Assets", -1_200_000, -600_000, "(600,000)", "+100.0%", "indent"],
              ["Proceeds from Disposal of Assets", 400_000, null, "+400,000", "—", "indent"],
              ["Net Cash used in Investing Activities", -18_400_000, -14_400_000, "(4,000,000)", "+27.8%", "section"],
              ["Proceeds from Borrowings", 5_000_000, 8_000_000, "(3,000,000)", "-37.5%", "indent"],
              ["Repayment of Borrowings", -12_000_000, -15_000_000, "+3,000,000", "-20.0%", "indent"],
              ["Dividends / Profit Distributions Paid", -3_300_000, -2_900_000, "(400,000)", "+13.8%", "indent"],
              ["Lease Payments (Principal)", null, -1_000_000, "+1,000,000", "-100.0%", "indent"],
              ["Net Cash used in Financing Activities", -10_300_000, -11_900_000, "+1,600,000", "-13.4%", "section"],
              ["Net Increase in Cash & Cash Equivalents", 10_850_000, 6_450_000, "+4,400,000", "+37.8%", "total"],
              ["Cash & Cash Equivalents – Beginning of Year", 7_850_000, 1_400_000, "+6,450,000", "+460.7%"],
              ["Cash & Cash Equivalents – End of Year", 18_700_000, 7_850_000, "+10,850,000", "+138.2%", "total"],
            ])}
          />
        </Panel>
        <div className="grid min-w-0 content-start gap-4">
          <Panel title="Cash Flow Trend" subtitle="EGP million" action={<Legend items={[{ label: "Operating", color: chartColors.primary }, { label: "Investing", color: chartColors.secondary }, { label: "Financing", color: chartColors.soft }, { label: "Net change", color: chartColors.success }]} />}>
            <CashFlowChart years={["2023", "2024", "2025"]} operating={[28.1, 32.8, 39.6]} investing={[-12.6, -14.4, -18.4]} financing={[-7.2, -11.9, -10.3]} net={[8.3, 6.5, 10.9]} />
          </Panel>
          <Insights items={["Operating cash flow increased by 20.8% to EGP 39.55M.", "Investing outflow was EGP 18.40M, mainly expansion and new medical equipment.", "Financing outflow was EGP 10.30M, 13.4% lower due to reduced borrowings.", "Cash rose by EGP 10.85M to EGP 18.70M at year end."]} />
        </div>
      </div>
    </>
  );
}

/* ================================ Shareholder Profile ================================ */

type ProfileTab = "personal" | "contact" | "bank" | "security" | "preferences";

export function ShareholderProfilePage() {
  const [tab, setTab] = useState<ProfileTab>("personal");
  return (
    <ShareholderPage title="Shareholder Profile" description="Personal information, bank details, security and portal preferences.">
      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <section className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5 shadow-card sm:flex-row sm:items-center">
          <span className="grid h-20 w-20 shrink-0 place-items-center rounded-full bg-blue text-2xl font-bold text-white ring-4 ring-gold-soft" aria-hidden="true">AS</span>
          <div className="min-w-0 flex-1">
            <h2 className="text-xl font-bold text-ink">Dr. Ahmed Adel Ahmed Shams</h2>
            <p className="text-sm text-muted-strong">Shareholder</p>
            <div className="mt-2 flex flex-wrap gap-2"><Chip tone="gold" icon="calendar">SH-10045</Chip><Done>Active</Done></div>
          </div>
          <div className="grid gap-2 border-line text-sm sm:border-l sm:pl-6">
            {([["mail", "ahmed.shams@yaren.com"], ["phone", "+20 100 123 4567"], ["pin", "Cairo, Egypt"]] as const).map(([icon, text]) => <span key={text} className="flex items-center gap-2"><span className="text-gold"><Glyph name={icon} className="h-4 w-4" /></span>{text}</span>)}
          </div>
        </section>
        <Panel title="Profile Completion">
          <div className="flex items-center justify-between"><b className="text-2xl font-bold text-ink">100%</b><Done>Complete</Done></div>
          <div className="mt-3 h-2.5 rounded-full bg-success" />
        </Panel>
      </div>
      <Tabs
        tabs={[{ id: "personal", label: "Personal Information", icon: "user" }, { id: "contact", label: "Contact & Address", icon: "pin" }, { id: "bank", label: "Bank Details", icon: "bank" }, { id: "security", label: "Account & Security", icon: "lock" }, { id: "preferences", label: "Preferences", icon: "gear" }]}
        active={tab}
        onChange={setTab}
      />
      {tab === "personal" ? <PersonalTab /> : tab === "contact" ? <ContactTab /> : tab === "bank" ? <BankTab /> : tab === "security" ? <SecurityTab /> : <PreferencesTab />}
    </ShareholderPage>
  );
}

function EditButton({ what }: { what: string }) {
  const act = useMockAction();
  return <button type="button" className={`${secondary} gap-1.5 !px-3 !py-1.5 text-xs`} onClick={() => act(`Edit ${what}`, "Would open a form. Changes go for verification and approval before they apply.")}><Glyph name="pencil" className="h-3.5 w-3.5" />Edit</button>;
}

function QuickActions({ items }: { items: { icon: GlyphName; label: string; detail: string }[] }) {
  const act = useMockAction();
  return (
    <Panel title="Quick Actions">
      <div className="divide-y divide-line">
        {items.map((item) => (
          <button key={item.label} type="button" className="flex w-full items-center gap-3 px-1 py-2.5 text-left text-sm text-ink hover:text-blue" onClick={() => act(item.label, item.detail)}>
            <span className="text-gold"><Glyph name={item.icon} className="h-4 w-4" /></span><span className="flex-1">{item.label}</span><Glyph name="right" className="h-4 w-4 text-muted" />
          </button>
        ))}
      </div>
    </Panel>
  );
}

function Banner({ title, text, side }: { title: string; text: string; side?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-success/20 bg-success-soft p-4">
      <span className="text-success"><Glyph name="shield" className="h-8 w-8" /></span>
      <div className="min-w-0 flex-1"><b className="block text-ink">{title}</b><span className="text-sm text-muted-strong">{text}</span></div>
      {side}
    </div>
  );
}

function PersonalTab() {
  const act = useMockAction();
  return (
    <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <div className="grid min-w-0 content-start gap-4">
        <Panel title="Personal Information" action={<EditButton what="personal information" />}>
          <Fields items={[
            { label: "Full Name", value: "Dr. Ahmed Adel Ahmed Shams" }, { label: "Occupation", value: "Physician – Ophthalmology" },
            { label: "Date of Birth", value: "27 Dec 1994" }, { label: "Company Role", value: "Founder & Shareholder" },
            { label: "Nationality", value: "Egyptian" }, { label: "Company", value: "YAREN Healthcare" },
            { label: "ID / Passport No.", value: "A12345678" }, { label: "Tax ID", value: "–" },
            { label: "ID Expiry Date", value: "27 Dec 2031" }, { label: "Country of Residence", value: "Egypt" },
            { label: "Marital Status", value: "Married" }, { label: "KYC Status", value: <Done>Verified</Done> },
          ]} />
        </Panel>
        <Banner title="Verified Shareholder Account" text="Your identity and shareholder information have been verified." side={<Chip tone="neutral">Last verification: 10 Jan 2026</Chip>} />
      </div>
      <div className="grid min-w-0 content-start gap-4">
        <Panel title="Documents">
          <div className="divide-y divide-line">
            {["National ID (Front).pdf", "National ID (Back).pdf", "Passport.pdf"].map((doc) => (
              <div key={doc} className="flex items-center gap-3 py-2.5 text-sm"><span className="text-danger"><Glyph name="file" className="h-4 w-4" /></span><span className="flex-1">{doc}</span><Done>Verified</Done></div>
            ))}
          </div>
          <button type="button" className={`${secondary} mt-3 w-full gap-2`} onClick={() => act("Upload document", "Would open the upload dialog. New documents need verification.")}><Glyph name="upload" className="h-4 w-4" />Upload Document</button>
        </Panel>
        <QuickActions items={[
          { icon: "lock", label: "Change Password", detail: "Needs your current password and a verification code." },
          { icon: "bank", label: "Update Bank Details", detail: "Changes need verification and approval." },
          { icon: "bell", label: "Manage Notification Preferences", detail: "Open the Preferences tab to choose updates." },
          { icon: "download", label: "Download My Profile (PDF)", detail: "Would download your profile as a PDF." },
        ]} />
      </div>
    </div>
  );
}

function ContactTab() {
  const [method, setMethod] = useState("email");
  return (
    <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <div className="grid min-w-0 content-start gap-4">
        <Panel title="Contact Information" subtitle="Used for official communication and important updates." action={<EditButton what="contact information" />}>
          <div className="grid gap-3 sm:grid-cols-2">
            {([["phone", "Mobile Number", "+20 100 123 4567", true], ["mail", "Email Address", "ahmed.shams@yaren.com", true], ["phone", "Alternative Number", "+20 122 456 7890", true], ["mail", "Alternative Email", "ahmed.a.shams@gmail.com", false]] as const).map(([icon, labelText, text, verified]) => (
              <div key={labelText} className="flex items-center gap-3 rounded-xl bg-surface-2 p-3">
                <span className="text-gold"><Glyph name={icon} className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1 text-sm"><span className="block text-[11px] font-semibold uppercase tracking-wide text-muted">{labelText}</span><span className="block truncate font-semibold text-ink">{text}</span></span>
                {verified ? <Done>Verified</Done> : <Chip tone="neutral">Not Verified</Chip>}
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Address Information" subtitle="Your registered address for official correspondence and legal purposes." action={<EditButton what="address" />}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-surface-2 p-4 text-sm">
              <div className="mb-2 flex items-center gap-2"><b className="text-ink">Registered Address</b><Chip tone="info">Primary</Chip></div>
              <p className="text-ink">Villa 24, District 5, New Cairo<br />Cairo, 11835<br />Egypt</p>
            </div>
            <Rows items={[{ icon: "bank", label: "Address Type", value: "Residential" }, { icon: "pin", label: "City / Governorate", value: "Cairo" }, { icon: "mail", label: "Postal Code", value: "11835" }, { icon: "globe", label: "Country", value: "Egypt" }]} />
          </div>
        </Panel>
      </div>
      <div className="grid min-w-0 content-start gap-4">
        <QuickActions items={[
          { icon: "pencil", label: "Update Contact Information", detail: "New numbers and emails are verified with a code." },
          { icon: "pin", label: "Update Address", detail: "Needs a proof-of-address document and approval." },
          { icon: "file", label: "Add Alternative Address", detail: "Would open the address form." },
        ]} />
        <Panel title="Preferred Contact Method">
          <div className="grid gap-2" role="radiogroup">
            {[["email", "Email (Recommended)"], ["mobile", "Mobile (SMS / WhatsApp)"], ["both", "Both (Email & Mobile)"]].map(([id, text]) => (
              <label key={id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm ${method === id ? "border-blue bg-panel" : "border-line"}`}>
                <input type="radio" name="contact-method" className="accent-[var(--blue)]" checked={method === id} onChange={() => setMethod(id)} />{text}
              </label>
            ))}
          </div>
        </Panel>
        <Panel title="Address History">
          <Table dense columns={[{ label: "Date" }, { label: "Change" }, { label: "Status" }]} rows={[{ cells: ["15 Jan 2026", "Updated Registered Address", <Done>Approved</Done>] }, { cells: ["20 Mar 2022", "Initial Address Added", <Done>Verified</Done>] }]} />
        </Panel>
      </div>
    </div>
  );
}

function BankTab() {
  const [reveal, setReveal] = useState(false);
  const act = useMockAction();
  return (
    <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <Panel title="Bank Details" subtitle="Your registered bank account for dividends and other payments." action={<EditButton what="bank details" />}>
        <div className="grid gap-4">
          <Banner title="Verified Bank Account" text="This bank account is verified and active for payments." side={<Chip tone="neutral">Verified on 10 Jan 2026</Chip>} />
          <Fields items={[
            { label: "Bank Name", value: "Commercial International Bank (CIB)" }, { label: "Branch", value: "Maadi Branch" },
            { label: "Account Name", value: "Dr. Ahmed Adel Ahmed Shams" }, { label: "SWIFT Code", value: "CIBEEGCX" },
            { label: "Account Number", value: <span className="inline-flex items-center gap-2 font-mono">{reveal ? "100045678901234" : "XXXXXXXX1234"}<button type="button" className="text-blue" aria-label={reveal ? "Hide account number" : "Show account number"} onClick={() => setReveal(!reveal)}><Glyph name="eye" className="h-4 w-4" /></button></span> },
            { label: "Account Type", value: "Current Account" },
            { label: "IBAN", value: <span className="inline-flex items-center gap-2 font-mono text-xs">EG38001000000012345678901234<button type="button" className="text-blue" aria-label="Copy IBAN" onClick={() => act("IBAN copied", "EG38001000000012345678901234")}><Glyph name="copy" className="h-4 w-4" /></button></span> },
            { label: "Status", value: <Done>Verified & Active</Done> },
            { label: "Currency", value: "EGP (Egyptian Pound)" }, { label: "Effective Date", value: "10 Jan 2026" },
          ]} />
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-line-strong p-4">
            <span className="text-gold"><Glyph name="layers" /></span>
            <div className="min-w-0 flex-1"><b className="block text-sm text-ink">Additional Account (Optional)</b><span className="text-xs text-muted-strong">Add an alternative account (e.g. foreign currency) for future payments.</span></div>
            <button type="button" className={`${secondary} gap-1.5 !py-2 text-xs`} onClick={() => act("Add bank account", "New accounts need verification and approval before payments go to them.")}><Glyph name="plus" className="h-3.5 w-3.5" />Add Bank Account</button>
          </div>
        </div>
      </Panel>
      <div className="grid min-w-0 content-start gap-4">
        <QuickActions items={[
          { icon: "pencil", label: "Update Bank Details", detail: "Changes need verification and approval." },
          { icon: "bank", label: "Add Another Bank Account", detail: "New accounts need verification and approval." },
          { icon: "file", label: "Download Bank Confirmation (PDF)", detail: "Would download the bank confirmation letter." },
        ]} />
        <Panel title="Bank Details History">
          <Table dense columns={[{ label: "Date" }, { label: "Action" }, { label: "Status" }]} rows={[{ cells: ["10 Jan 2026", "Account Verified", <Done>Verified</Done>] }, { cells: ["08 Jan 2026", "Bank Details Updated", <Done>Approved</Done>] }, { cells: ["20 Mar 2022", "Bank Details Added", <Done>Verified</Done>] }]} />
        </Panel>
        <div className="rounded-2xl border border-warning/25 bg-warning-soft p-4 text-sm">
          <b className="flex items-center gap-2 text-warning"><Glyph name="info" className="h-4 w-4" />Important</b>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink">
            <li>Bank detail changes are subject to verification and approval.</li>
            <li>Payments are only made to a verified bank account in your name.</li>
            <li>You will be notified once the update is approved.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function SecurityTab() {
  const [twoFactor, setTwoFactor] = useState(true);
  const act = useMockAction();
  return (
    <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
      <div className="grid min-w-0 content-start gap-4">
        <Panel title="Account Security" subtitle="Keep your account safe with a strong password and two-factor authentication.">
          <div className="divide-y divide-line">
            <SecurityRow icon="lock" title="Password" text="Last changed: 10 Jan 2026"><button type="button" className={`${secondary} gap-1.5 !py-2 text-xs`} onClick={() => act("Change password", "Needs your current password and a verification code.")}><Glyph name="pencil" className="h-3.5 w-3.5" />Change Password</button></SecurityRow>
            <SecurityRow icon="shield" title="Two-Factor Authentication (2FA)" text="Add an extra layer of security to your account.">
              {twoFactor ? <Done>Enabled</Done> : <Chip tone="danger">Disabled</Chip>}
              <Toggle on={twoFactor} label="Two-factor authentication" onChange={() => { setTwoFactor(!twoFactor); act(twoFactor ? "2FA turned off" : "2FA turned on", "In the real portal this asks you to sign in again first."); }} />
            </SecurityRow>
            <SecurityRow icon="laptop" title="Active Sessions" text="Devices currently signed in to your account."><span className="text-sm text-muted-strong">2 active sessions</span><button type="button" className={`${secondary} gap-1.5 !py-2 text-xs`} onClick={() => act("Manage sessions", "Would list each device with an option to sign it out.")}><Glyph name="monitor" className="h-3.5 w-3.5" />Manage Sessions</button></SecurityRow>
          </div>
        </Panel>
        <Panel title="Recent Account Activity" subtitle="Important security events on your account.">
          <Table dense
            columns={[{ label: "Date & Time" }, { label: "Activity" }, { label: "Details" }, { label: "Location / Device" }]}
            rows={([
              ["15 Jan 2026, 10:24 AM", "check", "text-success", "Login", "Successful login"],
              ["10 Jan 2026, 09:17 PM", "key", "text-gold", "Password Changed", "Password updated successfully"],
              ["08 Jan 2026, 02:30 PM", "shield", "text-gold", "2FA Enabled", "Two-factor authentication activated"],
              ["01 Jan 2026, 11:05 AM", "logout", "text-danger", "Logout", "Manual logout"],
            ] as const).map(([when, icon, color, what, detail]) => ({
              cells: [when, <span className="inline-flex items-center gap-2"><span className={color}><Glyph name={icon} className="h-4 w-4" /></span>{what}</span>, detail, <span>Cairo, Egypt <span className="text-muted">· Chrome (Windows)</span></span>],
            }))}
          />
        </Panel>
      </div>
      <div className="grid min-w-0 content-start gap-4">
        <Panel title="Security Status">
          <div className="rounded-xl bg-success-soft p-4">
            <b className="flex items-center gap-2 text-success"><Glyph name="shield" />Your account is secure</b>
            <ul className="mt-3 grid gap-2 text-sm text-ink">
              {["Strong password", twoFactor ? "Two-factor authentication (2FA) enabled" : "Two-factor authentication is off", "No suspicious activity"].map((t) => <li key={t} className="flex items-center gap-2"><span className="text-success"><Glyph name="check" className="h-4 w-4" /></span>{t}</li>)}
            </ul>
          </div>
        </Panel>
        <QuickActions items={[
          { icon: "key", label: "Change Password", detail: "Needs your current password and a verification code." },
          { icon: "shield", label: "Manage Two-Factor Authentication", detail: "Set up an authenticator app and recovery codes." },
          { icon: "laptop", label: "Manage Active Sessions", detail: "Sign out devices you don't recognise." },
          { icon: "clock", label: "View Account Activity", detail: "Would open the full security log." },
          { icon: "trash", label: "Request Account Deletion", detail: "Needs administrative approval; legal and financial records are kept." },
        ]} />
      </div>
    </div>
  );
}

function SecurityRow({ icon, title, text, children }: { icon: GlyphName; title: string; text: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <span className="text-gold"><Glyph name={icon} /></span>
      <div className="min-w-0 flex-1"><b className="block text-sm text-ink">{title}</b><span className="text-xs text-muted-strong">{text}</span></div>
      <div className="flex items-center gap-3">{children}</div>
    </div>
  );
}

const defaultPrefs = { notify: [true, true, true, true, true], email: true, sms: false, whatsapp: true, theme: "Light", font: "Medium", contrast: false };

function PreferencesTab() {
  const [prefs, setPrefs] = useState(defaultPrefs);
  const toast = useToast();
  const set = (patch: Partial<typeof prefs>) => setPrefs((p) => ({ ...p, ...patch }));
  const topics: [GlyphName, string, string][] = [
    ["coins", "Dividends & Payments", "Dividend approvals, payments and related updates"],
    ["trend", "Investment & Valuation", "Performance, valuation and ownership updates"],
    ["file", "Documents", "New reports, agreements and official documents"],
    ["mega", "Announcements", "Company news and important updates"],
    ["calendar", "Meetings & Events", "AGM invitations, board meetings and related events"],
  ];
  return (
    <>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="grid min-w-0 content-start gap-4">
          <Panel title="Notification Preferences" subtitle="Choose which updates you would like to receive.">
            <div className="divide-y divide-line">
              {topics.map(([icon, title, text], index) => (
                <label key={title} className="flex cursor-pointer items-center gap-3 py-2.5">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--blue)]" checked={prefs.notify[index]} onChange={() => set({ notify: prefs.notify.map((v, i) => (i === index ? !v : v)) })} />
                  <span className="text-gold"><Glyph name={icon} className="h-4 w-4" /></span>
                  <span className="min-w-0"><b className="block text-sm text-ink">{title}</b><span className="text-xs text-muted-strong">{text}</span></span>
                </label>
              ))}
            </div>
          </Panel>
          <Panel title="Language & Region" subtitle="Your preferred language, date format and time zone.">
            <div className="divide-y divide-line">
              {([["globe", "Display Language", ["English", "العربية"]], ["calendar", "Date Format", ["15 Jan 2026 (DD MMM YYYY)", "15/01/2026 (DD/MM/YYYY)"]], ["pin", "Time Zone", ["(GMT+02:00) Cairo", "(GMT+04:00) Dubai"]]] as const).map(([icon, title, options]) => (
                <label key={title} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                  <span className="text-gold"><Glyph name={icon} className="h-4 w-4" /></span><b className="flex-1 text-ink">{title}</b>
                  <select className="w-60 rounded-lg border border-line-strong bg-surface px-3 py-1.5 text-sm">{options.map((o) => <option key={o}>{o}</option>)}</select>
                </label>
              ))}
            </div>
          </Panel>
        </div>
        <div className="grid min-w-0 content-start gap-4">
          <Panel title="Communication Method" subtitle="How you'd like to receive notifications.">
            <div className="divide-y divide-line">
              {([["mail", "Email Notifications", "Receive updates via email (recommended)", "email"], ["phone", "SMS Notifications", "Receive important alerts via SMS", "sms"], ["chat", "WhatsApp Notifications", "Receive selected notifications via WhatsApp", "whatsapp"]] as const).map(([icon, title, text, key]) => (
                <div key={key} className="flex items-center gap-3 py-2.5">
                  <span className="text-gold"><Glyph name={icon} className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1"><b className="block text-sm text-ink">{title}</b><span className="text-xs text-muted-strong">{text}</span></span>
                  <Toggle on={prefs[key]} label={title} onChange={() => set({ [key]: !prefs[key] })} />
                </div>
              ))}
            </div>
          </Panel>
          <Panel title="Display & Accessibility" subtitle="Customise your portal experience.">
            <div className="divide-y divide-line">
              <div className="flex flex-wrap items-center gap-3 py-2.5"><span className="text-gold"><Glyph name="monitor" className="h-4 w-4" /></span><b className="flex-1 text-sm text-ink">Interface Theme</b><Segmented options={["Light", "Dark", "System"]} value={prefs.theme} onChange={(theme) => set({ theme })} /></div>
              <div className="flex flex-wrap items-center gap-3 py-2.5"><span className="text-gold"><Glyph name="text" className="h-4 w-4" /></span><b className="flex-1 text-sm text-ink">Font Size</b><Segmented options={["Small", "Medium", "Large"]} value={prefs.font} onChange={(font) => set({ font })} /></div>
              <div className="flex items-center gap-3 py-2.5"><span className="text-gold"><Glyph name="eye" className="h-4 w-4" /></span><span className="min-w-0 flex-1"><b className="block text-sm text-ink">High Contrast</b><span className="text-xs text-muted-strong">Increase contrast for better readability</span></span><Toggle on={prefs.contrast} label="High contrast" onChange={() => set({ contrast: !prefs.contrast })} /></div>
            </div>
          </Panel>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex flex-1 items-center gap-2 rounded-xl bg-success-soft px-4 py-3 text-sm text-ink"><span className="text-success"><Glyph name="check" className="h-4 w-4" /></span>Your preferences were last updated on 15 Jan 2026, 10:24 AM.</span>
        <button type="button" className={`${secondary} gap-2`} onClick={() => { setPrefs(defaultPrefs); toast.success("Preferences reset", "Back to the default settings."); }}><Glyph name="refresh" className="h-4 w-4" />Reset to Default</button>
        <button type="button" className={`${primary} gap-2`} onClick={() => toast.success("Preferences saved", "This is a mockup, so nothing was stored.")}><Glyph name="tick" className="h-4 w-4" />Save Preferences</button>
      </div>
    </>
  );
}

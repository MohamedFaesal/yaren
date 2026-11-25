import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  api,
  type Invoice,
  type InvoiceLine,
  type InvoicePayment,
  type InvoicePaymentStatus,
  type MedicalService,
  type PaymentCurrency,
  type PaymentMethod,
  type VisitBilling,
  type VisitRecord,
} from "../api";
import { useToast } from "../toast";
import { ConfirmDialog, SearchSelect, field, fieldInvalid, label, messageOf, primary, secondary } from "./ui";

export type BillingTab = "invoice" | "payments" | "attachments";

const methodLabels: Record<PaymentMethod, string> = {
  cash: "Cash",
  credit_card: "Credit Card",
  debit_card: "Debit Card",
  bank_transfer: "Bank Transfer",
  online: "Online Payment",
  other: "Other",
};

const statusLook: Record<InvoicePaymentStatus, { text: string; tone: string }> = {
  draft: { text: "Draft", tone: "bg-surface-3 text-muted-strong" },
  unpaid: { text: "Unpaid", tone: "bg-danger-soft text-danger" },
  partially_paid: { text: "Partially Paid", tone: "bg-warning-soft text-warning" },
  paid: { text: "Paid", tone: "bg-success-soft text-success" },
  settled: { text: "Settled", tone: "bg-violet-50 text-violet-700" },
  void: { text: "Void", tone: "bg-surface-3 text-muted" },
};

/**
 * Charges & Billing inside the visit window: the registrar generates the invoice from the
 * visit, edits its items, records payments in any currency, and attaches files.
 */
export function BillingSection({ token, record, tab, onTab }: { token: string; record: VisitRecord; tab: BillingTab; onTab: (tab: BillingTab) => void }) {
  const toast = useToast();
  const visitNumber = record.visit.visit_number ?? "";
  const [billing, setBilling] = useState<VisitBilling | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | { kind: "settle" | "void_invoice" | "void_payment" | "remove_attachment"; id?: string; title: string }>(null);
  const [reason, setReason] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setBilling(null);
    setError(null);
    api<VisitBilling>(`/api/visits/by-number/${encodeURIComponent(visitNumber)}/billing`, {}, token)
      .then((data) => {
        if (!cancelled) setBilling(data);
      })
      .catch((caught) => {
        if (!cancelled) setError(messageOf(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [token, visitNumber]);

  async function run(path: string, init: RequestInit, success?: [string, string]) {
    setBusy(true);
    try {
      const invoice = await api<Invoice>(path, init, token);
      setBilling((current) => (current ? { ...current, invoice } : current));
      if (success) toast.success(success[0], success[1]);
      return invoice;
    } catch (caught) {
      toast.error("Couldn't save", messageOf(caught));
      throw caught;
    } finally {
      setBusy(false);
    }
  }

  async function confirmDialog() {
    if (!dialog || !billing?.invoice) return;
    if (reason.trim().length < 3) {
      setDialogError("Give a reason.");
      return;
    }
    const base = `/api/invoices/${billing.invoice.id}`;
    const body = JSON.stringify({ reason: reason.trim() });
    const path = dialog.kind === "settle" ? `${base}/settle`
      : dialog.kind === "void_invoice" ? `${base}/void`
        : dialog.kind === "void_payment" ? `${base}/payments/${dialog.id}/void`
          : `${base}/attachments/${dialog.id}/remove`;
    const done: Record<string, [string, string]> = {
      settle: ["Invoice settled", "The unpaid balance was written off."],
      void_invoice: ["Invoice voided", "A new invoice can be generated for this visit."],
      void_payment: ["Payment voided", "The balance was updated."],
      remove_attachment: ["Attachment removed", "It is kept in the history."],
    };
    try {
      await run(path, { method: "POST", body }, done[dialog.kind]);
      setDialog(null);
      setReason("");
    } catch (caught) {
      setDialogError(messageOf(caught));
    }
  }

  if (error) return <p className="rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm text-danger">{error}</p>;
  if (!billing) return <p className="py-16 text-center text-sm text-muted">Loading billing…</p>;

  const invoice = billing.invoice;
  const can = billing.permissions;

  if (!invoice) {
    return (
      <div className="space-y-3">
        <BillingTitle />
        <div className="rounded-2xl border border-dashed border-line bg-surface px-6 py-10 text-center">
          <p className="text-base font-bold text-ink">No invoice for this visit yet</p>
          <p className="mx-auto mt-1 max-w-xl text-sm text-muted-strong">
            Generating an invoice lists everything the patient received: the visit type, medications and diluents, procedures and their services, and investigations, priced in {billing.currency}. You can then remove, change, or add items before issuing it.
          </p>
          {can.create_invoice ? (
            <button
              type="button"
              className={`${primary} mt-4`}
              disabled={busy}
              onClick={() => void run(`/api/visits/by-number/${encodeURIComponent(visitNumber)}/invoice`, { method: "POST" }, ["Invoice generated", "Review the items, then issue the invoice."]).catch(() => undefined)}
            >
              {busy ? "Generating…" : "Generate invoice"}
            </button>
          ) : <p className="mt-3 text-xs text-muted">You do not have permission to generate invoices.</p>}
          {billing.voided_invoices.length > 0 ? (
            <ul className="mx-auto mt-5 max-w-md space-y-1 text-left text-xs text-muted-strong">
              {billing.voided_invoices.map((item) => (
                <li key={item.invoice_number}>Voided {item.invoice_number} · {formatWhen(item.voided_at)} · “{item.void_reason}”</li>
              ))}
            </ul>
          ) : null}
        </div>
      </div>
    );
  }

  const editable = can.edit_invoice && (invoice.status === "draft" || invoice.status === "issued");
  const look = statusLook[invoice.payment_status];
  const activePayments = invoice.payments.filter((payment) => payment.status === "recorded").length;

  return (
    <div className="space-y-4">
      <BillingTitle />
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Kpi icon={<CoinsGlyph />} label="Total Charges" value={money(invoice.currency, invoice.total)} tone="text-ink" />
        <Kpi icon={<HandGlyph />} label="Total Paid" value={money(invoice.currency, invoice.paid)} tone="text-success" />
        <Kpi
          icon={<AlertGlyph />}
          label={invoice.status === "settled" ? "Written Off" : "Outstanding Balance"}
          value={money(invoice.currency, invoice.status === "settled" ? invoice.written_off : invoice.outstanding)}
          tone={invoice.status === "settled" ? "text-violet-700" : invoice.outstanding > 0 ? "text-danger" : "text-success"}
        />
        <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-card">
          <span className="text-blue"><DocGlyph /></span>
          <div>
            <p className="text-xs font-medium text-muted-strong">Payment Status</p>
            <span className={`mt-1 inline-flex rounded-lg px-2.5 py-1 text-sm font-bold ${look.tone}`}>{look.text}</span>
          </div>
        </div>
      </div>

      <div className="flex gap-1 border-b border-line" role="tablist" aria-label="Billing">
        <TabButton active={tab === "invoice"} onClick={() => onTab("invoice")} icon={<ListGlyph />} label="Invoice Details" />
        {can.view_payments ? <TabButton active={tab === "payments"} onClick={() => onTab("payments")} icon={<CardGlyph />} label={`Payments (${activePayments})`} /> : null}
        <TabButton active={tab === "attachments"} onClick={() => onTab("attachments")} icon={<ClipGlyph />} label={`Attachments (${invoice.attachments.length})`} />
      </div>

      {tab === "invoice" ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start">
          <InvoiceItems
            token={token}
            invoice={invoice}
            editable={editable}
            busy={busy}
            onPatch={(lineId, patch) => run(`/api/invoices/${invoice.id}/lines/${lineId}`, { method: "PATCH", body: JSON.stringify(patch) })}
            onAdd={(body) => run(`/api/invoices/${invoice.id}/lines`, { method: "POST", body: JSON.stringify(body) }, ["Item added", "The invoice total was updated."])}
            onSync={async () => {
              const result = await run(`/api/invoices/${invoice.id}/sync`, { method: "POST" }) as Invoice & { added?: number };
              toast.success(result.added ? "Items added" : "Nothing new", result.added ? `${result.added} new item(s) from the visit were added.` : "Every item from the visit is already on the invoice.");
            }}
          />
          <InvoiceSummary
            invoice={invoice}
            can={can}
            busy={busy}
            record={record}
            onIssue={() => void run(`/api/invoices/${invoice.id}/issue`, { method: "POST" }, ["Invoice issued", `${invoice.invoice_number} is ready for payment.`]).catch(() => undefined)}
            onReopen={() => void run(`/api/invoices/${invoice.id}/reopen`, { method: "POST" }, ["Invoice reopened", "Items and payments can be changed again."]).catch(() => undefined)}
            onSettle={() => { setReason(""); setDialogError(null); setDialog({ kind: "settle", title: `Settle ${invoice.invoice_number} without full payment?` }); }}
            onVoid={() => { setReason(""); setDialogError(null); setDialog({ kind: "void_invoice", title: `Void ${invoice.invoice_number}?` }); }}
          />
        </div>
      ) : null}

      {tab === "payments" && can.view_payments ? (
        <PaymentsTab
          invoice={invoice}
          billing={billing}
          record={record}
          busy={busy}
          onRecord={(body) => run(`/api/invoices/${invoice.id}/payments`, { method: "POST", body: JSON.stringify(body) }, ["Payment recorded", "The balance was updated."])}
          onVoid={(payment) => { setReason(""); setDialogError(null); setDialog({ kind: "void_payment", id: payment.id, title: `Void payment ${payment.payment_number}?` }); }}
        />
      ) : null}

      {tab === "attachments" ? (
        <AttachmentsTab
          invoice={invoice}
          editable={can.edit_invoice && invoice.status !== "void"}
          busy={busy}
          onUpload={async (file, note) => {
            const form = new FormData();
            form.append("note", note);
            form.append("file", file);
            await run(`/api/invoices/${invoice.id}/attachments`, { method: "POST", body: form }, ["File attached", file.name]);
          }}
          onRemove={(id, name) => { setReason(""); setDialogError(null); setDialog({ kind: "remove_attachment", id, title: `Remove ${name}?` }); }}
        />
      ) : null}

      <ConfirmDialog
        open={dialog != null}
        className="z-[90]"
        tone={dialog?.kind === "settle" ? "primary" : "danger"}
        eyebrow={dialog?.kind === "settle" ? "Finance approval" : "Confirm"}
        title={dialog?.title ?? ""}
        body={dialog?.kind === "settle"
          ? `The outstanding ${money(invoice.currency, invoice.outstanding)} will be written off and the invoice closed. A finance user can reopen it later.`
          : dialog?.kind === "void_invoice"
            ? "The invoice will be cancelled and kept in the history. You can then generate a new invoice for this visit."
            : dialog?.kind === "void_payment"
              ? "The payment stays in the history as Voided and no longer counts toward the balance. Record the correct payment afterwards."
              : "The file will be hidden from the invoice and kept in the history."}
        confirmLabel={dialog?.kind === "settle" ? "Settle invoice" : dialog?.kind === "remove_attachment" ? "Remove" : "Void"}
        cancelLabel="Cancel"
        pendingLabel="Saving…"
        pending={busy}
        error={dialogError}
        reason={{
          label: dialog?.kind === "settle" ? "Reason (discount, waiver, insurance shortfall…)" : "Reason",
          value: reason,
          onChange: (value) => { setReason(value); setDialogError(null); },
          required: true,
          maxLength: 500,
        }}
        onCancel={() => setDialog(null)}
        onConfirm={() => void confirmDialog()}
      />
    </div>
  );
}

/* ───────────────────────── invoice items ───────────────────────── */

function InvoiceItems({
  token,
  invoice,
  editable,
  busy,
  onPatch,
  onAdd,
  onSync,
}: {
  token: string;
  invoice: Invoice;
  editable: boolean;
  busy: boolean;
  onPatch: (lineId: string, patch: Partial<Pick<InvoiceLine, "description" | "quantity" | "unit_price" | "excluded">>) => Promise<unknown>;
  onAdd: (body: Record<string, unknown>) => Promise<unknown>;
  onSync: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState<"catalog" | "custom" | null>(null);
  const groups = groupLines(invoice.lines);
  const charged = invoice.lines.filter((line) => !line.excluded).length;
  const removed = invoice.lines.length - charged;
  let index = 0;
  return (
    <section className="min-w-0 rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
        <div>
          <h3 className="text-base font-bold text-ink">Invoice items</h3>
          <p className="text-xs text-muted">{charged} charged{removed ? ` · ${removed} removed` : ""} · prices in {invoice.currency}</p>
        </div>
        {editable ? (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={`${secondary} h-8 px-2.5 py-0 text-xs`} disabled={busy} onClick={() => void onSync().catch(() => undefined)} title="Add items given after the invoice was generated">↻ Add new items from visit</button>
            <button type="button" className={`${secondary} h-8 px-2.5 py-0 text-xs`} disabled={busy} onClick={() => setAdding("catalog")}>+ Service</button>
            <button type="button" className={`${secondary} h-8 px-2.5 py-0 text-xs`} disabled={busy} onClick={() => setAdding("custom")}>+ Custom line</button>
          </div>
        ) : null}
      </div>
      {adding ? <AddLine token={token} invoice={invoice} mode={adding} busy={busy} onClose={() => setAdding(null)} onAdd={async (body) => { await onAdd(body); setAdding(null); }} /> : null}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-sm">
          <thead className="bg-surface-2 text-left text-xs font-semibold text-muted-strong">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Service Code</th>
              <th className="px-3 py-2">Service / Description</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Unit Price</th>
              <th className="px-3 py-2 text-right">Amount</th>
              {editable ? <th className="px-3 py-2"><span className="sr-only">Actions</span></th> : null}
            </tr>
          </thead>
          {groups.map(([group, lines]) => (
            <tbody key={group}>
              <tr className="bg-panel/40">
                <td colSpan={editable ? 7 : 6} className="px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-blue">{group}</td>
              </tr>
              {lines.map((line) => {
                if (!line.excluded) index += 1;
                return editing === line.id ? (
                  <EditLineRow
                    key={line.id}
                    line={line}
                    currency={invoice.currency}
                    busy={busy}
                    onCancel={() => setEditing(null)}
                    onSave={async (patch) => { await onPatch(line.id, patch); setEditing(null); }}
                  />
                ) : (
                  <LineRow key={line.id} line={line} index={line.excluded ? null : index} currency={invoice.currency} editable={editable} busy={busy} onEdit={() => setEditing(line.id)} onToggle={() => void onPatch(line.id, { excluded: !line.excluded }).catch(() => undefined)} />
                );
              })}
            </tbody>
          ))}
          <tfoot>
            <tr className="bg-success-soft">
              <td colSpan={5} className="px-3 py-2.5 text-sm font-bold text-success">Total Charges (This Visit)</td>
              <td className="px-3 py-2.5 text-right text-base font-bold tabular-nums text-success">{money(invoice.currency, invoice.total)}</td>
              {editable ? <td /> : null}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function LineRow({ line, index, currency, editable, busy, onEdit, onToggle }: { line: InvoiceLine; index: number | null; currency: string; editable: boolean; busy: boolean; onEdit: () => void; onToggle: () => void }) {
  const customized = line.original_unit_price != null && (
    line.original_unit_price !== line.unit_price || line.original_quantity !== line.quantity || line.original_description !== line.description
  );
  const added = line.source === "custom" || line.source === "catalog";
  return (
    <tr className={`border-t border-line-soft ${line.excluded ? "bg-surface-2/60 text-muted" : ""}`}>
      <td className="px-3 py-2 text-xs tabular-nums text-muted">{index ?? "—"}</td>
      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{line.code || "—"}</td>
      <td className="px-3 py-2">
        <span className={line.excluded ? "line-through" : "font-medium text-ink"}>{line.description}</span>
        <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
          {line.excluded ? <Tag tone="bg-surface-3 text-muted-strong" title={line.exclusion_note || "Removed from the invoice"}>Removed</Tag> : null}
          {customized ? <Tag tone="bg-gold-soft text-ink" title={`Originally ${line.original_description} · ${line.original_quantity} × ${line.original_unit_price?.toFixed(2)}`}>Edited</Tag> : null}
          {added ? <Tag tone="bg-panel text-blue">{line.source === "custom" ? "Custom" : "Added"}</Tag> : null}
        </span>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{line.quantity}</td>
      <td className="px-3 py-2 text-right tabular-nums">{money(currency, line.unit_price)}</td>
      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${line.excluded ? "line-through" : "text-ink"}`}>{money(currency, line.amount)}</td>
      {editable ? (
        <td className="whitespace-nowrap px-3 py-2 text-right">
          {!line.excluded ? (
            <button type="button" className="mr-1 inline-grid h-7 w-7 place-items-center rounded-md border border-line text-muted-strong hover:border-blue hover:text-blue" aria-label={`Edit ${line.description}`} title="Edit" disabled={busy} onClick={onEdit}>✎</button>
          ) : null}
          <button
            type="button"
            className={`inline-flex h-7 items-center rounded-md border px-2 text-xs font-semibold ${line.excluded ? "border-blue/40 text-blue hover:bg-panel" : "border-danger/30 text-danger hover:bg-danger-soft"}`}
            disabled={busy}
            onClick={onToggle}
          >
            {line.excluded ? "Restore" : "Remove"}
          </button>
        </td>
      ) : null}
    </tr>
  );
}

function EditLineRow({ line, currency, busy, onCancel, onSave }: { line: InvoiceLine; currency: string; busy: boolean; onCancel: () => void; onSave: (patch: { description: string; quantity: number; unit_price: number }) => Promise<void> }) {
  const [description, setDescription] = useState(line.description);
  const [quantity, setQuantity] = useState(String(line.quantity));
  const [price, setPrice] = useState(String(line.unit_price));
  const qty = Number(quantity);
  const unit = Number(price);
  const valid = description.trim().length > 0 && qty > 0 && unit >= 0 && quantity.trim() !== "" && price.trim() !== "";
  return (
    <tr className="border-t border-blue/30 bg-panel/40">
      <td className="px-3 py-2" />
      <td className="px-3 py-2 font-mono text-xs">{line.code || "—"}</td>
      <td className="px-3 py-2"><input className={`${field} py-1.5`} value={description} maxLength={300} onChange={(event) => setDescription(event.target.value)} aria-label="Description" /></td>
      <td className="px-3 py-2"><input className={`${field} w-20 py-1.5 text-right`} type="number" min="0.01" step="0.5" value={quantity} onChange={(event) => setQuantity(event.target.value)} aria-label="Quantity" /></td>
      <td className="px-3 py-2"><input className={`${field} w-28 py-1.5 text-right`} type="number" min="0" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} aria-label="Unit price" /></td>
      <td className="px-3 py-2 text-right font-semibold tabular-nums">{valid ? money(currency, Math.round(qty * unit * 100) / 100) : "—"}</td>
      <td className="whitespace-nowrap px-3 py-2 text-right">
        <button type="button" className={`${primary} h-7 px-2.5 py-0 text-xs`} disabled={!valid || busy} onClick={() => void onSave({ description: description.trim(), quantity: qty, unit_price: unit }).catch(() => undefined)}>Save</button>
        <button type="button" className={`${secondary} ml-1 h-7 px-2.5 py-0 text-xs`} disabled={busy} onClick={onCancel}>Cancel</button>
      </td>
    </tr>
  );
}

function AddLine({ token, invoice, mode, busy, onClose, onAdd }: { token: string; invoice: Invoice; mode: "catalog" | "custom"; busy: boolean; onClose: () => void; onAdd: (body: Record<string, unknown>) => Promise<void> }) {
  const [services, setServices] = useState<MedicalService[]>([]);
  const [serviceId, setServiceId] = useState("");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== "catalog") return;
    api<{ items: MedicalService[] }>("/api/services", {}, token).then((data) => setServices(data.items)).catch((caught) => setError(messageOf(caught)));
  }, [mode, token]);

  const priceOf = (service: MedicalService) => (invoice.currency === "EGP" ? service.unit_price_egp : service.unit_price_eur);
  const qty = Number(quantity);

  async function submit() {
    setError(null);
    if (!(qty > 0)) return setError("Quantity must be more than 0.");
    if (mode === "catalog") {
      if (!serviceId) return setError("Choose a service.");
      await onAdd({ source: "catalog", service_id: serviceId, quantity: qty }).catch((caught) => setError(messageOf(caught)));
    } else {
      if (!description.trim()) return setError("Enter a label.");
      if (amount.trim() === "" || Number(amount) < 0) return setError("Enter the amount.");
      await onAdd({ source: "custom", description: description.trim(), unit_price: Number(amount), quantity: qty }).catch((caught) => setError(messageOf(caught)));
    }
  }

  return (
    <div className="border-b border-line-soft bg-panel/30 px-4 py-3">
      <p className="mb-2 text-sm font-semibold text-ink">{mode === "catalog" ? "Add a service from the catalog" : "Add a custom line"}</p>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_auto] sm:items-end">
        {mode === "catalog" ? (
          <label className="block">
            <span className={label}>Service</span>
            <SearchSelect
              value={serviceId}
              onChange={setServiceId}
              options={services.map((service) => ({
                value: service.id,
                label: service.name,
                hint: [service.code, service.service_type, priceOf(service) != null ? money(invoice.currency, priceOf(service) ?? 0) : "No price set"].filter(Boolean).join(" · "),
                group: service.service_type,
              }))}
              placeholder={services.length ? "Search for a service" : "Loading services…"}
              fixedMenu
            />
          </label>
        ) : (
          <label className="block">
            <span className={label}>Label</span>
            <input className={`${field} mt-1`} value={description} maxLength={300} placeholder="e.g. Ambulance transfer, Medical certificate" onChange={(event) => setDescription(event.target.value)} />
          </label>
        )}
        <label className="block">
          <span className={label}>Qty</span>
          <input className={`${field} mt-1`} type="number" min="0.01" step="0.5" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
        </label>
        {mode === "custom" ? (
          <label className="block">
            <span className={label}>Amount ({invoice.currency})</span>
            <input className={`${field} mt-1`} type="number" min="0" step="0.01" value={amount} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} />
          </label>
        ) : <div className="hidden sm:block" />}
        <div className="flex gap-1.5">
          <button type="button" className={`${primary} h-[2.6rem]`} disabled={busy} onClick={() => void submit()}>Add</button>
          <button type="button" className={`${secondary} h-[2.6rem]`} disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </div>
      {error ? <p className="mt-2 text-sm text-danger">{error}</p> : null}
    </div>
  );
}

function InvoiceSummary({
  invoice,
  can,
  busy,
  record,
  onIssue,
  onReopen,
  onSettle,
  onVoid,
}: {
  invoice: Invoice;
  can: VisitBilling["permissions"];
  busy: boolean;
  record: VisitRecord;
  onIssue: () => void;
  onReopen: () => void;
  onSettle: () => void;
  onVoid: () => void;
}) {
  const look = statusLook[invoice.payment_status];
  const rows: [string, ReactNode][] = [
    ["Invoice No.", <span className="font-mono">{invoice.invoice_number}</span>],
    ["Invoice Date", formatDate(invoice.issued_at ?? invoice.created_at)],
    ["Currency", currencyLabel(invoice.currency)],
    ["Invoice Total", <b>{money(invoice.currency, invoice.total)}</b>],
    ["Total Paid", <span className="text-success">{money(invoice.currency, invoice.paid)}</span>],
    [invoice.status === "settled" ? "Written Off" : "Outstanding", <span className={invoice.status === "settled" ? "text-violet-700" : invoice.outstanding > 0 ? "text-danger" : "text-success"}>{money(invoice.currency, invoice.status === "settled" ? invoice.written_off : invoice.outstanding)}</span>],
    ["Payment Status", <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${look.tone}`}>{look.text}</span>],
  ];
  return (
    <aside className="space-y-3">
      <section className="rounded-2xl border border-line bg-surface p-4 shadow-card">
        <h3 className="flex items-center gap-2 text-base font-bold text-ink"><span className="text-blue"><DocGlyph /></span>Linked Invoice</h3>
        <dl className="mt-3 divide-y divide-line-soft text-sm">
          {rows.map(([key, value]) => (
            <div key={key} className="flex items-center justify-between gap-3 py-1.5">
              <dt className="text-muted-strong">{key}</dt>
              <dd className="text-right font-semibold text-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-[11px] leading-4 text-muted">
          Created by {invoice.created_by_name ?? "—"}{invoice.issued_by_name ? ` · issued by ${invoice.issued_by_name}` : ""}
          {invoice.settled_by_name ? ` · settled by ${invoice.settled_by_name}: “${invoice.settlement_reason}”` : ""}
          {invoice.voided_by_name ? ` · voided by ${invoice.voided_by_name}: “${invoice.void_reason}”` : ""}
        </p>
        <div className="mt-3 grid gap-2">
          {invoice.status === "draft" && can.edit_invoice ? (
            <button type="button" className={primary} disabled={busy} onClick={onIssue}>Issue invoice</button>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={`${secondary} h-9 px-2 text-xs`} onClick={() => printInvoice(invoice, record, false)}><EyeGlyph />Preview</button>
            <button type="button" className={`${secondary} h-9 px-2 text-xs`} onClick={() => printInvoice(invoice, record, true)} title="Choose “Save as PDF” to download"><PrintGlyph />Print / PDF</button>
          </div>
          {invoice.status === "issued" && can.finance && invoice.outstanding > 0 ? (
            <button type="button" className={`${secondary} h-9 text-xs`} disabled={busy} onClick={onSettle}>Settle without full payment</button>
          ) : null}
          {invoice.status === "settled" && can.finance ? (
            <button type="button" className={`${secondary} h-9 text-xs`} disabled={busy} onClick={onReopen}>Reopen invoice</button>
          ) : null}
          {invoice.status !== "void" && can.void_invoice && invoice.paid === 0 ? (
            <button type="button" className="h-9 rounded-lg border border-danger/30 text-xs font-semibold text-danger hover:bg-danger-soft" disabled={busy} onClick={onVoid}>Void invoice</button>
          ) : null}
        </div>
      </section>
      {invoice.status === "draft" ? (
        <p className="rounded-xl border border-warning-line bg-warning-soft px-3 py-2 text-xs text-warning">Draft: review the items, then issue the invoice to start taking payments.</p>
      ) : null}
    </aside>
  );
}

/* ───────────────────────── payments ───────────────────────── */

function PaymentsTab({
  invoice,
  billing,
  record,
  busy,
  onRecord,
  onVoid,
}: {
  invoice: Invoice;
  billing: VisitBilling;
  record: VisitRecord;
  busy: boolean;
  onRecord: (body: Record<string, unknown>) => Promise<unknown>;
  onVoid: (payment: InvoicePayment) => void;
}) {
  const can = billing.permissions;
  const canPay = can.record_payment && invoice.status === "issued" && invoice.outstanding > 0;
  const recorded = invoice.payments.filter((payment) => payment.status === "recorded").length;
  const voided = invoice.payments.length - recorded;
  const blocked = invoice.status === "draft" ? "Issue the invoice first, then payments can be taken here."
    : invoice.status === "void" ? "This invoice is void. No payments can be taken."
      : invoice.status === "issued" && invoice.outstanding > 0 && !can.record_payment ? "You don't have permission to record payments." : null;

  return (
    <div className={`grid gap-4 ${canPay ? "xl:grid-cols-[minmax(0,1fr)_21rem] xl:items-start" : ""}`}>
      <div className="min-w-0 space-y-4">
        <BalanceCard invoice={invoice} />
        {blocked ? <p className="rounded-xl border border-line bg-surface-2 px-4 py-3 text-sm text-muted-strong">{blocked}</p> : null}

        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
            <h3 className="flex items-center gap-2 text-base font-bold text-ink"><span className="text-success"><CoinsGlyph /></span>Payment History</h3>
            <span className="text-xs font-medium text-muted">
              {recorded} payment{recorded === 1 ? "" : "s"}{voided > 0 ? ` · ${voided} voided` : ""}
            </span>
          </header>
          {invoice.payments.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <span className="mx-auto grid h-11 w-11 place-items-center rounded-full bg-surface-2 text-muted"><CardGlyph /></span>
              <p className="mt-2 text-sm font-semibold text-ink">No payments yet</p>
              <p className="mt-0.5 text-xs text-muted">{canPay ? "Record the first payment with the form." : "Payments appear here once they're recorded."}</p>
            </div>
          ) : (
            <ul className="divide-y divide-line-soft">
              {invoice.payments.map((payment) => (
                <PaymentRow
                  key={payment.id}
                  payment={payment}
                  invoiceCurrency={invoice.currency}
                  canVoid={payment.status === "recorded" && can.finance && invoice.status !== "void"}
                  busy={busy}
                  onReceipt={() => printReceipt(invoice, payment, record)}
                  onVoid={() => onVoid(payment)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
      {canPay ? (
        <aside className="xl:sticky xl:top-0">
          <AddPayment invoice={invoice} billing={billing} busy={busy} onRecord={onRecord} />
        </aside>
      ) : null}
    </div>
  );
}

/** Invoice total vs. what has been paid, with a progress bar and the state in words. */
function BalanceCard({ invoice }: { invoice: Invoice }) {
  const settled = invoice.status === "settled";
  const fullyPaid = !settled && invoice.outstanding <= 0 && invoice.total > 0;
  const share = invoice.total > 0 ? Math.min(100, Math.round((invoice.paid / invoice.total) * 100)) : 0;
  const look = settled
    ? { bar: "bg-violet-500", chip: "bg-violet-50 text-violet-700", text: "Settled", value: "text-violet-700" }
    : fullyPaid
      ? { bar: "bg-success", chip: "bg-success-soft text-success", text: "Fully paid", value: "text-success" }
      : invoice.paid > 0
        ? { bar: "bg-warning", chip: "bg-warning-soft text-warning", text: "Partially paid", value: "text-warning" }
        : { bar: "bg-danger", chip: "bg-danger-soft text-danger", text: invoice.status === "draft" ? "Not issued" : "Unpaid", value: "text-danger" };
  return (
    <section className="rounded-2xl border border-line bg-surface px-4 py-3 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <span className="text-muted-strong">
          Paid <b className="tabular-nums text-ink">{money(invoice.currency, invoice.paid)}</b> of <b className="tabular-nums text-ink">{money(invoice.currency, invoice.total)}</b>
          {settled && invoice.written_off > 0 ? <> · <b className="tabular-nums text-violet-700">{money(invoice.currency, invoice.written_off)}</b> written off</> : null}
          {!settled && !fullyPaid && invoice.outstanding > 0 ? <> · <b className={`tabular-nums ${look.value}`}>{money(invoice.currency, invoice.outstanding)}</b> to pay</> : null}
        </span>
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-bold ${look.chip}`}>
          {fullyPaid ? <CheckGlyph /> : null}{look.text} · {share}%
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-label="Share of the invoice paid">
        <div className={`h-full rounded-full ${look.bar} transition-[width]`} style={{ width: `${share}%` }} />
      </div>
    </section>
  );
}

function PaymentRow({
  payment,
  invoiceCurrency,
  canVoid,
  busy,
  onReceipt,
  onVoid,
}: {
  payment: InvoicePayment;
  invoiceCurrency: string;
  canVoid: boolean;
  busy: boolean;
  onReceipt: () => void;
  onVoid: () => void;
}) {
  const isVoid = payment.status === "voided";
  const converted = payment.currency !== invoiceCurrency;
  return (
    <li className={`flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center ${isVoid ? "bg-surface-2/60" : ""}`}>
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-xl ${isVoid ? "bg-surface-3 text-muted" : "bg-success-soft text-success"}`} aria-hidden="true">
        <MethodGlyph method={payment.method} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className={`text-base font-bold tabular-nums ${isVoid ? "text-muted line-through" : "text-ink"}`}>{money(payment.currency, payment.amount)}</span>
          {converted ? (
            <span className="text-xs text-muted" title={payment.rate_overridden ? `Custom rate: ${payment.rate_override_reason}` : "Clinic rate"}>
              = {money(invoiceCurrency, payment.invoice_amount)} · 1 EUR = {formatRate(payment.rate_paid)} {payment.currency}
              {payment.rate_overridden ? <span className="ml-1 rounded bg-warning-soft px-1 font-semibold text-warning">custom rate</span> : null}
            </span>
          ) : null}
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold text-muted-strong">{methodLabels[payment.method]}</span>
          {isVoid ? <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger">Voided</span> : null}
        </div>
        <p className="mt-0.5 text-xs text-muted">
          <span className="font-mono font-semibold text-muted-strong">{payment.payment_number}</span>
          {" · "}{formatWhen(payment.received_at)} · by {payment.received_by_name}
          {payment.reference ? <> · Ref <span className="font-mono">{payment.reference}</span></> : null}
        </p>
        {payment.note ? <p className="mt-0.5 text-xs text-muted-strong">“{payment.note}”</p> : null}
        {isVoid ? <p className="mt-0.5 text-xs text-danger">Voided{payment.voided_by_name ? ` by ${payment.voided_by_name}` : ""}{payment.voided_at ? `, ${formatWhen(payment.voided_at)}` : ""}{payment.void_reason ? ` — ${payment.void_reason}` : ""}</p> : null}
      </div>
      <div className="flex shrink-0 gap-2 sm:justify-end">
        {!isVoid ? (
          <button type="button" className={`${secondary} h-9 gap-1.5 px-3 py-0 text-xs`} onClick={onReceipt} title="Print receipt"><PrintGlyph />Receipt</button>
        ) : null}
        {canVoid ? (
          <button type="button" className="inline-flex h-9 items-center rounded-lg border border-danger/30 px-3 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-50" disabled={busy} onClick={onVoid}>Void</button>
        ) : null}
      </div>
    </li>
  );
}

function AddPayment({ invoice, billing, busy, onRecord }: { invoice: Invoice; billing: VisitBilling; busy: boolean; onRecord: (body: Record<string, unknown>) => Promise<unknown> }) {
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState<PaymentCurrency>(invoice.currency);
  const [rate, setRate] = useState("");
  const [rateReason, setRateReason] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const clinicRate = rateOf(billing, currency);
  const invoiceRate = rateOf(billing, invoice.currency);
  const usedRate = rate.trim() ? Number(rate) : clinicRate;
  const overriding = currency !== "EUR" && rate.trim() !== "" && Math.abs(Number(rate) - clinicRate) > 1e-9;
  const value = Number(amount);
  const equivalent = value > 0 && usedRate > 0 ? Math.round((value / usedRate) * invoiceRate * 100) / 100 : null;
  const maxInCurrency = Math.floor((invoice.outstanding / invoiceRate) * usedRate * 100) / 100;
  const converted = currency !== invoice.currency;
  const rateRow = billing.rates.find((row) => row.currency === currency);
  const after = equivalent != null ? Math.max(0, Math.round((invoice.outstanding - equivalent) * 100) / 100) : null;

  useEffect(() => {
    setRate("");
    setRateReason("");
  }, [currency]);

  async function submit() {
    const next: Record<string, string> = {};
    if (!(value > 0)) next.amount = "Enter the amount received.";
    else if (equivalent != null && equivalent > invoice.outstanding + 0.01) next.amount = `That's more than the ${money(invoice.currency, invoice.outstanding)} still owed.`;
    if (overriding && rateReason.trim().length < 3) next.rate = "Give a reason for the different rate.";
    if (method === "bank_transfer" && !reference.trim()) next.reference = "Enter the transfer reference.";
    setErrors(next);
    if (Object.keys(next).length) return;
    try {
      await onRecord({
        amount: value,
        currency,
        method,
        reference,
        note,
        ...(overriding ? { rate: Number(rate), rate_override_reason: rateReason } : {}),
      });
      setAmount("");
      setReference("");
      setNote("");
      setRate("");
      setRateReason("");
    } catch (caught) {
      const message = messageOf(caught);
      const match = /^(\w+): (.+)$/.exec(message);
      setErrors(match ? { [match[1]!]: match[2]! } : { form: message });
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-surface shadow-card">
      <header className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
        <h3 className="flex items-center gap-2 text-base font-bold text-ink"><span className="text-blue"><CardGlyph /></span>Take a Payment</h3>
        <span className="text-xs font-semibold text-muted">Owed <span className="tabular-nums text-ink">{money(invoice.currency, invoice.outstanding)}</span></span>
      </header>
      <div className="grid gap-4 p-4">
        <div>
          <span className={label}>Currency</span>
          <div className="mt-1 grid grid-cols-4 gap-1 rounded-xl bg-surface-2 p-1" role="radiogroup" aria-label="Currency">
            {(["EUR", "USD", "EGP", "GBP"] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={currency === item}
                className={`rounded-lg py-1.5 text-sm font-semibold transition ${currency === item ? "bg-surface text-blue shadow-sm" : "text-muted-strong hover:text-ink"}`}
                onClick={() => { setCurrency(item); setErrors({}); }}
              >
                {item}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className="flex items-baseline justify-between gap-2">
            <span className={label}>Amount received <span className="text-danger">*</span></span>
            <button type="button" className="text-xs font-semibold text-blue hover:underline" onClick={() => { setAmount(maxInCurrency.toFixed(2)); setErrors({}); }}>
              Full balance
            </button>
          </span>
          <span className={`mt-1 flex items-center overflow-hidden rounded-lg border bg-surface focus-within:ring-2 ${errors.amount ? "border-danger focus-within:ring-danger/15" : "border-line-strong focus-within:border-blue focus-within:ring-blue/15"}`}>
            <span className="border-r border-line-soft bg-surface-2 px-3 py-2.5 text-sm font-semibold text-muted-strong">{currency}</span>
            <input className="w-full bg-transparent px-3 py-2.5 text-lg font-bold tabular-nums text-ink outline-none" type="number" inputMode="decimal" min="0" step="0.01" value={amount} placeholder="0.00" onChange={(event) => { setAmount(event.target.value); setErrors({}); }} />
          </span>
          {errors.amount ? <span className="mt-1 block text-xs font-medium text-danger">{errors.amount}</span> : <span className="mt-1 block text-xs text-muted">Full balance in {currency}: {money(currency, maxInCurrency)}</span>}
        </label>

        {converted ? (
          <div className="rounded-xl border border-line-soft bg-surface-2/60 p-3">
            <label className="block">
              <span className="flex items-baseline justify-between gap-2">
                <span className={label}>Exchange rate (1 EUR = {currency})</span>
                {!billing.permissions.finance ? <span className="text-[11px] text-muted">Clinic rate</span> : null}
              </span>
              <input
                className={`${field} mt-1 ${errors.rate ? fieldInvalid : ""}`}
                type="number"
                min="0"
                step="0.0001"
                value={rate || String(clinicRate)}
                disabled={!billing.permissions.finance}
                title={billing.permissions.finance ? "Change only when a different approved rate applies" : "Only finance can change the rate"}
                onChange={(event) => setRate(event.target.value)}
              />
            </label>
            {rateRow ? <p className="mt-1 text-[11px] text-muted">Clinic rate set {formatWhen(rateRow.created_at)}{rateRow.set_by_name ? ` by ${rateRow.set_by_name}` : ""}</p> : null}
            {overriding ? (
              <label className="mt-3 block">
                <span className={label}>Reason for the different rate <span className="text-danger">*</span></span>
                <input className={`${field} mt-1 ${errors.rate ? fieldInvalid : ""}`} value={rateReason} maxLength={300} onChange={(event) => { setRateReason(event.target.value); setErrors({}); }} />
                {errors.rate ? <span className="mt-1 block text-xs font-medium text-danger">{errors.rate}</span> : null}
              </label>
            ) : null}
          </div>
        ) : null}

        <div>
          <span className={label}>Payment method <span className="text-danger">*</span></span>
          <div className="mt-1 grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Payment method">
            {(Object.keys(methodLabels) as PaymentMethod[]).map((item) => (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={method === item}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs font-semibold transition ${method === item ? "border-blue bg-panel text-blue" : "border-line text-muted-strong hover:border-line-strong hover:text-ink"}`}
                onClick={() => { setMethod(item); setErrors({}); }}
              >
                <MethodGlyph method={item} />{methodLabels[item]}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className={label}>Reference {method === "bank_transfer" ? <span className="text-danger">*</span> : <span className="font-normal text-muted">Optional</span>}</span>
          <input className={`${field} mt-1 ${errors.reference ? fieldInvalid : ""}`} value={reference} maxLength={120} placeholder={method === "bank_transfer" ? "Transfer reference" : "Transaction ID / authorisation no."} onChange={(event) => { setReference(event.target.value); setErrors({}); }} />
          {errors.reference ? <span className="mt-1 block text-xs font-medium text-danger">{errors.reference}</span> : null}
        </label>
        <label className="block">
          <span className={label}>Note <span className="font-normal text-muted">Optional</span></span>
          <input className={`${field} mt-1`} value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
        </label>

        <dl className="space-y-1 rounded-xl bg-surface-2 px-3 py-2.5 text-sm">
          {converted ? (
            <div className="flex justify-between gap-2"><dt className="text-muted-strong">Counts as</dt><dd className="font-semibold tabular-nums text-ink">{equivalent != null ? money(invoice.currency, equivalent) : "—"}</dd></div>
          ) : null}
          <div className="flex justify-between gap-2"><dt className="text-muted-strong">Balance after</dt><dd className={`font-bold tabular-nums ${after === 0 ? "text-success" : "text-ink"}`}>{after != null ? (after === 0 ? "Fully paid" : money(invoice.currency, after)) : money(invoice.currency, invoice.outstanding)}</dd></div>
        </dl>

        {errors.form ? <p className="text-sm text-danger">{errors.form}</p> : null}
        <button type="button" className={`${primary} h-11`} disabled={busy} onClick={() => void submit()}>
          <CardGlyph />{busy ? "Recording…" : value > 0 ? `Record ${money(currency, value)}` : "Record Payment"}
        </button>
      </div>
    </section>
  );
}

function MethodGlyph({ method }: { method: PaymentMethod }) {
  if (method === "cash") return <Glyph><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 9.5v5M18 9.5v5" /></Glyph>;
  if (method === "bank_transfer") return <Glyph><path d="M3 9.5 12 4l9 5.5" /><path d="M5 10v7M9.5 10v7M14.5 10v7M19 10v7" /><path d="M3.5 20h17" /></Glyph>;
  if (method === "online") return <Glyph><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17" /></Glyph>;
  if (method === "other") return <Glyph><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></Glyph>;
  return <CardGlyph />;
}

/* ───────────────────────── attachments ───────────────────────── */

function AttachmentsTab({ invoice, editable, busy, onUpload, onRemove }: { invoice: Invoice; editable: boolean; busy: boolean; onUpload: (file: File, note: string) => Promise<void>; onRemove: (id: string, name: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  return (
    <section className="rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line-soft px-4 py-3">
        <div>
          <h3 className="text-base font-bold text-ink">Invoice attachments</h3>
          <p className="text-xs text-muted">Insurance approvals, transfer slips, signed forms. PDF or image, up to 10 MB.</p>
        </div>
        {editable ? (
          <div className="flex flex-wrap items-end gap-2">
            <input className={`${field} w-56 py-2`} value={note} maxLength={300} placeholder="Note (optional)" onChange={(event) => setNote(event.target.value)} />
            <input
              ref={input}
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void onUpload(file, note).then(() => setNote("")).catch(() => undefined).finally(() => { if (input.current) input.current.value = ""; });
              }}
            />
            <button type="button" className={primary} disabled={busy} onClick={() => input.current?.click()}>+ Attach file</button>
          </div>
        ) : null}
      </div>
      {invoice.attachments.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted">No files attached.</p>
      ) : (
        <ul className="divide-y divide-line-soft">
          {invoice.attachments.map((file) => (
            <li key={file.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <a className="font-semibold text-blue hover:underline" href={file.file_url} target="_blank" rel="noreferrer">{file.original_name}</a>
                <p className="text-xs text-muted">{[file.note, `${Math.ceil(file.size_bytes / 1024)} KB`, file.uploaded_by_name, formatWhen(file.created_at)].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex gap-1.5">
                <a className={`${secondary} h-8 px-2.5 py-0 text-xs`} href={file.file_url} download={file.original_name}>Download</a>
                {editable ? <button type="button" className="h-8 rounded-lg border border-danger/30 px-2.5 text-xs font-semibold text-danger hover:bg-danger-soft" disabled={busy} onClick={() => onRemove(file.id, file.original_name)}>Remove</button> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ───────────────────────── printing ───────────────────────── */

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!);
}

const printStyles = `
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #1d2b26; font: 12.5px/1.45 "Segoe UI", Inter, system-ui, sans-serif; background: #eef1f0; }
  .page { width: 210mm; min-height: 297mm; margin: 12px auto; background: #fff; padding: 14mm; box-shadow: 0 2px 12px rgba(0,0,0,.08); }
  @media print { body { background: #fff; } .page { margin: 0; box-shadow: none; width: auto; min-height: auto; padding: 0; } }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
  .logo { height: 56px; }
  h1 { margin: 0; font-size: 28px; color: #163d2e; text-align: right; }
  .meta { text-align: right; margin-top: 4px; } .meta div { font-size: 12px; }
  .badge { display: inline-block; border-radius: 6px; padding: 1px 8px; font-weight: 700; font-size: 12px; background: #f1f4f2; }
  .cols { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin: 18px 0 10px; }
  .cols h3 { margin: 0 0 4px; font-size: 14px; color: #163d2e; border-left: 4px solid #d08a45; padding-left: 8px; }
  .cols table td { padding: 1px 12px 1px 0; } .cols table td:first-child { font-weight: 700; white-space: nowrap; }
  table.items { width: 100%; border-collapse: collapse; margin-top: 8px; }
  table.items th { background: #163d2e; color: #fff; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; padding: 7px 8px; text-align: left; }
  table.items td { border-bottom: 1px solid #dde3e0; padding: 6px 8px; vertical-align: top; }
  table.items .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  table.items tr.group td { background: #f1f4f2; font-weight: 700; color: #2c4a3d; font-size: 11px; text-transform: uppercase; }
  .totals { margin: 12px 0 0 auto; width: 300px; border-collapse: collapse; }
  .totals td { padding: 5px 8px; } .totals td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
  .totals tr.grand td { border-top: 2px solid #163d2e; font-weight: 800; font-size: 15px; }
  .totals tr.due td { color: #b42318; font-weight: 800; }
  .note { margin-top: 18px; font-size: 11px; color: #4b5d56; }
  .footer { display: flex; justify-content: space-between; gap: 14px; margin-top: 26px; padding-top: 10px; border-top: 2px solid #d08a45; font-size: 11.5px; }
`;

function footerHtml(record: VisitRecord) {
  const clinic = record.clinic;
  const parts = [
    [clinic?.phone, clinic?.alt_phone].filter(Boolean).join("<br>"),
    [clinic?.website, clinic?.email].filter(Boolean).join("<br>"),
    [clinic?.name, clinic?.address || [clinic?.city, clinic?.area].filter(Boolean).join(", ")].filter(Boolean).join("<br>"),
  ].filter(Boolean);
  return `<div class="footer">${parts.map((part) => `<div>${part}</div>`).join("")}</div>`;
}

function openPrintable(html: string, autoPrint: boolean) {
  const popup = window.open("", "_blank", "width=900,height=1000");
  if (!popup) return;
  popup.document.open();
  popup.document.write(autoPrint
    ? html.replace("</body>", `<script>window.addEventListener("load", function () { setTimeout(function () { window.focus(); window.print(); }, 250); });</script></body>`)
    : html);
  popup.document.close();
}

export function printInvoice(invoice: Invoice, record: VisitRecord, autoPrint: boolean) {
  const origin = window.location.origin;
  const charged = invoice.lines.filter((line) => !line.excluded);
  let index = 0;
  const rows = groupLines(charged).map(([group, lines]) => `
    <tr class="group"><td colspan="6">${escapeHtml(group)}</td></tr>
    ${lines.map((line) => `<tr><td>${++index}</td><td>${escapeHtml(line.code || "—")}</td><td>${escapeHtml(line.description)}</td><td class="num">${line.quantity}</td><td class="num">${money(invoice.currency, line.unit_price)}</td><td class="num">${money(invoice.currency, line.amount)}</td></tr>`).join("")}
  `).join("");
  const look = statusLook[invoice.payment_status];
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Invoice ${escapeHtml(invoice.invoice_number)}</title><style>${printStyles}</style></head><body><div class="page">
    <div class="top">
      <img class="logo" src="${origin}/yaren-logo-gold.png" alt="YAREN Healthcare">
      <div><h1>${invoice.status === "draft" ? "Draft Invoice" : "Invoice"}</h1>
        <div class="meta"><div><b>${escapeHtml(invoice.invoice_number)}</b></div><div>Date: ${formatDate(invoice.issued_at ?? invoice.created_at)}</div><div>Currency: ${currencyLabel(invoice.currency)}</div><div><span class="badge">${look.text}</span></div></div>
      </div>
    </div>
    <div class="cols">
      <div><h3>Bill To</h3><table>
        <tr><td>Patient:</td><td>${escapeHtml(invoice.patient_name)}</td></tr>
        <tr><td>MRN:</td><td>${escapeHtml(invoice.patient_mrn)}</td></tr>
        ${invoice.patient_nationality ? `<tr><td>Nationality:</td><td>${escapeHtml(invoice.patient_nationality)}</td></tr>` : ""}
      </table></div>
      <div><h3>Visit</h3><table>
        <tr><td>Visit No.:</td><td>${escapeHtml(invoice.visit_number)}</td></tr>
        <tr><td>Visit Date:</td><td>${formatDate(invoice.visit_date)}</td></tr>
        <tr><td>Clinic:</td><td>${escapeHtml(invoice.clinic_name)}</td></tr>
        ${record.doctor ? `<tr><td>Doctor:</td><td>${escapeHtml(record.doctor.name)}</td></tr>` : ""}
      </table></div>
    </div>
    <table class="items"><thead><tr><th>#</th><th>Code</th><th>Service / Description</th><th class="num">Qty</th><th class="num">Unit Price</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <table class="totals">
      <tr class="grand"><td>Invoice Total</td><td>${money(invoice.currency, invoice.total)}</td></tr>
      <tr><td>Total Paid</td><td>${money(invoice.currency, invoice.paid)}</td></tr>
      ${invoice.status === "settled" ? `<tr><td>Written off</td><td>${money(invoice.currency, invoice.written_off)}</td></tr>` : ""}
      <tr class="due"><td>Balance Due</td><td>${money(invoice.currency, invoice.outstanding)}</td></tr>
    </table>
    ${invoice.payments.filter((payment) => payment.status === "recorded").length ? `<p class="note"><b>Payments:</b> ${invoice.payments.filter((payment) => payment.status === "recorded").map((payment) => `${escapeHtml(payment.payment_number)} · ${formatWhen(payment.received_at)} · ${money(payment.currency, payment.amount)}${payment.currency !== invoice.currency ? ` (${money(invoice.currency, payment.invoice_amount)})` : ""} · ${methodLabels[payment.method]}`).join("; ")}</p>` : ""}
    ${footerHtml(record)}
  </div></body></html>`;
  openPrintable(html, autoPrint);
}

function printReceipt(invoice: Invoice, payment: InvoicePayment, record: VisitRecord) {
  const origin = window.location.origin;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Receipt ${escapeHtml(payment.payment_number)}</title><style>${printStyles}</style></head><body><div class="page">
    <div class="top">
      <img class="logo" src="${origin}/yaren-logo-gold.png" alt="YAREN Healthcare">
      <div><h1>Payment Receipt</h1><div class="meta"><div><b>${escapeHtml(payment.payment_number)}</b></div><div>${formatWhen(payment.received_at)}</div>${payment.status === "voided" ? `<div><span class="badge">VOIDED</span></div>` : ""}</div></div>
    </div>
    <div class="cols">
      <div><h3>Received From</h3><table>
        <tr><td>Patient:</td><td>${escapeHtml(invoice.patient_name)}</td></tr>
        <tr><td>MRN:</td><td>${escapeHtml(invoice.patient_mrn)}</td></tr>
      </table></div>
      <div><h3>For</h3><table>
        <tr><td>Invoice:</td><td>${escapeHtml(invoice.invoice_number)}</td></tr>
        <tr><td>Visit:</td><td>${escapeHtml(invoice.visit_number)}</td></tr>
      </table></div>
    </div>
    <table class="totals" style="margin:16px 0 0;width:100%">
      <tr class="grand"><td>Amount received</td><td>${money(payment.currency, payment.amount)}</td></tr>
      ${payment.currency !== "EUR" ? `<tr><td>Exchange rate</td><td>1 EUR = ${formatRate(payment.rate_paid)} ${payment.currency}</td></tr>` : ""}
      ${payment.currency !== invoice.currency ? `<tr><td>Credited to invoice</td><td>${money(invoice.currency, payment.invoice_amount)}</td></tr>` : ""}
      <tr><td>Payment method</td><td>${methodLabels[payment.method]}${payment.reference ? ` · ${escapeHtml(payment.reference)}` : ""}</td></tr>
      <tr><td>Received by</td><td>${escapeHtml(payment.received_by_name)}</td></tr>
      <tr class="due"><td>Invoice balance after payments</td><td>${money(invoice.currency, invoice.outstanding)}</td></tr>
    </table>
    ${footerHtml(record)}
  </div></body></html>`;
  openPrintable(html, true);
}

/* ───────────────────────── helpers & atoms ───────────────────────── */

function groupLines(lines: InvoiceLine[]) {
  const groups = new Map<string, InvoiceLine[]>();
  for (const line of lines) {
    const key = line.group_label || "Other";
    groups.set(key, [...(groups.get(key) ?? []), line]);
  }
  return [...groups.entries()];
}

function rateOf(billing: VisitBilling, currency: PaymentCurrency) {
  if (currency === "EUR") return 1;
  return billing.rates.find((row) => row.currency === currency)?.rate ?? 1;
}

const symbols: Record<string, string> = { EUR: "€", USD: "$", GBP: "£", EGP: "E£ " };

export function money(currency: string, value: number) {
  const formatted = (Math.round(value * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${symbols[currency] ?? `${currency} `}${formatted}`;
}

function currencyLabel(currency: string) {
  return { EUR: "EUR (€)", USD: "USD ($)", EGP: "EGP (E£)", GBP: "GBP (£)" }[currency] ?? currency;
}

function formatRate(rate: number) {
  return rate.toLocaleString("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function formatWhen(value: string) {
  return new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function BillingTitle() {
  return <h3 className="flex items-center gap-2 text-lg font-bold text-ink"><span className="text-blue"><DocGlyph /></span>Charges &amp; Billing</h3>;
}

function Kpi({ icon, label: title, value, tone }: { icon: ReactNode; label: string; value: string; tone: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-card">
      <span className="text-blue">{icon}</span>
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-strong">{title}</p>
        <p className={`truncate text-xl font-bold tabular-nums ${tone}`}>{value}</p>
      </div>
    </div>
  );
}

function TabButton({ active, onClick, icon, label: text }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
  return (
    <button type="button" role="tab" aria-selected={active} className={`-mb-px inline-flex items-center gap-2 rounded-t-xl border px-4 py-2 text-sm font-semibold ${active ? "border-line border-b-surface bg-surface text-blue" : "border-transparent text-muted-strong hover:text-ink"}`} onClick={onClick}>
      {icon}{text}
    </button>
  );
}

function Tag({ tone, title, children }: { tone: string; title?: string; children: ReactNode }) {
  return <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${tone}`} title={title}>{children}</span>;
}

function Glyph({ children }: { children: ReactNode }) {
  return <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}
const DocGlyph = () => <Glyph><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 13h6M9 17h6" /></Glyph>;
const CoinsGlyph = () => <Glyph><ellipse cx="9" cy="6.5" rx="5.5" ry="2.5" /><path d="M3.5 6.5v4c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-4" /><path d="M9.5 15.5c.5 1.2 2.8 2 5.5 2 3 0 5.5-1.1 5.5-2.5v-4c0-1.3-2.1-2.3-4.9-2.5" /></Glyph>;
const HandGlyph = () => <Glyph><path d="M3 14h3l4 2h4a1.5 1.5 0 0 0 0-3h-3" /><path d="M6 20l5.5-1.5 7-3.5a1.6 1.6 0 0 0-1.4-2.8L13 14" /><circle cx="16" cy="6.5" r="3.5" /><path d="M14.8 6.6l.9.9 1.7-1.8" /></Glyph>;
const AlertGlyph = () => <Glyph><path d="M12 3.5l9 16H3z" /><path d="M12 10v4M12 17h.01" /></Glyph>;
const ListGlyph = () => <Glyph><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" /><circle cx="4.5" cy="12" r="1" /><circle cx="4.5" cy="18" r="1" /></Glyph>;
const CardGlyph = () => <Glyph><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="M3 10h18M7 15h3" /></Glyph>;
const ClipGlyph = () => <Glyph><path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17.2a1.7 1.7 0 0 1-2.4-2.4L15 7" /></Glyph>;
const EyeGlyph = () => <Glyph><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" /></Glyph>;
const CheckGlyph = () => <Glyph><path d="M5 12.5l4.5 4.5L19 7.5" /></Glyph>;
const PrintGlyph = () => <Glyph><path d="M7 9V4h10v5" /><rect x="4" y="9" width="16" height="7" rx="1.5" /><path d="M7 14h10v6H7z" /></Glyph>;

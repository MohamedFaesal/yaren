import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError, invoiceCategories, procedureServiceCharges, type InvoiceCategory, type ProcedureDetails } from "@yaren/shared-kernel";
import { authenticate, parse } from "../http.js";
import { can, loadAccess, type Access } from "../permissions.js";
import { fileUrl, saveInvoiceAttachment } from "../uploads.js";
import { changed, noteActivity } from "./activity.js";
import { lastExchangeRateSync, syncExchangeRates, XE_RATE_REFERENCE } from "./exchange-rate-sync.js";
import { findVisitByNumber } from "./patients.js";
import { renderInvoicePdf } from "./invoice-pdf.js";

/*
 * Charges & Billing. The registrar generates an invoice for one or more of a patient's
 * visits from what the patient received, then edits it: exclude items, customize them, or add catalog
 * services and free lines. Payments can be partial and in any currency; each keeps
 * the exchange rate it used. Finance can settle an invoice without full payment,
 * reopen it, void payments, and change the clinic exchange rates.
 */

const currencies = ["EUR", "USD", "EGP", "GBP"] as const;
const methods = ["cash", "credit_card", "debit_card", "bank_transfer", "online", "other"] as const;
type Currency = (typeof currencies)[number];
type Db = pg.Pool | pg.PoolClient;

const money = (value: number) => Math.round(value * 100) / 100;
const num = (value: unknown) => (value == null ? 0 : Number(value));

const lineUpdateSchema = z.object({
  description: z.string().trim().min(1, "Enter a description").max(300).optional(),
  quantity: z.number().positive("Quantity must be more than 0").max(100000).optional(),
  unit_price: z.number().min(0, "Price cannot be negative").max(10000000).optional(),
  excluded: z.boolean().optional(),
  exclusion_note: z.string().trim().max(300).optional(),
});

const lineCreateSchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("catalog"),
    service_id: z.string().uuid("Choose a service"),
    quantity: z.number().positive().max(100000).default(1),
  }),
  z.object({
    source: z.literal("custom"),
    description: z.string().trim().min(1, "Enter a label").max(300),
    unit_price: z.number().min(0, "Amount cannot be negative").max(10000000),
    quantity: z.number().positive().max(100000).default(1),
    category: z.enum(["professional", "procedures", "investigations", "medications"]).default("procedures"),
  }),
]).and(z.object({ visit_id: z.string().uuid().optional() }));

const visitsSchema = z.object({ visit_ids: z.array(z.string().uuid()).max(50).optional().default([]) });

const paymentSchema = z.object({
  amount: z.number().positive("Enter the amount received").max(100000000),
  currency: z.enum(currencies),
  method: z.enum(methods),
  reference: z.string().trim().max(120).optional().transform((value) => value ?? ""),
  note: z.string().trim().max(500).optional().transform((value) => value ?? ""),
  // "1 EUR = rate <currency>". Only needed when overriding the clinic rate.
  rate: z.number().positive().max(1000000).optional(),
  rate_override_reason: z.string().trim().max(300).optional().transform((value) => value ?? ""),
});

const reasonSchema = z.object({ reason: z.string().trim().min(3, "Give a reason").max(500) });
const rateSchema = z.object({
  currency: z.enum(["USD", "EGP", "GBP"]),
  rate: z.number().positive("Enter a rate above 0").max(1000000),
  source: z.string().trim().max(200).optional().transform((value) => value ?? ""),
});

export function registerBilling(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/visits/by-number/:visitNumber/billing", { preHandler: authenticate }, async (request) => {
    const visit = await loadVisit(pool, request);
    const access = await loadAccess(pool, request.user);
    if (!allowed(access, request, "invoice", "view", visit.clinic_id)) {
      throw new ApplicationError(403, "forbidden", "You cannot view invoices for this clinic");
    }
    const invoice = await pool.query<{ id: string }>(
      `SELECT i.id FROM invoice_visits iv JOIN invoices i ON i.id = iv.invoice_id
       WHERE iv.visit_id = $1 AND (iv.active OR i.status = 'void') ORDER BY iv.active DESC, i.created_at DESC LIMIT 1`,
      [visit.id],
    );
    const voided = await pool.query<{ invoice_number: string; void_reason: string; voided_at: Date }>(
      `SELECT i.invoice_number, i.void_reason, i.voided_at FROM invoice_visits iv JOIN invoices i ON i.id = iv.invoice_id
       WHERE iv.visit_id = $1 AND i.status = 'void' ORDER BY i.voided_at DESC`,
      [visit.id],
    );
    const id = invoice.rows[0]?.id;
    const currency = await visitCurrency(pool, visit.patient_id);
    return {
      invoice: id ? await presentInvoice(pool, id) : null,
      voided_invoices: voided.rows,
      eligible_visits: await eligibleVisits(pool, access, request, visit.patient_id, currency),
      permissions: permissionsFor(access, request, visit.clinic_id),
      rates: await currentRates(pool),
      currency,
    };
  });

  app.post("/api/visits/by-number/:visitNumber/invoice", { preHandler: authenticate }, async (request, reply) => {
    const visit = await loadVisit(pool, request);
    const body = parse(visitsSchema, request.body ?? {});
    const currency = await visitCurrency(pool, visit.patient_id);
    const visits = await chosenVisits(pool, request, visit.patient_id, [visit.id, ...body.visit_ids]);
    const client = await pool.connect();
    let invoiceId = "";
    try {
      await client.query("BEGIN");
      const created = await client.query<{ id: string; invoice_number: string }>(
        `INSERT INTO invoices (invoice_number, visit_id, patient_id, clinic_id, currency, created_by)
         VALUES ('INV-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('invoice_number_seq')::text, 5, '0'), $1, $2, $3, $4, $5)
         RETURNING id, invoice_number`,
        [visit.id, visit.patient_id, visit.clinic_id, currency, request.user.sub],
      );
      invoiceId = created.rows[0]!.id;
      let position = 1;
      for (const item of visits) position = await addVisit(client, invoiceId, item, currency, position, request.user.sub);
      await client.query("COMMIT");
      noteActivity(request, {
        entity: "patient",
        entityId: visit.patient_id,
        summary: `Generated invoice ${created.rows[0]!.invoice_number} for ${visits.length > 1 ? `visits ${visits.map((item) => item.visit_number).join(", ")}` : `visit ${visit.visit_number}`}`,
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw liveInvoiceConflict(error);
    } finally {
      client.release();
    }
    return reply.status(201).send(await presentInvoice(pool, invoiceId));
  });

  /** Adds or removes visits on a draft invoice. */
  app.put("/api/invoices/:id/visits", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "update", invoice.clinic_id);
    if (invoice.status !== "draft") throw new ApplicationError(422, "not_draft", "Visits can only be changed while the invoice is a draft");
    const body = parse(visitsSchema, request.body ?? {});
    const current = await pool.query<{ visit_id: string; visit_number: string }>(
      "SELECT iv.visit_id, v.visit_number FROM invoice_visits iv JOIN patient_visits v ON v.id = iv.visit_id WHERE iv.invoice_id = $1 AND iv.active",
      [invoice.id],
    );
    const wanted = new Set([invoice.visit_id, ...body.visit_ids]);
    const have = new Set(current.rows.map((row) => row.visit_id));
    const adding = [...wanted].filter((id) => !have.has(id));
    const removing = current.rows.filter((row) => !wanted.has(row.visit_id));
    const added = adding.length ? await chosenVisits(pool, request, invoice.patient_id, adding) : [];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const row of removing) {
        await client.query("DELETE FROM invoice_lines WHERE invoice_id = $1 AND visit_id = $2", [invoice.id, row.visit_id]);
        await client.query("UPDATE invoice_visits SET active = false WHERE invoice_id = $1 AND visit_id = $2", [invoice.id, row.visit_id]);
      }
      let position = await nextPosition(client, invoice.id);
      for (const item of added) position = await addVisit(client, invoice.id, item, invoice.currency as "EUR" | "EGP", position, request.user.sub);
      await client.query("UPDATE invoices SET updated_at = now() WHERE id = $1", [invoice.id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw liveInvoiceConflict(error);
    } finally {
      client.release();
    }
    if (added.length || removing.length) {
      noteActivity(request, {
        entity: "patient",
        entityId: invoice.patient_id,
        summary: `Changed the visits on invoice ${invoice.invoice_number}`,
        changes: [
          added.length ? changed("Added visits", null, added.map((item) => item.visit_number).join(", ")) : null,
          removing.length ? changed("Removed visits", removing.map((row) => row.visit_number).join(", "), null) : null,
        ].filter((item) => item !== null),
      });
    }
    return presentInvoice(pool, invoice.id);
  });

  app.get("/api/invoices/:id/pdf", { preHandler: authenticate }, async (request, reply) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "view", invoice.clinic_id);
    const pdf = await renderInvoicePdf(await presentInvoice(pool, invoice.id) as unknown as Parameters<typeof renderInvoicePdf>[0]);
    const download = (request.query as { download?: string }).download === "1";
    return reply
      .header("Content-Type", "application/pdf")
      .header("Content-Disposition", `${download ? "attachment" : "inline"}; filename="${invoice.invoice_number}.pdf"`)
      .header("Cache-Control", "no-store")
      .send(pdf);
  });

  /** Adds items given after the invoice was generated (e.g. a later management plan). */
  app.post("/api/invoices/:id/sync", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "update", invoice.clinic_id);
    assertEditable(invoice);
    const present = await pool.query<{ visit_id: string | null; source_ref: string }>("SELECT visit_id, source_ref FROM invoice_lines WHERE invoice_id = $1 AND source_ref IS NOT NULL", [invoice.id]);
    const known = new Set(present.rows.map((row) => `${row.visit_id}|${row.source_ref}`));
    const visits = await invoiceVisitRows(pool, invoice.id);
    const missing: SuggestedLine[] = [];
    for (const visit of visits) {
      missing.push(...(await suggestedLines(pool, visit, invoice.currency as "EUR" | "EGP")).filter((line) => line.source_ref && !known.has(`${visit.id}|${line.source_ref}`)));
    }
    let position = await nextPosition(pool, invoice.id);
    for (const line of missing) {
      await insertLine(pool, invoice.id, position, line, request.user.sub);
      position += 1;
    }
    noteActivity(request, { entity: "patient", entityId: invoice.patient_id, summary: `Added ${missing.length} new item(s) from the visit to invoice ${invoice.invoice_number}` });
    return { ...(await presentInvoice(pool, invoice.id)), added: missing.length };
  });

  app.post("/api/invoices/:id/lines", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "update", invoice.clinic_id);
    assertEditable(invoice);
    const body = parse(lineCreateSchema, request.body);
    const visits = await invoiceVisitRows(pool, invoice.id);
    const visitId = body.visit_id ?? invoice.visit_id;
    if (!visits.some((visit) => visit.id === visitId)) throw new ApplicationError(422, "unknown_visit", "visit_id: Choose one of the visits on this invoice");
    let line: SuggestedLine;
    if (body.source === "catalog") {
      const service = await pool.query<{ id: string; name: string; code: string; price: string | null; service_type: string }>(
        `SELECT id, name, code, service_type, ${invoice.currency === "EGP" ? "unit_price_egp" : "unit_price_eur"} AS price
         FROM medical_services WHERE id = $1 AND deleted_at IS NULL`,
        [body.service_id],
      );
      const row = service.rows[0];
      if (!row) throw new ApplicationError(422, "unknown_service", "service_id: Choose a service from the list");
      const category = categoryForServiceType(row.service_type);
      line = { source: "catalog", source_ref: null, visit_id: visitId, category, service_id: row.id, medication_id: null, code: row.code, description: row.name, group_label: categoryLabel(category), quantity: body.quantity, unit_price: num(row.price), excluded: false, exclusion_note: "" };
    } else {
      line = { source: "custom", source_ref: null, visit_id: visitId, category: body.category, service_id: null, medication_id: null, code: "", description: body.description, group_label: categoryLabel(body.category), quantity: body.quantity, unit_price: body.unit_price, excluded: false, exclusion_note: "" };
    }
    await insertLine(pool, invoice.id, await nextPosition(pool, invoice.id), line, request.user.sub, { custom: true });
    noteActivity(request, {
      entity: "patient",
      entityId: invoice.patient_id,
      summary: `Added “${line.description}” to invoice ${invoice.invoice_number}`,
      changes: [changed("Amount", null, `${invoice.currency} ${money(line.quantity * line.unit_price).toFixed(2)}`)].filter((item) => item !== null),
    });
    return presentInvoice(pool, invoice.id);
  });

  app.patch("/api/invoices/:id/lines/:lineId", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "update", invoice.clinic_id);
    assertEditable(invoice);
    const { lineId } = request.params as { lineId: string };
    const body = parse(lineUpdateSchema, request.body);
    const current = await pool.query<{ description: string; quantity: string; unit_price: string; excluded: boolean }>(
      "SELECT description, quantity, unit_price, excluded FROM invoice_lines WHERE id = $1 AND invoice_id = $2",
      [isUuid(lineId) ? lineId : null, invoice.id],
    );
    const previous = current.rows[0];
    if (!previous) throw new ApplicationError(404, "not_found", "Invoice line was not found");
    const next = {
      description: body.description ?? previous.description,
      quantity: body.quantity ?? num(previous.quantity),
      unit_price: body.unit_price ?? num(previous.unit_price),
      excluded: body.excluded ?? previous.excluded,
    };
    const totals = await invoiceTotals(pool, invoice.id);
    const oldAmount = previous.excluded ? 0 : money(num(previous.quantity) * num(previous.unit_price));
    const newAmount = next.excluded ? 0 : money(next.quantity * next.unit_price);
    if (money(totals.total - oldAmount + newAmount) < totals.paid) {
      throw new ApplicationError(422, "below_paid", `The invoice total cannot go below what has been paid (${invoice.currency} ${totals.paid.toFixed(2)})`);
    }
    await pool.query(
      `UPDATE invoice_lines
       SET description = $3, quantity = $4, unit_price = $5, excluded = $6,
           exclusion_note = CASE WHEN $6 THEN COALESCE($7, exclusion_note) ELSE '' END,
           updated_by = $8, updated_at = now()
       WHERE id = $1 AND invoice_id = $2`,
      [lineId, invoice.id, next.description, next.quantity, next.unit_price, next.excluded, body.exclusion_note ?? null, request.user.sub],
    );
    await pool.query("UPDATE invoices SET updated_at = now() WHERE id = $1", [invoice.id]);
    noteActivity(request, {
      entity: "patient",
      entityId: invoice.patient_id,
      summary: `Edited “${previous.description}” on invoice ${invoice.invoice_number}`,
      changes: [
        changed("Description", previous.description, next.description),
        changed("Quantity", String(num(previous.quantity)), String(next.quantity)),
        changed("Unit price", num(previous.unit_price).toFixed(2), next.unit_price.toFixed(2)),
        changed("Charged", previous.excluded ? "Removed" : "Included", next.excluded ? "Removed" : "Included"),
      ].filter((item) => item !== null),
    });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/issue", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "update", invoice.clinic_id);
    if (invoice.status !== "draft") throw new ApplicationError(422, "not_draft", "Only a draft invoice can be issued");
    const totals = await invoiceTotals(pool, invoice.id);
    if (totals.lines === 0) throw new ApplicationError(422, "empty_invoice", "Add at least one charged item before issuing");
    await pool.query("UPDATE invoices SET status = 'issued', issued_at = now(), issued_by = $2, updated_at = now() WHERE id = $1", [invoice.id, request.user.sub]);
    noteActivity(request, { entity: "patient", entityId: invoice.patient_id, summary: `Issued invoice ${invoice.invoice_number} (${invoice.currency} ${totals.total.toFixed(2)})` });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/payments", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "payment", "create", invoice.clinic_id);
    if (invoice.status === "draft") throw new ApplicationError(422, "not_issued", "Issue the invoice before recording payments");
    if (invoice.status !== "issued") throw new ApplicationError(422, "closed", "This invoice is closed");
    const body = parse(paymentSchema, request.body);
    const rates = await currentRates(pool);
    const clinicRate = rateFor(rates, body.currency);
    const overriding = body.rate != null && body.currency !== "EUR" && Math.abs(body.rate - clinicRate) > 1e-9;
    if (overriding) {
      const access = await loadAccess(pool, request.user);
      if (!allowed(access, request, "finance", "update", invoice.clinic_id)) {
        throw new ApplicationError(403, "forbidden", "Changing the exchange rate needs finance approval");
      }
      if (body.rate_override_reason.trim().length < 3) throw new ApplicationError(422, "invalid_body", "rate_override_reason: Give a reason for the different rate");
    }
    const ratePaid = body.currency === "EUR" ? 1 : overriding ? body.rate! : clinicRate;
    const rateInvoice = rateFor(rates, invoice.currency as Currency);
    const eurAmount = money(body.amount / ratePaid);
    const invoiceAmount = money((body.amount / ratePaid) * rateInvoice);
    const totals = await invoiceTotals(pool, invoice.id);
    const outstanding = money(totals.total - totals.paid);
    if (outstanding <= 0) throw new ApplicationError(422, "already_paid", "This invoice is already fully paid");
    if (invoiceAmount > outstanding + 0.01) {
      throw new ApplicationError(422, "overpayment", `amount: This is ${invoice.currency} ${invoiceAmount.toFixed(2)}, more than the outstanding ${invoice.currency} ${outstanding.toFixed(2)}`);
    }
    const created = await pool.query<{ payment_number: string }>(
      `INSERT INTO invoice_payments (payment_number, invoice_id, amount, currency, rate_paid, rate_invoice, invoice_amount, eur_amount,
         rate_overridden, rate_override_reason, method, reference, note, received_by)
       VALUES ('PAY-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('payment_number_seq')::text, 5, '0'),
         $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING payment_number`,
      [invoice.id, body.amount, body.currency, ratePaid, rateInvoice, Math.min(invoiceAmount, outstanding), eurAmount,
        overriding, overriding ? body.rate_override_reason : "", body.method, body.reference, body.note, request.user.sub],
    );
    noteActivity(request, {
      entity: "patient",
      entityId: invoice.patient_id,
      summary: `Recorded payment ${created.rows[0]!.payment_number} of ${body.currency} ${body.amount.toFixed(2)} on invoice ${invoice.invoice_number}`,
      changes: [overriding ? changed("Exchange rate", String(clinicRate), `${ratePaid} (${body.rate_override_reason})`) : null].filter((item) => item !== null),
    });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/payments/:paymentId/void", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "finance", "update", invoice.clinic_id);
    if (invoice.status === "void") throw new ApplicationError(422, "closed", "This invoice is void");
    const { paymentId } = request.params as { paymentId: string };
    const body = parse(reasonSchema, request.body);
    const updated = await pool.query<{ payment_number: string }>(
      `UPDATE invoice_payments SET status = 'voided', voided_at = now(), voided_by = $3, void_reason = $4
       WHERE id = $1 AND invoice_id = $2 AND status = 'recorded' RETURNING payment_number`,
      [isUuid(paymentId) ? paymentId : null, invoice.id, request.user.sub, body.reason],
    );
    if (!updated.rows[0]) throw new ApplicationError(404, "not_found", "Payment was not found or is already void");
    if (invoice.status === "settled") {
      // A settled invoice reopens so the corrected balance can be collected or settled again.
      await pool.query("UPDATE invoices SET status = 'issued', settled_at = NULL, settled_by = NULL, settlement_reason = '', written_off = 0, updated_at = now() WHERE id = $1", [invoice.id]);
    }
    noteActivity(request, { entity: "patient", entityId: invoice.patient_id, summary: `Voided payment ${updated.rows[0].payment_number} on invoice ${invoice.invoice_number}`, changes: [changed("Reason", null, body.reason)].filter((item) => item !== null) });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/settle", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "finance", "update", invoice.clinic_id);
    if (invoice.status !== "issued") throw new ApplicationError(422, "not_issued", "Only an issued invoice can be settled");
    const body = parse(reasonSchema, request.body);
    const totals = await invoiceTotals(pool, invoice.id);
    const outstanding = money(totals.total - totals.paid);
    if (outstanding <= 0) throw new ApplicationError(422, "already_paid", "This invoice is already fully paid");
    await pool.query(
      `UPDATE invoices SET status = 'settled', settled_at = now(), settled_by = $2, settlement_reason = $3, written_off = $4, updated_at = now() WHERE id = $1`,
      [invoice.id, request.user.sub, body.reason, outstanding],
    );
    noteActivity(request, {
      entity: "patient",
      entityId: invoice.patient_id,
      summary: `Settled invoice ${invoice.invoice_number} without full payment`,
      changes: [changed("Written off", null, `${invoice.currency} ${outstanding.toFixed(2)}`), changed("Reason", null, body.reason)].filter((item) => item !== null),
    });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/reopen", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "finance", "update", invoice.clinic_id);
    if (invoice.status !== "settled") throw new ApplicationError(422, "not_settled", "Only a settled invoice can be reopened");
    await pool.query("UPDATE invoices SET status = 'issued', settled_at = NULL, settled_by = NULL, settlement_reason = '', written_off = 0, updated_at = now() WHERE id = $1", [invoice.id]);
    noteActivity(request, { entity: "patient", entityId: invoice.patient_id, summary: `Reopened invoice ${invoice.invoice_number}` });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/void", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "delete", invoice.clinic_id);
    if (invoice.status === "void") throw new ApplicationError(422, "closed", "This invoice is already void");
    const body = parse(reasonSchema, request.body);
    const totals = await invoiceTotals(pool, invoice.id);
    if (totals.paid > 0) throw new ApplicationError(422, "has_payments", "Void the recorded payments before voiding the invoice");
    await pool.query("UPDATE invoices SET status = 'void', voided_at = now(), voided_by = $2, void_reason = $3, updated_at = now() WHERE id = $1", [invoice.id, request.user.sub, body.reason]);
    await pool.query("UPDATE invoice_visits SET active = false WHERE invoice_id = $1", [invoice.id]);
    noteActivity(request, { entity: "patient", entityId: invoice.patient_id, summary: `Voided invoice ${invoice.invoice_number}`, changes: [changed("Reason", null, body.reason)].filter((item) => item !== null) });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/attachments", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "update", invoice.clinic_id);
    if (invoice.status === "void") throw new ApplicationError(422, "closed", "This invoice is void");
    const file = await request.file();
    if (!file) throw new ApplicationError(422, "file_required", "Choose a file to attach");
    const noteField = file.fields.note as { value?: unknown } | undefined;
    const note = typeof noteField?.value === "string" ? noteField.value.trim().slice(0, 300) : "";
    const saved = await saveInvoiceAttachment(invoice.id, randomUUID(), file);
    await pool.query(
      `INSERT INTO invoice_attachments (invoice_id, file_path, original_name, mime_type, size_bytes, note, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [invoice.id, saved.path, saved.originalName, saved.mimeType, saved.size, note, request.user.sub],
    );
    noteActivity(request, { entity: "patient", entityId: invoice.patient_id, summary: `Attached ${saved.originalName} to invoice ${invoice.invoice_number}` });
    return presentInvoice(pool, invoice.id);
  });

  app.post("/api/invoices/:id/attachments/:attachmentId/remove", { preHandler: authenticate }, async (request) => {
    const invoice = await loadInvoice(pool, request);
    await need(pool, request, "invoice", "update", invoice.clinic_id);
    const { attachmentId } = request.params as { attachmentId: string };
    const body = parse(reasonSchema, request.body);
    const updated = await pool.query<{ original_name: string; file_path: string }>(
      `UPDATE invoice_attachments SET deleted_at = now(), deleted_by = $3, delete_reason = $4
       WHERE id = $1 AND invoice_id = $2 AND deleted_at IS NULL RETURNING original_name, file_path`,
      [isUuid(attachmentId) ? attachmentId : null, invoice.id, request.user.sub, body.reason],
    );
    if (!updated.rows[0]) throw new ApplicationError(404, "not_found", "Attachment was not found");
    noteActivity(request, { entity: "patient", entityId: invoice.patient_id, summary: `Removed ${updated.rows[0].original_name} from invoice ${invoice.invoice_number}`, changes: [changed("Reason", null, body.reason)].filter((item) => item !== null) });
    return presentInvoice(pool, invoice.id);
  });

  app.get("/api/exchange-rates", { preHandler: authenticate }, async () => {
    const history = await pool.query(
      `SELECT r.currency, r.rate::float8 AS rate, r.source, r.created_at, u.name AS set_by_name
       FROM exchange_rates r LEFT JOIN users u ON u.id = r.set_by
       ORDER BY r.created_at DESC LIMIT 60`,
    );
    return {
      current: await currentRates(pool),
      history: history.rows,
      reference: XE_RATE_REFERENCE,
      sync: lastExchangeRateSync(),
    };
  });

  app.post("/api/exchange-rates/sync", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!access.bypass && !can(access, request.user.sub, { resource: "finance", action: "create" })) {
      throw new ApplicationError(403, "forbidden", "Only finance managers can refresh exchange rates");
    }
    const sync = await syncExchangeRates(pool);
    if (!sync.ok) throw new ApplicationError(502, "rate_sync_failed", sync.error || "Could not refresh exchange rates");
    if (sync.updated.length > 0) {
      noteActivity(request, {
        summary: `Synced exchange rates from mid-market feed (XE.com reference): ${sync.updated.join(", ")}`,
      });
    }
    return {
      current: await currentRates(pool),
      reference: XE_RATE_REFERENCE,
      sync,
    };
  });

  app.post("/api/exchange-rates", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!access.bypass && !can(access, request.user.sub, { resource: "finance", action: "create" })) {
      throw new ApplicationError(403, "forbidden", "Only finance managers can change exchange rates");
    }
    const body = parse(rateSchema, request.body);
    const before = rateFor(await currentRates(pool), body.currency);
    const source = body.source.trim() || XE_RATE_REFERENCE.source;
    await pool.query("INSERT INTO exchange_rates (currency, rate, source, set_by) VALUES ($1, $2, $3, $4)", [body.currency, body.rate, source, request.user.sub]);
    noteActivity(request, { summary: `Updated the ${body.currency} exchange rate`, changes: [changed(`1 EUR in ${body.currency}`, String(before), String(body.rate))].filter((item) => item !== null) });
    return { current: await currentRates(pool), reference: XE_RATE_REFERENCE, sync: lastExchangeRateSync() };
  });
}

/* ───────────────────────── loading & permissions ───────────────────────── */

type VisitRow = { id: string; visit_number: string; patient_id: string; clinic_id: string; patient_added_by: string; professional_service_id: string | null; status: string };
type InvoiceRow = { id: string; invoice_number: string; visit_id: string; visit_number: string; patient_id: string; clinic_id: string; currency: string; status: string };

async function loadVisit(pool: pg.Pool, request: FastifyRequest) {
  const { visitNumber } = request.params as { visitNumber: string };
  const visit = await findVisitByNumber(pool, visitNumber) as VisitRow | undefined;
  if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
  return visit;
}

async function loadInvoice(pool: pg.Pool, request: FastifyRequest) {
  const { id } = request.params as { id: string };
  if (!isUuid(id)) throw new ApplicationError(404, "not_found", "Invoice was not found");
  const result = await pool.query<InvoiceRow>(
    `SELECT i.id, i.invoice_number, i.visit_id, v.visit_number, i.patient_id, i.clinic_id, i.currency, i.status
     FROM invoices i JOIN patient_visits v ON v.id = i.visit_id WHERE i.id = $1`,
    [id],
  );
  const row = result.rows[0];
  if (!row) throw new ApplicationError(404, "not_found", "Invoice was not found");
  return row;
}

function allowed(access: Access, request: FastifyRequest, resource: "invoice" | "payment" | "finance", action: "view" | "create" | "update" | "delete", clinicId: string) {
  return access.bypass || can(access, request.user.sub, { resource, action, clinicId });
}

async function need(pool: pg.Pool, request: FastifyRequest, resource: "invoice" | "payment" | "finance", action: "view" | "create" | "update" | "delete", clinicId: string) {
  const access = await loadAccess(pool, request.user);
  if (!allowed(access, request, resource, action, clinicId)) {
    throw new ApplicationError(403, "forbidden", "You do not have permission to do that");
  }
}

function permissionsFor(access: Access, request: FastifyRequest, clinicId: string) {
  return {
    create_invoice: allowed(access, request, "invoice", "create", clinicId),
    edit_invoice: allowed(access, request, "invoice", "update", clinicId),
    void_invoice: allowed(access, request, "invoice", "delete", clinicId),
    view_payments: allowed(access, request, "payment", "view", clinicId) || allowed(access, request, "payment", "create", clinicId),
    record_payment: allowed(access, request, "payment", "create", clinicId),
    finance: allowed(access, request, "finance", "update", clinicId),
  };
}

function assertEditable(invoice: InvoiceRow) {
  if (invoice.status === "settled") throw new ApplicationError(422, "closed", "This invoice is settled. Reopen it to change items.");
  if (invoice.status === "void") throw new ApplicationError(422, "closed", "This invoice is void");
}

/* ───────────────────────── visits on an invoice ───────────────────────── */

type InvoiceVisitRow = VisitRow & { visit_date: Date };

const visitSelect = `SELECT v.id, v.visit_number, v.patient_id, v.clinic_id, p.added_by AS patient_added_by, v.professional_service_id, v.status, v.created_at AS visit_date FROM patient_visits v JOIN patients p ON p.id = v.patient_id`;

/** The active visits on an invoice, oldest first. */
async function invoiceVisitRows(db: Db, invoiceId: string) {
  const result = await db.query<InvoiceVisitRow>(
    `${visitSelect} JOIN invoice_visits iv ON iv.visit_id = v.id
     WHERE iv.invoice_id = $1 AND iv.active ORDER BY v.created_at`,
    [invoiceId],
  );
  return result.rows;
}

/** The patient's visits a user picked, checked: same patient, not on another live invoice, and allowed. */
async function chosenVisits(pool: pg.Pool, request: FastifyRequest, patientId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  const result = await pool.query<InvoiceVisitRow & { invoice_number: string | null }>(
    `${visitSelect.replace(" FROM patient_visits", ", li.invoice_number FROM patient_visits")}
     LEFT JOIN LATERAL (
       SELECT i.invoice_number FROM invoice_visits iv JOIN invoices i ON i.id = iv.invoice_id WHERE iv.visit_id = v.id AND iv.active LIMIT 1
     ) li ON true
     WHERE v.id = ANY($1::uuid[]) AND v.deleted_at IS NULL
     ORDER BY v.created_at`,
    [unique],
  );
  if (result.rows.length !== unique.length || result.rows.some((row) => row.patient_id !== patientId)) {
    throw new ApplicationError(422, "unknown_visit", "visit_ids: Choose visits of this patient only");
  }
  const taken = result.rows.find((row) => row.invoice_number);
  if (taken) throw new ApplicationError(409, "invoice_exists", `Visit ${taken.visit_number} is already on invoice ${taken.invoice_number}`);
  for (const clinicId of new Set(result.rows.map((row) => row.clinic_id))) await need(pool, request, "invoice", "create", clinicId);
  return result.rows.map(({ invoice_number: _taken, ...row }) => row);
}

/** Links a visit to the invoice and adds everything the patient received on it. Returns the next position. */
async function addVisit(db: Db, invoiceId: string, visit: InvoiceVisitRow, currency: "EUR" | "EGP", position: number, userId: string) {
  await db.query(
    `INSERT INTO invoice_visits (invoice_id, visit_id, added_by) VALUES ($1, $2, $3)
     ON CONFLICT (invoice_id, visit_id) DO UPDATE SET active = true, added_by = EXCLUDED.added_by, added_at = now()`,
    [invoiceId, visit.id, userId],
  );
  let next = position;
  for (const line of await suggestedLines(db, visit, currency)) {
    await insertLine(db, invoiceId, next, line, userId);
    next += 1;
  }
  return next;
}

/** Every visit of the patient, for the "Choose visits" picker. */
async function eligibleVisits(pool: pg.Pool, access: Access, request: FastifyRequest, patientId: string, currency: "EUR" | "EGP") {
  const result = await pool.query<InvoiceVisitRow & { clinic_name: string; doctor_name: string | null; visit_type_name: string | null; invoice_number: string | null; invoice_id: string | null }>(
    `SELECT v.id, v.visit_number, v.patient_id, v.clinic_id, p.added_by AS patient_added_by, v.professional_service_id, v.status, v.created_at AS visit_date,
            c.name AS clinic_name, d.name AS doctor_name, COALESCE(ps.name, initcap(replace(v.visit_type, '_', ' '))) AS visit_type_name, li.invoice_number, li.id AS invoice_id
     FROM patient_visits v
     JOIN patients p ON p.id = v.patient_id
     JOIN clinics c ON c.id = v.clinic_id
     LEFT JOIN users d ON d.id = v.assigned_doctor_id
     LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
     LEFT JOIN LATERAL (
       SELECT i.id, i.invoice_number FROM invoice_visits iv JOIN invoices i ON i.id = iv.invoice_id WHERE iv.visit_id = v.id AND iv.active LIMIT 1
     ) li ON true
     WHERE v.patient_id = $1 AND v.deleted_at IS NULL
     ORDER BY v.created_at`,
    [patientId],
  );
  return Promise.all(result.rows.map(async (row) => ({
    id: row.id,
    visit_number: row.visit_number,
    visit_date: row.visit_date,
    status: row.status,
    clinic_name: row.clinic_name,
    doctor_name: row.doctor_name,
    visit_type_name: row.visit_type_name,
    invoice_id: row.invoice_id,
    invoice_number: row.invoice_number,
    can_invoice: allowed(access, request, "invoice", "create", row.clinic_id),
    estimated_total: money((await suggestedLines(pool, row, currency)).filter((line) => !line.excluded).reduce((sum, line) => sum + money(line.quantity * line.unit_price), 0)),
  })));
}

function liveInvoiceConflict(error: unknown) {
  if ((error as { code?: string }).code === "23505") return new ApplicationError(409, "invoice_exists", "One of these visits was just added to another invoice. Refresh and try again.");
  return error;
}

function categoryForServiceType(serviceType: string): InvoiceCategory {
  if (serviceType === "Professional Services") return "professional";
  if (serviceType.startsWith("Investigations")) return "investigations";
  return "procedures";
}

function categoryLabel(category: InvoiceCategory) {
  return invoiceCategories.find((item) => item.id === category)?.label ?? "Other";
}

/* ───────────────────────── currency & rates ───────────────────────── */

async function visitCurrency(db: Db, patientId: string): Promise<"EUR" | "EGP"> {
  const result = await db.query<{ nationality: string | null }>("SELECT nationality FROM patients WHERE id = $1", [patientId]);
  return result.rows[0]?.nationality === "Egyptian" ? "EGP" : "EUR";
}

async function currentRates(db: Db) {
  const result = await db.query<{ currency: string; rate: number; source: string; created_at: Date; set_by_name: string | null }>(
    `SELECT DISTINCT ON (r.currency) r.currency, r.rate::float8 AS rate, r.source, r.created_at, u.name AS set_by_name
     FROM exchange_rates r LEFT JOIN users u ON u.id = r.set_by
     ORDER BY r.currency, r.created_at DESC`,
  );
  return result.rows;
}

function rateFor(rates: { currency: string; rate: number }[], currency: Currency) {
  if (currency === "EUR") return 1;
  const found = rates.find((row) => row.currency === currency)?.rate;
  if (!found) throw new ApplicationError(422, "missing_rate", `No exchange rate is set for ${currency}`);
  return Number(found);
}

/* ───────────────────────── suggested lines ───────────────────────── */

type SuggestedLine = {
  source: "visit_type" | "procedure" | "associated" | "medication" | "diluent" | "investigation" | "catalog" | "custom";
  source_ref: string | null;
  visit_id: string | null;
  category: InvoiceCategory;
  service_id: string | null;
  medication_id: string | null;
  code: string;
  description: string;
  group_label: string;
  quantity: number;
  unit_price: number;
  excluded: boolean;
  exclusion_note: string;
};

type StoredOrder = Record<string, unknown>;

/** Everything the patient received on this visit, priced in the invoice currency. */
async function suggestedLines(db: Db, visit: VisitRow, currency: "EUR" | "EGP"): Promise<SuggestedLine[]> {
  const priceColumn = currency === "EGP" ? "unit_price_egp" : "unit_price_eur";
  const lines: SuggestedLine[] = [];
  const base = { visit_id: visit.id, service_id: null, medication_id: null, code: "", excluded: false, exclusion_note: "" };

  if (visit.professional_service_id) {
    const service = await db.query<{ id: string; name: string; code: string; price: string | null }>(
      `SELECT id, name, code, ${priceColumn} AS price FROM medical_services WHERE id = $1`,
      [visit.professional_service_id],
    );
    const row = service.rows[0];
    if (row) lines.push({ ...base, source: "visit_type", source_ref: "visit_type", service_id: row.id, code: row.code, description: row.name, category: "professional", group_label: categoryLabel("professional"), quantity: 1, unit_price: num(row.price) });
  }

  const plans: { position: number; cancelled: boolean; medications: StoredOrder[]; procedures: StoredOrder[] }[] = [];
  const encounter = await db.query<{ medication_orders: unknown; procedure_orders: unknown; nursing_status: string | null; finished_at: Date | null }>(
    "SELECT medication_orders, procedure_orders, nursing_status, finished_at FROM patient_visit_encounters WHERE visit_id = $1",
    [visit.id],
  );
  const first = encounter.rows[0];
  if (first?.finished_at) {
    plans.push({ position: 1, cancelled: first.nursing_status === "cancelled", medications: asArray(first.medication_orders), procedures: asArray(first.procedure_orders) });
  }
  const more = await db.query<{ position: number; status: string; medication_orders: unknown; procedure_orders: unknown }>(
    "SELECT position, status, medication_orders, procedure_orders FROM patient_visit_management_plans WHERE visit_id = $1 ORDER BY position",
    [visit.id],
  );
  for (const row of more.rows) {
    plans.push({ position: row.position, cancelled: row.status === "cancelled", medications: asArray(row.medication_orders), procedures: asArray(row.procedure_orders) });
  }

  const medicationIds = [...new Set(plans.flatMap((plan) => plan.medications.flatMap((order) => [order.medication_id, order.diluent_medication_id])).filter((id): id is string => typeof id === "string" && isUuid(id)))];
  const medications = new Map<string, { name: string; strength: string; dosage_form: string; price: number }>();
  if (medicationIds.length > 0) {
    const found = await db.query<{ id: string; name: string; strength: string; dosage_form: string; price: string | null }>(
      `SELECT id, name, strength, dosage_form, ${priceColumn} AS price FROM medications WHERE id = ANY($1::uuid[])`,
      [medicationIds],
    );
    for (const row of found.rows) medications.set(row.id, { name: row.name, strength: row.strength ?? "", dosage_form: row.dosage_form ?? "", price: num(row.price) });
  }

  for (const plan of plans) {
    const status = { excluded: plan.cancelled, exclusion_note: plan.cancelled ? "Management plan cancelled" : "" };
    for (const order of plan.medications) {
      const orderId = String(order.id ?? "");
      const medication = typeof order.medication_id === "string" ? medications.get(order.medication_id) : undefined;
      if (medication) {
        lines.push({
          ...base, ...status, source: "medication", source_ref: `plan${plan.position}:med:${orderId}`, medication_id: String(order.medication_id),
          description: [medication.name, medication.strength].filter((part) => part.trim()).join(" ") + (order.route ? ` (${String(order.route)})` : ""),
          category: "medications", group_label: categoryLabel("medications"), quantity: 1, unit_price: medication.price,
        });
      }
      const diluent = order.route === "IV Infusion / Drip" && typeof order.diluent_medication_id === "string" ? medications.get(order.diluent_medication_id) : undefined;
      if (diluent) {
        lines.push({
          ...base, ...status, source: "diluent", source_ref: `plan${plan.position}:diluent:${orderId}`, medication_id: String(order.diluent_medication_id),
          description: `Diluent: ${[diluent.name, diluent.strength].filter((part) => part.trim()).join(" ")}`,
          category: "medications", group_label: categoryLabel("medications"), quantity: 1, unit_price: diluent.price,
        });
      }
    }
    for (const order of plan.procedures) {
      const orderId = String(order.id ?? "");
      if (orderId.startsWith("medication:") || orderId.startsWith("diluent:")) continue;
      lines.push({
        ...base, ...status, source: "procedure", source_ref: `plan${plan.position}:proc:${orderId}`,
        service_id: typeof order.procedure_id === "string" && isUuid(order.procedure_id) ? order.procedure_id : null,
        code: typeof order.code === "string" ? order.code : "", description: String(order.name ?? "Procedure"),
        category: "procedures", group_label: categoryLabel("procedures"), quantity: Number(order.quantity) > 0 ? Number(order.quantity) : 1, unit_price: num(order.price),
      });
      for (const extra of procedureServiceCharges(order.details as ProcedureDetails | undefined)) {
        lines.push({
          ...base, ...status, source: "associated", source_ref: `plan${plan.position}:proc:${orderId}:${extra.service_id}`,
          service_id: isUuid(extra.service_id) ? extra.service_id : null, code: extra.code, description: extra.name,
          category: "procedures", group_label: categoryLabel("procedures"), quantity: extra.quantity > 0 ? extra.quantity : 1, unit_price: num(extra.price),
        });
      }
    }
  }

  // A professional service ordered as a procedure (e.g. a room consultation) is billed as a professional fee.
  const orderedServiceIds = [...new Set(lines.filter((line) => line.source === "procedure" || line.source === "associated").map((line) => line.service_id).filter((id): id is string => id != null))];
  if (orderedServiceIds.length) {
    const types = await db.query<{ id: string; service_type: string }>("SELECT id, service_type FROM medical_services WHERE id = ANY($1::uuid[])", [orderedServiceIds]);
    const byId = new Map(types.rows.map((row) => [row.id, categoryForServiceType(row.service_type)]));
    for (const line of lines) {
      const category = line.service_id && (line.source === "procedure" || line.source === "associated") ? byId.get(line.service_id) : undefined;
      if (category === "professional") {
        line.category = "professional";
        line.group_label = categoryLabel("professional");
      }
    }
  }

  const investigations = await db.query<{ id: string; name: string; code: string; price: string | null; status: string; service_id: string | null }>(
    "SELECT id, name, code, price, status, service_id FROM patient_visit_investigations WHERE visit_id = $1 ORDER BY ordered_at",
    [visit.id],
  );
  for (const row of investigations.rows) {
    lines.push({
      ...base, source: "investigation", source_ref: `investigation:${row.id}`, service_id: row.service_id, code: row.code ?? "", description: row.name,
      category: "investigations", group_label: categoryLabel("investigations"), quantity: 1, unit_price: num(row.price),
      excluded: row.status === "cancelled", exclusion_note: row.status === "cancelled" ? "Investigation cancelled" : "",
    });
  }
  return lines;
}

function asArray(value: unknown): StoredOrder[] {
  if (Array.isArray(value)) return value.filter((item): item is StoredOrder => Boolean(item) && typeof item === "object");
  if (typeof value === "string") {
    try {
      return asArray(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

async function insertLine(db: Db, invoiceId: string, position: number, line: SuggestedLine, userId: string, options: { custom?: boolean } = {}) {
  await db.query(
    `INSERT INTO invoice_lines (invoice_id, position, source, source_ref, service_id, medication_id, code, description, group_label,
       quantity, unit_price, original_description, original_quantity, original_unit_price, excluded, exclusion_note, created_by, updated_by,
       visit_id, category)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17, $18, $19)`,
    [invoiceId, position, line.source, line.source_ref, line.service_id, line.medication_id, line.code, line.description, line.group_label,
      line.quantity, line.unit_price,
      options.custom ? null : line.description, options.custom ? null : line.quantity, options.custom ? null : line.unit_price,
      line.excluded, line.exclusion_note, userId, line.visit_id, line.category],
  );
}

async function nextPosition(db: Db, invoiceId: string) {
  const result = await db.query<{ next: number }>("SELECT COALESCE(max(position), 0) + 1 AS next FROM invoice_lines WHERE invoice_id = $1", [invoiceId]);
  return result.rows[0]?.next ?? 1;
}

/* ───────────────────────── presenting ───────────────────────── */

async function invoiceTotals(db: Db, invoiceId: string) {
  const result = await db.query<{ total: string | null; lines: string; paid: string | null; written_off: string | null }>(
    `SELECT
       (SELECT COALESCE(sum(round(quantity * unit_price, 2)), 0) FROM invoice_lines WHERE invoice_id = $1 AND NOT excluded) AS total,
       (SELECT count(*) FROM invoice_lines WHERE invoice_id = $1 AND NOT excluded) AS lines,
       (SELECT COALESCE(sum(invoice_amount), 0) FROM invoice_payments WHERE invoice_id = $1 AND status = 'recorded') AS paid,
       (SELECT written_off FROM invoices WHERE id = $1) AS written_off`,
    [invoiceId],
  );
  const row = result.rows[0]!;
  return { total: money(num(row.total)), lines: Number(row.lines), paid: money(num(row.paid)), writtenOff: money(num(row.written_off)) };
}

async function presentInvoice(db: Db, invoiceId: string) {
  const header = await db.query(
    `SELECT i.*, v.visit_number, v.created_at AS visit_date, p.name AS patient_name, p.mrn AS patient_mrn, p.gender AS patient_gender,
            p.birthdate::text AS patient_birthdate, p.nationality AS patient_nationality, c.name AS clinic_name,
            c.address AS clinic_address, c.phone AS clinic_phone, c.email AS clinic_email, h.name AS hotel_name,
            h.location->>'city' AS clinic_city, h.location->>'area' AS clinic_area,
            cu.name AS created_by_name, iu.name AS issued_by_name, su.name AS settled_by_name, vu.name AS voided_by_name
     FROM invoices i
     JOIN patient_visits v ON v.id = i.visit_id
     JOIN patients p ON p.id = i.patient_id
     JOIN clinics c ON c.id = i.clinic_id
     JOIN hotels h ON h.id = c.hotel_id
     LEFT JOIN users cu ON cu.id = i.created_by
     LEFT JOIN users iu ON iu.id = i.issued_by
     LEFT JOIN users su ON su.id = i.settled_by
     LEFT JOIN users vu ON vu.id = i.voided_by
     WHERE i.id = $1`,
    [invoiceId],
  );
  const invoice = header.rows[0] as Record<string, unknown>;
  const [visits, lines, payments, attachments] = await Promise.all([
    db.query(
      `SELECT v.id, v.visit_number, v.created_at AS visit_date, c.name AS clinic_name, d.name AS doctor_name, COALESCE(ps.name, initcap(replace(v.visit_type, '_', ' '))) AS visit_type_name,
              (v.id = $2) AS is_primary,
              COALESCE((SELECT sum(round(l.quantity * l.unit_price, 2)) FROM invoice_lines l WHERE l.invoice_id = $1 AND l.visit_id = v.id AND NOT l.excluded), 0)::float8 AS subtotal
       FROM invoice_visits iv
       JOIN patient_visits v ON v.id = iv.visit_id
       JOIN clinics c ON c.id = v.clinic_id
       LEFT JOIN users d ON d.id = v.assigned_doctor_id
       LEFT JOIN medical_services ps ON ps.id = v.professional_service_id
       WHERE iv.invoice_id = $1 AND (iv.active OR $3)
       ORDER BY v.created_at`,
      [invoiceId, invoice.visit_id, invoice.status === "void"],
    ),
    db.query(
      `SELECT l.id, l.position, l.source, l.source_ref, l.visit_id, l.category, l.service_id, l.code, l.description, l.group_label,
              l.quantity::float8 AS quantity, l.unit_price::float8 AS unit_price, round(l.quantity * l.unit_price, 2)::float8 AS amount,
              l.original_description, l.original_quantity::float8 AS original_quantity, l.original_unit_price::float8 AS original_unit_price,
              l.excluded, l.exclusion_note, l.updated_at, u.name AS updated_by_name
       FROM invoice_lines l LEFT JOIN users u ON u.id = l.updated_by
       WHERE l.invoice_id = $1 ORDER BY l.position`,
      [invoiceId],
    ),
    db.query(
      `SELECT pmt.id, pmt.payment_number, pmt.amount::float8 AS amount, pmt.currency, pmt.rate_paid::float8 AS rate_paid,
              pmt.rate_invoice::float8 AS rate_invoice, pmt.invoice_amount::float8 AS invoice_amount, pmt.eur_amount::float8 AS eur_amount,
              pmt.rate_overridden, pmt.rate_override_reason, pmt.method, pmt.reference, pmt.note, pmt.status, pmt.received_at,
              pmt.voided_at, pmt.void_reason, r.name AS received_by_name, vu.name AS voided_by_name
       FROM invoice_payments pmt
       JOIN users r ON r.id = pmt.received_by
       LEFT JOIN users vu ON vu.id = pmt.voided_by
       WHERE pmt.invoice_id = $1 ORDER BY pmt.received_at`,
      [invoiceId],
    ),
    db.query<{ id: string; file_path: string; original_name: string; mime_type: string; size_bytes: number; note: string; created_at: Date; uploaded_by_name: string }>(
      `SELECT a.id, a.file_path, a.original_name, a.mime_type, a.size_bytes, a.note, a.created_at, u.name AS uploaded_by_name
       FROM invoice_attachments a JOIN users u ON u.id = a.uploaded_by
       WHERE a.invoice_id = $1 AND a.deleted_at IS NULL ORDER BY a.created_at`,
      [invoiceId],
    ),
  ]);
  const totals = await invoiceTotals(db, invoiceId);
  const status = String(invoice.status);
  const outstanding = status === "void" ? 0 : money(Math.max(0, totals.total - totals.paid - totals.writtenOff));
  const paymentStatus = status === "draft" ? "draft"
    : status === "void" ? "void"
      : status === "settled" ? "settled"
        : totals.paid >= totals.total && totals.total > 0 ? "paid"
          : totals.paid > 0 ? "partially_paid"
            : "unpaid";
  return {
    ...invoice,
    written_off: totals.writtenOff,
    total: totals.total,
    paid: totals.paid,
    outstanding,
    payment_status: paymentStatus,
    visits: visits.rows,
    lines: lines.rows,
    payments: payments.rows,
    attachments: attachments.rows.map(({ file_path, ...row }) => ({ ...row, file_url: fileUrl(file_path) })),
  };
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

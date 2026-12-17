import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate } from "../http.js";
import { canList, loadAccess } from "../permissions.js";
import { clinicResourceWhere } from "./patients.js";

/*
 * The Invoices and Payments pages: every invoice or payment the user may see, across patients.
 * The status counts follow the search and dates, but not the chosen status, so each chip shows
 * how many a click on it would list.
 */

const invoiceStatuses = ["draft", "unpaid", "partially_paid", "paid", "settled", "void"] as const;
const paymentStatuses = ["recorded", "voided"] as const;
const paymentMethods = ["cash", "credit_card", "debit_card", "bank_transfer", "online", "other"] as const;
/** The most rows one CSV export returns. */
const exportLimit = 5000;

export function registerBillingLists(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/invoices", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "invoice")) throw new ApplicationError(403, "forbidden", "You cannot view invoices");
    const query = readListQuery(request.query, invoiceStatuses);
    const scope = clinicResourceWhere(access, "invoice", "i", 1);
    const values: unknown[] = [...scope.params];
    const clauses = [scope.sql];
    addCommonFilters(query, values, clauses, "i.clinic_id", "i.created_at");
    if (query.q) {
      values.push(likePattern(query.q));
      const n = values.length;
      clauses.push(`(
        i.invoice_number ILIKE $${n} ESCAPE '\\'
        OR p.name ILIKE $${n} ESCAPE '\\'
        OR p.mrn ILIKE $${n} ESCAPE '\\'
        OR EXISTS (
          SELECT 1 FROM invoice_visits iv JOIN patient_visits lv ON lv.id = iv.visit_id
          WHERE iv.invoice_id = i.id AND lv.visit_number ILIKE $${n} ESCAPE '\\'
        )
      )`);
    }
    const rated = `
      WITH inv AS (
        SELECT i.id, i.invoice_number, i.status, i.currency, i.created_at, i.issued_at, i.written_off::float8 AS written_off,
               i.clinic_id, c.name AS clinic_name, i.patient_id, p.name AS patient_name, p.mrn AS patient_mrn,
               v.visit_number,
               (SELECT count(*)::int FROM invoice_visits iv WHERE iv.invoice_id = i.id AND iv.active) AS visits_linked,
               (SELECT COALESCE(sum(round(l.quantity * l.unit_price, 2)), 0)::float8
                  FROM invoice_lines l WHERE l.invoice_id = i.id AND NOT l.excluded) AS total,
               (SELECT COALESCE(sum(pmt.invoice_amount), 0)::float8
                  FROM invoice_payments pmt WHERE pmt.invoice_id = i.id AND pmt.status = 'recorded') AS paid
        FROM invoices i
        JOIN patient_visits v ON v.id = i.visit_id
        JOIN patients p ON p.id = i.patient_id
        JOIN clinics c ON c.id = i.clinic_id
        WHERE ${clauses.join(" AND ")}
      ),
      rated AS (
        SELECT inv.*,
               CASE
                 WHEN status = 'draft' THEN 'draft'
                 WHEN status = 'void' THEN 'void'
                 WHEN status = 'settled' THEN 'settled'
                 WHEN paid >= total AND total > 0 THEN 'paid'
                 WHEN paid > 0 THEN 'partially_paid'
                 ELSE 'unpaid'
               END AS payment_status,
               CASE WHEN status = 'void' THEN 0
                    ELSE GREATEST(0, round((total - paid - written_off)::numeric, 2))::float8 END AS outstanding
        FROM inv
      )`;
    const statusFilter = query.status ? `WHERE payment_status = $${values.length + 1}` : "";
    const listValues = query.status ? [...values, query.status] : values;
    const [counts, outstanding, counted] = await Promise.all([
      pool.query<{ payment_status: string; count: number }>(
        `${rated} SELECT payment_status, count(*)::int AS count FROM rated GROUP BY payment_status`,
        values,
      ),
      pool.query<{ currency: string; amount: number }>(
        `${rated} SELECT currency, sum(outstanding)::float8 AS amount FROM rated WHERE outstanding > 0 GROUP BY currency ORDER BY currency`,
        values,
      ),
      pool.query<{ total: number }>(`${rated} SELECT count(*)::int AS total FROM rated ${statusFilter}`, listValues),
    ]);
    const total = counted.rows[0]?.total ?? 0;
    const page = clampPage(query.page, total, query.pageSize);
    const items = await pool.query(
      `${rated} SELECT * FROM rated ${statusFilter}
       ORDER BY created_at DESC
       LIMIT $${listValues.length + 1} OFFSET $${listValues.length + 2}`,
      [...listValues, query.pageSize, (page - 1) * query.pageSize],
    );
    const summary: Record<string, number> = { all: 0 };
    for (const status of invoiceStatuses) summary[status] = 0;
    for (const row of counts.rows) {
      summary[row.payment_status] = row.count;
      summary.all = (summary.all ?? 0) + row.count;
    }
    return {
      items: items.rows,
      total,
      page,
      page_size: query.pageSize,
      summary,
      outstanding: outstanding.rows,
    };
  });

  app.get("/api/payments", { preHandler: authenticate }, async (request) => {
    const access = await loadAccess(pool, request.user);
    if (!canList(access, "payment")) throw new ApplicationError(403, "forbidden", "You cannot view payments");
    const query = readListQuery(request.query, paymentStatuses);
    const method = readMethod(request.query);
    const scope = clinicResourceWhere(access, "payment", "i", 1);
    const values: unknown[] = [...scope.params];
    const clauses = [scope.sql];
    addCommonFilters(query, values, clauses, "i.clinic_id", "pmt.received_at");
    if (method) {
      values.push(method);
      clauses.push(`pmt.method = $${values.length}`);
    }
    if (query.q) {
      values.push(likePattern(query.q));
      const n = values.length;
      clauses.push(`(
        pmt.payment_number ILIKE $${n} ESCAPE '\\'
        OR i.invoice_number ILIKE $${n} ESCAPE '\\'
        OR p.name ILIKE $${n} ESCAPE '\\'
        OR p.mrn ILIKE $${n} ESCAPE '\\'
        OR pmt.reference ILIKE $${n} ESCAPE '\\'
      )`);
    }
    const from = `
      FROM invoice_payments pmt
      JOIN invoices i ON i.id = pmt.invoice_id
      JOIN patient_visits v ON v.id = i.visit_id
      JOIN patients p ON p.id = i.patient_id
      JOIN clinics c ON c.id = i.clinic_id
      JOIN users r ON r.id = pmt.received_by
      WHERE ${clauses.join(" AND ")}`;
    const listClauses = query.status ? ` AND pmt.status = $${values.length + 1}` : "";
    const listValues = query.status ? [...values, query.status] : values;
    const [counts, received, counted] = await Promise.all([
      pool.query<{ status: string; count: number }>(`SELECT pmt.status, count(*)::int AS count ${from} GROUP BY pmt.status`, values),
      pool.query<{ currency: string; amount: number; eur_amount: number }>(
        `SELECT pmt.currency, sum(pmt.amount)::float8 AS amount, sum(pmt.eur_amount)::float8 AS eur_amount
         ${from} AND pmt.status = 'recorded' GROUP BY pmt.currency ORDER BY pmt.currency`,
        values,
      ),
      pool.query<{ total: number }>(`SELECT count(*)::int AS total ${from}${listClauses}`, listValues),
    ]);
    const total = counted.rows[0]?.total ?? 0;
    const page = clampPage(query.page, total, query.pageSize);
    const items = await pool.query(
      `SELECT pmt.id, pmt.payment_number, pmt.amount::float8 AS amount, pmt.currency, pmt.eur_amount::float8 AS eur_amount,
              pmt.method, pmt.reference, pmt.status, pmt.received_at, pmt.voided_at, pmt.void_reason,
              r.name AS received_by_name, i.id AS invoice_id, i.invoice_number, i.currency AS invoice_currency,
              v.visit_number, i.patient_id, p.name AS patient_name, p.mrn AS patient_mrn, i.clinic_id, c.name AS clinic_name
       ${from}${listClauses}
       ORDER BY pmt.received_at DESC
       LIMIT $${listValues.length + 1} OFFSET $${listValues.length + 2}`,
      [...listValues, query.pageSize, (page - 1) * query.pageSize],
    );
    const summary: Record<string, number> = { all: 0, recorded: 0, voided: 0 };
    for (const row of counts.rows) {
      summary[row.status] = row.count;
      summary.all = (summary.all ?? 0) + row.count;
    }
    return {
      items: items.rows,
      total,
      page,
      page_size: query.pageSize,
      summary,
      received: received.rows,
      received_eur: Math.round(received.rows.reduce((sum, row) => sum + row.eur_amount, 0) * 100) / 100,
    };
  });
}

type ListQuery = { page: number; pageSize: number; q: string; status: string; clinicId: string; from: string; to: string };

function readListQuery(raw: unknown, statuses: readonly string[]): ListQuery {
  const source = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const text = (key: string) => (typeof source[key] === "string" ? (source[key] as string).trim() : "");
  const page = Number(text("page") || "1");
  const pageSize = Number(text("page_size") || "20");
  // An export asks for every matching row at once, up to exportLimit.
  const maxPageSize = text("export") === "1" ? exportLimit : 100;
  const q = text("q");
  const status = text("status");
  const clinicId = text("clinic_id");
  const from = text("from");
  const to = text("to");
  if (!Number.isInteger(page) || page < 1) throw new ApplicationError(422, "invalid_query", "Page must be 1 or greater");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > maxPageSize) {
    throw new ApplicationError(422, "invalid_query", `Page size must be between 1 and ${maxPageSize}`);
  }
  if (q.length > 200) throw new ApplicationError(422, "invalid_query", "Search is too long");
  if (status && !statuses.includes(status)) throw new ApplicationError(422, "invalid_query", "Unknown status");
  if (clinicId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clinicId)) {
    throw new ApplicationError(422, "invalid_query", "Unknown clinic");
  }
  for (const [key, value] of [["From", from], ["To", to]] as const) {
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new ApplicationError(422, "invalid_query", `${key} date is not valid`);
  }
  if (from && to && from > to) throw new ApplicationError(422, "invalid_query", "The From date is after the To date");
  return { page, pageSize, q, status, clinicId, from, to };
}

function readMethod(raw: unknown) {
  const source = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const method = typeof source.method === "string" ? source.method.trim() : "";
  if (method && !paymentMethods.includes(method as (typeof paymentMethods)[number])) {
    throw new ApplicationError(422, "invalid_query", "Unknown payment method");
  }
  return method;
}

/** Clinic and date filters. Dates are calendar days in Egypt, where the clinics are. */
function addCommonFilters(query: ListQuery, values: unknown[], clauses: string[], clinicColumn: string, dateColumn: string) {
  if (query.clinicId) {
    values.push(query.clinicId);
    clauses.push(`${clinicColumn} = $${values.length}`);
  }
  if (query.from) {
    values.push(query.from);
    clauses.push(`(${dateColumn} AT TIME ZONE 'Africa/Cairo')::date >= $${values.length}::date`);
  }
  if (query.to) {
    values.push(query.to);
    clauses.push(`(${dateColumn} AT TIME ZONE 'Africa/Cairo')::date <= $${values.length}::date`);
  }
}

function likePattern(q: string) {
  return `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

function clampPage(page: number, total: number, pageSize: number) {
  return Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
}

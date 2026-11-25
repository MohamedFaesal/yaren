import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { ApplicationError } from "@yaren/shared-kernel";
import { authenticate, parse } from "../http.js";
import { assertCan, can, loadAccess } from "../permissions.js";
import { fileUrl, savePatientDocument, uploadsRoot } from "../uploads.js";
import { changed, noteActivity } from "./activity.js";
import { findVisitByNumber } from "./patients.js";

/*
 * Documents & Attachments: files users add to a patient's record from the visit window.
 * A document belongs to one visit or to the patient as a whole. Files count against the
 * clinic's storage, are only served through signed links, and are never hard-deleted.
 */

export const clinicStorageLimitBytes = 100 * 1024 * 1024;

const documentTypes = ["lab_result", "imaging", "clinical_photo", "referral", "consent", "medical_records", "insurance", "identification", "other"] as const;

const registrationLabels: Record<string, string> = {
  patient_personal_information_form: "Patient Personal Information Form",
  gdpr_form: "GDPR Form",
  patient_satisfaction_form: "Patient Satisfaction Form",
  travel_voucher: "Travel Voucher",
  flight_ticket: "Flight Ticket",
  claim_form: "Claim Form",
  refusal_of_treatment_hospital_referral: "Refusal of Treatment & Hospital Referral",
};

const registrationTypes: Record<string, (typeof documentTypes)[number]> = {
  patient_personal_information_form: "consent",
  gdpr_form: "consent",
  patient_satisfaction_form: "other",
  travel_voucher: "other",
  flight_ticket: "identification",
  claim_form: "insurance",
  refusal_of_treatment_hospital_referral: "referral",
};

const detailsSchema = z.object({
  document_type: z.enum(documentTypes, { error: "Choose the document type" }),
  title: z.string().trim().min(1, "Enter a document name").max(200),
  document_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date").nullable().optional().transform((value) => value ?? null),
  note: z.string().trim().max(500).optional().transform((value) => value ?? ""),
  // true = this visit, false = the patient's general record
  visit_level: z.boolean(),
});

const removeSchema = z.object({ reason: z.string().trim().min(3, "Give a reason").max(500) });

type VisitRow = { id: string; visit_number: string; patient_id: string; clinic_id: string; patient_added_by: string };

export function registerDocuments(app: FastifyInstance, pool: pg.Pool) {
  app.get("/api/visits/by-number/:visitNumber/documents", { preHandler: authenticate }, async (request) => {
    const visit = await loadVisit(pool, request, "view");
    const access = await loadAccess(pool, request.user);
    const canWrite = access.bypass || can(access, request.user.sub, { resource: "visit", action: "update", ownerId: visit.patient_added_by, clinicId: visit.clinic_id });
    const documents = await pool.query(
      `SELECT d.id, d.patient_id, d.visit_id, v.visit_number, d.document_type, d.title, d.original_name, d.file_path, d.mime_type,
              d.size_bytes, d.document_date::text AS document_date, d.note, d.source, d.created_at, d.updated_at,
              u.name AS uploaded_by_name, eu.name AS updated_by_name
       FROM patient_documents d
       LEFT JOIN patient_visits v ON v.id = d.visit_id
       JOIN users u ON u.id = d.uploaded_by
       LEFT JOIN users eu ON eu.id = d.updated_by
       WHERE d.patient_id = $1 AND d.deleted_at IS NULL
       ORDER BY d.created_at DESC`,
      [visit.patient_id],
    );
    const registration = await pool.query<{ id: string; document_type: string; file_path: string; original_name: string; mime_type: string; created_at: Date; visit_id: string; visit_number: string }>(
      `SELECT d.id, d.document_type, d.file_path, d.original_name, d.mime_type, d.created_at, d.visit_id, v.visit_number
       FROM patient_visit_documents d JOIN patient_visits v ON v.id = d.visit_id
       WHERE v.patient_id = $1 AND v.deleted_at IS NULL
       ORDER BY d.created_at DESC`,
      [visit.patient_id],
    );
    const registrationItems = await Promise.all(registration.rows.map(async (row) => ({
      id: `registration:${row.id}`,
      patient_id: visit.patient_id,
      visit_id: row.visit_id,
      visit_number: row.visit_number,
      document_type: registrationTypes[row.document_type] ?? "other",
      title: registrationLabels[row.document_type] ?? row.document_type,
      original_name: row.original_name,
      mime_type: row.mime_type,
      size_bytes: await fileSize(row.file_path),
      document_date: null,
      note: "Uploaded at registration. Replace it from the visit page.",
      source: "upload",
      created_at: row.created_at,
      updated_at: row.created_at,
      uploaded_by_name: "Registration",
      updated_by_name: null,
      registration: true,
      file_url: fileUrl(row.file_path),
    })));
    return {
      items: [
        ...documents.rows.map(({ file_path, ...row }: Record<string, unknown>) => ({ ...row, registration: false, file_url: fileUrl(String(file_path)) })),
        ...registrationItems,
      ],
      storage: await clinicStorage(pool, visit.clinic_id),
      can_write: canWrite,
      visit_id: visit.id,
    };
  });

  app.post("/api/visits/by-number/:visitNumber/documents", { preHandler: authenticate }, async (request, reply) => {
    const visit = await loadVisit(pool, request, "update");
    const file = await request.file();
    if (!file) throw new ApplicationError(422, "file_required", "Choose a file to add");
    const field = (name: string) => {
      const value = (file.fields[name] as { value?: unknown } | undefined)?.value;
      return typeof value === "string" ? value : undefined;
    };
    const details = parse(detailsSchema, {
      document_type: field("document_type"),
      title: field("title") || file.filename || "Document",
      document_date: field("document_date") || null,
      note: field("note"),
      visit_level: field("visit_level") !== "false",
    });
    const sourceValue = field("source");
    const source = sourceValue === "scan" || sourceValue === "camera" ? sourceValue : "upload";
    const buffer = await file.toBuffer();
    const storage = await clinicStorage(pool, visit.clinic_id);
    if (storage.used_bytes + buffer.byteLength > storage.limit_bytes) {
      throw new ApplicationError(422, "storage_full", `This clinic has ${formatMb(storage.limit_bytes - storage.used_bytes)} of document storage left; the file is ${formatMb(buffer.byteLength)}.`);
    }
    const id = randomUUID();
    const saved = await savePatientDocument(visit.patient_id, id, { mimetype: file.mimetype, filename: file.filename, toBuffer: async () => buffer });
    await pool.query(
      `INSERT INTO patient_documents (id, patient_id, visit_id, clinic_id, document_type, title, original_name, file_path, mime_type,
         size_bytes, document_date, note, source, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [id, visit.patient_id, details.visit_level ? visit.id : null, visit.clinic_id, details.document_type, details.title, saved.originalName,
        saved.path, saved.mimeType, saved.size, details.document_date, details.note, source, request.user.sub],
    );
    noteActivity(request, {
      entity: "patient",
      entityId: visit.patient_id,
      summary: `Added document “${details.title}” ${details.visit_level ? `to visit ${visit.visit_number}` : "to the patient record"}`,
    });
    return reply.status(201).send({ id });
  });

  app.patch("/api/documents/:id", { preHandler: authenticate }, async (request) => {
    const document = await loadDocument(pool, request);
    const body = parse(detailsSchema.extend({ visit_number: z.string().trim().max(40).nullable().optional() }), request.body);
    // A visit-level document links to the visit it is being edited from (or keeps its visit).
    let visitId: string | null = null;
    if (body.visit_level) {
      const target = body.visit_number ? await findVisitByNumber(pool, body.visit_number) as VisitRow | undefined : undefined;
      if (body.visit_number && (!target || target.patient_id !== document.patient_id)) throw new ApplicationError(422, "unknown_visit", "That visit does not belong to this patient");
      visitId = target?.id ?? document.visit_id;
      if (!visitId) throw new ApplicationError(422, "unknown_visit", "Choose the visit to link this document to");
    }
    await pool.query(
      `UPDATE patient_documents
       SET document_type = $2, title = $3, document_date = $4, note = $5, visit_id = $6, updated_by = $7, updated_at = now()
       WHERE id = $1`,
      [document.id, body.document_type, body.title, body.document_date, body.note, visitId, request.user.sub],
    );
    noteActivity(request, {
      entity: "patient",
      entityId: document.patient_id,
      summary: `Edited document “${body.title}”`,
      changes: [
        changed("Name", document.title, body.title),
        changed("Type", document.document_type, body.document_type),
        changed("Document date", document.document_date, body.document_date),
        changed("Note", document.note || null, body.note || null),
        changed("Linked to", document.visit_id ? "Visit" : "Patient record", visitId ? "Visit" : "Patient record"),
      ].filter((item) => item !== null),
    });
    return { ok: true };
  });

  app.post("/api/documents/:id/remove", { preHandler: authenticate }, async (request) => {
    const document = await loadDocument(pool, request);
    const body = parse(removeSchema, request.body);
    await pool.query(
      "UPDATE patient_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND deleted_at IS NULL",
      [document.id, request.user.sub, body.reason],
    );
    noteActivity(request, {
      entity: "patient",
      entityId: document.patient_id,
      summary: `Removed document “${document.title}”`,
      changes: [changed("Reason", null, body.reason)].filter((item) => item !== null),
    });
    return { ok: true };
  });
}

async function loadVisit(pool: pg.Pool, request: FastifyRequest, action: "view" | "update") {
  const { visitNumber } = request.params as { visitNumber: string };
  const visit = await findVisitByNumber(pool, visitNumber) as VisitRow | undefined;
  if (!visit) throw new ApplicationError(404, "not_found", "Visit was not found");
  await assertCan(pool, request, { resource: "visit", action, ownerId: visit.patient_added_by, clinicId: visit.clinic_id });
  return visit;
}

/** The document plus an update check against the clinic it was added in. */
async function loadDocument(pool: pg.Pool, request: FastifyRequest) {
  const { id } = request.params as { id: string };
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApplicationError(404, "not_found", "Document was not found");
  const result = await pool.query<{ id: string; patient_id: string; visit_id: string | null; clinic_id: string; title: string; document_type: string; document_date: string | null; note: string; patient_added_by: string }>(
    `SELECT d.id, d.patient_id, d.visit_id, d.clinic_id, d.title, d.document_type, d.document_date::text AS document_date, d.note, p.added_by AS patient_added_by
     FROM patient_documents d JOIN patients p ON p.id = d.patient_id
     WHERE d.id = $1 AND d.deleted_at IS NULL`,
    [id],
  );
  const document = result.rows[0];
  if (!document) throw new ApplicationError(404, "not_found", "Document was not found");
  await assertCan(pool, request, { resource: "visit", action: "update", ownerId: document.patient_added_by, clinicId: document.clinic_id });
  return document;
}

async function clinicStorage(pool: pg.Pool, clinicId: string) {
  const result = await pool.query<{ used: string }>(
    "SELECT COALESCE(sum(size_bytes), 0) AS used FROM patient_documents WHERE clinic_id = $1 AND deleted_at IS NULL",
    [clinicId],
  );
  return { used_bytes: Number(result.rows[0]?.used ?? 0), limit_bytes: clinicStorageLimitBytes };
}

async function fileSize(relative: string) {
  const info = await stat(path.join(uploadsRoot(), relative)).catch(() => null);
  return info?.size ?? 0;
}

function formatMb(bytes: number) {
  return `${(Math.max(0, bytes) / (1024 * 1024)).toFixed(1)} MB`;
}

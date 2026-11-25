import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ApplicationError } from "@yaren/shared-kernel";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../uploads");

const imageTypes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

const documentTypes = new Map([
  ...imageTypes,
  ["application/pdf", "pdf"],
]);

export const maxVisitDocumentBytes = 10 * 1024 * 1024;

export function uploadsRoot() {
  return root;
}

export function photoUrl(photoPath: string | null | undefined) {
  return photoPath ? `/uploads/${photoPath}` : null;
}

// Patient files (visit documents, encounter files, lab results) are only reachable through
// short-lived signed links. Profile photos under avatars/ stay public.
let signingSecret = "";
const signedLinkSeconds = 12 * 60 * 60;

export function configureFileSigning(secret: string) {
  signingSecret = secret;
}

function signature(filePath: string, expires: number) {
  return createHmac("sha256", signingSecret).update(`${filePath}\n${expires}`).digest("base64url");
}

export function fileUrl(filePath: string | null | undefined) {
  if (!filePath) return null;
  if (isPublicUpload(filePath)) return `/uploads/${filePath}`;
  const expires = Math.floor(Date.now() / 1000) + signedLinkSeconds;
  return `/uploads/${filePath}?exp=${expires}&sig=${signature(filePath, expires)}`;
}

export function isPublicUpload(filePath: string) {
  return filePath.startsWith("avatars/");
}

/** True when the link was issued by this server for this file and has not expired. */
export function verifyFileLink(filePath: string, exp: unknown, sig: unknown) {
  if (typeof exp !== "string" || typeof sig !== "string" || !/^\d+$/.test(exp)) return false;
  const expires = Number(exp);
  if (expires < Math.floor(Date.now() / 1000)) return false;
  const expected = Buffer.from(signature(filePath, expires));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export async function ensureUploadDirs() {
  await mkdir(path.join(root, "avatars"), { recursive: true });
  await mkdir(path.join(root, "visit-docs"), { recursive: true });
}

export async function saveAvatar(userId: string, file: { mimetype: string; toBuffer: () => Promise<Buffer> }, previousPath?: string | null) {
  const extension = imageTypes.get(file.mimetype);
  if (!extension) throw new ApplicationError(422, "invalid_photo", "Use a JPEG, PNG, or WebP photo");
  const buffer = await file.toBuffer();
  if (buffer.byteLength === 0) throw new ApplicationError(422, "invalid_photo", "Choose a photo to upload");
  if (buffer.byteLength > 2 * 1024 * 1024) throw new ApplicationError(422, "photo_too_large", "Photo must be 2 MB or smaller");
  await ensureUploadDirs();
  const relative = `avatars/${userId}.${extension}`;
  await writeFile(path.join(root, relative), buffer);
  if (previousPath && previousPath !== relative) await removeUpload(previousPath);
  return relative;
}

/** Doctor signature for printed reports. Stored under signatures/, so it is never public. */
export async function saveSignature(userId: string, file: { mimetype: string; toBuffer: () => Promise<Buffer> }, previousPath?: string | null) {
  const extension = imageTypes.get(file.mimetype);
  if (!extension) throw new ApplicationError(422, "invalid_signature", "Use a PNG, JPEG, or WebP image of the signature");
  const buffer = await file.toBuffer();
  if (buffer.byteLength === 0) throw new ApplicationError(422, "invalid_signature", "Choose an image to upload");
  if (buffer.byteLength > 1024 * 1024) throw new ApplicationError(422, "signature_too_large", "Signature image must be 1 MB or smaller");
  await mkdir(path.join(root, "signatures"), { recursive: true });
  const relative = `signatures/${userId}-${Date.now()}.${extension}`;
  await writeFile(path.join(root, relative), buffer);
  if (previousPath && previousPath !== relative) await removeUpload(previousPath);
  return relative;
}

export async function saveVisitDocument(
  visitId: string,
  documentType: string,
  file: { mimetype: string; filename?: string; toBuffer: () => Promise<Buffer> },
  previousPath?: string | null,
) {
  const extension = documentTypes.get(file.mimetype);
  if (!extension) throw new ApplicationError(422, "invalid_document", "Use a PDF, JPEG, PNG, or WebP file");
  const buffer = await file.toBuffer();
  if (buffer.byteLength === 0) throw new ApplicationError(422, "invalid_document", "Choose a file to upload");
  if (buffer.byteLength > maxVisitDocumentBytes) throw new ApplicationError(422, "document_too_large", "File must be 10 MB or smaller");
  await ensureUploadDirs();
  const folder = path.join(root, "visit-docs", visitId);
  await mkdir(folder, { recursive: true });
  const relative = `visit-docs/${visitId}/${documentType}.${extension}`;
  await writeFile(path.join(root, relative), buffer);
  if (previousPath && previousPath !== relative) await removeUpload(previousPath);
  return {
    path: relative,
    originalName: file.filename?.trim() || `${documentType}.${extension}`,
    mimeType: file.mimetype,
  };
}

/** Document added to a patient's record (Documents & Attachments). */
export async function savePatientDocument(
  patientId: string,
  documentId: string,
  file: { mimetype: string; filename?: string; toBuffer: () => Promise<Buffer> },
) {
  const extension = documentTypes.get(file.mimetype);
  if (!extension) throw new ApplicationError(422, "invalid_document", "Use a PDF, JPEG, PNG, or WebP file");
  const buffer = await file.toBuffer();
  if (buffer.byteLength === 0) throw new ApplicationError(422, "invalid_document", "Choose a file to upload");
  if (buffer.byteLength > maxVisitDocumentBytes) throw new ApplicationError(422, "document_too_large", "File must be 10 MB or smaller");
  const folder = path.join(root, "patient-docs", patientId);
  await mkdir(folder, { recursive: true });
  const relative = `patient-docs/${patientId}/${documentId}.${extension}`;
  await writeFile(path.join(root, relative), buffer);
  return { path: relative, originalName: file.filename?.trim() || `document.${extension}`, mimeType: file.mimetype, size: buffer.byteLength };
}

/** File attached to an invoice (insurance approval, transfer slip, signed form). */
export async function saveInvoiceAttachment(
  invoiceId: string,
  fileId: string,
  file: { mimetype: string; filename?: string; toBuffer: () => Promise<Buffer> },
) {
  const extension = documentTypes.get(file.mimetype);
  if (!extension) throw new ApplicationError(422, "invalid_document", "Use a PDF, JPEG, PNG, or WebP file");
  const buffer = await file.toBuffer();
  if (buffer.byteLength === 0) throw new ApplicationError(422, "invalid_document", "Choose a file to upload");
  if (buffer.byteLength > maxVisitDocumentBytes) throw new ApplicationError(422, "document_too_large", "File must be 10 MB or smaller");
  const folder = path.join(root, "invoices", invoiceId);
  await mkdir(folder, { recursive: true });
  const relative = `invoices/${invoiceId}/${fileId}.${extension}`;
  await writeFile(path.join(root, relative), buffer);
  return {
    path: relative,
    originalName: file.filename?.trim() || `attachment.${extension}`,
    mimeType: file.mimetype,
    size: buffer.byteLength,
  };
}

export async function saveEncounterFile(
  visitId: string,
  fileId: string,
  file: { mimetype: string; filename?: string; toBuffer: () => Promise<Buffer> },
) {
  const extension = documentTypes.get(file.mimetype);
  if (!extension) throw new ApplicationError(422, "invalid_document", "Use a PDF, JPEG, PNG, or WebP file");
  const buffer = await file.toBuffer();
  if (buffer.byteLength === 0) throw new ApplicationError(422, "invalid_document", "Choose a file to upload");
  if (buffer.byteLength > maxVisitDocumentBytes) throw new ApplicationError(422, "document_too_large", "File must be 10 MB or smaller");
  await ensureUploadDirs();
  const folder = path.join(root, "visit-docs", visitId);
  await mkdir(folder, { recursive: true });
  const relative = `visit-docs/${visitId}/encounter-${fileId}.${extension}`;
  await writeFile(path.join(root, relative), buffer);
  return {
    path: relative,
    originalName: file.filename?.trim() || `encounter.${extension}`,
    mimeType: file.mimetype,
  };
}

export async function saveInvestigationResult(
  visitId: string,
  investigationId: string,
  file: { mimetype: string; filename?: string; toBuffer: () => Promise<Buffer> },
  previousPath?: string | null,
) {
  const extension = documentTypes.get(file.mimetype);
  if (!extension) throw new ApplicationError(422, "invalid_document", "Use a PDF, JPEG, PNG, or WebP file");
  const buffer = await file.toBuffer();
  if (buffer.byteLength === 0) throw new ApplicationError(422, "invalid_document", "Choose a file to upload");
  if (buffer.byteLength > maxVisitDocumentBytes) throw new ApplicationError(422, "document_too_large", "File must be 10 MB or smaller");
  await ensureUploadDirs();
  const folder = path.join(root, "visit-docs", visitId);
  await mkdir(folder, { recursive: true });
  const relative = `visit-docs/${visitId}/investigation-${investigationId}.${extension}`;
  await writeFile(path.join(root, relative), buffer);
  if (previousPath && previousPath !== relative) await removeUpload(previousPath);
  return {
    path: relative,
    originalName: file.filename?.trim() || `investigation-result.${extension}`,
    mimeType: file.mimetype,
  };
}

export async function removeUpload(photoPath: string | null | undefined) {
  if (!photoPath) return;
  await unlink(path.join(root, photoPath)).catch(() => undefined);
}

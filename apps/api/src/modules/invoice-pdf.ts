import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { invoiceLayout, type InvoiceCategory, type InvoiceLayoutLine } from "@yaren/shared-kernel";

/*
 * The invoice PDF: one section per visit (lines grouped by category; Investigations and
 * Medications summed into one line each), then a summary page with the visit totals,
 * the invoice total, payment history, and a signature / stamp box.
 */

type PdfVisit = { id: string; visit_number: string; visit_date: string | Date; clinic_name: string; doctor_name: string | null; visit_type_name: string | null };
type PdfPayment = { payment_number: string; amount: number; currency: string; invoice_amount: number; method: string; status: string; received_at: string | Date };
export type PdfInvoice = {
  invoice_number: string;
  status: "draft" | "issued" | "settled" | "void";
  payment_status: string;
  currency: string;
  created_at: string | Date;
  issued_at: string | Date | null;
  patient_name: string;
  patient_mrn: string;
  patient_nationality: string | null;
  clinic_name: string;
  clinic_address: string | null;
  clinic_city: string | null;
  clinic_area: string | null;
  hotel_name: string | null;
  total: number;
  paid: number;
  outstanding: number;
  written_off: number;
  visits: PdfVisit[];
  lines: (InvoiceLayoutLine & { category: InvoiceCategory })[];
  payments: PdfPayment[];
};

const logoPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../assets/yaren-logo.png");

const green = "#1d5c3c";
const greenSoft = "#e3efe5";
const greenLine = "#c9dfcd";
const ink = "#1d2b26";
const muted = "#5d6b65";
const line = "#e2e8e4";

const page = { width: 595.28, height: 841.89, margin: 36 };
const contentWidth = page.width - page.margin * 2;
const footerTop = page.height - 64;

const statusText: Record<string, string> = { draft: "Draft", unpaid: "Unpaid", partially_paid: "Partially Paid", paid: "Paid", settled: "Settled", void: "Void" };
const statusTone: Record<string, [string, string]> = {
  draft: ["#eef1ef", muted],
  unpaid: ["#fbe3e3", "#b42318"],
  partially_paid: ["#fdf0d5", "#9a5b00"],
  paid: [green, "#ffffff"],
  settled: ["#efe9fb", "#5b3cc4"],
  void: ["#eef1ef", muted],
};
const methodLabels: Record<string, string> = { cash: "Cash", credit_card: "Credit Card", debit_card: "Debit Card", bank_transfer: "Bank Transfer", online: "Online Payment", other: "Other" };
const symbols: Record<string, string> = { EUR: "€", USD: "$", EGP: "E£", GBP: "£" };

/* 24×24 outline icons */
const icons = {
  calendar: "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M16 2v4 M8 2v4 M3 10h18",
  professional: "M5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 12 0V4a2 2 0 0 0-2-2h-1 M8 15v1a6 6 0 0 0 12 0v-4 M20 8a2 2 0 1 0 0 4a2 2 0 1 0 0-4z",
  procedures: "M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",
  investigations: "M10 2v7.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V2 M8.5 2h7 M7 16h10",
  medications: "M10.5 20.5l10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7z M8.5 8.5l7 7",
  layers: "M12 2L2 7l10 5l10-5l-10-5z M2 17l10 5l10-5 M2 12l10 5l10-5",
  card: "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M2 10h20 M6 15h3",
};

export async function renderInvoicePdf(invoice: PdfInvoice): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margin: page.margin, bufferPages: true, info: { Title: `Invoice ${invoice.invoice_number}`, Author: "YAREN Healthcare" } });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const money = (value: number, currency = invoice.currency) =>
    `${symbols[currency] ?? `${currency} `}${(Math.round(value * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  let y = 0;

  function icon(name: keyof typeof icons, x: number, top: number, size: number, color: string) {
    doc.save().translate(x, top).scale(size / 24).path(icons[name]).lineWidth(2).lineCap("round").lineJoin("round").stroke(color).restore();
  }

  function header() {
    const top = page.margin;
    try {
      doc.image(logoPath, page.margin, top, { width: 150 });
    } catch {
      doc.font("Helvetica-Bold").fontSize(22).fillColor(green).text("YAREN", page.margin, top);
    }
    const right = page.width - page.margin;
    doc.font("Helvetica-Bold").fontSize(26).fillColor(green).text(invoice.status === "draft" ? "Draft Invoice" : "Invoice", page.margin, top, { width: contentWidth, align: "right" });
    doc.font("Helvetica-Bold").fontSize(11).fillColor(ink).text(invoice.invoice_number, page.margin, top + 34, { width: contentWidth, align: "right" });
    doc.font("Helvetica").fontSize(10).fillColor(ink)
      .text(`Date: ${formatDate(invoice.issued_at ?? invoice.created_at)}`, page.margin, top + 50, { width: contentWidth, align: "right" })
      .text(`Currency: ${invoice.currency} (${symbols[invoice.currency] ?? invoice.currency})`, page.margin, top + 64, { width: contentWidth, align: "right" });
    const label = statusText[invoice.payment_status] ?? invoice.payment_status;
    const [fill, color] = statusTone[invoice.payment_status] ?? statusTone.draft!;
    doc.font("Helvetica-Bold").fontSize(10);
    const chipWidth = doc.widthOfString(label) + 22;
    doc.roundedRect(right - chipWidth, top + 81, chipWidth, 18, 5).fill(fill);
    doc.fillColor(color).text(label, right - chipWidth, top + 86, { width: chipWidth, align: "center" });

    const billTop = top + 70;
    doc.rect(page.margin, billTop, 3, 16).fill(green);
    doc.font("Helvetica-Bold").fontSize(13).fillColor(green).text("Bill To", page.margin + 10, billTop + 2);
    const rows: [string, string][] = [["Patient:", invoice.patient_name], ["MRN:", invoice.patient_mrn]];
    if (invoice.patient_nationality) rows.push(["Nationality:", invoice.patient_nationality]);
    rows.forEach(([key, value], index) => {
      const rowTop = billTop + 24 + index * 15;
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(ink).text(key, page.margin + 10, rowTop);
      doc.font("Helvetica").text(value, page.margin + 85, rowTop, { width: 230, lineBreak: false, ellipsis: true });
    });
    y = billTop + 24 + rows.length * 15 + 16;
  }

  function newPage() {
    doc.addPage();
    header();
  }

  function ensure(height: number, onBreak?: () => void) {
    if (y + height <= footerTop - 8) return;
    newPage();
    onBreak?.();
  }

  function band(title: string, iconName: keyof typeof icons) {
    ensure(40);
    doc.roundedRect(page.margin, y, contentWidth, 30, 7).fill(greenSoft);
    icon(iconName, page.margin + 12, y + 7, 16, green);
    doc.font("Helvetica-Bold").fontSize(14).fillColor(green).text(title, page.margin + 38, y + 9);
    y += 40;
  }

  // Item table columns: #, description, qty, unit price, amount
  const cols = { index: page.margin + 8, description: page.margin + 36, qty: page.margin + 300, unit: page.margin + 345, amount: page.margin + 430 };
  const colWidth = { description: 255, qty: 35, unit: 75, amount: contentWidth - 430 - 8 };

  function tableHeader() {
    doc.roundedRect(page.margin, y, contentWidth, 20, 4).fill(greenSoft);
    doc.font("Helvetica").fontSize(8).fillColor(ink);
    doc.text("#", cols.index, y + 6);
    doc.text("DESCRIPTION", cols.description, y + 6);
    doc.text("QTY", cols.qty, y + 6, { width: colWidth.qty, align: "center" });
    doc.text("UNIT PRICE", cols.unit, y + 6, { width: colWidth.unit, align: "right" });
    doc.text("AMOUNT", cols.amount, y + 6, { width: colWidth.amount, align: "right" });
    y += 26;
  }

  const layout = invoiceLayout(invoice.visits, invoice.lines, { collapse: true });
  const multi = layout.length > 1;

  layout.forEach((block, blockIndex) => {
    if (blockIndex === 0) {
      header();
    } else {
      newPage();
    }
    const visit = block.visit;
    const visitLabel = multi ? `Visit ${block.index}` : "Visit";
    // Visit band: dark pill + date
    doc.roundedRect(page.margin, y, contentWidth, 28, 7).fill(greenSoft);
    doc.font("Helvetica-Bold").fontSize(14);
    const pillWidth = doc.widthOfString(visitLabel) + 50;
    doc.roundedRect(page.margin, y, pillWidth, 28, 7).fill(green);
    icon("calendar", page.margin + 12, y + 7, 14, "#ffffff");
    doc.fillColor("#ffffff").text(visitLabel, page.margin + 34, y + 8);
    icon("calendar", page.margin + pillWidth + 14, y + 8, 12, green);
    doc.font("Helvetica").fontSize(10).fillColor(ink).text(formatDate(visit.visit_date), page.margin + pillWidth + 32, y + 10);
    y += 36;
    const meta: [string, string][] = [["Visit No.:", visit.visit_number], ["Clinic:", visit.clinic_name]];
    if (visit.doctor_name) meta.push(["Doctor:", visit.doctor_name]);
    if (visit.visit_type_name) meta.push(["Visit Type:", visit.visit_type_name]);
    let x = page.margin + 8;
    doc.fontSize(8.5);
    meta.forEach(([key, value], index) => {
      if (index > 0) {
        doc.font("Helvetica").fillColor(muted).text("|", x, y);
        x += 12;
      }
      doc.font("Helvetica-Bold").fillColor(ink).text(key, x, y, { continued: false });
      x += doc.widthOfString(key) + 3;
      doc.font("Helvetica").text(value, x, y, { lineBreak: false });
      x += doc.widthOfString(value) + 10;
    });
    y += 20;
    tableHeader();

    let number = 0;
    for (const category of block.categories) {
      ensure(48, tableHeader);
      doc.roundedRect(page.margin, y, contentWidth, 22, 4).fill(greenSoft);
      icon(category.category, page.margin + 10, y + 4, 14, green);
      doc.font("Helvetica-Bold").fontSize(10.5).fillColor(green).text(category.label.toUpperCase(), page.margin + 34, y + 6.5);
      y += 28;
      for (const row of category.rows) {
        doc.font("Helvetica").fontSize(9.5);
        const height = Math.max(18, doc.heightOfString(row.description, { width: colWidth.description }) + 8);
        ensure(height, tableHeader);
        number += 1;
        doc.font("Helvetica").fontSize(9.5).fillColor(ink);
        doc.text(String(number), cols.index, y + 4);
        doc.text(row.description, cols.description, y + 4, { width: colWidth.description });
        doc.text(row.quantity == null ? "" : formatQty(row.quantity), cols.qty, y + 4, { width: colWidth.qty, align: "center" });
        doc.text(money(row.quantity ? row.amount / row.quantity : row.unit_price), cols.unit, y + 4, { width: colWidth.unit, align: "right" });
        doc.text(money(row.amount), cols.amount, y + 4, { width: colWidth.amount, align: "right" });
        y += height;
        doc.moveTo(cols.description - 4, y).lineTo(page.margin + contentWidth, y).lineWidth(0.6).stroke(line);
      }
      y += 8;
    }

    // Visit total bar
    ensure(44);
    y += 8;
    const barX = page.margin + 30;
    const barWidth = contentWidth - 30;
    doc.roundedRect(barX, y, barWidth, 30, 6).fill(greenSoft);
    doc.roundedRect(barX, y, barWidth * 0.5, 30, 6).fill(green);
    doc.font("Helvetica-Bold").fontSize(14).fillColor("#ffffff").text(`${visitLabel} Total`, barX + 18, y + 9);
    doc.fillColor(ink).text(money(block.total), barX, y + 9, { width: barWidth - 16, align: "right" });
    y += 40;
  });

  if (layout.length === 0) header();

  // Summary page
  newPage();
  band("Invoice Summary", "layers");
  const summaryRows = layout.map((block) => [`${multi ? `Visit ${block.index}` : "Visit"} Total (${formatDate(block.visit.visit_date)})`, money(block.total)] as const);
  const summaryHeight = summaryRows.length * 26;
  doc.roundedRect(page.margin + 2, y, contentWidth - 4, summaryHeight, 6).lineWidth(0.8).stroke(greenLine);
  summaryRows.forEach(([text, amount], index) => {
    const top = y + index * 26;
    if (index > 0) doc.moveTo(page.margin + 2, top).lineTo(page.margin + contentWidth - 2, top).lineWidth(0.6).stroke(line);
    doc.font("Helvetica").fontSize(11).fillColor(ink).text(text, page.margin + 16, top + 8);
    doc.text(amount, page.margin, top + 8, { width: contentWidth - 16, align: "right" });
  });
  y += summaryHeight + 12;

  doc.roundedRect(page.margin, y, contentWidth, 34, 7).fill(green);
  doc.font("Helvetica-Bold").fontSize(16).fillColor("#ffffff").text("Invoice Total", page.margin + 16, y + 10);
  doc.text(money(invoice.total), page.margin, y + 10, { width: contentWidth - 16, align: "right" });
  y += 50;

  band("Payment History", "card");
  const recorded = invoice.payments.filter((payment) => payment.status === "recorded");
  const pay = { index: page.margin + 10, number: page.margin + 50, date: page.margin + 175, method: page.margin + 320, amount: page.margin + 420 };
  doc.roundedRect(page.margin, y, contentWidth, 20, 4).fill(greenSoft);
  doc.font("Helvetica").fontSize(8).fillColor(ink);
  doc.text("#", pay.index, y + 6).text("PAYMENT NO.", pay.number, y + 6).text("DATE & TIME", pay.date, y + 6).text("METHOD", pay.method, y + 6);
  doc.text("AMOUNT", pay.amount, y + 6, { width: contentWidth - 420 - 10, align: "right" });
  y += 24;
  if (recorded.length === 0) {
    doc.font("Helvetica-Oblique").fontSize(9.5).fillColor(muted).text("No payments recorded yet.", pay.number, y + 4);
    y += 22;
  }
  recorded.forEach((payment, index) => {
    ensure(22);
    doc.font("Helvetica").fontSize(9.5).fillColor(ink);
    doc.text(String(index + 1), pay.index, y + 5).text(payment.payment_number, pay.number, y + 5).text(formatWhen(payment.received_at), pay.date, y + 5).text(methodLabels[payment.method] ?? payment.method, pay.method, y + 5);
    const amount = payment.currency === invoice.currency ? money(payment.amount, payment.currency) : `${money(payment.amount, payment.currency)} (${money(payment.invoice_amount)})`;
    doc.text(amount, pay.amount - 40, y + 5, { width: contentWidth - 420 - 10 + 40, align: "right" });
    y += 22;
    doc.moveTo(page.margin, y).lineTo(page.margin + contentWidth, y).lineWidth(0.6).stroke(line);
  });
  y += 16;

  const totals: [string, string, boolean][] = [["Total Paid", money(invoice.paid), false]];
  if (invoice.status === "settled") totals.push(["Written off", money(invoice.written_off), false]);
  totals.push(["Balance Due", money(invoice.outstanding), true]);
  const totalsHeight = totals.length * 30;
  ensure(totalsHeight + 10);
  doc.save().roundedRect(page.margin, y, contentWidth, totalsHeight, 6).clip();
  totals.forEach(([, , strong], index) => {
    if (strong) doc.rect(page.margin, y + index * 30, contentWidth, 30).fill(greenSoft);
  });
  doc.restore();
  doc.roundedRect(page.margin, y, contentWidth, totalsHeight, 6).lineWidth(0.8).stroke(greenLine);
  totals.forEach(([text, amount, strong], index) => {
    const top = y + index * 30;
    if (index > 0) doc.moveTo(page.margin, top).lineTo(page.margin + contentWidth, top).lineWidth(0.6).stroke(greenLine);
    doc.font(strong ? "Helvetica-Bold" : "Helvetica").fontSize(strong ? 14 : 12.5).fillColor(strong ? green : ink).text(text, page.margin + 14, top + 9);
    doc.text(amount, page.margin, top + 9, { width: contentWidth - 14, align: "right" });
  });
  y += totalsHeight + 24;

  // Signature & stamp
  ensure(130);
  const boxHeight = 120;
  doc.roundedRect(page.margin, y, contentWidth, boxHeight, 8).lineWidth(0.9).stroke(green);
  const half = contentWidth / 2;
  doc.moveTo(page.margin + half, y + 20).lineTo(page.margin + half, y + boxHeight - 20).lineWidth(0.6).stroke("#9aa7a1");
  doc.font("Helvetica-Bold").fontSize(11.5).fillColor(green);
  doc.text("Authorized Signature", page.margin, y + 18, { width: half, align: "center" });
  doc.text("Official Stamp", page.margin + half, y + 18, { width: half, align: "center" });
  doc.moveTo(page.margin + 40, y + boxHeight - 28).lineTo(page.margin + half - 40, y + boxHeight - 28).lineWidth(0.8).stroke(ink);
  doc.roundedRect(page.margin + half + 45, y + 40, half - 90, 64, 6).dash(3, { space: 3 }).lineWidth(0.8).fillAndStroke("#f3f8f4", "#7fa58c");
  doc.undash();

  // Footer on every page
  const range = doc.bufferedPageRange();
  const address = [invoice.clinic_address, [invoice.clinic_city, invoice.clinic_area].filter(Boolean).join(", ")].find((value) => value && value.trim()) ?? invoice.hotel_name ?? "";
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    doc.page.margins.bottom = 0;
    const top = footerTop + 6;
    doc.moveTo(page.margin, top).lineTo(page.margin + contentWidth, top).lineWidth(1).stroke(green);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(ink).text(invoice.clinic_name, page.margin, top + 10, { lineBreak: false, height: 12 });
    if (address) doc.font("Helvetica").fontSize(9).fillColor(ink).text(address, page.margin, top + 24, { width: 360, lineBreak: false, height: 12, ellipsis: true });
    doc.font("Helvetica").fontSize(9.5).fillColor(ink).text(`Page ${index - range.start + 1} of ${range.count}`, page.margin, top + 16, { width: contentWidth, align: "right", lineBreak: false, height: 12 });
  }

  doc.end();
  return done;
}

function formatDate(value: string | Date) {
  return new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Cairo" });
}

function formatWhen(value: string | Date) {
  return new Date(value).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Africa/Cairo" });
}

function formatQty(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

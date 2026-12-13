import { createRequire } from "node:module";
import { between, chance, pick, real } from "./rng.js";
const PDFDocument = createRequire(new URL("../package.json", import.meta.url))("pdfkit");
const ink = "#1d2b2a", soft = "#667472", brand = "#17453f", gold = "#b69667";
const latin = (s: string) => [...s].map((c) => (c.charCodeAt(0) < 256 || "–—‘’“”•…ŠšŽžŒœ€".includes(c) ? c : c === "ı" ? "i" : c === "ł" ? "l" : c === "Ł" ? "L" : c === "đ" ? "d" : c === "≥" ? ">=" : c.normalize("NFD").replace(/[̀-ͯ]/g, ""))).join("");
type Doc = any;
function build(title: string, org: string, draw: (d: Doc) => void): Promise<Buffer> {
  return new Promise((resolve) => {
    const d: Doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: latin(title) } });
    const parts: Buffer[] = []; d.on("data", (c: Buffer) => parts.push(c)); d.on("end", () => resolve(Buffer.concat(parts)));
    const text = d.text.bind(d); d.text = (s: string, ...rest: unknown[]) => text(latin(String(s)), ...rest);
    d.rect(0, 0, d.page.width, 8).fill(brand);
    d.font("Helvetica-Bold").fontSize(15).fillColor(brand).text(org, 48, 34); d.font("Helvetica").fontSize(9).fillColor(soft).text(title, 48, 54);
    d.moveTo(48, 72).lineTo(547, 72).lineWidth(1).strokeColor(gold).stroke(); d.y = 86; d.x = 48;
    draw(d);
    d.font("Helvetica").fontSize(7.5).fillColor(soft).text("Demo data – not a real medical or legal document.", 48, 780, { width: 499, align: "center", lineBreak: false });
    d.end();
  });
}
const pairs = (d: Doc, rows: [string, string][]) => { let y = d.y; rows.forEach(([k, v], i) => { const x = i % 2 ? 305 : 48; d.font("Helvetica").fontSize(7.5).fillColor(soft).text(k.toUpperCase(), x, y, { width: 235 }); d.font("Helvetica-Bold").fontSize(9.5).fillColor(ink).text(v || "-", x, y + 10, { width: 235, height: 12, ellipsis: true }); if (i % 2 || i === rows.length - 1) y += 29; }); d.x = 48; d.y = y + 6; };
const para = (d: Doc, head: string, body: string) => { d.font("Helvetica-Bold").fontSize(10).fillColor(brand).text(head, 48, d.y, { width: 499 }); d.moveDown(0.25).font("Helvetica").fontSize(9).fillColor(ink).text(body, { width: 499, lineGap: 2 }); d.moveDown(0.9); };
const sign = (d: Doc, name: string, when: string) => { const y = Math.max(d.y + 24, 660); d.font("Times-Italic").fontSize(17).fillColor("#23407a").text(name, 48, y - 22, { width: 230 }); d.moveTo(48, y).lineTo(260, y).moveTo(330, y).lineTo(547, y).lineWidth(0.6).strokeColor(soft).stroke(); d.font("Helvetica").fontSize(8).fillColor(soft).text("Signature", 48, y + 4).text("Date", 330, y + 4); d.fontSize(10).fillColor(ink).text(when, 330, y - 14); };

export type Subject = { name: string; birthdate: string; gender: string; nationality: string; passport: string; phone: string; email: string; address: string; mrn?: string; visit?: string; hotel: string; room: string; clinic: string; companion?: string; day: string };
const who = (s: Subject): [string, string][] => [["Patient name", s.name], ["Date of birth", s.birthdate], ["Gender", s.gender], ["Nationality", s.nationality], ["Passport number", s.passport], ["Phone", s.phone], ["Email", s.email], ["Home address", s.address], ["Hotel", s.hotel], ["Room", s.room], ["Clinic", s.clinic], ["Emergency contact", s.companion ?? "-"]];
export const personalForm = (s: Subject, signer: string) => build("Patient Personal Information Form", "Yaren Health", (d) => { pairs(d, who(s)); para(d, "Declaration", "I confirm that the information above is correct and complete. I agree to be examined and treated by the medical team of the clinic, and I understand that fees apply for consultations, medication, procedures and investigations."); para(d, "Payment", "I will settle the invoice before leaving the clinic, or provide a guarantee of payment from my travel insurer."); sign(d, signer, s.day); });
export const gdprForm = (s: Subject, signer: string) => build("Consent to the processing of personal data (GDPR)", "Yaren Health", (d) => { pairs(d, who(s).slice(0, 6)); para(d, "1. What we collect", "Identity and contact details, travel and hotel details, medical history, examination findings, test results, treatment and payment records."); para(d, "2. Why we use it", "To provide medical care, to prepare medical reports and invoices, to communicate with your insurer when you ask us to, and to meet legal duties."); para(d, "3. Who can see it", "The treating medical team, the laboratory that performs your tests, and the hospital you are referred to. Data is never sold."); para(d, "4. Your rights", "You may ask for a copy of your data, a correction, or deletion where the law allows it, and you may withdraw this consent at any time."); para(d, "Consent", "I have read and understood this information and I agree to the processing of my personal data for the purposes above."); sign(d, signer, s.day); });
export const simpleDoc = (title: string, org: string, s: Subject, rows: [string, string][], blocks: [string, string][], signer?: string) => build(title, org, (d) => { pairs(d, [["Name", s.name], ["Date of birth", s.birthdate], ["Passport number", s.passport], ["Nationality", s.nationality], ...rows]); for (const [h, b] of blocks) para(d, h, b); if (signer) sign(d, signer, s.day); });

type Param = [name: string, unit: string, lo: number, hi: number, dec: number];
const T: Record<string, Param[]> = {
  "YRN-LAB-001": [["Haemoglobin", "g/dL", 12, 16.5, 1], ["Haematocrit", "%", 37, 49, 1], ["RBC", "x10^12/L", 4.1, 5.7, 2], ["MCV", "fL", 80, 98, 1], ["WBC", "x10^9/L", 4, 10.5, 1], ["Neutrophils", "%", 45, 74, 0], ["Lymphocytes", "%", 18, 44, 0], ["Platelets", "x10^9/L", 150, 410, 0]],
  "YRN-LAB-107": [["CRP", "mg/L", 0.5, 5, 1]], "YRN-LAB-035": [["Sodium", "mmol/L", 136, 145, 0], ["Potassium", "mmol/L", 3.6, 5, 1]], "YRN-LAB-023": [["Creatinine", "mg/dL", 0.6, 1.2, 2]], "YRN-LAB-022": [["Urea", "mg/dL", 15, 44, 0]], "YRN-LAB-046": [["CK total", "U/L", 30, 190, 0]],
  "YRN-LAB-047": [["CK-MB", "U/L", 3, 24, 0]], "YRN-LAB-048": [["Troponin I", "ng/mL", 0.001, 0.03, 3]], "YRN-LAB-061": [["Glucose", "mg/dL", 75, 139, 0]], "YRN-LAB-021": [["HbA1c", "%", 4.3, 5.6, 1]], "YRN-LAB-004": [["D-dimer", "mg/L FEU", 0.1, 0.49, 2]], "YRN-LAB-026": [["ALT", "U/L", 9, 41, 0]], "YRN-LAB-028": [["Bilirubin total", "mg/dL", 0.2, 1.1, 1]], "YRN-LAB-051": [["Lipase", "U/L", 10, 58, 0]], "YRN-LAB-008": [["Prothrombin time", "sec", 11, 13.5, 1], ["INR", "", 0.9, 1.1, 2]],
};
const TX: Record<string, Record<string, string>> = {
  "YRN-LAB-121": { Colour: "Yellow", Appearance: "Clear", pH: "6.0", "Specific gravity": "1.020", Protein: "Negative", Glucose: "Negative", Blood: "Negative", "Leukocyte esterase": "Negative", Nitrite: "Negative", "Pus cells": "1–2 /HPF", "Red cells": "0–1 /HPF", Crystals: "None" },
  "YRN-LAB-123": { Colour: "Brown", Consistency: "Formed", Blood: "Negative", Mucus: "Negative", "Pus cells": "0–1 /HPF", "Ova and parasites": "None seen" },
};
/** A laboratory or imaging report with values that match the case. */
export function resultPdf(lab: string, s: Subject, item: { code: string; name: string; category: string }, scenario: any, ref: string, doctor: string, collected: string) {
  const imaging = item.category !== "Laboratory";
  return build(imaging ? "Diagnostic report" : "Laboratory report", lab, (d) => {
    pairs(d, [["Patient", s.name], ["MRN / Visit", `${s.mrn} / ${s.visit}`], ["Date of birth", `${s.birthdate} (${s.gender})`], ["Requested by", doctor], [imaging ? "Performed" : "Sample collected", collected], ["Reported", s.day], ["Report number", ref], ["Clinic", s.clinic]]);
    d.font("Helvetica-Bold").fontSize(13).fillColor(brand).text(item.name, 48, d.y + 4); d.moveDown(0.6);
    const img = scenario?.img?.[item.code]; const txt = { ...(TX[item.code] ?? {}), ...(scenario?.txt?.[item.code] ?? {}) };
    const params = T[item.code];
    if (img || (imaging && !Object.keys(txt).length)) { para(d, "Findings", img ?? "No abnormality detected."); para(d, "Impression", (img ?? "Normal study.").split(". ")[0]!.replace(/\.?$/, ".")); }
    else if (params) {
      let y = d.y + 4; const cols = [48, 235, 315, 385, 490];
      const row = (cells: string[], bold = false, color = ink) => { cells.forEach((c, i) => d.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9.5).fillColor(color).text(c, cols[i], y, { lineBreak: false })); y += 20; d.moveTo(48, y - 6).lineTo(547, y - 6).lineWidth(0.4).strokeColor("#dfe4e3").stroke(); };
      row(["Test", "Result", "Unit", "Reference", "Flag"], true, soft);
      for (const [name, unit, lo, hi, dec] of params) { const o = scenario?.labs?.[item.code]?.[name]; const v = o ? real(o[0], o[1], dec) : real(lo, hi, dec); const flag = v > hi ? "High" : v < lo ? "Low" : ""; row([name, v.toFixed(dec), unit, `${lo} - ${hi}`, flag], Boolean(flag), flag ? "#a3341f" : ink); }
    } else if (Object.keys(txt).length) pairs(d, Object.entries(txt) as [string, string][]);
    else para(d, "Result", "Within normal limits.");
    d.font("Helvetica").fontSize(8.5).fillColor(soft).text(imaging ? "Reported by the duty radiologist." : "Verified by the duty laboratory specialist.", 48, 700);
  });
}
export { between, chance, pick };

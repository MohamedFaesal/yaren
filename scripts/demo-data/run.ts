import { randomUUID } from "node:crypto";
import { between, chance, pick, rand, real, weighted } from "./rng.js";
import { makePerson, type Person } from "./people.js";
import { scenarios, type Med, type Scenario } from "./scenarios.js";
import { gdprForm, personalForm, resultPdf, simpleDoc, type Subject } from "./pdf.js";

const RealDate = Date;
const NOW = RealDate.now();
if (!/\/yaren_seed$/.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing to run: DATABASE_URL must be the scratch database yaren_seed");

/* ── simulated clock ── */
let clock = NOW;
class SimDate extends RealDate { constructor(...a: any[]) { if (a.length) super(...(a as [])); else super(clock); } static now() { return clock; } static [Symbol.hasInstance](x: unknown) { return x instanceof RealDate; } }
(globalThis as any).Date = SimDate;
globalThis.fetch = (async () => { throw new Error("offline while generating"); }) as typeof fetch;
const realInterval = globalThis.setInterval; const ticks: (() => void)[] = [];
(globalThis as any).setInterval = (fn: () => void, ms: number) => { ticks.push(Object.assign(fn, { ms }) as any); return { unref() {}, ref() {} }; };
const { buildServer } = await import("../src/server.js");
const { app, pool } = await buildServer(); await app.ready();
globalThis.setInterval = realInterval; app.log.level = "error";
const flushActivity = ticks.find((t: any) => t.ms === 500)!;
const idle = async () => { do { await new Promise((r) => setImmediate(r)); } while (pool.totalCount !== pool.idleCount || pool.waitingCount > 0); };
const q = async <T = any>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[];

/* ── reference data ── */
const users = new Map((await q("SELECT id, name, type, role FROM users WHERE deleted_at IS NULL AND is_active")).map((u) => [u.id, u]));
const ADMIN = (await q("SELECT id FROM users WHERE type = 'super-admin' AND deleted_at IS NULL AND is_active ORDER BY created_at LIMIT 1"))[0].id as string;
const doctors = [...users.values()].filter((u) => u.role === "Doctor");
const nurseAll = [...users.values()].filter((u) => u.role === "Nurse");
const allClinics = await q("SELECT c.id, c.name, h.name AS hotel FROM clinics c JOIN hotels h ON h.id = c.hotel_id WHERE c.deleted_at IS NULL ORDER BY c.id");
const limited = await q("SELECT a.user_id, c.clinic_id FROM user_access_roles a JOIN user_access_role_clinics c ON c.assignment_id = a.id WHERE NOT a.all_clinics");
const unlimited = new Set((await q("SELECT user_id FROM user_access_roles WHERE all_clinics")).map((r) => r.user_id));
const staffFor = (list: any[], clinic: string) => list.filter((n) => unlimited.has(n.id) || limited.some((l) => l.user_id === n.id && l.clinic_id === clinic));
const nursesFor = (clinic: string) => staffFor(nurseAll, clinic);
const doctorsFor = (clinic: string) => staffFor(doctors, clinic);
const clinics = allClinics.filter((c) => nursesFor(c.id).length && doctorsFor(c.id).length);
if (!clinics.length) throw new Error("No clinic has both a doctor and a nurse");
const services = new Map((await q("SELECT id, code, name, unit, category, unit_price_eur::float8 AS price, charge_once_per_plan AS once FROM medical_services WHERE deleted_at IS NULL")).map((s) => [s.code, s]));
const serviceById = new Map([...services.values()].map((s) => [s.id, s]));
const medications = await q("SELECT id, name, strength, dosage_form FROM medications WHERE deleted_at IS NULL");
const routeLinks = await q("SELECT r.medication_id, r.route, x.service_id FROM medication_routes r JOIN medication_route_services x ON x.medication_route_id = r.id");
const labs = await q("SELECT id, name FROM labs WHERE deleted_at IS NULL AND is_active");
const hospitals = await q("SELECT id, name FROM hospitals WHERE deleted_at IS NULL AND is_active");
const rates = Object.fromEntries((await q("SELECT DISTINCT ON (currency) currency, rate::float8 AS rate FROM exchange_rates ORDER BY currency, created_at DESC")).map((r) => [r.currency, r.rate]));
for (const s of scenarios) { for (const c of [...(s.inv ?? []), ...(s.procs ?? []).map((p) => p.c)]) if (c !== "OXY" && !services.has(c)) throw new Error(`Unknown service ${c}`); for (const m of [...(s.meds ?? []), ...(s.second ?? [])]) med(m); }
function med(m: Med) { const found = medications.find((x) => x.name === m.m && (m.s == null || x.strength === m.s)); if (!found) throw new Error(`Unknown medication ${m.m} ${m.s}`); if (!routeLinks.some((r) => r.medication_id === found.id && r.route === m.r)) throw new Error(`No route ${m.r} for ${m.m}`); return found; }

if (!labs.length || !hospitals.length) throw new Error("Add at least one active lab and one active hospital in the app first");

/* ── API calls ── */
let calls = 0;
async function call(userId: string, method: string, url: string, body?: unknown, file?: { name: string; data: Buffer; fields?: Record<string, string> }) {
  clock += 1000; await pool.query("UPDATE seedclock.clock SET t = $1", [new RealDate(clock).toISOString()]);
  const u = users.get(userId)!; const token = app.jwt.sign({ sub: u.id, type: u.type, role: u.role } as any, { expiresIn: "12h" });
  const headers: Record<string, string> = { authorization: `Bearer ${token}` }; let payload: any = body;
  if (file) { const b = `----demo${randomUUID()}`; headers["content-type"] = `multipart/form-data; boundary=${b}`; const head = Object.entries(file.fields ?? {}).map(([k, v]) => `--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`).join(""); payload = Buffer.concat([Buffer.from(`${head}--${b}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: application/pdf\r\n\r\n`), file.data, Buffer.from(`\r\n--${b}--\r\n`)]); }
  const res = await app.inject({ method: method as any, url, headers, payload }); calls += 1;
  if (res.statusCode >= 300) throw new Error(`${method} ${url} → ${res.statusCode} ${res.body.slice(0, 300)}`);
  await idle(); flushActivity(); await idle();
  return res.body ? JSON.parse(res.body) : null;
}

/* ── events ── */
const MIN = 60_000, DAY = 86_400_000;
type Ev = { at: number; label: string; run: () => Promise<void>; ctx: Visit };
type Pat = { p: Person; id?: string; mrn?: string; allergies: { name: string; reaction?: string }[]; meds: { name: string }[]; history: string[]; hotelIn: string; hotelOut: string; room: string; clinic: any; nurse: any; insured: boolean };
type Visit = { pat: Pat; sc: Scenario; follow: boolean; id?: string; number?: string; doctor: any; nurse: any; clinic: any; invoice?: any; dead?: boolean; v: number; arrive: number; svc: string; vit?: any; inv: any[]; n: number };
const events: Ev[] = []; let order = 0;
const iso = (t: number) => new RealDate(t).toISOString(); const ymd = (t: number) => iso(t).slice(0, 10);
const cairo = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hourCycle: "h23" });
const localHour = (t: number) => Number(cairo.format(new RealDate(t)));
function atLocal(day: number, hour: number, minute: number) { const t = RealDate.UTC(new RealDate(day).getUTCFullYear(), new RealDate(day).getUTCMonth(), new RealDate(day).getUTCDate(), hour, minute); return t - ((localHour(t) - hour + 24) % 24) * 3_600_000; }
const say = (s: string, p: Person, d: number) => s.replaceAll("{d}", String(d)).replaceAll("{He}", p.gender === "male" ? "He" : "She").replaceAll("{he}", p.gender === "male" ? "he" : "she").replaceAll("{his}", p.gender === "male" ? "his" : "her").replaceAll("1 days", "1 day");
const at = <T>(xs: T[], i: number) => xs[i % xs.length]!;
const slots = new Set<string>(); let rr = 0;
const clinicW = [9, 12, 8, 7, 9, 22, 15, 18];

function newPatient(sc: Scenario, when: number, clinicArg?: any): Pat {
  const clinic = clinicArg ?? weighted(clinics, (_, i) => clinicW[i] ?? 8);
  const p = makePerson(new RealDate(when), { age: sc.age[0] <= 14 && chance(0.2) ? [sc.age[0], Math.min(16, sc.age[1])] : [Math.max(sc.age[0], 15), sc.age[1]], sex: sc.sex });
  const allergies: Pat["allergies"] = []; const meds: Pat["meds"] = []; const history = [...(sc.hist ?? [])];
  if (chance(0.17)) allergies.push(pick([{ name: "Penicillin", reaction: "Skin rash" }, { name: "Aspirin", reaction: "Wheezing" }, { name: "Peanuts", reaction: "Lip swelling" }, { name: "Shellfish", reaction: "Hives" }, { name: "Latex", reaction: "Contact rash" }, { name: "Sulfonamides", reaction: "Skin rash" }, { name: "Pollen", reaction: "Rhinitis" }].filter((a) => !(sc.pen && a.name === "Penicillin") && !(sc.nsaid && a.name === "Aspirin"))));
  if (sc.key === "anaphylaxis") allergies.splice(0, 9, { name: "Tree nuts", reaction: "Anaphylaxis" });
  const add = (h: string, m: string[]) => { if (!history.includes(h)) history.push(h); for (const x of m) if (!meds.some((y) => y.name === x)) meds.push({ name: x }); };
  if (history.includes("hypertension") || (p.age > 48 && chance(0.34))) add("hypertension", [pick(["Ramipril 5 mg", "Amlodipine 5 mg", "Bisoprolol 5 mg", "Losartan 50 mg"])]);
  if (history.includes("diabetes_mellitus") || (p.age > 52 && chance(0.14))) add("diabetes_mellitus", ["Metformin 1000 mg", ...(sc.key === "diabetes" ? ["Gliclazide 60 mg"] : [])]);
  if (history.includes("asthma") || chance(0.05)) add("asthma", ["Salbutamol inhaler 100 mcg", ...(chance(0.5) ? ["Budesonide/formoterol inhaler"] : [])]);
  if (p.gender === "female" && p.age > 30 && chance(0.1)) add("hypothyroidism", ["Levothyroxine 75 mcg"]);
  if (p.age > 60 && chance(0.12)) add("cardiac_disease", ["Atorvastatin 20 mg", "Aspirin 75 mg"]);
  if (p.age > 58 && chance(0.06)) add("copd", ["Tiotropium inhaler"]);
  const stayBefore = between(1, 6), stayAfter = between(3, 9);
  return { p, allergies: allergies.filter(Boolean), meds, history, hotelIn: ymd(when - stayBefore * DAY), hotelOut: ymd(when + stayAfter * DAY), room: `${between(1, 9)}${String(between(1, 48)).padStart(2, "0")}`, clinic, nurse: pick(nursesFor(clinic.id)), insured: chance(0.3) };
}
const subject = (v: Visit): Subject => ({ name: v.pat.p.name, birthdate: v.pat.p.birthdate, gender: v.pat.p.gender === "male" ? "Male" : "Female", nationality: v.pat.p.nationality, passport: v.pat.p.passport, phone: v.pat.p.phone, email: v.pat.p.email, address: v.pat.p.address, mrn: v.pat.mrn, visit: v.number, hotel: v.clinic.hotel, room: v.pat.room, clinic: v.clinic.name, companion: v.pat.p.companion ? `${v.pat.p.companion.name} (${v.pat.p.companion.rel})` : undefined, day: ymd(clock) });
const signer = (p: Person) => (p.age < 18 && p.companion ? p.companion.name : p.name);
function makeVisit(pat: Pat, sc: Scenario, arrive: number, follow = false): Visit {
  const h = localHour(arrive), out = h < 9 || h >= 21;
  const svc = follow ? (chance(0.75) ? "YAR-CONS-007" : "YAR-CONS-008") : out ? (chance(0.6) ? "YAR-CONS-003" : "YAR-CONS-005") : weighted(["YAR-CONS-002", "YAR-CONS-001", "YAR-CONS-004", "YAR-CONS-006"], (_, i) => [56, 18, 20, 6][i]!);
  rr += 1;
  return { pat, sc, follow, doctor: at(doctorsFor(pat.clinic.id), rr), nurse: pat.nurse, clinic: pat.clinic, v: between(0, 5), arrive, svc, inv: [], n: between(2, 4) };
}

/* ── one visit, as a list of steps ── */
type Opt = { cut?: string; hold?: number; inv?: boolean; mon?: boolean; end?: "refer" | "cancelInv" | "leftWait" | "leftTriage"; appt?: { slot: number; booked: number; resched?: boolean }; bill?: string; second?: boolean; invoiceWith?: Visit; draft?: boolean };
function plan(v: Visit, o: Opt = {}) {
  const sc = v.sc, p = v.pat.p, child = p.age < 14; const steps: { off: number; label: string; run: () => Promise<void> }[] = [];
  const add = (off: number, label: string, run: () => Promise<void>) => steps.push({ off, label, run });
  const uPat = () => `/api/patients/${v.pat.id}/visits/${v.id}`; const nurse = () => v.nurse.id as string, doc = () => v.doctor.id as string;
  const contact = { preferred_contact_method: weighted(["whatsapp", "phone", "email"], (_, i) => [6, 3, 1][i]!), emergency_contact_name: p.companion?.name ?? "", emergency_contact_phone: p.companion?.phone ?? "", emergency_contact_relationship: p.companion?.rel ?? "", hotel_checkin_date: v.pat.hotelIn, hotel_checkout_date: v.pat.hotelOut, hotel_room_no: v.pat.room };
  const patient = { name: p.name, birthdate: p.birthdate, nationality: p.nationality, gender: p.gender, email: p.email, phone_number: p.phone, alternative_phone_number: p.alt ?? "", home_address: p.address };
  const uploadForms = (who: string) => async () => { const s = subject(v); await call(who, "POST", `${uPat()}/documents/patient_personal_information_form`, undefined, { name: `personal-information-${v.number}.pdf`, data: await personalForm(s, signer(p)) }); await call(who, "POST", `${uPat()}/documents/gdpr_form`, undefined, { name: `gdpr-consent-${v.number}.pdf`, data: await gdprForm(s, signer(p)) }); };
  if (o.appt) {
    const a = o.appt, rel = (t: number) => (t - v.arrive) / MIN;
    add(rel(a.booked), "book", async () => { const first = a.resched ? a.slot - 2 * DAY - 90 * MIN : a.slot; const r = await call(ADMIN, "POST", "/api/appointments", { ...(v.pat.id ? { patient_id: v.pat.id } : { patient: { name: p.name, birthdate: p.birthdate, nationality: p.nationality, gender: p.gender, identity_number: p.passport, phone_number: p.phone, email: p.email } }), clinic_id: v.clinic.id, assigned_doctor_id: doc(), professional_service_id: services.get(v.svc).id, scheduled_at: iso(Math.max(first, a.booked + 60 * MIN - ((a.booked + 60 * MIN) % (30 * MIN)) + 30 * MIN)), appointment_notify: chance(0.7) }); v.id = r.id; v.number = r.visit_number; v.pat.id ??= r.patient_id; v.pat.mrn ??= r.patient_mrn; });
    if (a.resched) add(rel(a.booked) + between(30, 300), "resched", async () => { await call(ADMIN, "POST", `/api/appointments/${v.id}/reschedule`, { scheduled_at: iso(a.slot) }); });
    add(-3, "docs", uploadForms(ADMIN));
    add(0, "checkin", async () => { await call(ADMIN, "POST", `/api/appointments/${v.id}/check-in`, { passport_number: p.passport, ...contact, patient: { phone_number: p.phone, alternative_phone_number: p.alt ?? "", email: p.email, home_address: p.address } }); });
  } else {
    add(0, "register", async () => { const r = await call(nurse(), "POST", "/api/patients/register", { identity_number: p.passport, ...(v.pat.id ? { patient_id: v.pat.id, patient_contact: { email: p.email, phone_number: p.phone } } : { patient }), visit: { passport_number: p.passport, ...contact, clinic_id: v.clinic.id, visit_type: v.follow ? "follow-up" : "new", professional_service_id: services.get(v.svc).id } }); v.id = r.visit.id; v.number = r.visit.visit_number; v.pat.id = r.patient.id; v.pat.mrn = r.patient.mrn; });
    add(1, "docs", uploadForms(v.nurse.id));
  }
  if (!v.follow && !o.cut) {
    const addDoc = (off: number, type: string, title: string, level: string, make: () => Promise<Buffer>, note = "", source = "upload") => add(off, "doc", async () => { await call(nurse(), "POST", `/api/visits/by-number/${v.number}/documents`, undefined, { name: `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${v.pat.mrn}.pdf`, data: await make(), fields: { document_type: type, title, note, visit_level: level, source } }); });
    if (chance(0.3)) addDoc(2, "identification", "Passport copy", "false", () => simpleDoc("Passport copy", p.nationality, subject(v), [["Document type", "Passport"], ["Passport no.", p.passport]], [["Note", "Copy checked against the original at registration."]]), "", "scan");
    if (v.pat.insured) addDoc(3, "insurance", "Travel insurance card", "false", () => simpleDoc("Travel insurance card", "Travel insurance", subject(v), [["Policy number", `TI-${between(100000, 999999)}`], ["Valid until", v.pat.hotelOut]], [["Cover", "Outpatient and emergency medical treatment abroad up to EUR 100,000. Excess EUR 50 per claim."]]), pick(["", "Guarantee of payment requested", "Patient pays and claims later"]), "scan");
    if (chance(0.1)) add(4, "voucher", async () => { await call(nurse(), "POST", `${uPat()}/documents/travel_voucher`, undefined, { name: `travel-voucher-${v.number}.pdf`, data: await simpleDoc("Travel voucher", "Hotel reservation", subject(v), [["Hotel", v.clinic.hotel], ["Room", v.pat.room], ["Check-in", v.pat.hotelIn], ["Check-out", v.pat.hotelOut]], [["Board", "All inclusive"]]) }); });
    if (chance(0.07)) addDoc(5, "medical_records", "Medication list from home", "false", () => simpleDoc("Medication list", "Family practice", subject(v), [], [["Current medication", v.pat.meds.map((m) => m.name).join(", ") || "None"], ["Allergies", v.pat.allergies.map((a) => a.name).join(", ") || "No known allergies"]]), "Brought by the patient");
  }
  let t = sc.tri === "emergency" ? between(1, 4) : between(6, 24); t = Math.max(t, 2);
  if (o.end === "leftWait") { add(between(35, 70), "left", async () => { await call(ADMIN, "POST", `${uPat()}/left`); }); return emit(v, steps, o); }
  const d = between(1, 4); const R = (r: [number, number]) => between(r[0], r[1]);
  const day = () => { const adj = child ? 16 : 0; return { temperature_c: v.follow ? real(36.4, 37, 1) : real(sc.t[0], sc.t[1], 1), pulse: (v.follow ? between(66, 84) : R(sc.hr)) + adj, respiratory_rate: (v.follow ? between(14, 17) : R(sc.rr)) + (child ? 3 : 0), spo2: v.follow ? between(97, 99) : R(sc.o2), blood_pressure: v.follow ? `${between(112, 130)}/${between(70, 82)}` : `${R(sc.sys) - adj}/${R(sc.dia) - (child ? 8 : 0)}` }; };
  v.vit = day(); const cc = v.follow ? `Follow-up: ${sc.key.replace(/-/g, " ")}` : say(at(sc.cc, v.v), p, d);
  const ccText = v.follow ? `Follow-up visit. ${sc.fu}` : cc;
  const tri = { chief_complaint: ccText, ...v.vit, allergies: v.pat.allergies, medications: v.pat.meds, relevant_history: v.pat.history, relevant_history_items: [], initial_assessment: v.follow ? "Stable, came for the planned review." : at(sc.assess, v.v), initial_procedure: v.follow ? "" : (child ? (sc.firstAid ?? "").replace(/ 1 g/, " 15 mg/kg").replace("0.5 mg", "0.15 mg") : sc.firstAid ?? ""), triage_category: v.follow ? "normal" : sc.tri };
  add(t, "triageStart", async () => { await call(nurse(), "POST", `${uPat()}/triage/start`); });
  if (o.draft || o.cut === "triageDraft") add(t + 2, "triageDraft", async () => { await call(nurse(), "PUT", `${uPat()}/triage`, { ...tri, initial_assessment: "", triage_category: null, assigned_doctor_id: null }); });
  t += between(4, 9);
  if (o.end === "leftTriage") { add(t, "left", async () => { await call(nurse(), "POST", `${uPat()}/triage/left`, { ...tri, initial_assessment: "Patient decided to leave before seeing the doctor. Advised to return if symptoms get worse." }); }); return emit(v, steps, o); }
  add(t, "triageDone", async () => { await call(nurse(), "POST", `${uPat()}/triage/complete`, { ...tri, assigned_doctor_id: doc() }); });
  t += sc.tri === "emergency" ? between(1, 4) : sc.tri === "urgent" ? between(4, 14) : between(8, 28);
  add(t, "consult", async () => { await call(doc(), "GET", `/api/doctor-cases/${v.id}/encounter`); });

  /* encounter content */
  let meds: Med[] = v.follow ? (sc.pen ? (sc.meds ?? []).filter((m) => /Ceftriaxone|Unictam/.test(m.m)) : []) : [...(sc.meds ?? [])];
  if (child) meds = meds.flatMap((m) => m.m === "Ringer" ? [{ ...m, d: 250, hrs: 1 }] : /Ondansetron/.test(m.m) ? [{ ...m, d: 2 }] : m.m === "Ceftriaxone" ? [{ ...m, s: "0.5 g", d: 0.5 }] : /Swabivent|Pulmicort/.test(m.m) ? [m] : m.m === "Hydrocortisone" ? [{ ...m, d: 50 }] : []);
  if (!v.follow && sc.key === "gastro" && o.mon !== true && !o.cut && chance(0.35)) meds = meds.filter((m) => m.r !== "IV Infusion / Drip");
  let refer = o.end === "refer";
  const directRefer = refer && (sc.key === "appendicitis" || chance(0.45)) && !o.inv && !o.mon;
  const wantInv = !v.follow && !directRefer && (sc.inv?.length ?? 0) > 0 && (o.inv ?? chance(sc.invP ?? 0));
  const wantMon = !v.follow && !directRefer && (o.mon ?? chance(sc.monP ?? 0)); const hours = pick([1.5, 2, 2, 3]);
  const codes = wantInv ? sc.inv!.filter((_, i) => i < 2 || sc.invP === 1 || chance(0.6)) : [];
  v.inv = codes.map((c) => { const s = services.get(c); return { id: randomUUID(), service_id: s.id, name: s.name, code: s.code, unit: s.unit, price: s.price, priority: sc.pr === "emergency" ? "emergency" : sc.pr === "urgent" && chance(0.6) ? "urgent" : "normal" }; });
  const drip = meds.findIndex((m) => m.r === "IV Infusion / Drip"); const medOrders = meds.map((m, i) => medOrder(m, wantMon && i === drip ? hours : 0));
  const staff = { id: v.doctor.id, name: v.doctor.name };
  let procs = v.follow ? (["coral", "sunburn", "abscess"].includes(sc.key) ? [{ c: "YRN-INT-067", q: 1, site: "Wound", steps: "Old dressing removed, wound cleaned with saline, new sterile dressing.", out: "Healing well, no infection." }] : []) : [...(sc.procs ?? [])];
  const procOrders = procs.map((x) => { const s = services.get(x.c === "OXY" ? "YRN-MP-008" : x.c); const details = x.c === "OXY" ? { delivery_method: "Nasal cannula", flow_rate: between(2, 4), oxygen_hours: 1 } : x.site ? { ...(x.q ? { quantity: x.q } : {}), performed_by: staff, assistant: { id: v.nurse.id, name: v.nurse.name }, anatomical_site: x.site, steps: x.steps, findings: x.out, complications: "None" } : {}; return { id: randomUUID(), procedure_id: s.id, name: s.name, code: s.code, unit: s.unit, price: s.price, quantity: x.q ?? 1, notes: "", linked_medication_order_id: null, billing_scope: "order", details }; });
  if (wantMon && drip < 0) { const s = services.get("YRN-MP-006"); procOrders.push({ id: randomUUID(), procedure_id: s.id, name: s.name, code: s.code, unit: s.unit, price: s.price, quantity: hours, notes: "Vital signs every 30 minutes", linked_medication_order_id: null, billing_scope: "order", details: {} }); }
  const historyText = v.pat.history.length ? v.pat.history.map((h) => ({ hypertension: "Hypertension", diabetes_mellitus: "Type 2 diabetes mellitus", asthma: "Bronchial asthma", hypothyroidism: "Hypothyroidism", cardiac_disease: "Ischaemic heart disease", copd: "COPD" } as any)[h]).join(", ") + ", on regular treatment." + (chance(0.3) ? " Appendectomy in childhood." : "") : pick(["No chronic illness. No previous surgery.", "Previously healthy.", "No chronic illness. Appendectomy many years ago.", "No known medical problems. Non-smoker."]);
  const body = () => ({
    chief_complaint: ccText, history_of_present_illness: v.follow ? `Planned follow-up. ${sc.fu}. No new complaints.` : say(at(sc.hpi, v.v), p, d), past_history: historyText,
    medication_allergy_history: [v.pat.meds.length ? `Regular medication: ${v.pat.meds.map((m) => m.name).join(", ")}.` : "No regular medication.", v.pat.allergies.length ? `Allergic to ${v.pat.allergies.map((a) => `${a.name} (${a.reaction})`).join(", ")}.` : "No known drug allergies."].join(" "),
    ...v.vit, pain_score: v.follow ? between(0, 2) : R(sc.pain), vitals_recorded_at: iso(clock - 4 * MIN),
    examination: { general_appearance: v.follow ? "well" : sc.look ?? "well", consciousness: "alert", nutrition: weighted(["normal", "overweight", "obese"], (_, i) => [7, 2, 0.6][i]!), hydration: v.follow ? "adequate" : sc.hyd ?? "adequate", findings: v.follow ? `${sc.fu}. General condition good, vital signs normal.` : at(sc.exam, v.v), notes: {} },
    provisional_diagnoses: (v.follow ? sc.dx.slice(0, 1) : sc.dx).map((code) => ({ id: randomUUID(), code, title: code, source: "icd11" })), provisional_diagnosis: "", case_priority: v.follow ? "stable" : sc.pr, investigations: v.inv,
    management_plan: v.follow ? "Continue the same treatment, no further visit needed unless symptoms return." : child ? "Weight-adjusted treatment. Oral fluids and paracetamol syrup 15 mg/kg every 6 hours if needed. Parents informed about warning signs." : sc.plan, allergies: v.pat.allergies, medications: v.pat.meds, medication_orders: medOrders, procedure_orders: procOrders,
    patient_advices: (v.follow ? ["Return if symptoms come back", "Keep this report for your doctor at home"] : sc.advice).map((text) => ({ id: randomUUID(), text })),
  });
  if (o.draft || o.cut === "draft") add(t + 5, "draft", async () => { const b = body(); await call(doc(), "PUT", `/api/doctor-cases/${v.id}/encounter`, { ...b, medication_orders: [], procedure_orders: [], patient_advices: [], investigations: [], management_plan: "" }); });
  t += between(9, 20); const finish = t; const send = v.inv.length > 0 || wantMon; const hospital = pick(hospitals);
  add(t, "finish", async () => { await call(doc(), "POST", `/api/doctor-cases/${v.id}/encounter/finish`, { ...body(), outcome: directRefer ? "refer" : send ? "send" : "complete", assigned_nurse_id: send ? v.nurse.id : null, referred_hospital_id: directRefer ? hospital.id : null, referral_note: directRefer ? sc.refer!.note : "" }); });
  if (refer && !directRefer && !send) { refer = false; }
  const nursing = send; let invEnd = t, careEnd = t;
  if (v.inv.length) {
    const lab = pick(labs); const hasLab = v.inv.some((i) => serviceById.get(i.service_id).category === "Laboratory"); let k = t + between(3, 8);
    if (hasLab) add(k, "collect", async () => { await call(nurse(), "POST", `/api/visits/${v.id}/investigations/collect`); });
    k += between(5, 14); add(k, "send", async () => { await call(nurse(), "POST", `/api/visits/${v.id}/investigations/send`, { lab_id: lab.id }); });
    const collected = k - 6;
    if (o.end === "cancelInv") { k += between(50, 110); add(k, "end", async () => closeVisit(v, "complete", "Patient is leaving for the airport and cannot wait for the results")); return finishBilling(k); }
    v.inv.forEach((item, i) => { k += i === 0 ? between(45, 120) : between(6, 30); add(k, `result${i + 1}`, async () => { const s = serviceById.get(item.service_id); await call(ADMIN, "POST", `/api/investigations/${item.id}/result`, undefined, { name: `${item.code}-${v.number}.pdf`, data: await resultPdf(lab.name, subject(v), { ...item, category: s.category }, sc, `R-${between(10000, 99999)}`, v.doctor.name, iso(v.arrive + collected * MIN).slice(0, 16).replace("T", " ")) }); }); });
    steps[steps.length - 1]!.label = "ready"; invEnd = k;
  }
  if (nursing) { let k = t + between(2, 5); add(k, "planStart", async () => { await call(nurse(), "POST", `${uPat()}/nursing-plan/start`, { position: 1 }); });
    if (wantMon) {
      let f = 0; const last = { id: "" }; const better = () => { f += 1; const m = (a: number, b: number) => a + (b - a) * Math.min(1, f * 0.4); const [sy, di] = v.vit.blood_pressure.split("/").map(Number); return { temperature_c: Number(m(v.vit.temperature_c, 36.8).toFixed(1)), pulse: Math.round(m(v.vit.pulse, 78)), respiratory_rate: Math.round(m(v.vit.respiratory_rate, 15)), spo2: Math.min(99, Math.round(m(v.vit.spo2, 98))), blood_pressure: `${Math.round(m(sy, 120))}/${Math.round(m(di, 76))}` }; };
      const notes = ["Feels a little better, IV running well.", "Resting, pain reduced. Drinking small amounts.", "Comfortable, no new complaints.", "Walked to the toilet without dizziness."];
      const obs = (label: string, i: number) => add(k, label, async () => { const r = await call(nurse(), "POST", `${uPat()}/monitoring`, { ...better(), notes: at(notes, i) }); last.id = r.observation.id; });
      const view = () => call(doc(), "POST", `/api/doctor-cases/${v.id}/monitoring/viewed`);
      k += between(22, 35); obs("obs1", 0);
      k += between(4, 10); const second = !child && (sc.second?.length ?? 0) > 0 && (o.second ?? chance(0.35));
      if (second) { add(k, "plan2", async () => { await view(); const orders = sc.second!.map((m) => medOrder(m, 0)); await call(doc(), "POST", `${uPat()}/monitoring/assessment`, { observation_id: last.id, status: "needs_review", clinical_assessment: "Partial improvement only. Add a second treatment and repeat the vital signs in 30 minutes.", medication_orders: orders, procedure_orders: orders.flatMap(linked) }); }); k += between(3, 7); add(k, "plan2Start", async () => { await call(nurse(), "POST", `${uPat()}/monitoring/doctor-notes/viewed`); await call(nurse(), "POST", `${uPat()}/nursing-plan/start`, { position: 2 }); }); }
      else add(k, "note1", async () => { await view(); await call(doc(), "POST", `${uPat()}/monitoring/note`, { doctor_assessment: "stable", clinical_assessment: "Improving. Continue the current plan and repeat the vital signs in 30 minutes." }); });
      k += between(25, 38); obs("obs2", 1); if (hours > 2) { k += between(25, 35); obs("obs3", 2); }
      k += between(5, 12); add(k, "monDone", async () => { await view(); await call(doc(), "POST", `${uPat()}/monitoring/complete`, { doctor_assessment: refer ? "needs_review" : "stable", clinical_assessment: refer ? "Needs hospital care for further assessment." : "Vital signs normal, tolerating fluids. Fit for discharge with advice." }); });
    }
    careEnd = k; }
  if (send) { const k = Math.max(invEnd, careEnd) + between(6, 22); t = k; add(k, "end", async () => { if (refer) return closeVisit(v, "refer", "", hospital, sc.refer!.note); if (wantMon) await call(doc(), "POST", `${uPat()}/monitoring/end-encounter`); else await closeVisit(v, "complete"); }); }
  if (refer || directRefer) add(t + 6, "doc", async () => { await call(doc(), "GET", `/api/visits/by-number/${v.number}`); await call(nurse(), "POST", `/api/visits/by-number/${v.number}/documents`, undefined, { name: `referral-letter-${v.number}.pdf`, data: await simpleDoc("Hospital referral letter", "Yaren Health", { ...subject(v) }, [["Referred to", hospital.name], ["Referring doctor", v.doctor.name]], [["Reason for referral", sc.refer!.note], ["History", say(at(sc.hpi, v.v), p, d)], ["Examination", at(sc.exam, v.v)], ["Treatment given", sc.plan]], v.doctor.name), fields: { document_type: "referral", title: `Referral letter to ${hospital.name}`, visit_level: "true" } }); });
  if (!o.cut && chance(0.04)) add(t + between(90, 900), "report", async () => { const b = body(); await call(doc(), "POST", `/api/visits/by-number/${v.number}/report`, { content: { chief_complaint: b.chief_complaint, history_of_present_illness: b.history_of_present_illness, past_history: b.past_history, examination: b.examination.findings, diagnosis: `${sc.dx[0]} (final diagnosis)`, management_plan: `${b.management_plan} Patient is advised to follow up with their family doctor at home.` }, change_note: pick(["Insurance asked for follow-up advice", "Added advice for the doctor at home", "Wording corrected at the patient's request"]) }); });
  return finishBilling(t);

  function finishBilling(end: number) {
    if (chance(0.08) && !o.cut) add(end + 3, "satisfaction", async () => { await call(nurse(), "POST", `${uPat()}/documents/patient_satisfaction_form`, undefined, { name: `satisfaction-${v.number}.pdf`, data: await simpleDoc("Patient satisfaction form", "Yaren Health", subject(v), [["Overall rating", pick(["Excellent", "Very good", "Good"])], ["Waiting time", pick(["Very good", "Good", "Fair"])]], [["Comment", pick(["Friendly team and quick help.", "The doctor explained everything clearly.", "Very professional, thank you.", "A little waiting, but excellent care."])]], signer(p)) }); });
    if (o.bill !== "none") billing(v, end + between(4, 14), o, add, refer || directRefer);
    return emit(v, steps, o);
  }
}
async function closeVisit(v: Visit, outcome: "complete" | "refer", reason = "", hospital?: any, note = "") {
  const u = `/api/patients/${v.pat.id}/visits/${v.id}`; const pre = await call(v.doctor.id, "GET", `${u}/close-encounter-preview`);
  const act = (x: any) => (x.allowed_actions.includes("complete") && !reason ? "complete" : x.allowed_actions.includes("complete") && x.position ? "complete" : "cancel");
  await call(v.doctor.id, "POST", `${u}/close-encounter`, { outcome, referral_note: note, referred_hospital_id: hospital?.id ?? null, plan_resolutions: pre.plans.filter((x: any) => x.allowed_actions.length).map((x: any) => ({ position: x.position, action: act(x), reason: act(x) === "cancel" ? "No longer needed" : "" })), monitoring_resolution: pre.monitoring.needs_resolution ? { action: pre.monitoring.allowed_actions[0], reason: "No longer needed" } : null, investigation_resolutions: pre.investigations.map((x: any) => ({ id: x.id, action: x.allowed_actions?.includes("complete") ? "complete" : "cancel" })), investigation_cancellation_reason: reason || "No longer needed" });
}
function medOrder(m: Med, mon: number) {
  const x = med(m); const drip = m.r === "IV Infusion / Drip"; const dose = `${m.d} ${m.u}`, rate = drip ? Number((m.d / m.hrs!).toFixed(2)) : null;
  return { id: randomUUID(), medication_id: x.id, medication: x.name, strength: x.strength, dosage_form: x.dosage_form, route: m.r, dose, dose_value: m.d, dose_unit: m.u, frequency: m.f ?? "Once", duration: m.days ? `${m.days} days`.replace(/^1 days/, "1 day") : "", duration_value: m.days ?? null, duration_unit: m.days ? "days" : "", flow_rate: drip ? `${rate} mL/hr` : "", flow_rate_value: rate, flow_rate_unit: drip ? "mL/hr" : "", diluent_medication_id: null, diluent_volume_value: null, infusion_duration_value: drip ? m.hrs! : null, infusion_input: "duration", infusion_duration_unit: "hours", monitoring_duration_value: drip ? mon : null, monitoring_duration_unit: drip ? "hours" : "", instructions: m.note ?? "" };
}
function linked(order: any) { return routeLinks.filter((r) => r.medication_id === order.medication_id && r.route === order.route).map((r) => serviceById.get(r.service_id)).filter((s) => s && !s.once && s.code !== "YRN-MP-006").map((s) => ({ id: randomUUID(), procedure_id: s.id, name: s.name, code: s.code, unit: s.unit, price: s.price, quantity: 1, notes: "", linked_medication_order_id: order.id, billing_scope: "order", details: {} })); }

/* ── billing ── */
function billing(v: Visit, start: number, o: Opt, add: (off: number, label: string, run: () => Promise<void>) => void, referred: boolean) {
  const p = v.pat.p; const age = (NOW - v.arrive) / DAY;
  const mode = o.bill ?? weighted(["paid", "split", "partial", "unpaid", "draft", "settled", "reissued", "payvoid", "pending"], (_, i) => (age > 14 ? [68, 14, 3, 2, 0, 6, 3, 3, 1] : [56, 12, 10, 9, 4, 2, 3, 2, 2])[i]!);
  const inv = () => v.invoice; const upd = (r: any) => { v.invoice = { ...r, added: undefined }; };
  const methodFor = (cur: string) => cur === "EGP" ? "cash" : weighted(["credit_card", "cash", "debit_card", "online"], (_, i) => [55, 25, 14, 6][i]!);
  const pay = async (eurTarget: number, cur: string, method?: string) => { const m = method ?? methodFor(cur); const rate = cur === "EUR" ? 1 : rates[cur]!; let amount = Math.round(eurTarget * rate * 100) / 100; const toEur = (a: number) => Math.round((a / rate) * 100) / 100; if (toEur(amount) < eurTarget) amount = Math.ceil(eurTarget * rate * 100) / 100; if (cur === "EGP") amount = Math.ceil(eurTarget * rate); while (toEur(amount) > inv().outstanding + 0.01) amount = Math.round((amount - 0.01) * 100) / 100; upd(await call(ADMIN, "POST", `/api/invoices/${inv().id}/payments`, { amount, currency: cur, method: m, reference: m === "cash" ? "" : m === "bank_transfer" ? `TRF-${between(100000, 999999)}` : `AUTH ${between(100000, 999999)}`, note: "" })); };
  const currency = chance(0.6) ? p.pay : weighted(["EUR", "USD", "EGP", "GBP"], (_, i) => [60, 12, 22, 6][i]!);
  add(start, "invoice", async () => {
    upd(await call(ADMIN, "POST", `/api/visits/by-number/${v.number}/invoice`, { visit_ids: o.invoiceWith?.id ? [o.invoiceWith.id] : [] }));
    const line = (body: unknown) => call(ADMIN, "POST", `/api/invoices/${inv().id}/lines`, body).then(upd);
    if (chance(0.16)) await line({ source: "catalog", service_id: services.get("YAR-ADMIN-001").id, quantity: 1 });
    if (referred) await line({ source: "catalog", service_id: services.get("YAR-COORD-002").id, quantity: 1 });
    if (referred && chance(0.5)) await line({ source: "catalog", service_id: services.get("YAR-COORD-001").id, quantity: 1 });
    if (chance(0.05)) await line({ source: "custom", description: pick(["Taxi transfer to the clinic", "Take-home medication pack", "Elbow crutches (rental)", "Extra dressing materials"]), unit_price: between(8, 35), quantity: 1, category: "procedures" });
    const rows = inv().lines.filter((l: any) => !l.excluded && l.category !== "professional" && l.unit_price > 0);
    if (rows.length > 2 && chance(0.07)) upd(await call(ADMIN, "PATCH", `/api/invoices/${inv().id}/lines/${rows[0].id}`, { excluded: true, exclusion_note: pick(["Courtesy – hotel guest programme", "Not given, patient declined"]) }));
    else if (rows.length && chance(0.07)) upd(await call(ADMIN, "PATCH", `/api/invoices/${inv().id}/lines/${rows[rows.length - 1].id}`, { unit_price: Math.round(rows[rows.length - 1].unit_price * 0.8 * 100) / 100 }));
  });
  if (mode === "draft") return;
  add(start + 3, "issue", async () => { upd(await call(ADMIN, "POST", `/api/invoices/${inv().id}/issue`)); });
  if (v.pat.insured && chance(0.5)) add(start + 5, "attach", async () => { upd(await call(ADMIN, "POST", `/api/invoices/${inv().id}/attachments`, undefined, { name: `guarantee-of-payment-${inv().invoice_number}.pdf`, data: await simpleDoc("Guarantee of payment", "Travel insurance", subject(v), [["Invoice", inv().invoice_number], ["Reference", `GOP-${between(10000, 99999)}`]], [["Confirmation", `We guarantee payment of the medical costs on invoice ${inv().invoice_number}, up to EUR ${Math.ceil(inv().total)}.00.`]]), fields: { note: "Received by email from the insurer" } })); });
  if (mode === "unpaid") return;
  if (mode === "pending") { add(start + 6, "pending", async () => { const s = await q("SELECT status FROM patient_visits WHERE id = $1", [v.id]); if (s[0].status === "encounter_complete") await call(ADMIN, "POST", `/api/patients/${v.pat.id}/visits/${v.id}/pending-payment`); }); return; }
  const f = start + between(5, 15);
  if (mode === "reissued") { add(f, "void", async () => { await call(ADMIN, "POST", `/api/invoices/${inv().id}/void`, { reason: pick(["Issued with the wrong visit type", "Patient asked for corrected details for the insurer", "Duplicate item on the invoice"]) }); upd(await call(ADMIN, "POST", `/api/visits/by-number/${v.number}/invoice`, { visit_ids: o.invoiceWith?.id ? [o.invoiceWith.id] : [] })); upd(await call(ADMIN, "POST", `/api/invoices/${inv().id}/issue`)); }); add(f + 6, "pay", () => pay(inv().outstanding, currency)); return; }
  if (mode === "paid") { const transfer = v.pat.insured && chance(0.35); add(transfer ? f + between(2, 9) * 1440 : f, "pay", () => pay(inv().outstanding, transfer ? "EUR" : currency, transfer ? "bank_transfer" : undefined)); return; }
  if (mode === "split") { const second = weighted(["EUR", "USD", "EGP", "GBP"], (_, i) => [30, 20, 35, 15][i]!); add(f, "pay", () => pay(Math.max(5, Math.round(inv().total * real(0.35, 0.65, 2) / 5) * 5), currency)); add(f + (chance(0.5) ? between(2, 6) : between(1, 3) * 1440), "pay", () => pay(inv().outstanding, second)); return; }
  if (mode === "partial") { add(f, "pay", () => pay(Math.max(5, Math.round(inv().total * real(0.3, 0.7, 2) / 5) * 5), currency)); return; }
  if (mode === "payvoid") { add(f, "pay", () => pay(Math.max(5, Math.floor(inv().total * 0.5)), currency)); add(f + 5, "voidPay", async () => { const x = inv().payments.find((y: any) => y.status === "recorded"); upd(await call(ADMIN, "POST", `/api/invoices/${inv().id}/payments/${x.id}/void`, { reason: pick(["Card payment was declined by the bank", "Entered in the wrong currency", "Wrong amount entered"]) })); }); add(f + 9, "pay", () => pay(inv().outstanding, "EUR", "credit_card")); return; }
  if (mode === "settled") { add(f, "pay", () => pay(Math.max(5, Math.round(inv().total * real(0.7, 0.92, 2))), "EUR")); add(f + between(1, 12) * 1440, "settle", async () => { upd(await call(ADMIN, "POST", `/api/invoices/${inv().id}/settle`, { reason: pick(["Insurer paid the agreed rate, excess waived", "Hotel courtesy discount approved by management", "Patient has left the country, small balance written off"]) })); }); }
}
function emit(v: Visit, steps: { off: number; label: string; run: () => Promise<void> }[], o: Opt) {
  steps.sort((a, b) => a.off - b.off); let list = steps;
  if (o.cut) { const i = steps.findIndex((s) => s.label === o.cut); if (i < 0) throw new Error(`No step ${o.cut} in ${v.sc.key}: ${steps.map((s) => s.label)}`); list = steps.slice(0, i + 1); v.arrive = NOW - (list[i]!.off + (o.hold ?? 5)) * MIN; }
  for (const s of list) { const when = v.arrive + s.off * MIN; if (when < NOW - 5000) events.push({ at: when, label: s.label, run: s.run, ctx: v }); }
  order += 1; return v;
}

/* ── schedule: history, follow-ups, appointments, and today ── */
const month = (t: number) => new RealDate(t).getUTCMonth();
const anyScenario = (when: number) => weighted(scenarios, (s) => s.w * (s.summer && [5, 6, 7, 8].includes(month(when)) ? s.summer : s.summer ? 0.5 : 1));
const today = RealDate.UTC(new RealDate(NOW).getUTCFullYear(), new RealDate(NOW).getUTCMonth(), new RealDate(NOW).getUTCDate());
const arrivalHour = () => weighted([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23], (_, i) => [2, 6, 10, 10, 8, 6, 5, 6, 7, 9, 11, 10, 8, 5, 3, 1][i]!);
const perDay: Record<number, number> = { 5: 2.3, 6: 3, 7: 3.4, 8: 3.1, 9: 3.6, 10: 3.8, 11: 4.6 };
const past: Visit[] = [];
for (let day = RealDate.UTC(2026, 5, 1); day < today; day += DAY) {
  const mean = perDay[month(day)] ?? 3; const n = Math.floor(mean) + (chance(mean % 1) ? 1 : 0) + between(-1, 1);
  for (let i = 0; i < n; i += 1) {
    const when = atLocal(day, arrivalHour(), between(0, 59)); const sc = anyScenario(when); const pat = newPatient(sc, when); const v = makeVisit(pat, sc, when);
    const referNow = Boolean(sc.refer) && chance(sc.refer!.p);
    const end = chance(0.018) ? "leftWait" : chance(0.012) ? "leftTriage" : referNow ? "refer" : chance(0.03) && (sc.invP ?? 0) > 0.4 ? "cancelInv" : undefined;
    const follow = !end && Boolean(sc.fu) && !sc.noFollow && chance(0.3); const fuDay = day + between(1, 3) * DAY; const combined = follow && fuDay < today && chance(0.3);
    plan(v, { end: end as any, ...(end === "cancelInv" ? { inv: true, mon: false } : {}), ...(combined ? { bill: "none" } : {}) }); past.push(v);
    if (follow && fuDay < today) plan(makeVisit(pat, sc, atLocal(fuDay, between(10, 19), between(0, 59)), true), { inv: false, mon: false, ...(combined ? { invoiceWith: v } : {}) });
  }
}
// Guests who came back on a later holiday.
for (const v of past.filter((x) => NOW - x.arrive > 75 * DAY && chance(0.12))) { const when = atLocal(today - between(2, 45) * DAY, arrivalHour(), between(0, 59)); const sc = anyScenario(when); if (v.pat.p.age < Math.max(15, sc.age[0]) || v.pat.p.age > sc.age[1] || (sc.sex && sc.sex !== v.pat.p.gender) || sc.key === "anaphylaxis" || (sc.pen && v.pat.allergies.some((a) => a.name === "Penicillin")) || (sc.nsaid && v.pat.allergies.some((a) => a.name === "Aspirin")) || events.some((e) => e.ctx.pat === v.pat && Math.abs(e.at - when) < 10 * DAY)) continue; const clinic = pick(clinics); const keep = v.pat; const trip = { ...keep, clinic, nurse: pick(nursesFor(clinic.id)), room: `${between(1, 9)}${String(between(1, 48)).padStart(2, "0")}`, hotelIn: ymd(when - 2 * DAY), hotelOut: ymd(when + 6 * DAY) }; Object.defineProperties(trip, { id: { get: () => keep.id, set: (x) => { keep.id = x; } }, mrn: { get: () => keep.mrn, set: (x) => { keep.mrn = x; } } }); plan(makeVisit(trip as Pat, sc, when)); }

const slotFor = (doctor: any, t: number) => { let s = Math.floor(t / (30 * MIN)) * 30 * MIN; while (slots.has(`${doctor.id}|${s}`)) s += 30 * MIN; slots.add(`${doctor.id}|${s}`); return s; };
const calm = scenarios.filter((s) => s.tri === "normal" && s.key !== "coral");
function appointment(slotAt: number, kind: "done" | "no_show" | "cancelled" | "scheduled" | "live", opt: Opt = {}) {
  const sc = pick(calm); const pat = newPatient(sc, slotAt); const v = makeVisit(pat, sc, slotAt); v.svc = weighted(["YAR-CONS-002", "YAR-CONS-006", "YAR-CONS-004"], (_, i) => [60, 25, 15][i]!);
  const slot = slotFor(v.doctor, slotAt); const booked = Math.min(slot, NOW) - between(3, 70) * 60 * MIN - between(1, 59) * MIN; const resched = chance(kind === "scheduled" ? 0.12 : 0.1) && slot - booked > 3 * DAY || (kind === "scheduled" && chance(0.1));
  v.arrive = slot - between(0, 9) * MIN;
  if (kind === "done") return plan(v, { ...opt, appt: { slot, booked, resched } });
  if (kind === "live") return plan(v, { ...opt, hold: Math.max(3, (NOW - v.arrive) / MIN), appt: { slot, booked } });
  // Booked only: cut after booking, then mark what happened to it.
  plan(v, { bill: "none", appt: { slot, booked, resched: resched } });
  for (let i = events.length - 1; i >= 0; i -= 1) if (events[i]!.ctx === v && !["book", "resched"].includes(events[i]!.label)) events.splice(i, 1);
  const after = kind === "no_show" ? slot + between(25, 50) * MIN : kind === "cancelled" ? Math.min(slot, NOW) - between(40, 150) * MIN : 0;
  if (kind !== "scheduled" && after < NOW) events.push({ at: Math.max(after, booked + 320 * MIN < Math.min(slot, NOW) ? booked + 320 * MIN : booked + 10 * MIN), label: kind, ctx: v, run: async () => { await call(ADMIN, "POST", `/api/appointments/${v.id}/${kind === "no_show" ? "no-show" : "cancel"}`); } });
  return v;
}
for (let i = 0; i < 190; i += 1) { const day = today - between(1, 90) * DAY; appointment(day + between(18, 37) * 30 * MIN, weighted(["done", "no_show", "cancelled"] as const, (_, k) => [72, 12, 16][k]!)); }
for (let i = 0; i < 95; i += 1) appointment(today + between(1, 16) * DAY + between(14, 37) * 30 * MIN, chance(0.09) ? "cancelled" : "scheduled");
const utcH = (NOW - today) / 3_600_000;
for (let i = 0; i < 6; i += 1) appointment(today + (6 + rand() * Math.max(1, utcH - 10)) * 3_600_000, "done");
for (let i = 0; i < 3; i += 1) appointment(today + (7 + rand() * Math.max(1, utcH - 9)) * 3_600_000, "no_show");
for (let i = 0; i < 2; i += 1) appointment(today + Math.min(23, utcH + 1 + i) * 3_600_000, "cancelled");
for (let i = 0; i < 6; i += 1) { const s = NOW + 35 * MIN + i * 25 * MIN; if (s < today + 23.5 * 3_600_000) appointment(s, "scheduled"); }
for (let i = 0; i < 4; i += 1) appointment(NOW - between(6, 34) * MIN, "live", { cut: "checkin" });

// Finished earlier today.
for (let i = 0; i < 18; i += 1) { const when = today + (5.5 + rand() * Math.max(1, utcH - 9.5)) * 3_600_000; const sc = anyScenario(when); plan(makeVisit(newPatient(sc, when, clinics[i % clinics.length]), sc, when), sc.refer?.p === 1 ? { end: "refer" } : {}); }
for (const end of ["refer", "refer", "leftWait", "leftTriage"] as const) { const sc = end === "refer" ? pick(scenarios.filter((s) => s.refer)) : anyScenario(NOW); const when = today + (7 + rand() * Math.max(1, utcH - 11)) * 3_600_000; plan(makeVisit(newPatient(sc, when), sc, when), { end }); }

// On the floor right now: [step reached, minutes since, options], spread over clinics, nurses and doctors.
const S = (...keys: string[]) => keys;
const live: [string, number, Opt, string[]][] = [
  ...[3, 7, 11, 16, 21, 28, 36].map((h) => ["docs", h, {}, S("gastro", "uti", "ankle", "bites", "otitis-externa", "migraine", "urti")] as any),
  ["triageStart", 2, {}, S("back-pain")], ["triageStart", 4, {}, S("urticaria")], ["triageDraft", 1, {}, S("tonsillitis")], ["triageDraft", 5, {}, S("gastro")], ["triageDraft", 8, {}, S("epistaxis")],
  ["triageDone", 2, {}, S("renal-colic")], ["triageDone", 4, {}, S("asthma")], ["triageDone", 6, {}, S("gastro")], ["triageDone", 9, {}, S("eye-fb")], ["triageDone", 13, {}, S("conjunctivitis")], ["triageDone", 17, {}, S("coral")], ["triageDone", 24, {}, S("barotrauma")], ["triageDone", 33, {}, S("gastritis")], ["triageDone", 5, {}, S("htn")],
  ["consult", 3, {}, S("abscess")], ["consult", 6, {}, S("bronchitis")], ["consult", 9, {}, S("ankle")], ["draft", 4, {}, S("chest-pain")], ["draft", 7, {}, S("pyelo")], ["draft", 2, {}, S("wrist")], ["draft", 5, {}, S("migraine")],
  ...S("uti", "tonsillitis", "ankle", "dvt", "renal-colic").map((k, i) => ["finish", 2 + i * 3, { inv: true, mon: false }, [k]] as any),
  ...S("uti", "tonsillitis", "gastro", "dvt").map((k, i) => ["collect", 3 + i * 3, { inv: true, mon: false }, [k]] as any),
  ...S("tonsillitis", "cholecystitis", "uti", "abscess", "wrist", "coral-x").filter((k) => k !== "coral-x").map((k, i) => ["send", 12 + i * 13, { inv: true, mon: false }, [k]] as any),
  ...S("dvt", "chest-pain", "cholecystitis", "pyelo").map((k, i) => ["result1", 5 + i * 8, { inv: true, mon: false }, [k]] as any),
  ...S("uti", "renal-colic", "ankle", "pneumonia", "tonsillitis", "dvt").map((k, i) => ["ready", 4 + i * 9, { inv: true, mon: false }, [k]] as any),
  ["finish", 3, { inv: false, mon: true }, S("gastro")], ["finish", 5, { inv: false, mon: true }, S("heat")], ["planStart", 9, { inv: false, mon: true }, S("asthma")], ["planStart", 14, { inv: false, mon: true }, S("gastro")],
  ["obs1", 4, { inv: false, mon: true }, S("anaphylaxis")], ["obs1", 7, { inv: false, mon: true }, S("htn")], ["obs1", 2, { inv: false, mon: true }, S("concussion")], ["note1", 6, { inv: false, mon: true, second: false }, S("gastro")], ["note1", 12, { inv: false, mon: true, second: false }, S("heat")],
  ["plan2", 4, { inv: false, mon: true, second: true }, S("asthma")], ["plan2Start", 8, { inv: false, mon: true, second: true }, S("gastro")],
  ["monDone", 3, { inv: false, mon: true }, S("gastro")], ["monDone", 8, { inv: false, mon: true }, S("heat")], ["monDone", 12, { inv: false, mon: true }, S("diabetes")], ["monDone", 5, { inv: false, mon: true }, S("asthma")],
  ["obs1", 5, { inv: true, mon: true }, S("pneumonia")], ["obs1", 9, { inv: true, mon: true }, S("pyelo")], ["planStart", 1, { inv: true, mon: true }, S("chest-pain")],
];
live.forEach(([cut, hold, opt, keys], i) => { const key = pick(keys); const sc = scenarios.find((s) => s.key === key)!; const pat = newPatient(sc, NOW, clinics[(i * 3) % clinics.length]); if (pat.p.age < 14 && opt.second) { pat.p = makePerson(new RealDate(NOW), { age: [25, 55], sex: sc.sex }); } plan(makeVisit(pat, sc, NOW), { ...opt, cut, hold, bill: "none" }); });

/* ── run ── */
events.sort((a, b) => a.at - b.at); console.log(`${events.length} steps`); let failed = 0, done = 0; const t0 = performance.now();
for (const e of events) {
  if (e.ctx.dead) continue; clock = Math.max(clock === NOW && done === 0 ? 0 : 0, e.at);
  try { await e.run(); } catch (error) { failed += 1; e.ctx.dead = true; console.error(`✗ ${e.label} ${e.ctx.sc.key} ${e.ctx.number ?? ""}: ${(error as Error).message}`); if (failed > 25) throw error; }
  done += 1; if (done % 2000 === 0) console.log(done, iso(e.at), Math.round((performance.now() - t0) / 1000) + "s");
}
console.log(JSON.stringify({ steps: done, calls, failed, seconds: Math.round((performance.now() - t0) / 1000) }));
await app.close(); process.exit(failed ? 1 : 0);

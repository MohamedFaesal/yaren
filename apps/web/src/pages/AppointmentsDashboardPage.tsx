import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import {
  api,
  appointmentStatusClass,
  visitStatusLabel,
  type AppointmentItem,
  type AppointmentSlot,
  type AppointmentStatus,
  type AppointmentsDashboard,
  type MedicalService,
  type User,
} from "../api";
import { canAct, canSeeRegistrarDashboard } from "../access";
import { useActiveClinic } from "../ClinicWorkspace";
import { nationalityOption } from "../nationalities";
import { useToast } from "../toast";
import { AppointmentCheckInModal } from "./AppointmentCheckInModal";
import { ConfirmDialog, Field, Page, SearchSelect, StatCard, StatGrid, field, label, messageOf, primary, secondary, th } from "./ui";

type PatientMatch = {
  id: string;
  name: string;
  mrn: string;
  gender: string;
  birthdate: string;
  phone_number: string | null;
  age?: number | null;
};

const emptyBoard: AppointmentsDashboard = {
  date: localCalendarDay(),
  clinic_id: null,
  doctor_id: null,
  kpis: { scheduled: 0, checked_in: 0, cancelled: 0, rescheduled: 0, no_show: 0 },
  day_schedule: [],
  appointments: [],
  calendar: {},
};

const statusFilters: { value: "" | AppointmentStatus; label: string }[] = [
  { value: "", label: "All statuses" },
  { value: "scheduled", label: "Scheduled" },
  { value: "checked_in", label: "Checked In" },
  { value: "rescheduled", label: "Rescheduled" },
  { value: "cancelled", label: "Cancelled" },
  { value: "no_show", label: "No Show" },
];

export function AppointmentsDashboardPage({ token, actor }: { token: string; actor: User }) {
  const toast = useToast();
  const { clinicId, clinics } = useActiveClinic();
  const canManage = canSeeRegistrarDashboard(actor) && (canAct(actor, "visit", "create") || canAct(actor, "visit", "update") || actor.type === "super-admin" || actor.type === "admin");
  const [board, setBoard] = useState<AppointmentsDashboard>(emptyBoard);
  const [date, setDate] = useState(localCalendarDay);
  const [doctorId, setDoctorId] = useState("");
  const [status, setStatus] = useState<"" | AppointmentStatus>("");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [doctors, setDoctors] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [rescheduleItem, setRescheduleItem] = useState<AppointmentItem | null>(null);
  const [checkInItem, setCheckInItem] = useState<AppointmentItem | null>(null);
  const [confirm, setConfirm] = useState<{ item: AppointmentItem; action: "cancel" | "no-show" } | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [monthCursor, setMonthCursor] = useState(() => monthStart(localCalendarDay()));

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!clinicId) {
      setDoctors([]);
      setDoctorId("");
      return;
    }
    api<{ items: { id: string; name: string }[] }>(`/api/clinics/${clinicId}/doctors`, {}, token)
      .then((data) => setDoctors(data.items))
      .catch(() => setDoctors([]));
  }, [clinicId, token]);

  function load() {
    if (!canSeeRegistrarDashboard(actor)) return;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ date });
    if (clinicId) params.set("clinic_id", clinicId);
    if (doctorId) params.set("doctor_id", doctorId);
    if (status) params.set("status", status);
    if (search) params.set("q", search);
    api<AppointmentsDashboard>(`/api/appointments/dashboard?${params}`, {}, token)
      .then((data) => {
        setBoard(data);
        setMonthCursor(monthStart(date));
      })
      .catch((caught) => setError(messageOf(caught)))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
  }, [token, actor, clinicId, date, doctorId, status, search]);

  async function runAction() {
    if (!confirm) return;
    setActionPending(true);
    setActionError(null);
    try {
      await api(`/api/appointments/${confirm.item.id}/${confirm.action}`, { method: "POST" }, token);
      toast.success(confirm.action === "cancel" ? "Appointment cancelled" : "Marked as no show");
      setConfirm(null);
      load();
    } catch (caught) {
      setActionError(messageOf(caught));
    } finally {
      setActionPending(false);
    }
  }

  const calendarCells = useMemo(() => monthCells(monthCursor), [monthCursor]);
  const clinicName = clinics.find((item) => item.id === clinicId)?.name ?? "All clinics";

  if (!canSeeRegistrarDashboard(actor)) {
    return (
      <Page title="Appointments" crumbs={[{ label: "Care" }, { label: "Appointments" }]}>
        <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">You do not have access to appointments.</p>
      </Page>
    );
  }

  return (
    <Page
      title="Appointments Dashboard"
      description="Manage patient appointments, schedules, and bookings."
      crumbs={[{ label: "Care" }, { label: "Appointments" }]}
      action={
        canManage ? (
          <button type="button" className={`${primary} bg-gold text-shell hover:bg-gold/90`} onClick={() => setModalOpen(true)}>
            + New Appointment
          </button>
        ) : null
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className={label}>
          Clinic / Location
          <input className={`${field} min-w-[12rem] bg-surface-2`} value={clinicName} readOnly />
        </label>
        <label className={label}>
          Date
          <input className={field} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className={label}>
          Doctor
          <select className={field} value={doctorId} onChange={(event) => setDoctorId(event.target.value)}>
            <option value="">All doctors</option>
            {doctors.map((doctor) => (
              <option key={doctor.id} value={doctor.id}>{doctor.name}</option>
            ))}
          </select>
        </label>
        <label className={label}>
          Status
          <select className={field} value={status} onChange={(event) => setStatus(event.target.value as "" | AppointmentStatus)}>
            {statusFilters.map((item) => (
              <option key={item.value || "all"} value={item.value}>{item.label}</option>
            ))}
          </select>
        </label>
        <label className={`${label} min-w-[14rem] flex-1`}>
          Search
          <input className={field} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Patient, MRN, or appointment ID" />
        </label>
      </div>

      {error ? <p className="mb-4 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}

      <StatGrid>
        <StatCard value={board.kpis.scheduled} title="Scheduled" icon="clock" tone="blue" loading={loading} />
        <StatCard value={board.kpis.checked_in} title="Checked In" icon="check" tone="green" loading={loading} />
        <StatCard value={board.kpis.cancelled} title="Cancelled" icon="alert" tone="rose" loading={loading} />
        <StatCard value={board.kpis.rescheduled} title="Rescheduled" icon="badge" tone="navy" loading={loading} />
        <StatCard value={board.kpis.no_show} title="No Show" icon="people" tone="violet" loading={loading} />
      </StatGrid>

      <div className="mt-5 grid gap-4 xl:grid-cols-[16rem_minmax(0,1fr)]">
        <section className="rounded-2xl border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">{monthLabel(monthCursor)}</h2>
            <div className="flex gap-1">
              <button type="button" className="rounded-md border border-line px-2 py-1 text-xs" onClick={() => setMonthCursor(shiftMonth(monthCursor, -1))}>‹</button>
              <button type="button" className="rounded-md border border-line px-2 py-1 text-xs" onClick={() => setMonthCursor(shiftMonth(monthCursor, 1))}>›</button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase tracking-wide text-muted">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="mt-1 grid grid-cols-7 gap-1">
            {calendarCells.map((cell) => {
              if (!cell) return <span key={Math.random()} />;
              const count = board.calendar[cell] ?? 0;
              const active = cell === date;
              return (
                <button
                  key={cell}
                  type="button"
                  className={`rounded-lg px-1 py-2 text-xs font-semibold ${active ? "bg-blue text-white" : "hover:bg-surface-2"} ${count ? "ring-1 ring-gold/40" : ""}`}
                  onClick={() => setDate(cell)}
                >
                  <span className="block">{Number(cell.slice(8))}</span>
                  {count > 0 ? <span className={`mt-0.5 block text-[9px] ${active ? "text-white/80" : "text-gold"}`}>{count}</span> : null}
                </button>
              );
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-surface p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-ink">Day schedule · {formatFriendlyDate(date)}</h2>
            {canManage ? (
              <button type="button" className={`${primary} bg-gold text-shell hover:bg-gold/90`} onClick={() => setModalOpen(true)}>
                + New Appointment
              </button>
            ) : null}
          </div>
          <div className="divide-y divide-line">
            {board.day_schedule.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">No appointments for this day.</p>
            ) : (
              board.day_schedule.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center gap-3 py-3">
                  <span className="w-14 shrink-0 text-sm font-semibold tabular-nums text-ink">{timeLabel(item.scheduled_at)}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{item.patient_name}</p>
                    <p className="truncate text-xs text-muted">MRN: {item.patient_mrn} · {item.professional_service_name ?? "—"}{item.assigned_doctor_name ? ` · ${item.assigned_doctor_name}` : ""}</p>
                  </div>
                  <StatusChip status={item.status} />
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      <section className="mt-5 overflow-hidden rounded-2xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-ink">
            Appointments – {formatFriendlyDate(date)} ({board.appointments.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Appt. ID</th>
                <th className={th}>Patient</th>
                <th className={th}>MRN</th>
                <th className={th}>Doctor</th>
                <th className={th}>Date & time</th>
                <th className={th}>Visit type</th>
                <th className={th}>Status</th>
                <th className={`${th} text-right`}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {board.appointments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-muted">{loading ? "Loading…" : "No appointments match these filters."}</td>
                </tr>
              ) : (
                board.appointments.map((item) => (
                  <tr key={item.id} className="border-t border-line hover:bg-surface-2/60">
                    <td className="px-4 py-3 font-mono text-xs">{item.appointment_number ?? "—"}</td>
                    <td className="px-4 py-3 font-semibold text-ink">{item.patient_name}</td>
                    <td className="px-4 py-3">{item.patient_mrn}</td>
                    <td className="px-4 py-3">{item.assigned_doctor_name ?? "—"}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{formatFriendlyDate(item.scheduled_at?.slice(0, 10) ?? date)} · {timeLabel(item.scheduled_at)}</td>
                    <td className="px-4 py-3">{item.professional_service_name ?? "—"}</td>
                    <td className="px-4 py-3"><StatusChip status={item.status} /></td>
                    <td className="px-4 py-3 text-right">
                      <AppointmentRowActions
                        item={item}
                        canManage={canManage}
                        onCheckIn={() => setCheckInItem(item)}
                        onReschedule={() => setRescheduleItem(item)}
                        onCancel={() => setConfirm({ item, action: "cancel" })}
                        onNoShow={() => setConfirm({ item, action: "no-show" })}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {modalOpen ? (
        <NewAppointmentModal
          token={token}
          clinicId={clinicId}
          clinics={clinics}
          doctors={doctors}
          defaultDate={date}
          onClose={() => setModalOpen(false)}
          onCreated={() => {
            setModalOpen(false);
            load();
          }}
        />
      ) : null}

      {rescheduleItem ? (
        <RescheduleModal
          token={token}
          item={rescheduleItem}
          doctors={doctors}
          onClose={() => setRescheduleItem(null)}
          onDone={() => {
            setRescheduleItem(null);
            load();
          }}
        />
      ) : null}

      {checkInItem ? (
        <AppointmentCheckInModal
          token={token}
          item={checkInItem}
          onClose={() => setCheckInItem(null)}
          onDone={() => {
            setCheckInItem(null);
            load();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.action === "cancel" ? "Cancel appointment?" : "Mark as no show?"}
        body={confirm ? `${confirm.item.patient_name} · ${confirm.item.appointment_number ?? confirm.item.visit_number}` : ""}
        confirmLabel={confirm?.action === "cancel" ? "Cancel appointment" : "Mark no show"}
        pending={actionPending}
        error={actionError}
        onCancel={() => {
          setConfirm(null);
          setActionError(null);
        }}
        onConfirm={() => void runAction()}
      />
    </Page>
  );
}

function StatusChip({ status }: { status: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${appointmentStatusClass(status)}`}>
      {visitStatusLabel(status)}
    </span>
  );
}

function AppointmentRowActions({
  item,
  canManage,
  onCheckIn,
  onReschedule,
  onCancel,
  onNoShow,
}: {
  item: AppointmentItem;
  canManage: boolean;
  onCheckIn: () => void;
  onReschedule: () => void;
  onCancel: () => void;
  onNoShow: () => void;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuBox, setMenuBox] = useState<{ top: number; left: number } | null>(null);
  const bookable = item.status === "scheduled" || item.status === "rescheduled";
  const visitPath = `/patients/${item.patient_id}/visits/${item.id}`;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) {
      setMenuBox(null);
      return;
    }
    const rect = triggerRef.current.getBoundingClientRect();
    const width = 188;
    const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
    const estimatedHeight = bookable && canManage ? 220 : 56;
    const openUp = rect.bottom + estimatedHeight + 8 > window.innerHeight && rect.top > estimatedHeight;
    const top = openUp ? rect.top - estimatedHeight - 6 : rect.bottom + 6;
    setMenuBox({ top, left });
  }, [open, bookable, canManage]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="inline-flex items-center justify-end gap-1.5">
      {canManage && bookable ? (
        <button
          type="button"
          className="rounded-lg bg-success px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-success/90"
          onClick={onCheckIn}
        >
          Check in
        </button>
      ) : null}
      <button
        ref={triggerRef}
        type="button"
        className="inline-grid h-8 w-8 place-items-center rounded-lg border border-line text-muted-strong hover:border-blue hover:bg-surface hover:text-blue"
        aria-label={`Actions for ${item.patient_name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <MoreIcon />
      </button>
      {open && menuBox
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              className="ui-pop fixed z-[80] w-[188px] overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-[var(--menu-shadow)]"
              style={{ top: menuBox.top, left: menuBox.left }}
            >
              <MenuItem
                onClick={() => {
                  setOpen(false);
                  navigate(visitPath);
                }}
              >
                View visit
              </MenuItem>
              {canManage && bookable ? (
                <>
                  <MenuItem
                    onClick={() => {
                      setOpen(false);
                      onReschedule();
                    }}
                  >
                    Reschedule
                  </MenuItem>
                  <div className="my-1 border-t border-line-soft" />
                  <MenuItem
                    onClick={() => {
                      setOpen(false);
                      onNoShow();
                    }}
                  >
                    Mark no show
                  </MenuItem>
                  <MenuItem
                    danger
                    onClick={() => {
                      setOpen(false);
                      onCancel();
                    }}
                  >
                    Cancel appointment
                  </MenuItem>
                </>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

function MenuItem({ onClick, danger, children }: { onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`block w-full px-3 py-2 text-left text-sm hover:bg-panel ${danger ? "text-danger" : "text-ink"}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function MoreIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor" aria-hidden="true">
      <circle cx="12" cy="5" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="12" cy="19" r="1.6" />
    </svg>
  );
}

function NewAppointmentModal({
  token,
  clinicId,
  clinics,
  doctors,
  defaultDate,
  onClose,
  onCreated,
}: {
  token: string;
  clinicId: string | null;
  clinics: { id: string; name: string }[];
  doctors: { id: string; name: string }[];
  defaultDate: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState<PatientMatch[]>([]);
  const [patient, setPatient] = useState<PatientMatch | null>(null);
  const [professionalServiceId, setProfessionalServiceId] = useState("");
  const [professionalServices, setProfessionalServices] = useState<MedicalService[]>([]);
  const [selectedClinic, setSelectedClinic] = useState(clinicId ?? clinics[0]?.id ?? "");
  const [clinicDoctors, setClinicDoctors] = useState(doctors);
  const [doctorId, setDoctorId] = useState(doctors[0]?.id ?? "");
  const minDate = localCalendarDay();
  const [date, setDate] = useState(() => clampBookingDate(defaultDate));
  const [slot, setSlot] = useState("");
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [notify, setNotify] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nationalities, setNationalities] = useState<string[]>([]);
  const [newPatient, setNewPatient] = useState({
    name: "",
    birthdate: "",
    nationality: "",
    gender: "female",
    identity_number: "",
    phone_number: "",
  });

  useEffect(() => {
    setDate(clampBookingDate(defaultDate));
  }, [defaultDate]);

  useEffect(() => {
    api<string[]>("/api/nationalities", {}, token).then(setNationalities).catch(() => setNationalities([]));
  }, [token]);

  useEffect(() => {
    setSelectedClinic(clinicId ?? clinics[0]?.id ?? "");
  }, [clinicId, clinics]);

  useEffect(() => {
    if (!selectedClinic) {
      setClinicDoctors([]);
      setDoctorId("");
      setProfessionalServices([]);
      setProfessionalServiceId("");
      return;
    }
    api<{ items: { id: string; name: string }[] }>(`/api/clinics/${selectedClinic}/doctors`, {}, token)
      .then((data) => {
        setClinicDoctors(data.items);
        setDoctorId((current) => (data.items.some((item) => item.id === current) ? current : data.items[0]?.id ?? ""));
      })
      .catch(() => {
        setClinicDoctors([]);
        setDoctorId("");
      });
    let cancelled = false;
    api<{ items: MedicalService[] }>(`/api/services?clinic_id=${encodeURIComponent(selectedClinic)}&service_type=${encodeURIComponent("Professional Services")}`, {}, token)
      .then((data) => {
        if (cancelled) return;
        setProfessionalServices(data.items);
        setProfessionalServiceId((current) => (data.items.some((item) => item.id === current) ? current : ""));
      })
      .catch(() => {
        if (!cancelled) {
          setProfessionalServices([]);
          setProfessionalServiceId("");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [selectedClinic, token]);

  useEffect(() => {
    if (mode !== "existing" || search.trim().length < 2) {
      setMatches([]);
      return;
    }
    const timer = window.setTimeout(() => {
      api<{ matches: PatientMatch[] }>(`/api/patients/lookup?q=${encodeURIComponent(search.trim())}`, {}, token)
        .then((data) => setMatches(data.matches.slice(0, 8)))
        .catch(() => setMatches([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [mode, search, token]);

  useEffect(() => {
    if (!selectedClinic || !doctorId || !date) {
      setSlots([]);
      setSlot("");
      return;
    }
    const params = new URLSearchParams({ clinic_id: selectedClinic, doctor_id: doctorId, date });
    api<{ slots: AppointmentSlot[] }>(`/api/appointments/slots?${params}`, {}, token)
      .then((data) => {
        setSlots(data.slots);
        setSlot((current) => (data.slots.some((item) => item.available && item.scheduled_at === current) ? current : data.slots.find((item) => item.available)?.scheduled_at ?? ""));
      })
      .catch(() => {
        setSlots([]);
        setSlot("");
      });
  }, [selectedClinic, doctorId, date, token]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      if (!selectedClinic) throw new Error("Choose a clinic");
      if (!doctorId) throw new Error("Choose a doctor");
      if (!professionalServiceId) throw new Error("Choose a visit type");
      if (!slot) throw new Error("Choose an available time slot");
      const body: Record<string, unknown> = {
        clinic_id: selectedClinic,
        assigned_doctor_id: doctorId,
        professional_service_id: professionalServiceId,
        scheduled_at: slot,
        appointment_notify: notify,
      };
      if (mode === "existing") {
        if (!patient) throw new Error("Select a patient");
        body.patient_id = patient.id;
      } else {
        if (!newPatient.name.trim() || !newPatient.birthdate || !newPatient.nationality) {
          throw new Error("Enter name, birth date, and nationality for the new patient");
        }
        body.patient = {
          name: newPatient.name.trim(),
          birthdate: newPatient.birthdate,
          nationality: newPatient.nationality,
          gender: newPatient.gender,
          identity_number: newPatient.identity_number.trim() || null,
          phone_number: newPatient.phone_number.trim() || null,
        };
      }
      await api("/api/appointments", { method: "POST", body: JSON.stringify(body) }, token);
      toast.success("Appointment booked");
      onCreated();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/45 p-4 sm:p-8">
      <form onSubmit={onSubmit} className="my-4 w-full max-w-2xl rounded-2xl border border-line bg-surface shadow-[var(--menu-shadow)]">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-lg font-semibold text-ink">New Appointment</h2>
          <button type="button" className="text-sm font-semibold text-muted hover:text-ink" onClick={onClose}>Close</button>
        </div>
        <div className="space-y-5 px-5 py-5">
          {error ? <p className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}

          <section>
            <h3 className="text-sm font-semibold text-ink">Patient Information</h3>
            <div className="mt-2 flex gap-4 text-sm">
              <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "existing"} onChange={() => setMode("existing")} />Existing Patient</label>
              <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "new"} onChange={() => setMode("new")} />New Patient</label>
            </div>
            {mode === "existing" ? (
              <div className="mt-3 space-y-2">
                <input className={field} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by MRN, Patient Name, or Phone..." />
                {matches.length > 0 ? (
                  <div className="overflow-hidden rounded-xl border border-line">
                    {matches.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`block w-full border-b border-line px-3 py-2 text-left text-sm last:border-0 hover:bg-surface-2 ${patient?.id === item.id ? "bg-panel" : ""}`}
                        onClick={() => setPatient(item)}
                      >
                        <span className="font-semibold text-ink">{item.name}</span>
                        <span className="mt-0.5 block text-xs text-muted">{item.mrn} · {item.phone_number ?? "No phone"}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {patient ? (
                  <div className="rounded-xl border border-success/30 bg-success-soft px-3 py-3 text-sm">
                    <p className="font-semibold text-ink">{patient.name}</p>
                    <p className="text-xs text-muted">{patient.gender}, {patient.age ?? "—"} Y · MRN {patient.mrn} · {patient.phone_number ?? "No phone"}</p>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Full name"><input className={field} value={newPatient.name} onChange={(event) => setNewPatient((current) => ({ ...current, name: event.target.value }))} required /></Field>
                <Field label="Birth date"><input className={field} type="date" value={newPatient.birthdate} onChange={(event) => setNewPatient((current) => ({ ...current, birthdate: event.target.value }))} required /></Field>
                <Field label="Gender">
                  <select className={field} value={newPatient.gender} onChange={(event) => setNewPatient((current) => ({ ...current, gender: event.target.value }))}>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                  </select>
                </Field>
                <Field label="Nationality">
                  <SearchSelect
                    value={newPatient.nationality}
                    onChange={(value) => setNewPatient((current) => ({ ...current, nationality: value }))}
                    options={nationalities.map(nationalityOption)}
                    placeholder="Search nationality"
                    fixedMenu
                    required
                  />
                </Field>
                <Field label="Passport / ID"><input className={field} value={newPatient.identity_number} onChange={(event) => setNewPatient((current) => ({ ...current, identity_number: event.target.value }))} /></Field>
                <Field label="Phone"><input className={field} value={newPatient.phone_number} onChange={(event) => setNewPatient((current) => ({ ...current, phone_number: event.target.value }))} /></Field>
              </div>
            )}
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            <h3 className="sm:col-span-2 text-sm font-semibold text-ink">Appointment Details</h3>
            <Field label="Clinic / Location *">
              <select className={field} value={selectedClinic} onChange={(event) => setSelectedClinic(event.target.value)} required>
                <option value="">Select clinic</option>
                {clinics.map((clinic) => <option key={clinic.id} value={clinic.id}>{clinic.name}</option>)}
              </select>
            </Field>
            <Field label="Visit type *">
              <SearchSelect
                name="professional_service_id"
                value={professionalServiceId}
                onChange={setProfessionalServiceId}
                options={professionalServices.map((service) => ({ value: service.id, label: service.name, hint: service.code }))}
                placeholder={selectedClinic ? "Choose a visit type" : "Choose a clinic first"}
                disabled={!selectedClinic}
                fixedMenu
                required
              />
            </Field>
            <Field label="Doctor *">
              <select className={field} value={doctorId} onChange={(event) => setDoctorId(event.target.value)} required>
                <option value="">Select doctor</option>
                {clinicDoctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
              </select>
            </Field>
            <Field label="Appointment Date *">
              <input className={field} type="date" min={minDate} value={date} onChange={(event) => setDate(clampBookingDate(event.target.value))} required />
            </Field>
            <Field label="Time Slot *">
              <select className={field} value={slot} onChange={(event) => setSlot(event.target.value)} required>
                <option value="">Select time</option>
                {slots.map((item) => (
                  <option key={item.scheduled_at} value={item.scheduled_at} disabled={!item.available}>
                    {formatAmPmTime(item.time)}{item.available ? "" : slotUnavailableLabel(item.scheduled_at)}
                  </option>
                ))}
              </select>
            </Field>
          </section>

          <label className="flex items-start gap-3 rounded-xl border border-line px-3 py-3 text-sm">
            <input type="checkbox" className="mt-1" checked={notify} onChange={(event) => setNotify(event.target.checked)} />
            <span>
              <span className="block font-semibold text-ink">Send appointment confirmation to patient</span>
              <span className="text-xs text-muted">Via SMS / WhatsApp (saved for later delivery)</span>
            </span>
          </label>
        </div>
        <div className="flex justify-end gap-2 border-t border-line px-5 py-4">
          <button type="button" className={secondary} onClick={onClose} disabled={pending}>Cancel</button>
          <button type="submit" className={`${primary} bg-gold text-shell hover:bg-gold/90`} disabled={pending}>{pending ? "Saving…" : "Confirm Appointment"}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function RescheduleModal({
  token,
  item,
  doctors,
  onClose,
  onDone,
}: {
  token: string;
  item: AppointmentItem;
  doctors: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const minDate = localCalendarDay();
  const [doctorId, setDoctorId] = useState(item.assigned_doctor_id ?? doctors[0]?.id ?? "");
  const [date, setDate] = useState(() => clampBookingDate(item.scheduled_at?.slice(0, 10) ?? localCalendarDay()));
  const [slot, setSlot] = useState("");
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item.clinic_id || !doctorId || !date) return;
    const params = new URLSearchParams({
      clinic_id: item.clinic_id,
      doctor_id: doctorId,
      date,
      exclude_visit_id: item.id,
    });
    api<{ slots: AppointmentSlot[] }>(`/api/appointments/slots?${params}`, {}, token)
      .then((data) => {
        setSlots(data.slots);
        setSlot(data.slots.find((entry) => entry.available)?.scheduled_at ?? "");
      })
      .catch(() => setSlots([]));
  }, [item.clinic_id, item.id, doctorId, date, token]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      if (!slot) throw new Error("Choose an available time slot");
      await api(`/api/appointments/${item.id}/reschedule`, {
        method: "POST",
        body: JSON.stringify({ scheduled_at: slot, assigned_doctor_id: doctorId || undefined }),
      }, token);
      toast.success("Appointment rescheduled");
      onDone();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(false);
    }
  }

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4">
      <form onSubmit={onSubmit} className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-[var(--menu-shadow)]">
        <h2 className="text-lg font-semibold text-ink">Reschedule appointment</h2>
        <p className="mt-1 text-sm text-muted">{item.patient_name} · {item.appointment_number}</p>
        {error ? <p className="mt-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
        <div className="mt-4 space-y-3">
          <Field label="Doctor">
            <select className={field} value={doctorId} onChange={(event) => setDoctorId(event.target.value)} required>
              {doctors.map((doctor) => <option key={doctor.id} value={doctor.id}>{doctor.name}</option>)}
            </select>
          </Field>
          <Field label="Date">
            <input className={field} type="date" min={minDate} value={date} onChange={(event) => setDate(clampBookingDate(event.target.value))} required />
          </Field>
          <Field label="Time slot">
            <select className={field} value={slot} onChange={(event) => setSlot(event.target.value)} required>
              <option value="">Select time</option>
              {slots.map((entry) => (
                <option key={entry.scheduled_at} value={entry.scheduled_at} disabled={!entry.available}>
                  {formatAmPmTime(entry.time)}{entry.available ? "" : slotUnavailableLabel(entry.scheduled_at)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={secondary} onClick={onClose} disabled={pending}>Cancel</button>
          <button type="submit" className={primary} disabled={pending}>{pending ? "Saving…" : "Reschedule"}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function localCalendarDay(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function clampBookingDate(day: string) {
  const today = localCalendarDay();
  return day && day < today ? today : day || today;
}

function slotUnavailableLabel(scheduledAt: string) {
  return new Date(scheduledAt).getTime() < Date.now() ? " (past)" : " (reserved)";
}

function monthStart(day: string) {
  return `${day.slice(0, 7)}-01`;
}

function shiftMonth(day: string, delta: number) {
  const date = new Date(`${day}T00:00:00`);
  date.setMonth(date.getMonth() + delta);
  return monthStart(localCalendarDay(date));
}

function monthLabel(day: string) {
  const date = new Date(`${day}T00:00:00`);
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function monthCells(monthDay: string) {
  const year = Number(monthDay.slice(0, 4));
  const month = Number(monthDay.slice(5, 7)) - 1;
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<string | null> = Array.from({ length: first.getDay() }, () => null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(`${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
  }
  return cells;
}

function formatFriendlyDate(day: string) {
  const date = new Date(`${day}T00:00:00`);
  return date.toLocaleDateString("en-US", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}

function formatAmPmTime(value: string) {
  const hhmm = value.includes("T") ? value.slice(11, 16) : value.slice(0, 5);
  const [hourPart, minutePart] = hhmm.split(":");
  const hour24 = Number(hourPart);
  if (!Number.isFinite(hour24) || !minutePart) return value;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${minutePart} ${suffix}`;
}

function timeLabel(value: string | null) {
  if (!value) return "—";
  return formatAmPmTime(value);
}

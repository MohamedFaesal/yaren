import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { api, type AppNotification, type NotificationList } from "./api";
import { useActiveClinic } from "./ClinicWorkspace";
import { alertSoundEnabled, playAlarm, setAlertSoundEnabled, unlockAlertSound } from "./alertSound";
import { desktopPermission, requestDesktopPermission, showDesktopAlert, type DesktopPermission } from "./desktopAlerts";

/** How often an unhandled emergency sounds again. */
const reminderMs = 2 * 60 * 1000;

function noticeKey(item: AppNotification) {
  return `${item.kind}:${item.visit_id}:${item.created_at}`;
}

type Filter = "" | AppNotification["kind"];

/** Notice kinds that can be emergencies. */
const emergencyKinds: AppNotification["kind"][] = ["waiting_for_triage", "to_doctor", "nurse_record", "to_nurse", "doctor_note", "readings_due"];

export function NotificationsMenu({ token }: { token: string }) {
  const { clinicId } = useActiveClinic();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<NotificationList>({ items: [], unread: 0, filters: [] });
  const [filter, setFilter] = useState<Filter>("");
  const root = useRef<HTMLDivElement>(null);
  const alarmed = useRef(new Set<string>());
  const [soundOn, setSoundOn] = useState(alertSoundEnabled);
  const [desktop, setDesktop] = useState<DesktopPermission>(desktopPermission);
  const navigate = useNavigate();
  // Doctors, nurses (including overdue triage) and admins receive emergencies, so only they are offered desktop alerts.
  const getsEmergencies = emergencyKinds.some((kind) => result.filters.includes(kind));
  const emergencies = result.items.filter((item) => item.priority === "critical" && !item.read);

  useEffect(() => unlockAlertSound(), []);

  // Sound the alarm once for every emergency that hasn't been alarmed yet in this tab.
  useEffect(() => {
    const fresh = emergencies.filter((item) => !alarmed.current.has(noticeKey(item)));
    if (fresh.length === 0) return;
    for (const item of fresh) alarmed.current.add(noticeKey(item));
    playAlarm();
    // On screen the red card is enough; when Yaren isn't the focused window, also alert the desktop.
    if (!document.hasFocus()) {
      for (const item of fresh.slice(0, 3)) {
        showDesktopAlert({
          tag: noticeKey(item),
          title: item.title,
          body: item.body,
          onClick: () => {
            navigate(item.href);
            openNotice(item);
          },
        });
      }
    }
  }, [emergencies]);

  // Remind every two minutes while an emergency is still unhandled.
  const hasEmergency = emergencies.length > 0;
  useEffect(() => {
    if (!hasEmergency) return;
    const timer = window.setInterval(playAlarm, reminderMs);
    return () => window.clearInterval(timer);
  }, [hasEmergency]);

  function toggleSound() {
    const next = !soundOn;
    setAlertSoundEnabled(next);
    setSoundOn(next);
    if (next) playAlarm();
  }

  useEffect(() => {
    let cancelled = false;
    function load() {
      const params = new URLSearchParams();
      if (clinicId) params.set("clinic_id", clinicId);
      api<NotificationList>(`/api/notifications?${params}`, {}, token)
        .then((data) => {
          if (!cancelled) setResult(data);
        })
        .catch(() => {
          if (!cancelled) setResult({ items: [], unread: 0, filters: [] });
        });
    }
    load();
    const timer = window.setInterval(load, 10000);
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, [token, clinicId]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    function onPointer(event: MouseEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  const visible = result.items.filter((item) => !filter || item.kind === filter);
  const showFilters = result.filters.length > 1;

  function openNotice(item: AppNotification) {
    setOpen(false);
    if (!item.read) {
      const params = clinicId ? { clinic_id: clinicId } : {};
      api<NotificationList>("/api/notifications/read", {
        method: "POST",
        body: JSON.stringify({ visit_id: item.visit_id, kind: item.kind, ...params }),
      }, token).then(setResult).catch(() => undefined);
    }
  }

  async function markAll() {
    const data = await api<NotificationList>("/api/notifications/read", {
      method: "POST",
      body: JSON.stringify({ all: true, clinic_id: clinicId || null }),
    }, token);
    setResult(data);
  }

  return (
    <div className="relative" ref={root}>
      <button
        type="button"
        className={`relative grid h-10 w-10 place-items-center rounded-xl border ${hasEmergency ? "border-danger bg-danger-soft text-danger" : "border-line bg-surface text-ink hover:bg-surface-2"}`}
        aria-label={hasEmergency
          ? `${emergencies.length} emergency ${emergencies.length === 1 ? "alert" : "alerts"}, ${result.unread} unread notifications`
          : result.unread ? `${result.unread} unread notifications` : "Notifications"}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <BellIcon />
        {hasEmergency ? <span className="absolute -right-1 -top-1 h-5 w-5 animate-ping rounded-full bg-danger opacity-60" aria-hidden="true" /> : null}
        {result.unread > 0 ? (
          <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
            {result.unread > 99 ? "99+" : result.unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="ui-pop absolute right-0 z-40 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--menu-shadow)]">
          <div className="flex items-center gap-2 border-b border-line-soft px-4 py-3">
            <p className="text-sm font-bold text-ink">Notifications</p>
            <span className="ml-auto" />
            <button
              type="button"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line-strong bg-surface text-ink hover:bg-surface-2"
              aria-pressed={soundOn}
              aria-label={soundOn ? "Emergency sound on. Turn off" : "Emergency sound off. Turn on"}
              title={soundOn ? "Emergency sound on" : "Emergency sound off"}
              onClick={toggleSound}
            >
              {soundOn ? <SoundOnIcon /> : <SoundOffIcon />}
            </button>
            {result.unread > 0 ? (
              <button type="button" className="inline-flex h-8 items-center rounded-lg border border-line-strong bg-surface px-3 text-xs font-semibold text-ink hover:bg-surface-2" onClick={() => void markAll()}>Mark all read</button>
            ) : null}
          </div>
          {showFilters ? (
            <div className="flex flex-wrap gap-1 px-3 pt-3">
              <FilterChip label="All" selected={filter === ""} onClick={() => setFilter("")} />
              {result.filters.map((kind) => (
                <FilterChip key={kind} label={noticeLabel(kind)} selected={filter === kind} onClick={() => setFilter(kind)} />
              ))}
            </div>
          ) : null}
          {getsEmergencies && desktop === "default" ? (
            <div className="mx-3 mt-3 flex items-center gap-3 rounded-xl border border-line bg-surface-2 px-3 py-2.5">
              <p className="min-w-0 flex-1 text-xs text-muted-strong">Get emergency alerts on your desktop, even when Yaren is in the background.</p>
              <button
                type="button"
                className="inline-flex h-8 shrink-0 items-center rounded-lg bg-blue px-3 text-xs font-semibold text-white hover:opacity-90"
                onClick={() => void requestDesktopPermission().then(setDesktop)}
              >
                Enable desktop alerts
              </button>
            </div>
          ) : null}
          {getsEmergencies && desktop === "denied" ? (
            <p className="mx-3 mt-3 rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted-strong">
              Desktop alerts are blocked. To turn them on, allow notifications for this site in your browser settings.
            </p>
          ) : null}
          <ul className="max-h-96 overflow-y-auto p-2">
            {visible.length === 0 ? (
              <li className="px-2 py-8 text-center text-sm text-muted">Nothing needs your attention.</li>
            ) : visible.map((item) => (
              <li key={`${item.kind}-${item.visit_id}`}>
                <Link
                  to={item.href}
                  className={`flex w-full gap-3 rounded-xl px-2 py-2.5 text-left ${item.priority === "critical" && !item.read ? "bg-danger-soft hover:bg-danger-soft/70" : "hover:bg-surface-2"}`}
                  onClick={() => openNotice(item)}
                >
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${item.read ? "bg-transparent" : item.priority === "critical" ? "bg-danger" : "bg-blue"}`} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className={`block text-sm font-semibold ${item.priority === "critical" && !item.read ? "text-danger-strong" : "text-ink"}`}>{item.title}</span>
                    <span className="mt-0.5 block text-xs text-muted">{item.body}</span>
                    <span className="mt-1 block text-[11px] font-medium text-muted-strong">{noticeLabel(item.kind)} · {ago(item.created_at)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {/* Portal: the header creates its own containing block, which would trap a fixed element. */}
      {emergencies.length > 0 ? createPortal(
        <div className="fixed bottom-4 right-4 z-[90] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2" role="alert" aria-live="assertive">
          {emergencies.slice(0, 3).map((item) => (
            <div key={noticeKey(item)} className="ui-pop rounded-2xl border-2 border-danger bg-surface p-4 shadow-[var(--menu-shadow)]">
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-danger">
                <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-70" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-danger" />
                </span>
                Emergency · {ago(item.created_at)}
              </div>
              <p className="mt-1.5 text-sm font-bold text-ink">{item.title}</p>
              <p className="mt-0.5 text-xs text-muted">{item.body}</p>
              <div className="mt-3 flex justify-end gap-2">
                <button
                  type="button"
                  className="inline-flex h-8 items-center rounded-lg border border-line-strong bg-surface px-3 text-xs font-semibold text-ink hover:bg-surface-2"
                  onClick={() => openNotice(item)}
                >
                  Acknowledge
                </button>
                <Link
                  to={item.href}
                  className="inline-flex h-8 items-center rounded-lg bg-danger px-3 text-xs font-semibold text-white hover:bg-danger-strong"
                  onClick={() => openNotice(item)}
                >
                  Open patient
                </Link>
              </div>
            </div>
          ))}
          {emergencies.length > 3 ? (
            <button type="button" className="self-end rounded-lg bg-danger px-3 py-1.5 text-xs font-semibold text-white" onClick={() => setOpen(true)}>
              +{emergencies.length - 3} more emergencies
            </button>
          ) : null}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}

function SoundOnIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  );
}

function SoundOffIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      <path d="m22 9-6 6" />
      <path d="m16 9 6 6" />
    </svg>
  );
}

const noticeLabels: Record<AppNotification["kind"], string> = {
  waiting_for_triage: "Triage",
  to_doctor: "Waiting for doctor",
  nurse_record: "Nursing record",
  results_ready: "Results ready",
  to_nurse: "Sent to nurse",
  doctor_note: "Doctor's note",
  to_lab: "Sent to lab",
  pending_payment: "Pending payment",
  readings_due: "Readings due",
};

function noticeLabel(kind: AppNotification["kind"]) {
  return noticeLabels[kind];
}

function FilterChip({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-full px-2.5 py-1 text-xs font-semibold ${selected ? "bg-blue text-white" : "bg-surface-2 text-ink"}`}>
      {label}
    </button>
  );
}

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 9a6 6 0 1 1 12 0c0 7 2 7 2 7H4s2 0 2-7" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </svg>
  );
}

function ago(value: string) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} d ago`;
}

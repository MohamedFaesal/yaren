import { useEffect, useRef, useState, type ReactNode } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router";
import { api, loadSession, saveSession, type DoctorCasePage, type RegistrarDashboard, type Session, type TriageQueueResult, type User } from "./api";
import { canAct, canManageSettings, canSeeDoctorCases, canSeeMonitoringHistory, canSeeRegistrarDashboard } from "./access";
import { BeatingHeart, RoleIcon, typeLabel } from "./pages/ui";
import { ClinicFormPage } from "./pages/ClinicFormPage";
import { ClinicsPage } from "./pages/ClinicsPage";
import { ClinicViewPage } from "./pages/ClinicViewPage";
import { HotelFormPage } from "./pages/HotelFormPage";
import { HotelsPage } from "./pages/HotelsPage";
import { HotelViewPage } from "./pages/HotelViewPage";
import { HospitalFormPage } from "./pages/HospitalFormPage";
import { HospitalsPage } from "./pages/HospitalsPage";
import { HospitalViewPage } from "./pages/HospitalViewPage";
import { LabFormPage } from "./pages/LabFormPage";
import { LabsPage } from "./pages/LabsPage";
import { LabViewPage } from "./pages/LabViewPage";
import { LabWorkPage } from "./pages/LabWorkPage";
import { ActivityPage } from "./pages/ActivityPage";
import { RolesPage } from "./pages/RolesPage";
import { RoleFormPage } from "./pages/RoleFormPage";
import { RoleViewPage } from "./pages/RoleViewPage";
import { DashboardPage } from "./pages/DashboardPage";
import { StatisticsPage } from "./pages/StatisticsPage";
import { LoginPage } from "./pages/LoginPage";
import { WelcomeIntro } from "./pages/WelcomeIntro";
import { PatientsPage } from "./pages/PatientsPage";
import { PatientFormPage } from "./pages/PatientFormPage";
import { PatientViewPage } from "./pages/PatientViewPage";
import { RegisterPage } from "./pages/RegisterPage";
import { RegistrarDashboardPage } from "./pages/RegistrarDashboardPage";
import { AppointmentsDashboardPage } from "./pages/AppointmentsDashboardPage";
import { MonitoringHistoryPage } from "./pages/MonitoringHistoryPage";
import { VisitsPage } from "./pages/VisitsPage";
import { TriagePage } from "./pages/TriagePage";
import { InvestigationsPage } from "./pages/InvestigationsPage";
import { DoctorCasesPage } from "./pages/DoctorCasesPage";
import { EncounterPage } from "./pages/EncounterPage";
import { SettingsPage } from "./pages/SettingsPage";
import { ExchangeRatesPage } from "./pages/ExchangeRatesPage";
import { InvoicesPage, PaymentsPage as BillingPaymentsPage } from "./pages/BillingListsPage";
import { ServicesPage } from "./pages/ServicesPage";
import { MedicationsPage } from "./pages/MedicationsPage";
import { VisitFormPage } from "./pages/VisitFormPage";
import { VisitViewPage } from "./pages/VisitViewPage";
import { ProfileAvatar, ProfilePage } from "./pages/ProfilePage";
import { UserFormPage } from "./pages/UserFormPage";
import { UserPermissionsPage } from "./pages/UserPermissionsPage";
import {
  DividendsPage, FinancialStatementsPage, InvestmentPage, OwnershipPage, PaymentsPage, PerformancePage,
  ShareholderDashboardPage, ShareholderProfilePage, shareholderScreens,
} from "./pages/mockups/ShareholderPortalPages";
import { UsersPage } from "./pages/UsersPage";
import { UserViewPage } from "./pages/UserViewPage";
import { ActiveClinicProvider, ClinicSwitcher, useActiveClinic } from "./ClinicWorkspace";
import { NotificationsMenu } from "./NotificationsMenu";
export function App() {
  const navigate = useNavigate();
  const location = useLocation();
  const [session, setSession] = useState<Session | null>(() => loadSession());
  /** The welcome intro plays once, right after signing in (not on reloads). */
  const [welcome, setWelcome] = useState(false);

  useEffect(() => {
    if (session) saveSession(session);
  }, []);

  useEffect(() => {
    if (!session) return;
    api<User>("/api/auth/me", {}, session.token).then((user) => {
      const next = { ...session, user };
      saveSession(next);
      setSession(next);
    }).catch(() => {
      saveSession(null);
      setSession(null);
    });
  }, [session?.token]);

  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== "yaren.session") return;
      setSession(loadSession());
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function signIn(next: Session) {
    saveSession(next);
    setSession(next);
    setWelcome(true);
  }

  async function signOut() {
    if (session) await api("/api/auth/logout", { method: "POST" }, session.token).catch(() => undefined);
    saveSession(null);
    setSession(null);
    navigate("/");
  }

  if (!session) return <LoginPage onSuccess={signIn} />;

  return (
    <ActiveClinicProvider token={session.token}>
      {welcome ? <WelcomeIntro name={session.user.name} onDone={() => setWelcome(false)} /> : null}
      <AppShell
        token={session.token}
        user={session.user}
        pathname={location.pathname}
        onSignOut={() => void signOut()}
      >
        <Routes>
          <Route path="/" element={<DashboardPage token={session.token} actor={session.user} />} />
          <Route
            path="/profile"
            element={(
              <ProfilePage
                token={session.token}
                user={session.user}
                onUser={(user) => {
                  const next = { ...session, user: { ...session.user, ...user } };
                  saveSession(next);
                  setSession(next);
                }}
              />
            )}
          />
          <Route path="/users" element={<UsersPage token={session.token} actor={session.user} />} />
          <Route path="/users/new" element={<UserFormPage token={session.token} actor={session.user} />} />
          <Route path="/users/:id/edit" element={<UserFormPage token={session.token} actor={session.user} />} />
          <Route path="/users/:id/permissions/edit" element={<UserPermissionsPage token={session.token} actor={session.user} />} />
          <Route path="/users/:id" element={<UserViewPage token={session.token} actor={session.user} />} />
          <Route path="/hotels" element={<HotelsPage token={session.token} actor={session.user} />} />
          <Route path="/hotels/new" element={<HotelFormPage token={session.token} actor={session.user} />} />
          <Route path="/hotels/:id/edit" element={<HotelFormPage token={session.token} actor={session.user} />} />
          <Route path="/hotels/:id" element={<HotelViewPage token={session.token} actor={session.user} />} />
          <Route path="/hospitals" element={<HospitalsPage token={session.token} actor={session.user} />} />
          <Route path="/hospitals/new" element={<HospitalFormPage token={session.token} actor={session.user} />} />
          <Route path="/hospitals/:id/edit" element={<HospitalFormPage token={session.token} actor={session.user} />} />
          <Route path="/hospitals/:id" element={<HospitalViewPage token={session.token} actor={session.user} />} />
          <Route path="/labs" element={<LabsPage token={session.token} actor={session.user} />} />
          <Route path="/labs/new" element={<LabFormPage token={session.token} actor={session.user} />} />
          <Route path="/labs/:id/edit" element={<LabFormPage token={session.token} actor={session.user} />} />
          <Route path="/labs/:id" element={<LabViewPage token={session.token} actor={session.user} />} />
          <Route path="/clinics" element={<ClinicsPage token={session.token} actor={session.user} />} />
          <Route path="/clinics/new" element={<ClinicFormPage token={session.token} actor={session.user} />} />
          <Route path="/clinics/:id/edit" element={<ClinicFormPage token={session.token} actor={session.user} />} />
          <Route path="/clinics/:id" element={<ClinicViewPage token={session.token} actor={session.user} />} />
          <Route path="/patients" element={<PatientsPage token={session.token} actor={session.user} />} />
          <Route path="/patients/triage" element={<TriagePage token={session.token} actor={session.user} />} />
          <Route path="/patients/investigations" element={<InvestigationsPage token={session.token} actor={session.user} />} />
          <Route path="/patients/lab-work" element={<LabWorkPage token={session.token} actor={session.user} />} />
          <Route path="/patients/to-doctor" element={<DoctorCasesPage token={session.token} actor={session.user} />} />
          <Route path="/patients/to-doctor/:id/encounter" element={<EncounterPage token={session.token} actor={session.user} />} />
          <Route path="/patients/visits" element={<VisitsPage token={session.token} actor={session.user} />} />
          <Route path="/patients/register" element={<RegisterPage token={session.token} actor={session.user} />} />
          <Route path="/patients/registrar" element={<RegistrarDashboardPage token={session.token} actor={session.user} />} />
          <Route path="/patients/appointments" element={<AppointmentsDashboardPage token={session.token} actor={session.user} />} />
          <Route path="/patients/monitoring-history" element={<MonitoringHistoryPage token={session.token} actor={session.user} />} />
          <Route path="/patients/new" element={<PatientFormPage token={session.token} actor={session.user} />} />
          <Route path="/patients/:id/edit" element={<PatientFormPage token={session.token} actor={session.user} />} />
          <Route path="/patients/:patientId/visits/new" element={<VisitFormPage token={session.token} actor={session.user} />} />
          <Route path="/patients/:patientId/visits/:id/edit" element={<VisitFormPage token={session.token} actor={session.user} />} />
          <Route path="/patients/:patientId/visits/:id" element={<VisitViewPage token={session.token} actor={session.user} />} />
          <Route path="/patients/:id" element={<PatientViewPage token={session.token} actor={session.user} />} />
          <Route path="/visits/:visitNumber/edit" element={<VisitFormPage token={session.token} actor={session.user} />} />
          <Route path="/visits/:visitNumber" element={<VisitViewPage token={session.token} actor={session.user} />} />
          <Route path="/statistics" element={<StatisticsPage token={session.token} actor={session.user} />} />
          <Route path="/activity" element={<ActivityPage token={session.token} />} />
          <Route path="/settings" element={<SettingsPage token={session.token} />} />
          <Route path="/exchange-rates" element={<ExchangeRatesPage token={session.token} actor={session.user} />} />
          <Route path="/invoices" element={<InvoicesPage token={session.token} actor={session.user} />} />
          <Route path="/payments" element={<BillingPaymentsPage token={session.token} actor={session.user} />} />
          <Route path="/services" element={<ServicesPage token={session.token} actor={session.user} />} />
          <Route path="/medications" element={<MedicationsPage token={session.token} actor={session.user} />} />
          <Route path="/roles" element={<RolesPage token={session.token} actor={session.user} />} />
          <Route path="/roles/new" element={<RoleFormPage token={session.token} />} />
          <Route path="/roles/:id/edit" element={<RoleFormPage token={session.token} />} />
          <Route path="/roles/:id" element={<RoleViewPage token={session.token} actor={session.user} />} />
          <Route path="/mockups/shareholder" element={<Navigate to="/mockups/shareholder/dashboard" replace />} />
          <Route path="/mockups/shareholder/dashboard" element={<ShareholderDashboardPage />} />
          <Route path="/mockups/shareholder/ownership" element={<OwnershipPage />} />
          <Route path="/mockups/shareholder/investment" element={<InvestmentPage />} />
          <Route path="/mockups/shareholder/dividends" element={<DividendsPage />} />
          <Route path="/mockups/shareholder/payments" element={<PaymentsPage />} />
          <Route path="/mockups/shareholder/performance" element={<PerformancePage />} />
          <Route path="/mockups/shareholder/financials" element={<FinancialStatementsPage />} />
          <Route path="/mockups/shareholder/profile" element={<ShareholderProfilePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </ActiveClinicProvider>
  );
}

function AppShell({
  token,
  user,
  pathname,
  onSignOut,
  children,
}: {
  token: string;
  user: User;
  pathname: string;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!navOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setNavOpen(false);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [navOpen]);

  return (
    <div className="h-dvh overflow-hidden bg-canvas lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
      {navOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-[1px] lg:hidden"
          aria-label="Close navigation"
          onClick={() => setNavOpen(false)}
        />
      ) : null}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-dvh w-[min(18rem,85vw)] min-h-0 flex-col overflow-hidden isolate bg-shell px-3 py-5 text-white transition-transform duration-200 ease-out lg:relative lg:z-auto lg:h-full lg:w-auto lg:translate-x-0 ${
          navOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full lg:translate-x-0"
        }`}
        aria-label="Main navigation"
      >
        <span className="yaren-pattern" aria-hidden="true" />
        <div className="mb-5 flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-2 pb-5">
          <img src="/yaren-logo-on-dark.svg" alt="Yaren Healthcare" className="h-16 w-auto max-w-full" />
          <button
            type="button"
            className="grid h-9 w-9 place-items-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Close menu"
            onClick={() => setNavOpen(false)}
          >
            <CloseIcon />
          </button>
        </div>
        <nav className="shell-scroll flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pr-0.5">
          <NavSection title="Overview">
            <NavLink to="/" end className={navClass}><DashboardIcon />Dashboard</NavLink>
            {canAct(user, "statistics", "view") ? <NavLink to="/statistics" className={navClass}><StatisticsIcon />Statistics</NavLink> : null}
          </NavSection>
          <NavSection title="Care">
            {canSeeRegistrarDashboard(user) ? <RegistrarNavLink token={token} pathname={pathname} /> : null}
            {canSeeRegistrarDashboard(user) ? <NavLink to="/patients/appointments" className={navClass}><AppointmentsIcon />Appointments</NavLink> : null}
            {canAct(user, "triage", "view") ? <TriageNavLink token={token} pathname={pathname} /> : null}
            {canAct(user, "triage", "view") || canAct(user, "visit", "view") || user.role === "Lab Staff" ? (
              <NavLink to="/patients/investigations" className={navClass}><InvestigationsIcon />Investigations</NavLink>
            ) : null}
            {user.role === "Lab Staff" || user.type === "super-admin" || user.type === "admin" ? (
              <NavLink to="/patients/lab-work" className={navClass}><LabWorkIcon />Lab work</NavLink>
            ) : null}
            {canSeeDoctorCases(user) ? <DoctorCasesNavLink token={token} pathname={pathname} /> : null}
            {canSeeMonitoringHistory(user) ? <NavLink to="/patients/monitoring-history" className={navClass}><MonitorIcon />Monitoring History</NavLink> : null}
            {canAct(user, "patient", "view") ? <NavLink to="/patients" end className={navClass}><PatientsIcon />Patients</NavLink> : null}
            <NavLink to="/services" className={navClass}><PriceIcon />Clinic Services</NavLink>
            <NavLink to="/medications" className={navClass}><MedicationIcon />Medications</NavLink>
          </NavSection>
          <NavSection title="Billing" show={canAct(user, "invoice", "view") || canAct(user, "payment", "view") || canAct(user, "finance", "update")}>
            {canAct(user, "invoice", "view") ? <NavLink to="/invoices" className={navClass}><InvoiceIcon />Invoices</NavLink> : null}
            {canAct(user, "payment", "view") ? <NavLink to="/payments" className={navClass}><PaymentIcon />Payments</NavLink> : null}
            {canAct(user, "invoice", "view") || canAct(user, "finance", "update") ? <NavLink to="/exchange-rates" className={navClass}><RatesIcon />Exchange rates</NavLink> : null}
          </NavSection>
          <NavSection
            title="Network"
            show={canAct(user, "hotel", "view") || canAct(user, "clinic", "view") || canAct(user, "hospital", "view") || canAct(user, "lab", "view")}
          >
            {canAct(user, "hotel", "view") ? <NavLink to="/hotels" className={navClass}><HotelIcon />Hotels</NavLink> : null}
            {canAct(user, "clinic", "view") ? <NavLink to="/clinics" className={navClass}><ClinicIcon />Clinics</NavLink> : null}
            {canAct(user, "hospital", "view") ? <NavLink to="/hospitals" className={navClass}><HospitalIcon />Hospitals</NavLink> : null}
            {canAct(user, "lab", "view") ? <NavLink to="/labs" className={navClass}><LabIcon />Laboratories</NavLink> : null}
          </NavSection>
          <NavSection
            title="People & access"
            show={canAct(user, "user", "view") || canAct(user, "role", "view")}
          >
            {canAct(user, "user", "view") ? <NavLink to="/users" className={navClass}><UsersIcon />Users</NavLink> : null}
            {canAct(user, "role", "view") ? <NavLink to="/roles" className={navClass}><RolesIcon />Roles</NavLink> : null}
          </NavSection>
          <NavSection title="System" show={canAct(user, "activity", "view") || canManageSettings(user)}>
            {canAct(user, "activity", "view") ? <NavLink to="/activity" className={navClass}><ActivityIcon />Activity</NavLink> : null}
            {canManageSettings(user) ? <NavLink to="/settings" className={navClass}><SettingsIcon />General settings</NavLink> : null}
          </NavSection>
          <NavSection title="Mockups">
            <NavLink to="/mockups/shareholder/dashboard" className={() => navClass({ isActive: pathname.startsWith("/mockups/shareholder") })}><MockupIcon />Shareholder Portal</NavLink>
            {pathname.startsWith("/mockups/shareholder") ? (
              <div className="ml-5 grid gap-0.5 border-l border-white/15 pl-2">
                {shareholderScreens.map((screen) => (
                  <NavLink key={screen.path} to={`/mockups/shareholder/${screen.path}`} className={subNavClass}>{screen.label}</NavLink>
                ))}
              </div>
            ) : null}
          </NavSection>
        </nav>
        <div className="mt-4 flex shrink-0 items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-2.5">
          <ProfileAvatar name={user.name} photoUrl={user.photo_url} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-white">{user.name}</span>
            <span className="block truncate text-[11px] text-white/55">{user.role} · {typeLabel(user.type)}</span>
          </span>
        </div>
      </aside>

      <div className="flex h-dvh min-h-0 min-w-0 flex-col overflow-hidden">
        <header className="z-30 flex shrink-0 items-center justify-between gap-3 border-b border-line bg-header px-4 py-3 backdrop-blur sm:px-5 lg:gap-4 lg:px-7 lg:py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-line bg-surface text-ink hover:bg-surface-2 lg:hidden"
              aria-label="Open menu"
              aria-expanded={navOpen}
              onClick={() => setNavOpen(true)}
            >
              <MenuIcon />
            </button>
            <div className="min-w-0">
              <HeaderGreeting />
              <p className="truncate text-base font-semibold text-ink sm:text-lg">{heading(pathname)}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3 lg:gap-4">
            <HeaderClock />
            <NotificationsMenu token={token} />
            <div className="flex items-center gap-1.5 border-l border-line pl-2 sm:pl-3 lg:pl-4">
              <ClinicSwitcher />
              <AccountMenu user={user} onSignOut={onSignOut} />
            </div>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5 sm:py-5 lg:px-7 lg:py-6">{children}</main>
      </div>
    </div>
  );
}

function HeaderGreeting() {
  const [label, setLabel] = useState(() => greeting(new Date()));
  const [flash, setFlash] = useState(false);
  const previous = useRef(label);

  useEffect(() => {
    const tick = () => {
      const next = greeting(new Date());
      if (next !== previous.current) {
        previous.current = next;
        setFlash(true);
        setLabel(next);
        window.setTimeout(() => setFlash(false), 420);
      }
    };
    const timer = window.setInterval(tick, 15000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <p key={label} className={`text-[11px] font-semibold uppercase tracking-[0.16em] text-blue ${flash ? "greeting-swap" : ""}`}>
      {label}
    </p>
  );
}

function AccountMenu({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className="flex items-center gap-2 rounded-full border border-line py-1 pl-1 pr-1.5 hover:bg-surface-2 sm:gap-3 sm:pr-2.5"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <ProfileAvatar name={user.name} photoUrl={user.photo_url} />
        <span className="hidden min-w-0 text-left sm:block">
          <span className="block max-w-[8rem] truncate text-sm font-semibold leading-tight lg:max-w-[12rem]">{user.name}</span>
          <span className="flex items-center gap-1 text-[11px] text-muted"><RoleIcon role={user.role} boxed={false} />{user.role}</span>
        </span>
        <svg viewBox="0 0 20 20" className={`hidden h-4 w-4 shrink-0 text-muted transition-transform sm:block ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M5 7.5l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div
          role="menu"
          className="ui-pop absolute right-0 z-40 mt-2 w-48 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-[var(--menu-shadow)]"
        >
          <NavLink
            role="menuitem"
            to="/profile"
            className="block px-3.5 py-2.5 text-sm font-semibold text-ink hover:bg-surface-2"
            onClick={() => setOpen(false)}
          >
            Profile
          </NavLink>
          <button
            type="button"
            role="menuitem"
            className="block w-full px-3.5 py-2.5 text-left text-sm font-semibold text-danger hover:bg-danger-soft"
            onClick={() => {
              setOpen(false);
              onSignOut();
            }}
          >
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}

function HeaderClock() {
  const [now, setNow] = useState(() => new Date());
  const [flip, setFlip] = useState(false);
  const minuteKey = useRef(`${now.getHours()}:${now.getMinutes()}`);

  useEffect(() => {
    const tick = () => {
      const next = new Date();
      const key = `${next.getHours()}:${next.getMinutes()}`;
      if (key !== minuteKey.current) {
        minuteKey.current = key;
        setFlip(true);
        window.setTimeout(() => setFlip(false), 380);
      }
      setNow(next);
    };
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const clockDate = now.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const clockTime = now.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const progress = ((now.getSeconds() * 1000) + now.getMilliseconds()) / 60000;

  return (
    <time
      dateTime={now.toISOString()}
      className="header-clock hidden text-right leading-tight md:block"
      title={now.toLocaleString("en-US", { dateStyle: "full", timeStyle: "short", hour12: true })}
    >
      <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-muted">{clockDate}</span>
      <span className={`mt-0.5 block overflow-hidden text-sm font-semibold tabular-nums text-ink ${flip ? "clock-flip" : ""}`}>
        {clockTime}
      </span>
      <span className="mt-1.5 ml-auto block h-[2px] w-14 overflow-hidden rounded-full bg-line" aria-hidden="true">
        <span
          className="block h-full w-full origin-left rounded-full bg-blue transition-transform duration-1000 ease-linear"
          style={{ transform: `scaleX(${Math.max(0.02, progress)})` }}
        />
      </span>
    </time>
  );
}

function TriageNavLink({ token, pathname }: { token: string; pathname: string }) {
  const { clinicId } = useActiveClinic();
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    let cancelled = false;
    function load() {
      const params = new URLSearchParams({ page: "1", page_size: "1" });
      if (clinicId) params.set("clinic_id", clinicId);
      api<TriageQueueResult>(`/api/triage/queue?${params}`, {}, token)
        .then((data) => {
          if (!cancelled) setWaiting(data.summary.waiting_for_triage);
        })
        .catch(() => {
          if (!cancelled) setWaiting(0);
        });
    }
    load();
    const timer = window.setInterval(load, 30000);
    function onFocus() {
      load();
    }
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [token, clinicId, pathname]);

  return (
    <NavLink
      to="/patients/triage"
      className={({ isActive }) => `${navClass({ isActive })} justify-between gap-2`}
    >
      <span className="flex min-w-0 items-center gap-3">
        <TriageIcon />
        <span className="leading-snug">Nurse Dashboard</span>
      </span>
      {waiting > 0 ? (
        <span
          className="shrink-0 rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold tabular-nums text-shell"
          aria-label={`${waiting} waiting for triage`}
        >
          {waiting > 99 ? "99+" : waiting}
        </span>
      ) : null}
    </NavLink>
  );
}

function localCalendarDay(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function RegistrarNavLink({ token, pathname }: { token: string; pathname: string }) {
  const { clinicId } = useActiveClinic();
  const [active, setActive] = useState(0);

  useEffect(() => {
    let cancelled = false;
    function load() {
      const today = localCalendarDay();
      const params = new URLSearchParams({ from: today, to: today });
      if (clinicId) params.set("clinic_id", clinicId);
      api<RegistrarDashboard>(`/api/registrar/dashboard?${params}`, {}, token)
        .then((data) => {
          if (!cancelled) setActive(data.kpis.waiting_for_triage ?? 0);
        })
        .catch(() => {
          if (!cancelled) setActive(0);
        });
    }
    load();
    const timer = window.setInterval(load, 30000);
    function onFocus() {
      load();
    }
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [token, clinicId, pathname]);

  return (
    <NavLink
      to="/patients/registrar"
      className={({ isActive }) => `${navClass({ isActive })} justify-between gap-2`}
    >
      <span className="flex min-w-0 items-center gap-3">
        <RegistrarIcon />
        <span className="leading-snug">Registrar Dashboard</span>
      </span>
      {active > 0 ? (
        <span
          className="shrink-0 rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold tabular-nums text-shell"
          aria-label={`${active} waiting for triage`}
        >
          {active > 99 ? "99+" : active}
        </span>
      ) : null}
    </NavLink>
  );
}

function DoctorCasesNavLink({ token, pathname }: { token: string; pathname: string }) {
  const { clinicId } = useActiveClinic();
  const [count, setCount] = useState(0);
  const [unviewed, setUnviewed] = useState(0);

  useEffect(() => {
    let cancelled = false;
    function load() {
      const params = new URLSearchParams({ page: "1", page_size: "1" });
      if (clinicId) params.set("clinic_id", clinicId);
      api<DoctorCasePage>(`/api/doctor-cases?${params}`, {}, token)
        .then((data) => {
          if (cancelled) return;
          setCount(data.summary?.waiting ?? 0);
          setUnviewed(data.summary?.unviewed_nurse_records ?? 0);
        })
        .catch(() => {
          if (cancelled) return;
          setCount(0);
          setUnviewed(0);
        });
    }
    load();
    const timer = window.setInterval(load, 30000);
    function onFocus() {
      load();
    }
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [token, clinicId, pathname]);

  return (
    <NavLink
      to="/patients/to-doctor"
      className={({ isActive }) => `${navClass({ isActive })} justify-between gap-2`}
    >
      {({ isActive }) => (
        <>
          <span className="flex min-w-0 items-center gap-3">
            <ToDoctorIcon />
            <span className="leading-snug">Doctor Dashboard</span>
          </span>
          {unviewed > 0 ? (
            <span
              className="nav-heart inline-flex shrink-0 items-center gap-1 rounded-full bg-danger px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-white"
              title={`${unviewed} new nurse record${unviewed === 1 ? "" : "s"} to review`}
              aria-label={`${unviewed} new nurse record${unviewed === 1 ? "" : "s"} to review`}
            >
              <BeatingHeart className="h-3.5 w-3.5" ring={false} />
              {unviewed > 99 ? "99+" : unviewed}
            </span>
          ) : null}
          {count > 0 ? (
            <span
              className="shrink-0 rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold tabular-nums text-shell"
              aria-label={`${count} sent to a doctor`}
            >
              {count > 99 ? "99+" : count}
            </span>
          ) : null}
        </>
      )}
    </NavLink>
  );
}

function NavSection({ title, show = true, children }: { title: string; show?: boolean; children: ReactNode }) {
  if (!show) return null;
  return (
    <div className="first:mt-0 mt-5">
      <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-white/40">{title}</p>
      <div className="flex flex-col gap-1">{children}</div>
    </div>
  );
}

function subNavClass({ isActive }: { isActive: boolean }) {
  return `block rounded-md px-3 py-1.5 text-[13px] transition-colors ${isActive ? "bg-white/15 font-semibold text-white" : "text-white/60 hover:bg-white/10 hover:text-white"}`;
}

function navClass({ isActive }: { isActive: boolean }) {
  return `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${isActive ? "bg-blue text-white shadow-[inset_3px_0_0_0_var(--gold)]" : "text-white/70 hover:bg-white/10 hover:text-white"}`;
}

function greeting(date: Date) {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function heading(pathname: string) {
  const [section, id, action] = pathname.split("/").filter(Boolean);
  if (!section) return "Dashboard";
  if (section === "profile") return "My profile";
  if (section === "activity") return "Activity";
  if (section === "statistics") return "Statistics";
  if (section === "settings") return "General settings";
  if (section === "services") return "Clinic Services";
  if (section === "medications") return "Medications";
  if (section === "mockups") {
    const screen = shareholderScreens.find((item) => item.path === action);
    return screen ? `Mockups · ${screen.label}` : "Mockups";
  }
  if (section === "roles") {
    if (!id) return "Roles";
    if (id === "new") return "New role";
    if (action === "edit") return "Edit role";
    return "Role";
  }
  if (section === "users" && action === "permissions") return "Edit permissions";
  if (section === "patients") {
    const parts = pathname.split("/").filter(Boolean);
    if (parts[1] === "to-doctor" && parts[3] === "encounter") return "Clinical Encounter";
    if (!id) return "Patients";
    if (id === "visits") return "Visits";
    if (id === "triage") return "Nurse Dashboard";
    if (id === "investigations") return "Investigations";
    if (id === "to-doctor") return "Doctor Dashboard";
    if (id === "register") return "Register";
    if (id === "registrar") return "Registrar Dashboard";
    if (id === "new") return "New patient";
    if (action === "edit") return "Edit patient";
    if (action === "visits") {
      const visitAction = pathname.split("/").filter(Boolean)[4];
      if (!visitAction) return "Visit";
      if (visitAction === "new") return "New visit";
      if (pathname.endsWith("/edit")) return "Edit visit";
      return "Visit";
    }
    return "Patient";
  }
  const sectionNames: Record<string, string> = { "exchange-rates": "Exchange rates", invoices: "Invoices", payments: "Payments", users: "Users", hotels: "Hotels", hospitals: "Hospitals", labs: "Laboratories", clinics: "Clinics", visits: "Visits" };
  const name = sectionNames[section] ?? (section ? section.charAt(0).toUpperCase() + section.slice(1) : section);
  if (!id) return name;
  if (id === "new") return `New ${name.slice(0, -1).toLowerCase()}`;
  if (action === "edit") return `Edit ${name.slice(0, -1).toLowerCase()}`;
  return name.slice(0, -1);
}

function MenuIcon() {
  return <Icon><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></Icon>;
}

function CloseIcon() {
  return <Icon><path d="M6 6l12 12" /><path d="M18 6l-12 12" /></Icon>;
}

function RolesIcon() {
  return <Icon><path d="M8 11V8a4 4 0 0 1 8 0v3" /><rect x="6" y="11" width="12" height="9" rx="2" /></Icon>;
}

function MockupIcon() {
  return <Icon><rect x="3" y="4" width="18" height="14" rx="2" /><path d="M3 8h18" /><path d="M8 21h8" /><path d="M7 12h4M7 15h7" /></Icon>;
}

function InvoiceIcon() {
  return <Icon><path d="M6 3h9l3 3v15l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21z" /><path d="M9 9h6" /><path d="M9 13h6" /><path d="M9 17h3" /></Icon>;
}

function PaymentIcon() {
  return <Icon><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18" /><path d="M7 15h3" /></Icon>;
}

function RatesIcon() {
  return <Icon><path d="M4 8h13l-3-3M20 16H7l3 3" /></Icon>;
}

function SettingsIcon() {
  return <Icon><circle cx="12" cy="12" r="3" /><path d="M12 3v2" /><path d="M12 19v2" /><path d="M3 12h2" /><path d="M19 12h2" /><path d="m5.6 5.6 1.5 1.5" /><path d="m16.9 16.9 1.5 1.5" /><path d="m18.4 5.6-1.5 1.5" /><path d="m7.1 16.9-1.5 1.5" /></Icon>;
}

function ActivityIcon() {
  return <Icon><circle cx="12" cy="12" r="8" /><path d="M12 8v5l3 2" /></Icon>;
}

function StatisticsIcon() {
  return <Icon><path d="M4 20h16" /><path d="M7 16v-4" /><path d="M11 16V8" /><path d="M15 16v-6" /><path d="M19 16V5" /></Icon>;
}

function DashboardIcon() {
  return <Icon><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></Icon>;
}

function UsersIcon() {
  return <Icon><path d="M16 19v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1" /><circle cx="10" cy="8" r="3" /><path d="M20 19v-1a3.5 3.5 0 0 0-2.5-3.3" /><path d="M16 5.1a3 3 0 0 1 0 5.8" /></Icon>;
}

function HotelIcon() {
  return <Icon><path d="M4 20V8l8-4 8 4v12" /><path d="M9 20v-6h6v6" /><path d="M4 12h16" /></Icon>;
}

function HospitalIcon() {
  return <Icon><path d="M4 20V7l8-3 8 3v13" /><path d="M12 8.5v5M9.5 11h5" /><path d="M9 20v-3.5h6V20" /></Icon>;
}

function LabIcon() {
  return <Icon><path d="M9 3h6" /><path d="M10 3v6l-4 8a3 3 0 0 0 2.6 4.5h6.8A3 3 0 0 0 18 17l-4-8V3" /><path d="M9 14h6" /></Icon>;
}

function LabWorkIcon() {
  return <Icon><path d="M9 3h6" /><path d="M10 3v6l-4 8a3 3 0 0 0 2.6 4.5h6.8A3 3 0 0 0 18 17l-4-8V3" /><path d="M9 14h6" /><path d="M8 21h8" /></Icon>;
}

function ClinicIcon() {
  return <Icon><path d="M12 6v12" /><path d="M6 12h12" /><rect x="4" y="4" width="16" height="16" rx="3" /></Icon>;
}

function PatientsIcon() {
  return <Icon><path d="M8 19v-1a4 4 0 0 1 4-4h0a4 4 0 0 1 4 4v1" /><circle cx="12" cy="8" r="3" /><path d="M4 19v-1a3 3 0 0 1 2-2.8" /><path d="M20 19v-1a3 3 0 0 0-2-2.8" /><path d="M6.5 8.5a2.5 2.5 0 1 1 0-0.01" /><path d="M17.5 8.5a2.5 2.5 0 1 1 0-0.01" /></Icon>;
}

function MedicationIcon() {
  return <Icon><path d="M9 15 15 9" /><rect x="4" y="8" width="16" height="8" rx="4" transform="rotate(-45 12 12)" /></Icon>;
}

function PriceIcon() {
  return <Icon><path d="M7 7h.01" /><path d="M4 12.5 12.5 4H18v5.5L9.5 18 4 12.5Z" /><path d="M14 8h.01" /></Icon>;
}

function MonitorIcon() {
  return <Icon><rect x="3" y="5" width="18" height="12" rx="2" /><path d="M8 21h8" /><path d="M12 17v4" /><path d="M7 11h2l1.5-3 2 6 1.5-3H17" /></Icon>;
}

function ToDoctorIcon() {
  return <Icon><path d="M16 19v-1a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v1" /><circle cx="10" cy="8" r="3" /><path d="M18 7v6" /><path d="M15 10h6" /></Icon>;
}

function TriageIcon() {
  return <Icon><path d="M12 4v16" /><path d="M4 12h16" /><circle cx="12" cy="12" r="8" /></Icon>;
}

function InvestigationsIcon() {
  return <Icon><path d="M9 3h6" /><path d="M10 3v6l-4 8a3 3 0 0 0 2.6 4.5h6.8A3 3 0 0 0 18 17l-4-8V3" /><path d="M9 14h6" /></Icon>;
}

function RegistrarIcon() {
  return <Icon><path d="M8 19v-1a4 4 0 0 1 4-4h0a4 4 0 0 1 4 4v1" /><circle cx="12" cy="8" r="3" /><path d="M16 5l3-2" /><path d="M16 5l3 2" /></Icon>;
}

function AppointmentsIcon() {
  return <Icon><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4" /><path d="M16 3v4" /><path d="M4 10h16" /><path d="M9 14h2" /><path d="M13 14h2" /><path d="M9 17h6" /></Icon>;
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  );
}

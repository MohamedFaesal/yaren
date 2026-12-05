import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { api, type Session } from "../api";
import { label, useFieldErrors } from "./ui";

const rememberedEmailKey = "yaren.rememberedEmail";

export function LoginPage({ onSuccess }: { onSuccess: (session: Session) => void }) {
  const navigate = useNavigate();
  const fields = useFieldErrors();
  const [email, setEmail] = useState(() => {
    try {
      return localStorage.getItem(rememberedEmailKey) ?? "";
    } catch {
      return "";
    }
  });
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return Boolean(localStorage.getItem(rememberedEmailKey));
    } catch {
      return false;
    }
  });
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(360px,0.85fr)]">
      <aside className="relative hidden min-h-screen overflow-hidden lg:block">
        <img
          src="/login-hero.jpg"
          alt=""
          className="absolute inset-0 h-full w-full object-cover"
        />
        {/* Dark at the top (text over the sky) and bottom (tiles over the pool); clear in the middle so the YAREN sign on the building shows. */}
        <div className="absolute inset-0 bg-gradient-to-b from-[#061E1D]/75 via-[#061E1D]/5 via-55% to-[#061E1D]/80" />
        <div className="relative flex h-full flex-col justify-between px-10 py-10 text-white xl:px-14">
          <div>
            <img src="/yaren-logo-on-dark.svg" alt="Yaren Healthcare" className="h-16 w-auto" />
            <div className="ui-rise mt-10 max-w-xl xl:mt-12">
              <h1 className="text-4xl font-bold leading-tight tracking-tight xl:text-5xl">
                Healthcare Where People Belong
              </h1>
              <p className="mt-4 max-w-md text-base text-white/90">
                Trusted medical care for hotels, resorts and tourism destinations.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
            <FeatureTile icon={<PeopleIcon />} label="Hotel & Resort Clinics" />
            <FeatureTile icon={<ShieldIcon />} label="High Quality Care" />
            <FeatureTile icon={<ClockIcon />} label="Fast & Efficient Service" />
            <FeatureTile icon={<PalmIcon />} label="International Guests" />
          </div>
        </div>
      </aside>

      <div className="relative isolate flex min-h-screen flex-col overflow-hidden bg-canvas px-5 py-6 sm:px-8">
        {/* Cropped tree (Golden Earth on Parchment), bleeding off the right edge; kept clear of the form text. */}
        <span className="yaren-tree-crop -z-10 bottom-16 -right-[90px] hidden w-[180px] xl:block" aria-hidden="true" />
        <div className="mb-6 flex items-center justify-between lg:mb-0 lg:justify-end">
          <img src="/yaren-logo.svg" alt="Yaren Healthcare" className="h-12 w-auto lg:hidden" />
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-surface-2 px-3 py-1.5 text-sm font-medium text-muted-strong">
            <GlobeIcon />
            English
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center py-6">
          <form
            noValidate
            className="ui-rise w-full max-w-[380px]"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!fields.validateForm(event.currentTarget)) return;
              setPending(true);
              setError(null);
              setInfo(null);
              try {
                const session = await api<Session>("/api/auth/login", {
                  method: "POST",
                  body: JSON.stringify({ email, password }),
                });
                try {
                  if (rememberMe) localStorage.setItem(rememberedEmailKey, email.trim());
                  else localStorage.removeItem(rememberedEmailKey);
                } catch {
                  // Ignore storage failures.
                }
                onSuccess(session);
                navigate("/");
              } catch (caught) {
                setError(caught instanceof Error ? caught.message : "Sign in failed");
              } finally {
                setPending(false);
              }
            }}
          >
            <div className="mb-8 hidden text-center lg:block">
              <img src="/yaren-logo.svg" alt="Yaren Healthcare" className="mx-auto h-16 w-auto" />
            </div>

            <div className="text-center">
              <h2 className="text-3xl font-bold text-ink">Welcome Back</h2>
              <p className="mt-2 text-sm text-muted">Sign in to your account to continue</p>
            </div>

            <div className="mt-8">
              <label className={label} htmlFor="login-email">Username or Email</label>
              <div className="relative mt-1">
                <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-muted">
                  <UserIcon />
                </span>
                <input
                  id="login-email"
                  className={`w-full rounded-xl border bg-surface py-3 pl-11 pr-3 text-sm text-ink outline-none focus:border-blue disabled:bg-surface-3 ${fields.errorOf("email") ? "border-danger" : "border-line-strong"}`}
                  name="email"
                  type="email"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    fields.clearField("email");
                  }}
                  placeholder="Username or Email"
                  required
                  autoComplete="username"
                  aria-invalid={Boolean(fields.errorOf("email")) || undefined}
                />
              </div>
              {fields.errorOf("email") ? <p className="mt-1 text-sm font-medium text-danger" role="alert">{fields.errorOf("email")}</p> : null}
            </div>

            <div className="mt-4">
              <label className={label} htmlFor="login-password">Password</label>
              <div className="relative mt-1">
                <span className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-muted">
                  <LockIcon />
                </span>
                <input
                  id="login-password"
                  className={`w-full rounded-xl border bg-surface py-3 pl-11 pr-11 text-sm text-ink outline-none focus:border-blue disabled:bg-surface-3 ${fields.errorOf("password") ? "border-danger" : "border-line-strong"}`}
                  name="password"
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value);
                    fields.clearField("password");
                  }}
                  placeholder="Password"
                  required
                  autoComplete="current-password"
                  aria-invalid={Boolean(fields.errorOf("password")) || undefined}
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-2 grid w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                </button>
              </div>
              {fields.errorOf("password") ? <p className="mt-1 text-sm font-medium text-danger" role="alert">{fields.errorOf("password")}</p> : null}
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-muted-strong">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-line-strong text-blue accent-[var(--blue)]"
                  checked={rememberMe}
                  onChange={(event) => setRememberMe(event.target.checked)}
                />
                Remember me
              </label>
              <button
                type="button"
                className="text-sm font-semibold text-blue hover:text-blue-strong"
                onClick={() => setInfo("Contact IT Support to reset your password.")}
              >
                Forgot password?
              </button>
            </div>

            {error ? <p className="mt-4 text-sm text-danger" role="alert">{error}</p> : null}
            {info ? <p className="mt-4 text-sm text-muted-strong" role="status">{info}</p> : null}

            <button
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue py-3.5 text-sm font-semibold text-white transition-colors hover:bg-blue-strong disabled:opacity-60"
              disabled={pending}
            >
              {pending ? "Signing in" : <>Sign In <ArrowIcon /></>}
            </button>
          </form>
        </div>

        <div className="mt-auto flex flex-col gap-3 border-t border-line-soft pt-4 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p className="inline-flex items-center gap-2">
            <HelpIcon />
            Need Help? Contact IT Support
          </p>
          <p className="inline-flex items-center gap-2">
            <LockIcon />
            Secure Access. All data is encrypted
          </p>
        </div>
      </div>
    </div>
  );
}

function FeatureTile({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="flex aspect-square flex-col items-center justify-center rounded-2xl bg-black/40 px-3 py-4 text-center backdrop-blur-md ring-1 ring-white/15">
      <div className="grid h-10 w-10 place-items-center text-white xl:h-12 xl:w-12">{icon}</div>
      <p className="mt-3 text-xs font-semibold leading-snug text-white xl:text-[13px]">{label}</p>
    </div>
  );
}

function UserIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 19.5c1.8-3.2 4.2-4.8 7-4.8s5.2 1.6 7 4.8" strokeLinecap="round" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="5" y="10" width="14" height="10" rx="2" />
      <path d="M8 10V7.5a4 4 0 0 1 8 0V10" strokeLinecap="round" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.5" />
    </svg>
  );
}

function EyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 4l16 16" strokeLinecap="round" />
      <path d="M9.5 9.6A3 3 0 0 0 14.4 14.5M7 7.4C4.8 8.8 3.2 11 2.5 12c0 0 3.5 6.5 9.5 6.5 1.7 0 3.2-.5 4.5-1.2M16.7 15.2C18.8 13.8 20.3 11.7 21.5 12c0 0-1.2-2.2-3.3-4" strokeLinecap="round" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M5 12h12M13 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function GlobeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <path d="M4 12h16M12 4c2.5 2.8 2.5 13.2 0 16M12 4c-2.5 2.8-2.5 13.2 0 16" />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="8" />
      <path d="M9.8 9.5a2.2 2.2 0 1 1 3.5 1.8c-.8.6-1.3 1-1.3 2.2" strokeLinecap="round" />
      <path d="M12 16.5h.01" />
    </svg>
  );
}

function FeatureGlyph({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

function PeopleIcon() {
  return (
    <FeatureGlyph>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </FeatureGlyph>
  );
}

function ShieldIcon() {
  return (
    <FeatureGlyph>
      <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
      <path d="m9 12 2 2 4-4" />
    </FeatureGlyph>
  );
}

function ClockIcon() {
  return (
    <FeatureGlyph>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </FeatureGlyph>
  );
}

function PalmIcon() {
  return (
    <FeatureGlyph>
      <path d="M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4" />
      <path d="M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3" />
      <path d="M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35" />
      <path d="M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14" />
    </FeatureGlyph>
  );
}

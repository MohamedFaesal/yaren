import { useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { INTRO_TIMING, playParticles } from "./introParticles";

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/**
 * Full-screen welcome shown once right after signing in: gold particles build the YAREN tree,
 * the greeting and the user's full name appear, then the particles burst and a window opens onto the app.
 */
export function WelcomeIntro({ name, onDone }: { name?: string | null; onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [started, setStarted] = useState(false);
  const reduced = prefersReducedMotion();

  useEffect(() => {
    if (reduced) {
      done.current();
      return;
    }
    let stop: () => void = () => undefined;
    let timer = 0;
    let cancelled = false;
    const begin = (mark: HTMLImageElement | null) => {
      if (cancelled || !canvasRef.current) return;
      stop = playParticles(canvasRef.current, mark);
      setStarted(true);
      timer = window.setTimeout(() => done.current(), INTRO_TIMING.end);
    };
    const mark = new Image();
    mark.src = "/yaren-mark.svg";
    mark.decode().then(() => begin(mark), () => begin(null));
    const skip = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Enter" || event.key === " ") done.current();
    };
    window.addEventListener("keydown", skip);
    return () => {
      cancelled = true;
      stop();
      window.clearTimeout(timer);
      window.removeEventListener("keydown", skip);
    };
  }, [reduced]);

  if (reduced) return null;
  const title = `${greeting()},`;
  const fullName = name?.trim() || "";

  return createPortal(
    <div className={`mg ${started ? "mg--run" : ""}`} role="presentation" title="Click to skip" onClick={() => done.current()}>
      <div className="mg-bg" aria-hidden="true">
        <span className="yaren-pattern mg-pattern" />
        <span className="mg-ring" style={{ "--r": "30vmin", "--d": "200ms" } as CSSProperties} />
        <span className="mg-ring mg-ring--dash" style={{ "--r": "46vmin", "--d": "350ms" } as CSSProperties} />
        <span className="mg-ring" style={{ "--r": "66vmin", "--d": "500ms" } as CSSProperties} />
      </div>
      <canvas ref={canvasRef} className="mg-canvas" aria-hidden="true" />
      <div className="mg-copy">
        <p className="mg-eyebrow">{title}</p>
        {fullName ? (
          <h2 className="mg-title" aria-label={fullName}>
            {Array.from(fullName).map((char, index) => (
              <span key={index} aria-hidden="true" style={{ "--c": index } as CSSProperties}>{char === " " ? " " : char}</span>
            ))}
          </h2>
        ) : null}
        <span className="mg-rule" aria-hidden="true" />
        <p className="mg-line">Welcome to YAREN</p>
      </div>
    </div>,
    document.body,
  );
}

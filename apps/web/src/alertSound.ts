// Alarm for critical (emergency) notifications, synthesized with Web Audio so no sound file is needed.
// Browsers only allow audio after the user has interacted with the page, so the audio context is
// unlocked on the first click or key press; until then playAlarm() is a silent no-op.

const storageKey = "yaren.alertSound";
let context: AudioContext | null = null;

function audio() {
  if (context) return context;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  context = new Ctor();
  return context;
}

/** Call once at startup: unlocks audio on the first user gesture. */
export function unlockAlertSound() {
  function unlock() {
    const ctx = audio();
    if (ctx && ctx.state === "suspended") void ctx.resume();
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  }
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  return () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
}

export function alertSoundEnabled() {
  return window.localStorage.getItem(storageKey) !== "off";
}

export function setAlertSoundEnabled(enabled: boolean) {
  window.localStorage.setItem(storageKey, enabled ? "on" : "off");
}

/** Two rising triple-beeps, about 1.6 s in total. */
export function playAlarm() {
  if (!alertSoundEnabled()) return;
  const ctx = audio();
  if (!ctx || ctx.state !== "running") return;
  const start = ctx.currentTime + 0.05;
  for (let round = 0; round < 2; round += 1) {
    [880, 988, 1175].forEach((frequency, index) => {
      const at = start + round * 0.8 + index * 0.18;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "square";
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.18, at + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.15);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.16);
    });
  }
}

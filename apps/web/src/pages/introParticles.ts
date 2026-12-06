/**
 * Gold-dust particle engine behind the dashboard intros.
 * Particles swirl in and assemble the YAREN tree, the tree breathes, then the particles burst outward.
 * Plain canvas 2D, deterministic per particle, so it stays smooth with a few thousand points.
 */
/** Timeline (ms). The CSS copy and reveal in index.css are timed against these. */
export const INTRO_TIMING = { assembleEnd: 1500, burstStart: 2900, end: 3700 };

type Particle = {
  sx: number; sy: number; // scattered start
  ax: number; ay: number; // tree target
  d1: number; // stagger delay
  swirl: number; phase: number;
  size: number; tone: number; glow: boolean;
  bdx: number; bdy: number; bdist: number; // burst direction and reach
};

const TONES = ["#C8A96A", "#F1DFB4", "#9C7A3C", "#FFFFFF"];
const TONE_WEIGHTS = [0.52, 0.3, 0.14, 0.04];

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** Paints the YAREN tree white-on-transparent so its pixels can be sampled as particle targets. */
function paintTree(ctx: CanvasRenderingContext2D, s: number, mark: HTMLImageElement | null) {
  ctx.clearRect(0, 0, s, s);
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#fff";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (mark) {
    const h = s * 0.98;
    const w = h * (359.91 / 412.59);
    ctx.drawImage(mark, (s - w) / 2, (s - h) / 2, w, h);
  } else {
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

function samplePoints(mark: HTMLImageElement | null, size: number, count: number, rand: () => number) {
  const s = Math.round(size);
  const off = document.createElement("canvas");
  off.width = s;
  off.height = s;
  const ctx = off.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  paintTree(ctx, s, mark);
  const data = ctx.getImageData(0, 0, s, s).data;
  const pool: [number, number][] = [];
  for (let y = 0; y < s; y += 2) {
    for (let x = 0; x < s; x += 2) {
      if (data[(y * s + x) * 4 + 3] > 110) pool.push([x - s / 2, y - s / 2]);
    }
  }
  if (!pool.length) return [];
  const out: [number, number][] = [];
  for (let i = 0; i < count; i++) {
    const [x, y] = pool[Math.floor(rand() * pool.length)];
    out.push([x + (rand() - 0.5) * 1.6, y + (rand() - 0.5) * 1.6]);
  }
  return out;
}

/** A tiny seeded PRNG so every playback looks the same. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickTone(r: number) {
  let acc = 0;
  for (let i = 0; i < TONE_WEIGHTS.length; i++) {
    acc += TONE_WEIGHTS[i];
    if (r < acc) return i;
  }
  return 0;
}

/** After it forms, the tree breathes gently until the burst. */
function breathe(t: number) {
  const local = t - INTRO_TIMING.assembleEnd;
  if (local < 0) return 1;
  return 1 + 0.025 * Math.sin((local / 700) * Math.PI);
}

export function playParticles(canvas: HTMLCanvasElement, mark: HTMLImageElement | null) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => undefined;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const cx = W / 2;
  const cy = H * 0.4;
  const size = Math.max(180, Math.min(W * 0.42, H * 0.44, 400));
  const count = Math.round(Math.min(2600, Math.max(1100, (W * H) / 650)));
  const rand = seeded(17);

  const tree = samplePoints(mark, size, count, rand);
  const reach = Math.hypot(W, H);
  const particles: Particle[] = tree.map(([ax, ay], i) => {
    const angle = rand() * Math.PI * 2;
    const dist = reach * (0.45 + rand() * 0.45);
    const bd = Math.hypot(ax, ay) || 1;
    const spread = (rand() - 0.5) * 0.9;
    const dirX = ax / bd + spread * (ay / bd);
    const dirY = ay / bd - spread * (ax / bd);
    return {
      sx: cx + Math.cos(angle) * dist,
      sy: cy + Math.sin(angle) * dist,
      ax: cx + ax, ay: cy + ay,
      d1: rand() * 520,
      swirl: 1.1 + rand() * 1.2,
      phase: rand() * Math.PI * 2,
      size: 0.8 + rand() * 1.5,
      tone: pickTone(rand()),
      glow: rand() < 0.16,
      bdx: dirX, bdy: dirY, bdist: reach * (0.35 + rand() * 0.55),
    };
  });

  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = 32;
  const sctx = sprite.getContext("2d");
  if (sctx) {
    const g = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "rgba(241, 223, 180, 0.9)");
    g.addColorStop(0.35, "rgba(200, 169, 106, 0.35)");
    g.addColorStop(1, "rgba(200, 169, 106, 0)");
    sctx.fillStyle = g;
    sctx.fillRect(0, 0, 32, 32);
  }

  const { assembleEnd, burstStart, end } = INTRO_TIMING;
  const xs = new Float32Array(particles.length);
  const ys = new Float32Array(particles.length);
  const as = new Float32Array(particles.length);
  let frame = 0;
  const start = performance.now();

  const draw = (now: number) => {
    const t = now - start;
    // Fade the previous frame instead of clearing it, which leaves short comet trails.
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = t > burstStart ? "rgba(0,0,0,0.22)" : "rgba(0,0,0,0.32)";
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";

    const scale = breathe(t);
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      let x: number;
      let y: number;
      let alpha = 1;
      if (t < burstStart) {
        const k = clamp01((t - p.d1) / (assembleEnd - 520));
        const e = easeOutCubic(k);
        // Swirl in: rotate the remaining offset around the target as it closes.
        const ox = (p.sx - p.ax) * (1 - e);
        const oy = (p.sy - p.ay) * (1 - e);
        const rot = (1 - e) * p.swirl;
        const c = Math.cos(rot);
        const s = Math.sin(rot);
        x = cx + (p.ax + ox * c - oy * s - cx) * scale;
        y = cy + (p.ay + ox * s + oy * c - cy) * scale;
        alpha = 0.15 + 0.85 * k;
        if (k >= 1) {
          x += Math.sin(t / 260 + p.phase) * 0.7;
          y += Math.cos(t / 300 + p.phase) * 0.7;
        }
      } else {
        const e = clamp01((t - burstStart) / (end - burstStart));
        const push = e * e * p.bdist;
        x = cx + (p.ax - cx) * scale + p.bdx * push;
        y = cy + (p.ay - cy) * scale + p.bdy * push;
        alpha = 1 - e;
      }
      const twinkle = 0.7 + 0.3 * Math.sin(t / 140 + p.phase * 3);
      xs[i] = x;
      ys[i] = y;
      as[i] = alpha * twinkle;
    }

    for (let tone = 0; tone < TONES.length; tone++) {
      ctx.fillStyle = TONES[tone];
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (p.tone !== tone || as[i] <= 0.01) continue;
        ctx.globalAlpha = as[i];
        ctx.fillRect(xs[i] - p.size / 2, ys[i] - p.size / 2, p.size, p.size);
      }
    }
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (!p.glow || as[i] <= 0.01) continue;
      ctx.globalAlpha = as[i] * 0.55;
      const g = p.size * 9;
      ctx.drawImage(sprite, xs[i] - g / 2, ys[i] - g / 2, g, g);
    }
    ctx.globalAlpha = 1;

    if (t < end) frame = requestAnimationFrame(draw);
  };
  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}

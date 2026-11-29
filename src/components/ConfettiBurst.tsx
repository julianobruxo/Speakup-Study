import { useEffect, useRef, useState } from "react";

export type CelebrationTier = "high" | "standard" | "none";

const CONFETTI_PALETTE = [
  "#5C92F4",
  "#4CC38A",
  "#FBAC5B",
  "#F68B9C",
  "#BE8BEA",
  "#FFE45E",
] as const;

interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  width: number;
  height: number;
  color: string;
  rotation: number;
  rotationSpeed: number;
  flutterPhase: number;
  flutterSpeed: number;
  ageMs: number;
  lifeMs: number;
  shape: "rect" | "circle";
}

function isMotionDisabled(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return true;
  }
  return Boolean(
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ||
      document.documentElement.dataset.animations === "off",
  );
}

export function getCelebrationTier(percentage: number): CelebrationTier {
  if (percentage >= 80) return "high";
  if (percentage >= 50) return "standard";
  return "none";
}

function getParticleCount(tier: Exclude<CelebrationTier, "none">, width: number): number {
  const isCompact = width < 640;
  if (tier === "high") return isCompact ? 50 : 80;
  return isCompact ? 30 : 48;
}

function createParticles(
  tier: Exclude<CelebrationTier, "none">,
  width: number,
  height: number,
): ConfettiParticle[] {
  const count = getParticleCount(tier, width);
  const particles: ConfettiParticle[] = [];
  const originY = Math.min(height * 0.28, 220);

  for (let i = 0; i < count; i += 1) {
    const spreadOrigin =
      tier === "high"
        ? i % 2 === 0
          ? width * 0.36
          : width * 0.64
        : width * 0.5;
    const x = spreadOrigin + (Math.random() - 0.5) * Math.min(width * 0.24, 140);
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.45;
    const speed =
      (tier === "high" ? 320 : 260) + Math.random() * (tier === "high" ? 360 : 280);

    particles.push({
      x,
      y: originY + (Math.random() - 0.5) * 32,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 60,
      width: 6 + Math.random() * 5,
      height: 4 + Math.random() * 6,
      color: CONFETTI_PALETTE[i % CONFETTI_PALETTE.length],
      rotation: Math.random() * Math.PI * 2,
      rotationSpeed: (Math.random() - 0.5) * 10,
      flutterPhase: Math.random() * Math.PI * 2,
      flutterSpeed: 5 + Math.random() * 5,
      ageMs: 0,
      lifeMs: 1800 + Math.random() * 400,
      shape: i % 5 === 0 ? "circle" : "rect",
    });
  }

  return particles;
}

export function ConfettiBurst({ tier = "standard" }: { tier?: CelebrationTier }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const disabled = tier === "none" || isMotionDisabled();

  useEffect(() => {
    if (tier === "none" || disabled) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const particles = createParticles(tier, width, height);
    const gravity = 820;
    const drag = 0.985;

    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      const dtMs = Math.min(now - lastTime, 50);
      const dt = dtMs / 1000;
      lastTime = now;

      ctx.clearRect(0, 0, width, height);

      let alive = 0;

      for (const p of particles) {
        p.ageMs += dtMs;
        if (p.ageMs >= p.lifeMs) continue;

        const frameDrag = Math.pow(drag, dt * 60);
        p.vx *= frameDrag;
        p.vy = p.vy * frameDrag + gravity * dt;
        p.flutterPhase += p.flutterSpeed * dt;
        p.x += (p.vx + Math.sin(p.flutterPhase) * 28) * dt;
        p.y += p.vy * dt;
        p.rotation += p.rotationSpeed * dt;

        if (p.y > height + 40) continue;

        const progress = p.ageMs / p.lifeMs;
        const alpha = progress < 0.65 ? 1 : Math.max(0, 1 - (progress - 0.65) / 0.35);
        if (alpha <= 0.01) continue;

        alive += 1;

        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.scale(1, Math.max(0.25, Math.abs(Math.cos(p.flutterPhase))));
        ctx.fillStyle = p.color;

        if (p.shape === "circle") {
          ctx.beginPath();
          ctx.arc(0, 0, p.width * 0.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.width / 2, -p.height / 2, p.width, p.height);
        }

        ctx.restore();
      }

      if (alive > 0) {
        rafId = window.requestAnimationFrame(frame);
      } else {
        ctx.clearRect(0, 0, width, height);
      }
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, width, height);
    };
  }, [disabled, tier]);

  if (disabled) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        position: "fixed",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        zIndex: 90,
      }}
    />
  );
}

export function AnimatedScoreValue({
  value,
  suffix = "",
  durationMs = 520,
}: {
  value: number;
  suffix?: string;
  durationMs?: number;
}) {
  const target = Math.round(value);
  const instant = target <= 0 || durationMs <= 0 || isMotionDisabled();
  const [display, setDisplay] = useState<number>(() => (instant ? target : 0));

  useEffect(() => {
    if (instant) {
      setDisplay(target);
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const t = Math.min((now - start) / durationMs, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplay(Math.round(target * eased));

      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [durationMs, instant, target]);

  return (
    <>
      {display}
      {suffix}
    </>
  );
}

import { isSoundEnabled } from "./sound";

export type SfxKind = "correct" | "wrong" | "complete" | "flip";

let sharedAudioContext: AudioContext | null = null;

function isAnimationsOff(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset.animations === "off"
  );
}

function isReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );
}

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;

  const AudioContextClass =
    window.AudioContext ??
    (
      window as typeof window & {
        webkitAudioContext?: typeof AudioContext;
      }
    ).webkitAudioContext;

  if (!AudioContextClass) return null;

  if (!sharedAudioContext || sharedAudioContext.state === "closed") {
    sharedAudioContext = new AudioContextClass();
  }

  if (sharedAudioContext.state === "suspended") {
    void sharedAudioContext.resume().catch(() => {});
  }

  return sharedAudioContext;
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    startFreq: number;
    endFreq?: number;
    startOffset: number;
    duration: number;
    peakGain: number;
    type: OscillatorType;
  },
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const start = ctx.currentTime + options.startOffset;
  const end = start + options.duration;

  osc.type = options.type;
  osc.frequency.setValueAtTime(options.startFreq, start);
  if (options.endFreq !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(options.endFreq, end);
  }

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(options.peakGain, start + Math.min(0.012, options.duration * 0.3));
  gain.gain.exponentialRampToValueAtTime(0.0001, end);

  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(end + 0.01);
}

export function playSfx(kind: SfxKind): void {
  if (isAnimationsOff()) return;
  if (!isSoundEnabled()) return;

  if (!isReducedMotion() && kind !== "flip") {
    try {
      navigator.vibrate?.(kind === "complete" ? [15, 30, 15] : 15);
    } catch {
      // Ignore vibration errors on unsupported or restricted devices
    }
  }

  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    switch (kind) {
      case "correct":
        scheduleTone(ctx, {
          startFreq: 587,
          startOffset: 0,
          duration: 0.1,
          peakGain: 0.055,
          type: "sine",
        });
        scheduleTone(ctx, {
          startFreq: 880,
          startOffset: 0.075,
          duration: 0.14,
          peakGain: 0.06,
          type: "sine",
        });
        break;

      case "wrong":
        scheduleTone(ctx, {
          startFreq: 220,
          endFreq: 165,
          startOffset: 0,
          duration: 0.16,
          peakGain: 0.05,
          type: "triangle",
        });
        break;

      case "complete":
        scheduleTone(ctx, {
          startFreq: 523,
          startOffset: 0,
          duration: 0.11,
          peakGain: 0.055,
          type: "sine",
        });
        scheduleTone(ctx, {
          startFreq: 659,
          startOffset: 0.08,
          duration: 0.11,
          peakGain: 0.058,
          type: "sine",
        });
        scheduleTone(ctx, {
          startFreq: 784,
          startOffset: 0.16,
          duration: 0.18,
          peakGain: 0.065,
          type: "sine",
        });
        break;

      case "flip":
        scheduleTone(ctx, {
          startFreq: 340,
          endFreq: 480,
          startOffset: 0,
          duration: 0.045,
          peakGain: 0.022,
          type: "sine",
        });
        break;
    }
  } catch {
    // Never throw or interfere with speechSynthesis
  }
}

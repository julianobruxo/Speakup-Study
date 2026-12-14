import { readUiPreference, writeUiPreference } from "../uiPreferences";

const SOUND_KEY = "ingles-em-jogo-sound-enabled";
const LEGACY_SOUND_KEY = "speakup-sound-enabled";
export const SOUND_PREFERENCE_EVENT = "ingles-em-jogo-sound-change";

export type SoundKind = "select" | "correct" | "wrong" | "complete";

export function isSoundEnabled(): boolean {
  const current = readUiPreference(SOUND_KEY);
  if (current !== null) return current !== "false";
  const legacy = readUiPreference(LEGACY_SOUND_KEY);
  if (legacy !== null) {
    writeUiPreference(SOUND_KEY, legacy);
    return legacy !== "false";
  }
  return true;
}

export function setSoundEnabled(enabled: boolean) {
  writeUiPreference(SOUND_KEY, String(enabled));
  window.dispatchEvent(new CustomEvent(SOUND_PREFERENCE_EVENT));
}

export function playSound(kind: SoundKind) {
  try {
    if (!isSoundEnabled()) return;
    const AudioContextClass =
      window.AudioContext ??
      (
        window as typeof window & {
          webkitAudioContext?: typeof AudioContext;
        }
      ).webkitAudioContext;
    if (!AudioContextClass) return;

    const context = new AudioContextClass();
    // Schedule cleanup before playback so partially initialized audio is also released.
    window.setTimeout(() => {
      try {
        void context.close().catch(() => undefined);
      } catch {
        // Audio cleanup must never interrupt study or surface an unhandled rejection.
      }
    }, 600);
    const notes: Record<SoundKind, number[]> = {
      select: [420],
      correct: [520, 660],
      wrong: [240, 190],
      complete: [440, 554, 659],
    };

    notes[kind].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const start = context.currentTime + index * 0.08;
      oscillator.frequency.value = frequency;
      oscillator.type = "sine";
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.055, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.14);
    });
  } catch {
    // Optional audio must never interrupt answer or XP persistence.
  }
}


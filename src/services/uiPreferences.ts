type UiKey = "ingles-em-jogo-animations" | "ingles-em-jogo-sound-enabled" | "speakup-sound-enabled";
const preferences = new Map<UiKey, { value: string; unsaved: boolean }>();

export function readUiPreference(key: UiKey): string | null {
  const last = preferences.get(key);
  // A failed write can leave a readable but stale value in storage.
  if (last?.unsaved) return last.value;
  try {
    const value = localStorage.getItem(key);
    if (value === null) preferences.delete(key);
    else preferences.set(key, { value, unsaved: false });
    return value;
  } catch {
    return last?.value ?? null;
  }
}

export function writeUiPreference(key: UiKey, value: string): void {
  try {
    localStorage.setItem(key, value);
    preferences.set(key, { value, unsaved: false });
  } catch {
    preferences.set(key, { value, unsaved: true });
  }
}

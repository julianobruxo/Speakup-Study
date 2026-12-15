import { lazy, type ComponentType, type LazyExoticComponent } from "react";

export const CHUNK_RELOAD_PREFIX = "speakup-chunk-reload:";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export async function loadWithRetry<T>(
  factory: () => Promise<T>,
  key: string,
  reloadFn: () => void = () => window.location.reload(),
  storage?: StorageLike | null,
): Promise<T> {
  const storageKey = `${CHUNK_RELOAD_PREFIX}${key}`;
  const targetStorage = resolveStorage(storage);

  try {
    const loaded = await factory();
    try {
      targetStorage?.removeItem(storageKey);
    } catch {
      // Ignore restricted storage cleanup errors after a successful import.
    }
    return loaded;
  } catch (error) {
    let shouldReload = false;
    try {
      if (targetStorage && targetStorage.getItem(storageKey) !== "1") {
        targetStorage.setItem(storageKey, "1");
        shouldReload = true;
      }
    } catch {
      // If sessionStorage is unavailable/restricted, do not reload or an offline user could loop forever.
      shouldReload = false;
    }

    if (shouldReload) {
      reloadFn();
      return new Promise<T>(() => undefined);
    }

    throw error;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  key: string,
): LazyExoticComponent<T> {
  return lazy(() => loadWithRetry(factory, key));
}

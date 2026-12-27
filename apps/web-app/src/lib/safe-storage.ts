import { createJSONStorage, type PersistStorage, type StateStorage } from 'zustand/middleware';

const inMemoryFallback = new Map<string, string>();

function getSafeLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    const storage = window.localStorage;
    return storage ?? null;
  } catch {
    return null;
  }
}

/**
 * Returns a Zustand `StateStorage` wrapper that never throws when WebView, Brave Shields,
 * or Safari Private mode blocks `localStorage` or hits quota limits.
 */
export function createSafeStateStorage(): StateStorage {
  return {
    getItem: (name: string): string | null => {
      const storage = getSafeLocalStorage();
      if (storage) {
        try {
          const raw = storage.getItem(name);
          if (raw !== null) {
            return raw;
          }
        } catch {
          // Fall back to in-memory copy when storage reads are blocked
        }
      }
      return inMemoryFallback.get(name) ?? null;
    },
    setItem: (name: string, value: string): void => {
      inMemoryFallback.set(name, value);
      const storage = getSafeLocalStorage();
      if (!storage) return;
      try {
        storage.setItem(name, value);
      } catch {
        // QuotaExceededError / SecurityError: keep working in memory
      }
    },
    removeItem: (name: string): void => {
      inMemoryFallback.delete(name);
      const storage = getSafeLocalStorage();
      if (!storage) return;
      try {
        storage.removeItem(name);
      } catch {
        // Ignore blocked remove errors
      }
    },
  };
}

/**
 * Wraps Zustand's `createJSONStorage` so both storage access errors AND corrupt JSON
 * payloads (`"{broken"`, `"null"`, non-object values) recover cleanly to store defaults.
 */
export function createSafeZustandStorage<S>(): PersistStorage<S> {
  const baseStateStorage = createSafeStateStorage();
  const jsonStorage = createJSONStorage<S>(() => baseStateStorage);

  return {
    getItem: (name: string) => {
      try {
        const result = jsonStorage?.getItem(name) ?? null;
        if (result && typeof result === 'object' && !Array.isArray(result) && !('then' in result)) {
          const record = result as { state?: unknown };
          if (record.state !== undefined && (record.state === null || typeof record.state !== 'object' || Array.isArray(record.state))) {
            baseStateStorage.removeItem(name);
            return null;
          }
          return result;
        }
        return null;
      } catch {
        baseStateStorage.removeItem(name);
        return null;
      }
    },
    setItem: (name: string, value) => {
      try {
        jsonStorage?.setItem(name, value);
      } catch {
        // Never crash React state updates on storage write errors
      }
    },
    removeItem: (name: string) => {
      try {
        jsonStorage?.removeItem(name);
      } catch {
        // Ignore blocked remove errors
      }
    },
  };
}

export function clearSafeStorageFallbackForTests(): void {
  inMemoryFallback.clear();
}

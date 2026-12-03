import * as SecureStore from "expo-secure-store";

type CacheListener = (value: unknown) => void;

const memoryCache = new Map<string, unknown>();
const listeners = new Map<string, Set<CacheListener>>();

function notifyListeners(key: string, value: unknown): void {
  const keyListeners = listeners.get(key);
  if (keyListeners) {
    keyListeners.forEach((fn) => {
      try {
        fn(value);
      } catch {
        // Ignorar errores de suscriptores individuales
      }
    });
  }
}

export function subscribeCache<T>(
  key: string,
  listener: (value: T) => void
): () => void {
  if (!listeners.has(key)) {
    listeners.set(key, new Set());
  }
  const set = listeners.get(key)!;
  const wrapped = listener as CacheListener;
  set.add(wrapped);

  return () => {
    set.delete(wrapped);
    if (set.size === 0) {
      listeners.delete(key);
    }
  };
}

export function getCachedSync<T>(key: string): T | null {
  if (memoryCache.has(key)) {
    return memoryCache.get(key) as T;
  }
  return null;
}

export async function getCached<T>(key: string): Promise<T | null> {
  if (memoryCache.has(key)) {
    return memoryCache.get(key) as T;
  }
  try {
    const raw = await SecureStore.getItemAsync(`ff_cache_${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as T;
    memoryCache.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function setCached<T>(key: string, value: T): Promise<void> {
  memoryCache.set(key, value);
  notifyListeners(key, value);
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length < 1900) {
      await SecureStore.setItemAsync(`ff_cache_${key}`, serialized);
    }
  } catch {
    // Si supera el límite del almacenamiento seguro, queda igualmente en memoria
  }
}

export function clearMemoryCache(): void {
  memoryCache.clear();
}
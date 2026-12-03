import * as SecureStore from "expo-secure-store";

const memoryCache = new Map<string, unknown>();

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
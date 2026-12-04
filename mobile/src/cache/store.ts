import * as SecureStore from "expo-secure-store";
import { apiRequest } from "../api/client";

type CacheListener = (value: unknown) => void;

const memoryCache = new Map<string, unknown>();
const listeners = new Map<string, Set<CacheListener>>();

// Tareas con cambios pendientes de confirmar por la base de datos (id -> estado deseado)
const pendingTaskCompletions = new Map<number, boolean>();
const inFlightTaskSyncs = new Set<number>();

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
  // Si se guardan tareas desde el servidor, respetar cambios locales aún pendientes de sincronizar
  let finalValue: unknown = value;
  if (key.startsWith("tasks_") && Array.isArray(value) && pendingTaskCompletions.size > 0) {
    finalValue = value.map((item: any) => {
      const id = Number(item?.id);
      if (pendingTaskCompletions.has(id)) {
        return { ...item, completed: pendingTaskCompletions.get(id) };
      }
      return item;
    });
  }

  memoryCache.set(key, finalValue);
  notifyListeners(key, finalValue);

  try {
    const serialized = JSON.stringify(finalValue);
    if (serialized.length < 1900) {
      await SecureStore.setItemAsync(`ff_cache_${key}`, serialized);
    }
  } catch {
    // Si supera el límite del almacenamiento seguro, queda igualmente en memoria
  }
}

/**
 * Marca/desmarca una tarea de forma instantánea en el store (actualiza Home y Tareas al momento)
 * y sincroniza con la base de datos en segundo plano.
 */
export function toggleTaskOptimistic(
  monthKey: string,
  taskId: number,
  token: string,
  onSyncError?: (msg: string) => void
): void {
  const cacheKey = `tasks_${monthKey}`;
  const currentList = getCachedSync<any[]>(cacheKey);
  if (!Array.isArray(currentList)) return;

  const target = currentList.find((t) => Number(t.id) === taskId);
  if (!target) return;

  const nextCompleted = !Boolean(target.completed);
  pendingTaskCompletions.set(taskId, nextCompleted);

  const updatedList = currentList.map((t) =>
    Number(t.id) === taskId ? { ...t, completed: nextCompleted } : t
  );

  // Notificar inmediatamente a HomeScreen y TasksScreen
  void setCached(cacheKey, updatedList);

  // Sincronizar con la BD en segundo plano
  void flushTaskSync(cacheKey, taskId, token, onSyncError);
}

async function flushTaskSync(
  cacheKey: string,
  taskId: number,
  token: string,
  onSyncError?: (msg: string) => void
): Promise<void> {
  if (inFlightTaskSyncs.has(taskId)) return;
  inFlightTaskSyncs.add(taskId);

  try {
    while (pendingTaskCompletions.has(taskId)) {
      const desiredState = pendingTaskCompletions.get(taskId)!;
      const updatedFromServer = await apiRequest(
        `/tasks/${taskId}/toggle`,
        { method: "PATCH" },
        token
      );
      const serverCompleted = Boolean(updatedFromServer?.completed);

      // Si el usuario volvió a pulsar mientras viajaba la petición, repetimos el toggle
      if (pendingTaskCompletions.get(taskId) !== desiredState) {
        continue;
      }

      if (serverCompleted === desiredState) {
        pendingTaskCompletions.delete(taskId);
        const latest = getCachedSync<any[]>(cacheKey);
        if (Array.isArray(latest)) {
          const synced = latest.map((t) =>
            Number(t.id) === taskId ? { ...t, completed: serverCompleted } : t
          );
          await setCached(cacheKey, synced);
        }
        break;
      }
    }
  } catch (err: any) {
    // Reintento automático tras 3 segundos si hubo corte de red
    setTimeout(() => {
      if (pendingTaskCompletions.has(taskId)) {
        void flushTaskSync(cacheKey, taskId, token, onSyncError);
      }
    }, 3000);

    if (onSyncError) {
      onSyncError(err?.message || "Guardado en local; reintentando conexión...");
    }
  } finally {
    inFlightTaskSyncs.delete(taskId);
  }
}

export function clearMemoryCache(): void {
  memoryCache.clear();
  pendingTaskCompletions.clear();
  inFlightTaskSyncs.clear();
}
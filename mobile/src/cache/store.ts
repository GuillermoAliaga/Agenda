import * as SecureStore from "expo-secure-store";
import { apiRequest } from "../api/client";

const EXAM_PREFIX = "[EXAMEN] ";

type CacheListener = (value: unknown) => void;

export interface TaskEditPayload {
  title: string;
  due_date: string;
  isExam: boolean;
}

const memoryCache = new Map<string, unknown>();
const listeners = new Map<string, Set<CacheListener>>();

// Control de operaciones optimistas en vuelo para evitar sobrescrituras del servidor
const pendingTaskCompletions = new Map<number, boolean>();
const inFlightTaskSyncs = new Set<number>();
const inFlightCreations = new Set<number>();
const deletedTaskIds = new Set<number>();
const pendingTaskEdits = new Map<number, TaskEditPayload>();

function serializeTaskTitle(title: string, isExam: boolean): string {
  const clean = title.trim().replace(/^\[EXAMEN\]\s*/i, "");
  return isExam ? `${EXAM_PREFIX}${clean}` : clean;
}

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
  let finalValue: unknown = value;

  if (key.startsWith("tasks_") && Array.isArray(value)) {
    // 1. Filtrar tareas borradas localmente cuyo DELETE sigue en vuelo
    let merged = value.filter((item: any) => !deletedTaskIds.has(Number(item?.id)));

    // 2. Aplicar ediciones o estados de completado pendientes de confirmar
    merged = merged.map((item: any) => {
      const id = Number(item?.id);
      let nextItem = { ...item };

      if (pendingTaskEdits.has(id)) {
        const edit = pendingTaskEdits.get(id)!;
        nextItem = {
          ...nextItem,
          title: serializeTaskTitle(edit.title, edit.isExam),
          due_date: edit.due_date,
          isExam: edit.isExam,
        };
      }

      if (pendingTaskCompletions.has(id)) {
        nextItem = {
          ...nextItem,
          completed: pendingTaskCompletions.get(id),
        };
      }

      return nextItem;
    });

    // 3. Conservar tareas recién creadas en local (id negativo) que aún no tienen respuesta del servidor
    if (inFlightCreations.size > 0) {
      const existingLocal = getCachedSync<any[]>(key);
      if (Array.isArray(existingLocal)) {
        const tempTasks = existingLocal.filter(
          (t: any) => Number(t?.id) < 0 && inFlightCreations.has(Number(t?.id))
        );
        for (const temp of tempTasks) {
          if (!merged.some((m: any) => Number(m?.id) === Number(temp.id))) {
            merged.push(temp);
          }
        }
      }
    }

    finalValue = merged;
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
 * Crea una tarea o examen de forma instantánea (0 ms) en el store local
 * y sincroniza con el servidor en segundo plano.
 */
export function createTaskOptimistic(
  rawTitle: string,
  dueDate: string,
  isExam: boolean,
  token: string,
  onSyncError?: (msg: string) => void
): void {
  const cleanTitle = rawTitle.trim();
  if (!cleanTitle) return;

  const targetMonthKey = dueDate.slice(0, 7);
  const cacheKey = `tasks_${targetMonthKey}`;
  const tempId = -Date.now();
  const serializedTitle = serializeTaskTitle(cleanTitle, isExam);

  inFlightCreations.add(tempId);

  const currentList = getCachedSync<any[]>(cacheKey) || [];
  const optimisticItem = {
    id: tempId,
    title: serializedTitle,
    due_date: dueDate,
    completed: false,
    isExam,
  };

  void setCached(cacheKey, [...currentList, optimisticItem]);

  void (async () => {
    try {
      const latestBeforePost = getCachedSync<any[]>(cacheKey) || [];
      const localSnapshot = latestBeforePost.find((t) => Number(t.id) === tempId);
      const titleToSend = localSnapshot
        ? String(localSnapshot.title)
        : serializedTitle;
      const dateToSend = localSnapshot
        ? String(localSnapshot.due_date)
        : dueDate;

      const created = await apiRequest(
        "/tasks",
        {
          method: "POST",
          body: JSON.stringify({ title: titleToSend, due_date: dateToSend }),
        },
        token
      );

      const realId = Number(created.id);
      inFlightCreations.delete(tempId);

      // Si el usuario borró la tarea antes de que terminara de crearse, la borramos en servidor
      if (deletedTaskIds.has(tempId)) {
        deletedTaskIds.delete(tempId);
        await apiRequest(`/tasks/${realId}`, { method: "DELETE" }, token).catch(() => {});
        return;
      }

      const desiredCompleted = pendingTaskCompletions.has(tempId)
        ? pendingTaskCompletions.get(tempId)!
        : false;
      pendingTaskCompletions.delete(tempId);

      const pendingEdit = pendingTaskEdits.get(tempId);
      pendingTaskEdits.delete(tempId);

      // Buscar en qué mes está actualmente la tarea temporal (por si se editó su fecha)
      const activeMonthKey = pendingEdit ? pendingEdit.due_date.slice(0, 7) : targetMonthKey;
      const activeCacheKey = `tasks_${activeMonthKey}`;
      const latestList = getCachedSync<any[]>(activeCacheKey) || [];

      const replaced = latestList.map((t) =>
        Number(t.id) === tempId
          ? {
              ...t,
              id: realId,
              completed: desiredCompleted,
            }
          : t
      );

      await setCached(activeCacheKey, replaced);

      if (desiredCompleted) {
        pendingTaskCompletions.set(realId, true);
        void flushTaskSync(activeCacheKey, realId, token, onSyncError);
      }
      if (pendingEdit) {
        updateTaskOptimistic(activeMonthKey, realId, pendingEdit, token, onSyncError);
      }
    } catch (err: any) {
      inFlightCreations.delete(tempId);
      const latestList = getCachedSync<any[]>(cacheKey) || [];
      await setCached(
        cacheKey,
        latestList.filter((t) => Number(t.id) !== tempId)
      );
      if (onSyncError) {
        onSyncError(err?.message || "No se pudo guardar en el servidor.");
      }
    }
  })();
}

/**
 * Edita una tarea o examen (título, fecha o tipo) de forma instantánea en el store
 * y sincroniza con el servidor en segundo plano.
 */
export function updateTaskOptimistic(
  currentMonthKey: string,
  taskId: number,
  updates: TaskEditPayload,
  token: string,
  onSyncError?: (msg: string) => void
): void {
  const cleanTitle = updates.title.trim();
  if (!cleanTitle) return;

  const newMonthKey = updates.due_date.slice(0, 7);
  const oldCacheKey = `tasks_${currentMonthKey}`;
  const newCacheKey = `tasks_${newMonthKey}`;

  const oldList = getCachedSync<any[]>(oldCacheKey) || [];
  const existing = oldList.find((t) => Number(t.id) === taskId);
  if (!existing) return;

  const serializedTitle = serializeTaskTitle(cleanTitle, updates.isExam);
  const updatedItem = {
    ...existing,
    title: serializedTitle,
    due_date: updates.due_date,
    isExam: updates.isExam,
  };

  pendingTaskEdits.set(taskId, {
    title: cleanTitle,
    due_date: updates.due_date,
    isExam: updates.isExam,
  });

  if (oldCacheKey === newCacheKey) {
    const nextList = oldList.map((t) => (Number(t.id) === taskId ? updatedItem : t));
    void setCached(oldCacheKey, nextList);
  } else {
    const filteredOld = oldList.filter((t) => Number(t.id) !== taskId);
    const targetList = getCachedSync<any[]>(newCacheKey) || [];
    void setCached(oldCacheKey, filteredOld);
    void setCached(newCacheKey, [...targetList, updatedItem]);
  }

  // Si aún es una tarea temporal (id < 0), el callback de creación aplicará la edición al recibir realId
  if (taskId < 0) return;

  void (async () => {
    try {
      const bodyPayload = JSON.stringify({
        title: serializedTitle,
        due_date: updates.due_date,
      });

      try {
        await apiRequest(`/tasks/${taskId}`, { method: "PATCH", body: bodyPayload }, token);
      } catch {
        try {
          await apiRequest(`/tasks/${taskId}`, { method: "PUT", body: bodyPayload }, token);
        } catch {
          // Respaldo si el backend solo soporta POST + DELETE
          const recreated = await apiRequest(
            "/tasks",
            { method: "POST", body: bodyPayload },
            token
          );
          const newServerId = Number(recreated.id);
          if (updatedItem.completed) {
            await apiRequest(`/tasks/${newServerId}/toggle`, { method: "PATCH" }, token).catch(
              () => {}
            );
          }
          await apiRequest(`/tasks/${taskId}`, { method: "DELETE" }, token).catch(() => {});

          pendingTaskEdits.delete(taskId);
          const latest = getCachedSync<any[]>(newCacheKey) || [];
          await setCached(
            newCacheKey,
            latest.map((t) => (Number(t.id) === taskId ? { ...t, id: newServerId } : t))
          );
          return;
        }
      }

      pendingTaskEdits.delete(taskId);
    } catch (err: any) {
      pendingTaskEdits.delete(taskId);
      if (onSyncError) {
        onSyncError(err?.message || "No se pudo sincronizar la edición.");
      }
    }
  })();
}

/**
 * Elimina una tarea o examen al instante en memoria y sincroniza el DELETE en segundo plano.
 */
export function deleteTaskOptimistic(
  monthKey: string,
  taskId: number,
  token: string,
  onSyncError?: (msg: string) => void
): void {
  const cacheKey = `tasks_${monthKey}`;
  const currentList = getCachedSync<any[]>(cacheKey) || [];
  deletedTaskIds.add(taskId);
  pendingTaskCompletions.delete(taskId);
  pendingTaskEdits.delete(taskId);

  void setCached(
    cacheKey,
    currentList.filter((t) => Number(t.id) !== taskId)
  );

  if (taskId < 0) return;

  void (async () => {
    try {
      await apiRequest(`/tasks/${taskId}`, { method: "DELETE" }, token);
      deletedTaskIds.delete(taskId);
    } catch (err: any) {
      deletedTaskIds.delete(taskId);
      if (onSyncError) {
        onSyncError(err?.message || "No se pudo eliminar en el servidor.");
      }
    }
  })();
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

  void setCached(cacheKey, updatedList);

  if (taskId < 0) return;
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
  inFlightCreations.clear();
  deletedTaskIds.clear();
  pendingTaskEdits.clear();
}
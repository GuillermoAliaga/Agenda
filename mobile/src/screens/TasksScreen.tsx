import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { apiRequest } from "../api/client";
import { getCached, getCachedSync, setCached, subscribeCache } from "../cache/store";
import { useTheme } from "../theme";
import AppIcon from "../components/AppIcon";

const EXAM_PREFIX = "[EXAMEN] ";

type TaskFilter = "todas" | "hoy" | "examenes" | "completadas";

export type TaskItem = {
  id: number;
  title: string;
  due_date: string;
  completed: boolean;
  isExam: boolean;
};

type Props = {
  token: string;
};

function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function normalizeDateStr(raw: unknown, fallback: string): string {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : fallback;
}

function parseTaskTitle(rawTitle: unknown, explicitExam?: unknown): { title: string; isExam: boolean } {
  const str = String(rawTitle ?? "").trim();
  if (/^\[EXAMEN\]\s*/i.test(str)) {
    return {
      title: str.replace(/^\[EXAMEN\]\s*/i, "").trim(),
      isExam: true,
    };
  }
  return {
    title: str,
    isExam: Boolean(explicitExam),
  };
}

function serializeTaskTitle(title: string, isExam: boolean): string {
  const clean = title.trim().replace(/^\[EXAMEN\]\s*/i, "");
  return isExam ? `${EXAM_PREFIX}${clean}` : clean;
}

function normalizeTaskList(raw: unknown, fallbackDate: string): TaskItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item: any) => {
    const parsed = parseTaskTitle(item.title, item.isExam);
    return {
      id: Number(item.id),
      title: parsed.title,
      due_date: normalizeDateStr(item.due_date, fallbackDate),
      completed: Boolean(item.completed),
      isExam: parsed.isExam,
    };
  });
}

function toCachedTasksPayload(list: TaskItem[]) {
  return list.map((t) => ({
    id: t.id,
    title: serializeTaskTitle(t.title, t.isExam),
    due_date: t.due_date,
    completed: t.completed,
    isExam: t.isExam,
  }));
}

export default function TasksScreen({ token }: Props) {
  const { darkMode, colors } = useTheme();
  const todayStr = formatDate(new Date());

  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();
  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const monthLabel = currentMonth.toLocaleDateString("es-ES", {
    month: "long",
    year: "numeric",
  });

  const [tasks, setTasks] = useState<TaskItem[]>(() =>
    normalizeTaskList(getCachedSync(`tasks_${monthKey}`), todayStr)
  );
  const [newTask, setNewTask] = useState("");
  const [dueDate, setDueDate] = useState(todayStr);
  const [isExamMode, setIsExamMode] = useState(false);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>("todas");
  const [taskSearch, setTaskSearch] = useState("");
  const [syncing, setSyncing] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [addingTask, setAddingTask] = useState(false);

  const surfaceStyle = {
    backgroundColor: colors.card,
    borderColor: darkMode ? colors.borderSubtle : "transparent",
  };

  useEffect(() => {
    return subscribeCache<unknown>(`tasks_${monthKey}`, (updated) => {
      if (Array.isArray(updated)) {
        setTasks(normalizeTaskList(updated, todayStr));
      }
    });
  }, [monthKey, todayStr]);

  const loadTasks = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setSyncing(true);

      const cached = await getCached<unknown>(`tasks_${monthKey}`);
      if (Array.isArray(cached)) {
        setTasks(normalizeTaskList(cached, todayStr));
      } else if (!isRefresh) {
        setTasks([]);
      }

      try {
        const data = await apiRequest(
          `/tasks?month=${encodeURIComponent(monthKey)}`,
          { method: "GET" },
          token
        );
        const normalized = normalizeTaskList(data, todayStr);
        setTasks(normalized);
        setCached(`tasks_${monthKey}`, toCachedTasksPayload(normalized));
      } catch (err: any) {
        if (isRefresh) {
          Alert.alert("Error", err?.message || "No se pudieron cargar las tareas.");
        }
      } finally {
        setSyncing(false);
        setRefreshing(false);
      }
    },
    [token, monthKey, todayStr]
  );

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  const changeMonth = (delta: number) => {
    const next = new Date(year, month + delta, 1);
    const nextMonthKey = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    const cachedNext = getCachedSync(`tasks_${nextMonthKey}`);
    setTasks(Array.isArray(cachedNext) ? normalizeTaskList(cachedNext, todayStr) : []);
    setCurrentMonth(next);
    setDueDate(nextMonthKey === todayStr.slice(0, 7) ? todayStr : `${nextMonthKey}-01`);
  };

  async function handleAddTask() {
    const clean = newTask.trim();
    const cleanDate = dueDate.trim();
    if (!clean || addingTask) return;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      Alert.alert(
        "Fecha inválida",
        "Usa el formato AAAA-MM-DD (por ejemplo, 2026-12-03)."
      );
      return;
    }

    const payloadTitle = serializeTaskTitle(clean, isExamMode);

    setAddingTask(true);
    try {
      const created = await apiRequest(
        "/tasks",
        {
          method: "POST",
          body: JSON.stringify({ title: payloadTitle, due_date: cleanDate }),
        },
        token
      );

      const parsed = parseTaskTitle(created.title ?? payloadTitle, isExamMode);
      const normalized: TaskItem = {
        id: Number(created.id),
        title: parsed.title,
        due_date: normalizeDateStr(created.due_date, cleanDate),
        completed: Boolean(created.completed),
        isExam: parsed.isExam,
      };

      setNewTask("");

      const dueMonthKey = normalized.due_date.slice(0, 7);
      if (dueMonthKey !== monthKey) {
        const existingTargetMonth = normalizeTaskList(
          await getCached<unknown>(`tasks_${dueMonthKey}`),
          todayStr
        );
        const updatedTargetMonth = existingTargetMonth.some((t) => t.id === normalized.id)
          ? existingTargetMonth
          : [...existingTargetMonth, normalized];
        await setCached(`tasks_${dueMonthKey}`, toCachedTasksPayload(updatedTargetMonth));

        const [dy, dm] = normalized.due_date.split("-").map(Number);
        setTasks(updatedTargetMonth);
        setCurrentMonth(new Date(dy, dm - 1, 1));
      } else {
        setTasks((prev) => {
          const next = prev.some((t) => t.id === normalized.id)
            ? prev
            : [...prev, normalized];
          setCached(`tasks_${monthKey}`, toCachedTasksPayload(next));
          return next;
        });
      }
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo añadir.");
    } finally {
      setAddingTask(false);
    }
  }

  async function handleToggleTask(id: number) {
    const target = tasks.find((t) => t.id === id);
    if (!target) return;

    setTasks((prev) => {
      const next = prev.map((t) =>
        t.id === id ? { ...t, completed: !t.completed } : t
      );
      setCached(`tasks_${monthKey}`, toCachedTasksPayload(next));
      return next;
    });

    try {
      const updated = await apiRequest(`/tasks/${id}/toggle`, { method: "PATCH" }, token);
      setTasks((prev) => {
        const next = prev.map((t) =>
          t.id === id ? { ...t, completed: Boolean(updated.completed) } : t
        );
        setCached(`tasks_${monthKey}`, toCachedTasksPayload(next));
        return next;
      });
    } catch (err: any) {
      setTasks((prev) => {
        const reverted = prev.map((t) =>
          t.id === id ? { ...t, completed: target.completed } : t
        );
        setCached(`tasks_${monthKey}`, toCachedTasksPayload(reverted));
        return reverted;
      });
      Alert.alert("Error", err?.message || "No se pudo actualizar.");
    }
  }

  async function handleDeleteTask(id: number) {
    const prevTasks = tasks;
    const next = tasks.filter((t) => t.id !== id);
    setTasks(next);
    setCached(`tasks_${monthKey}`, toCachedTasksPayload(next));

    try {
      await apiRequest(`/tasks/${id}`, { method: "DELETE" }, token);
    } catch (err: any) {
      setTasks(prevTasks);
      setCached(`tasks_${monthKey}`, toCachedTasksPayload(prevTasks));
      Alert.alert("Error", err?.message || "No se pudo eliminar.");
    }
  }

  const pendingTasksCount = tasks.filter((t) => !t.completed).length;
  const completedMonthTasks = tasks.filter((t) => t.completed).length;
  const monthTaskPercent =
    tasks.length > 0 ? Math.round((completedMonthTasks / tasks.length) * 100) : 0;

  const filteredTasks = tasks
    .filter((t) => {
      if (taskFilter === "hoy") return t.due_date === todayStr;
      if (taskFilter === "examenes") return t.isExam;
      if (taskFilter === "completadas") return t.completed;
      return true;
    })
    .filter((t) => t.title.toLowerCase().includes(taskSearch.trim().toLowerCase()))
    .sort(
      (a, b) =>
        Number(a.completed) - Number(b.completed) || a.due_date.localeCompare(b.due_date)
    );

  const filterOptions: [TaskFilter, string][] = [
    ["todas", "Todas"],
    ["hoy", "Hoy"],
    ["examenes", "Exámenes"],
    ["completadas", "Hechas"],
  ];

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadTasks(true)}
          tintColor={colors.primary}
        />
      }
    >
      {/* Cabecera + Selector de mes */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <View style={styles.titleRow}>
            <Text style={[styles.heading, { color: colors.text }]}>Tareas</Text>
            {syncing && (
              <Text style={[styles.syncingTag, { color: colors.textMuted }]}>
                · Sincronizando
              </Text>
            )}
          </View>
        </View>

        <View
          style={[
            styles.monthSwitcher,
            {
              backgroundColor: colors.card,
              borderColor: darkMode ? colors.borderSubtle : "transparent",
            },
          ]}
        >
          <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.monthArrowBtn}>
            <Text style={[styles.monthArrowText, { color: colors.text }]}>‹</Text>
          </TouchableOpacity>
          <Text style={[styles.monthText, { color: colors.text }]}>{monthLabel}</Text>
          <TouchableOpacity onPress={() => changeMonth(1)} style={styles.monthArrowBtn}>
            <Text style={[styles.monthArrowText, { color: colors.text }]}>›</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Resumen compacto */}
      <View style={[styles.surface, styles.metricsCard, surfaceStyle]}>
        <View style={styles.metricsRow}>
          <View style={styles.metricBlock}>
            <Text style={[styles.metricNum, { color: colors.text }]}>
              {pendingTasksCount}
            </Text>
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              Pendientes
            </Text>
          </View>

          <View style={[styles.metricDivider, { backgroundColor: colors.borderSubtle }]} />

          <View style={styles.metricBlock}>
            <Text style={[styles.metricNum, { color: colors.emerald }]}>
              {completedMonthTasks}
            </Text>
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              Completadas
            </Text>
          </View>

          <View style={[styles.metricDivider, { backgroundColor: colors.borderSubtle }]} />

          <View style={styles.metricBlock}>
            <Text style={[styles.metricNum, { color: colors.primary }]}>
              {monthTaskPercent}%
            </Text>
            <Text style={[styles.metricLabel, { color: colors.textMuted }]}>
              Completado
            </Text>
          </View>
        </View>

        <View style={[styles.progressTrack, { backgroundColor: colors.pillBg }]}>
          <View
            style={[
              styles.progressFill,
              { width: `${monthTaskPercent}%`, backgroundColor: colors.primary },
            ]}
          />
        </View>
      </View>

      {/* Formulario añadir tarea o examen */}
      <View style={[styles.surface, styles.formCard, surfaceStyle]}>
        <View style={[styles.segmentedControl, { backgroundColor: colors.pillBg, marginBottom: 2 }]}>
          <TouchableOpacity
            onPress={() => setIsExamMode(false)}
            style={[
              styles.segmentItem,
              !isExamMode && [styles.segmentItemActive, { backgroundColor: colors.card }],
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                {
                  color: !isExamMode ? colors.text : colors.textMuted,
                  fontWeight: !isExamMode ? "600" : "500",
                },
              ]}
            >
              Tarea
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setIsExamMode(true)}
            style={[
              styles.segmentItem,
              isExamMode && [styles.segmentItemActive, { backgroundColor: colors.examSoft }],
            ]}
          >
            <Text
              style={[
                styles.segmentLabel,
                {
                  color: isExamMode ? colors.exam : colors.textMuted,
                  fontWeight: isExamMode ? "600" : "500",
                },
              ]}
            >
              Examen
            </Text>
          </TouchableOpacity>
        </View>

        <TextInput
          style={[
            styles.input,
            { backgroundColor: colors.inputBg, color: colors.text },
          ]}
          placeholder={
            isExamMode
              ? "Asignatura o tema del examen..."
              : "Nueva tarea..."
          }
          placeholderTextColor={colors.textMuted}
          value={newTask}
          onChangeText={setNewTask}
          onSubmitEditing={handleAddTask}
        />

        <View style={styles.addRow}>
          <TextInput
            style={[
              styles.input,
              styles.dateInput,
              { backgroundColor: colors.inputBg, color: colors.text },
            ]}
            placeholder="AAAA-MM-DD"
            placeholderTextColor={colors.textMuted}
            value={dueDate}
            onChangeText={setDueDate}
          />
          <TouchableOpacity
            onPress={handleAddTask}
            disabled={addingTask || !newTask.trim()}
            style={[
              styles.primaryBtn,
              { backgroundColor: isExamMode ? colors.exam : colors.primary },
              (addingTask || !newTask.trim()) && styles.disabled,
            ]}
          >
            <Text style={styles.primaryBtnText}>
              {addingTask ? "..." : isExamMode ? "+ Examen" : "+ Añadir"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Filtros + buscador + lista agrupada */}
      <View style={[styles.surface, surfaceStyle]}>
        <View style={[styles.segmentedControl, { backgroundColor: colors.pillBg }]}>
          {filterOptions.map(([key, label]) => {
            const active = taskFilter === key;
            return (
              <TouchableOpacity
                key={key}
                onPress={() => setTaskFilter(key)}
                style={[
                  styles.segmentItem,
                  active && [
                    styles.segmentItemActive,
                    { backgroundColor: colors.card },
                  ],
                ]}
              >
                <Text
                  style={[
                    styles.segmentLabel,
                    {
                      color: active ? colors.text : colors.textMuted,
                      fontWeight: active ? "600" : "500",
                    },
                  ]}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <TextInput
          style={[
            styles.searchInput,
            { backgroundColor: colors.inputBg, color: colors.text },
          ]}
          placeholder="Buscar..."
          placeholderTextColor={colors.textMuted}
          value={taskSearch}
          onChangeText={setTaskSearch}
        />

        {filteredTasks.length === 0 ? (
          <Text style={[styles.quietEmptyText, { color: colors.textMuted }]}>
            No hay elementos en esta vista.
          </Text>
        ) : (
          <View>
            {filteredTasks.map((task, idx) => {
              const isToday = task.due_date === todayStr;
              const isOverdue = !task.completed && task.due_date < todayStr;

              return (
                <View
                  key={task.id}
                  style={[
                    styles.taskRow,
                    idx < filteredTasks.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.borderSubtle,
                    },
                    { opacity: task.completed ? 0.65 : 1 },
                  ]}
                >
                  <TouchableOpacity
                    onPress={() => handleToggleTask(task.id)}
                    style={styles.taskLeftArea}
                  >
                    <View
                      style={[
                        styles.thingsCheckbox,
                        task.completed
                          ? {
                              backgroundColor: task.isExam ? colors.exam : colors.primary,
                              borderColor: task.isExam ? colors.exam : colors.primary,
                            }
                          : { borderColor: task.isExam ? colors.exam : colors.textMuted },
                      ]}
                    >
                      {task.completed && <Text style={styles.checkMark}>✓</Text>}
                    </View>
                    <Text
                      style={[
                        styles.taskTitleText,
                        { color: task.completed ? colors.textMuted : colors.text },
                        task.completed && styles.lineThrough,
                      ]}
                    >
                      {task.title}
                    </Text>
                  </TouchableOpacity>

                  <View style={styles.taskRightArea}>
                    {task.isExam && (
                      <View style={[styles.examBadge, { backgroundColor: colors.examSoft }]}>
                        <Text style={[styles.examBadgeText, { color: colors.exam }]}>
                          Examen
                        </Text>
                      </View>
                    )}

                    <Text
                      style={[
                        styles.dateTagText,
                        {
                          color: isOverdue
                            ? colors.danger
                            : task.isExam
                            ? colors.exam
                            : isToday
                            ? colors.primary
                            : colors.textMuted,
                        },
                      ]}
                    >
                      {isToday ? "Hoy" : task.due_date.slice(5)}
                    </Text>

                    <TouchableOpacity
                      onPress={() => handleDeleteTask(task.id)}
                      style={styles.deleteBtn}
                    >
                      <AppIcon name="x" size={14} color={colors.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 32,
    gap: 14,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 6,
  },
  heading: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.7,
  },
  syncingTag: {
    fontSize: 11,
  },
  monthSwitcher: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 11,
    padding: 3,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.03,
    shadowRadius: 4,
    elevation: 1,
  },
  monthArrowBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  monthArrowText: {
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 18,
  },
  monthText: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "capitalize",
    paddingHorizontal: 4,
  },
  surface: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 1,
  },
  metricsCard: {
    gap: 12,
    paddingVertical: 14,
  },
  metricsRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  metricBlock: {
    flex: 1,
    alignItems: "center",
  },
  metricNum: {
    fontSize: 21,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  metricLabel: {
    fontSize: 11,
    marginTop: 2,
  },
  metricDivider: {
    width: StyleSheet.hairlineWidth,
    height: 28,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 2,
  },
  formCard: {
    gap: 8,
  },
  input: {
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
  },
  addRow: {
    flexDirection: "row",
    gap: 8,
  },
  dateInput: {
    flex: 1,
  },
  primaryBtn: {
    paddingHorizontal: 16,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.45,
  },
  segmentedControl: {
    flexDirection: "row",
    borderRadius: 10,
    padding: 3,
    marginBottom: 10,
  },
  segmentItem: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: "center",
  },
  segmentItemActive: {
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 1,
  },
  segmentLabel: {
    fontSize: 12,
  },
  searchInput: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 13,
    marginBottom: 6,
  },
  quietEmptyText: {
    fontSize: 13,
    paddingVertical: 20,
    textAlign: "center",
  },
  taskRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
    gap: 8,
  },
  taskLeftArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
  },
  thingsCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.75,
    alignItems: "center",
    justifyContent: "center",
  },
  checkMark: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  taskTitleText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "500",
  },
  lineThrough: {
    textDecorationLine: "line-through",
  },
  taskRightArea: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  examBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  examBadgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
  dateTagText: {
    fontSize: 11,
    fontWeight: "600",
  },
  deleteBtn: {
    width: 26,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
  },
});
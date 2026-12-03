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
import { getCached, getCachedSync, setCached } from "../cache/store";
import { useTheme } from "../theme";
import AppIcon from "../components/AppIcon";

type TaskFilter = "todas" | "hoy" | "pendientes" | "completadas";

export type TaskItem = {
  id: number;
  title: string;
  due_date: string;
  completed: boolean;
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

function normalizeTaskList(raw: unknown, fallbackDate: string): TaskItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item: any) => ({
    id: Number(item.id),
    title: String(item.title ?? "").trim(),
    due_date: normalizeDateStr(item.due_date, fallbackDate),
    completed: Boolean(item.completed),
  }));
}

export default function TasksScreen({ token }: Props) {
  const { colors } = useTheme();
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
  const [taskFilter, setTaskFilter] = useState<TaskFilter>("todas");
  const [taskSearch, setTaskSearch] = useState("");
  const [syncing, setSyncing] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [addingTask, setAddingTask] = useState(false);

  const loadTasks = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setSyncing(true);

      // 1. Pintar caché local de inmediato (memoria o disco)
      const cached = await getCached<unknown>(`tasks_${monthKey}`);
      if (Array.isArray(cached)) {
        setTasks(normalizeTaskList(cached, todayStr));
      } else if (!isRefresh) {
        setTasks([]);
      }

      // 2. Sincronizar con el servidor en segundo plano
      try {
        const data = await apiRequest(
          `/tasks?month=${encodeURIComponent(monthKey)}`,
          { method: "GET" },
          token
        );
        const normalized = normalizeTaskList(data, todayStr);
        setTasks(normalized);
        setCached(`tasks_${monthKey}`, normalized);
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
    const title = newTask.trim();
    const cleanDate = dueDate.trim();
    if (!title || addingTask) return;

    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      Alert.alert(
        "Fecha inválida",
        "Usa el formato AAAA-MM-DD (por ejemplo, 2026-12-02)."
      );
      return;
    }

    setAddingTask(true);
    try {
      const created = await apiRequest(
        "/tasks",
        {
          method: "POST",
          body: JSON.stringify({ title, due_date: cleanDate }),
        },
        token
      );

      const normalized: TaskItem = {
        id: Number(created.id),
        title: String(created.title ?? title),
        due_date: normalizeDateStr(created.due_date, cleanDate),
        completed: Boolean(created.completed),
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
        await setCached(`tasks_${dueMonthKey}`, updatedTargetMonth);

        const [dy, dm] = normalized.due_date.split("-").map(Number);
        setTasks(updatedTargetMonth);
        setCurrentMonth(new Date(dy, dm - 1, 1));
      } else {
        setTasks((prev) => {
          const next = prev.some((t) => t.id === normalized.id)
            ? prev
            : [...prev, normalized];
          setCached(`tasks_${monthKey}`, next);
          return next;
        });
      }
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo añadir la tarea.");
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
      setCached(`tasks_${monthKey}`, next);
      return next;
    });

    try {
      const updated = await apiRequest(`/tasks/${id}/toggle`, { method: "PATCH" }, token);
      setTasks((prev) => {
        const next = prev.map((t) =>
          t.id === id ? { ...t, completed: Boolean(updated.completed) } : t
        );
        setCached(`tasks_${monthKey}`, next);
        return next;
      });
    } catch (err: any) {
      setTasks((prev) => {
        const reverted = prev.map((t) =>
          t.id === id ? { ...t, completed: target.completed } : t
        );
        setCached(`tasks_${monthKey}`, reverted);
        return reverted;
      });
      Alert.alert("Error", err?.message || "No se pudo actualizar la tarea.");
    }
  }

  async function handleDeleteTask(id: number) {
    const prevTasks = tasks;
    const next = tasks.filter((t) => t.id !== id);
    setTasks(next);
    setCached(`tasks_${monthKey}`, next);

    try {
      await apiRequest(`/tasks/${id}`, { method: "DELETE" }, token);
    } catch (err: any) {
      setTasks(prevTasks);
      setCached(`tasks_${monthKey}`, prevTasks);
      Alert.alert("Error", err?.message || "No se pudo eliminar la tarea.");
    }
  }

  const pendingTasksCount = tasks.filter((t) => !t.completed).length;
  const completedMonthTasks = tasks.filter((t) => t.completed).length;
  const monthTaskPercent =
    tasks.length > 0 ? Math.round((completedMonthTasks / tasks.length) * 100) : 0;

  const filteredTasks = tasks
    .filter((t) => {
      if (taskFilter === "hoy") return t.due_date === todayStr;
      if (taskFilter === "pendientes") return !t.completed;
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
    ["pendientes", "Pendientes"],
    ["completadas", "Completadas"],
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
          <View style={styles.eyebrowRow}>
            <Text style={[styles.eyebrow, { color: colors.primary }]}>
              ORGANIZACIÓN MENSUAL
            </Text>
            {syncing && (
              <Text style={[styles.syncingTag, { color: colors.textMuted }]}>
                · Sincronizando
              </Text>
            )}
          </View>
          <Text style={[styles.heading, { color: colors.text }]}>Tareas</Text>
        </View>

        <View
          style={[
            styles.monthSwitcher,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <TouchableOpacity onPress={() => changeMonth(-1)} style={styles.monthArrowBtn}>
            <Text style={[styles.monthArrowText, { color: colors.text }]}>←</Text>
          </TouchableOpacity>
          <Text style={[styles.monthText, { color: colors.text }]}>{monthLabel}</Text>
          <TouchableOpacity onPress={() => changeMonth(1)} style={styles.monthArrowBtn}>
            <Text style={[styles.monthArrowText, { color: colors.text }]}>→</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 3 Tarjetas de resumen */}
      <View style={styles.statsGrid}>
        <View style={styles.statsTopRow}>
          <View
            style={[
              styles.statCardHalf,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>
              Pendientes este mes
            </Text>
            <View style={styles.statBottom}>
              <Text style={[styles.statValue, { color: colors.text }]}>
                {pendingTasksCount}
              </Text>
              <View style={[styles.badgePill, { backgroundColor: colors.amberSoft }]}>
                <Text style={[styles.badgePillText, { color: colors.amber }]}>
                  Por hacer
                </Text>
              </View>
            </View>
          </View>

          <View
            style={[
              styles.statCardHalf,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>
              Completadas
            </Text>
            <View style={styles.statBottom}>
              <Text style={[styles.statValue, { color: colors.text }]}>
                {completedMonthTasks}
              </Text>
              <View style={[styles.badgePill, { backgroundColor: colors.emeraldSoft }]}>
                <Text style={[styles.badgePillText, { color: colors.emerald }]}>
                  Listas
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View
          style={[
            styles.statCardFull,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.efficiencyHeader}>
            <Text style={[styles.statLabel, { color: colors.textMuted }]}>
              Eficiencia mensual
            </Text>
            <Text style={[styles.efficiencyPct, { color: colors.primary }]}>
              {monthTaskPercent}%
            </Text>
          </View>
          <View style={[styles.progressTrack, { backgroundColor: colors.pillBg }]}>
            <View
              style={[
                styles.progressFill,
                { width: `${monthTaskPercent}%`, backgroundColor: colors.primary },
              ]}
            />
          </View>
          <Text style={[styles.efficiencySub, { color: colors.textMuted }]}>
            {completedMonthTasks} de {tasks.length} tareas cerradas
          </Text>
        </View>
      </View>

      {/* Tarjeta principal de creación, filtros y lista */}
      <View
        style={[
          styles.mainCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        {/* Formulario añadir tarea */}
        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          placeholder="Añadir nueva tarea..."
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
              {
                backgroundColor: colors.inputBg,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
            placeholder="AAAA-MM-DD"
            placeholderTextColor={colors.textMuted}
            value={dueDate}
            onChangeText={setDueDate}
          />
          <TouchableOpacity
            onPress={handleAddTask}
            disabled={addingTask}
            style={[
              styles.primaryBtn,
              { backgroundColor: colors.primary },
              addingTask && styles.disabled,
            ]}
          >
            <Text style={styles.primaryBtnText}>
              {addingTask ? "Añadiendo..." : "+ Añadir tarea"}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Barra de filtros + búsqueda */}
        <View style={[styles.filtersSection, { borderTopColor: colors.borderSubtle }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterPillsRow}
          >
            {filterOptions.map(([key, label]) => {
              const active = taskFilter === key;
              return (
                <TouchableOpacity
                  key={key}
                  onPress={() => setTaskFilter(key)}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor: active ? colors.text : colors.pillBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterPillText,
                      { color: active ? colors.card : colors.textSecondary },
                    ]}
                  >
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <TextInput
            style={[
              styles.searchInput,
              {
                backgroundColor: colors.inputBg,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
            placeholder="Buscar tarea..."
            placeholderTextColor={colors.textMuted}
            value={taskSearch}
            onChangeText={setTaskSearch}
          />
        </View>

        {/* Listado de tareas */}
        {filteredTasks.length === 0 ? (
          <View
            style={[
              styles.emptyDashedBox,
              { backgroundColor: colors.cardSubtle, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>
              No hay tareas en esta vista
            </Text>
            <Text style={[styles.emptySub, { color: colors.textMuted }]}>
              Cambia de filtro o añade una tarea arriba.
            </Text>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {filteredTasks.map((task) => {
              const isToday = task.due_date === todayStr;
              const isOverdue = !task.completed && task.due_date < todayStr;

              return (
                <View
                  key={task.id}
                  style={[
                    styles.taskCardRow,
                    {
                      backgroundColor: colors.cardSubtle,
                      borderColor: task.completed
                        ? colors.borderSubtle
                        : colors.border,
                      opacity: task.completed ? 0.72 : 1,
                    },
                  ]}
                >
                  <TouchableOpacity
                    onPress={() => handleToggleTask(task.id)}
                    style={styles.taskLeftArea}
                  >
                    <View
                      style={[
                        styles.checkboxCircle,
                        task.completed
                          ? {
                              backgroundColor: colors.primary,
                              borderColor: colors.primary,
                            }
                          : {
                              backgroundColor: colors.card,
                              borderColor: colors.border,
                            },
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
                    <View
                      style={[
                        styles.dateBadge,
                        {
                          backgroundColor: isOverdue
                            ? colors.dangerSoft
                            : isToday
                            ? colors.primarySoft
                            : colors.pillBg,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.dateBadgeText,
                          {
                            color: isOverdue
                              ? colors.danger
                              : isToday
                              ? colors.primaryText
                              : colors.textMuted,
                          },
                        ]}
                      >
                        {isToday
                          ? "Hoy"
                          : isOverdue
                          ? `Vencida · ${task.due_date}`
                          : task.due_date}
                      </Text>
                    </View>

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
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
    gap: 16,
  },
  headerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
  },
  eyebrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  syncingTag: {
    fontSize: 10,
    fontWeight: "500",
  },
  heading: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.5,
    marginTop: 2,
  },
  monthSwitcher: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 16,
    padding: 4,
  },
  monthArrowBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  monthArrowText: {
    fontSize: 14,
    fontWeight: "600",
  },
  monthText: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "capitalize",
    paddingHorizontal: 6,
  },
  statsGrid: {
    gap: 10,
  },
  statsTopRow: {
    flexDirection: "row",
    gap: 10,
  },
  statCardHalf: {
    flex: 1,
    borderRadius: 24,
    borderWidth: 1,
    padding: 15,
  },
  statCardFull: {
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: "500",
  },
  statBottom: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    marginTop: 8,
  },
  statValue: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  badgePill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgePillText: {
    fontSize: 10,
    fontWeight: "600",
  },
  efficiencyHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  efficiencyPct: {
    fontSize: 14,
    fontWeight: "700",
  },
  progressTrack: {
    height: 9,
    borderRadius: 999,
    overflow: "hidden",
    marginTop: 10,
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
  },
  efficiencySub: {
    fontSize: 11,
    marginTop: 8,
  },
  mainCard: {
    borderRadius: 28,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  input: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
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
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryBtnText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.6,
  },
  filtersSection: {
    paddingTop: 12,
    marginTop: 2,
    borderTopWidth: 1,
    gap: 10,
  },
  filterPillsRow: {
    flexDirection: "row",
    gap: 6,
  },
  filterPill: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 12,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: "600",
  },
  searchInput: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 9,
    fontSize: 13,
  },
  emptyDashedBox: {
    borderRadius: 20,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingVertical: 28,
    paddingHorizontal: 16,
    alignItems: "center",
    marginTop: 4,
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  emptySub: {
    fontSize: 12,
    textAlign: "center",
    marginTop: 4,
  },
  taskCardRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 13,
    borderRadius: 18,
    borderWidth: 1,
    gap: 8,
  },
  taskLeftArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  checkboxCircle: {
    width: 21,
    height: 21,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  checkMark: {
    color: "#FFFFFF",
    fontSize: 12,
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
  dateBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  dateBadgeText: {
    fontSize: 10,
    fontWeight: "600",
  },
  deleteBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
});
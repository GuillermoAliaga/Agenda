import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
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

const WEEKLY_MARKER = "__weekly__";

type Props = {
  token: string;
  username?: string;
  onNavigate: (tab: "home" | "tasks" | "habits" | "notes") => void;
};

type TaskSummary = {
  id: number;
  title: string;
  due_date: string;
  completed: boolean;
};

type HabitSummary = {
  id: number;
  name: string;
  unit: string;
  goal: number;
  logs: Record<string, number>;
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

function formatReadableDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString("es-ES", {
    day: "numeric",
    month: "short",
  });
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Buenos días";
  if (hour < 20) return "Buenas tardes";
  return "Buenas noches";
}

function getCurrentWeekDates(referenceDateStr: string): string[] {
  const [y, m, d] = referenceDateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const dayOfWeek = (date.getDay() + 6) % 7;
  const monday = new Date(y, m - 1, d - dayOfWeek);
  return Array.from({ length: 7 }, (_, i) => {
    const curr = new Date(monday);
    curr.setDate(monday.getDate() + i);
    return formatDate(curr);
  });
}

function isWeeklyHabit(habit: HabitSummary): boolean {
  return habit.unit === WEEKLY_MARKER;
}

function isQuantifiableHabit(habit: HabitSummary): boolean {
  if (isWeeklyHabit(habit)) return false;
  return habit.goal > 1 || Boolean(habit.unit);
}

function getDailyStreak(habit: HabitSummary, todayStr: string): number {
  if (isWeeklyHabit(habit)) return 0;
  const target = Math.max(1, habit.goal);
  const [y, m, d] = todayStr.split("-").map(Number);
  const cursor = new Date(y, m - 1, d);

  const todayDone = (habit.logs?.[todayStr] || 0) >= target;
  if (!todayDone) {
    cursor.setDate(cursor.getDate() - 1);
  }

  let streak = 0;
  for (let i = 0; i < 31; i++) {
    const key = formatDate(cursor);
    if ((habit.logs?.[key] || 0) >= target) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

function normalizeTaskList(raw: unknown, fallbackDate: string): TaskSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((t: any) => ({
    id: Number(t.id),
    title: String(t.title ?? ""),
    due_date: normalizeDateStr(t.due_date, fallbackDate),
    completed: Boolean(t.completed),
  }));
}

export default function HomeScreen({ token, username, onNavigate }: Props) {
  const { colors } = useTheme();
  const todayStr = formatDate(new Date());
  const currentWeekDates = getCurrentWeekDates(todayStr);

  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  // Paso 1: mini burbuja "+" al tocar un día del calendario
  const [quickAddBubbleDate, setQuickAddBubbleDate] = useState<string | null>(null);

  // Paso 2: pop-up completo de agregar tarea al tocar el "+"
  const [dayModalVisible, setDayModalVisible] = useState(false);
  const [modalTaskTitle, setModalTaskTitle] = useState("");
  const [addingModalTask, setAddingModalTask] = useState(false);

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();
  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const monthLabel = currentMonth.toLocaleDateString("es-ES", {
    month: "long",
    year: "numeric",
  });

  const [syncing, setSyncing] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [tasks, setTasks] = useState<TaskSummary[]>(() =>
    normalizeTaskList(getCachedSync(`tasks_${monthKey}`), todayStr)
  );
  const [newTask, setNewTask] = useState("");
  const [addingTask, setAddingTask] = useState(false);

  const [habits, setHabits] = useState<HabitSummary[]>(() => {
    const cached = getCachedSync(`habits_${monthKey}`);
    return Array.isArray(cached) ? cached : [];
  });
  const [quickNote, setQuickNote] = useState<string>(() => {
    const cached = getCachedSync<any>("notes_all");
    return typeof cached?.quickNote === "string" ? cached.quickNote : "";
  });
  const [noteStatus, setNoteStatus] = useState<"idle" | "saving" | "saved">("idle");
  const quickNoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadDashboard = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setSyncing(true);

      const [cachedTasks, cachedHabits, cachedNotes] = await Promise.all([
        getCached<any>(`tasks_${monthKey}`),
        getCached<any>(`habits_${monthKey}`),
        getCached<any>("notes_all"),
      ]);

      if (Array.isArray(cachedTasks)) {
        setTasks(normalizeTaskList(cachedTasks, todayStr));
      }
      if (Array.isArray(cachedHabits)) {
        setHabits(cachedHabits);
      }
      if (typeof cachedNotes?.quickNote === "string") {
        setQuickNote(cachedNotes.quickNote);
      }

      try {
        const [tasksData, habitsData, notesData] = await Promise.all([
          apiRequest(`/tasks?month=${encodeURIComponent(monthKey)}`, { method: "GET" }, token),
          apiRequest(
            `/habits/month?month=${encodeURIComponent(monthKey)}`,
            { method: "GET" },
            token
          ),
          apiRequest("/notes", { method: "GET" }, token),
        ]);

        const normalizedTasks = normalizeTaskList(tasksData, todayStr);
        const normalizedHabits = Array.isArray(habitsData) ? habitsData : [];
        const fetchedQuick =
          typeof notesData?.quickNote === "string" ? notesData.quickNote : "";

        setTasks(normalizedTasks);
        setHabits(normalizedHabits);
        setQuickNote(fetchedQuick);

        setCached(`tasks_${monthKey}`, normalizedTasks);
        setCached(`habits_${monthKey}`, normalizedHabits);
        setCached("notes_all", notesData);
      } catch (err: any) {
        if (isRefresh) {
          Alert.alert("Error", err?.message || "No se pudo actualizar el resumen.");
        }
      } finally {
        setSyncing(false);
        setRefreshing(false);
      }
    },
    [token, monthKey, todayStr]
  );

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    return () => {
      if (quickNoteTimer.current) clearTimeout(quickNoteTimer.current);
    };
  }, []);

  const changeMonth = (delta: number) => {
    const next = new Date(year, month + delta, 1);
    setCurrentMonth(next);
    setQuickAddBubbleDate(null);
    const nextMonthKey = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    if (nextMonthKey === todayStr.slice(0, 7)) {
      setSelectedDate(todayStr);
    } else {
      setSelectedDate(`${nextMonthKey}-01`);
    }
  };

  // Al pulsar un día en el calendario: selecciona el día y muestra el mini pop-up "+"
  const handleSelectCalendarDay = (dateStr: string) => {
    setSelectedDate(dateStr);
    setQuickAddBubbleDate((prev) => (prev === dateStr ? null : dateStr));
  };

  // Al pulsar el "+" de la mini burbuja: abre el pop-up completo de agregar tarea
  const handleOpenFullDayModal = () => {
    if (quickAddBubbleDate) {
      setSelectedDate(quickAddBubbleDate);
    }
    setQuickAddBubbleDate(null);
    setModalTaskTitle("");
    setDayModalVisible(true);
  };

  async function createTaskForDate(rawTitle: string, targetDate: string): Promise<boolean> {
    const title = rawTitle.trim();
    if (!title) return false;

    const created = await apiRequest(
      "/tasks",
      {
        method: "POST",
        body: JSON.stringify({ title, due_date: targetDate }),
      },
      token
    );

    setTasks((prev) => {
      const next = [
        ...prev,
        {
          id: Number(created.id),
          title: String(created.title ?? title),
          due_date: normalizeDateStr(created.due_date, targetDate),
          completed: Boolean(created.completed),
        },
      ];
      setCached(`tasks_${monthKey}`, next);
      return next;
    });
    return true;
  }

  async function handleAddTask() {
    if (!newTask.trim() || addingTask) return;
    setAddingTask(true);
    try {
      const ok = await createTaskForDate(newTask, selectedDate);
      if (ok) setNewTask("");
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo añadir la tarea.");
    } finally {
      setAddingTask(false);
    }
  }

  async function handleAddModalTask() {
    if (!modalTaskTitle.trim() || addingModalTask) return;
    setAddingModalTask(true);
    try {
      const ok = await createTaskForDate(modalTaskTitle, selectedDate);
      if (ok) {
        setModalTaskTitle("");
        setDayModalVisible(false);
      }
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo añadir la tarea.");
    } finally {
      setAddingModalTask(false);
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
      setTasks((prev) =>
        prev.map((t) => (t.id === id ? { ...t, completed: target.completed } : t))
      );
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

  async function updateHabitToday(habit: HabitSummary) {
    const currentVal = habit.logs?.[todayStr] || 0;
    const nextVal = !isQuantifiableHabit(habit) ? (currentVal > 0 ? 0 : 1) : currentVal + 1;

    setHabits((prev) => {
      const next = prev.map((h) =>
        h.id === habit.id
          ? { ...h, logs: { ...(h.logs || {}), [todayStr]: nextVal } }
          : h
      );
      setCached(`habits_${monthKey}`, next);
      return next;
    });

    try {
      await apiRequest(
        `/habits/${habit.id}/log`,
        {
          method: "POST",
          body: JSON.stringify({ date: todayStr, value: nextVal }),
        },
        token
      );
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo actualizar el hábito.");
      loadDashboard();
    }
  }

  const saveQuickNoteToServer = async (content: string) => {
    setNoteStatus("saving");
    try {
      await apiRequest(
        "/notes/quick",
        {
          method: "PUT",
          body: JSON.stringify({ content }),
        },
        token
      );
      setNoteStatus("saved");
    } catch {
      setNoteStatus("idle");
    }
  };

  const handleQuickNoteChange = (value: string) => {
    setQuickNote(value);
    setNoteStatus("saving");
    if (quickNoteTimer.current) clearTimeout(quickNoteTimer.current);
    quickNoteTimer.current = setTimeout(() => {
      saveQuickNoteToServer(value);
    }, 500);
  };

  // --- Cálculos del progreso y calendario ---
  const selectedDayTasks = tasks.filter((t) => t.due_date === selectedDate);
  const completedDayTasks = selectedDayTasks.filter((t) => t.completed).length;
  const progressPercent =
    selectedDayTasks.length > 0
      ? Math.round((completedDayTasks / selectedDayTasks.length) * 100)
      : 0;

  const clampedPercent = Math.max(0, Math.min(100, progressPercent));
  const rightDeg = clampedPercent <= 50 ? (clampedPercent / 50) * 180 : 180;
  const leftDeg = clampedPercent <= 50 ? 0 : ((clampedPercent - 50) / 50) * 180;

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthDates = Array.from({ length: daysInMonth }, (_, i) =>
    formatDate(new Date(year, month, i + 1))
  );
  const startOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  const calendarCells: (string | null)[] = [
    ...Array(startOffset).fill(null),
    ...monthDates,
  ];
  while (calendarCells.length % 7 !== 0) {
    calendarCells.push(null);
  }
  const calendarWeeks: (string | null)[][] = [];
  for (let i = 0; i < calendarCells.length; i += 7) {
    calendarWeeks.push(calendarCells.slice(i, i + 7));
  }

  const getWeeklyCount = (habit: HabitSummary) =>
    currentWeekDates.reduce((acc, d) => acc + ((habit.logs?.[d] || 0) > 0 ? 1 : 0), 0);

  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadDashboard(true)}
            tintColor={colors.primary}
          />
        }
      >
        {/* Cabecera de saludo */}
        <View style={styles.headerBlock}>
          <View style={{ flex: 1 }}>
            <View style={styles.eyebrowRow}>
              <Text style={[styles.dateEyebrow, { color: colors.primary }]}>
                {formatReadableDate(selectedDate).toUpperCase()}
              </Text>
              {syncing && (
                <Text style={[styles.syncingTag, { color: colors.textMuted }]}>
                  · Sincronizando
                </Text>
              )}
            </View>
            <Text style={[styles.greetingTitle, { color: colors.text }]}>
              {getGreeting()}
              {username ? `, ${username}` : ""}
            </Text>
          </View>

          <View style={styles.topActions}>
            {selectedDate !== todayStr && (
              <TouchableOpacity
                onPress={() => {
                  const now = new Date();
                  setCurrentMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                  setSelectedDate(todayStr);
                  setQuickAddBubbleDate(null);
                }}
                style={[styles.pillBtn, { backgroundColor: colors.primarySoft }]}
              >
                <Text style={[styles.pillBtnText, { color: colors.primaryText }]}>
                  Hoy
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              onPress={() => onNavigate("habits")}
              style={[
                styles.pillBtn,
                { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.pillBtnText, { color: colors.text }]}>
                + Hábito
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Tarjeta 1: Progreso del día */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.cardHeader}>
            <View>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Progreso del día
              </Text>
              <Text style={[styles.cardSub, { color: colors.textMuted }]}>
                Tareas completadas
              </Text>
            </View>
            <View style={[styles.countBadge, { backgroundColor: colors.pillBg }]}>
              <Text style={[styles.countBadgeText, { color: colors.textSecondary }]}>
                {completedDayTasks}/{selectedDayTasks.length}
              </Text>
            </View>
          </View>

          {/* Anillo de progreso circular */}
          <View style={styles.ringWrapper}>
            <View style={[styles.ringBase, { backgroundColor: colors.pillBg }]}>
              <View style={styles.ringRightMask}>
                <View
                  style={[
                    styles.ringRotatorRight,
                    { transform: [{ rotate: `${rightDeg}deg` }] },
                  ]}
                >
                  <View
                    style={[
                      styles.ringFillLeftHalf,
                      { backgroundColor: colors.primary },
                    ]}
                  />
                </View>
              </View>

              <View style={styles.ringLeftMask}>
                <View
                  style={[
                    styles.ringRotatorLeft,
                    { transform: [{ rotate: `${leftDeg}deg` }] },
                  ]}
                >
                  <View
                    style={[
                      styles.ringFillRightHalf,
                      { backgroundColor: colors.primary },
                    ]}
                  />
                </View>
              </View>

              <View
                pointerEvents="none"
                style={[styles.ringOuterClip, { borderColor: colors.card }]}
              />

              <View style={[styles.ringInner, { backgroundColor: colors.card }]}>
                <Text style={[styles.ringPercent, { color: colors.text }]}>
                  {clampedPercent}%
                </Text>
                <Text style={[styles.ringCaption, { color: colors.textMuted }]}>
                  {selectedDayTasks.length === 0 ? "Libre" : "completado"}
                </Text>
              </View>
            </View>
          </View>

          <Text style={[styles.progressFooterText, { color: colors.textMuted }]}>
            {selectedDayTasks.length === 0
              ? "Añade tu primera tarea del día abajo"
              : clampedPercent === 100
              ? "¡Objetivo del día completado!"
              : `Te ${
                  selectedDayTasks.length - completedDayTasks === 1 ? "queda" : "quedan"
                } ${selectedDayTasks.length - completedDayTasks} por cerrar`}
          </Text>
        </View>

        {/* Tarjeta 2: Calendario mensual */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.calHeader}>
            <Text style={[styles.calMonthTitle, { color: colors.text }]}>
              {monthLabel}
            </Text>
            <View style={styles.calArrows}>
              <TouchableOpacity
                onPress={() => changeMonth(-1)}
                style={[styles.calArrowBtn, { backgroundColor: colors.pillBg }]}
              >
                <Text style={[styles.calArrowText, { color: colors.text }]}>←</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => changeMonth(1)}
                style={[styles.calArrowBtn, { backgroundColor: colors.pillBg }]}
              >
                <Text style={[styles.calArrowText, { color: colors.text }]}>→</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.weekDaysRow}>
            {["L", "M", "X", "J", "V", "S", "D"].map((d) => (
              <Text key={d} style={[styles.weekDayLabel, { color: colors.textMuted }]}>
                {d}
              </Text>
            ))}
          </View>

          <View style={{ gap: 6 }}>
            {calendarWeeks.map((week, wIdx) => (
              <View key={wIdx} style={styles.calWeekRow}>
                {week.map((dateStr, dIdx) => {
                  if (!dateStr) {
                    return <View key={`empty-${wIdx}-${dIdx}`} style={styles.calDayCell} />;
                  }

                  const dayTasks = tasks.filter((t) => t.due_date === dateStr);
                  const hasTasks = dayTasks.length > 0;
                  const allDone = hasTasks && dayTasks.every((t) => t.completed);
                  const isSelected = dateStr === selectedDate;
                  const isToday = dateStr === todayStr;

                  return (
                    <TouchableOpacity
                      key={dateStr}
                      onPress={() => handleSelectCalendarDay(dateStr)}
                      style={[
                        styles.calDayCell,
                        isSelected && { backgroundColor: colors.primary },
                        !isSelected &&
                          isToday && {
                            backgroundColor: colors.primarySoft,
                            borderWidth: 1,
                            borderColor: colors.primary,
                          },
                      ]}
                    >
                      <Text
                        style={[
                          styles.calDayNum,
                          {
                            color: isSelected
                              ? "#FFFFFF"
                              : isToday
                              ? colors.primaryText
                              : colors.text,
                          },
                        ]}
                      >
                        {Number(dateStr.split("-")[2])}
                      </Text>

                      {hasTasks && (
                        <View
                          style={[
                            styles.calDot,
                            {
                              backgroundColor: isSelected
                                ? "#FFFFFF"
                                : allDone
                                ? colors.emerald
                                : colors.primary,
                            },
                          ]}
                        />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>

          {/* Mini pop-up flotante con el "+" al tocar un día */}
          {quickAddBubbleDate && (
            <View style={styles.quickBubbleWrap}>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={handleOpenFullDayModal}
                style={[
                  styles.quickBubblePill,
                  {
                    backgroundColor: colors.cardSubtle,
                    borderColor: colors.primary,
                  },
                ]}
              >
                <View style={[styles.quickBubblePlusCircle, { backgroundColor: colors.primary }]}>
                  <Text style={styles.quickBubblePlusIcon}>+</Text>
                </View>
                <Text style={[styles.quickBubbleLabel, { color: colors.text }]}>
                  {quickAddBubbleDate === todayStr
                    ? "Hoy"
                    : formatShortDate(quickAddBubbleDate)}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={[styles.calLegend, { borderTopColor: colors.borderSubtle }]}>
            <View style={styles.legendItem}>
              <View style={[styles.calDot, { backgroundColor: colors.primary }]} />
              <Text style={[styles.legendText, { color: colors.textMuted }]}>
                Con tareas
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.calDot, { backgroundColor: colors.emerald }]} />
              <Text style={[styles.legendText, { color: colors.textMuted }]}>
                Completadas
              </Text>
            </View>
          </View>
        </View>

        {/* Tarjeta 3: Agenda del día */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.cardHeader}>
            <View>
              <Text style={[styles.sectionHeading, { color: colors.text }]}>
                Agenda del día
              </Text>
              <Text style={[styles.cardSub, { color: colors.textMuted }]}>
                {selectedDate}
              </Text>
            </View>
            <TouchableOpacity onPress={() => onNavigate("tasks")}>
              <Text style={[styles.linkText, { color: colors.primary }]}>
                Ver todas →
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.inlineForm}>
            <TextInput
              style={[
                styles.input,
                {
                  flex: 1,
                  backgroundColor: colors.inputBg,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              placeholder="¿Qué quieres lograr hoy?"
              placeholderTextColor={colors.textMuted}
              value={newTask}
              onChangeText={setNewTask}
              onSubmitEditing={handleAddTask}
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
                {addingTask ? "..." : "Añadir"}
              </Text>
            </TouchableOpacity>
          </View>

          {selectedDayTasks.length === 0 ? (
            <View
              style={[
                styles.emptyDashedBox,
                { backgroundColor: colors.cardSubtle, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>
                Día despejado
              </Text>
              <Text style={[styles.emptySub, { color: colors.textMuted }]}>
                No tienes tareas programadas para esta fecha.
              </Text>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              {selectedDayTasks.map((task) => (
                <View
                  key={task.id}
                  style={[
                    styles.taskItemRow,
                    {
                      backgroundColor: colors.cardSubtle,
                      borderColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <TouchableOpacity
                    onPress={() => handleToggleTask(task.id)}
                    style={styles.taskToggleArea}
                  >
                    <View
                      style={[
                        styles.checkboxCircle,
                        task.completed
                          ? { backgroundColor: colors.primary, borderColor: colors.primary }
                          : { backgroundColor: colors.card, borderColor: colors.border },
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

                  <TouchableOpacity
                    onPress={() => handleDeleteTask(task.id)}
                    style={styles.smallDeleteBtn}
                  >
                    <AppIcon name="x" size={14} color={colors.textMuted} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Tarjeta 4: Hábitos de hoy */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.sectionHeading, { color: colors.text }]}>
              Hábitos de hoy
            </Text>
            <TouchableOpacity onPress={() => onNavigate("habits")}>
              <Text style={[styles.linkText, { color: colors.primary }]}>
                Ver mes →
              </Text>
            </TouchableOpacity>
          </View>

          {habits.length === 0 ? (
            <View
              style={[
                styles.emptyDashedBox,
                { backgroundColor: colors.cardSubtle, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.emptySub, { color: colors.textMuted }]}>
                Crea tus hábitos en la pestaña Hábitos.
              </Text>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {habits.map((habit) => {
                const weekly = isWeeklyHabit(habit);
                const quantifiable = isQuantifiableHabit(habit);
                const val = habit.logs?.[todayStr] || 0;
                const weeklyCount = weekly ? getWeeklyCount(habit) : 0;
                const pct = weekly
                  ? Math.min(100, Math.round((weeklyCount / Math.max(1, habit.goal)) * 100))
                  : Math.min(100, Math.round((val / Math.max(1, habit.goal)) * 100));
                const streak = getDailyStreak(habit, todayStr);

                return (
                  <View
                    key={habit.id}
                    style={[
                      styles.habitMiniCard,
                      {
                        backgroundColor: colors.cardSubtle,
                        borderColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <View style={styles.habitMiniTop}>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <View style={styles.habitNameRow}>
                          <Text
                            style={[styles.habitMiniTitle, { color: colors.text }]}
                            numberOfLines={1}
                          >
                            {habit.name}
                          </Text>
                          {streak > 0 && (
                            <View
                              style={[
                                styles.streakPill,
                                { backgroundColor: colors.amberSoft },
                              ]}
                            >
                              <Text
                                style={[styles.streakText, { color: colors.amber }]}
                              >
                                🔥 {streak}
                              </Text>
                            </View>
                          )}
                        </View>
                        <Text style={[styles.habitMiniSub, { color: colors.textMuted }]}>
                          {weekly
                            ? `${weeklyCount} / ${habit.goal} esta semana`
                            : quantifiable
                            ? `${val} / ${habit.goal}${habit.unit ? ` ${habit.unit}` : ""}`
                            : val > 0
                            ? "Completado hoy"
                            : "Pendiente hoy"}
                        </Text>
                      </View>

                      <TouchableOpacity
                        onPress={() => updateHabitToday(habit)}
                        style={[
                          styles.habitActionBtn,
                          {
                            backgroundColor:
                              pct >= 100 ? colors.emerald : colors.primary,
                          },
                        ]}
                      >
                        <Text style={styles.habitActionText}>
                          {quantifiable ? "+1" : val > 0 ? "✓" : "Marcar"}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View
                      style={[styles.miniTrack, { backgroundColor: colors.pillBg }]}
                    >
                      <View
                        style={[
                          styles.miniFill,
                          {
                            width: `${pct}%`,
                            backgroundColor:
                              pct >= 100 ? colors.emerald : colors.primary,
                          },
                        ]}
                      />
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Tarjeta 5: Notas rápidas */}
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.cardHeader}>
            <View style={styles.noteHeaderLeft}>
              <Text style={[styles.cardTitle, { color: colors.text }]}>
                Notas rápidas
              </Text>
              {noteStatus !== "idle" && (
                <Text style={[styles.syncBadge, { color: colors.textMuted }]}>
                  {noteStatus === "saving" ? "· Guardando..." : "· Guardado"}
                </Text>
              )}
            </View>

            <View style={styles.noteHeaderActions}>
              {Boolean(quickNote.trim()) && (
                <TouchableOpacity onPress={() => handleQuickNoteChange("")}>
                  <Text style={[styles.clearText, { color: colors.textMuted }]}>
                    Limpiar
                  </Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => onNavigate("notes")}>
                <Text style={[styles.linkText, { color: colors.primary }]}>
                  Abrir notas →
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <TextInput
            style={[
              styles.quickTextarea,
              {
                backgroundColor: colors.inputBg,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
            placeholder="Apunta una idea rápida antes de que se escape..."
            placeholderTextColor={colors.textMuted}
            multiline
            value={quickNote}
            onChangeText={handleQuickNoteChange}
          />
        </View>
      </ScrollView>

      {/* Pop-up completo de agregar tarea (se abre al pulsar el "+" de la mini burbuja) */}
      <Modal
        visible={dayModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setDayModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setDayModalVisible(false)}
          />

          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalEyebrow, { color: colors.primary }]}>
                  {selectedDate === todayStr ? "HOY · " : ""}
                  {selectedDate}
                </Text>
                <Text style={[styles.modalTitle, { color: colors.text }]}>
                  {formatReadableDate(selectedDate)}
                </Text>
              </View>

              <TouchableOpacity
                onPress={() => setDayModalVisible(false)}
                style={[styles.modalCloseBtn, { backgroundColor: colors.pillBg }]}
              >
                <AppIcon name="x" size={15} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {selectedDayTasks.length > 0 && (
              <View style={styles.modalExistingList}>
                {selectedDayTasks.slice(0, 3).map((t) => (
                  <TouchableOpacity
                    key={t.id}
                    onPress={() => handleToggleTask(t.id)}
                    style={[
                      styles.modalMiniTask,
                      {
                        backgroundColor: colors.cardSubtle,
                        borderColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.modalMiniCheck,
                        t.completed
                          ? { backgroundColor: colors.primary, borderColor: colors.primary }
                          : { backgroundColor: colors.card, borderColor: colors.border },
                      ]}
                    >
                      {t.completed && <Text style={styles.checkMark}>✓</Text>}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.modalMiniTaskText,
                        { color: t.completed ? colors.textMuted : colors.text },
                        t.completed && styles.lineThrough,
                      ]}
                    >
                      {t.title}
                    </Text>
                  </TouchableOpacity>
                ))}
                {selectedDayTasks.length > 3 && (
                  <Text style={[styles.modalMoreText, { color: colors.textMuted }]}>
                    +{selectedDayTasks.length - 3} más en este día
                  </Text>
                )}
              </View>
            )}

            <TextInput
              style={[
                styles.modalInput,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              placeholder="Nueva tarea para este día..."
              placeholderTextColor={colors.textMuted}
              value={modalTaskTitle}
              onChangeText={setModalTaskTitle}
              onSubmitEditing={handleAddModalTask}
              autoFocus
            />

            <View style={styles.modalActionsRow}>
              <TouchableOpacity
                onPress={() => setDayModalVisible(false)}
                style={[styles.modalCancelBtn, { backgroundColor: colors.pillBg }]}
              >
                <Text style={[styles.modalCancelText, { color: colors.textSecondary }]}>
                  Cerrar
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleAddModalTask}
                disabled={addingModalTask || !modalTaskTitle.trim()}
                style={[
                  styles.modalSaveBtn,
                  { backgroundColor: colors.primary },
                  (addingModalTask || !modalTaskTitle.trim()) && styles.disabled,
                ]}
              >
                <Text style={styles.modalSaveText}>
                  {addingModalTask ? "Añadiendo..." : "+ Añadir tarea"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
    gap: 16,
  },
  headerBlock: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 10,
  },
  eyebrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  dateEyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
  },
  syncingTag: {
    fontSize: 10,
    fontWeight: "500",
  },
  greetingTitle: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.5,
    marginTop: 2,
  },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
  },
  pillBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  card: {
    borderRadius: 28,
    borderWidth: 1,
    padding: 18,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  sectionHeading: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  cardSub: {
    fontSize: 11,
    marginTop: 2,
  },
  countBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  countBadgeText: {
    fontSize: 12,
    fontWeight: "600",
  },
  ringWrapper: {
    alignItems: "center",
    justifyContent: "center",
    marginVertical: 8,
  },
  ringBase: {
    width: 144,
    height: 144,
    borderRadius: 72,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
    overflow: "hidden",
  },
  ringRightMask: {
    position: "absolute",
    right: 0,
    top: 0,
    width: 72,
    height: 144,
    overflow: "hidden",
  },
  ringLeftMask: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 72,
    height: 144,
    overflow: "hidden",
  },
  ringRotatorRight: {
    position: "absolute",
    left: -72,
    top: 0,
    width: 144,
    height: 144,
  },
  ringRotatorLeft: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 144,
    height: 144,
  },
  ringFillLeftHalf: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 72,
    height: 144,
  },
  ringFillRightHalf: {
    position: "absolute",
    right: 0,
    top: 0,
    width: 72,
    height: 144,
  },
  ringOuterClip: {
    position: "absolute",
    top: -33,
    left: -33,
    width: 210,
    height: 210,
    borderRadius: 105,
    borderWidth: 33,
  },
  ringInner: {
    width: 120,
    height: 120,
    borderRadius: 60,
    alignItems: "center",
    justifyContent: "center",
  },
  ringPercent: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.6,
  },
  ringCaption: {
    fontSize: 11,
    fontWeight: "500",
    marginTop: 1,
  },
  progressFooterText: {
    fontSize: 12,
    textAlign: "center",
    marginTop: 6,
  },
  calHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  calMonthTitle: {
    fontSize: 15,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  calArrows: {
    flexDirection: "row",
    gap: 6,
  },
  calArrowBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  calArrowText: {
    fontSize: 13,
    fontWeight: "700",
  },
  weekDaysRow: {
    flexDirection: "row",
    marginBottom: 8,
  },
  weekDayLabel: {
    flex: 1,
    textAlign: "center",
    fontSize: 11,
    fontWeight: "600",
  },
  calWeekRow: {
    flexDirection: "row",
    gap: 4,
  },
  calDayCell: {
    flex: 1,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  calDayNum: {
    fontSize: 12,
    fontWeight: "600",
  },
  calDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    marginTop: 3,
  },
  // Mini burbuja "+" al tocar un día
  quickBubbleWrap: {
    alignItems: "center",
    marginTop: 12,
  },
  quickBubblePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 5,
    paddingRight: 13,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1.5,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  quickBubblePlusCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  quickBubblePlusIcon: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "700",
    lineHeight: 18,
  },
  quickBubbleLabel: {
    fontSize: 12,
    fontWeight: "700",
    textTransform: "capitalize",
  },
  calLegend: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 16,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  legendText: {
    fontSize: 11,
  },
  linkText: {
    fontSize: 12,
    fontWeight: "600",
  },
  inlineForm: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 12,
  },
  input: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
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
  emptyDashedBox: {
    borderRadius: 18,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingVertical: 22,
    paddingHorizontal: 14,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  emptySub: {
    fontSize: 12,
    textAlign: "center",
    marginTop: 3,
  },
  taskItemRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  taskToggleArea: {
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
  smallDeleteBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  habitMiniCard: {
    padding: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  habitMiniTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  habitNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  habitMiniTitle: {
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  streakPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  streakText: {
    fontSize: 10,
    fontWeight: "700",
  },
  habitMiniSub: {
    fontSize: 11,
    marginTop: 2,
  },
  habitActionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  habitActionText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  miniTrack: {
    height: 6,
    borderRadius: 999,
    overflow: "hidden",
  },
  miniFill: {
    height: "100%",
    borderRadius: 999,
  },
  noteHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  syncBadge: {
    fontSize: 11,
  },
  noteHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  clearText: {
    fontSize: 11,
    fontWeight: "500",
  },
  quickTextarea: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 12,
    minHeight: 96,
    textAlignVertical: "top",
    fontSize: 14,
  },
  // Estilos del pop-up completo
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(9, 9, 11, 0.55)",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  modalCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 18,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.18,
    shadowRadius: 24,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 14,
  },
  modalEyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "700",
    textTransform: "capitalize",
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  modalExistingList: {
    gap: 6,
    marginBottom: 12,
  },
  modalMiniTask: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  modalMiniCheck: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  modalMiniTaskText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
  },
  modalMoreText: {
    fontSize: 11,
    textAlign: "right",
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
    marginBottom: 14,
  },
  modalActionsRow: {
    flexDirection: "row",
    gap: 8,
  },
  modalCancelBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: "600",
  },
  modalSaveBtn: {
    flex: 1.4,
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
  },
  modalSaveText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
});
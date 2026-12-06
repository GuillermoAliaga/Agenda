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
import {
  createTaskOptimistic,
  deleteTaskOptimistic,
  getCached,
  getCachedSync,
  setCached,
  subscribeCache,
  toggleTaskOptimistic,
  updateTaskOptimistic,
} from "../cache/store";
import { useTheme } from "../theme";
import AppIcon from "../components/AppIcon";

const WEEKLY_MARKER = "__weekly__";
const EXAM_PREFIX = "[EXAMEN] ";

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
  isExam: boolean;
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
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function getRelativeDayLabel(dateStr: string, todayStr: string): string {
  const [ty, tm, td] = todayStr.split("-").map(Number);
  const [y, m, d] = dateStr.split("-").map(Number);
  const todayDate = new Date(ty, tm - 1, td);
  const targetDate = new Date(y, m - 1, d);
  const diffDays = Math.round(
    (targetDate.getTime() - todayDate.getTime()) / (1000 * 60 * 60 * 24)
  );

  if (diffDays === 0) return "Hoy";
  if (diffDays === 1) return "Mañana";
  if (diffDays > 1 && diffDays <= 14) return `En ${diffDays} días · ${formatShortDate(dateStr)}`;
  return formatShortDate(dateStr);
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

function normalizeTaskList(raw: unknown, fallbackDate: string): TaskSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((t: any) => {
    const parsed = parseTaskTitle(t.title, t.isExam);
    return {
      id: Number(t.id),
      title: parsed.title,
      due_date: normalizeDateStr(t.due_date, fallbackDate),
      completed: Boolean(t.completed),
      isExam: parsed.isExam,
    };
  });
}

function toCachedTasksPayload(list: TaskSummary[]) {
  return list.map((t) => ({
    id: t.id,
    title: serializeTaskTitle(t.title, t.isExam),
    due_date: t.due_date,
    completed: t.completed,
    isExam: t.isExam,
  }));
}

export default function HomeScreen({ token, onNavigate }: Props) {
  const { darkMode, colors } = useTheme();
  const todayStr = formatDate(new Date());
  const currentWeekDates = getCurrentWeekDates(todayStr);

  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  // Paso 1: mini burbuja "+" al tocar un día del calendario
  const [quickAddBubbleDate, setQuickAddBubbleDate] = useState<string | null>(null);

  // Paso 2: pop-up completo al tocar el "+"
  const [dayModalVisible, setDayModalVisible] = useState(false);
  const [modalTaskTitle, setModalTaskTitle] = useState("");
  const [modalIsExam, setModalIsExam] = useState(false);

  // Pop-up de edición de tarea o examen existente
  const [editingTask, setEditingTask] = useState<TaskSummary | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editIsExam, setEditIsExam] = useState(false);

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

  const surfaceStyle = {
    backgroundColor: colors.card,
    borderColor: darkMode ? colors.borderSubtle : "transparent",
  };

  // Suscripción en tiempo real a cambios desde Tareas / Hábitos / Notas
  useEffect(() => {
    const unsubTasks = subscribeCache<unknown>(`tasks_${monthKey}`, (updated) => {
      if (Array.isArray(updated)) {
        setTasks(normalizeTaskList(updated, todayStr));
      }
    });
    const unsubHabits = subscribeCache<unknown>(`habits_${monthKey}`, (updated) => {
      if (Array.isArray(updated)) {
        setHabits(updated as HabitSummary[]);
      }
    });
    const unsubNotes = subscribeCache<any>("notes_all", (updated) => {
      if (typeof updated?.quickNote === "string") {
        setQuickNote(updated.quickNote);
      }
    });

    return () => {
      unsubTasks();
      unsubHabits();
      unsubNotes();
    };
  }, [monthKey, todayStr]);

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

        setCached(`tasks_${monthKey}`, toCachedTasksPayload(normalizedTasks));
        setCached(`habits_${monthKey}`, normalizedHabits);
        setCached("notes_all", notesData);

        const latestTasks = getCachedSync(`tasks_${monthKey}`);
        if (Array.isArray(latestTasks)) {
          setTasks(normalizeTaskList(latestTasks, todayStr));
        } else {
          setTasks(normalizedTasks);
        }
        setHabits(normalizedHabits);
        setQuickNote(fetchedQuick);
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

  const handleSelectCalendarDay = (dateStr: string) => {
    setSelectedDate(dateStr);
    setQuickAddBubbleDate((prev) => (prev === dateStr ? null : dateStr));
  };

  const handleOpenFullDayModal = () => {
    if (quickAddBubbleDate) {
      setSelectedDate(quickAddBubbleDate);
    }
    setQuickAddBubbleDate(null);
    setModalTaskTitle("");
    setModalIsExam(false);
    setDayModalVisible(true);
  };

  function handleAddTask() {
    const clean = newTask.trim();
    if (!clean) return;
    setNewTask("");
    createTaskOptimistic(clean, selectedDate, false, token, (msg) =>
      Alert.alert("Aviso de sincronización", msg)
    );
  }

  function handleAddModalTask() {
    const clean = modalTaskTitle.trim();
    if (!clean) return;
    createTaskOptimistic(clean, selectedDate, modalIsExam, token, (msg) =>
      Alert.alert("Aviso de sincronización", msg)
    );
    setModalTaskTitle("");
    setModalIsExam(false);
    setDayModalVisible(false);
  }

  function handleToggleTask(id: number) {
    toggleTaskOptimistic(monthKey, id, token);
  }

  function handleDeleteTask(id: number) {
    deleteTaskOptimistic(monthKey, id, token, (msg) =>
      Alert.alert("Error", msg)
    );
  }

  function openEditModal(task: TaskSummary) {
    setEditingTask(task);
    setEditTitle(task.title);
    setEditDate(task.due_date);
    setEditIsExam(task.isExam);
  }

  function handleSaveTaskEdit() {
    if (!editingTask) return;
    const cleanTitle = editTitle.trim();
    const cleanDate = editDate.trim();
    if (!cleanTitle) {
      Alert.alert("Campo vacío", "Escribe un título para la tarea o examen.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      Alert.alert("Fecha inválida", "Usa el formato AAAA-MM-DD.");
      return;
    }

    updateTaskOptimistic(
      monthKey,
      editingTask.id,
      {
        title: cleanTitle,
        due_date: cleanDate,
        isExam: editIsExam,
      },
      token,
      (msg) => Alert.alert("Aviso", msg)
    );
    setEditingTask(null);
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

  // --- Siguiente tarea y Próximo examen ---
  const sortedPendingRegular = tasks
    .filter((t) => !t.completed && !t.isExam)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
  const nextTask =
    sortedPendingRegular.find((t) => t.due_date >= todayStr) ||
    sortedPendingRegular[0] ||
    null;

  const sortedPendingExams = tasks
    .filter((t) => !t.completed && t.isExam)
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.id - b.id);
  const nextExam =
    sortedPendingExams.find((t) => t.due_date >= todayStr) ||
    sortedPendingExams[0] ||
    null;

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
        {/* Cabecera editorial limpia */}
        <View style={styles.headerBlock}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.mainDateHeading, { color: colors.text }]}>
              {selectedDate === todayStr ? "Hoy" : formatShortDate(selectedDate)}
            </Text>
            <View style={styles.dateSubRow}>
              <Text style={[styles.dateSubtitle, { color: colors.textMuted }]}>
                {formatReadableDate(selectedDate)}
              </Text>
              {syncing && (
                <Text style={[styles.syncingTag, { color: colors.textMuted }]}>
                  · Sincronizando
                </Text>
              )}
            </View>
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
              style={[styles.pillBtn, { backgroundColor: colors.pillBg }]}
            >
              <Text style={[styles.pillBtnText, { color: colors.text }]}>
                + Hábito
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Tarjeta destacada: Siguiente tarea */}
        <View style={[styles.surface, styles.highlightCard, surfaceStyle]}>
          <View style={styles.highlightTopRow}>
            <Text style={[styles.highlightEyebrow, { color: colors.primary }]}>
              SIGUIENTE TAREA
            </Text>
            {nextTask && (
              <View style={[styles.dayChipBadge, { backgroundColor: colors.primarySoft }]}>
                <Text style={[styles.dayChipBadgeText, { color: colors.primaryText }]}>
                  {getRelativeDayLabel(nextTask.due_date, todayStr)}
                </Text>
              </View>
            )}
          </View>

          {nextTask ? (
            <View style={styles.highlightMainRow}>
              <TouchableOpacity
                onPress={() => handleToggleTask(nextTask.id)}
                style={[styles.largeCheckbox, { borderColor: colors.primary }]}
              />
              <TouchableOpacity
                style={{ flex: 1 }}
                onPress={() => openEditModal(nextTask)}
              >
                <Text
                  style={[styles.highlightBigTitle, { color: colors.text }]}
                  numberOfLines={2}
                >
                  {nextTask.title}
                </Text>
                <Text style={[styles.highlightDateSub, { color: colors.textMuted }]}>
                  {formatReadableDate(nextTask.due_date)}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <Text style={[styles.highlightEmpty, { color: colors.textMuted }]}>
              No tienes tareas pendientes.
            </Text>
          )}
        </View>

        {/* Tarjeta destacada: Próximo examen */}
        <View
          style={[
            styles.surface,
            styles.highlightCard,
            {
              backgroundColor: colors.card,
              borderColor: nextExam ? colors.exam : darkMode ? colors.borderSubtle : "transparent",
            },
          ]}
        >
          <View style={styles.highlightTopRow}>
            <Text style={[styles.highlightEyebrow, { color: colors.exam }]}>
              PRÓXIMO EXAMEN
            </Text>
            {nextExam && (
              <View style={[styles.dayChipBadge, { backgroundColor: colors.examSoft }]}>
                <Text style={[styles.dayChipBadgeText, { color: colors.exam }]}>
                  {getRelativeDayLabel(nextExam.due_date, todayStr)}
                </Text>
              </View>
            )}
          </View>

          {nextExam ? (
            <View style={styles.highlightMainRow}>
              <TouchableOpacity
                onPress={() => handleToggleTask(nextExam.id)}
                style={[styles.largeCheckbox, { borderColor: colors.exam }]}
              />
              <TouchableOpacity
                style={{ flex: 1 }}
                onPress={() => openEditModal(nextExam)}
              >
                <Text
                  style={[styles.highlightBigTitle, { color: colors.text }]}
                  numberOfLines={2}
                >
                  {nextExam.title}
                </Text>
                <Text style={[styles.highlightDateSub, { color: colors.textMuted }]}>
                  {formatReadableDate(nextExam.due_date)}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <Text style={[styles.highlightEmpty, { color: colors.textMuted }]}>
              Ningún examen próximo programado.
            </Text>
          )}
        </View>

        {/* Progreso del día */}
        <View style={[styles.surface, styles.progressStrip, surfaceStyle]}>
          <View style={[styles.miniRingBase, { backgroundColor: colors.pillBg }]}>
            <View style={styles.miniRingRightMask}>
              <View
                style={[
                  styles.miniRingRotatorRight,
                  { transform: [{ rotate: `${rightDeg}deg` }] },
                ]}
              >
                <View
                  style={[
                    styles.miniRingFillLeft,
                    { backgroundColor: colors.primary },
                  ]}
                />
              </View>
            </View>

            <View style={styles.miniRingLeftMask}>
              <View
                style={[
                  styles.miniRingRotatorLeft,
                  { transform: [{ rotate: `${leftDeg}deg` }] },
                ]}
              >
                <View
                  style={[
                    styles.miniRingFillRight,
                    { backgroundColor: colors.primary },
                  ]}
                />
              </View>
            </View>

            <View style={[styles.miniRingInner, { backgroundColor: colors.card }]}>
              <Text style={[styles.miniRingPct, { color: colors.text }]}>
                {clampedPercent}%
              </Text>
            </View>
          </View>

          <View style={{ flex: 1 }}>
            <Text style={[styles.progressStripTitle, { color: colors.text }]}>
              {selectedDayTasks.length === 0
                ? "Día despejado"
                : clampedPercent === 100
                ? "Todo completado"
                : `${completedDayTasks} de ${selectedDayTasks.length} completadas`}
            </Text>
            <Text style={[styles.progressStripSub, { color: colors.textMuted }]}>
              {selectedDayTasks.length === 0
                ? "Toca un día del calendario para planificar"
                : clampedPercent === 100
                ? "Objetivo del día cumplido"
                : `Quedan ${selectedDayTasks.length - completedDayTasks} por cerrar`}
            </Text>
          </View>

          <View style={[styles.countPill, { backgroundColor: colors.pillBg }]}>
            <Text style={[styles.countPillText, { color: colors.textSecondary }]}>
              {completedDayTasks}/{selectedDayTasks.length}
            </Text>
          </View>
        </View>

        {/* Calendario mensual con doble punto si hay tarea y examen */}
        <View style={[styles.surface, surfaceStyle]}>
          <View style={styles.calHeader}>
            <Text style={[styles.calMonthTitle, { color: colors.text }]}>
              {monthLabel}
            </Text>
            <View style={styles.calArrows}>
              <TouchableOpacity
                onPress={() => changeMonth(-1)}
                style={[styles.calArrowBtn, { backgroundColor: colors.pillBg }]}
              >
                <Text style={[styles.calArrowText, { color: colors.text }]}>‹</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => changeMonth(1)}
                style={[styles.calArrowBtn, { backgroundColor: colors.pillBg }]}
              >
                <Text style={[styles.calArrowText, { color: colors.text }]}>›</Text>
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

          <View style={{ gap: 4 }}>
            {calendarWeeks.map((week, wIdx) => (
              <View key={wIdx} style={styles.calWeekRow}>
                {week.map((dateStr, dIdx) => {
                  if (!dateStr) {
                    return <View key={`empty-${wIdx}-${dIdx}`} style={styles.calDayCell} />;
                  }

                  const dayTasks = tasks.filter((t) => t.due_date === dateStr);
                  const regularTasks = dayTasks.filter((t) => !t.isExam);
                  const examTasks = dayTasks.filter((t) => t.isExam);

                  const hasRegular = regularTasks.length > 0;
                  const allRegularDone = hasRegular && regularTasks.every((t) => t.completed);

                  const hasAnyExam = examTasks.length > 0;
                  const hasPendingExam = examTasks.some((t) => !t.completed);
                  const allExamsDone = hasAnyExam && examTasks.every((t) => t.completed);

                  const isSelected = dateStr === selectedDate;
                  const isToday = dateStr === todayStr;

                  const cellBg = isSelected
                    ? hasAnyExam
                      ? colors.exam
                      : colors.primary
                    : hasPendingExam
                    ? colors.examSoft
                    : isToday
                    ? colors.primarySoft
                    : undefined;

                  const numColor = isSelected
                    ? "#FFFFFF"
                    : hasPendingExam
                    ? colors.exam
                    : isToday
                    ? colors.primaryText
                    : colors.text;

                  return (
                    <TouchableOpacity
                      key={dateStr}
                      onPress={() => handleSelectCalendarDay(dateStr)}
                      style={[
                        styles.calDayCell,
                        cellBg ? { backgroundColor: cellBg } : undefined,
                        !isSelected &&
                          isToday && {
                            borderWidth: 1,
                            borderColor: hasPendingExam ? colors.exam : colors.primary,
                          },
                      ]}
                    >
                      <Text
                        style={[
                          styles.calDayNum,
                          {
                            color: numColor,
                            fontWeight: isSelected || isToday || hasPendingExam ? "700" : "500",
                          },
                        ]}
                      >
                        {Number(dateStr.split("-")[2])}
                      </Text>

                      {(hasRegular || hasAnyExam) && (
                        <View style={styles.calDotsRow}>
                          {hasRegular && (
                            <View
                              style={[
                                styles.calDot,
                                {
                                  backgroundColor: isSelected
                                    ? "#FFFFFF"
                                    : allRegularDone
                                    ? colors.emerald
                                    : colors.primary,
                                },
                              ]}
                            />
                          )}
                          {hasAnyExam && (
                            <View
                              style={[
                                styles.calDot,
                                {
                                  backgroundColor: isSelected
                                    ? "#FFFFFF"
                                    : allExamsDone
                                    ? colors.emerald
                                    : colors.exam,
                                },
                              ]}
                            />
                          )}
                        </View>
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            ))}
          </View>

          {/* Mini burbuja flotante con "+" al tocar un día */}
          {quickAddBubbleDate && (
            <View style={styles.quickBubbleWrap}>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={handleOpenFullDayModal}
                style={[
                  styles.quickBubblePill,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.quickBubblePlusIcon}>+</Text>
                <Text style={styles.quickBubbleLabel}>
                  {quickAddBubbleDate === todayStr
                    ? "Hoy"
                    : formatShortDate(quickAddBubbleDate)}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Leyenda discreta */}
          <View style={[styles.calLegend, { borderTopColor: colors.borderSubtle }]}>
            <View style={styles.legendItem}>
              <View style={[styles.calDot, { backgroundColor: colors.primary }]} />
              <Text style={[styles.legendText, { color: colors.textMuted }]}>Tarea</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.calDot, { backgroundColor: colors.exam }]} />
              <Text style={[styles.legendText, { color: colors.textMuted }]}>Examen</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.calDot, { backgroundColor: colors.emerald }]} />
              <Text style={[styles.legendText, { color: colors.textMuted }]}>Hecho</Text>
            </View>
          </View>
        </View>

        {/* Agenda del día (tocar el texto edita la tarea o examen) */}
        <View style={[styles.surface, surfaceStyle]}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              Agenda del día
            </Text>
            <TouchableOpacity onPress={() => onNavigate("tasks")}>
              <Text style={[styles.linkText, { color: colors.primary }]}>
                Ver todas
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
                  color: colors.text,
                },
              ]}
              placeholder="Nueva tarea..."
              placeholderTextColor={colors.textMuted}
              value={newTask}
              onChangeText={setNewTask}
              onSubmitEditing={handleAddTask}
            />
            <TouchableOpacity
              onPress={handleAddTask}
              disabled={!newTask.trim()}
              style={[
                styles.primaryBtn,
                { backgroundColor: colors.primary },
                !newTask.trim() && styles.disabled,
              ]}
            >
              <Text style={styles.primaryBtnText}>Añadir</Text>
            </TouchableOpacity>
          </View>

          {selectedDayTasks.length === 0 ? (
            <Text style={[styles.quietEmptyText, { color: colors.textMuted }]}>
              Día libre. No hay tareas para esta fecha.
            </Text>
          ) : (
            <View>
              {selectedDayTasks.map((task, idx) => (
                <View
                  key={task.id}
                  style={[
                    styles.listRow,
                    idx < selectedDayTasks.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <TouchableOpacity
                    onPress={() => handleToggleTask(task.id)}
                    style={styles.checkboxHitArea}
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
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => openEditModal(task)}
                    style={styles.taskBodyHitArea}
                  >
                    <Text
                      style={[
                        styles.taskTitleText,
                        { color: task.completed ? colors.textMuted : colors.text },
                        task.completed && styles.lineThrough,
                      ]}
                    >
                      {task.title}
                    </Text>

                    {task.isExam && (
                      <View style={[styles.examBadge, { backgroundColor: colors.examSoft }]}>
                        <Text style={[styles.examBadgeText, { color: colors.exam }]}>
                          Examen
                        </Text>
                      </View>
                    )}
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

        {/* Hábitos de hoy */}
        <View style={[styles.surface, surfaceStyle]}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: colors.text }]}>
              Hábitos
            </Text>
            <TouchableOpacity onPress={() => onNavigate("habits")}>
              <Text style={[styles.linkText, { color: colors.primary }]}>
                Ver mes
              </Text>
            </TouchableOpacity>
          </View>

          {habits.length === 0 ? (
            <Text style={[styles.quietEmptyText, { color: colors.textMuted }]}>
              Crea tus hábitos en la pestaña Hábitos.
            </Text>
          ) : (
            <View>
              {habits.map((habit, idx) => {
                const weekly = isWeeklyHabit(habit);
                const quantifiable = isQuantifiableHabit(habit);
                const val = habit.logs?.[todayStr] || 0;
                const weeklyCount = weekly ? getWeeklyCount(habit) : 0;
                const pct = weekly
                  ? Math.min(100, Math.round((weeklyCount / Math.max(1, habit.goal)) * 100))
                  : Math.min(100, Math.round((val / Math.max(1, habit.goal)) * 100));
                const streak = getDailyStreak(habit, todayStr);
                const done = pct >= 100;

                return (
                  <View
                    key={habit.id}
                    style={[
                      styles.habitRow,
                      idx < habits.length - 1 && {
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <View style={styles.habitTopLine}>
                      <View style={{ flex: 1, marginRight: 10 }}>
                        <View style={styles.habitNameRow}>
                          <Text
                            style={[styles.habitTitle, { color: colors.text }]}
                            numberOfLines={1}
                          >
                            {habit.name}
                          </Text>
                          {streak > 0 && (
                            <Text style={[styles.streakLabel, { color: colors.amber }]}>
                              · {streak}d
                            </Text>
                          )}
                        </View>
                        <Text style={[styles.habitSub, { color: colors.textMuted }]}>
                          {weekly
                            ? `${weeklyCount} de ${habit.goal} esta semana`
                            : quantifiable
                            ? `${val} de ${habit.goal}${habit.unit ? ` ${habit.unit}` : ""}`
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
                            backgroundColor: done
                              ? colors.emeraldSoft
                              : colors.primarySoft,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.habitActionText,
                            { color: done ? colors.emerald : colors.primaryText },
                          ]}
                        >
                          {quantifiable ? "+1" : val > 0 ? "✓ Hecho" : "Marcar"}
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <View style={[styles.slimTrack, { backgroundColor: colors.pillBg }]}>
                      <View
                        style={[
                          styles.slimFill,
                          {
                            width: `${pct}%`,
                            backgroundColor: done ? colors.emerald : colors.primary,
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

        {/* Notas rápidas */}
        <View style={[styles.surface, surfaceStyle]}>
          <View style={styles.sectionHeader}>
            <View style={styles.noteHeaderLeft}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>
                Notas rápidas
              </Text>
              {noteStatus !== "idle" && (
                <Text style={[styles.syncBadge, { color: colors.textMuted }]}>
                  {noteStatus === "saving" ? "· Guardando" : "· Guardado"}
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
                  Abrir notas
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <TextInput
            style={[
              styles.quickTextarea,
              {
                backgroundColor: colors.inputBg,
                color: colors.text,
              },
            ]}
            placeholder="Apunta una idea rápida..."
            placeholderTextColor={colors.textMuted}
            multiline
            value={quickNote}
            onChangeText={handleQuickNoteChange}
          />
        </View>
      </ScrollView>

      {/* Modal 1: Añadir tarea o examen desde el "+" del calendario */}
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
              {
                backgroundColor: colors.card,
                borderColor: darkMode ? colors.borderSubtle : "transparent",
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.modalTitle, { color: colors.text }]}>
                  {formatReadableDate(selectedDate)}
                </Text>
                <Text style={[styles.modalSubDate, { color: colors.textMuted }]}>
                  {selectedDate === todayStr ? `Hoy · ${selectedDate}` : selectedDate}
                </Text>
              </View>

              <TouchableOpacity
                onPress={() => setDayModalVisible(false)}
                style={[styles.modalCloseBtn, { backgroundColor: colors.pillBg }]}
              >
                <AppIcon name="x" size={14} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Selector Tarea / Examen */}
            <View style={[styles.typeToggleRow, { backgroundColor: colors.pillBg }]}>
              <TouchableOpacity
                onPress={() => setModalIsExam(false)}
                style={[
                  styles.typeToggleBtn,
                  !modalIsExam && { backgroundColor: colors.card },
                ]}
              >
                <Text
                  style={[
                    styles.typeToggleText,
                    { color: !modalIsExam ? colors.text : colors.textMuted },
                  ]}
                >
                  Tarea
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setModalIsExam(true)}
                style={[
                  styles.typeToggleBtn,
                  modalIsExam && { backgroundColor: colors.examSoft },
                ]}
              >
                <Text
                  style={[
                    styles.typeToggleText,
                    { color: modalIsExam ? colors.exam : colors.textMuted },
                  ]}
                >
                  Examen
                </Text>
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
                      { backgroundColor: colors.cardSubtle },
                    ]}
                  >
                    <View
                      style={[
                        styles.modalMiniCheck,
                        t.completed
                          ? {
                              backgroundColor: t.isExam ? colors.exam : colors.primary,
                              borderColor: t.isExam ? colors.exam : colors.primary,
                            }
                          : { borderColor: t.isExam ? colors.exam : colors.textMuted },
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
                    {t.isExam && (
                      <Text style={{ fontSize: 10, fontWeight: "700", color: colors.exam }}>
                        Examen
                      </Text>
                    )}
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
                  color: colors.text,
                },
              ]}
              placeholder={
                modalIsExam
                  ? "Asignatura o tema del examen..."
                  : "Nueva tarea para este día..."
              }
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
                  Cancelar
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleAddModalTask}
                disabled={!modalTaskTitle.trim()}
                style={[
                  styles.modalSaveBtn,
                  { backgroundColor: modalIsExam ? colors.exam : colors.primary },
                  !modalTaskTitle.trim() && styles.disabled,
                ]}
              >
                <Text style={styles.modalSaveText}>
                  {modalIsExam ? "Añadir examen" : "Añadir tarea"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal 2: Editar tarea o examen existente */}
      <Modal
        visible={Boolean(editingTask)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingTask(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setEditingTask(null)}
          />

          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.card,
                borderColor: darkMode ? colors.borderSubtle : "transparent",
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>
                Editar {editIsExam ? "examen" : "tarea"}
              </Text>
              <TouchableOpacity
                onPress={() => setEditingTask(null)}
                style={[styles.modalCloseBtn, { backgroundColor: colors.pillBg }]}
              >
                <AppIcon name="x" size={14} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <View style={[styles.typeToggleRow, { backgroundColor: colors.pillBg }]}>
              <TouchableOpacity
                onPress={() => setEditIsExam(false)}
                style={[
                  styles.typeToggleBtn,
                  !editIsExam && { backgroundColor: colors.card },
                ]}
              >
                <Text
                  style={[
                    styles.typeToggleText,
                    { color: !editIsExam ? colors.text : colors.textMuted },
                  ]}
                >
                  Tarea
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setEditIsExam(true)}
                style={[
                  styles.typeToggleBtn,
                  editIsExam && { backgroundColor: colors.examSoft },
                ]}
              >
                <Text
                  style={[
                    styles.typeToggleText,
                    { color: editIsExam ? colors.exam : colors.textMuted },
                  ]}
                >
                  Examen
                </Text>
              </TouchableOpacity>
            </View>

            <TextInput
              style={[
                styles.modalInput,
                { backgroundColor: colors.inputBg, color: colors.text, marginBottom: 10 },
              ]}
              placeholder="Título..."
              placeholderTextColor={colors.textMuted}
              value={editTitle}
              onChangeText={setEditTitle}
              autoFocus
            />

            <TextInput
              style={[
                styles.modalInput,
                { backgroundColor: colors.inputBg, color: colors.text },
              ]}
              placeholder="Fecha (AAAA-MM-DD)"
              placeholderTextColor={colors.textMuted}
              value={editDate}
              onChangeText={setEditDate}
            />

            <View style={styles.modalActionsRow}>
              <TouchableOpacity
                onPress={() => setEditingTask(null)}
                style={[styles.modalCancelBtn, { backgroundColor: colors.pillBg }]}
              >
                <Text style={[styles.modalCancelText, { color: colors.textSecondary }]}>
                  Cancelar
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handleSaveTaskEdit}
                style={[
                  styles.modalSaveBtn,
                  { backgroundColor: editIsExam ? colors.exam : colors.primary },
                ]}
              >
                <Text style={styles.modalSaveText}>Guardar cambios</Text>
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
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 32,
    gap: 14,
  },
  headerBlock: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 2,
  },
  mainDateHeading: {
    fontSize: 28,
    fontWeight: "700",
    letterSpacing: -0.7,
    textTransform: "capitalize",
  },
  dateSubRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  dateSubtitle: {
    fontSize: 13,
    textTransform: "capitalize",
  },
  syncingTag: {
    fontSize: 11,
  },
  topActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pillBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  pillBtnText: {
    fontSize: 12,
    fontWeight: "600",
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
  highlightCard: {
    paddingVertical: 15,
    gap: 10,
  },
  highlightTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  highlightEyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  dayChipBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 7,
  },
  dayChipBadgeText: {
    fontSize: 11,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  highlightMainRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  largeCheckbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
  },
  highlightBigTitle: {
    fontSize: 19,
    fontWeight: "700",
    letterSpacing: -0.4,
  },
  highlightDateSub: {
    fontSize: 12,
    marginTop: 2,
    textTransform: "capitalize",
  },
  highlightEmpty: {
    fontSize: 14,
  },
  progressStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingVertical: 14,
  },
  miniRingBase: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    position: "relative",
  },
  miniRingRightMask: {
    position: "absolute",
    right: 0,
    top: 0,
    width: 23,
    height: 46,
    overflow: "hidden",
  },
  miniRingLeftMask: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 23,
    height: 46,
    overflow: "hidden",
  },
  miniRingRotatorRight: {
    position: "absolute",
    left: -23,
    top: 0,
    width: 46,
    height: 46,
  },
  miniRingRotatorLeft: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 46,
    height: 46,
  },
  miniRingFillLeft: {
    position: "absolute",
    left: 0,
    top: 0,
    width: 23,
    height: 46,
  },
  miniRingFillRight: {
    position: "absolute",
    right: 0,
    top: 0,
    width: 23,
    height: 46,
  },
  miniRingInner: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  miniRingPct: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  progressStripTitle: {
    fontSize: 15,
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  progressStripSub: {
    fontSize: 12,
    marginTop: 2,
  },
  countPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  countPillText: {
    fontSize: 12,
    fontWeight: "600",
  },
  calHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 14,
  },
  calMonthTitle: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.3,
    textTransform: "capitalize",
  },
  calArrows: {
    flexDirection: "row",
    gap: 6,
  },
  calArrowBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  calArrowText: {
    fontSize: 16,
    fontWeight: "600",
    lineHeight: 18,
  },
  weekDaysRow: {
    flexDirection: "row",
    marginBottom: 6,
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
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  calDayNum: {
    fontSize: 13,
  },
  calDotsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    marginTop: 2,
  },
  calDot: {
    width: 4.5,
    height: 4.5,
    borderRadius: 2.25,
  },
  quickBubbleWrap: {
    alignItems: "center",
    marginTop: 12,
  },
  quickBubblePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  quickBubblePlusIcon: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
    lineHeight: 17,
  },
  quickBubbleLabel: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  calLegend: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 16,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  legendItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  legendText: {
    fontSize: 11,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  linkText: {
    fontSize: 13,
    fontWeight: "600",
  },
  inlineForm: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 8,
  },
  input: {
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14,
  },
  primaryBtn: {
    paddingHorizontal: 15,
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
  quietEmptyText: {
    fontSize: 13,
    paddingVertical: 12,
    textAlign: "center",
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 11,
    gap: 8,
  },
  checkboxHitArea: {
    paddingVertical: 2,
    paddingRight: 2,
  },
  taskBodyHitArea: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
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
  examBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  examBadgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
  smallDeleteBtn: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  habitRow: {
    paddingVertical: 11,
  },
  habitTopLine: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  habitNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  habitTitle: {
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  streakLabel: {
    fontSize: 12,
    fontWeight: "700",
  },
  habitSub: {
    fontSize: 12,
    marginTop: 1,
  },
  habitActionBtn: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 8,
  },
  habitActionText: {
    fontSize: 12,
    fontWeight: "600",
  },
  slimTrack: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  slimFill: {
    height: "100%",
    borderRadius: 2,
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
    fontSize: 12,
    fontWeight: "500",
  },
  quickTextarea: {
    borderRadius: 12,
    padding: 12,
    minHeight: 88,
    textAlignVertical: "top",
    fontSize: 14,
    lineHeight: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.45)",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  modalCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.14,
    shadowRadius: 20,
    elevation: 8,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "700",
    letterSpacing: -0.3,
    textTransform: "capitalize",
  },
  modalSubDate: {
    fontSize: 12,
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  typeToggleRow: {
    flexDirection: "row",
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
  },
  typeToggleBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 8,
    alignItems: "center",
  },
  typeToggleText: {
    fontSize: 12,
    fontWeight: "600",
  },
  modalExistingList: {
    gap: 6,
    marginBottom: 12,
  },
  modalMiniTask: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
  },
  modalMiniCheck: {
    width: 18,
    height: 18,
    borderRadius: 5,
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
    borderRadius: 11,
    paddingHorizontal: 13,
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
    paddingVertical: 11,
    borderRadius: 11,
    alignItems: "center",
  },
  modalCancelText: {
    fontSize: 13,
    fontWeight: "600",
  },
  modalSaveBtn: {
    flex: 1.4,
    paddingVertical: 11,
    borderRadius: 11,
    alignItems: "center",
  },
  modalSaveText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "600",
  },
});
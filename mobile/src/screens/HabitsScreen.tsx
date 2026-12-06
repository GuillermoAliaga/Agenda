import React, { useCallback, useEffect, useState } from "react";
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
import { getCached, getCachedSync, setCached, subscribeCache } from "../cache/store";
import { useTheme } from "../theme";
import AppIcon from "../components/AppIcon";

const WEEKLY_MARKER = "__weekly__";

type HabitFrequency = "daily" | "quantifiable" | "weekly";

export type HabitItem = {
  id: number;
  name: string;
  unit: string;
  goal: number;
  logs: Record<string, number>;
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

function formatReadableDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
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

function isWeeklyHabit(habit: HabitItem): boolean {
  return habit.unit === WEEKLY_MARKER;
}

function isQuantifiableHabit(habit: HabitItem): boolean {
  if (isWeeklyHabit(habit)) return false;
  return habit.goal > 1 || Boolean(habit.unit);
}

function getDailyStreak(habit: HabitItem, todayStr: string): number {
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

function normalizeHabits(raw: unknown): HabitItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((h: any) => ({
    id: Number(h.id),
    name: String(h.name ?? ""),
    unit: String(h.unit ?? ""),
    goal: Math.max(1, Number(h.goal ?? 1)),
    logs: h.logs && typeof h.logs === "object" ? h.logs : {},
  }));
}

/**
 * Calcula un color progresivo desde muy claro (1 paso) hasta el verde completo (meta alcanzada).
 */
function getProgressiveCellStyle(
  val: number,
  goal: number,
  weekly: boolean,
  quantifiable: boolean,
  darkMode: boolean,
  emeraldColor: string,
  textSecondary: string
): { bg: string; textColor: string; badgeColor: string } {
  if (val <= 0) {
    return {
      bg: "transparent",
      textColor: textSecondary,
      badgeColor: textSecondary,
    };
  }

  const target = weekly ? 1 : Math.max(1, goal);
  const ratio = Math.min(1, val / target);

  if (ratio >= 1 || !quantifiable) {
    return {
      bg: emeraldColor,
      textColor: "#FFFFFF",
      badgeColor: "#FFFFFF",
    };
  }

  // Escala progresiva de opacidad entre 0.14 (muy claro) y 0.82 (casi lleno)
  const alpha = Number((0.14 + ratio * 0.68).toFixed(2));
  const bg = darkMode
    ? `rgba(52, 211, 153, ${alpha})`
    : `rgba(16, 185, 129, ${alpha})`;

  // Cuando la celda supera ~55% de intensidad, el texto pasa a blanco para mantener contraste
  const useLightText = ratio >= 0.55;
  return {
    bg,
    textColor: useLightText ? "#FFFFFF" : darkMode ? "#A7F3D0" : "#065F46",
    badgeColor: useLightText ? "#FFFFFF" : darkMode ? "#6EE7B7" : "#047857",
  };
}

export default function HabitsScreen({ token }: Props) {
  const { darkMode, colors } = useTheme();
  const todayStr = formatDate(new Date());
  const currentWeekDates = getCurrentWeekDates(todayStr);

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

  const [habits, setHabits] = useState<HabitItem[]>(() =>
    normalizeHabits(getCachedSync(`habits_${monthKey}`))
  );
  const [syncing, setSyncing] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [frequency, setFrequency] = useState<HabitFrequency>("daily");
  const [goalInput, setGoalInput] = useState("1");
  const [unitInput, setUnitInput] = useState("");
  const [creating, setCreating] = useState(false);

  // Pop-up de edición manual (para días anteriores o pulsación larga en hoy)
  const [editDayModal, setEditDayModal] = useState<{
    habit: HabitItem;
    dateStr: string;
    currentVal: number;
    isToday: boolean;
  } | null>(null);
  const [manualValueInput, setManualValueInput] = useState("0");

  const surfaceStyle = {
    backgroundColor: colors.card,
    borderColor: darkMode ? colors.borderSubtle : "transparent",
  };

  useEffect(() => {
    return subscribeCache<unknown>(`habits_${monthKey}`, (updated) => {
      if (Array.isArray(updated)) {
        setHabits(normalizeHabits(updated));
      }
    });
  }, [monthKey]);

  const loadHabits = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setSyncing(true);

      const cached = await getCached<unknown>(`habits_${monthKey}`);
      if (Array.isArray(cached)) {
        setHabits(normalizeHabits(cached));
      } else if (!isRefresh) {
        setHabits([]);
      }

      try {
        const data = await apiRequest(
          `/habits/month?month=${encodeURIComponent(monthKey)}`,
          { method: "GET" },
          token
        );
        const normalized = normalizeHabits(data);
        setHabits(normalized);
        setCached(`habits_${monthKey}`, normalized);
      } catch (err: any) {
        if (isRefresh) {
          Alert.alert("Error", err?.message || "No se pudieron cargar los hábitos.");
        }
      } finally {
        setSyncing(false);
        setRefreshing(false);
      }
    },
    [token, monthKey]
  );

  useEffect(() => {
    loadHabits();
  }, [loadHabits]);

  const changeMonth = (delta: number) => {
    const next = new Date(year, month + delta, 1);
    const nextMonthKey = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`;
    const cachedNext = getCachedSync(`habits_${nextMonthKey}`);
    setHabits(Array.isArray(cachedNext) ? normalizeHabits(cachedNext) : []);
    setCurrentMonth(next);
  };

  async function handleCreateHabit() {
    const cleanName = name.trim();
    if (!cleanName || creating) return;

    const parsedGoal = Math.max(1, parseInt(goalInput, 10) || 1);
    const finalGoal = frequency === "daily" ? 1 : parsedGoal;
    const finalUnit =
      frequency === "weekly"
        ? WEEKLY_MARKER
        : frequency === "quantifiable"
        ? unitInput.trim()
        : "";

    setCreating(true);
    try {
      const created = await apiRequest(
        "/habits",
        {
          method: "POST",
          body: JSON.stringify({
            name: cleanName,
            goal: finalGoal,
            unit: finalUnit,
          }),
        },
        token
      );

      const newItem: HabitItem = {
        id: Number(created.id),
        name: String(created.name ?? cleanName),
        unit: String(created.unit ?? finalUnit),
        goal: Math.max(1, Number(created.goal ?? finalGoal)),
        logs: created.logs && typeof created.logs === "object" ? created.logs : {},
      };

      setHabits((prev) => {
        const next = prev.some((h) => h.id === newItem.id) ? prev : [...prev, newItem];
        setCached(`habits_${monthKey}`, next);
        return next;
      });

      setName("");
      setGoalInput("1");
      setUnitInput("");
      setFrequency("daily");
      setShowForm(false);
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo crear el hábito.");
    } finally {
      setCreating(false);
    }
  }

  async function handleLogDate(habit: HabitItem, dateStr: string, explicitVal?: number) {
    if (dateStr > todayStr) return;

    const currentVal = habit.logs?.[dateStr] || 0;
    const quantifiable = isQuantifiableHabit(habit);

    const nextVal =
      explicitVal !== undefined
        ? Math.max(0, explicitVal)
        : !quantifiable
        ? currentVal > 0
          ? 0
          : 1
        : currentVal + 1;

    setHabits((prev) => {
      const next = prev.map((h) =>
        h.id === habit.id
          ? { ...h, logs: { ...(h.logs || {}), [dateStr]: nextVal } }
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
          body: JSON.stringify({ date: dateStr, value: nextVal }),
        },
        token
      );
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo actualizar el hábito.");
      loadHabits();
    }
  }

  function openDayManualModal(habit: HabitItem, dateStr: string) {
    if (dateStr > todayStr) return;
    const currentVal = habit.logs?.[dateStr] || 0;
    setManualValueInput(String(currentVal));
    setEditDayModal({
      habit,
      dateStr,
      currentVal,
      isToday: dateStr === todayStr,
    });
  }

  function handleCalendarCellPress(habit: HabitItem, dateStr: string) {
    if (dateStr > todayStr) return;

    const currentVal = habit.logs?.[dateStr] || 0;
    const quantifiable = isQuantifiableHabit(habit);

    if (dateStr === todayStr) {
      if (quantifiable) {
        void handleLogDate(habit, dateStr, currentVal + 1);
      } else {
        void handleLogDate(habit, dateStr, currentVal > 0 ? 0 : 1);
      }
      return;
    }

    openDayManualModal(habit, dateStr);
  }

  function handleConfirmDayEdit() {
    if (!editDayModal) return;
    const parsed = Math.max(0, parseInt(manualValueInput, 10) || 0);
    void handleLogDate(editDayModal.habit, editDayModal.dateStr, parsed);
    setEditDayModal(null);
  }

  function confirmDeleteHabit(habit: HabitItem) {
    Alert.alert(
      "Eliminar hábito",
      `¿Seguro que quieres eliminar "${habit.name}"?`,
      [
        { text: "Cancelar", style: "cancel" },
        {
          text: "Eliminar",
          style: "destructive",
          onPress: () => handleDeleteHabit(habit.id),
        },
      ]
    );
  }

  async function handleDeleteHabit(id: number) {
    const prevHabits = habits;
    const next = habits.filter((h) => h.id !== id);
    setHabits(next);
    setCached(`habits_${monthKey}`, next);

    try {
      await apiRequest(`/habits/${id}`, { method: "DELETE" }, token);
    } catch (err: any) {
      setHabits(prevHabits);
      setCached(`habits_${monthKey}`, prevHabits);
      Alert.alert("Error", err?.message || "No se pudo eliminar el hábito.");
    }
  }

  // Construcción de calendario mensual dividido por semanas (L - D)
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

  const getWeeklyCount = (habit: HabitItem) =>
    currentWeekDates.reduce((acc, d) => acc + ((habit.logs?.[d] || 0) > 0 ? 1 : 0), 0);

  const completedTodayCount = habits.filter((h) => {
    if (isWeeklyHabit(h)) return getWeeklyCount(h) >= h.goal;
    return (h.logs?.[todayStr] || 0) >= h.goal;
  }).length;

  const freqOptions: [HabitFrequency, string][] = [
    ["daily", "Diario"],
    ["quantifiable", "Cantidad"],
    ["weekly", "Semanal"],
  ];

  const modalIsQuantifiable = editDayModal
    ? isQuantifiableHabit(editDayModal.habit)
    : false;
  const modalUnitLabel = editDayModal?.habit.unit
    ? ` ${editDayModal.habit.unit}`
    : "";

  return (
    <>
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => loadHabits(true)}
            tintColor={colors.primary}
          />
        }
      >
        {/* Cabecera + Selector de mes */}
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <View style={styles.titleRow}>
              <Text style={[styles.heading, { color: colors.text }]}>Hábitos</Text>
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

        {/* Barra resumen + botón Nuevo hábito */}
        <View style={[styles.surface, styles.summaryBar, surfaceStyle]}>
          <View>
            <Text style={[styles.summaryValue, { color: colors.text }]}>
              {completedTodayCount} de {habits.length}
            </Text>
            <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>
              Cumplidos hoy
            </Text>
          </View>

          <TouchableOpacity
            onPress={() => setShowForm((prev) => !prev)}
            style={[
              styles.newHabitBtn,
              { backgroundColor: showForm ? colors.pillBg : colors.primary },
            ]}
          >
            <Text
              style={[
                styles.newHabitBtnText,
                { color: showForm ? colors.text : "#FFFFFF" },
              ]}
            >
              {showForm ? "Cancelar" : "+ Nuevo hábito"}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Formulario desplegable */}
        {showForm && (
          <View style={[styles.surface, styles.formCard, surfaceStyle]}>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: colors.inputBg, color: colors.text },
              ]}
              placeholder="Nombre del hábito (ej. Leer, Ver episodios...)"
              placeholderTextColor={colors.textMuted}
              value={name}
              onChangeText={setName}
            />

            <View style={[styles.segmentedControl, { backgroundColor: colors.pillBg }]}>
              {freqOptions.map(([key, label]) => {
                const active = frequency === key;
                return (
                  <TouchableOpacity
                    key={key}
                    onPress={() => {
                      setFrequency(key);
                      if (key === "weekly" && goalInput === "1") setGoalInput("3");
                      if (key === "quantifiable" && goalInput === "1") setGoalInput("8");
                    }}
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

            {frequency === "quantifiable" && (
              <View style={styles.goalRow}>
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1, backgroundColor: colors.inputBg, color: colors.text },
                  ]}
                  placeholder="Meta (ej. 8)"
                  placeholderTextColor={colors.textMuted}
                  keyboardType="number-pad"
                  value={goalInput}
                  onChangeText={setGoalInput}
                />
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1.5, backgroundColor: colors.inputBg, color: colors.text },
                  ]}
                  placeholder="Unidad (ej. episodios, vasos)"
                  placeholderTextColor={colors.textMuted}
                  value={unitInput}
                  onChangeText={setUnitInput}
                />
              </View>
            )}

            {frequency === "weekly" && (
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: colors.inputBg, color: colors.text },
                ]}
                placeholder="Días por semana (ej. 3)"
                placeholderTextColor={colors.textMuted}
                keyboardType="number-pad"
                value={goalInput}
                onChangeText={setGoalInput}
              />
            )}

            <TouchableOpacity
              onPress={handleCreateHabit}
              disabled={creating || !name.trim()}
              style={[
                styles.submitBtn,
                { backgroundColor: colors.primary },
                (creating || !name.trim()) && styles.disabled,
              ]}
            >
              <Text style={styles.submitBtnText}>
                {creating ? "Guardando..." : "Guardar hábito"}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Listado de hábitos */}
        {habits.length === 0 ? (
          <View style={[styles.surface, styles.emptyBox, surfaceStyle]}>
            <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>
              Sin hábitos todavía
            </Text>
            <Text style={[styles.emptySub, { color: colors.textMuted }]}>
              Pulsa "+ Nuevo hábito" para empezar a registrar tu constancia.
            </Text>
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            {habits.map((habit) => {
              const weekly = isWeeklyHabit(habit);
              const quantifiable = isQuantifiableHabit(habit);
              const todayVal = habit.logs?.[todayStr] || 0;
              const weeklyCount = weekly ? getWeeklyCount(habit) : 0;
              const streak = getDailyStreak(habit, todayStr);

              const todayPct = weekly
                ? Math.min(100, Math.round((weeklyCount / Math.max(1, habit.goal)) * 100))
                : Math.min(100, Math.round((todayVal / Math.max(1, habit.goal)) * 100));

              const completedDaysInMonth = monthDates.filter(
                (d) => (habit.logs?.[d] || 0) >= (weekly ? 1 : habit.goal)
              ).length;

              const doneToday = todayPct >= 100;

              return (
                <View key={habit.id} style={[styles.surface, styles.habitCard, surfaceStyle]}>
                  <View style={styles.habitTopRow}>
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <View style={styles.habitTitleRow}>
                        <Text style={[styles.habitName, { color: colors.text }]}>
                          {habit.name}
                        </Text>
                        {streak > 0 && (
                          <Text style={[styles.streakLabel, { color: colors.amber }]}>
                            · {streak}d racha
                          </Text>
                        )}
                      </View>

                      <Text style={[styles.habitMeta, { color: colors.textMuted }]}>
                        {weekly
                          ? `${weeklyCount} de ${habit.goal} esta semana · ${completedDaysInMonth}d mes`
                          : quantifiable
                          ? `Hoy: ${todayVal} de ${habit.goal}${habit.unit ? ` ${habit.unit}` : ""} · ${completedDaysInMonth}d mes`
                          : `${completedDaysInMonth} de ${daysInMonth} días este mes`}
                      </Text>
                    </View>

                    {/* Opción -1 arriba para restar si es cuantificable */}
                    <View style={styles.habitControls}>
                      {quantifiable && todayVal > 0 && (
                        <TouchableOpacity
                          onPress={() => handleLogDate(habit, todayStr, todayVal - 1)}
                          style={[styles.stepBtn, { backgroundColor: colors.pillBg }]}
                        >
                          <Text style={[styles.stepBtnText, { color: colors.text }]}>
                            -1
                          </Text>
                        </TouchableOpacity>
                      )}

                      {!quantifiable && (
                        <TouchableOpacity
                          onPress={() => handleLogDate(habit, todayStr)}
                          style={[
                            styles.logBtn,
                            {
                              backgroundColor: doneToday
                                ? colors.emeraldSoft
                                : colors.primarySoft,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.logBtnText,
                              { color: doneToday ? colors.emerald : colors.primaryText },
                            ]}
                          >
                            {todayVal > 0 ? "✓ Hecho" : "Marcar"}
                          </Text>
                        </TouchableOpacity>
                      )}

                      <TouchableOpacity
                        onPress={() => confirmDeleteHabit(habit)}
                        style={styles.deleteIconBtn}
                      >
                        <AppIcon name="x" size={14} color={colors.textMuted} />
                      </TouchableOpacity>
                    </View>
                  </View>

                  {/* Barra de progreso fina */}
                  <View style={[styles.slimTrack, { backgroundColor: colors.pillBg }]}>
                    <View
                      style={[
                        styles.slimFill,
                        {
                          width: `${todayPct}%`,
                          backgroundColor: doneToday ? colors.emerald : colors.primary,
                        },
                      ]}
                    />
                  </View>

                  {/* Calendario amplio dividido por semanas (L M X J V S D) */}
                  <View style={styles.weeklyCalWrap}>
                    <View style={styles.weekHeaderRow}>
                      {["L", "M", "X", "J", "V", "S", "D"].map((dayLetter) => (
                        <Text
                          key={dayLetter}
                          style={[styles.weekHeaderLetter, { color: colors.textMuted }]}
                        >
                          {dayLetter}
                        </Text>
                      ))}
                    </View>

                    <View style={styles.weeksStack}>
                      {calendarWeeks.map((week, wIdx) => (
                        <View
                          key={wIdx}
                          style={[
                            styles.weekBlockRow,
                            { backgroundColor: colors.cardSubtle },
                          ]}
                        >
                          {week.map((dateStr, dIdx) => {
                            if (!dateStr) {
                              return (
                                <View
                                  key={`empty-${wIdx}-${dIdx}`}
                                  style={styles.weekDayCell}
                                />
                              );
                            }

                            const isFuture = dateStr > todayStr;
                            const isToday = dateStr === todayStr;
                            const val = isFuture ? 0 : habit.logs?.[dateStr] || 0;
                            const isDone = weekly ? val > 0 : val >= habit.goal;
                            const dayNumber = Number(dateStr.split("-")[2]);

                            const cellStyle = getProgressiveCellStyle(
                              val,
                              habit.goal,
                              weekly,
                              quantifiable,
                              darkMode,
                              colors.emerald,
                              colors.textSecondary
                            );

                            return (
                              <TouchableOpacity
                                key={dateStr}
                                disabled={isFuture}
                                activeOpacity={0.75}
                                onPress={() => handleCalendarCellPress(habit, dateStr)}
                                onLongPress={() => {
                                  if (isToday) {
                                    openDayManualModal(habit, dateStr);
                                  }
                                }}
                                delayLongPress={320}
                                style={[
                                  styles.weekDayCell,
                                  {
                                    backgroundColor: cellStyle.bg,
                                    borderWidth: isToday && !isDone ? 1.5 : 0,
                                    borderColor: colors.primary,
                                    opacity: isFuture ? 0.35 : 1,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.weekDayNum,
                                    {
                                      color: isFuture
                                        ? colors.textMuted
                                        : isToday && val === 0
                                        ? colors.primary
                                        : cellStyle.textColor,
                                      fontWeight: isDone || isToday ? "700" : "600",
                                    },
                                  ]}
                                >
                                  {dayNumber}
                                </Text>
                                {!isFuture && quantifiable && val > 0 && (
                                  <Text
                                    style={[
                                      styles.cellCountBadge,
                                      { color: cellStyle.badgeColor },
                                    ]}
                                  >
                                    {val}
                                  </Text>
                                )}
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      ))}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Pop-up de edición manual (día anterior o mantener pulsado Hoy) */}
      <Modal
        visible={Boolean(editDayModal)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditDayModal(null)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setEditDayModal(null)}
          />

          {editDayModal && (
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
                    {editDayModal.habit.name}
                  </Text>
                  <Text style={[styles.modalSubDate, { color: colors.textMuted }]}>
                    {editDayModal.isToday
                      ? `Hoy · ${formatReadableDate(editDayModal.dateStr)}`
                      : formatReadableDate(editDayModal.dateStr)}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => setEditDayModal(null)}
                  style={[styles.modalCloseBtn, { backgroundColor: colors.pillBg }]}
                >
                  <AppIcon name="x" size={14} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <View
                style={[
                  styles.currentSummaryBox,
                  { backgroundColor: colors.cardSubtle },
                ]}
              >
                <Text style={[styles.currentSummaryText, { color: colors.text }]}>
                  {modalIsQuantifiable
                    ? `Registro actual: ${editDayModal.currentVal}${modalUnitLabel}`
                    : editDayModal.currentVal > 0
                    ? "Estado actual: Completado"
                    : "Estado actual: Sin completar"}
                </Text>
                <Text style={[styles.confirmQuestionText, { color: colors.textMuted }]}>
                  {editDayModal.isToday
                    ? "Introduce directamente la cantidad total de hoy:"
                    : "¿Seguro que quieres editar este día?"}
                </Text>
              </View>

              {modalIsQuantifiable ? (
                <View style={styles.manualStepperRow}>
                  <TouchableOpacity
                    onPress={() => {
                      const curr = Math.max(0, parseInt(manualValueInput, 10) || 0);
                      setManualValueInput(String(Math.max(0, curr - 1)));
                    }}
                    style={[styles.modalStepBtn, { backgroundColor: colors.pillBg }]}
                  >
                    <Text style={[styles.modalStepBtnText, { color: colors.text }]}>-</Text>
                  </TouchableOpacity>

                  <TextInput
                    style={[
                      styles.manualNumInput,
                      { backgroundColor: colors.inputBg, color: colors.text },
                    ]}
                    keyboardType="number-pad"
                    value={manualValueInput}
                    onChangeText={setManualValueInput}
                    selectTextOnFocus
                    autoFocus
                  />

                  <TouchableOpacity
                    onPress={() => {
                      const curr = Math.max(0, parseInt(manualValueInput, 10) || 0);
                      setManualValueInput(String(curr + 1));
                    }}
                    style={[styles.modalStepBtn, { backgroundColor: colors.pillBg }]}
                  >
                    <Text style={[styles.modalStepBtnText, { color: colors.text }]}>+</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.booleanToggleRow}>
                  <TouchableOpacity
                    onPress={() => setManualValueInput("1")}
                    style={[
                      styles.booleanOptionBtn,
                      {
                        backgroundColor:
                          (parseInt(manualValueInput, 10) || 0) > 0
                            ? colors.emeraldSoft
                            : colors.pillBg,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.booleanOptionText,
                        {
                          color:
                            (parseInt(manualValueInput, 10) || 0) > 0
                              ? colors.emerald
                              : colors.textSecondary,
                        },
                      ]}
                    >
                      ✓ Completado
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setManualValueInput("0")}
                    style={[
                      styles.booleanOptionBtn,
                      {
                        backgroundColor:
                          (parseInt(manualValueInput, 10) || 0) === 0
                            ? colors.dangerSoft
                            : colors.pillBg,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.booleanOptionText,
                        {
                          color:
                            (parseInt(manualValueInput, 10) || 0) === 0
                              ? colors.danger
                              : colors.textSecondary,
                        },
                      ]}
                    >
                      Sin hacer
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              <View style={styles.modalActionsRow}>
                <TouchableOpacity
                  onPress={() => setEditDayModal(null)}
                  style={[styles.modalCancelBtn, { backgroundColor: colors.pillBg }]}
                >
                  <Text style={[styles.modalCancelText, { color: colors.textSecondary }]}>
                    Cancelar
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={handleConfirmDayEdit}
                  style={[styles.modalSaveBtn, { backgroundColor: colors.primary }]}
                >
                  <Text style={styles.modalSaveText}>Guardar cambio</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}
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
  summaryBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
  },
  summaryValue: {
    fontSize: 20,
    fontWeight: "700",
    letterSpacing: -0.4,
  },
  summaryLabel: {
    fontSize: 12,
    marginTop: 1,
  },
  newHabitBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  newHabitBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  formCard: {
    gap: 10,
  },
  input: {
    borderRadius: 11,
    paddingHorizontal: 13,
    paddingVertical: 11,
    fontSize: 14,
  },
  segmentedControl: {
    flexDirection: "row",
    borderRadius: 10,
    padding: 3,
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
  goalRow: {
    flexDirection: "row",
    gap: 8,
  },
  submitBtn: {
    paddingVertical: 12,
    borderRadius: 11,
    alignItems: "center",
  },
  submitBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.45,
  },
  emptyBox: {
    paddingVertical: 28,
    alignItems: "center",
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
  habitCard: {
    gap: 12,
  },
  habitTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  habitTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  habitName: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  streakLabel: {
    fontSize: 12,
    fontWeight: "700",
  },
  habitMeta: {
    fontSize: 12,
    marginTop: 2,
  },
  habitControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  stepBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  stepBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  logBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  logBtnText: {
    fontSize: 12,
    fontWeight: "600",
  },
  deleteIconBtn: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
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
  weeklyCalWrap: {
    marginTop: 2,
  },
  weekHeaderRow: {
    flexDirection: "row",
    marginBottom: 6,
    paddingHorizontal: 4,
  },
  weekHeaderLetter: {
    flex: 1,
    textAlign: "center",
    fontSize: 11,
    fontWeight: "700",
  },
  weeksStack: {
    gap: 6,
  },
  weekBlockRow: {
    flexDirection: "row",
    gap: 4,
    padding: 4,
    borderRadius: 11,
  },
  weekDayCell: {
    flex: 1,
    height: 40,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  weekDayNum: {
    fontSize: 13,
  },
  cellCountBadge: {
    fontSize: 9,
    fontWeight: "700",
    marginTop: 1,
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
  },
  modalSubDate: {
    fontSize: 12,
    marginTop: 2,
    textTransform: "capitalize",
  },
  modalCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  currentSummaryBox: {
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
    gap: 4,
  },
  currentSummaryText: {
    fontSize: 14,
    fontWeight: "600",
  },
  confirmQuestionText: {
    fontSize: 12,
  },
  manualStepperRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 16,
  },
  modalStepBtn: {
    width: 44,
    height: 44,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  modalStepBtnText: {
    fontSize: 20,
    fontWeight: "700",
  },
  manualNumInput: {
    flex: 1,
    height: 44,
    borderRadius: 11,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
  },
  booleanToggleRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 16,
  },
  booleanOptionBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 11,
    alignItems: "center",
  },
  booleanOptionText: {
    fontSize: 13,
    fontWeight: "600",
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
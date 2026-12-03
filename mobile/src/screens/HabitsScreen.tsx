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

export default function HabitsScreen({ token }: Props) {
  const { colors } = useTheme();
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

  // Formulario nuevo hábito
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [frequency, setFrequency] = useState<HabitFrequency>("daily");
  const [goalInput, setGoalInput] = useState("1");
  const [unitInput, setUnitInput] = useState("");
  const [creating, setCreating] = useState(false);

  const loadHabits = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setSyncing(true);

      // 1. Pintar caché local inmediatamente si existe
      const cached = await getCached<unknown>(`habits_${monthKey}`);
      if (Array.isArray(cached)) {
        setHabits(normalizeHabits(cached));
      } else if (!isRefresh) {
        setHabits([]);
      }

      // 2. Sincronizar con el servidor en segundo plano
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

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthDates = Array.from({ length: daysInMonth }, (_, i) =>
    formatDate(new Date(year, month, i + 1))
  );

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

  return (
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
          <View style={styles.eyebrowRow}>
            <Text style={[styles.eyebrow, { color: colors.primary }]}>
              CONSTANCIA MENSUAL
            </Text>
            {syncing && (
              <Text style={[styles.syncingTag, { color: colors.textMuted }]}>
                · Sincronizando
              </Text>
            )}
          </View>
          <Text style={[styles.heading, { color: colors.text }]}>Hábitos</Text>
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

      {/* Resumen rápido + botón Nuevo hábito */}
      <View
        style={[
          styles.summaryBar,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View>
          <Text style={[styles.summaryLabel, { color: colors.textMuted }]}>
            Cumplidos hoy
          </Text>
          <Text style={[styles.summaryValue, { color: colors.text }]}>
            {completedTodayCount}/{habits.length}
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

      {/* Formulario desplegable para crear hábito */}
      {showForm && (
        <View
          style={[
            styles.formCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.formTitle, { color: colors.text }]}>
            Crear nuevo hábito
          </Text>

          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.inputBg,
                borderColor: colors.border,
                color: colors.text,
              },
            ]}
            placeholder="Ej. Leer, Entrenar, Beber agua..."
            placeholderTextColor={colors.textMuted}
            value={name}
            onChangeText={setName}
          />

          <View style={styles.freqRow}>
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
                    styles.freqChip,
                    {
                      backgroundColor: active ? colors.primary : colors.pillBg,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.freqChipText,
                      { color: active ? "#FFFFFF" : colors.textSecondary },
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
                  {
                    flex: 1,
                    backgroundColor: colors.inputBg,
                    borderColor: colors.border,
                    color: colors.text,
                  },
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
                  {
                    flex: 1.5,
                    backgroundColor: colors.inputBg,
                    borderColor: colors.border,
                    color: colors.text,
                  },
                ]}
                placeholder="Unidad (ej. vasos, págs)"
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
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.border,
                  color: colors.text,
                },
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
        <View
          style={[
            styles.emptyDashedBox,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>
            Aún no tienes hábitos
          </Text>
          <Text style={[styles.emptySub, { color: colors.textMuted }]}>
            Pulsa "+ Nuevo hábito" para empezar a medir tu constancia.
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

            return (
              <View
                key={habit.id}
                style={[
                  styles.habitCard,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                {/* Cabecera de la tarjeta del hábito */}
                <View style={styles.habitTopRow}>
                  <View style={{ flex: 1, marginRight: 8 }}>
                    <View style={styles.habitTitleRow}>
                      <Text style={[styles.habitName, { color: colors.text }]}>
                        {habit.name}
                      </Text>
                      {streak > 0 && (
                        <View
                          style={[
                            styles.streakPill,
                            { backgroundColor: colors.amberSoft },
                          ]}
                        >
                          <Text style={[styles.streakText, { color: colors.amber }]}>
                            🔥 {streak}
                          </Text>
                        </View>
                      )}
                    </View>

                    <Text style={[styles.habitMeta, { color: colors.textMuted }]}>
                      {weekly
                        ? `${weeklyCount} / ${habit.goal} días esta semana · ${completedDaysInMonth} días en el mes`
                        : quantifiable
                        ? `Hoy: ${todayVal} / ${habit.goal}${habit.unit ? ` ${habit.unit}` : ""} · ${completedDaysInMonth} días cumplidos`
                        : `${completedDaysInMonth} / ${daysInMonth} días cumplidos este mes`}
                    </Text>
                  </View>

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

                    <TouchableOpacity
                      onPress={() => handleLogDate(habit, todayStr)}
                      style={[
                        styles.logBtn,
                        {
                          backgroundColor:
                            todayPct >= 100 ? colors.emerald : colors.primary,
                        },
                      ]}
                    >
                      <Text style={styles.logBtnText}>
                        {quantifiable ? "+1" : todayVal > 0 ? "✓ Hoy" : "Marcar hoy"}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      onPress={() => confirmDeleteHabit(habit)}
                      style={styles.deleteIconBtn}
                    >
                      <AppIcon name="x" size={14} color={colors.textMuted} />
                    </TouchableOpacity>
                  </View>
                </View>

                {/* Barra de progreso de hoy / semana */}
                <View style={[styles.progressTrack, { backgroundColor: colors.pillBg }]}>
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${todayPct}%`,
                        backgroundColor:
                          todayPct >= 100 ? colors.emerald : colors.primary,
                      },
                    ]}
                  />
                </View>

                {/* Cuadrícula de días del mes (pulsables para alternar cualquier día) */}
                <View style={styles.monthDotsGrid}>
                  {monthDates.map((dateStr, idx) => {
                    const val = habit.logs?.[dateStr] || 0;
                    const isDone = weekly ? val > 0 : val >= habit.goal;
                    const isPartial = !isDone && val > 0;
                    const isToday = dateStr === todayStr;

                    return (
                      <TouchableOpacity
                        key={dateStr}
                        onPress={() =>
                          handleLogDate(habit, dateStr, isDone ? 0 : habit.goal)
                        }
                        style={[
                          styles.dayChip,
                          {
                            backgroundColor: isDone
                              ? colors.emerald
                              : isPartial
                              ? colors.primarySoft
                              : colors.cardSubtle,
                            borderColor: isToday
                              ? colors.primary
                              : isDone
                              ? colors.emerald
                              : colors.borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.dayChipText,
                            {
                              color: isDone
                                ? "#FFFFFF"
                                : isToday
                                ? colors.primary
                                : colors.textMuted,
                            },
                          ]}
                        >
                          {idx + 1}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            );
          })}
        </View>
      )}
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
  summaryBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: "500",
  },
  summaryValue: {
    fontSize: 22,
    fontWeight: "700",
    letterSpacing: -0.4,
    marginTop: 2,
  },
  newHabitBtn: {
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderRadius: 15,
  },
  newHabitBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  formCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  formTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  input: {
    borderWidth: 1,
    borderRadius: 15,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  freqRow: {
    flexDirection: "row",
    gap: 8,
  },
  freqChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 13,
    alignItems: "center",
  },
  freqChipText: {
    fontSize: 12,
    fontWeight: "600",
  },
  goalRow: {
    flexDirection: "row",
    gap: 8,
  },
  submitBtn: {
    paddingVertical: 12,
    borderRadius: 15,
    alignItems: "center",
  },
  submitBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.6,
  },
  emptyDashedBox: {
    borderRadius: 24,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingVertical: 32,
    paddingHorizontal: 16,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  emptySub: {
    fontSize: 12,
    textAlign: "center",
    marginTop: 4,
  },
  habitCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 16,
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
    gap: 6,
  },
  habitName: {
    fontSize: 16,
    fontWeight: "700",
    flexShrink: 1,
  },
  streakPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  streakText: {
    fontSize: 11,
    fontWeight: "700",
  },
  habitMeta: {
    fontSize: 11,
    marginTop: 3,
  },
  habitControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  stepBtn: {
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 11,
  },
  stepBtnText: {
    fontSize: 12,
    fontWeight: "700",
  },
  logBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
  },
  logBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  deleteIconBtn: {
    width: 26,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  progressTrack: {
    height: 7,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
  },
  monthDotsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  dayChip: {
    width: 28,
    height: 28,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  dayChipText: {
    fontSize: 11,
    fontWeight: "600",
  },
});
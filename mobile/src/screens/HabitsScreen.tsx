import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import AppIcon from "../components/AppIcon";
import { apiRequest } from "../api/client";
import { useTheme } from "../theme";

const WEEKLY_MARKER = "__weekly__";

type HabitFrequency = "daily" | "weekly";
type HabitOptionKey =
  | "serie"
  | "leer_hojas"
  | "leer_min"
  | "agua"
  | "gimnasio"
  | "diario"
  | "personalizado";

interface HabitOptionConfig {
  key: HabitOptionKey;
  label: string;
  description: string;
  badge: string;
  icon: string;
  frequency: HabitFrequency;
  name: string;
  unit: string;
  goal: string;
}

const HABIT_OPTIONS: HabitOptionConfig[] = [
  {
    key: "serie",
    label: "Serie (Episodios)",
    description: "Mide cuántos episodios ves",
    badge: "ep",
    icon: "📺",
    frequency: "daily",
    name: "Serie",
    unit: "ep",
    goal: "2",
  },
  {
    key: "leer_hojas",
    label: "Leer (Hojas)",
    description: "Mide tu lectura por páginas/hojas",
    badge: "hojas",
    icon: "📖",
    frequency: "daily",
    name: "Leer",
    unit: "hojas",
    goal: "20",
  },
  {
    key: "leer_min",
    label: "Leer (Tiempo / min)",
    description: "Mide tu lectura por minutos",
    badge: "min",
    icon: "⏱️",
    frequency: "daily",
    name: "Leer",
    unit: "min",
    goal: "30",
  },
  {
    key: "agua",
    label: "Beber agua (Litros)",
    description: "Meta diaria de hidratación",
    badge: "L",
    icon: "💧",
    frequency: "daily",
    name: "Beber agua",
    unit: "L",
    goal: "3",
  },
  {
    key: "gimnasio",
    label: "Gimnasio (Por semana)",
    description: "Entrenamientos semanales",
    badge: "sem",
    icon: "🏋️",
    frequency: "weekly",
    name: "Gimnasio",
    unit: "",
    goal: "3",
  },
  {
    key: "diario",
    label: "Hábito diario (Sí / No)",
    description: "Marca un check cada día",
    badge: "diario",
    icon: "✓",
    frequency: "daily",
    name: "Caminar",
    unit: "",
    goal: "",
  },
  {
    key: "personalizado",
    label: "Personalizado",
    description: "Elige diario o semanal, unidad y meta",
    badge: "libre",
    icon: "✨",
    frequency: "daily",
    name: "",
    unit: "",
    goal: "",
  },
];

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

function getCellColors(
  value: number,
  goal: number,
  weekly: boolean,
  darkMode: boolean
): { bg: string; text: string } {
  if (!value || value <= 0) {
    return darkMode
      ? { bg: "#1F1F24", text: "#71717A" }
      : { bg: "#F4F4F5", text: "#A1A1AA" };
  }
  if (weekly) {
    return { bg: "#2563EB", text: "#FFFFFF" };
  }
  const ratio = value / Math.max(1, goal);
  if (ratio < 0.35) {
    return darkMode
      ? { bg: "#172554", text: "#BFDBFE" }
      : { bg: "#DBEAFE", text: "#1E40AF" };
  }
  if (ratio < 0.7) {
    return darkMode
      ? { bg: "#1E40AF", text: "#FFFFFF" }
      : { bg: "#93C5FD", text: "#172554" };
  }
  if (ratio < 1) {
    return { bg: "#3B82F6", text: "#FFFFFF" };
  }
  return { bg: "#2563EB", text: "#FFFFFF" };
}

export default function HabitsScreen({ token }: Props) {
  const { darkMode, colors } = useTheme();
  const todayStr = formatDate(new Date());
  const currentWeekDates = getCurrentWeekDates(todayStr);

  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const [habits, setHabits] = useState<HabitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [habitFrequency, setHabitFrequency] = useState<HabitFrequency>("daily");
  const [selectedOption, setSelectedOption] = useState<HabitOptionKey>("personalizado");
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [newHabitName, setNewHabitName] = useState("");
  const [newHabitUnit, setNewHabitUnit] = useState("");
  const [newHabitGoal, setNewHabitGoal] = useState("");

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();
  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const monthLabel = currentMonth.toLocaleDateString("es-ES", {
    month: "long",
    year: "numeric",
  });

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthDates = Array.from({ length: daysInMonth }, (_, i) =>
    formatDate(new Date(year, month, i + 1))
  );

  const monthChunks: { dateStr: string; dayNumber: number }[][] = [];
  for (let i = 0; i < monthDates.length; i += 7) {
    monthChunks.push(
      monthDates.slice(i, i + 7).map((dateStr, offset) => ({
        dateStr,
        dayNumber: i + offset + 1,
      }))
    );
  }

  const changeMonth = (delta: number) => {
    setCurrentMonth(new Date(year, month + delta, 1));
  };

  const loadHabits = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiRequest(
        `/habits/month?month=${encodeURIComponent(monthKey)}`,
        { method: "GET" },
        token
      );
      setHabits(Array.isArray(data) ? data : []);
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudieron cargar los hábitos.");
    } finally {
      setLoading(false);
    }
  }, [token, monthKey]);

  useEffect(() => {
    loadHabits();
  }, [loadHabits]);

  const applyHabitOption = (optionKey: HabitOptionKey) => {
    const opt = HABIT_OPTIONS.find((item) => item.key === optionKey);
    if (!opt) return;

    setSelectedOption(opt.key);
    setHabitFrequency(opt.frequency);
    setNewHabitName(opt.name);
    setNewHabitUnit(opt.unit);
    setNewHabitGoal(opt.goal);
    setPresetModalOpen(false);
  };

  const handleFrequencySwitch = (freq: HabitFrequency) => {
    setHabitFrequency(freq);
    setSelectedOption("personalizado");
    if (freq === "weekly") {
      setNewHabitUnit("");
      const num = Number(newHabitGoal);
      if (!num || num < 1 || num > 7) setNewHabitGoal("3");
    } else if (newHabitUnit === "") {
      setNewHabitGoal("");
    }
  };

  async function handleAddHabit() {
    const cleanName = newHabitName.trim();
    if (!cleanName || creating) {
      Alert.alert("Campo requerido", "Escribe un nombre para el hábito.");
      return;
    }

    const isWeekly = habitFrequency === "weekly";
    const parsedGoal = isWeekly
      ? Math.min(7, Math.max(1, Number(newHabitGoal) || 3))
      : Math.max(1, Number(newHabitGoal) || 1);

    setCreating(true);
    try {
      const created = await apiRequest(
        "/habits",
        {
          method: "POST",
          body: JSON.stringify({
            name: cleanName,
            unit: isWeekly ? WEEKLY_MARKER : newHabitUnit.trim(),
            goal: parsedGoal,
          }),
        },
        token
      );

      const newHabit: HabitItem = {
        id: created.id,
        name: created.name,
        unit: created.unit ?? (isWeekly ? WEEKLY_MARKER : newHabitUnit.trim()),
        goal: created.goal ?? parsedGoal,
        logs: {},
      };

      setHabits((prev) => [...prev, newHabit]);
      setNewHabitName("");
      setNewHabitUnit("");
      setNewHabitGoal(isWeekly ? "3" : "");
      setSelectedOption("personalizado");
    } catch (err: any) {
      Alert.alert("Error", err?.message || "No se pudo crear el hábito.");
    } finally {
      setCreating(false);
    }
  }

  async function updateHabitValue(habit: HabitItem, dateStr: string, delta: number) {
    const currentVal = habit.logs?.[dateStr] || 0;
    let nextVal: number;

    if (!isQuantifiableHabit(habit)) {
      nextVal = currentVal > 0 ? 0 : 1;
    } else {
      nextVal = Math.max(0, currentVal + delta);
    }

    setHabits((prev) =>
      prev.map((h) =>
        h.id === habit.id ? { ...h, logs: { ...(h.logs || {}), [dateStr]: nextVal } } : h
      )
    );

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
      Alert.alert("Error", err?.message || "No se pudo registrar el hábito.");
      loadHabits();
    }
  }

  async function handleDeleteHabit(id: number) {
    const prev = habits;
    setHabits((curr) => curr.filter((h) => h.id !== id));
    try {
      await apiRequest(`/habits/${id}`, { method: "DELETE" }, token);
    } catch (err: any) {
      setHabits(prev);
      Alert.alert("Error", err?.message || "No se pudo borrar el hábito.");
    }
  }

  const getWeeklyCount = (habit: HabitItem) =>
    currentWeekDates.reduce((acc, d) => acc + ((habit.logs?.[d] || 0) > 0 ? 1 : 0), 0);

  const habitsCompletedToday = habits.filter((h) => {
    if (isWeeklyHabit(h)) {
      return getWeeklyCount(h) >= Math.max(1, h.goal);
    }
    return (h.logs?.[todayStr] || 0) >= Math.max(1, h.goal);
  }).length;

  const totalHabitLogsMonth = habits.reduce(
    (sum, h) => sum + Object.values(h.logs || {}).filter((v) => v > 0).length,
    0
  );

  const bestStreak = habits.reduce(
    (max, h) => Math.max(max, getDailyStreak(h, todayStr)),
    0
  );

  const currentHabitOption =
    HABIT_OPTIONS.find((item) => item.key === selectedOption) || HABIT_OPTIONS[6];

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={styles.container}
    >
      {/* Cabecera + Selector de mes */}
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>
            CONSTANCIA Y RACHAS
          </Text>
          <Text style={[styles.heading, { color: colors.text }]}>Hábitos</Text>
          <Text style={[styles.helperSubtitle, { color: colors.textMuted }]}>
            Toca un día para sumar · Mantén pulsado para restar
          </Text>
        </View>

        <View
          style={[
            styles.monthSwitcher,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <TouchableOpacity
            onPress={() => changeMonth(-1)}
            style={styles.monthArrowBtn}
          >
            <Text style={[styles.monthArrowText, { color: colors.text }]}>←</Text>
          </TouchableOpacity>
          <Text style={[styles.monthText, { color: colors.text }]}>{monthLabel}</Text>
          <TouchableOpacity
            onPress={() => changeMonth(1)}
            style={styles.monthArrowBtn}
          >
            <Text style={[styles.monthArrowText, { color: colors.text }]}>→</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 3 Tarjetas de resumen */}
      <View style={styles.statsGrid}>
        <View
          style={[
            styles.statCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.statLabel, { color: colors.textMuted }]}>
            Metas cumplidas
          </Text>
          <View style={styles.statBottom}>
            <Text style={[styles.statValue, { color: colors.text }]}>
              {habitsCompletedToday}
              <Text style={[styles.statDenominator, { color: colors.textMuted }]}>
                /{habits.length}
              </Text>
            </Text>
            <View style={[styles.badgePill, { backgroundColor: colors.primarySoft }]}>
              <Text style={[styles.badgePillText, { color: colors.primaryText }]}>
                Hoy / Sem
              </Text>
            </View>
          </View>
        </View>

        <View
          style={[
            styles.statCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.statLabel, { color: colors.textMuted }]}>
            Mejor racha activa
          </Text>
          <View style={styles.statBottom}>
            <Text style={[styles.statValue, { color: colors.text }]}>
              {bestStreak}
              <Text style={[styles.statUnit, { color: colors.textMuted }]}>
                {" "}
                {bestStreak === 1 ? "día" : "días"}
              </Text>
            </Text>
            <View style={[styles.badgePill, { backgroundColor: colors.amberSoft }]}>
              <Text style={[styles.badgePillText, { color: colors.amber }]}>
                🔥 Constancia
              </Text>
            </View>
          </View>
        </View>

        <View
          style={[
            styles.statCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.statLabel, { color: colors.textMuted }]}>
            Registros este mes
          </Text>
          <View style={styles.statBottom}>
            <Text style={[styles.statValue, { color: colors.text }]}>
              {totalHabitLogsMonth}
            </Text>
            <View style={styles.legendRow}>
              <View style={[styles.legendDot, { backgroundColor: colors.pillBg }]} />
              <View style={[styles.legendDot, { backgroundColor: "#BFDBFE" }]} />
              <View style={[styles.legendDot, { backgroundColor: "#60A5FA" }]} />
              <View style={[styles.legendDot, { backgroundColor: "#2563EB" }]} />
            </View>
          </View>
        </View>
      </View>

      {/* Creador de hábitos */}
      <View
        style={[
          styles.creatorCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View style={styles.creatorTopRow}>
          <TouchableOpacity
            onPress={() => setPresetModalOpen(true)}
            style={[styles.presetTriggerBtn, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.presetTriggerIcon}>{currentHabitOption.icon}</Text>
            <Text style={styles.presetTriggerText} numberOfLines={1}>
              {selectedOption === "personalizado"
                ? "Nuevo hábito: Elegir tipo"
                : currentHabitOption.label}
            </Text>
            <AppIcon color="#FFFFFF" name="chevron-down" size={14} />
          </TouchableOpacity>

          <View style={[styles.freqSwitch, { backgroundColor: colors.pillBg }]}>
            <TouchableOpacity
              onPress={() => handleFrequencySwitch("daily")}
              style={[
                styles.freqBtn,
                habitFrequency === "daily" && { backgroundColor: colors.card },
              ]}
            >
              <Text
                style={[
                  styles.freqText,
                  {
                    color:
                      habitFrequency === "daily" ? colors.text : colors.textMuted,
                  },
                ]}
              >
                Diario
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => handleFrequencySwitch("weekly")}
              style={[
                styles.freqBtn,
                habitFrequency === "weekly" && { backgroundColor: colors.card },
              ]}
            >
              <Text
                style={[
                  styles.freqText,
                  {
                    color:
                      habitFrequency === "weekly" ? colors.text : colors.textMuted,
                  },
                ]}
              >
                X / semana
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          placeholder={
            habitFrequency === "daily"
              ? "Nombre del hábito (ej. Serie, Leer, Agua...)"
              : "Nombre del hábito (ej. Gimnasio, Correr...)"
          }
          placeholderTextColor={colors.textMuted}
          value={newHabitName}
          onChangeText={(val) => {
            setNewHabitName(val);
            setSelectedOption("personalizado");
          }}
        />

        {habitFrequency === "daily" ? (
          <View style={styles.formRow}>
            <TextInput
              style={[
                styles.input,
                styles.flexInput,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              placeholder="Meta (ej. 2)"
              placeholderTextColor={colors.textMuted}
              keyboardType="numeric"
              value={newHabitGoal}
              onChangeText={setNewHabitGoal}
            />
            <TextInput
              style={[
                styles.input,
                styles.flexInput,
                {
                  backgroundColor: colors.inputBg,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              placeholder="Unidad (ep, min, L)"
              placeholderTextColor={colors.textMuted}
              value={newHabitUnit}
              onChangeText={(val) => {
                setNewHabitUnit(val);
                setSelectedOption("personalizado");
              }}
            />
            <TouchableOpacity
              style={[
                styles.createBtn,
                { backgroundColor: colors.primary },
                creating && styles.disabled,
              ]}
              onPress={handleAddHabit}
              disabled={creating}
            >
              <Text style={styles.createBtnText}>
                {creating ? "..." : "Crear"}
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.formRow}>
            <View
              style={[
                styles.weeklyGoalBox,
                { backgroundColor: colors.inputBg, borderColor: colors.border },
              ]}
            >
              <TextInput
                style={[styles.weeklyNumberInput, { color: colors.text }]}
                keyboardType="numeric"
                maxLength={1}
                value={newHabitGoal}
                onChangeText={(val) => {
                  setNewHabitGoal(val);
                  setSelectedOption("personalizado");
                }}
              />
              <Text style={[styles.weeklySuffix, { color: colors.textMuted }]}>
                veces / semana
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.createBtn,
                { backgroundColor: colors.primary },
                creating && styles.disabled,
              ]}
              onPress={handleAddHabit}
              disabled={creating}
            >
              <Text style={styles.createBtnText}>
                {creating ? "..." : "Crear"}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </View>

      {/* Lista de hábitos */}
      {loading ? (
        <ActivityIndicator
          size="large"
          color={colors.primary}
          style={{ marginTop: 32 }}
        />
      ) : habits.length === 0 ? (
        <View
          style={[
            styles.emptyCard,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.emptyTitle, { color: colors.textSecondary }]}>
            Aún no tienes hábitos creados
          </Text>
          <Text style={[styles.emptyDesc, { color: colors.textMuted }]}>
            Pulsa en "Nuevo hábito: Elegir tipo" para escoger Serie, Leer, Agua o crear el tuyo.
          </Text>
        </View>
      ) : (
        habits.map((habit) => {
          const weekly = isWeeklyHabit(habit);
          const quantifiable = isQuantifiableHabit(habit);
          const totalMonth = Object.values(habit.logs || {}).reduce(
            (acc, v) => acc + v,
            0
          );
          const activeDays = Object.values(habit.logs || {}).filter(
            (v) => v > 0
          ).length;
          const todayVal = habit.logs?.[todayStr] || 0;
          const weeklyCount = weekly ? getWeeklyCount(habit) : 0;
          const streak = getDailyStreak(habit, todayStr);

          const progressPct = weekly
            ? Math.min(100, Math.round((weeklyCount / Math.max(1, habit.goal)) * 100))
            : Math.min(100, Math.round((todayVal / Math.max(1, habit.goal)) * 100));

          return (
            <View
              key={habit.id}
              style={[
                styles.habitCard,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              {/* Cabecera de la tarjeta */}
              <View style={styles.habitTop}>
                <View style={{ flex: 1, marginRight: 8 }}>
                  <View style={styles.habitTitleRow}>
                    <Text style={[styles.habitName, { color: colors.text }]}>
                      {habit.name}
                    </Text>

                    {weekly ? (
                      <View
                        style={[
                          styles.badgePill,
                          { backgroundColor: colors.primarySoft },
                        ]}
                      >
                        <Text
                          style={[
                            styles.badgePillText,
                            { color: colors.primaryText },
                          ]}
                        >
                          {weeklyCount} / {habit.goal} esta sem
                        </Text>
                      </View>
                    ) : quantifiable ? (
                      <View
                        style={[
                          styles.badgePill,
                          { backgroundColor: colors.primarySoft },
                        ]}
                      >
                        <Text
                          style={[
                            styles.badgePillText,
                            { color: colors.primaryText },
                          ]}
                        >
                          Meta: {habit.goal}
                          {habit.unit ? ` ${habit.unit}` : ""}/día
                        </Text>
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.badgePill,
                          { backgroundColor: colors.pillBg },
                        ]}
                      >
                        <Text
                          style={[
                            styles.badgePillText,
                            { color: colors.textMuted },
                          ]}
                        >
                          Diario
                        </Text>
                      </View>
                    )}

                    {streak > 0 && (
                      <View
                        style={[
                          styles.badgePill,
                          { backgroundColor: colors.amberSoft },
                        ]}
                      >
                        <Text
                          style={[styles.badgePillText, { color: colors.amber }]}
                        >
                          🔥 {streak} {streak === 1 ? "día" : "días"}
                        </Text>
                      </View>
                    )}
                  </View>

                  <Text style={[styles.habitSubMeta, { color: colors.textMuted }]}>
                    {weekly
                      ? `Objetivo semanal: ${habit.goal} ${
                          habit.goal === 1 ? "día" : "días"
                        } · ${activeDays} este mes`
                      : `Acumulado mes: ${totalMonth} ${
                          habit.unit || "días"
                        } · ${activeDays} activos`}
                  </Text>
                </View>

                <TouchableOpacity
                  onPress={() => handleDeleteHabit(habit.id)}
                  style={[styles.deleteIconBtn, { backgroundColor: colors.dangerSoft }]}
                >
                  <AppIcon color={colors.danger} name="x" size={14} />
                </TouchableOpacity>
              </View>

              {/* Controles rápidos de hoy */}
              <View style={styles.todayControlRow}>
                {quantifiable ? (
                  <View
                    style={[
                      styles.stepperBox,
                      { backgroundColor: colors.pillBg },
                    ]}
                  >
                    <TouchableOpacity
                      onPress={() => updateHabitValue(habit, todayStr, -1)}
                      style={[styles.stepBtn, { backgroundColor: colors.card }]}
                    >
                      <Text style={[styles.stepBtnText, { color: colors.text }]}>
                        −
                      </Text>
                    </TouchableOpacity>
                    <Text style={[styles.stepValText, { color: colors.text }]}>
                      {todayVal}
                      {habit.unit ? ` ${habit.unit}` : ""} hoy
                    </Text>
                    <TouchableOpacity
                      onPress={() => updateHabitValue(habit, todayStr, 1)}
                      style={[
                        styles.stepBtn,
                        { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text style={[styles.stepBtnText, { color: "#FFFFFF" }]}>
                        +
                      </Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    onPress={() => updateHabitValue(habit, todayStr, 1)}
                    style={[
                      styles.checkTodayBtn,
                      {
                        backgroundColor:
                          todayVal > 0 ? colors.emerald : colors.primary,
                      },
                    ]}
                  >
                    <Text style={styles.checkTodayText}>
                      {todayVal > 0 ? "Completado hoy ✓" : "Marcar hoy"}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {/* Barra de progreso */}
              <View
                style={[styles.progressTrack, { backgroundColor: colors.pillBg }]}
              >
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${progressPct}%`,
                      backgroundColor:
                        progressPct >= 100 ? colors.emerald : colors.primary,
                    },
                  ]}
                />
              </View>

              {/* Cuadrícula mensual en bloques semanales */}
              <View style={styles.chunksContainer}>
                {monthChunks.map((chunk, chunkIdx) => {
                  const firstDay = chunk[0]?.dayNumber;
                  const lastDay = chunk[chunk.length - 1]?.dayNumber;
                  return (
                    <View
                      key={chunkIdx}
                      style={[
                        styles.weekBlock,
                        {
                          backgroundColor: colors.cardSubtle,
                          borderColor: colors.borderSubtle,
                        },
                      ]}
                    >
                      <View style={styles.weekHeader}>
                        <Text
                          style={[styles.weekLabel, { color: colors.textMuted }]}
                        >
                          Sem {chunkIdx + 1}
                        </Text>
                        <Text
                          style={[styles.weekLabel, { color: colors.textMuted }]}
                        >
                          {firstDay}–{lastDay}
                        </Text>
                      </View>

                      <View style={styles.weekGrid}>
                        {chunk.map(({ dateStr, dayNumber }) => {
                          const val = habit.logs?.[dateStr] || 0;
                          const isToday = dateStr === todayStr;
                          const cellColors = getCellColors(
                            val,
                            habit.goal,
                            weekly,
                            darkMode
                          );

                          return (
                            <Pressable
                              key={dateStr}
                              onPress={() => updateHabitValue(habit, dateStr, 1)}
                              onLongPress={() =>
                                updateHabitValue(habit, dateStr, -1)
                              }
                              style={[
                                styles.dayCell,
                                { backgroundColor: cellColors.bg },
                                isToday && {
                                  borderWidth: 2,
                                  borderColor: colors.primary,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.dayNumText,
                                  { color: cellColors.text },
                                ]}
                              >
                                {dayNumber}
                              </Text>
                              {val > 0 && quantifiable && (
                                <Text
                                  style={[
                                    styles.dayValText,
                                    { color: cellColors.text },
                                  ]}
                                  numberOfLines={1}
                                >
                                  {val}
                                  {habit.unit}
                                </Text>
                              )}
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          );
        })
      )}

      {/* Modal selector de plantillas de hábito */}
      <Modal
        visible={presetModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setPresetModalOpen(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setPresetModalOpen(false)}
        >
          <Pressable
            style={[
              styles.modalSheet,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
            onPress={() => {}}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text }]}>
                Elige hábito y cómo medirlo
              </Text>
              <TouchableOpacity onPress={() => setPresetModalOpen(false)}>
                <AppIcon color={colors.textMuted} name="x" size={18}/>
              </TouchableOpacity>
            </View>

            {HABIT_OPTIONS.map((opt) => {
              const active = selectedOption === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  onPress={() => applyHabitOption(opt.key)}
                  style={[
                    styles.presetRow,
                    {
                      backgroundColor: active
                        ? colors.primarySoft
                        : colors.cardSubtle,
                    },
                  ]}
                >
                  <Text style={styles.presetRowIcon}>{opt.icon}</Text>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.presetRowLabel,
                        { color: active ? colors.primaryText : colors.text },
                      ]}
                    >
                      {opt.label}
                    </Text>
                    <Text
                      style={[
                        styles.presetRowDesc,
                        { color: colors.textMuted },
                      ]}
                    >
                      {opt.description}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.presetBadge,
                      { backgroundColor: colors.pillBg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.presetBadgeText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {opt.badge}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </Pressable>
        </Pressable>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 16,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },
  heading: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.5,
    marginTop: 2,
  },
  helperSubtitle: {
    fontSize: 12,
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
    marginBottom: 16,
  },
  statCard: {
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
    marginTop: 6,
  },
  statValue: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  statDenominator: {
    fontSize: 15,
    fontWeight: "500",
  },
  statUnit: {
    fontSize: 13,
    fontWeight: "500",
  },
  badgePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  badgePillText: {
    fontSize: 11,
    fontWeight: "600",
  },
  legendRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  legendDot: {
    width: 10,
    height: 10,
    borderRadius: 3,
  },
  creatorCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 16,
    marginBottom: 16,
    gap: 10,
  },
  creatorTopRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  presetTriggerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    maxWidth: "60%",
  },
  presetTriggerIcon: {
    fontSize: 14,
  },
  presetTriggerText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 1,
  },
  freqSwitch: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 14,
  },
  freqBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 11,
  },
  freqText: {
    fontSize: 11,
    fontWeight: "600",
  },
  input: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  formRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  flexInput: {
    flex: 1,
  },
  weeklyGoalBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
  },
  weeklyNumberInput: {
    fontSize: 15,
    fontWeight: "700",
    paddingVertical: 11,
    minWidth: 32,
  },
  weeklySuffix: {
    fontSize: 12,
    fontWeight: "500",
  },
  createBtn: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 16,
  },
  createBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  disabled: {
    opacity: 0.6,
  },
  emptyCard: {
    borderRadius: 26,
    borderWidth: 1,
    borderStyle: "dashed",
    padding: 28,
    alignItems: "center",
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  emptyDesc: {
    fontSize: 12,
    textAlign: "center",
    marginTop: 4,
  },
  habitCard: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  habitTop: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  habitTitleRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  habitName: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  habitSubMeta: {
    fontSize: 12,
    marginTop: 4,
  },
  deleteIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  todayControlRow: {
    marginTop: 12,
    marginBottom: 12,
    flexDirection: "row",
  },
  stepperBox: {
    flexDirection: "row",
    alignItems: "center",
    padding: 4,
    borderRadius: 14,
    gap: 10,
  },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  stepBtnText: {
    fontSize: 16,
    fontWeight: "700",
  },
  stepValText: {
    fontSize: 13,
    fontWeight: "600",
  },
  checkTodayBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 14,
  },
  checkTodayText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  progressTrack: {
    height: 8,
    borderRadius: 999,
    overflow: "hidden",
    marginBottom: 14,
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
  },
  chunksContainer: {
    gap: 10,
  },
  weekBlock: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 10,
  },
  weekHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  weekLabel: {
    fontSize: 10,
    fontWeight: "600",
  },
  weekGrid: {
    flexDirection: "row",
    gap: 6,
  },
  dayCell: {
    flex: 1,
    height: 40,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 2,
  },
  dayNumText: {
    fontSize: 11,
    fontWeight: "700",
  },
  dayValText: {
    fontSize: 9,
    fontWeight: "700",
    marginTop: 1,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  modalSheet: {
    borderRadius: 26,
    borderWidth: 1,
    padding: 18,
    gap: 8,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  modalTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  presetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 11,
    borderRadius: 16,
  },
  presetRowIcon: {
    fontSize: 18,
  },
  presetRowLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  presetRowDesc: {
    fontSize: 11,
    marginTop: 1,
  },
  presetBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  presetBadgeText: {
    fontSize: 10,
    fontWeight: "700",
  },
});
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Login from './Login';

const API_URL = 'http://localhost:3001';
const WEEKLY_MARKER = '__weekly__';

type Tab = 'inicio' | 'tareas' | 'habitos' | 'notas';
type TaskFilter = 'todas' | 'hoy' | 'pendientes' | 'completadas';
type HabitFrequency = 'daily' | 'weekly';
type HabitOptionKey =
  | 'serie'
  | 'leer_hojas'
  | 'leer_min'
  | 'agua'
  | 'gimnasio'
  | 'diario'
  | 'personalizado';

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
    key: 'serie',
    label: 'Serie (Episodios)',
    description: 'Mide cuántos episodios ves',
    badge: 'ep',
    icon: '📺',
    frequency: 'daily',
    name: 'Serie',
    unit: 'ep',
    goal: '2',
  },
  {
    key: 'leer_hojas',
    label: 'Leer (Hojas)',
    description: 'Mide tu lectura por páginas/hojas',
    badge: 'hojas',
    icon: '📖',
    frequency: 'daily',
    name: 'Leer',
    unit: 'hojas',
    goal: '20',
  },
  {
    key: 'leer_min',
    label: 'Leer (Tiempo / min)',
    description: 'Mide tu lectura por minutos',
    badge: 'min',
    icon: '⏱️',
    frequency: 'daily',
    name: 'Leer',
    unit: 'min',
    goal: '30',
  },
  {
    key: 'agua',
    label: 'Beber agua (Litros)',
    description: 'Meta diaria de hidratación',
    badge: 'L',
    icon: '💧',
    frequency: 'daily',
    name: 'Beber agua',
    unit: 'L',
    goal: '3',
  },
  {
    key: 'gimnasio',
    label: 'Gimnasio (Por semana)',
    description: 'Entrenamientos semanales',
    badge: 'sem',
    icon: '🏋️',
    frequency: 'weekly',
    name: 'Gimnasio',
    unit: '',
    goal: '3',
  },
  {
    key: 'diario',
    label: 'Hábito diario (Sí / No)',
    description: 'Marca un check cada día',
    badge: 'diario',
    icon: '✓',
    frequency: 'daily',
    name: 'Caminar',
    unit: '',
    goal: '',
  },
  {
    key: 'personalizado',
    label: 'Personalizado',
    description: 'Elige diario o semanal, unidad y meta',
    badge: 'libre',
    icon: '✨',
    frequency: 'daily',
    name: '',
    unit: '',
    goal: '',
  },
];

interface Task {
  id: number;
  title: string;
  due_date: string;
  completed: boolean;
}

interface Habit {
  id: number;
  name: string;
  unit: string;
  goal: number;
  logs: Record<string, number>;
}

interface Note {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
  pinned?: boolean;
}

interface Toast {
  id: number;
  message: string;
  tone: 'success' | 'info' | 'danger';
}

function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeDateStr(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : fallback;
}

function normalizeTask(raw: Record<string, unknown>, fallbackDate: string): Task {
  return {
    id: Number(raw.id ?? Date.now()),
    title: String(raw.title ?? '').trim(),
    due_date: normalizeDateStr(raw.due_date ?? raw.dueDate, fallbackDate),
    completed: Boolean(raw.completed),
  };
}

function formatNoteDate(rawDate?: unknown): string {
  const parsed = rawDate ? new Date(String(rawDate)) : new Date();
  const valid = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  return valid.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function normalizeNote(raw: Record<string, unknown>): Note {
  return {
    id: String(raw.id ?? Date.now()),
    title: String(raw.title ?? ''),
    content: String(raw.content ?? ''),
    updatedAt: formatNoteDate(raw.updated_at ?? raw.updatedAt),
    pinned: Boolean(raw.pinned),
  };
}

function formatReadableDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function getCurrentWeekDates(referenceDateStr: string): string[] {
  const [y, m, d] = referenceDateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const dayOfWeek = (date.getDay() + 6) % 7;
  const monday = new Date(y, m - 1, d - dayOfWeek);
  return Array.from({ length: 7 }, (_, i) => {
    const curr = new Date(monday);
    curr.setDate(monday.getDate() + i);
    return formatDate(curr);
  });
}

function isWeeklyHabit(habit: Habit): boolean {
  return habit.unit === WEEKLY_MARKER;
}

function isQuantifiableHabit(habit: Habit): boolean {
  if (isWeeklyHabit(habit)) return false;
  return habit.goal > 1 || Boolean(habit.unit);
}

function getDailyStreak(habit: Habit, todayStr: string): number {
  if (isWeeklyHabit(habit)) return 0;
  const target = Math.max(1, habit.goal);
  const [y, m, d] = todayStr.split('-').map(Number);
  const cursor = new Date(y, m - 1, d);

  const todayDone = (habit.logs[todayStr] || 0) >= target;
  if (!todayDone) {
    cursor.setDate(cursor.getDate() - 1);
  }

  let streak = 0;
  for (let i = 0; i < 31; i++) {
    const key = formatDate(cursor);
    if ((habit.logs[key] || 0) >= target) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

function getBlueIntensity(value: number, goal: number, weekly = false): string {
  if (!value || value <= 0) {
    return 'bg-zinc-100/90 dark:bg-zinc-800/70 text-zinc-400 dark:text-zinc-500 hover:bg-zinc-200/90 dark:hover:bg-zinc-700/80';
  }
  if (weekly) {
    return 'bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm shadow-blue-600/30';
  }
  const ratio = value / Math.max(1, goal);
  if (ratio < 0.35) {
    return 'bg-blue-100 dark:bg-blue-950/90 text-blue-800 dark:text-blue-200 ring-1 ring-inset ring-blue-300/60 dark:ring-blue-800';
  }
  if (ratio < 0.7) {
    return 'bg-blue-300 dark:bg-blue-800 text-blue-950 dark:text-white';
  }
  if (ratio < 1) {
    return 'bg-blue-500 dark:bg-blue-600 text-white shadow-sm shadow-blue-500/20';
  }
  return 'bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-md shadow-blue-600/30';
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('token'));
  const [username, setUsername] = useState<string | null>(() => localStorage.getItem('username'));
  const [activeTab, setActiveTab] = useState<Tab>('inicio');
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem('theme') === 'dark');

  const todayStr = formatDate(new Date());
  const currentWeekDates = getCurrentWeekDates(todayStr);

  const [currentMonth, setCurrentMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);

  // --- Toasts ---
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (message: string, tone: Toast['tone'] = 'success') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), message, tone });
    toastTimerRef.current = setTimeout(() => setToast(null), 2600);
  };

  // --- Tareas ---
  const [tasks, setTasks] = useState<Task[]>([]);
  const [newTask, setNewTask] = useState('');
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('todas');
  const [taskSearch, setTaskSearch] = useState('');
  const [addingTask, setAddingTask] = useState(false);
  const [showQuickAdd, setShowQuickAdd] = useState(false);

  // --- Hábitos ---
  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitFrequency, setHabitFrequency] = useState<HabitFrequency>('daily');
  const [selectedOption, setSelectedOption] = useState<HabitOptionKey>('personalizado');
  const [habitDropdownOpen, setHabitDropdownOpen] = useState(false);
  const [newHabitName, setNewHabitName] = useState('');
  const [newHabitUnit, setNewHabitUnit] = useState('');
  const [newHabitGoal, setNewHabitGoal] = useState('');
  const habitDropdownRef = useRef<HTMLDivElement | null>(null);

  // --- Notas rápidas (Inicio) + Notas completas (Pestaña Notas en Neon) ---
  const [quickNote, setQuickNote] = useState('');
  const [notes, setNotes] = useState<Note[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [noteSearch, setNoteSearch] = useState('');
  const [mobileEditingNote, setMobileEditingNote] = useState(false);

  const quickNoteSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notePatchTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        habitDropdownRef.current &&
        !habitDropdownRef.current.contains(e.target as Node)
      ) {
        setHabitDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    return () => {
      if (quickNoteSaveTimer.current) clearTimeout(quickNoteSaveTimer.current);
      Object.values(notePatchTimers.current).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const authHeaders = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };

  const handleLogout = () => {
    if (quickNoteSaveTimer.current) clearTimeout(quickNoteSaveTimer.current);
    Object.values(notePatchTimers.current).forEach((timer) => clearTimeout(timer));
    notePatchTimers.current = {};

    localStorage.removeItem('token');
    localStorage.removeItem('username');
    setToken(null);
    setUsername(null);
    setTasks([]);
    setHabits([]);
    setNotes([]);
    setQuickNote('');
    setSelectedNoteId(null);
  };

  const fetchNotes = async () => {
    if (!token) return;
    try {
      const res = await fetch(`${API_URL}/notes`, { headers: authHeaders });
      if (res.status === 401) return handleLogout();
      if (!res.ok) return;

      const data = await res.json();
      const loadedQuick = typeof data?.quickNote === 'string' ? data.quickNote : '';
      const rawNotes = Array.isArray(data?.notes) ? data.notes : [];
      const normalized = rawNotes.map((item: Record<string, unknown>) => normalizeNote(item));

      setQuickNote(loadedQuick);
      setNotes(normalized);
      setSelectedNoteId((prev) =>
        prev && normalized.some((n: Note) => n.id === prev) ? prev : normalized[0]?.id ?? null
      );
    } catch {
      showToast('No se pudieron cargar las notas desde Neon', 'danger');
    }
  };

  const saveQuickNoteToServer = async (content: string) => {
    if (!token) return;
    try {
      const res = await fetch(`${API_URL}/notes/quick`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ content }),
      });
      if (res.status === 401) handleLogout();
    } catch {
      // Reintentará en el próximo cambio si hay error temporal de red
    }
  };

  const handleQuickNoteChange = (value: string) => {
    setQuickNote(value);
    if (quickNoteSaveTimer.current) clearTimeout(quickNoteSaveTimer.current);
    quickNoteSaveTimer.current = setTimeout(() => {
      saveQuickNoteToServer(value);
    }, 450);
  };

  const handleCreateNote = async () => {
    if (!token) return;
    try {
      const res = await fetch(`${API_URL}/notes`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ title: '', content: '', pinned: false }),
      });
      if (res.status === 401) return handleLogout();
      if (!res.ok) {
        showToast('Error al crear la nota', 'danger');
        return;
      }

      const createdRaw = await res.json();
      const created = normalizeNote(createdRaw as Record<string, unknown>);
      setNotes((prev) => [created, ...prev]);
      setSelectedNoteId(created.id);
      setMobileEditingNote(true);
      showToast('Nueva nota creada', 'info');
    } catch {
      showToast('Error de red al crear la nota', 'danger');
    }
  };

  const patchNoteOnServer = async (
    id: string,
    payload: { title?: string; content?: string; pinned?: boolean }
  ) => {
    if (!token) return;
    try {
      const res = await fetch(`${API_URL}/notes/${id}`, {
        method: 'PATCH',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        handleLogout();
        return;
      }
      if (res.ok) {
        const updatedRaw = await res.json();
        const updated = normalizeNote(updatedRaw as Record<string, unknown>);
        setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, updatedAt: updated.updatedAt } : n)));
      }
    } catch {
      // Silencioso en auto-guardado; el estado local ya refleja lo escrito
    }
  };

  const handleUpdateNote = (id: string, patch: Partial<Note>) => {
    const nowLabel = formatNoteDate(new Date());
    setNotes((prev) =>
      prev.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: nowLabel } : n))
    );

    const serverPatch: { title?: string; content?: string; pinned?: boolean } = {};
    if (patch.title !== undefined) serverPatch.title = patch.title;
    if (patch.content !== undefined) serverPatch.content = patch.content;
    if (patch.pinned !== undefined) serverPatch.pinned = patch.pinned;

    if (Object.keys(serverPatch).length === 0) return;

    // Si se fija/desfija, enviamos de inmediato; si se escribe texto, esperamos 450 ms
    if (patch.pinned !== undefined && patch.title === undefined && patch.content === undefined) {
      patchNoteOnServer(id, serverPatch);
      return;
    }

    if (notePatchTimers.current[id]) {
      clearTimeout(notePatchTimers.current[id]);
    }
    notePatchTimers.current[id] = setTimeout(() => {
      patchNoteOnServer(id, serverPatch);
    }, 450);
  };

  const handleDeleteNote = async (id: string) => {
    if (!token) return;
    if (notePatchTimers.current[id]) {
      clearTimeout(notePatchTimers.current[id]);
      delete notePatchTimers.current[id];
    }

    const prevNotes = notes;
    const remaining = notes.filter((n) => n.id !== id);
    setNotes(remaining);
    if (selectedNoteId === id) {
      setSelectedNoteId(remaining[0]?.id ?? null);
      setMobileEditingNote(false);
    }

    try {
      const res = await fetch(`${API_URL}/notes/${id}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (res.status === 401) return handleLogout();
      if (!res.ok) {
        setNotes(prevNotes);
        showToast('No se pudo eliminar la nota', 'danger');
        return;
      }
      showToast('Nota eliminada', 'danger');
    } catch {
      setNotes(prevNotes);
      showToast('Error de red al eliminar la nota', 'danger');
    }
  };

  const year = currentMonth.getFullYear();
  const month = currentMonth.getMonth();
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const monthDates = Array.from({ length: daysInMonth }, (_, i) =>
    formatDate(new Date(year, month, i + 1))
  );

  // Agrupamos los días del mes en bloques de 7 para mostrar en 4 columnas (1..7, 8..14, 15..21, 22..28, resto)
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
    const next = new Date(year, month + delta, 1);
    setCurrentMonth(next);
    const nextMonthKey = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    if (nextMonthKey === todayStr.slice(0, 7)) {
      setSelectedDate(todayStr);
    } else {
      setSelectedDate(`${nextMonthKey}-01`);
    }
  };

  const fetchTasks = async () => {
    try {
      const res = await fetch(`${API_URL}/tasks?month=${monthKey}`, { headers: authHeaders });
      if (res.status === 401) return handleLogout();
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data) ? data : Array.isArray(data?.tasks) ? data.tasks : [];
      setTasks(list.map((item: Record<string, unknown>) => normalizeTask(item, selectedDate)));
    } catch {
      showToast('No se pudo conectar con el servidor de tareas', 'danger');
    }
  };

  const fetchHabits = async () => {
    try {
      const res = await fetch(`${API_URL}/habits/month?month=${monthKey}`, { headers: authHeaders });
      if (res.status === 401) return handleLogout();
      if (!res.ok) return;
      const data = await res.json();
      setHabits(Array.isArray(data) ? data : []);
    } catch {
      // Silencioso si el backend no está levantado aún
    }
  };

  useEffect(() => {
    if (token) {
      fetchTasks();
      fetchHabits();
    }
  }, [monthKey, token]);

  useEffect(() => {
    if (token) {
      fetchNotes();
    }
  }, [token]);

  // --- Acciones Tareas ---
  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTask.trim();
    if (!title || addingTask) return;

    const dueDate = normalizeDateStr(selectedDate, todayStr);
    setAddingTask(true);

    try {
      const res = await fetch(`${API_URL}/tasks`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ title, due_date: dueDate }),
      });

      if (res.status === 401) {
        handleLogout();
        return;
      }

      let createdTask: Task = {
        id: Date.now(),
        title,
        due_date: dueDate,
        completed: false,
      };

      if (res.ok) {
        try {
          const body = await res.json();
          const rawTask = body?.task && typeof body.task === 'object' ? body.task : body;
          if (rawTask && typeof rawTask === 'object') {
            createdTask = normalizeTask(rawTask as Record<string, unknown>, dueDate);
          }
        } catch {
          // Si responde sin cuerpo JSON
        }
      } else {
        showToast('Error al guardar en el servidor, revisa la API', 'danger');
        return;
      }

      setNewTask('');
      setShowQuickAdd(false);

      const dueMonthKey = dueDate.slice(0, 7);
      if (dueMonthKey !== monthKey) {
        const [dy, dm] = dueDate.split('-').map(Number);
        setCurrentMonth(new Date(dy, dm - 1, 1));
      }

      setTasks((prev) => {
        const exists = prev.some((t) => t.id === createdTask.id);
        return exists ? prev : [...prev, createdTask];
      });

      await fetchTasks();
      showToast('Tarea añadida');
    } catch {
      showToast('Error de red al añadir la tarea', 'danger');
    } finally {
      setAddingTask(false);
    }
  };

  const handleToggleTask = async (id: number) => {
    const target = tasks.find((t) => t.id === id);
    if (!target) return;

    const nextCompleted = !target.completed;
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, completed: nextCompleted } : t)));

    try {
      const res = await fetch(`${API_URL}/tasks/${id}/toggle`, {
        method: 'PATCH',
        headers: authHeaders,
      });
      if (res.ok) {
        await fetchTasks();
        if (nextCompleted) {
          showToast('¡Tarea completada!');
        }
      }
    } catch {
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, completed: target.completed } : t)));
    }
  };

  const handleDeleteTask = async (id: number) => {
    const prevTasks = tasks;
    setTasks((prev) => prev.filter((t) => t.id !== id));

    try {
      const res = await fetch(`${API_URL}/tasks/${id}`, {
        method: 'DELETE',
        headers: authHeaders,
      });
      if (res.ok) {
        await fetchTasks();
        showToast('Tarea eliminada', 'danger');
      } else {
        setTasks(prevTasks);
      }
    } catch {
      setTasks(prevTasks);
    }
  };

  // --- Acciones Hábitos ---
  const applyHabitOption = (optionKey: HabitOptionKey) => {
    const opt = HABIT_OPTIONS.find((item) => item.key === optionKey);
    if (!opt) return;

    setSelectedOption(opt.key);
    setHabitFrequency(opt.frequency);
    setNewHabitName(opt.name);
    setNewHabitUnit(opt.unit);
    setNewHabitGoal(opt.goal);
    setHabitDropdownOpen(false);
  };

  const handleFrequencySwitch = (freq: HabitFrequency) => {
    setHabitFrequency(freq);
    setSelectedOption('personalizado');
    if (freq === 'weekly') {
      setNewHabitUnit('');
      const num = Number(newHabitGoal);
      if (!num || num < 1 || num > 7) setNewHabitGoal('3');
    } else if (newHabitUnit === '') {
      setNewHabitGoal('');
    }
  };

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHabitName.trim()) return;

    const isWeekly = habitFrequency === 'weekly';
    const parsedGoal = isWeekly
      ? Math.min(7, Math.max(1, Number(newHabitGoal) || 3))
      : Math.max(1, Number(newHabitGoal) || 1);

    await fetch(`${API_URL}/habits`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: newHabitName.trim(),
        unit: isWeekly ? WEEKLY_MARKER : newHabitUnit.trim(),
        goal: parsedGoal,
      }),
    });

    const createdName = newHabitName.trim();
    setNewHabitName('');
    setNewHabitUnit('');
    setNewHabitGoal(isWeekly ? '3' : '');
    setSelectedOption('personalizado');
    setHabitDropdownOpen(false);
    fetchHabits();
    showToast(`Hábito "${createdName}" creado`);
  };

  const updateHabitValue = async (habit: Habit, dateStr: string, delta: number) => {
    const currentVal = habit.logs[dateStr] || 0;
    let nextVal: number;

    if (!isQuantifiableHabit(habit)) {
      nextVal = currentVal > 0 ? 0 : 1;
    } else {
      nextVal = Math.max(0, currentVal + delta);
    }

    setHabits((prev) =>
      prev.map((h) =>
        h.id === habit.id ? { ...h, logs: { ...h.logs, [dateStr]: nextVal } } : h
      )
    );

    await fetch(`${API_URL}/habits/${habit.id}/log`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ date: dateStr, value: nextVal }),
    });
  };

  const handleDeleteHabit = async (id: number) => {
    await fetch(`${API_URL}/habits/${id}`, { method: 'DELETE', headers: authHeaders });
    fetchHabits();
    showToast('Hábito eliminado', 'danger');
  };

  if (!token) {
    return (
      <Login
        onLogin={(t, u) => {
          setToken(t);
          setUsername(u);
        }}
      />
    );
  }

  // --- Cálculos derivados ---
  const startOffset = (new Date(year, month, 1).getDay() + 6) % 7;
  const calendarCells: (string | null)[] = [...Array(startOffset).fill(null), ...monthDates];
  const selectedDayTasks = tasks.filter((t) => t.due_date === selectedDate);
  const completedDayTasks = selectedDayTasks.filter((t) => t.completed).length;
  const progressPercent =
    selectedDayTasks.length > 0
      ? Math.round((completedDayTasks / selectedDayTasks.length) * 100)
      : 0;

  const ringRadius = 60;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (progressPercent / 100) * ringCircumference;

  const monthLabel = currentMonth.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  const pendingTasksCount = tasks.filter((t) => !t.completed).length;
  const completedMonthTasks = tasks.filter((t) => t.completed).length;
  const monthTaskPercent =
    tasks.length > 0 ? Math.round((completedMonthTasks / tasks.length) * 100) : 0;

  const filteredTasks = tasks
    .filter((t) => {
      if (taskFilter === 'hoy') return t.due_date === todayStr;
      if (taskFilter === 'pendientes') return !t.completed;
      if (taskFilter === 'completadas') return t.completed;
      return true;
    })
    .filter((t) => t.title.toLowerCase().includes(taskSearch.trim().toLowerCase()))
    .sort((a, b) => Number(a.completed) - Number(b.completed) || a.due_date.localeCompare(b.due_date));

  const getWeeklyCount = (habit: Habit) =>
    currentWeekDates.reduce((acc, d) => acc + ((habit.logs[d] || 0) > 0 ? 1 : 0), 0);

  const habitsCompletedToday = habits.filter((h) => {
    if (isWeeklyHabit(h)) {
      return getWeeklyCount(h) >= Math.max(1, h.goal);
    }
    return (h.logs[todayStr] || 0) >= Math.max(1, h.goal);
  }).length;

  const totalHabitLogsMonth = habits.reduce(
    (sum, h) => sum + Object.values(h.logs).filter((v) => v > 0).length,
    0
  );

  const bestStreak = habits.reduce(
    (max, h) => Math.max(max, getDailyStreak(h, todayStr)),
    0
  );

  const filteredNotes = [...notes]
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)))
    .filter(
      (n) =>
        n.title.toLowerCase().includes(noteSearch.trim().toLowerCase()) ||
        n.content.toLowerCase().includes(noteSearch.trim().toLowerCase())
    );
  const activeNote = notes.find((n) => n.id === selectedNoteId) || null;

  const userInitial = (username?.trim()?.[0] || 'F').toUpperCase();
  const currentHabitOption =
    HABIT_OPTIONS.find((item) => item.key === selectedOption) || HABIT_OPTIONS[6];

  const navItems: {
    id: Tab;
    label: string;
    badge?: number;
    icon: ReactNode;
  }[] = [
    {
      id: 'inicio',
      label: 'Inicio',
      icon: (
        <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <rect x="3" y="3" width="7" height="7" rx="2" />
          <rect x="14" y="3" width="7" height="7" rx="2" />
          <rect x="14" y="14" width="7" height="7" rx="2" />
          <rect x="3" y="14" width="7" height="7" rx="2" />
        </svg>
      ),
    },
    {
      id: 'tareas',
      label: 'Tareas',
      badge: pendingTasksCount,
      icon: (
        <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      ),
    },
    {
      id: 'habitos',
      label: 'Hábitos',
      badge: habits.length,
      icon: (
        <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
        </svg>
      ),
    },
    {
      id: 'notas',
      label: 'Notas',
      badge: notes.length,
      icon: (
        <svg className="w-[18px] h-[18px]" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
    },
  ];

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-white dark:bg-[#09090D] text-[#15172B] dark:text-zinc-100 antialiased selection:bg-[#4F5BD5]/20 relative">

      {/* ==================== TOAST FLOTANTE ==================== */}
      {toast && (
        <div className="fixed top-5 right-5 z-50 animate-fade-in">
          <div
            className={`flex items-center gap-2.5 px-4 py-2.5 rounded-2xl text-xs font-semibold shadow-xl backdrop-blur-xl border ${
              toast.tone === 'danger'
                ? 'bg-zinc-900/95 dark:bg-zinc-800/95 text-red-300 border-red-500/20'
                : toast.tone === 'info'
                ? 'bg-zinc-900/95 dark:bg-zinc-800/95 text-blue-200 border-blue-500/20'
                : 'bg-zinc-900/95 dark:bg-white text-white dark:text-zinc-900 border-white/10'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                toast.tone === 'danger'
                  ? 'bg-red-400'
                  : toast.tone === 'info'
                  ? 'bg-blue-400'
                  : 'bg-emerald-400'
              }`}
            />
            <span>{toast.message}</span>
          </div>
        </div>
      )}

      {/* ==================== HEADER MÓVIL ==================== */}
      <header className="md:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-xl border-b border-zinc-200/70 dark:border-zinc-800/80">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-[#4F5BD5]/10 text-[#4F5BD5] flex items-center justify-center font-semibold text-sm">
            {userInitial}
          </div>
          <span className="text-sm font-medium">{username}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setDarkMode(!darkMode)}
            className="w-10 h-10 rounded-full border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-600 dark:text-zinc-300 cursor-pointer"
            title="Cambiar tema"
          >
            {darkMode ? (
              <svg className="w-4 h-4 text-amber-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41" />
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
              </svg>
            )}
          </button>
          <button
            onClick={handleLogout}
            className="w-10 h-10 rounded-full border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-600 dark:text-zinc-300 cursor-pointer"
            title="Cerrar sesión"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
          </button>
        </div>
      </header>

      {/* ==================== SIDEBAR ESCRITORIO ==================== */}
      <aside className="hidden md:flex w-[240px] shrink-0 sticky top-0 h-screen bg-white dark:bg-zinc-950/80 border-r border-[#E4E6EF] dark:border-zinc-800 flex-col justify-between p-5 z-20">
        <div>
          <div className="flex items-center justify-between px-2 py-1.5 mb-7">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-blue-500 via-blue-600 to-indigo-600 text-white flex items-center justify-center font-bold text-base shadow-lg shadow-blue-600/25 ring-1 ring-white/20">
                F
              </div>
              <div>
                <h1 className="font-bold text-[15px] tracking-tight leading-tight">Agenda</h1>
                <p className="text-[11px] font-medium text-zinc-400">Productividad personal</p>
              </div>
            </div>
          </div>

          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-2xl text-sm font-medium transition-all duration-200 cursor-pointer ${
                    active
                      ? 'bg-[#4F5BD5]/10 text-[#4F5BD5] dark:bg-[#4F5BD5]/20 dark:text-[#AEB4FF]'
                      : 'text-[#5B6075] dark:text-zinc-400 hover:bg-zinc-100/90 dark:hover:bg-zinc-900 hover:text-zinc-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {item.icon}
                    <span>{item.label}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2 pt-4 border-t border-zinc-200/70 dark:border-zinc-800/80">
          <div className="flex items-center gap-3 px-2.5 py-2 rounded-2xl bg-zinc-50 dark:bg-zinc-900/70 border border-zinc-200/50 dark:border-zinc-800/70">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-zinc-800 to-zinc-600 dark:from-zinc-200 dark:to-zinc-400 text-white dark:text-zinc-900 flex items-center justify-center text-xs font-bold shrink-0">
              {userInitial}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold truncate">{username}</p>
              <p className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                Sesión sincronizada
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => setDarkMode(!darkMode)}
              className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 bg-zinc-100/80 dark:bg-zinc-900 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition cursor-pointer"
            >
              {darkMode ? (
                <svg className="w-3.5 h-3.5 text-amber-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="4" />
                  <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41" />
                </svg>
              ) : (
                <svg className="w-3.5 h-3.5 text-zinc-500" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z" />
                </svg>
              )}
              <span>{darkMode ? 'Claro' : 'Oscuro'}</span>
            </button>

            <button
              onClick={handleLogout}
              className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-red-500 bg-red-50/70 dark:bg-red-950/30 hover:bg-red-100/80 dark:hover:bg-red-950/50 transition cursor-pointer"
            >
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
              </svg>
              <span>Salir</span>
            </button>
          </div>
        </div>
      </aside>

      {/* ==================== MAIN ==================== */}
      <main className="relative z-10 flex-1 px-5 py-6 md:px-10 md:py-6 pb-24 md:pb-10 overflow-y-auto">
        {/* ---------- VISTA 1: INICIO ---------- */}
        {activeTab === 'inicio' && (
          <div className="max-w-xl mx-auto md:mx-0 grid grid-cols-1 gap-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-[0.08em] text-[#5B6075] dark:text-zinc-400 capitalize">
                  {formatReadableDate(selectedDate)}
                </p>
                <h2 className="text-[32px] leading-tight font-bold tracking-tight mt-1 text-[#15172B] dark:text-white">
                  {selectedDate === todayStr ? 'Hoja de hoy' : 'Agenda del día'}
                </h2>
              </div>

              <div className="flex items-center gap-2">
                {selectedDate !== todayStr && (
                  <button
                    onClick={() => {
                      const now = new Date();
                      setCurrentMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                      setSelectedDate(todayStr);
                    }}
                    className="text-xs font-semibold px-3.5 py-2 rounded-xl bg-[#4F5BD5]/10 text-[#4F5BD5] hover:bg-[#4F5BD5]/15 transition cursor-pointer"
                  >
                    Volver a hoy
                  </button>
                )}
              </div>
            </div>

            <div className="contents">
              <div className="order-1 grid grid-cols-[7rem_1fr] grid-rows-[auto_1fr] gap-x-5 gap-y-1 rounded-2xl border border-[#E4E6EF]/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 shadow-[0_1px_2px_rgba(21,23,43,0.04),0_8px_24px_-12px_rgba(21,23,43,0.10)]">
                <div className="col-start-2 row-start-1 flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-[#5B6075] dark:text-zinc-400">Trazos de hoy</h3>
                  </div>
                  <span className="text-xs font-semibold text-[#5B6075] dark:text-zinc-400 tabular-nums">
                    {completedDayTasks} de {selectedDayTasks.length}
                  </span>
                </div>

                <div className="col-start-1 row-span-2 row-start-1 relative flex items-center justify-center">
                  <svg className="w-28 h-28 -rotate-90" viewBox="0 0 150 150">
                    <defs>
                      <linearGradient id="progressGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                        <stop offset="0%" stopColor="#2D8CF0" />
                        <stop offset="100%" stopColor="#4F5BD5" />
                      </linearGradient>
                    </defs>
                    <circle
                      cx="75"
                      cy="75"
                      r={ringRadius}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="12"
                      className="text-[#F3F4F8] dark:text-zinc-800"
                    />
                    <circle
                      cx="75"
                      cy="75"
                      r={ringRadius}
                      fill="none"
                      stroke="url(#progressGrad)"
                      strokeWidth="12"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-700 ease-out"
                    />
                  </svg>
                  <div className="absolute flex flex-col items-center">
                    <span className="text-2xl font-bold tracking-tight tabular-nums text-[#15172B] dark:text-white">
                      {progressPercent} %
                    </span>
                  </div>
                </div>

                <p className="col-start-2 row-start-2 self-start text-sm text-[#5B6075] dark:text-zinc-400">
                  {selectedDayTasks.length === 0
                    ? 'Añade tu primera tarea del día abajo'
                    : progressPercent === 100
                    ? '¡Objetivo del día completado!'
                    : `Sigue el ritmo: quedan ${selectedDayTasks.length - completedDayTasks} ${selectedDayTasks.length - completedDayTasks === 1 ? 'tarea' : 'tareas'} por cerrar.`}
                </p>
              </div>

              <div className="order-3 rounded-2xl border border-[#E4E6EF]/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 shadow-[0_1px_2px_rgba(21,23,43,0.04),0_8px_24px_-12px_rgba(21,23,43,0.10)]">
                <div className="max-w-xs w-full mx-auto">
                  <div className="flex items-center justify-between mb-3.5">
                    <h3 className="font-heading text-base font-bold tracking-tight capitalize text-[#15172B] dark:text-white">{monthLabel}</h3>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => changeMonth(-1)}
                        aria-label="Mes anterior"
                        className="w-8 h-8 rounded-full hover:bg-[#F3F4F8] dark:hover:bg-zinc-800 text-lg text-[#5B6075] transition cursor-pointer"
                      >
                        ←
                      </button>
                      <button
                        onClick={() => changeMonth(1)}
                        aria-label="Mes siguiente"
                        className="w-8 h-8 rounded-full hover:bg-[#F3F4F8] dark:hover:bg-zinc-800 text-lg text-[#5B6075] transition cursor-pointer"
                      >
                        →
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 text-center text-[10px] font-medium uppercase tracking-wide text-[#8E93A5] mb-1">
                    {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => (
                      <div key={d} className="w-9 mx-auto">
                        {d}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-y-1">
                    {calendarCells.map((dateStr, idx) => {
                      if (!dateStr) return <div key={`empty-${idx}`} className="w-9 h-9 mx-auto" />;
                      const dayTasks = tasks.filter((t) => t.due_date === dateStr);
                      const hasTasks = dayTasks.length > 0;
                      const allDone = hasTasks && dayTasks.every((t) => t.completed);
                      const isSelected = dateStr === selectedDate;
                      const isToday = dateStr === todayStr;

                      return (
                        <button
                          key={dateStr}
                          onClick={() => setSelectedDate(dateStr)}
                          title={hasTasks ? `${dayTasks.length} ${dayTasks.length === 1 ? 'tarea' : 'tareas'}` : undefined}
                          className={`relative w-9 h-9 mx-auto rounded-full text-sm font-medium flex flex-col items-center justify-center transition-all cursor-pointer tabular-nums ${
                            isSelected
                              ? 'bg-[#4F5BD5] text-white font-semibold'
                              : isToday
                              ? 'text-[#4F5BD5] dark:text-[#AEB4FF] font-semibold ring-1 ring-[#4F5BD5]/30'
                              : 'hover:bg-[#F3F4F8] dark:hover:bg-zinc-800 text-[#15172B] dark:text-zinc-300'
                          }`}
                        >
                          <span className="leading-none">{Number(dateStr.split('-')[2])}</span>
                          {hasTasks && (
                            <span
                              className={`mt-1 w-1.5 h-1.5 rounded-full ${
                                isSelected
                                  ? 'bg-white'
                                  : allDone
                                  ? 'bg-emerald-500'
                                  : 'bg-[#2D8CF0]'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-center gap-4 text-[11px] text-[#8E93A5] mt-3 pt-2 border-t border-[#E4E6EF] dark:border-zinc-800/70">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#2D8CF0]" />
                    Con tareas
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    Completadas
                  </span>
                </div>
              </div>
            </div>

            <div className="contents">
              <div id="home-agenda" className="order-2">
                <div className="flex items-end justify-between">
                  <div>
                    <h3 className="font-heading text-lg font-bold tracking-tight">Agenda</h3>
                  </div>
                  <span className="text-xs font-medium uppercase tracking-[0.08em] text-[#5B6075] dark:text-zinc-400">
                    {selectedDate === todayStr ? 'Hoy' : formatReadableDate(selectedDate)}
                  </span>
                </div>

                <ul className="mt-3 overflow-hidden rounded-2xl border border-[#E4E6EF] dark:border-zinc-800 bg-white dark:bg-zinc-900 divide-y divide-[#E4E6EF] dark:divide-zinc-800 shadow-[0_1px_2px_rgba(21,23,43,0.04),0_8px_24px_-12px_rgba(21,23,43,0.10)]">
                  {selectedDayTasks.length === 0 && (
                    <li className="px-4 py-7 text-center">
                      <p className="text-sm font-medium text-[#5B6075] dark:text-zinc-300">Día despejado</p>
                      <p className="mt-1 text-xs text-[#8E93A5] dark:text-zinc-500">No tienes tareas programadas para esta fecha.</p>
                    </li>
                  )}
                  {selectedDayTasks.map((task) => (
                    <li key={task.id} className="flex items-center gap-3 px-4 py-3.5">
                      <button
                        type="button"
                        onClick={() => handleToggleTask(task.id)}
                        aria-label={task.completed ? 'Marcar como pendiente' : 'Marcar como completada'}
                        className={`w-6 h-6 shrink-0 rounded-full border flex items-center justify-center transition ${
                          task.completed
                            ? 'border-[#4F5BD5] text-[#4F5BD5]'
                            : 'border-[#5B6075]/45 dark:border-zinc-600 hover:border-[#4F5BD5]'
                        }`}
                      >
                        {task.completed && (
                          <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
                            <path d="M5 17L19 7" />
                          </svg>
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm font-medium ${task.completed ? 'text-[#5B6075] line-through decoration-[#4F5BD5] decoration-2 dark:text-zinc-500' : 'text-[#15172B] dark:text-zinc-100'}`}>
                          {task.title}
                        </p>
                        <p className="text-xs text-[#5B6075] dark:text-zinc-400">
                          {task.completed ? 'Completada' : 'Pendiente'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteTask(task.id)}
                        aria-label={`Eliminar ${task.title}`}
                        className="w-8 h-8 shrink-0 rounded-full text-[#8E93A5] hover:bg-red-50 hover:text-red-500 dark:hover:bg-red-950/40"
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </li>
                  ))}
                </ul>

                {showQuickAdd ? (
                  <form onSubmit={handleAddTask} className="mt-3 flex gap-2">
                  <input
                    autoFocus
                    type="text"
                    value={newTask}
                    onChange={(e) => setNewTask(e.target.value)}
                    placeholder="¿Qué quieres lograr?"
                    className="min-w-0 flex-1 rounded-xl bg-[#F3F4F8] dark:bg-zinc-800 px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-[#4F5BD5]/25"
                  />
                  <button
                    type="submit"
                    disabled={addingTask}
                    className="rounded-xl bg-gradient-to-r from-[#2D8CF0] to-[#4F5BD5] px-4 py-3 text-sm font-medium text-white shadow-[0_8px_20px_-10px_#4F5BD5] disabled:opacity-60"
                  >
                    {addingTask ? 'Añadiendo...' : 'Añadir'}
                  </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowQuickAdd(true)}
                    className="mt-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#F3F4F8] dark:bg-zinc-800 text-sm font-medium text-[#15172B] dark:text-zinc-100 hover:bg-[#E9EAF1] dark:hover:bg-zinc-700 transition"
                  >
                    <span className="text-lg leading-none">+</span> Añadir tarea
                  </button>
                )}
              </div>

              <div className="contents">
                <div className="order-4 rounded-2xl border border-[#E4E6EF]/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-[0_1px_2px_rgba(21,23,43,0.04),0_8px_24px_-12px_rgba(21,23,43,0.10)] p-5">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="font-heading text-lg font-bold tracking-tight">Hábitos de hoy</h3>
                    <span className="text-xs font-medium uppercase tracking-[0.08em] text-[#5B6075] dark:text-zinc-400">Hilos</span>
                  </div>

                  {habits.length === 0 ? (
                    <div className="py-7 text-center rounded-2xl bg-zinc-50/70 dark:bg-zinc-950/40 border border-dashed border-zinc-200 dark:border-zinc-800">
                      <p className="text-xs text-zinc-400">Crea tus hábitos en la pestaña Hábitos.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E4E6EF] dark:divide-zinc-800">
                      {habits.map((habit) => {
                        const weekly = isWeeklyHabit(habit);
                        const quantifiable = isQuantifiableHabit(habit);
                        const val = habit.logs[todayStr] || 0;
                        const weeklyCount = weekly ? getWeeklyCount(habit) : 0;
                        const pct = weekly
                          ? Math.min(100, Math.round((weeklyCount / Math.max(1, habit.goal)) * 100))
                          : Math.min(100, Math.round((val / Math.max(1, habit.goal)) * 100));
                        const streak = getDailyStreak(habit, todayStr);

                        return (
                          <div
                            key={habit.id}
                            className="flex items-center gap-3 py-3.5 first:pt-0 last:pb-0"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#4F5BD5]/10 text-[#4F5BD5]" aria-hidden="true">
                              {habit.name.toLowerCase().includes('agua') ? '◉' : habit.name.toLowerCase().includes('leer') ? '▤' : '↻'}
                            </span>
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p className="text-sm font-medium leading-tight truncate text-[#15172B] dark:text-zinc-100">
                                    {habit.name}
                                  </p>
                                  {streak > 0 && (
                                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100/90 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                                      🔥 {streak}
                                    </span>
                                  )}
                                </div>
                                <p className="text-xs text-[#5B6075] dark:text-zinc-400 tabular-nums mt-0.5">
                                  {weekly
                                    ? `${weeklyCount} / ${habit.goal} esta semana`
                                    : quantifiable
                                    ? `${val} / ${habit.goal}${habit.unit ? ` ${habit.unit}` : ''}`
                                    : val > 0
                                    ? 'Completado hoy'
                                    : 'Pendiente hoy'}
                                </p>
                                <div className="w-full h-[3px] bg-[#4F5BD5]/15 rounded-full overflow-hidden mt-2 relative">
                                  <div className="h-full bg-[#4F5BD5] rounded-full transition-all duration-300" style={{ width: `${pct}%` }} />
                                  <span className="absolute right-0 top-1/2 -translate-y-1/2 w-[7px] h-[7px] rounded-full bg-[#2D8CF0]" />
                                </div>
                              </div>
                              <button
                                onClick={() => updateHabitValue(habit, todayStr, 1)}
                                aria-label={`Avanzar hábito: ${habit.name}`}
                                className="w-11 h-11 shrink-0 rounded-full border-[1.5px] border-[#4F5BD5] text-[#4F5BD5] text-xl hover:bg-[#4F5BD5]/10"
                              >
                                {pct >= 100 ? '✓' : '+'}
                              </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="order-5 flex items-center gap-4 rounded-2xl border border-[#E4E6EF]/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 shadow-[0_1px_2px_rgba(21,23,43,0.04),0_8px_24px_-12px_rgba(21,23,43,0.10)]">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#F3F4F8] dark:bg-zinc-800 text-[#4F5BD5]" aria-hidden="true">✦</div>
                  <div>
                    <p className="font-heading text-2xl font-bold tracking-tight text-[#15172B] dark:text-white">
                      {bestStreak} {bestStreak === 1 ? 'día' : 'días'}
                    </p>
                    <p className="text-sm text-[#5B6075] dark:text-zinc-400">de racha en hábito diario</p>
                  </div>
                </div>

                <div className="order-6 rounded-2xl border border-[#E4E6EF]/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-[0_1px_2px_rgba(21,23,43,0.04),0_8px_24px_-12px_rgba(21,23,43,0.10)] p-5">
                  <div className="flex items-center justify-between mb-2.5">
                    <h3 className="font-heading text-lg font-bold tracking-tight">Nota rápida</h3>
                    <div className="flex items-center gap-2.5">
                      {quickNote.trim() && (
                        <button
                          onClick={() => handleQuickNoteChange('')}
                          className="text-xs font-medium text-[#5B6075] hover:text-red-500 transition cursor-pointer"
                        >
                          Limpiar
                        </button>
                      )}
                      <button
                        onClick={() => setActiveTab('notas')}
                        className="text-xs font-medium text-[#4F5BD5] hover:underline cursor-pointer"
                      >
                        Ver notas
                      </button>
                    </div>
                  </div>
                  <textarea
                    value={quickNote}
                    onChange={(e) => handleQuickNoteChange(e.target.value)}
                    placeholder="Anota una idea antes de que se escape..."
                    className="w-full min-h-24 resize-y bg-transparent pr-5 text-sm text-[#15172B] dark:text-zinc-100 placeholder:text-[#8E93A5] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ---------- VISTA 2: TAREAS ---------- */}
        {activeTab === 'tareas' && (
          <div className="max-w-5xl mx-auto space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Organización mensual
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mt-0.5">Tareas</h2>
              </div>

              <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 p-1 rounded-2xl shadow-sm">
                <button
                  onClick={() => changeMonth(-1)}
                  className="px-3 py-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-sm transition cursor-pointer"
                >
                  ←
                </button>
                <span className="px-3 text-xs font-semibold capitalize">{monthLabel}</span>
                <button
                  onClick={() => changeMonth(1)}
                  className="px-3 py-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-sm transition cursor-pointer"
                >
                  →
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[26px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-5">
                <p className="text-xs font-medium text-zinc-400">Pendientes este mes</p>
                <div className="flex items-baseline justify-between mt-2">
                  <span className="text-3xl font-bold tracking-tight tabular-nums">
                    {pendingTasksCount}
                  </span>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400">
                    Por hacer
                  </span>
                </div>
              </div>

              <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[26px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-5">
                <p className="text-xs font-medium text-zinc-400">Completadas</p>
                <div className="flex items-baseline justify-between mt-2">
                  <span className="text-3xl font-bold tracking-tight tabular-nums">
                    {completedMonthTasks}
                  </span>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400">
                    Listas
                  </span>
                </div>
              </div>

              <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[26px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-5 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-zinc-400">Eficiencia mensual</p>
                  <span className="text-sm font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                    {monthTaskPercent}%
                  </span>
                </div>
                <div className="w-full h-2.5 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden mt-3">
                  <div
                    className="h-full bg-gradient-to-r from-blue-500 to-indigo-600 rounded-full transition-all duration-500"
                    style={{ width: `${monthTaskPercent}%` }}
                  />
                </div>
                <p className="text-[11px] text-zinc-400 mt-2 tabular-nums">
                  {completedMonthTasks} de {tasks.length} tareas cerradas
                </p>
              </div>
            </div>

            <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[28px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-none p-6 space-y-5">
              <form onSubmit={handleAddTask} className="flex flex-wrap gap-2.5">
                <input
                  type="text"
                  value={newTask}
                  onChange={(e) => setNewTask(e.target.value)}
                  placeholder="Añadir nueva tarea..."
                  className="flex-1 min-w-52 px-4 py-3 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 transition"
                />
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="px-3.5 py-3 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl focus:outline-none focus:border-blue-500 tabular-nums transition"
                />
                <button
                  type="submit"
                  disabled={addingTask}
                  className="px-5 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm font-semibold rounded-2xl hover:opacity-95 disabled:opacity-60 shadow-md shadow-blue-600/20 transition cursor-pointer"
                >
                  {addingTask ? 'Añadiendo...' : '+ Añadir tarea'}
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-100 dark:border-zinc-800/80">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['todas', 'Todas'],
                      ['hoy', 'Hoy'],
                      ['pendientes', 'Pendientes'],
                      ['completadas', 'Completadas'],
                    ] as [TaskFilter, string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setTaskFilter(key)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                        taskFilter === key
                          ? 'bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 shadow-sm'
                          : 'bg-zinc-100 dark:bg-zinc-800/70 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  value={taskSearch}
                  onChange={(e) => setTaskSearch(e.target.value)}
                  placeholder="Buscar tarea..."
                  className="w-full sm:w-56 px-3.5 py-2 text-xs bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl focus:outline-none focus:border-blue-500 transition"
                />
              </div>

              <ul className="space-y-2.5">
                {filteredTasks.length === 0 && (
                  <div className="py-12 text-center rounded-2xl bg-zinc-50/70 dark:bg-zinc-950/40 border border-dashed border-zinc-200 dark:border-zinc-800">
                    <p className="text-sm font-semibold text-zinc-500 dark:text-zinc-400">
                      No hay tareas en esta vista
                    </p>
                    <p className="text-xs text-zinc-400 mt-1">
                      Cambia de filtro o añade una tarea arriba.
                    </p>
                  </div>
                )}
                {filteredTasks.map((task) => {
                  const isToday = task.due_date === todayStr;
                  const isOverdue = !task.completed && task.due_date < todayStr;

                  return (
                    <li
                      key={task.id}
                      className={`group flex items-center justify-between gap-3 p-4 rounded-2xl border transition ${
                        task.completed
                          ? 'bg-zinc-50/60 dark:bg-zinc-950/30 border-zinc-200/50 dark:border-zinc-800/50 opacity-75'
                          : 'bg-zinc-50/90 dark:bg-zinc-950/70 border-zinc-200/70 dark:border-zinc-800/80 hover:border-blue-300 dark:hover:border-blue-800/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleTask(task.id)}
                        className="flex items-center gap-3.5 cursor-pointer flex-1 min-w-0 text-left"
                      >
                        <span
                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 border transition-all ${
                            task.completed
                              ? 'bg-gradient-to-br from-blue-500 to-indigo-600 border-transparent text-white shadow-sm'
                              : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 group-hover:border-blue-500'
                          }`}
                        >
                          {task.completed && (
                            <svg className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </span>
                        <span
                          className={`text-sm font-medium truncate ${
                            task.completed
                              ? 'line-through text-zinc-400'
                              : 'text-zinc-800 dark:text-zinc-100'
                          }`}
                        >
                          {task.title}
                        </span>
                      </button>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <span
                          className={`text-[11px] font-semibold px-2.5 py-1 rounded-full tabular-nums ${
                            isOverdue
                              ? 'bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400'
                              : isToday
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                              : 'bg-zinc-200/70 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {isToday ? 'Hoy' : isOverdue ? `Vencida · ${task.due_date}` : task.due_date}
                        </span>

                        <button
                          type="button"
                          onClick={() => handleDeleteTask(task.id)}
                          className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 w-7 h-7 rounded-xl flex items-center justify-center text-xs text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition cursor-pointer"
                          title="Eliminar tarea"
                        >
                          ✕
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}

        {/* ---------- VISTA 3: HÁBITOS ---------- */}
        {activeTab === 'habitos' && (
          <div className="max-w-5xl mx-auto space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Constancia y rachas
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mt-0.5">Hábitos</h2>
                <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
                  Clic izquierdo para marcar o sumar · Clic derecho para restar
                </p>
              </div>

              <div className="flex items-center gap-1 bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 p-1 rounded-2xl shadow-sm">
                <button
                  onClick={() => changeMonth(-1)}
                  className="px-3 py-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-sm transition cursor-pointer"
                >
                  ←
                </button>
                <span className="px-3 text-xs font-semibold capitalize">{monthLabel}</span>
                <button
                  onClick={() => changeMonth(1)}
                  className="px-3 py-1.5 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-sm transition cursor-pointer"
                >
                  →
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[26px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-5">
                <p className="text-xs font-medium text-zinc-400">Metas cumplidas</p>
                <div className="flex items-baseline justify-between mt-2">
                  <span className="text-3xl font-bold tracking-tight tabular-nums">
                    {habitsCompletedToday}
                    <span className="text-base font-medium text-zinc-400">/{habits.length}</span>
                  </span>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
                    Hoy / Semana
                  </span>
                </div>
              </div>

              <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[26px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-5">
                <p className="text-xs font-medium text-zinc-400">Mejor racha activa</p>
                <div className="flex items-baseline justify-between mt-2">
                  <span className="text-3xl font-bold tracking-tight tabular-nums">
                    {bestStreak}
                    <span className="text-sm font-medium text-zinc-400 ml-1">
                      {bestStreak === 1 ? 'día' : 'días'}
                    </span>
                  </span>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400">
                    🔥 Constancia
                  </span>
                </div>
              </div>

              <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[26px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-5">
                <p className="text-xs font-medium text-zinc-400">Registros este mes</p>
                <div className="flex items-baseline justify-between mt-2">
                  <span className="text-3xl font-bold tracking-tight tabular-nums">
                    {totalHabitLogsMonth}
                  </span>
                  <div className="flex items-center gap-1" title="Intensidad azul según meta">
                    <span className="w-2.5 h-2.5 rounded-sm bg-zinc-200 dark:bg-zinc-800" />
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-200 dark:bg-blue-950" />
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-400 dark:bg-blue-800" />
                    <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 dark:bg-blue-500" />
                  </div>
                </div>
              </div>
            </div>

            {/* Creador de hábitos con desplegable unificado */}
            <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[28px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.04)] dark:shadow-none p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative" ref={habitDropdownRef}>
                  <button
                    type="button"
                    onClick={() => setHabitDropdownOpen((prev) => !prev)}
                    className="inline-flex items-center gap-2.5 px-4 py-2 rounded-2xl text-xs font-semibold bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-600/20 hover:opacity-95 transition cursor-pointer"
                  >
                    <span>{currentHabitOption.icon}</span>
                    <span>
                      Nuevo hábito:{' '}
                      {selectedOption === 'personalizado'
                        ? 'Elegir tipo o medida'
                        : currentHabitOption.label}
                    </span>
                    <svg
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        habitDropdownOpen ? 'rotate-180' : ''
                      }`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>

                  {habitDropdownOpen && (
                    <div className="absolute left-0 mt-2 w-72 sm:w-80 p-2 rounded-2xl bg-white dark:bg-zinc-900 border border-zinc-200/90 dark:border-zinc-800 shadow-2xl shadow-zinc-900/15 dark:shadow-black/50 z-30 space-y-1">
                      <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                        Elige hábito y cómo medirlo
                      </p>
                      {HABIT_OPTIONS.map((opt) => {
                        const isActive = selectedOption === opt.key;
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            onClick={() => applyHabitOption(opt.key)}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-left transition cursor-pointer ${
                              isActive
                                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="text-sm shrink-0">{opt.icon}</span>
                              <div className="min-w-0">
                                <p className="text-xs font-semibold truncate">{opt.label}</p>
                                <p className="text-[11px] text-zinc-400 truncate">
                                  {opt.description}
                                </p>
                              </div>
                            </div>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 shrink-0">
                              {opt.badge}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="inline-flex items-center bg-zinc-100 dark:bg-zinc-800/80 p-1 rounded-2xl">
                  <button
                    type="button"
                    onClick={() => handleFrequencySwitch('daily')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                      habitFrequency === 'daily'
                        ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-sm'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    Diario
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFrequencySwitch('weekly')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                      habitFrequency === 'weekly'
                        ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-sm'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    X veces / semana
                  </button>
                </div>
              </div>

              <form onSubmit={handleAddHabit} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                {habitFrequency === 'daily' ? (
                  <>
                    <input
                      type="text"
                      value={newHabitName}
                      onChange={(e) => {
                        setNewHabitName(e.target.value);
                        setSelectedOption('personalizado');
                      }}
                      placeholder="Nombre del hábito (ej. Serie, Leer, Agua...)"
                      className="sm:col-span-5 px-4 py-3 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 transition"
                    />
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={newHabitGoal}
                      onChange={(e) => setNewHabitGoal(e.target.value)}
                      placeholder={
                        newHabitUnit === 'ep'
                          ? 'Episodios (ej. 2)'
                          : newHabitUnit === 'hojas'
                          ? 'Hojas (ej. 20)'
                          : newHabitUnit === 'min'
                          ? 'Minutos (ej. 30)'
                          : 'Meta diaria (opcional)'
                      }
                      className="sm:col-span-3 px-4 py-3 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 tabular-nums transition"
                    />
                    <input
                      type="text"
                      value={newHabitUnit}
                      onChange={(e) => {
                        setNewHabitUnit(e.target.value);
                        setSelectedOption('personalizado');
                      }}
                      placeholder="Unidad (ep, hojas, min, L...)"
                      className="sm:col-span-2 px-4 py-3 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 transition"
                    />
                    <button
                      type="submit"
                      className="sm:col-span-2 px-4 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm font-semibold rounded-2xl hover:opacity-95 shadow-md shadow-blue-600/20 transition cursor-pointer"
                    >
                      Crear
                    </button>
                  </>
                ) : (
                  <>
                    <input
                      type="text"
                      value={newHabitName}
                      onChange={(e) => {
                        setNewHabitName(e.target.value);
                        setSelectedOption('personalizado');
                      }}
                      placeholder="Nombre del hábito (ej. Gimnasio, Correr...)"
                      className="sm:col-span-7 px-4 py-3 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl focus:outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 transition"
                    />
                    <div className="sm:col-span-3 flex items-center justify-between bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl px-3.5 focus-within:border-blue-500 transition">
                      <input
                        type="number"
                        min={1}
                        max={7}
                        value={newHabitGoal}
                        onChange={(e) => {
                          setNewHabitGoal(e.target.value);
                          setSelectedOption('personalizado');
                        }}
                        className="w-12 py-3 text-sm font-bold bg-transparent focus:outline-none tabular-nums"
                      />
                      <span className="text-xs font-medium text-zinc-400">veces / semana</span>
                    </div>
                    <button
                      type="submit"
                      className="sm:col-span-2 px-4 py-3 bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm font-semibold rounded-2xl hover:opacity-95 shadow-md shadow-blue-600/20 transition cursor-pointer"
                    >
                      Crear
                    </button>
                  </>
                )}
              </form>
            </div>

            {habits.length === 0 ? (
              <div className="bg-white/95 dark:bg-zinc-900/90 rounded-[28px] border border-dashed border-zinc-300 dark:border-zinc-800 p-12 text-center">
                <p className="text-base font-semibold text-zinc-600 dark:text-zinc-300">
                  Aún no tienes hábitos creados
                </p>
                <p className="text-xs text-zinc-400 mt-1">
                  Abre el desplegable de Nuevo hábito para elegir Serie (episodios), Leer, Agua o tu propio hábito.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {habits.map((habit) => {
                  const weekly = isWeeklyHabit(habit);
                  const quantifiable = isQuantifiableHabit(habit);
                  const totalMonth = Object.values(habit.logs).reduce((acc, v) => acc + v, 0);
                  const activeDays = Object.values(habit.logs).filter((v) => v > 0).length;
                  const todayVal = habit.logs[todayStr] || 0;
                  const weeklyCount = weekly ? getWeeklyCount(habit) : 0;
                  const streak = getDailyStreak(habit, todayStr);

                  const progressPct = weekly
                    ? Math.min(100, Math.round((weeklyCount / Math.max(1, habit.goal)) * 100))
                    : Math.min(100, Math.round((todayVal / Math.max(1, habit.goal)) * 100));

                  return (
                    <div
                      key={habit.id}
                      className="bg-white/95 dark:bg-zinc-900/90 rounded-[28px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-5 sm:p-6 transition hover:border-zinc-300/90 dark:hover:border-zinc-700/80"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-bold tracking-tight">{habit.name}</h3>
                            {weekly ? (
                              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 tabular-nums">
                                {weeklyCount} / {habit.goal} esta semana
                              </span>
                            ) : quantifiable ? (
                              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-300 tabular-nums">
                                Meta: {habit.goal}
                                {habit.unit ? ` ${habit.unit}` : ''}/día
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
                                Diario
                              </span>
                            )}
                            {streak > 0 && (
                              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 tabular-nums">
                                🔥 {streak} {streak === 1 ? 'día' : 'días'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                            {weekly ? (
                              <>
                                Objetivo semanal:{' '}
                                <strong className="text-zinc-700 dark:text-zinc-200">
                                  {habit.goal} {habit.goal === 1 ? 'día' : 'días'}
                                </strong>{' '}
                                · {activeDays} {activeDays === 1 ? 'día este mes' : 'días este mes'}
                              </>
                            ) : (
                              <>
                                Acumulado mes:{' '}
                                <strong className="text-zinc-700 dark:text-zinc-200">
                                  {totalMonth} {habit.unit || 'días'}
                                </strong>{' '}
                                · {activeDays} {activeDays === 1 ? 'día activo' : 'días activos'}
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex items-center gap-2">
                          {quantifiable ? (
                            <div className="flex items-center bg-zinc-100 dark:bg-zinc-800/80 rounded-2xl p-1">
                              <button
                                onClick={() => updateHabitValue(habit, todayStr, -1)}
                                className="w-8 h-8 rounded-xl hover:bg-white dark:hover:bg-zinc-700 text-xs font-bold transition cursor-pointer"
                                title="Restar 1 hoy"
                              >
                                −
                              </button>
                              <span className="px-3 text-xs font-semibold tabular-nums">
                                {todayVal}
                                {habit.unit ? ` ${habit.unit}` : ''}
                              </span>
                              <button
                                onClick={() => updateHabitValue(habit, todayStr, 1)}
                                className="w-8 h-8 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:opacity-95 text-xs font-bold shadow-sm transition cursor-pointer"
                                title="Sumar 1 hoy"
                              >
                                +
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => updateHabitValue(habit, todayStr, 1)}
                              className={`px-4 py-2 rounded-2xl text-xs font-semibold transition cursor-pointer ${
                                todayVal > 0
                                  ? 'bg-emerald-500 text-white shadow-sm shadow-emerald-500/25'
                                  : 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white hover:opacity-95 shadow-sm shadow-blue-600/20'
                              }`}
                            >
                              {todayVal > 0 ? 'Completado hoy ✓' : 'Marcar hoy'}
                            </button>
                          )}

                          <button
                            onClick={() => handleDeleteHabit(habit.id)}
                            className="w-8 h-8 rounded-xl flex items-center justify-center text-xs text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition cursor-pointer"
                            title="Eliminar hábito"
                          >
                            ✕
                          </button>
                        </div>
                      </div>

                      <div className="w-full h-2 bg-zinc-100 dark:bg-zinc-800/90 rounded-full overflow-hidden mb-4">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${
                            progressPct >= 100
                              ? 'bg-gradient-to-r from-emerald-500 to-teal-500'
                              : 'bg-gradient-to-r from-blue-500 to-indigo-600'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>

                      {/* Cuadrícula de 4 columnas (1..7 en cada fila de cada bloque) */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {monthChunks.map((chunk, chunkIdx) => {
                          const firstDay = chunk[0]?.dayNumber;
                          const lastDay = chunk[chunk.length - 1]?.dayNumber;
                          return (
                            <div
                              key={chunkIdx}
                              className="p-2.5 rounded-2xl bg-zinc-50/80 dark:bg-zinc-950/50 border border-zinc-200/60 dark:border-zinc-800/70"
                            >
                              <div className="flex items-center justify-between text-[10px] font-semibold text-zinc-400 mb-2 px-0.5 tabular-nums">
                                <span>Sem {chunkIdx + 1}</span>
                                <span>
                                  {firstDay}–{lastDay}
                                </span>
                              </div>

                              <div className="grid grid-cols-7 gap-1.5">
                                {chunk.map(({ dateStr, dayNumber }) => {
                                  const val = habit.logs[dateStr] || 0;
                                  const isToday = dateStr === todayStr;
                                  const colorClass = getBlueIntensity(val, habit.goal, weekly);

                                  return (
                                    <button
                                      key={dateStr}
                                      onClick={() => updateHabitValue(habit, dateStr, 1)}
                                      onContextMenu={(e) => {
                                        e.preventDefault();
                                        updateHabitValue(habit, dateStr, -1);
                                      }}
                                      title={
                                        quantifiable
                                          ? `${dateStr}: ${val} ${habit.unit} (Clic izq: +1, Clic der: -1)`
                                          : `${dateStr}: ${val > 0 ? 'Completado' : 'Sin marcar'}`
                                      }
                                      className={`relative h-10 rounded-xl flex flex-col items-center justify-center transition-all duration-200 active:scale-95 cursor-pointer select-none ${colorClass} ${
                                        isToday
                                          ? 'ring-2 ring-offset-1 ring-blue-500 dark:ring-offset-zinc-900'
                                          : ''
                                      }`}
                                    >
                                      <span className="text-[10px] font-semibold opacity-80 leading-none tabular-nums">
                                        {dayNumber}
                                      </span>
                                      {val > 0 && quantifiable && (
                                        <span className="text-[9px] font-bold leading-tight mt-0.5 tabular-nums truncate max-w-full px-0.5">
                                          {val}
                                          {habit.unit}
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ---------- VISTA 4: NOTAS ---------- */}
        {activeTab === 'notas' && (
          <div className="max-w-6xl mx-auto space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                  Cuaderno personal
                </p>
                <h2 className="text-2xl sm:text-3xl font-bold tracking-tight mt-0.5">Notas</h2>
              </div>
              <button
                onClick={handleCreateNote}
                className="px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm font-semibold rounded-2xl hover:opacity-95 shadow-md shadow-blue-600/20 transition cursor-pointer"
              >
                + Nueva nota
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-h-[540px]">
              <div
                className={`lg:col-span-4 bg-white/95 dark:bg-zinc-900/90 rounded-[28px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-4 flex-col ${
                  mobileEditingNote ? 'hidden lg:flex' : 'flex'
                }`}
              >
                <input
                  type="text"
                  value={noteSearch}
                  onChange={(e) => setNoteSearch(e.target.value)}
                  placeholder="Buscar en tus notas..."
                  className="w-full px-3.5 py-2.5 text-sm bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl focus:outline-none focus:border-blue-500 mb-3 transition"
                />

                <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
                  {filteredNotes.length === 0 ? (
                    <div className="py-12 text-center">
                      <p className="text-sm text-zinc-400">
                        {notes.length === 0 ? 'Todavía no tienes notas.' : 'Sin resultados.'}
                      </p>
                      {notes.length === 0 && (
                        <button
                          onClick={handleCreateNote}
                          className="mt-3 text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          Crear la primera nota →
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredNotes.map((note) => {
                      const isSelected = note.id === selectedNoteId;
                      return (
                        <button
                          key={note.id}
                          onClick={() => {
                            setSelectedNoteId(note.id);
                            setMobileEditingNote(true);
                          }}
                          className={`w-full text-left p-3.5 rounded-2xl border transition cursor-pointer ${
                            isSelected
                              ? 'bg-blue-50/80 dark:bg-blue-950/40 border-blue-300 dark:border-blue-800 shadow-sm'
                              : 'bg-zinc-50/70 dark:bg-zinc-950/40 border-zinc-200/50 dark:border-zinc-800/60 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-semibold truncate">
                              {note.title.trim() || 'Nota sin título'}
                            </p>
                            {note.pinned && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-300 shrink-0">
                                ★
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2 mt-1">
                            {note.content.trim() || 'Empieza a escribir...'}
                          </p>
                          <p className="text-[10px] text-zinc-400 mt-2">{note.updatedAt}</p>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div
                className={`lg:col-span-8 bg-white/95 dark:bg-zinc-900/90 rounded-[28px] border border-zinc-200/70 dark:border-zinc-800/80 shadow-[0_8px_30px_rgb(0,0,0,0.03)] dark:shadow-none p-6 flex-col ${
                  mobileEditingNote ? 'flex' : 'hidden lg:flex'
                }`}
              >
                {activeNote ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-zinc-100 dark:border-zinc-800/80">
                      <div className="flex items-center gap-2 flex-1 min-w-0">
                        <button
                          onClick={() => setMobileEditingNote(false)}
                          className="lg:hidden px-2.5 py-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-xs font-semibold cursor-pointer"
                        >
                          ←
                        </button>
                        <input
                          type="text"
                          value={activeNote.title}
                          onChange={(e) =>
                            handleUpdateNote(activeNote.id, { title: e.target.value })
                          }
                          placeholder="Título de la nota..."
                          className="flex-1 text-xl font-bold tracking-tight bg-transparent focus:outline-none placeholder:text-zinc-300 dark:placeholder:text-zinc-700 min-w-0"
                        />
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() =>
                            handleUpdateNote(activeNote.id, { pinned: !activeNote.pinned })
                          }
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition cursor-pointer ${
                            activeNote.pinned
                              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                          }`}
                        >
                          {activeNote.pinned ? 'Fijada ★' : 'Fijar'}
                        </button>

                        <button
                          onClick={() => handleDeleteNote(activeNote.id)}
                          className="px-3 py-1.5 rounded-xl text-xs font-semibold text-red-500 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 dark:hover:bg-red-950/60 transition cursor-pointer"
                        >
                          Eliminar
                        </button>
                      </div>
                    </div>

                    <textarea
                      value={activeNote.content}
                      onChange={(e) =>
                        handleUpdateNote(activeNote.id, { content: e.target.value })
                      }
                      placeholder="Escribe tus ideas, resúmenes de libros, listas o apuntes aquí..."
                      className="flex-1 w-full min-h-[360px] resize-none bg-transparent text-sm leading-relaxed text-zinc-700 dark:text-zinc-200 placeholder:text-zinc-400 focus:outline-none"
                    />

                    <div className="pt-3 mt-3 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between text-[11px] text-zinc-400">
                      <span>Editado: {activeNote.updatedAt}</span>
                      <span className="tabular-nums">
                        {activeNote.content.trim()
                          ? activeNote.content.trim().split(/\s+/).length
                          : 0}{' '}
                        palabras · {activeNote.content.length} caracteres
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-16">
                    <p className="text-base font-semibold text-zinc-600 dark:text-zinc-300">
                      Selecciona una nota o crea una nueva
                    </p>
                    <p className="text-xs text-zinc-400 mt-1 max-w-xs">
                      Todas tus notas se sincronizan en tu base de datos para acceder desde cualquier dispositivo.
                    </p>
                    <button
                      onClick={handleCreateNote}
                      className="mt-5 px-4 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-sm font-semibold rounded-2xl hover:opacity-95 shadow-md shadow-blue-600/20 transition cursor-pointer"
                    >
                      + Crear nota
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {activeTab === 'inicio' && (
        <button
          type="button"
          onClick={() => {
            setShowQuickAdd(true);
            document.getElementById('home-agenda')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }}
          className="fixed right-5 bottom-[5.5rem] md:right-10 md:bottom-10 z-20 flex min-h-[52px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#2D8CF0] to-[#4F5BD5] px-5 text-sm font-medium text-white shadow-[0_14px_30px_-12px_#4F5BD5]"
        >
          <span className="text-xl leading-none">+</span> Nueva tarea
        </button>
      )}

      {/* ==================== BARRA INFERIOR MÓVIL ==================== */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/85 dark:bg-zinc-950/85 backdrop-blur-2xl border-t border-zinc-200/80 dark:border-zinc-800/80 px-3 py-2">
        <div className="grid grid-cols-4 gap-1 max-w-md mx-auto">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center py-1.5 rounded-2xl transition cursor-pointer ${
                  active
                    ? 'text-[#4F5BD5] dark:text-[#AEB4FF]'
                    : 'text-zinc-500 dark:text-zinc-400'
                }`}
              >
                {item.icon}
                <span className="text-[10px] font-semibold mt-1">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
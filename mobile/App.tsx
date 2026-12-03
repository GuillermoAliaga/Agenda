import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Platform,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { apiRequest, clearToken, getToken, saveToken } from "./src/api/client";
import { clearMemoryCache, getCached, getCachedSync, setCached } from "./src/cache/store";
import { ThemeProvider, useTheme } from "./src/theme";
import AppIcon, { type IconName } from "./src/components/AppIcon";
import HomeScreen from "./src/screens/HomeScreen";
import TasksScreen from "./src/screens/TasksScreen";
import HabitsScreen from "./src/screens/HabitsScreen";
import NotesScreen from "./src/screens/NotesScreen";

type TabKey = "home" | "tasks" | "habits" | "notes";

function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function MainApp() {
  const { darkMode, toggleDarkMode, colors } = useTheme();

  const [checkingSession, setCheckingSession] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<string>(() => {
    const cached = getCachedSync<string>("current_user");
    return typeof cached === "string" ? cached : "";
  });
  const [activeTab, setActiveTab] = useState<TabKey>("home");
  const [visitedTabs, setVisitedTabs] = useState<Record<TabKey, boolean>>({
    home: true,
    tasks: false,
    habits: false,
    notes: false,
  });

  const [isRegisterMode, setIsRegisterMode] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const topInset =
    Platform.OS === "android" ? Math.max((RNStatusBar.currentHeight || 0) + 10, 32) : 14;

  useEffect(() => {
    (async () => {
      try {
        const [saved, savedUser] = await Promise.all([
          getToken(),
          getCached<string>("current_user"),
        ]);
        if (typeof savedUser === "string" && savedUser.trim()) {
          setCurrentUser(savedUser.trim());
        }
        if (saved) {
          setToken(saved);
          // Precarga silenciosa en paralelo para despertar el servidor de inmediato
          const monthKey = getCurrentMonthKey();
          Promise.all([
            apiRequest(`/tasks?month=${monthKey}`, { method: "GET" }, saved).then((d) =>
              setCached(`tasks_${monthKey}`, d)
            ),
            apiRequest(`/habits/month?month=${monthKey}`, { method: "GET" }, saved).then((d) =>
              setCached(`habits_${monthKey}`, d)
            ),
            apiRequest("/notes", { method: "GET" }, saved).then((d) =>
              setCached("notes_all", d)
            ),
          ]).catch(() => {});
        }
      } finally {
        setCheckingSession(false);
      }
    })();
  }, []);

  const navigateToTab = (tab: TabKey) => {
    setActiveTab(tab);
    setVisitedTabs((prev) => (prev[tab] ? prev : { ...prev, [tab]: true }));
  };

  async function handleAuthSubmit() {
    const cleanUser = username.trim();
    if (!cleanUser || !password.trim()) {
      Alert.alert("Campos incompletos", "Introduce tu usuario y contraseña.");
      return;
    }

    setLoading(true);
    try {
      const endpoint = isRegisterMode ? "/auth/register" : "/auth/login";
      const data = await apiRequest(endpoint, {
        method: "POST",
        body: JSON.stringify({
          username: cleanUser,
          password,
        }),
      });

      const receivedToken = data?.token || data?.accessToken;
      if (!receivedToken) {
        throw new Error("El servidor no devolvió un token válido.");
      }

      const resolvedUser = String(data?.username || cleanUser).trim();
      await saveToken(receivedToken);
      await setCached("current_user", resolvedUser);
      setToken(receivedToken);
      setCurrentUser(resolvedUser);
      setPassword("");
      setActiveTab("home");
    } catch (err: any) {
      Alert.alert(
        isRegisterMode ? "Error al registrarse" : "Error al iniciar sesión",
        err?.message || "No se pudo conectar con el servidor."
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await clearToken();
    await setCached("current_user", "");
    clearMemoryCache();
    setToken(null);
    setCurrentUser("");
    setActiveTab("home");
    setVisitedTabs({ home: true, tasks: false, habits: false, notes: false });
  }

  if (checkingSession) {
    return (
      <SafeAreaView style={[styles.centered, { backgroundColor: colors.bg, paddingTop: topInset }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </SafeAreaView>
    );
  }

  if (token) {
    const displayName = currentUser.trim();
    const userInitial = displayName ? displayName.charAt(0).toUpperCase() : "H";

    const navItems: {
      id: TabKey;
      label: string;
      icon: IconName;
    }[] = [
      { id: "home", label: "Inicio", icon: "grid" },
      { id: "tasks", label: "Tareas", icon: "check-circle" },
      { id: "habits", label: "Hábitos", icon: "zap" },
      { id: "notes", label: "Notas", icon: "file-text" },
    ];

    return (
      <SafeAreaView style={[styles.appContainer, { backgroundColor: colors.bg }]}>
        <StatusBar style={darkMode ? "light" : "dark"} />

        <View
          style={[
            styles.topBar,
            {
              paddingTop: topInset,
              backgroundColor: colors.card,
              borderBottomColor: colors.border,
            },
          ]}
        >
          <View style={styles.brandRow}>
            <View style={[styles.logoBadge, { backgroundColor: colors.primary }]}>
              <Text style={styles.logoText}>{userInitial}</Text>
            </View>
            <View>
              <Text style={[styles.topTitle, { color: colors.text }]}>
                {displayName ? `Hola, ${displayName}` : "Hola"}
              </Text>
              <Text style={[styles.topSubtitle, { color: colors.textMuted }]}>
                Tu espacio personal
              </Text>
            </View>
          </View>

          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={toggleDarkMode}
              style={[styles.iconBtn, { backgroundColor: colors.pillBg }]}
              accessibilityLabel="Cambiar tema"
            >
              <AppIcon
                name={darkMode ? "sun" : "moon"}
                size={17}
                color={darkMode ? "#FBBF24" : colors.textSecondary}
              />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleLogout}
              style={[styles.iconBtn, { backgroundColor: colors.dangerSoft }]}
              accessibilityLabel="Cerrar sesión"
            >
              <AppIcon name="log-out" size={17} color={colors.danger} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.contentArea}>
          <View style={activeTab === "home" ? styles.visibleTab : styles.hiddenTab}>
            <HomeScreen
              token={token}
              username={currentUser}
              onNavigate={navigateToTab}
            />
          </View>

          {visitedTabs.tasks && (
            <View style={activeTab === "tasks" ? styles.visibleTab : styles.hiddenTab}>
              <TasksScreen token={token} />
            </View>
          )}

          {visitedTabs.habits && (
            <View style={activeTab === "habits" ? styles.visibleTab : styles.hiddenTab}>
              <HabitsScreen token={token} />
            </View>
          )}

          {visitedTabs.notes && (
            <View style={activeTab === "notes" ? styles.visibleTab : styles.hiddenTab}>
              <NotesScreen token={token} />
            </View>
          )}
        </View>

        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: colors.card,
              borderTopColor: colors.border,
            },
          ]}
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.bottomTab,
                  active && { backgroundColor: colors.primarySoft },
                ]}
                onPress={() => navigateToTab(item.id)}
              >
                <AppIcon
                  name={item.icon}
                  size={18}
                  color={active ? colors.primary : colors.textMuted}
                />
                <Text
                  style={[
                    styles.bottomLabel,
                    { color: active ? colors.primary : colors.textMuted },
                  ]}
                >
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg, paddingTop: topInset }]}>
      <StatusBar style={darkMode ? "light" : "dark"} />

      <TouchableOpacity
        onPress={toggleDarkMode}
        style={[
          styles.floatingThemeBtn,
          { backgroundColor: colors.card, borderColor: colors.border, top: topInset },
        ]}
      >
        <AppIcon
          name={darkMode ? "sun" : "moon"}
          size={18}
          color={darkMode ? "#FBBF24" : colors.textSecondary}
        />
      </TouchableOpacity>

      <View
        style={[
          styles.authCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View style={styles.authHeader}>
          <View style={[styles.authLogoBadge, { backgroundColor: colors.primary }]}>
            <Text style={styles.authLogoText}>F</Text>
          </View>
          <Text style={[styles.title, { color: colors.text }]}>FocusFlow</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            {isRegisterMode
              ? "Crea una cuenta nueva con tu usuario"
              : "Inicia sesión con tu nombre de usuario"}
          </Text>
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
          placeholder="Nombre de usuario"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
          value={username}
          onChangeText={setUsername}
        />

        <TextInput
          style={[
            styles.input,
            {
              backgroundColor: colors.inputBg,
              borderColor: colors.border,
              color: colors.text,
            },
          ]}
          placeholder="Contraseña"
          placeholderTextColor={colors.textMuted}
          secureTextEntry
          value={password}
          onChangeText={setPassword}
        />

        <TouchableOpacity
          style={[
            styles.button,
            { backgroundColor: colors.primary },
            loading && styles.buttonDisabled,
          ]}
          onPress={handleAuthSubmit}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>
              {isRegisterMode ? "Crear cuenta" : "Entrar"}
            </Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.switchModeBtn}
          onPress={() => setIsRegisterMode((prev) => !prev)}
        >
          <Text style={[styles.switchModeText, { color: colors.primary }]}>
            {isRegisterMode
              ? "¿Ya tienes cuenta? Inicia sesión"
              : "¿No tienes cuenta? Regístrate aquí"}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <MainApp />
    </ThemeProvider>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  appContainer: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
    borderBottomWidth: 1,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  logoBadge: {
    width: 34,
    height: 34,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  logoText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
  topTitle: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.3,
  },
  topSubtitle: {
    fontSize: 11,
    marginTop: 1,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  contentArea: {
    flex: 1,
  },
  visibleTab: {
    flex: 1,
  },
  hiddenTab: {
    display: "none",
  },
  bottomBar: {
    flexDirection: "row",
    gap: 6,
    borderTopWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: Platform.OS === "ios" ? 22 : 10,
  },
  bottomTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    borderRadius: 16,
  },
  bottomLabel: {
    fontSize: 10,
    fontWeight: "600",
    marginTop: 4,
  },
  container: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  floatingThemeBtn: {
    position: "absolute",
    right: 20,
    width: 40,
    height: 40,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  authCard: {
    borderRadius: 28,
    borderWidth: 1,
    padding: 24,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.04,
    shadowRadius: 20,
    elevation: 2,
  },
  authHeader: {
    alignItems: "center",
    marginBottom: 22,
  },
  authLogoBadge: {
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  authLogoText: {
    color: "#FFFFFF",
    fontSize: 20,
    fontWeight: "800",
  },
  title: {
    fontSize: 24,
    fontWeight: "700",
    letterSpacing: -0.4,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 13,
    textAlign: "center",
  },
  input: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    marginBottom: 12,
  },
  button: {
    paddingVertical: 14,
    borderRadius: 16,
    alignItems: "center",
    marginTop: 6,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "600",
  },
  switchModeBtn: {
    marginTop: 16,
    alignItems: "center",
    paddingVertical: 8,
  },
  switchModeText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
import React, { useEffect, useState, useRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Platform,
  Pressable,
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
import AppIcon from "./src/components/AppIcon";
import HomeScreen from "./src/screens/HomeScreen";
import TasksScreen from "./src/screens/TasksScreen";
import HabitsScreen from "./src/screens/HabitsScreen";
import NotesScreen from "./src/screens/NotesScreen";

type TabKey = "home" | "tasks" | "habits" | "notes";

function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function extractUsernameFromJwt(token: string | null): string {
  if (!token) return "";
  try {
    const parts = token.split(".");
    if (parts.length < 2) return "";
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
    let binary = "";
    for (let i = 0; i < padded.length; i += 4) {
      const c1 = chars.indexOf(padded[i]);
      const c2 = chars.indexOf(padded[i + 1]);
      const c3 = chars.indexOf(padded[i + 2]);
      const c4 = chars.indexOf(padded[i + 3]);
      if (c1 < 0 || c2 < 0) break;
      const n = (c1 << 18) | (c2 << 12) | ((c3 > 0 ? c3 : 0) << 6) | (c4 > 0 ? c4 : 0);
      binary += String.fromCharCode((n >> 16) & 255);
      if (padded[i + 2] !== "=" && c3 >= 0) binary += String.fromCharCode((n >> 8) & 255);
      if (padded[i + 3] !== "=" && c4 >= 0) binary += String.fromCharCode(n & 255);
    }
    const jsonStr = decodeURIComponent(
      binary
        .split("")
        .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
        .join("")
    );
    const payload = JSON.parse(jsonStr);
    const candidate =
      payload?.username ||
      payload?.user?.username ||
      payload?.name ||
      (typeof payload?.sub === "string" && !/^\d+$/.test(payload.sub) ? payload.sub : "");
    return typeof candidate === "string" ? candidate.trim() : "";
  } catch {
    return "";
  }
}

/** Iconos monocromos ultra-minimalistas para la barra inferior */
function MinimalTabIcon({ tab, color }: { tab: TabKey; color: string }) {
  if (tab === "home") {
    return (
      <View style={tabIconStyles.gridWrap}>
        <View style={tabIconStyles.gridRow}>
          <View style={[tabIconStyles.gridBox, { borderColor: color }]} />
          <View style={[tabIconStyles.gridBox, { borderColor: color }]} />
        </View>
        <View style={tabIconStyles.gridRow}>
          <View style={[tabIconStyles.gridBox, { borderColor: color }]} />
          <View style={[tabIconStyles.gridBox, { borderColor: color }]} />
        </View>
      </View>
    );
  }

  if (tab === "tasks") {
    return (
      <View style={[tabIconStyles.taskBox, { borderColor: color }]}>
        <View style={[tabIconStyles.checkShort, { backgroundColor: color }]} />
        <View style={[tabIconStyles.checkLong, { backgroundColor: color }]} />
      </View>
    );
  }

  if (tab === "habits") {
    return (
      <View style={[tabIconStyles.habitOuter, { borderColor: color }]}>
        <View style={[tabIconStyles.habitInner, { backgroundColor: color }]} />
      </View>
    );
  }

  return (
    <View style={[tabIconStyles.noteDoc, { borderColor: color }]}>
      <View style={[tabIconStyles.noteLine, { backgroundColor: color, width: 10 }]} />
      <View style={[tabIconStyles.noteLine, { backgroundColor: color, width: 7 }]} />
    </View>
  );
}

const tabIconStyles = StyleSheet.create({
  gridWrap: {
    width: 19,
    height: 19,
    justifyContent: "space-between",
    padding: 1,
  },
  gridRow: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  gridBox: {
    width: 7.2,
    height: 7.2,
    borderRadius: 2,
    borderWidth: 1.6,
  },
  taskBox: {
    width: 18,
    height: 18,
    borderRadius: 5,
    borderWidth: 1.6,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  checkShort: {
    position: "absolute",
    width: 4.5,
    height: 1.7,
    borderRadius: 1,
    left: 3.5,
    top: 8.5,
    transform: [{ rotate: "45deg" }],
  },
  checkLong: {
    position: "absolute",
    width: 8,
    height: 1.7,
    borderRadius: 1,
    right: 3,
    top: 7.3,
    transform: [{ rotate: "-45deg" }],
  },
  habitOuter: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.6,
    alignItems: "center",
    justifyContent: "center",
  },
  habitInner: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  noteDoc: {
    width: 16,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.6,
    paddingHorizontal: 2.5,
    justifyContent: "center",
    gap: 3,
  },
  noteLine: {
    height: 1.6,
    borderRadius: 1,
  },
});

function WelcomeSplash({
  username,
  onFinish,
}: {
  username: string;
  onFinish: () => void;
}) {
  const { darkMode, colors } = useTheme();
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(12)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 420,
        useNativeDriver: true,
      }),
      Animated.timing(translateY, {
        toValue: 0,
        duration: 420,
        useNativeDriver: true,
      }),
    ]).start();

    const timer = setTimeout(() => {
      onFinish();
    }, 1800);

    return () => clearTimeout(timer);
  }, [onFinish, opacity, translateY]);

  return (
    <SafeAreaView style={[styles.welcomeContainer, { backgroundColor: colors.bg }]}>
      <StatusBar style={darkMode ? "light" : "dark"} />
      <Pressable style={styles.welcomePressArea} onPress={onFinish}>
        <Animated.View
          style={[
            styles.welcomeContent,
            {
              opacity,
              transform: [{ translateY }],
            },
          ]}
        >
          <View style={[styles.welcomeLogo, { backgroundColor: colors.primary }]}>
            <Text style={styles.welcomeLogoText}>A</Text>
          </View>

          <Text style={[styles.welcomeKicker, { color: colors.textMuted }]}>
            AGENDA PERSONAL
          </Text>
          <Text style={[styles.welcomeGreeting, { color: colors.textSecondary }]}>
            Bienvenido,
          </Text>
          <Text style={[styles.welcomeUser, { color: colors.text }]}>
            {username || "Usuario"}
          </Text>

          <View
            style={[
              styles.welcomePill,
              {
                backgroundColor: colors.primarySoft,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <Text style={[styles.welcomePillText, { color: colors.primary }]}>
              Preparando tu día...
            </Text>
          </View>
        </Animated.View>
      </Pressable>
    </SafeAreaView>
  );
}

function MainApp() {
  const { darkMode, toggleDarkMode, colors } = useTheme();

  const [checkingSession, setCheckingSession] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [showWelcome, setShowWelcome] = useState(true);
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

        const resolvedFromStorage =
          typeof savedUser === "string" && savedUser.trim() ? savedUser.trim() : "";
        const resolvedFromToken = extractUsernameFromJwt(saved);
        const finalUser = resolvedFromStorage || resolvedFromToken;

        if (finalUser) {
          setCurrentUser(finalUser);
          if (!resolvedFromStorage) {
            setCached("current_user", finalUser);
          }
        }

        if (saved) {
          setToken(saved);
          setShowWelcome(true);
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

      const resolvedUser = String(
        data?.username || extractUsernameFromJwt(receivedToken) || cleanUser
      ).trim();

      await saveToken(receivedToken);
      await setCached("current_user", resolvedUser);
      setCurrentUser(resolvedUser);
      setShowWelcome(true);
      setToken(receivedToken);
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
    setShowWelcome(true);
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
    const displayName = (currentUser || extractUsernameFromJwt(token)).trim();

    if (showWelcome) {
      return (
        <WelcomeSplash
          username={displayName}
          onFinish={() => setShowWelcome(false)}
        />
      );
    }

    const navItems: {
      id: TabKey;
      label: string;
    }[] = [
      { id: "home", label: "Inicio" },
      { id: "tasks", label: "Tareas" },
      { id: "habits", label: "Hábitos" },
      { id: "notes", label: "Notas" },
    ];

    return (
      <SafeAreaView style={[styles.appContainer, { backgroundColor: colors.bg }]}>
        <StatusBar style={darkMode ? "light" : "dark"} />

        {/* Cabecera de marca */}
        <View
          style={[
            styles.topBar,
            {
              paddingTop: topInset,
              backgroundColor: colors.bg,
              borderBottomColor: colors.borderSubtle,
            },
          ]}
        >
          <View style={styles.brandRow}>
            <View style={[styles.brandMark, { backgroundColor: colors.primary }]}>
              <Text style={styles.brandMarkText}>A</Text>
            </View>
            <View style={styles.brandCopy}>
              <Text style={[styles.topTitle, { color: colors.text }]}>Agenda</Text>
              <Text style={[styles.topSubtitle, { color: colors.textMuted }]} numberOfLines={1}>
                {displayName ? `Hola, ${displayName}` : "Tu espacio personal"}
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
                size={16}
                color={darkMode ? "#F59E0B" : colors.textSecondary}
              />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleLogout}
              style={[styles.iconBtn, { backgroundColor: colors.pillBg }]}
              accessibilityLabel="Cerrar sesión"
            >
              <AppIcon name="log-out" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        </View>

        <View style={styles.contentArea}>
          <View style={activeTab === "home" ? styles.visibleTab : styles.hiddenTab}>
            <HomeScreen
              token={token}
              username={displayName}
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

        {/* Barra inferior minimalista monocroma */}
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: colors.card,
              borderTopColor: colors.borderSubtle,
            },
          ]}
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            const itemColor = active ? colors.primary : colors.textMuted;
            return (
              <TouchableOpacity
                key={item.id}
                style={[
                  styles.bottomTab,
                  active && { backgroundColor: colors.primarySoft },
                ]}
                onPress={() => navigateToTab(item.id)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={item.label}
              >
                <MinimalTabIcon tab={item.id} color={itemColor} />
                <Text
                  style={[
                    styles.bottomLabel,
                    {
                      color: itemColor,
                      fontWeight: active ? "600" : "500",
                    },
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
          { backgroundColor: colors.card, top: topInset },
        ]}
      >
        <AppIcon
          name={darkMode ? "sun" : "moon"}
          size={17}
          color={darkMode ? "#F59E0B" : colors.textSecondary}
        />
      </TouchableOpacity>

      <View style={styles.authWrap}>
        <View style={styles.authHeader}>
          <View style={[styles.authLogoBadge, { backgroundColor: colors.primary }]}>
            <MinimalTabIcon tab="notes" color="#FFFFFF" />
          </View>
          <Text style={[styles.title, { color: colors.text }]}>Agenda</Text>
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>
            {isRegisterMode
              ? "Crea tu cuenta personal"
              : "Inicia sesión para continuar"}
          </Text>
        </View>

        <View
          style={[
            styles.authCard,
            {
              backgroundColor: colors.card,
              borderColor: darkMode ? colors.borderSubtle : "transparent",
            },
          ]}
        >
          <TextInput
            style={[
              styles.input,
              {
                backgroundColor: colors.inputBg,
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
                {isRegisterMode ? "Crear cuenta" : "Continuar"}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.switchModeBtn}
          onPress={() => setIsRegisterMode((prev) => !prev)}
        >
          <Text style={[styles.switchModeText, { color: colors.primary }]}>
            {isRegisterMode
              ? "¿Ya tienes cuenta? Inicia sesión"
              : "¿No tienes cuenta? Regístrate"}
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
  welcomeContainer: {
    flex: 1,
  },
  welcomePressArea: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  welcomeContent: {
    alignItems: "center",
  },
  welcomeLogo: {
    width: 68,
    height: 68,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 22,
    shadowColor: "#4F5BD5",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 18,
    elevation: 6,
  },
  welcomeLogoText: {
    color: "#FFFFFF",
    fontSize: 30,
    fontWeight: "800",
  },
  welcomeKicker: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 1.8,
    marginBottom: 8,
  },
  welcomeGreeting: {
    fontSize: 24,
    fontWeight: "500",
    letterSpacing: -0.4,
  },
  welcomeUser: {
    fontSize: 32,
    fontWeight: "800",
    letterSpacing: -0.7,
    marginTop: 2,
    textAlign: "center",
  },
  welcomePill: {
    marginTop: 26,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  welcomePillText: {
    fontSize: 12,
    fontWeight: "600",
  },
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
    paddingHorizontal: 20,
    paddingBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  brandRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    marginRight: 12,
  },
  brandMark: {
    width: 38,
    height: 38,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  brandMarkText: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "700",
  },
  brandCopy: {
    flex: 1,
  },
  topTitle: {
    fontSize: 16,
    fontWeight: "700",
    letterSpacing: -0.4,
    lineHeight: 20,
  },
  topSubtitle: {
    fontSize: 11,
    marginTop: 1,
    flexShrink: 1,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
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
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingTop: 7,
    paddingBottom: Platform.OS === "ios" ? 22 : 10,
    gap: 5,
  },
  bottomTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    borderRadius: 15,
  },
  bottomLabel: {
    fontSize: 11,
    marginTop: 4,
    letterSpacing: -0.1,
  },
  container: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  floatingThemeBtn: {
    position: "absolute",
    right: 20,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  authWrap: {
    width: "100%",
  },
  authHeader: {
    alignItems: "center",
    marginBottom: 24,
  },
  authLogoBadge: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  title: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.6,
    marginBottom: 4,
  },
  subtitle: {
    fontSize: 14,
    textAlign: "center",
  },
  authCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 20,
    shadowColor: "#0F172A",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 1,
  },
  input: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    marginBottom: 12,
  },
  button: {
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: "center",
    marginTop: 4,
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
    marginTop: 18,
    alignItems: "center",
    paddingVertical: 8,
  },
  switchModeText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
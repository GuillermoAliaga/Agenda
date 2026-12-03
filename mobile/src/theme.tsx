import React, { createContext, useContext, useEffect, useState } from "react";
import * as SecureStore from "expo-secure-store";

const THEME_KEY = "focusflow_theme";

export interface ThemeColors {
  bg: string;
  card: string;
  cardSubtle: string;
  inputBg: string;
  border: string;
  borderSubtle: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primarySoft: string;
  primaryText: string;
  exam: string;
  examSoft: string;
  emerald: string;
  emeraldSoft: string;
  amber: string;
  amberSoft: string;
  danger: string;
  dangerSoft: string;
  pillBg: string;
}

export const LIGHT_COLORS: ThemeColors = {
  bg: "#F5F6F8",
  card: "#FFFFFF",
  cardSubtle: "#F8F9FB",
  inputBg: "#EFEFF3",
  border: "#E2E5EB",
  borderSubtle: "#ECEEF2",
  text: "#111827",
  textSecondary: "#4B5563",
  textMuted: "#8E95A2",
  primary: "#1E64D8",
  primarySoft: "#EBF2FE",
  primaryText: "#174EA6",
  exam: "#7C3AED",
  examSoft: "#F3E8FF",
  emerald: "#16A34A",
  emeraldSoft: "#EAF7EE",
  amber: "#C27803",
  amberSoft: "#FEF6E7",
  danger: "#DC2626",
  dangerSoft: "#FEECEC",
  pillBg: "#ECEEF2",
};

export const DARK_COLORS: ThemeColors = {
  bg: "#111317",
  card: "#1A1D23",
  cardSubtle: "#21252D",
  inputBg: "#21252D",
  border: "#2C313C",
  borderSubtle: "#242832",
  text: "#F3F4F6",
  textSecondary: "#9CA3AF",
  textMuted: "#6B7280",
  primary: "#4B8BF5",
  primarySoft: "#1C2A44",
  primaryText: "#93C5FD",
  exam: "#A78BFA",
  examSoft: "#281D45",
  emerald: "#22C55E",
  emeraldSoft: "#152E22",
  amber: "#F59E0B",
  amberSoft: "#332512",
  danger: "#F87171",
  dangerSoft: "#351A1D",
  pillBg: "#242832",
};

interface ThemeContextValue {
  darkMode: boolean;
  toggleDarkMode: () => void;
  colors: ThemeColors;
}

const ThemeContext = createContext<ThemeContextValue>({
  darkMode: false,
  toggleDarkMode: () => {},
  colors: LIGHT_COLORS,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const saved = await SecureStore.getItemAsync(THEME_KEY);
        if (saved === "dark") setDarkMode(true);
      } catch {
        // Ignorar si aún no hay preferencia guardada
      }
    })();
  }, []);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      SecureStore.setItemAsync(THEME_KEY, next ? "dark" : "light").catch(() => {});
      return next;
    });
  };

  return (
    <ThemeContext.Provider
      value={{
        darkMode,
        toggleDarkMode,
        colors: darkMode ? DARK_COLORS : LIGHT_COLORS,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
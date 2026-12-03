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
  emerald: string;
  emeraldSoft: string;
  amber: string;
  amberSoft: string;
  danger: string;
  dangerSoft: string;
  pillBg: string;
}

export const LIGHT_COLORS: ThemeColors = {
  bg: "#F6F7FB",
  card: "#FFFFFF",
  cardSubtle: "#FAFAFA",
  inputBg: "#FAFAFA",
  border: "#E4E4E7",
  borderSubtle: "#F4F4F5",
  text: "#18181B",
  textSecondary: "#52525B",
  textMuted: "#71717A",
  primary: "#2563EB",
  primarySoft: "#EFF6FF",
  primaryText: "#1D4ED8",
  emerald: "#10B981",
  emeraldSoft: "#ECFDF5",
  amber: "#D97706",
  amberSoft: "#FFFBEB",
  danger: "#EF4444",
  dangerSoft: "#FEF2F2",
  pillBg: "#F4F4F5",
};

export const DARK_COLORS: ThemeColors = {
  bg: "#09090D",
  card: "#141419",
  cardSubtle: "#0E0E13",
  inputBg: "#0E0E13",
  border: "#27272A",
  borderSubtle: "#1F1F24",
  text: "#FAFAFA",
  textSecondary: "#A1A1AA",
  textMuted: "#71717A",
  primary: "#3B82F6",
  primarySoft: "#172554",
  primaryText: "#93C5FD",
  emerald: "#10B981",
  emeraldSoft: "#064E3B",
  amber: "#FBBF24",
  amberSoft: "#451A03",
  danger: "#F87171",
  dangerSoft: "#450A0A",
  pillBg: "#1F1F24",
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
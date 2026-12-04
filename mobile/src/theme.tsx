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
  bg: "#FFFFFF",
  card: "#FFFFFF",
  cardSubtle: "#F8F9FB",
  inputBg: "#F3F4F8",
  border: "#E4E6EF",
  borderSubtle: "#E4E6EF",
  text: "#15172B",
  textSecondary: "#5B6075",
  textMuted: "#8E95A5",
  primary: "#4F5BD5",
  primarySoft: "#EEF0FF",
  primaryText: "#4F5BD5",
  exam: "#7C3AED",
  examSoft: "#F3E8FF",
  emerald: "#16A34A",
  emeraldSoft: "#EAF7EE",
  amber: "#C27803",
  amberSoft: "#FEF6E7",
  danger: "#DC2626",
  dangerSoft: "#FEECEC",
  pillBg: "#F3F4F8",
};

export const DARK_COLORS: ThemeColors = {
  bg: "#11121A",
  card: "#1A1B27",
  cardSubtle: "#222331",
  inputBg: "#222331",
  border: "#34364A",
  borderSubtle: "#2B2D3F",
  text: "#F4F4FA",
  textSecondary: "#B0B2C4",
  textMuted: "#85889D",
  primary: "#8790FF",
  primarySoft: "#292B4A",
  primaryText: "#AEB4FF",
  exam: "#A78BFA",
  examSoft: "#281D45",
  emerald: "#22C55E",
  emeraldSoft: "#152E22",
  amber: "#F59E0B",
  amberSoft: "#332512",
  danger: "#F87171",
  dangerSoft: "#351A1D",
  pillBg: "#292B3A",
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
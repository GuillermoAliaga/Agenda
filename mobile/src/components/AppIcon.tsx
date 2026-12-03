import React from "react";
import { StyleSheet, Text, View } from "react-native";

export type IconName =
  | "grid"
  | "check-circle"
  | "zap"
  | "file-text"
  | "sun"
  | "moon"
  | "log-out"
  | "chevron-down"
  | "x";

type Props = {
  name: IconName;
  size?: number;
  color?: string;
};

export default function AppIcon({ name, size = 18, color = "#18181B" }: Props) {
  if (name === "grid") {
    const box = Math.max(5, Math.floor((size - 4) / 2));
    return (
      <View style={[styles.gridWrap, { width: size, height: size }]}>
        <View style={[styles.gridCell, { width: box, height: box, borderColor: color }]} />
        <View style={[styles.gridCell, { width: box, height: box, borderColor: color }]} />
        <View style={[styles.gridCell, { width: box, height: box, borderColor: color }]} />
        <View style={[styles.gridCell, { width: box, height: box, borderColor: color }]} />
      </View>
    );
  }

  if (name === "file-text") {
    return (
      <View
        style={[
          styles.docBox,
          { width: size * 0.85, height: size, borderColor: color },
        ]}
      >
        <View style={[styles.docLine, { backgroundColor: color }]} />
        <View style={[styles.docLineShort, { backgroundColor: color }]} />
      </View>
    );
  }

  if (name === "check-circle") {
    return (
      <View
        style={[
          styles.circleBox,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderColor: color,
          },
        ]}
      >
        <Text style={{ color, fontSize: size * 0.62, fontWeight: "800", lineHeight: size * 0.72 }}>
          ✓
        </Text>
      </View>
    );
  }

  const symbolMap: Record<Exclude<IconName, "grid" | "file-text" | "check-circle">, string> = {
    zap: "⚡",
    sun: "☀",
    moon: "☾",
    "log-out": "↪",
    "chevron-down": "▾",
    x: "✕",
  };

  return (
    <Text
      style={{
        color,
        fontSize: size * 0.9,
        fontWeight: "700",
        lineHeight: size + 2,
        textAlign: "center",
      }}
    >
      {symbolMap[name]}
    </Text>
  );
}

const styles = StyleSheet.create({
  gridWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignContent: "space-between",
  },
  gridCell: {
    borderWidth: 1.7,
    borderRadius: 2.5,
  },
  docBox: {
    borderWidth: 1.7,
    borderRadius: 3.5,
    paddingHorizontal: 2.5,
    justifyContent: "center",
    gap: 2.5,
  },
  docLine: {
    height: 1.6,
    width: "100%",
    borderRadius: 1,
  },
  docLineShort: {
    height: 1.6,
    width: "65%",
    borderRadius: 1,
  },
  circleBox: {
    borderWidth: 1.7,
    alignItems: "center",
    justifyContent: "center",
  },
});
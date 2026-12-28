import { ShieldAlert, Sparkles } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Spinner3D } from "@/components/feedback/spinner-3d";
import { Gradient3D } from "@/components/surface/gradient-3d";
import { haptic } from "@/lib/interaction/haptics";

export const BLUESKY_BLUE = "#0866df";

// Web: `bg-linear-to-b from-[#159dff] via-[#0980fa] to-[#0866df]` with a 2px
// white edge and the inset lip plus the blue drop shadow.
const CARD_GRADIENT = ["#159dff", "#0980fa", "#0866df"] as const;
const connectionShadows = (color: string) =>
  `0 0 0 2px rgba(255,255,255,0.8), inset 0 0 0 1.5px rgba(255,255,255,0.45), inset 0 2px 4px rgba(255,255,255,0.55), 0 4px 20px -2px rgba(${color},0.35)`;

// `.btn-3d-white` from packages/ui/styles/globals.css.
export const WHITE_BUTTON = {
  colors: ["#ffffff", "#eaf2fd"] as const,
  pressedColors: ["#e2edfd", "#d5e5fc"] as const,
  pressedShadows:
    "inset 0 0 0 1px rgba(255,255,255,0.7), inset 0 1px 2px rgba(0,0,0,0.1), 0 0 0 1px rgba(7,88,191,0.25), 0 1px 2px rgba(0,0,0,0.08)",
  shadows:
    "inset 0 0 0 1px rgba(255,255,255,0.95), inset 0 1.5px 2px #ffffff, 0 0 0 1px rgba(7,88,191,0.25), 0 1px 2px rgba(0,0,0,0.12), 0 3px 8px rgba(0,50,150,0.22)",
  text: BLUESKY_BLUE,
};

// `.btn-3d-bluesky`.
export const BLUE_BUTTON = {
  colors: ["#159dff", "#0866df"] as const,
  pressedColors: ["#0b8cf0", "#0758bf"] as const,
  pressedShadows:
    "inset 0 0 0 1px rgb(255 255 255 / 20%), inset 0 1px 2px rgba(0,0,0,0.15), 0 0 0 1px #0758bf",
  shadows:
    "inset 0 0 0 1px rgb(255 255 255 / 28%), inset 0 1.5px 2px rgb(255 255 255 / 50%), 0 0 0 1px #0758bf, 0 1px 1px rgb(255 255 255 / 45%), 0 4px 10px -3px rgb(0 70 180 / 35%)",
  text: "#ffffff",
};

// `.btn-3d-danger`, the light recipe: the card is always blue, so the button
// keeps its light face in both themes, like web.
export const DANGER_BUTTON = {
  colors: ["#ffe3e3", "#ffcaca"] as const,
  pressedColors: ["#ffd5d5", "#ffb3b3"] as const,
  pressedShadows:
    "inset 0 1px 2px rgba(0,0,0,0.12), 0 0 0 1px rgba(185,28,28,0.3)",
  shadows:
    "inset 0 0 0 1px rgba(255,255,255,0.7), inset 0 1.5px 2px rgba(255,255,255,0.9), 0 0 0 1px rgba(185,28,28,0.28), 0 1px 2px rgba(0,0,0,0.1)",
  text: "#b91c1c",
};

// shadcn's `secondary` Button: a flat light gray face with dark text.
export const SECONDARY_BUTTON = {
  colors: ["#f4f4f5", "#f4f4f5"] as const,
  pressedColors: ["#e4e4e7", "#e4e4e7"] as const,
  pressedShadows: "0 0 0 0 transparent",
  shadows: "0 1px 2px rgba(0,0,0,0.05)",
  text: "#18181b",
};

export function CardButton({
  disabled,
  height = 36,
  icon,
  label,
  loading,
  onPress,
  paddingHorizontal = 16,
  radius = 12,
  recipe,
  textSize = 12,
}: {
  disabled?: boolean;
  height?: number;
  icon?: ReactNode;
  label: string;
  loading?: boolean;
  onPress: () => void;
  paddingHorizontal?: number;
  radius?: number;
  recipe: {
    colors: readonly [string, string, ...string[]];
    pressedColors: readonly [string, string, ...string[]];
    pressedShadows: string;
    shadows: string;
    text: string;
  };
  textSize?: number;
}) {
  const gated = Boolean(disabled) || Boolean(loading);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: gated }}
      disabled={gated}
      onPress={() => {
        haptic();
        onPress();
      }}
      style={gated ? styles.gated : null}
    >
      {({ pressed }) => (
        <Gradient3D
          colors={pressed && !gated ? recipe.pressedColors : recipe.colors}
          radius={radius}
          shadows={pressed && !gated ? recipe.pressedShadows : recipe.shadows}
          style={[
            styles.cardButton,
            { height, paddingHorizontal },
            pressed && !gated ? styles.pressed : null,
          ]}
        >
          {loading ? <Spinner3D color={recipe.text} size={24} /> : icon}
          <Text
            style={[
              styles.cardButtonText,
              { color: recipe.text, fontSize: textSize },
            ]}
          >
            {label}
          </Text>
        </Gradient3D>
      )}
    </Pressable>
  );
}

export function ConnectionCard({
  children,
  icon,
  provider,
  description,
  connectionStatus,
  isConnected,
  emailVerified,
}: {
  children: ReactNode;
  icon: ReactNode;
  provider: "Bluesky" | "Mastodon";
  description: string;
  connectionStatus: string;
  isConnected: boolean;
  emailVerified: boolean;
}) {
  return (
    <Gradient3D
      colors={
        provider === "Bluesky"
          ? CARD_GRADIENT
          : ["#7775ff", "#6354ee", "#563acc"]
      }
      radius={16}
      shadows={connectionShadows(
        provider === "Bluesky" ? "8,102,223" : "86,58,204"
      )}
      style={styles.card}
    >
      {/* Header row: tile, title + chip + copy, status pill. */}
      <View style={styles.headerRow}>
        <View style={styles.headerLead}>
          <View style={styles.iconTile}>{icon}</View>
          <View style={styles.headerCopy}>
            <View style={styles.titleRow}>
              <Text style={styles.title}>{provider} Connection</Text>
              {isConnected ? (
                <View style={styles.linkedChip}>
                  <Sparkles color="#ffffff" size={12} />
                  <Text style={styles.linkedChipText}>Linked</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.subtitle}>{description}</Text>
          </View>
        </View>
        <View
          style={[
            styles.statusPill,
            isConnected ? styles.statusPillOn : styles.statusPillOff,
          ]}
        >
          <Text
            style={[
              styles.statusText,
              { color: isConnected ? "#ffffff" : "rgba(255,255,255,0.8)" },
            ]}
          >
            {connectionStatus}
          </Text>
        </View>
      </View>

      {emailVerified ? null : (
        <View style={styles.notice}>
          <ShieldAlert color="#fcd34d" size={16} />
          <Text style={styles.noticeText}>
            You must verify your email address on asocialmedia before connecting
            an external federated account.
          </Text>
        </View>
      )}

      {children}
    </Gradient3D>
  );
}

export const styles = StyleSheet.create({
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: { gap: 20, padding: 20 },
  cardButton: {
    alignItems: "center",
    flexDirection: "row",
    gap: 6,
    justifyContent: "center",
  },
  cardButtonText: { fontFamily: "SofiaProBold" },
  dialogActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    justifyContent: "flex-end",
    marginTop: 8,
  },
  dialogBody: { gap: 12 },
  dialogCopy: { fontFamily: "SofiaProReg", fontSize: 12, lineHeight: 18 },
  dialogHint: { fontFamily: "SofiaProReg", fontSize: 11, marginTop: -6 },
  followsRow: {
    alignSelf: "stretch",
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    borderTopColor: "rgba(255,255,255,0.2)",
    borderTopWidth: 1,
    marginBottom: -20,
    marginHorizontal: -20,
    overflow: "hidden",
  },
  footer: {
    borderTopColor: "rgba(255,255,255,0.2)",
    borderTopWidth: 1,
    gap: 16,
    paddingTop: 16,
  },
  gated: { opacity: 0.5 },
  headerCopy: { flex: 1, minWidth: 0 },
  headerLead: {
    alignItems: "center",
    flex: 1,
    flexDirection: "row",
    gap: 14,
    minWidth: 0,
  },
  headerRow: {
    alignItems: "flex-start",
    flexDirection: "row",
    gap: 16,
    justifyContent: "space-between",
  },
  iconTile: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.2)",
    borderColor: "rgba(255,255,255,0.5)",
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
    boxShadow: "inset 0 1px 2px rgba(255,255,255,0.6)",
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  linkedAccountLabel: {
    color: "rgba(255,255,255,0.75)",
    fontFamily: "SofiaProBold",
    fontSize: 12,
    letterSpacing: 0.6,
  },
  linkedAccountValue: {
    color: "#ffffff",
    fontFamily: "monospace",
    fontSize: 16,
    fontWeight: "700",
  },
  linkedChip: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.2)",
    borderColor: "rgba(255,255,255,0.4)",
    borderRadius: 9999,
    borderWidth: 1,
    flexDirection: "row",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  linkedChipText: {
    color: "#ffffff",
    fontFamily: "SofiaProBold",
    fontSize: 12,
  },
  notice: {
    alignItems: "flex-start",
    backgroundColor: "rgba(0,0,0,0.15)",
    borderColor: "rgba(255,255,255,0.3)",
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 10,
    padding: 12,
  },
  noticeText: {
    color: "rgba(255,255,255,0.95)",
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 17,
  },
  pitch: {
    color: "rgba(255,255,255,0.85)",
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 19,
  },
  pressed: { transform: [{ translateY: 1 }] },
  retryText: { color: "#ffffff", fontFamily: "SofiaProBold", fontSize: 12 },
  statusPill: {
    borderRadius: 9999,
    borderWidth: 1,
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillOff: {
    backgroundColor: "rgba(255,255,255,0.1)",
    borderColor: "rgba(255,255,255,0.3)",
  },
  statusPillOn: {
    backgroundColor: "rgba(255,255,255,0.25)",
    borderColor: "rgba(255,255,255,0.6)",
    boxShadow: "inset 0 1px 1px rgba(255,255,255,0.4)",
  },
  statusText: { fontFamily: "SofiaProBold", fontSize: 12 },
  subtitle: {
    color: "rgba(255,255,255,0.85)",
    fontFamily: "SofiaProReg",
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  title: { color: "#ffffff", fontFamily: "SofiaProBold", fontSize: 16 },
  titleRow: {
    alignItems: "center",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
});

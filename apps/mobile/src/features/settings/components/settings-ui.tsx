import { ChevronRight } from "lucide-react-native";
// The settings chrome, ported 1:1 from web's
// `components/settings/settings-section-card.tsx` plus the tab strip, inputs,
// buttons, switch and icon button the account/profile/security tabs share.
//
// Every raised surface uses the same 3D dual-border construction the rest of
// the app uses (hairline outer edge + bright inner lip on a surface one step
// above the page), so the settings cards, subcards and chips read as one
// family with the feed and profile surfaces.
import type { ComponentType, ReactNode } from "react";
import { useState } from "react";
import type { GestureResponderEvent } from "react-native";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  withTiming,
  ReduceMotion,
} from "react-native-reanimated";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { IconButton3D } from "@/components/surface/icon-button-3d";
import {
  blueskySurfaceShadows,
  BTN_ON_DANGER,
  BTN_ON_GOOGLE,
  BTN_ON_REDDIT,
  btnGray,
  btnSurface,
  ORANGE_GRADIENT,
  ORANGE_PRESSED_GRADIENT,
  premiumInput,
  themeText,
  well3d,
} from "@/components/surface/recipes";
import { haptic } from "@/lib/interaction/haptics";
import {
  BTN_3D_DANGER_PRESSED_SHADOWS,
  BTN_3D_DANGER_PRESSED_SHADOWS_DARK,
  BTN_3D_DANGER_SHADOWS,
  BTN_3D_DANGER_SHADOWS_DARK,
  LOGIN_BUTTON_PRESSED_SHADOWS,
  LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT,
  LOGIN_BUTTON_SHADOWS,
  LOGIN_BUTTON_SHADOWS_LIGHT,
  SURFACE_SHADOWS,
  SURFACE_SHADOWS_DARK,
  SWITCH_TRACK_SHADOWS,
  SWITCH_TRACK_SHADOWS_LIGHT,
  useAppTheme,
} from "@/theme";

type IconComponent = ComponentType<{ color?: string; size?: number }>;

// Web's `ORANGE_GRADIENT_CLASS`: the brand tile every section and card head
// wears, so one orange appears across the whole screen.
const ORANGE_TILE_GRADIENT = ORANGE_GRADIENT;

export function SettingsDialogIcon({ icon: Icon }: { icon: IconComponent }) {
  const { isDark } = useAppTheme();
  return (
    <Gradient3D
      colors={ORANGE_TILE_GRADIENT}
      radius={8}
      shadows={isDark ? LOGIN_BUTTON_SHADOWS : LOGIN_BUTTON_SHADOWS_LIGHT}
      style={{ height: 32, width: 32 }}
    >
      <Icon color="#ffffff" size={16} />
    </Gradient3D>
  );
}

// Web's `SettingsSectionHeader`: the orange tile plus title and description.
export function SettingsSectionHeader({
  description,
  icon: Icon,
  title,
}: {
  description: string;
  icon: IconComponent;
  title: string;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  return (
    <View style={styles.sectionHeader}>
      <Gradient3D
        colors={ORANGE_TILE_GRADIENT}
        radius={12}
        shadows={
          isDark
            ? "inset 0 0 0 1px rgba(255,255,255,0.25), inset 0 1.5px 2px rgba(255,255,255,0.5), 0 0 0 1px rgba(170,60,0,0.95), 0 1px 1px rgba(255,255,255,0.4), 0 3px 5px rgba(0,0,0,0.12)"
            : "inset 0 0 0 1px rgba(255,255,255,0.5), inset 0 1.5px 2px rgba(255,255,255,0.65), 0 0 0 1px rgba(230,85,0,0.32), 0 1px 2px rgba(190,75,0,0.24), 0 3px 7px -2px rgba(190,75,0,0.26)"
        }
        style={styles.sectionHeaderTile}
      >
        <Icon color="#ffffff" size={20} />
      </Gradient3D>
      <View style={styles.minWidthZero}>
        <Text
          accessibilityRole="header"
          style={[styles.sectionHeaderTitle, { color: text.foreground }]}
        >
          {title}
        </Text>
        <Text style={[styles.sectionHeaderDesc, { color: text.muted }]}>
          {description}
        </Text>
      </View>
    </View>
  );
}

// Web's `SettingsCard`: the raised surface every control group lives in.
export function SettingsCard({
  children,
  padded = true,
  style,
}: {
  children: ReactNode;
  padded?: boolean;
  style?: object;
}) {
  const { isDark, theme } = useAppTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.cardBg,
          borderColor: theme.cardBorder,
          boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
        },
        padded ? styles.cardPadded : null,
        style,
      ]}
    >
      {children}
    </View>
  );
}

// Web's `SETTINGS_SUBCARD_CLASS`: tonal elevation for a row inside a card.
export function SettingsSubcard({
  children,
  style,
}: {
  children: ReactNode;
  style?: object;
}) {
  const { isDark, theme } = useAppTheme();
  return (
    <View
      style={[
        styles.subcard,
        {
          backgroundColor: theme.cardBg,
          borderColor: theme.cardBorder,
          boxShadow: isDark ? SURFACE_SHADOWS_DARK : SURFACE_SHADOWS,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

// Web's `.well-3d`: recessed dual-border well for previews inside a card.
export function SettingsWell({
  children,
  style,
}: {
  children: ReactNode;
  style?: object;
}) {
  const { isDark } = useAppTheme();
  const well = well3d(isDark);
  return (
    <View
      style={[
        styles.subcard,
        {
          backgroundColor: well.background,
          borderColor: well.border,
          boxShadow: well.shadows,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

// Web's `SettingsCardHeading`: the smaller orange mark, title and trailing row.
export function SettingsCardHeading({
  description,
  icon: Icon,
  title,
}: {
  description: string;
  icon: IconComponent;
  title: string;
}) {
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  return (
    <View style={styles.cardHeading}>
      <Gradient3D
        colors={ORANGE_TILE_GRADIENT}
        radius={8}
        shadows={
          isDark
            ? "inset 0 0 0 1px rgba(255,255,255,0.25), inset 0 1.5px 2px rgba(255,255,255,0.5), 0 0 0 1px rgba(170,60,0,0.95), 0 1px 1px rgba(255,255,255,0.4), 0 3px 5px rgba(0,0,0,0.12)"
            : "inset 0 0 0 1px rgba(255,255,255,0.5), inset 0 1.5px 2px rgba(255,255,255,0.65), 0 0 0 1px rgba(230,85,0,0.32), 0 1px 2px rgba(190,75,0,0.24), 0 3px 7px -2px rgba(190,75,0,0.26)"
        }
        style={styles.cardHeadingTile}
      >
        <Icon color="#ffffff" size={14} />
      </Gradient3D>
      <View style={styles.minWidthZero}>
        <Text
          accessibilityRole="header"
          style={[styles.cardHeadingTitle, { color: text.foreground }]}
        >
          {title}
        </Text>
        <Text style={[styles.cardHeadingDesc, { color: text.muted }]}>
          {description}
        </Text>
      </View>
    </View>
  );
}

// Web's `SettingsStatusChip`: a tonal state marker. The on state keeps the
// brand orange as a deep light-mode tint / light dark-mode tint so the 12px
// label clears AA; off is a quiet muted step.
export function SettingsStatusChip({
  label,
  on,
}: {
  label: string;
  on: boolean;
}) {
  const { isDark } = useAppTheme();
  return (
    <View
      style={[styles.chip, { backgroundColor: chipBackground(on, isDark) }]}
    >
      <Text style={[styles.chipText, { color: chipText(on, isDark) }]}>
        {label}
      </Text>
    </View>
  );
}

function chipBackground(on: boolean, isDark: boolean): string {
  if (on) {
    return isDark ? "rgba(255, 149, 0, 0.2)" : "rgba(255, 149, 0, 0.12)";
  }
  return isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.06)";
}

function chipText(on: boolean, isDark: boolean): string {
  if (!on) {
    return themeText(isDark).muted;
  }
  return isDark ? "#ffbe99" : "#7a2e00";
}

export type SettingsButtonTone =
  | "bluesky"
  | "mastodon"
  | "danger"
  | "gray"
  | "onDanger"
  | "onGoogle"
  | "onReddit"
  | "primary"
  | "surface";

// The 3D pill button: web's `.btn-3d`, `.btn-3d-gray`, `.btn-3d-surface`,
// `.btn-3d-on-danger`, `.btn-3d-on-google`, `.btn-3d-on-reddit` and
// `.btn-3d-danger`.
export function SettingsButton({
  block = false,
  selected,
  disabled,
  label,
  loading,
  onPress,
  size = "md",
  tone = "primary",
  radius = 9999,
  leadingIcon: LeadingIcon,
  trailingIcon: TrailingIcon,
}: {
  block?: boolean;
  selected?: boolean;
  disabled?: boolean;
  label: string;
  loading?: boolean;
  onPress: (event: GestureResponderEvent) => void;
  size?: "md" | "sm";
  tone?: SettingsButtonTone;
  radius?: number;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
}) {
  const { isDark } = useAppTheme();
  const gated = Boolean(disabled) || Boolean(loading);
  const compact = size === "sm";
  const recipe = buttonTone(tone, isDark);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: gated, busy: Boolean(loading) }}
      hitSlop={{
        top: compact ? 6 : 4,
        bottom: compact ? 6 : 4,
        left: 0,
        right: 0,
      }}
      disabled={gated}
      onPress={(event) => {
        haptic();
        onPress(event);
      }}
      style={[
        styles.buttonBounds,
        block ? styles.buttonBlock : null,
        gated ? styles.buttonGated : null,
      ]}
    >
      {({ pressed }) => (
        <Gradient3D
          colors={pressed && !gated ? recipe.pressedColors : recipe.colors}
          radius={radius}
          shadows={pressed && !gated ? recipe.pressedShadows : recipe.shadows}
          style={[
            styles.button,
            compact ? styles.buttonSm : styles.buttonMd,
            block ? styles.buttonBlockInner : null,
            pressed && !gated ? styles.buttonPressed : null,
          ]}
        >
          <View style={styles.buttonContent}>
            {LeadingIcon ? (
              <LeadingIcon color={recipe.textColor} size={16} />
            ) : null}
            {loading ? (
              <ActivityIndicator color={recipe.textColor} size="small" />
            ) : null}
            <Text
              style={[
                styles.buttonText,
                tone === "surface" ? styles.buttonTextSurface : null,
                compact && tone === "surface"
                  ? styles.buttonTextSurfaceSm
                  : null,
                { color: recipe.textColor },
              ]}
            >
              {label}
            </Text>
            {TrailingIcon ? (
              <TrailingIcon color={recipe.textColor} size={16} />
            ) : null}
          </View>
        </Gradient3D>
      )}
    </Pressable>
  );
}

interface ButtonToneRecipe {
  colors: readonly [string, string, ...string[]];
  pressedColors: readonly [string, string, ...string[]];
  pressedShadows: string;
  shadows: string;
  textColor: string;
}

function buttonTone(
  tone: SettingsButtonTone,
  isDark: boolean
): ButtonToneRecipe {
  if (tone === "bluesky" || tone === "mastodon") {
    const mastodon = tone === "mastodon";
    return {
      colors: mastodon ? ["#6364ff", "#563acc"] : ["#159dff", "#0866df"],
      pressedColors: mastodon ? ["#563acc", "#4932b9"] : ["#0b8cf0", "#0758bf"],
      shadows: blueskySurfaceShadows(isDark, tone),
      pressedShadows:
        "inset 0 0 0 1px rgba(255,255,255,0.2), inset 0 1px 2px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.25)",
      textColor: "#ffffff",
    };
  }
  if (tone === "surface") {
    const { pressed, resting } = btnSurface(isDark);
    return {
      colors: resting.colors,
      pressedColors: pressed.colors,
      pressedShadows: pressed.shadows,
      shadows: resting.shadows,
      textColor: resting.text,
    };
  }
  if (tone === "onGoogle") {
    return {
      colors: BTN_ON_GOOGLE.resting.colors,
      pressedColors: BTN_ON_GOOGLE.pressed.colors,
      pressedShadows: BTN_ON_GOOGLE.pressed.shadows,
      shadows: BTN_ON_GOOGLE.resting.shadows,
      textColor: BTN_ON_GOOGLE.resting.text,
    };
  }
  if (tone === "onReddit") {
    return {
      colors: BTN_ON_REDDIT.resting.colors,
      pressedColors: BTN_ON_REDDIT.pressed.colors,
      pressedShadows: BTN_ON_REDDIT.pressed.shadows,
      shadows: BTN_ON_REDDIT.resting.shadows,
      textColor: BTN_ON_REDDIT.resting.text,
    };
  }
  if (tone === "onDanger") {
    return {
      colors: BTN_ON_DANGER.resting.colors,
      pressedColors: BTN_ON_DANGER.pressed.colors,
      pressedShadows: BTN_ON_DANGER.pressed.shadows,
      shadows: BTN_ON_DANGER.resting.shadows,
      textColor: BTN_ON_DANGER.resting.text,
    };
  }
  if (tone === "gray") {
    const { pressed, resting } = btnGray(isDark);
    return {
      colors: resting.colors,
      pressedColors: pressed.colors,
      pressedShadows: pressed.shadows,
      shadows: resting.shadows,
      textColor: resting.text,
    };
  }
  if (tone === "danger") {
    return {
      colors: isDark ? ["#5c2626", "#3f1a1a"] : ["#ffe3e3", "#ffcaca"],
      pressedColors: isDark ? ["#6f2e2e", "#4d2020"] : ["#ffd5d5", "#ffb3b3"],
      pressedShadows: isDark
        ? BTN_3D_DANGER_PRESSED_SHADOWS_DARK
        : BTN_3D_DANGER_PRESSED_SHADOWS,
      shadows: isDark ? BTN_3D_DANGER_SHADOWS_DARK : BTN_3D_DANGER_SHADOWS,
      textColor: isDark ? "#ff9d92" : "#b91c1c",
    };
  }
  return {
    colors: ORANGE_GRADIENT,
    pressedColors: ORANGE_PRESSED_GRADIENT,
    pressedShadows: isDark
      ? LOGIN_BUTTON_PRESSED_SHADOWS
      : LOGIN_BUTTON_PRESSED_SHADOWS_LIGHT,
    shadows: isDark ? LOGIN_BUTTON_SHADOWS : LOGIN_BUTTON_SHADOWS_LIGHT,
    textColor: "#ffffff",
  };
}

// Web's `.icon-btn-3d`, for a compact round action (remove passkey, etc.).
export function SettingsIconButton({
  accessibilityLabel,
  danger = false,
  icon: Icon,
  iconSize = 14,
  onPress,
  size = 32,
}: {
  accessibilityLabel: string;
  danger?: boolean;
  icon: IconComponent;
  iconSize?: number;
  onPress: () => void;
  size?: number;
}) {
  return (
    <IconButton3D
      accessibilityLabel={accessibilityLabel}
      danger={danger}
      icon={Icon}
      iconSize={iconSize}
      size={size}
      onPress={onPress}
    />
  );
}

// Web's `premium-input`, with an optional leading icon or prefix glyph.
export function SettingsInput({
  autoCapitalize = "none",
  editable = true,
  hideLabel = false,
  keyboardType,
  label,
  leading,
  leadingIcon: LeadingIcon,
  leadingText,
  maxLength,
  multiline,
  onChangeText,
  placeholder,
  secureTextEntry,
  value,
}: {
  autoCapitalize?: "characters" | "none" | "sentences" | "words";
  editable?: boolean;
  hideLabel?: boolean;
  keyboardType?: "default" | "email-address" | "numeric" | "url";
  label: string;
  leading?: ReactNode;
  leadingIcon?: IconComponent;
  leadingText?: string;
  maxLength?: number;
  multiline?: boolean;
  onChangeText?: (value: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  value: string;
}) {
  const { isDark, theme } = useAppTheme();
  const [focused, setFocused] = useState(false);
  const field = premiumInput(isDark, focused);
  return (
    <View style={styles.field}>
      {hideLabel ? null : (
        <Text style={[styles.fieldLabel, { color: theme.dividerText }]}>
          {label}
        </Text>
      )}
      {/* Android does not paint an inset box-shadow on a TextInput itself, so
          the premium-input recipe rides a wrapper View and the field inside
          stays transparent, exactly like web's `.premium-input` on a div. */}
      <View
        style={[
          styles.inputField3d,
          multiline ? styles.inputFieldMultiline : null,
          {
            backgroundColor: field.background,
            boxShadow: field.shadows,
          },
        ]}
      >
        {leading}
        {LeadingIcon ? (
          <LeadingIcon color={theme.dividerText} size={16} />
        ) : null}
        {leadingText ? (
          <Text style={[styles.inputLeadingText, { color: theme.dividerText }]}>
            {leadingText}
          </Text>
        ) : null}
        <TextInput
          accessibilityLabel={label}
          textAlignVertical={multiline ? "top" : "center"}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          editable={editable}
          keyboardType={keyboardType}
          maxLength={maxLength}
          multiline={multiline}
          onBlur={() => setFocused(false)}
          onChangeText={onChangeText}
          onFocus={() => setFocused(true)}
          placeholder={placeholder}
          placeholderTextColor={field.placeholder}
          secureTextEntry={secureTextEntry}
          style={[
            styles.input,
            multiline ? styles.inputMultilineText : null,
            { color: field.text },
          ]}
          value={value}
        />
      </View>
    </View>
  );
}

// Web's `premium-switch`: the tactile toggle used by push settings.
export function SettingsSwitch({
  accessibilityHint,
  accessibilityLabel,
  disabled,
  onValueChange,
  value,
}: {
  accessibilityHint?: string;
  accessibilityLabel: string;
  disabled?: boolean;
  onValueChange: (next: boolean) => void;
  value: boolean;
}) {
  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={{ top: 12, bottom: 12, left: 2, right: 2 }}
      onPress={() => {
        haptic();
        onValueChange(!value);
      }}
    >
      <SwitchTrack value={value} disabled={disabled} />
    </Pressable>
  );
}
export function SwitchTrack({
  value,
  disabled,
}: {
  value: boolean;
  disabled?: boolean;
}) {
  const { isDark } = useAppTheme();
  const thumbMotion = useAnimatedStyle(
    () => ({
      transform: [
        {
          translateX: withTiming(value ? 22 : 2, {
            duration: 160,
            reduceMotion: ReduceMotion.System,
          }),
        },
      ],
    }),
    [value]
  );
  return (
    <View
      style={[
        styles.switchTrack,
        {
          backgroundColor: switchTrackColor(value, isDark),
          boxShadow: isDark ? SWITCH_TRACK_SHADOWS : SWITCH_TRACK_SHADOWS_LIGHT,
        },
        disabled ? styles.buttonGated : null,
      ]}
    >
      <Animated.View
        style={[
          styles.switchThumb,
          { backgroundColor: "#ffffff" },
          thumbMotion,
        ]}
      />
    </View>
  );
}

function switchTrackColor(value: boolean, isDark: boolean): string {
  if (value) {
    return "#ff9500";
  }
  return isDark ? "rgba(255,255,255,0.14)" : "#ffffff";
}

const styles = StyleSheet.create({
  button: {
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "100%",
  },
  buttonBlock: { alignSelf: "stretch", width: "100%" },
  buttonBlockInner: { width: "100%" },
  buttonBounds: { maxWidth: "100%" },
  buttonContent: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 8,
    maxWidth: "100%",
  },
  buttonGated: { opacity: 0.5 },
  buttonMd: { minHeight: 40, paddingHorizontal: 22, paddingVertical: 8 },
  buttonPressed: { transform: [{ translateY: 1 }] },
  buttonSm: { minHeight: 36, paddingHorizontal: 18, paddingVertical: 8 },
  buttonText: {
    flexShrink: 1,
    fontFamily: "SofiaProBold",
    fontSize: 14,
    fontWeight: "normal",
    textAlign: "center",
  },
  buttonTextSurface: {
    fontFamily: "SofiaProMed",
    fontSize: 14,
  },
  buttonTextSurfaceSm: {
    fontSize: 12,
  },
  card: {
    borderCurve: "continuous",
    borderRadius: 16,
    borderWidth: 1,
  },
  cardHeading: {
    alignItems: "center",
    flexDirection: "row",
    flexShrink: 1,
    gap: 8,
    minWidth: 0,
  },
  cardHeadingAction: { marginLeft: "auto" },
  cardHeadingDesc: { fontFamily: "SofiaProReg", fontSize: 13 },
  cardHeadingTile: { height: 28, width: 28 },
  cardHeadingTitle: { fontFamily: "SofiaProMed", fontSize: 15 },
  cardPadded: { gap: 12, padding: 20 },
  chip: {
    flexShrink: 0,
    borderRadius: 9999,
    maxWidth: "100%",
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  chipText: { fontFamily: "SofiaProBold", fontSize: 12, fontWeight: "normal" },
  field: { gap: 6 },
  fieldLabel: { fontFamily: "SofiaProMed", fontSize: 13 },

  input: {
    flex: 1,
    fontFamily: "SofiaProReg",
    fontSize: 15,
    minWidth: 0,
    padding: 0,
  },
  inputField3d: {
    alignItems: "center",
    borderCurve: "continuous",
    borderRadius: 12,
    flexDirection: "row",
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  inputFieldMultiline: {
    alignItems: "flex-start",
    minHeight: 112,
    paddingVertical: 12,
  },
  inputLeadingText: {
    fontFamily: "SofiaProMed",
    fontSize: 15,
  },
  inputMultilineText: {
    minHeight: 88,
    paddingVertical: 0,
    textAlignVertical: "top",
  },
  minWidthZero: { flex: 1, minWidth: 0 },
  sectionHeader: { alignItems: "center", flexDirection: "row", gap: 12 },
  sectionHeaderDesc: { fontFamily: "SofiaProReg", fontSize: 13 },
  sectionHeaderTile: { height: 40, width: 40 },
  sectionHeaderTitle: { fontFamily: "SofiaProBold", fontSize: 18 },
  subcard: {
    borderCurve: "continuous",
    borderRadius: 12,
    borderWidth: 1,
  },
  switchThumb: {
    borderRadius: 9999,
    boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
    height: 20,
    width: 20,
  },
  switchTrack: {
    borderRadius: 9999,
    height: 24,
    justifyContent: "center",
    width: 44,
  },
});

export type SettingsActionAccent =
  | "amber"
  | "emerald"
  | "orange"
  | "rose"
  | "sky";

const ACTION_ACCENTS: Record<
  SettingsActionAccent,
  { colors: readonly [string, string]; shadows: string }
> = {
  amber: {
    colors: ["#f59e0b", "#d97706"],
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.55), 0 0 0 1px rgba(146,64,14,0.55), 0 2px 5px rgba(217,119,6,0.28)",
  },
  emerald: {
    colors: ["#10b981", "#047857"],
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.52), 0 0 0 1px rgba(6,78,59,0.55), 0 2px 5px rgba(4,120,87,0.28)",
  },
  orange: {
    colors: ["#ff9500", "#e65500"],
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.55), 0 0 0 1px rgba(170,60,0,0.55), 0 2px 5px rgba(190,75,0,0.26)",
  },
  rose: {
    colors: ["#f43f5e", "#be123c"],
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.5), 0 0 0 1px rgba(136,19,55,0.55), 0 2px 5px rgba(190,18,60,0.28)",
  },
  sky: {
    colors: ["#3b82f6", "#1d4ed8"],
    shadows:
      "inset 0 0 0 1px rgba(255,255,255,0.3), inset 0 1.5px 2px rgba(255,255,255,0.55), 0 0 0 1px rgba(30,58,138,0.55), 0 2px 5px rgba(29,78,216,0.28)",
  },
};

export function SettingsActionRow({
  accent = "orange",
  title,
  description,
  icon: Icon,
  onPress,
}: {
  accent?: SettingsActionAccent;
  title: string;
  description: string;
  icon: IconComponent;
  onPress: () => void;
}) {
  const { isDark, theme } = useAppTheme();
  const palette = ACTION_ACCENTS[accent];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={description}
      style={({ pressed }) => ({
        transform: pressed ? [{ translateY: 1 }] : [],
      })}
      onPress={() => {
        haptic();
        onPress();
      }}
    >
      <SettingsSubcard
        style={{
          gap: 14,
          padding: 16,
        }}
      >
        <View
          style={{
            alignItems: "flex-start",
            flexDirection: "row",
            justifyContent: "space-between",
          }}
        >
          <Gradient3D
            colors={palette.colors}
            radius={12}
            shadows={palette.shadows}
            style={{ height: 40, width: 40 }}
          >
            <Icon color="#ffffff" size={20} />
          </Gradient3D>
          <View
            style={{
              alignItems: "center",
              backgroundColor: isDark ? "#232323" : "#f9f9f9",
              borderRadius: 9999,
              boxShadow: isDark
                ? "inset 0 1px 1.5px rgba(0,0,0,0.28), 0 0 0 1px rgba(255,255,255,0.1)"
                : "inset 0 1px 1px rgba(255,255,255,0.8), 0 0 0 1px rgba(0,0,0,0.1), 0 1px 2px rgba(0,0,0,0.05)",
              height: 28,
              justifyContent: "center",
              width: 28,
            }}
          >
            <ChevronRight color={theme.dividerText} size={16} />
          </View>
        </View>
        <View style={{ gap: 4 }}>
          <Text
            style={{
              color: theme.inputText,
              fontFamily: "SofiaProBold",
              fontSize: 14,
            }}
          >
            {title}
          </Text>
          <Text
            style={{
              color: theme.dividerText,
              fontFamily: "SofiaProReg",
              fontSize: 12,
              lineHeight: 17,
            }}
          >
            {description}
          </Text>
        </View>
      </SettingsSubcard>
    </Pressable>
  );
}

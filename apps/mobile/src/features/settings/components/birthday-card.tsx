import {
  birthdayFields,
  birthdayHint,
  birthdayLabel,
  birthdayParts,
  birthdayPicker,
  changeBirthday,
  emptyBirthday,
  formatBirthday,
} from "@asm/protocols/discovery";
import type { BirthdayField } from "@asm/protocols/discovery";
import {
  Cake,
  Eye,
  EyeOff,
  CalendarCheck,
  Pencil,
  LockKeyhole,
  ChevronDown,
} from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";

import { Gradient3D } from "@/components/surface/gradient-3d";
import { MotionModal } from "@/components/surface/motion-modal";
import { btnSurface, panel3d, themeText } from "@/components/surface/recipes";
import { networkRequest } from "@/features/network/lib/network-api";
import { useNetworkSettings } from "@/features/network/state/use-network-settings";
import { useAppTheme } from "@/theme";

import {
  SettingsSubcard,
  SettingsWell,
  SettingsCardHeading,
  SettingsButton,
  SettingsCard,
} from "./settings-ui";

const columnWidths = { month: "50%", day: "20%", year: "25%" } as const;

async function fetchBirthday() {
  const data = await networkRequest("/api/users/me/birthday");
  if (
    !data ||
    typeof data !== "object" ||
    !("birthday" in data) ||
    typeof data.birthday !== "string"
  ) {
    throw new Error("Birthday unavailable");
  }
  return data.birthday;
}

export function BirthdayCard() {
  const {
    settings: { preferences },
    ready,
    isSaving,
    save,
  } = useNetworkSettings();
  const { isDark } = useAppTheme();
  const text = themeText(isDark);
  const [parts, setParts] = useState(emptyBirthday);
  const [editing, setEditing] = useState(false);
  const { date, options } = birthdayPicker(parts);
  const [saved, setSaved] = useState("");
  const [issue, setIssue] = useState(false);
  const [loading, setLoading] = useState(false);
  const mountedRef = useRef(true);
  const loadingRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  async function reveal(edit = false) {
    if (loadingRef.current) {
      return;
    }
    setIssue(false);
    if (saved && !edit) {
      setSaved("");
      return;
    }
    loadingRef.current = true;
    setLoading(true);
    const stored = saved || (await fetchBirthday().catch(() => null));
    loadingRef.current = false;
    if (!mountedRef.current) {
      return;
    }
    setLoading(false);
    if (!stored) {
      setIssue(true);
      return;
    }
    setSaved(stored);
    if (edit) {
      setParts(birthdayParts(stored));
      setEditing(true);
    }
  }
  const left = preferences.birthdayChangesLeft;
  const hasBirthday = left !== undefined;
  const revealLabel = saved ? "Hide birthday" : "View birthday";
  const busy = loading || isSaving;
  function closeEditor() {
    setParts(emptyBirthday);
    setEditing(false);
    setSaved("");
    setIssue(false);
  }
  const [active, setActive] = useState<BirthdayField | null>(null);
  const panel = panel3d(isDark);
  async function saveBirthday() {
    if (
      date &&
      (await save({
        ...preferences,
        birthdayInput: date,
        showExplicitContent: false,
      })) &&
      mountedRef.current
    ) {
      closeEditor();
    }
  }
  if (!ready) {
    return null;
  }
  return (
    <SettingsCard>
      <SettingsCardHeading
        title="Account birthday"
        description="Only you can see your birthday."
        icon={Cake}
      />
      {hasBirthday && !editing ? (
        <SettingsWell style={{ padding: 12, gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Gradient3D
              colors={btnSurface(isDark).resting.colors}
              radius={8}
              shadows={btnSurface(isDark).resting.shadows}
              style={{ width: 32, height: 32 }}
            >
              <LockKeyhole color={text.muted} size={16} />
            </Gradient3D>
            <Text
              accessibilityLiveRegion="polite"
              style={{
                color: saved ? text.foreground : text.muted,
                fontFamily: "SofiaProMed",
                fontSize: 14,
              }}
            >
              {saved ? formatBirthday(saved) : "Birthday hidden"}
            </Text>
          </View>
          <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
            <SettingsButton
              label={revealLabel}
              leadingIcon={saved ? EyeOff : Eye}
              size="sm"
              tone="surface"
              disabled={busy}
              loading={loading}
              onPress={() => reveal()}
            />
            {left === 0 ? null : (
              <SettingsButton
                label="Edit"
                leadingIcon={Pencil}
                size="sm"
                tone="surface"
                disabled={busy}
                onPress={() => reveal(true)}
              />
            )}
          </View>
        </SettingsWell>
      ) : null}
      {issue ? (
        <Text accessibilityRole="alert" style={{ color: text.foreground }}>
          Couldn’t load your birthday. Try again.
        </Text>
      ) : null}
      {left !== 0 && (!hasBirthday || editing) ? (
        <>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {birthdayFields.map((field) => (
              <Pressable
                key={field}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={`${field}, ${
                  parts[field]
                    ? birthdayLabel(field, parts[field])
                    : "not selected"
                }`}
                style={{ flex: field === "day" ? 0.85 : 1 }}
                onPress={() => setActive(field)}
              >
                <SettingsSubcard
                  style={{ paddingHorizontal: 8, paddingVertical: 10, gap: 6 }}
                >
                  <Text
                    style={{
                      color: text.muted,
                      fontSize: 12,
                      fontFamily: "SofiaProMed",
                      textTransform: "capitalize",
                    }}
                  >
                    {field}
                  </Text>
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <Text
                      style={{
                        flex: 1,
                        color: text.foreground,
                        fontSize: 15,
                        fontFamily: "SofiaProMed",
                      }}
                    >
                      {parts[field]
                        ? birthdayLabel(field, parts[field]).slice(
                            0,
                            field === "month" ? 3 : 4
                          )
                        : "—"}
                    </Text>
                    <ChevronDown color={text.muted} size={14} />
                  </View>
                </SettingsSubcard>
              </Pressable>
            ))}
          </View>
          {date ? (
            <Text
              accessibilityLiveRegion="polite"
              style={{ color: text.foreground, fontFamily: "SofiaProMed" }}
            >
              {formatBirthday(date)}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
            <SettingsButton
              label="Save birthday"
              leadingIcon={CalendarCheck}
              disabled={busy || !date || date === saved}
              onPress={saveBirthday}
            />
            {hasBirthday ? (
              <SettingsButton
                label="Cancel"
                disabled={busy}
                tone="surface"
                onPress={closeEditor}
              />
            ) : null}
          </View>
        </>
      ) : null}
      <Text
        style={{
          fontFamily: "SofiaProReg",
          fontSize: 13,
          lineHeight: 18,
          color: text.muted,
        }}
      >
        {birthdayHint(left)}
      </Text>
      <MotionModal
        transparent
        visible={active !== null}
        animationType="fade"
        onRequestClose={() => setActive(null)}
      >
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <Pressable
            accessibilityLabel="Dismiss picker"
            onPress={() => setActive(null)}
            style={{
              position: "absolute",
              inset: 0,
              backgroundColor: "rgba(0,0,0,0.55)",
            }}
          />
          <View
            accessibilityViewIsModal
            style={{
              width: "100%",
              maxWidth: 420,
              maxHeight: "80%",
              padding: 16,
              gap: 14,
              borderRadius: 22,
              borderWidth: 1,
              backgroundColor: panel.background,
              borderColor: panel.border,
              boxShadow: panel.shadows,
            }}
          >
            {active ? (
              <>
                <Text
                  accessibilityRole="header"
                  style={{
                    fontFamily: "SofiaProBold",
                    fontSize: 18,
                    color: text.foreground,
                  }}
                >
                  Choose {active}
                </Text>
                <ScrollView
                  key={active}
                  contentContainerStyle={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    padding: 3,
                  }}
                >
                  {options[active].map((value) => {
                    const selected = parts[active] === value;
                    return (
                      <Pressable
                        key={value}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: selected }}
                        onPress={() => {
                          setParts(changeBirthday(parts, active, value));
                          setActive(null);
                        }}
                        style={{
                          width: columnWidths[active],
                          padding: 3,
                        }}
                      >
                        <SettingsSubcard
                          style={{
                            minHeight: 44,
                            alignItems: "center",
                            justifyContent: "center",
                            ...(selected ? { borderColor: "#e65500" } : {}),
                          }}
                        >
                          <Text
                            style={{
                              color: text.foreground,
                              fontFamily: "SofiaProMed",
                            }}
                          >
                            {birthdayLabel(active, value)}
                          </Text>
                        </SettingsSubcard>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            ) : null}
            <SettingsButton
              label="Cancel"
              tone="gray"
              block
              onPress={() => setActive(null)}
            />
          </View>
        </View>
      </MotionModal>
    </SettingsCard>
  );
}
